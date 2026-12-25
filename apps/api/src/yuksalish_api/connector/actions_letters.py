# ruff: noqa: RUF001
"""Official-letter MCP actions reuse the complete Referent approval and robot workflow."""

from contextlib import asynccontextmanager
from typing import Literal
from urllib.parse import urlencode
from uuid import UUID

from pydantic import Field
from sqlalchemy import select

from ..access_control import module_permissions_for_user
from ..ai_referent_authority import read_authority_status, workspace_write_guard
from ..ai_referent_mailing import load_recipients_for_letter
from ..ai_referent_recipient_service import load_recipients
from ..ai_referent_retry import failed_delivery_retry_plan
from ..ai_referent_schemas import (
    AIReferentAction,
    AIReferentActionRequest,
    AIReferentLetterResponse,
    AIReferentRoute,
    AIReferentWorkflowKind,
    CreateAIReferentLetterRequest,
    UpdateAIReferentLetterRequest,
)
from ..ai_referent_service import (
    AIReferentServiceError,
    _available_actions,
    _letter_attachments,
    _letter_row,
    _may_view,
    _replacement_ready,
    _submission_block_reason,
    _validate_reviewer,
    act_on_letter,
    create_letter,
    load_letters,
    update_letter,
)
from ..tables import (
    ai_referent_configuration,
    ai_referent_document_checks,
    ai_referent_reviewers,
    attachments,
    users,
)
from .action_types import ActionContext, ActionInput, ToolInput, tool
from .contracts import JsonDict, obj
from .signature_preview import (
    SCOPE as SIGNATURE_CONTENT_SCOPE,
)
from .signature_preview import (
    TOOL_NAME as SIGNATURE_CONTENT_TOOL,
)
from .signature_preview import (
    SignatureOriginalInput,
    open_signature_original,
    review_url,
)

_REFERENT_WRITE = asynccontextmanager(workspace_write_guard)
_SCOPE = "workspace.referent.write"
_SIGNATURE_SCOPE = "workspace.referent.signatures.read"


class RecipientInput(ToolInput):
    organization: str = Field(min_length=1, max_length=500)
    address: str = Field(min_length=1, max_length=500)
    directory_id: str | None = Field(default=None, max_length=128)


class LetterFields(ToolInput):
    workflow_kind: AIReferentWorkflowKind = "delivery"
    subject: str = Field(default="", max_length=300)
    recipient_organization: str = Field(default="", max_length=300)
    recipient_address: str = Field(default="", max_length=500)
    route: AIReferentRoute
    note: str = Field(default="", max_length=5000)
    reviewer_user_id: UUID | None = None
    final_reviewer_user_id: UUID | None = None
    mailing_recipients: list[RecipientInput] | None = Field(
        default=None, min_length=2, max_length=50,
    )


class CreateLetter(ActionInput, LetterFields):
    pass


class EditLetter(ActionInput, LetterFields):
    letter_id: UUID
    expected_revision: int = Field(ge=1)


class LetterAction(ActionInput):
    letter_id: UUID
    expected_revision: int = Field(ge=1)
    action: AIReferentAction
    comment: str = Field(default="", max_length=2000)
    recipient_id: UUID | None = None
    mailing: bool | None = None


class LetterContextInput(ToolInput):
    letter_id: UUID


class SignatureInboxInput(ToolInput):
    query: str = Field(default="", max_length=200)
    offset: int = Field(default=0, ge=0, le=10000)
    limit: int = Field(default=20, ge=1, le=20)


class RecipientSearch(ToolInput):
    query: str = Field(default="", max_length=160)
    category: Literal["", "ministries", "agencies", "committees", "other", "international"] = ""
    offset: int = Field(default=0, ge=0, le=10000)
    limit: int = Field(default=15, ge=1, le=30)


class LetterOptionsInput(ToolInput):
    pass


def letter_receipt(result: AIReferentLetterResponse, message: str) -> JsonDict:
    return obj({
        "resourceId": result.id,
        "status": result.status,
        "revision": result.revision,
        "displayNumber": result.display_number,
        "message": message,
        "availableActions": result.available_actions,
        "submissionBlockReason": result.submission_block_reason,
    })


