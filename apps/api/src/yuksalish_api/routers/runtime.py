"""Public safe tenant descriptor and tenant-admin branding (never licensing)."""

import hashlib
from datetime import UTC, datetime
from io import BytesIO
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response, UploadFile
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection
from starlette.concurrency import run_in_threadpool

from ..auth import AuthenticatedUser, require_user
from ..catalog import MODULE_CATALOG
from ..database import get_connection
from ..object_storage import ObjectStorageError
from ..saas_access import raise_read_only
from ..saas_policy import TenantPolicyError, current_tenant_policy, tenant_can_write
from ..tables import audit_events, workspace_branding

router = APIRouter(prefix="/runtime", tags=["runtime"])
MAX_LOGO_BYTES = 2 * 1024 * 1024


class BrandingWrite(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    company_name: str = Field(alias="companyName", min_length=1, max_length=160)


async def runtime_descriptor(request: Request) -> dict[str, Any]:
    settings = request.app.state.settings
    try:
        policy = current_tenant_policy(settings)
    except TenantPolicyError as error:
        raise HTTPException(503, "Organization configuration is unavailable") from error
    now = policy.server_now() if policy else datetime.now(UTC)
    if policy is None:
        return {
            "deploymentMode": "standalone", "tenant": None,
            "branding": {"companyName": "Yuksalish", "productName": "Yuksalish Workspace",
                         "logoUrl": None},
            "serverNow": now.isoformat(), "subscriptionExpiresAt": None, "readOnly": False,
            "entitledModules": [module.key for module in MODULE_CATALOG], "revision": 0,
        }
    async with request.app.state.database_engine.connect() as connection:
        row = (await connection.execute(select(workspace_branding).where(
            workspace_branding.c.id == 1,
        ))).mappings().first()
    logo_revision = row["revision"] if row else 0
    logo_url = (
        f"{policy.origin}{settings.api_prefix}/runtime/logo?v={logo_revision}"
        if row and row["logo_storage_key"] else None
    )
    return {
        "deploymentMode": "saas",
        "tenant": {"id": str(policy.tenant_id), "slug": policy.slug, "origin": policy.origin},
        "branding": {"companyName": row["company_name"] if row and row["company_name"]
                     else policy.company_name, "productName": policy.product_name,
                     "logoUrl": logo_url},
        "serverNow": now.isoformat(),
        "subscriptionExpiresAt": policy.subscription_expires_at.isoformat(),
        **({"onlineLicenseRequired": True} if policy.license_origin else {}),
        "readOnly": not policy.writable(now), "entitledModules": list(policy.enabled_modules),
        "revision": policy.revision,
    }


@router.get("")
async def get_runtime(request: Request) -> dict[str, Any]:
    return await runtime_descriptor(request)


@router.get("/logo")
async def get_logo(request: Request) -> Response:
    if not request.app.state.settings.saas_enabled:
        raise HTTPException(404, "No custom company logo")
    async with request.app.state.database_engine.connect() as connection:
        key = await connection.scalar(select(workspace_branding.c.logo_storage_key).where(
            workspace_branding.c.id == 1,
        ))
    if not key:
        raise HTTPException(404, "No custom company logo")
    try:
        content = await request.app.state.object_storage.get(key)
    except ObjectStorageError as error:
        raise HTTPException(503, "Company logo is unavailable") from error
    return Response(content, media_type="image/png", headers={"X-Content-Type-Options": "nosniff"})


def ensure_brand_admin(request: Request, user: AuthenticatedUser) -> UUID:
    if not request.app.state.settings.saas_enabled or user.role not in {"admin", "superadmin"}:
        raise HTTPException(403, "Company administrator required")
    if not tenant_can_write(request.app.state.settings):
        raise_read_only()
    policy = current_tenant_policy(request.app.state.settings)
    if policy is None:
        raise TenantPolicyError("Organization policy is unavailable")
    return policy.tenant_id


async def save_branding(
    connection: AsyncConnection, user: AuthenticatedUser, values: dict[str, Any],
    tenant_id: UUID,
) -> None:
    stamp = datetime.now(UTC)
    statement = pg_insert(workspace_branding).values(
        id=1, revision=1, updated_by_user_id=user.id, updated_at=stamp, **values,
    )
    await connection.execute(statement.on_conflict_do_update(
        index_elements=[workspace_branding.c.id],
        set_={**values, "revision": workspace_branding.c.revision + 1,
              "updated_by_user_id": user.id, "updated_at": stamp},
    ))
    await connection.execute(audit_events.insert().values(
        id=uuid4(), actor_user_id=user.id, action="organization.branding_changed",
        target_type="organization", target_id=tenant_id,
        details={"fields": sorted(values)}, created_at=stamp,
    ))


@router.put("/branding", status_code=204)
async def update_branding(
    value: BrandingWrite, request: Request,
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    tenant_id = ensure_brand_admin(request, user)
    name = value.company_name.strip()
    if not name:
        raise HTTPException(422, "Company name is required")
    await save_branding(connection, user, {"company_name": name}, tenant_id)
    await connection.commit()
    return Response(status_code=204)


def normalize_logo(content: bytes) -> bytes:
    try:
        with Image.open(BytesIO(content)) as image:
            if image.format not in {"PNG", "JPEG", "WEBP"} or image.width * image.height > 4194304:
                raise HTTPException(422, "Use a PNG/JPEG/WebP logo of at most 4 megapixels")
            converted = image.convert("RGBA")
            converted.info.clear()
            converted.thumbnail((1024, 1024))
            output = BytesIO()
            converted.save(output, format="PNG")
            return output.getvalue()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise HTTPException(422, "Invalid company logo image") from error


@router.put("/branding/logo", status_code=204)
async def upload_logo(
    file: UploadFile, request: Request,
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    tenant_id = ensure_brand_admin(request, user)
    raw = await file.read(MAX_LOGO_BYTES + 1)
    if len(raw) > MAX_LOGO_BYTES:
        raise HTTPException(413, "Company logo must be at most 2 MiB")
    png = await run_in_threadpool(normalize_logo, raw)
    ensure_brand_admin(request, user)
    key = "branding/" + hashlib.sha256(png).hexdigest() + ".png"
    try:
        await request.app.state.object_storage.put(key, png, "image/png")
    except ObjectStorageError as error:
        raise HTTPException(503, "Company logo storage is unavailable") from error
    await save_branding(connection, user, {"logo_storage_key": key}, tenant_id)
    await connection.commit()
    return Response(status_code=204)


@router.delete("/branding/logo", status_code=204)
async def remove_logo(
    request: Request,
    user: Annotated[AuthenticatedUser, Depends(require_user)],
    connection: Annotated[AsyncConnection, Depends(get_connection)],
) -> Response:
    tenant_id = ensure_brand_admin(request, user)
    await save_branding(connection, user, {"logo_storage_key": None}, tenant_id)
    await connection.commit()
    return Response(status_code=204)
