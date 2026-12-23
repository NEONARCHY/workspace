"""Private, loopback-only console for the two platform owners."""

import argparse
import asyncio
import base64
import hashlib
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Annotated, Literal
from urllib.parse import urlsplit

import uvicorn
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel
from scripts.saas import manage

from yuksalish_api.catalog import MODULE_CATALOG

ASSETS = Path(__file__).with_name("owner_web")
SESSION_SECONDS = 20 * 60
MAX_REQUEST_BYTES = 16 * 1024
CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
    "img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
)
QuotaBytes = Annotated[int, Field(strict=True, ge=1, le=manage.MAX_STORAGE_QUOTA_BYTES)]
Revision = Annotated[int, Field(strict=True, ge=1)]


class ConsoleInput(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel)


class LoginInput(ConsoleInput):
    owner: str = Field(min_length=1, max_length=64)
    passphrase: str = Field(min_length=1, max_length=1024, repr=False)


class CreateOrganization(ConsoleInput):
    company_name: str = Field(min_length=1, max_length=160)
    product_name: str = Field(min_length=1, max_length=100)
    slug: str = Field(min_length=1, max_length=48)
    origin: str = Field(min_length=1, max_length=261)
    expires_at: AwareDatetime
    enabled_modules: list[str] = Field(max_length=100)
    storage_quota_bytes: QuotaBytes = manage.DEFAULT_STORAGE_QUOTA_BYTES
    boxed: bool = False


class OrganizationSettings(ConsoleInput):
    expected_revision: Revision
    enabled_modules: list[str] | None = Field(default=None, max_length=100)
    storage_quota_bytes: QuotaBytes | None = None
    access_suspended: bool | None = None


class RenewalInput(ConsoleInput):
    expected_revision: Revision
    period: Literal["month", "year"] | None = None
    expires_at: AwareDatetime | None = None