async def create(ctx: ActionContext, params: CreateLetter) -> JsonDict:
    await ctx.require("ai_referent", "create")
    if params.mailing_recipients and not ctx.settings.ai_referent_mailing_enabled:
        raise AIReferentServiceError(409, "Рассылки пока отключены на сервере.")
    values = params.model_dump(by_alias=True, exclude={"request_id"})
    values["operationId"] = params.request_id
    payload = CreateAIReferentLetterRequest.model_validate(values)
    async with _REFERENT_WRITE(ctx.connection):
        result = await create_letter(ctx.connection, ctx.user, payload)
    ctx.emit("ai_referent.created", result.id)
    return letter_receipt(
        result, "Черновик создан. Для согласования нужен основной проверенный DOCX.",
    )


async def edit(ctx: ActionContext, params: EditLetter) -> JsonDict:
    await ctx.require("ai_referent", "edit")
    values = params.model_dump(by_alias=True, exclude={"request_id", "letter_id"})
    values["operationId"] = params.request_id
    payload = UpdateAIReferentLetterRequest.model_validate(values)
    async with _REFERENT_WRITE(ctx.connection):
        result = await update_letter(
            ctx.connection, ctx.user, params.letter_id, payload,
            mailing_enabled=ctx.settings.ai_referent_mailing_enabled,
        )
    ctx.emit("ai_referent.updated", result.id)
    return letter_receipt(result, "Реквизиты письма сохранены.")


async def act(ctx: ActionContext, params: LetterAction) -> JsonDict:
    # The domain service selects the precise create/edit/approve/admin permission
    # and verifies the assigned reviewer, document checks and current route stage.
    await ctx.require("ai_referent", "view")
    payload = AIReferentActionRequest(
        action=params.action, comment=params.comment, expected_revision=params.expected_revision,
        operation_id=params.request_id, recipient_id=params.recipient_id, mailing=params.mailing,
    )
    async with _REFERENT_WRITE(ctx.connection):
        result = await act_on_letter(
            ctx.connection, ctx.user, params.letter_id, payload, allow_signature_approval=False,
        )
    ctx.emit("ai_referent.updated", result.id)
    return letter_receipt(
        result,
        "Действие выполнено. Очередь подготовки или доставки не означает, что письмо отправлено.",
    )


async def signature_inbox(ctx: ActionContext, params: SignatureInboxInput) -> JsonDict:
    page = await load_letters(
        ctx.connection, ctx.user, awaiting_my_signature=True,
        query=params.query, offset=params.offset, limit=params.limit,
    )
    items: list[JsonDict] = []
    for letter in page.letters:
        letter_url = review_url(ctx.settings, letter.id)
        primary = next(
            (file for file in letter.attachments if file.document_role == "primary"), None,
        )
        document = None if primary is None else {
            "fileName": primary.file_name,
            "byteSize": primary.byte_size,
            "openUrl": letter_url + "&" + urlencode({"mobileAttachment": primary.id}),
        }
        items.append(obj({
            "letterId": letter.id, "subject": letter.subject, "author": letter.created_by_name,
            "workflowKind": letter.workflow_kind, "status": letter.status,
            "revision": letter.revision,
            "availableActions": letter.available_actions, "reviewUrl": letter_url,
            "primaryDocument": document,
        }))
    return obj({"items": items, "total": page.total_count, "offset": params.offset})


async def recipients(ctx: ActionContext, params: RecipientSearch) -> JsonDict:
    await ctx.require("ai_referent", "view")
    page = await load_recipients(
        ctx.connection, params.query, params.category, params.offset, params.limit,
    )
    return obj(page.model_dump(mode="json", by_alias=True))


