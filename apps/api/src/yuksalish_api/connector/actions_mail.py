# ruff: noqa: RUF001
"""Owner-only personal mail actions; provider delivery stays in the existing worker."""

from uuid import UUID

from pydantic import Field, model_validator
from sqlalchemy import select

from ..access_control import module_permissions_for_user
from ..errors import WorkspaceRepositoryError
from ..gmail_client import GmailClient
from ..mail_connection_service import connection_info
from ..mail_crypto import mail_configured
from ..mail_delivery import queue_send
from ..mail_schemas import MailDraft, MailDraftWrite, MailFields, MailSend
from ..mail_service import draft_row, fields_from_row, save_draft
from ..mail_tables import mail_drafts, mail_files
from .action_types import ActionContext, ActionInput, ToolInput, tool
from .contracts import JsonDict, obj

_SCOPE = "workspace.mail.send"


class MailFieldsInput(ToolInput):
    to: list[str] = Field(default_factory=list, max_length=50)
    cc: list[str] = Field(default_factory=list, max_length=50)
    bcc: list[str] = Field(default_factory=list, max_length=50)
    subject: str = Field(default="", max_length=500)
    body: str = Field(default="", max_length=100000)

    @model_validator(mode="after")
    def valid_mail_fields(self) -> "MailFieldsInput":
        MailFields.model_validate(self.model_dump(include={"to", "cc", "bcc", "subject", "body"}))
        return self


class SaveMailDraft(ActionInput, MailFieldsInput):
    draft_id: UUID | None = None
    expected_revision: int = Field(default=0, ge=0)


class SendMailDraft(ActionInput):
    draft_id: UUID
    expected_revision: int = Field(ge=1)


class SendTextMail(ActionInput, MailFieldsInput):
    pass


class MailContextInput(ToolInput):
    draft_id: UUID | None = None
    offset: int = Field(default=0, ge=0, le=10000)
    limit: int = Field(default=15, ge=1, le=30)


def mail_receipt(result: MailDraft, message: str) -> JsonDict:
    return obj({
        "resourceId": result.id, "status": result.status, "revision": result.revision,
        "message": message,
    })


async def _save_plain(ctx: ActionContext, payload: MailDraftWrite) -> MailDraft:
    client = GmailClient(ctx.settings)
    try:
        return await save_draft(ctx.connection, ctx.user, ctx.settings, client, payload)
    finally:
        await client.aclose()


async def save(ctx: ActionContext, params: SaveMailDraft) -> JsonDict:
    await ctx.require("mail", "create")
    await ctx.require("mail", "edit")
    if not mail_configured(ctx.settings):
        raise WorkspaceRepositoryError(503, "Личная почта Gmail не настроена на сервере")
    payload = MailDraftWrite(
        request_id=params.draft_id or params.request_id, expected_revision=params.expected_revision,
        to=params.to, cc=params.cc, bcc=params.bcc, subject=params.subject, body=params.body,
    )
    # No reply_message_id is accepted: reply discovery could perform a Gmail HTTP
    # request or token refresh inside the action transaction. Plain drafts are DB-only.
    result = await _save_plain(ctx, payload)
    return mail_receipt(result, "Черновик сохранён в личной почте. Отправка ещё не выполнялась.")


async def send(ctx: ActionContext, params: SendMailDraft) -> JsonDict:
    await ctx.require("mail", "create")
    await ctx.require("mail", "edit")
    result = await queue_send(
        ctx.connection, ctx.user, ctx.settings, params.draft_id,
        MailSend(operation_id=params.request_id, expected_revision=params.expected_revision),
    )
    return mail_receipt(
        result, "Письмо передано в очередь личного Gmail. Отправку выполнит почтовый worker.",
    )


async def send_text(ctx: ActionContext, params: SendTextMail) -> JsonDict:
    await ctx.require("mail", "create")
    await ctx.require("mail", "edit")
    # A rollback rolls back both the draft and its queued send; the connector
    # receipt prevents retries of this request from making a second delivery.
    result = await _save_plain(
        ctx,
        MailDraftWrite(
            request_id=params.request_id, expected_revision=0,
            to=params.to, cc=params.cc, bcc=params.bcc, subject=params.subject, body=params.body,
        ),
    )
    result = await queue_send(
        ctx.connection, ctx.user, ctx.settings, UUID(result.id),
        MailSend(operation_id=params.request_id, expected_revision=result.revision),
    )
    return mail_receipt(
        result, "Текстовое письмо поставлено в очередь личного Gmail; это ещё не доставка.",
    )