class Organization(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    tenant_id: str
    slug: str
    origin: str
    company_name: str
    product_name: str
    subscription_expires_at: AwareDatetime
    enabled_modules: list[str]
    storage_quota_bytes: QuotaBytes
    revision: Revision
    read_only: bool
    boxed: bool
    access_suspended: bool = False

    @classmethod
    def from_policy(cls, policy: dict[str, object]) -> "Organization":
        expiry = manage.timestamp(str(policy["subscriptionExpiresAt"]))
        issued = manage.timestamp(str(policy["issuedAt"]))
        quota = policy.get("storageQuotaBytes", manage.DEFAULT_STORAGE_QUOTA_BYTES)
        return cls.model_validate(
            {
                **policy,
                "storageQuotaBytes": quota,
                "boxed": bool(policy.get("licenseOrigin")),
                "readOnly": not issued <= datetime.now(UTC) < expiry,
            }
        )


class PublicModule(ConsoleInput):
    key: str
    title: str


class OrganizationIndex(ConsoleInput):
    model_config = ConfigDict(populate_by_name=True)

    organizations: list[Organization]
    modules: list[PublicModule]
    pilot_modules: list[str]
    default_storage_quota_bytes: QuotaBytes
    boxes_available: bool
    warnings: list[str]


@dataclass(frozen=True, slots=True)
class OwnerSession:
    owner: str
    signer: Ed25519PrivateKey
    expires: float


class OwnerSessions:
    def __init__(self, clock: Callable[[], float]) -> None:
        self.clock = clock
        self.lock = Lock()
        self.sessions: dict[bytes, OwnerSession] = {}
        self.attempts: dict[str, tuple[float, int]] = {}

    def allow_login(self, owner: str) -> bool:
        now = self.clock()
        with self.lock:
            deadline, count = self.attempts.get(owner, (now, 0))
            if deadline <= now:
                deadline, count = now + 60, 0
            if count >= 5:
                return False
            self.attempts[owner] = (deadline, count + 1)
            return True

    @staticmethod
    def digest(token: str) -> bytes:
        return hashlib.sha256(token.encode()).digest()

    def purge_expired(self) -> None:
        now = self.clock()
        with self.lock:
            self.sessions = {
                digest: session
                for digest, session in self.sessions.items()
                if session.expires > now
            }

    def issue(self, owner: str, signer: Ed25519PrivateKey, previous: str) -> str:
        token = secrets.token_urlsafe(32)
        expiry = self.clock() + SESSION_SECONDS
        self.purge_expired()
        with self.lock:
            self.sessions.pop(self.digest(previous), None)
            self.attempts.pop(owner, None)
            existing = [digest for digest, item in self.sessions.items() if item.owner == owner]
            for oldest in existing[:-3]:
                del self.sessions[oldest]
            self.sessions[self.digest(token)] = OwnerSession(owner, signer, expiry)
        return token

    def get(self, token: str) -> OwnerSession | None:
        with self.lock:
            digest = self.digest(token)
            session = self.sessions.get(digest)
            if session and session.expires <= self.clock():
                del self.sessions[digest]
                return None
            return session

    def invalidate(self, token: str) -> None:
        with self.lock:
            self.sessions.pop(self.digest(token), None)


def create_app(
    *,
    tenant_root: Path,
    owner_keys_dir: Path,
    public_keys: Path,
    image: str,
    preview_image: str,
    origin: str,
    license_origin: str | None = None,
    clock: Callable[[], float] = monotonic,
) -> FastAPI:
    root = manage.external_path(tenant_root, existing=True)
    keys_root = manage.external_path(owner_keys_dir, existing=True)
    manage.external_path(public_keys.parent, existing=True)
    if root == keys_root or root.is_relative_to(keys_root) or keys_root.is_relative_to(root):
        raise manage.ProvisioningError("Owner keys and organization bundles require separate roots")
    trust = manage.trusted_keys(public_keys)
    owner_paths = {owner: keys_root / owner / "owner-private.pem" for owner in trust}
    for path in owner_paths.values():
        manage.no_links(path)
        if not path.is_file():
            raise manage.ProvisioningError("Every owner requires a private key file")
    image = manage.pinned_image(image)
    preview_image = manage.pinned_image(preview_image)
    address = urlsplit(origin)
    secure = address.scheme == "https"
    if secure:
        manage.validate_origin(origin)
    elif (
        address.hostname != "127.0.0.1"
        or address.port is None
        or (origin != f"http://127.0.0.1:{address.port}")
    ):
        raise manage.ProvisioningError("Expected an explicit loopback HTTP or private HTTPS origin")
    if license_origin is not None and manage.validate_origin(license_origin) == origin:
        raise manage.ProvisioningError("The license service needs a separate origin")
    cookie_name = "__Host-workspace-owner" if secure else "workspace-owner"
    sessions = OwnerSessions(clock)
    module_titles = [
        PublicModule(
            key=module.key,
            title=("Документооборот" if module.key == "incoming_letters" else module.label.ru),
        )
        for module in MODULE_CATALOG
        if module.key in manage.PUBLIC_MODULES
    ]
    async def purge_sessions() -> None:
        while True:
            await asyncio.sleep(30)
            sessions.purge_expired()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        cleanup = asyncio.create_task(purge_sessions())
        try:
            yield
        finally:
            cleanup.cancel()
            await asyncio.gather(cleanup, return_exceptions=True)

    app = FastAPI(
        docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False, lifespan=lifespan,
    )

    @app.middleware("http")
    async def protect(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        headers = request.headers
        if headers.get("host") != address.netloc:
            result: Response = JSONResponse({"detail": "Недопустимый адрес панели."}, 403)
        elif request.method in {"POST", "PATCH", "DELETE"} and (
            headers.get("origin") != origin or headers.get("x-workspace-owner") != "1"
        ):
            result = JSONResponse({"detail": "Запрос должен быть отправлен из панели."}, 403)
        elif request.method in {"POST", "PATCH"}:
            length = headers.get("content-length", "")
            if (
                not length.isascii()
                or not length.isdecimal()
                or len(length) > 8
                or (int(length) > MAX_REQUEST_BYTES or "transfer-encoding" in headers)
            ):
                result = JSONResponse({"detail": "Размер запроса превышает допустимый."}, 413)
            elif headers.get("content-type", "").partition(";")[0].strip() != "application/json":
                result = JSONResponse({"detail": "Поддерживается только JSON."}, 415)
            else:
                result = await call_next(request)
        else:
            result = await call_next(request)
        result.headers["Content-Security-Policy"] = CSP
        result.headers["Cache-Control"] = "no-store"
        result.headers["X-Content-Type-Options"] = "nosniff"
        result.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        result.headers["Referrer-Policy"] = "no-referrer"
        return result

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request: Request, _error: RequestValidationError) -> Response:
        return JSONResponse({"detail": "Проверьте заполненные поля и дату."}, 422)

    @app.exception_handler(manage.ProvisioningError)
    async def invalid_policy(_request: Request, error: manage.ProvisioningError) -> Response:
        if isinstance(error, manage.PolicyOperationConflict):
            return JSONResponse(
                {"detail": "Данные изменились или имя уже занято. Обновите список."},
                409,
            )
        return JSONResponse(
            {"detail": "Проверьте реквизиты, срок подписки и настройки организации."},
            422,
        )

    @app.exception_handler(OSError)
    async def storage_unavailable(_request: Request, _error: OSError) -> Response:
        return JSONResponse({"detail": "Хранилище панели временно недоступно."}, 503)

    def require_owner(request: Request) -> OwnerSession:
        session = sessions.get(request.cookies.get(cookie_name, ""))
        if session is None:
            raise HTTPException(401, "Войдите в панель владельцев.")
        return session

    def organization_directory(slug: str) -> Path:
        manage.validate_slug(slug)
        directory = root / slug
        if not directory.is_dir():
            raise HTTPException(404, "Организация не найдена.")
        return directory

    @app.get("/")
    def index() -> FileResponse:
        return FileResponse(ASSETS / "index.html", media_type="text/html")

    @app.get("/app.js")
    def script() -> FileResponse:
        return FileResponse(ASSETS / "app.js", media_type="application/javascript")

    @app.get("/styles.css")
    def stylesheet() -> FileResponse:
        return FileResponse(ASSETS / "styles.css", media_type="text/css")

    @app.get("/api/owner/session")
    def session_info(session: Annotated[OwnerSession, Depends(require_owner)]) -> dict[str, str]:
        return {"owner": session.owner}

    @app.post("/api/owner/session")
    def login(data: LoginInput, request: Request, response: Response) -> dict[str, str]:
        path = owner_paths.get(data.owner)
        if not sessions.allow_login(data.owner if path is not None else ""):
            raise HTTPException(429, "Слишком много попыток. Повторите через минуту.")
        if path is None:
            raise HTTPException(401, "Проверьте имя владельца и пароль ключа.")
        try:
            signer = manage.unlock_private_key(path, data.passphrase.encode())
            public = base64.b64encode(signer.public_key().public_bytes_raw()).decode("ascii")
            if public != trust[data.owner]:
                raise manage.ProvisioningError("Owner key does not match configured trust")
        except manage.ProvisioningError as error:
            raise HTTPException(401, "Проверьте имя владельца и пароль ключа.") from error
        token = sessions.issue(data.owner, signer, request.cookies.get(cookie_name, ""))
        response.set_cookie(
            cookie_name,
            token,
            max_age=SESSION_SECONDS,
            httponly=True,
            secure=secure,
            samesite="strict",
            path="/",
        )
        return {"owner": data.owner}

    @app.delete("/api/owner/session", status_code=204)
    def logout(request: Request) -> Response:
        sessions.invalidate(request.cookies.get(cookie_name, ""))
        response = Response(status_code=204)
        response.delete_cookie(
            cookie_name,
            path="/",
            secure=secure,
            httponly=True,
            samesite="strict",
        )
        return response

    @app.get("/api/owner/organizations", dependencies=[Depends(require_owner)])
    def organizations() -> OrganizationIndex:
        rows = []
        warnings = []
        for directory in sorted(root.iterdir()):
            try:
                manage.validate_slug(directory.name)
            except manage.ProvisioningError:
                continue
            if not directory.is_dir() or not (directory / "manifest.json").is_file():
                continue
            try:
                policy = manage.read_tenant_policy(directory, public_keys=public_keys)
                rows.append(Organization.from_policy(policy))
            except manage.ProvisioningError:
                warnings.append(f"Ошибка проверки данных организации «{directory.name}».")
        return OrganizationIndex(
            organizations=rows,
            modules=module_titles,
            pilot_modules=list(manage.PROVISION_PROFILES["documents-pilot"]),
            default_storage_quota_bytes=manage.DEFAULT_STORAGE_QUOTA_BYTES,
            boxes_available=license_origin is not None,
            warnings=warnings,
        )

    @app.post("/api/owner/organizations", status_code=201)
    def create(
        data: CreateOrganization,
        session: Annotated[OwnerSession, Depends(require_owner)],
    ) -> Organization:
        if data.origin in {origin, license_origin}:
            raise HTTPException(422, "Укажите отдельный домен организации.")
        if data.boxed and license_origin is None:
            raise HTTPException(422, "Для коробки сначала подключите сервер лицензий.")
        directory = manage.provision(
            output_root=root,
            slug=data.slug,
            origin=data.origin,
            company_name=data.company_name.strip(),
            product_name=data.product_name.strip(),
            expires_at=data.expires_at.isoformat(),
            enabled_modules=data.enabled_modules,
            storage_quota_bytes=data.storage_quota_bytes,
            license_origin=license_origin if data.boxed else None,
            image=image,
            preview_image=preview_image,
            key_id=session.owner,
            signer=session.signer,
            public_keys=public_keys,
        )
        policy = manage.read_tenant_policy(directory, public_keys=public_keys)
        return Organization.from_policy(policy)

    @app.patch("/api/owner/organizations/{slug}")
    def configure(
        slug: str,
        data: OrganizationSettings,
        session: Annotated[OwnerSession, Depends(require_owner)],
    ) -> Organization:
        return Organization.from_policy(
            manage.configure(
                tenant_dir=organization_directory(slug),
                expected_revision=data.expected_revision,
                enabled_modules=data.enabled_modules,
                storage_quota_bytes=data.storage_quota_bytes,
                access_suspended=data.access_suspended,
                key_id=session.owner,
                signer=session.signer,
                public_keys=public_keys,
            )
        )

    @app.post("/api/owner/organizations/{slug}/renew")
    def renew(
        slug: str,
        data: RenewalInput,
        session: Annotated[OwnerSession, Depends(require_owner)],
    ) -> Organization:
        return Organization.from_policy(
            manage.renew(
                tenant_dir=organization_directory(slug),
                expected_revision=data.expected_revision,
                period=data.period,
                expires_at=data.expires_at.isoformat() if data.expires_at else None,
                key_id=session.owner,
                signer=session.signer,
                public_keys=public_keys,
            )
        )

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tenant-root", required=True, type=Path)
    parser.add_argument("--owner-keys-dir", required=True, type=Path)
    parser.add_argument("--public-keys", required=True, type=Path)
    parser.add_argument("--image", required=True)
    parser.add_argument("--preview-image", required=True)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--origin", help="Exact private HTTPS origin if using an access proxy")
    parser.add_argument("--license-origin", help="Public HTTPS origin for Spacy boxes")
    options = parser.parse_args()
    if not 1 <= options.port <= 65535:
        parser.error("--port is out of range")
    try:
        app = create_app(
            tenant_root=options.tenant_root,
            owner_keys_dir=options.owner_keys_dir,
            public_keys=options.public_keys,
            image=options.image,
            preview_image=options.preview_image,
            origin=options.origin or f"http://127.0.0.1:{options.port}",
            license_origin=options.license_origin,
        )
    except (manage.ProvisioningError, OSError) as error:
        parser.exit(2, f"Owner console configuration error: {error}\n")
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=options.port,
        proxy_headers=False,
        access_log=False,
        limit_concurrency=24,
    )


if __name__ == "__main__":
    main()