async def options(ctx: ActionContext, params: LetterOptionsInput) -> JsonDict:
    del params
    await ctx.require("ai_referent", "view")
    bindings = (await ctx.connection.execute(
        select(ai_referent_reviewers, users).join(
            users, users.c.id == ai_referent_reviewers.c.user_id,
        ).where(
            ai_referent_reviewers.c.enabled.is_(True), users.c.status == "active",
        ).order_by(ai_referent_reviewers.c.key).limit(50)
    )).mappings().all()
    reviewers: list[JsonDict] = []
    # Reuse the authoritative active/module permission validation without exposing
    # Telegram identities, runtime settings, credentials or reviewer configuration.
    for row in bindings:
        try:
            key = await _validate_reviewer(ctx.connection, row["user_id"])
        except AIReferentServiceError:
            continue
        reviewers.append(obj({
            "userId": str(row["user_id"]), "name": row["full_name"], "key": key,
        }))
    authority = await read_authority_status(ctx.connection)
    return obj({
        "reviewers": reviewers,
        "writable": authority.writable,
        "writeBlockReason": authority.detail,
        "mailingEnabled": ctx.settings.ai_referent_mailing_enabled,
        "requiredDocument": "Основной DOCX, загруженный в письмо и проверенный роботом.",
        "deliveryRule": (
            "Для Бобура обязателен предварительный согласующий; утверждение не обходит "
            "подтверждение итогового PDF и существующий этап отправки."
        ),
    })


async def context(ctx: ActionContext, params: LetterContextInput) -> JsonDict:
    await ctx.require("ai_referent", "view")
    row = await _letter_row(ctx.connection, params.letter_id)
    permissions = (await module_permissions_for_user(ctx.connection, ctx.user))["ai_referent"]
    if not _may_view(row, ctx.user, may_operate=permissions.get("admin", False)):
        raise AIReferentServiceError(404, "Исходящее письмо не найдено.")
    files = await _letter_attachments(ctx.connection, params.letter_id)
    primary_count = sum(
        item.document_role == "primary" and item.file_name.lower().endswith(".docx")
        for item in files
    )
    # letter_check()/load_letter() can enqueue a preflight check; this lookup
    # deliberately reads existing checks only, including in a READ ONLY transaction.
    revision = await ctx.connection.scalar(select(ai_referent_configuration.c.revision))
    checks = ai_referent_document_checks
    check = (await ctx.connection.execute(
        select(checks).join(
            attachments,
            (attachments.c.sha256 == checks.c.sha256)
            & (attachments.c.uploaded_by_user_id == checks.c.user_id),
        ).where(
            attachments.c.owner_type == "ai_referent_letter",
            attachments.c.owner_id == params.letter_id,
            attachments.c.document_role == "primary",
            checks.c.workflow_kind == row["workflow_kind"],
            checks.c.configuration_revision == (revision or 1),
        ).order_by(checks.c.created_at.desc()).limit(1)
    )).mappings().first()
    actions, can_edit = _available_actions(
        row, ctx.user, may_approve=permissions.get("approve", False),
        attachment_count=primary_count, may_operate=permissions.get("admin", False),
        replacement_file_ready=await _replacement_ready(ctx.connection, row),
    )
    mailing = (
        await load_recipients_for_letter(ctx.connection, params.letter_id)
        if row.get("is_mailing") else None
    )
    if mailing and any(item.status != "draft" for item in mailing):
        actions = []
        if any(item.status == "queued" for item in mailing) and (
            permissions.get("admin", False)
            or (row["created_by_user_id"] == ctx.user.id and permissions.get("edit", False))
        ):
            actions.append("stop_mailing")
        if permissions.get("admin", False):
            if any(item.status == "failed" for item in mailing) and row["status"] != "sending":
                actions.append("retry_recipient")
            if any(item.status == "unknown" for item in mailing) and row["status"] != "sending":
                actions.extend(("confirm_recipient_sent", "confirm_recipient_not_sent"))
    if not permissions.get("edit", False):
        can_edit = False
        actions = [item for item in actions if item not in {"submit", "cancel"}]
    block = _submission_block_reason(row, primary_count, check) if can_edit else ""
    if block:
        actions = [item for item in actions if item != "submit"]
    retry_block = ""
    if (
        not mailing and row["status"] == "failed" and row["workflow_kind"] == "delivery"
        and permissions.get("admin", False)
    ):
        _, retry_block = await failed_delivery_retry_plan(ctx.connection, row)
        if not retry_block:
            actions.append("retry_failed_delivery")
    authority = await read_authority_status(ctx.connection)
    if not authority.writable:
        actions = []
        can_edit = False
    return obj({
        "resourceId": str(row["id"]), "subject": row["subject"], "status": row["status"],
        "revision": row["revision"], "workflowKind": row["workflow_kind"], "route": row["route"],
        "recipientOrganization": row["recipient_organization"],
        "recipientAddress": row["recipient_address"],
        "reviewerUserId": str(row["reviewer_user_id"]) if row["reviewer_user_id"] else None,
        "finalReviewerUserId": (
            str(row["final_reviewer_user_id"]) if row.get("final_reviewer_user_id") else None
        ),
        "availableActions": actions, "canEdit": can_edit,
        "submissionBlockReason": block, "retryBlockReason": retry_block,
        "writeBlockReason": authority.detail,
        "documentCheckStatus": check["status"] if check else None,
        "attachmentCount": len(files),
        "attachments": [
            {"id": item.id, "fileName": item.file_name, "documentRole": item.document_role}
            for item in files[:20]
        ],
        "mailingRecipients": [
            {"id": str(item.id), "organization": item.organization,
             "address": item.address, "status": item.status}
            for item in mailing or []
        ],
    })


