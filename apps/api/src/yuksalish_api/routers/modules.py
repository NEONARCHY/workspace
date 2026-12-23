from fastapi import APIRouter, Request

from yuksalish_api.catalog import MODULE_CATALOG
from yuksalish_api.saas_policy import current_tenant_policy
from yuksalish_api.schemas import ModuleCatalogResponse

router = APIRouter(prefix="/modules", tags=["modules"])


@router.get("", response_model=ModuleCatalogResponse)
async def list_modules(request: Request) -> ModuleCatalogResponse:
    policy = current_tenant_policy(request.app.state.settings)
    return ModuleCatalogResponse(modules=[module for module in MODULE_CATALOG
        if policy is None or module.key in policy.enabled_modules])