async def context(ctx: ActionContext, params: MailContextInput) -> JsonDict:
    await ctx.require("mail", "view")
    info = await connection_info(ctx.connection, ctx.user, ctx.settings)
    result: JsonDict = {
        "connection": obj(info.model_dump(mode="json", by_alias=True)),
        "note": "Работа доступна только с собственным подключённым Gmail сотрудника.",
    }
    if not info.account_id:
        result["drafts"] = []
        return result
    if params.draft_id is not None:
        # Owner-only object permission applies even to global administrators.
        row = await draft_row(ctx.connection, ctx.user, params.draft_id)
        fields = fields_from_row(ctx.settings, row)
        permissions = (await module_permissions_for_user(ctx.connection, ctx.user))["mail"]
        editable = row["status"] in {"draft", "failed"} and permissions.get("edit", False)
        files = (await ctx.connection.execute(
            select(mail_files.c.id, mail_files.c.file_name, mail_files.c.size_bytes)
            .where(mail_files.c.draft_id == params.draft_id)
            .order_by(mail_files.c.id).limit(21)
        )).mappings().all()
        result["draft"] = obj({
            "id": str(row["id"]), "revision": row["revision"], "status": row["status"],
            "subject": fields.subject, "to": fields.to, "cc": fields.cc, "bcc": fields.bcc,
            "bodyLength": len(fields.body),
            "attachments": [
                {"id": str(item["id"]), "fileName": item["file_name"],
                 "sizeBytes": item["size_bytes"]}
                for item in files[:20]
            ],
            "attachmentsTruncated": len(files) > 20,
            "error": row["error"],
            "canEdit": editable,
            "canSend": (
                editable and permissions.get("create", False) and info.sending_enabled
                and info.configured and not info.reconnect_required
            ),
        })
        return result
    rows = (await ctx.connection.execute(
        select(mail_drafts).where(
            mail_drafts.c.owner_user_id == ctx.user.id,
        ).order_by(mail_drafts.c.updated_at.desc(), mail_drafts.c.id.desc())
        .offset(params.offset).limit(params.limit + 1)
    )).mappings().all()
    result["drafts"] = [
        obj({
            "id": str(row["id"]), "subject": fields_from_row(ctx.settings, row).subject,
            "status": row["status"], "revision": row["revision"],
            "updatedAt": row["updated_at"].isoformat(),
        })
        for row in rows[:params.limit]
    ]
    result["hasMore"] = len(rows) > params.limit
    return result


TOOLS = (
    tool(
        "get_personal_mail_context", _SCOPE, "mail", MailContextInput, context,
        "Собственный Gmail, до 30 черновиков или точный черновик с текущей ревизией. "
        "Никаких чужих аккаунтов, подключений OAuth или сетевых запросов к Gmail.",
        read_only=True,
    ),
    tool(
        "save_personal_mail_draft", _SCOPE, "mail", SaveMailDraft, save,
        "Создать или обновить текстовый черновик только в собственном Gmail. Для изменения "
        "укажите draftId и expectedRevision из get_personal_mail_context; передавайте полный "
        "текст и все нужные адреса. Не отправляет письмо, не принимает URL/файлы "
        "или replyMessageId.",
    ),
    tool(
        "send_personal_mail_draft", _SCOPE, "mail", SendMailDraft, send,
        "Поставить собственный существующий черновик текущей ревизии в очередь Gmail. "
        "Существующие вложения и подписанные документы сохраняются и проверяются системой. "
        "queued не означает доставку; при unknown нельзя повторять без отдельной сверки "
        "в Workspace.",
        open_world=True,
    ),
    tool(
        "send_personal_text_mail", _SCOPE, "mail", SendTextMail, send_text,
        "Создать и поставить в очередь новое текстовое письмо с точными email-адресами и темой "
        "из собственного подключённого Gmail. Без вложений и без обхода официального AI Referent. "
        "Используйте только если пользователь явно поручил отправку; queued ещё не доставка.",
        open_world=True,
    ),
)