TOOLS = (
    tool(
        SIGNATURE_CONTENT_TOOL, SIGNATURE_CONTENT_SCOPE, "ai_referent", SignatureOriginalInput,
        open_signature_original,
        "Открыть оригинал DOCX текущего письма на подпись прямо в Claude. Введите letterId и "
        "expectedRevision из личной очереди. Помощник показывает страницу и её исходный текст. "
        "Для одобрения подписи пользователь открывает reviewUrl и подтверждает решение "
        "в Workspace.",
        read_only=True,
    ),
    tool(
        "list_my_referent_signatures", _SIGNATURE_SCOPE, "ai_referent", SignatureInboxInput,
        signature_inbox,
        "Моя очередь писем на подпись. Для чтения оригинала в Claude используйте "
        "open_referent_signature_original с letterId и revision. primaryDocument.openUrl "
        "открывает оригинал в Workspace. reviewUrl открывает карточку для личного подтверждения.",
        read_only=True,
    ),
    tool(
        "get_referent_write_options", _SCOPE, "ai_referent", LetterOptionsInput, options,
        "Согласующие и ограничения официальных писем. Не изменяет настройки и документы.",
        read_only=True,
    ),
    tool(
        "search_referent_recipients", _SCOPE, "ai_referent", RecipientSearch, recipients,
        "Найти точную организацию, адрес и канал в адресной книге; не угадывайте адресатов.",
        read_only=True,
    ),
    tool(
        "get_referent_action_context", _SCOPE, "ai_referent", LetterContextInput, context,
        "Текущая ревизия, доступные действия и требования письма без запуска проверки DOCX.",
        read_only=True,
    ),
    tool(
        "create_referent_letter", _SCOPE, "ai_referent", CreateLetter, create,
        "Создать черновик официального письма/заявки на подпись. Для submit нужен существующий "
        "основной DOCX в Workspace и успешная проверка робота; текст note не заменяет документ.",
    ),
    tool(
        "edit_referent_letter", _SCOPE, "ai_referent", EditLetter, edit,
        "Сохранить полные реквизиты своего редактируемого черновика с expectedRevision. "
        "Не изменяет загруженный DOCX; сохраняйте все прежние реквизиты, которые нужны.",
    ),
    tool(
        "act_on_referent_letter", _SCOPE, "ai_referent", LetterAction, act,
        "Выполнить одно доступное действие письма на текущей ревизии. Не обходить согласующих, "
        "проверку DOCX или подтверждение итогового PDF. Одобрение, которое запускает подпись, "
        "согласующий подтверждает лично в карточке Workspace. Перед этим откройте оригинал. "
        "send/release_delivery ставят задание в "
        "очередь; confirm/mark_sent допустимы только по явно сообщённой пользователем сверке. "
        "Для возврата/отказа/повтора нужна содержательная причина, требуемая системой.",
        destructive=True, open_world=True,
    ),
)
