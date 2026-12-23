"""Local document registry and explicit assignment contracts."""

import re
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, field_validator, model_validator

from .workspace_schemas import ApiModel, AttachmentResponse, TaskReturnResponse, TaskStatus

DocumentDirection = Literal["incoming", "outgoing"]


class IncomingExecution(ApiModel):
    task_id: UUID
    status: TaskStatus
    due_at: datetime | None
    assignee_id: UUID
    assignee_name: str
    author_id: UUID


class IncomingDocument(ApiModel):
    id: UUID
    revision: int
    number: str
    subject: str
    sender: str
    received_at: datetime | None
    registered_at: datetime | None = None
    added_at: datetime | None = None
    source: str
    direction: DocumentDirection = "incoming"
    registration_date: date | None = None
    files_expected: bool = False
    execution: IncomingExecution | None = None
    can_assign: bool = False
    can_open_task: bool = False


class IncomingDocumentFile(ApiModel):
    id: UUID
    name: str
    byte_size: int
    sha256: str


class IncomingExecutionDetail(ApiModel):
    description: str
    result_text: str | None
    co_assignee_ids: list[str]
    latest_return: TaskReturnResponse | None
    files: list[AttachmentResponse]
    can_submit: bool
    can_accept: bool
    can_return: bool


class IncomingDocumentDetail(ApiModel):
    document: IncomingDocument
    files: list[IncomingDocumentFile]
    execution_detail: IncomingExecutionDetail | None = None


class IncomingDocumentPage(ApiModel):
    documents: list[IncomingDocument]
    total: int
    offset: int
    limit: int
    can_register: bool = False


class RegisterDocument(ApiModel):
    operation_id: UUID
    direction: DocumentDirection
    number: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    subject: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    counterparty: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300),
    ]
    registration_date: date

    @field_validator("registration_date", mode="before")
    @classmethod
    def require_calendar_date(cls, value: object) -> str:
        if not isinstance(value, str) or re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value) is None:
            raise ValueError("Укажите календарную дату")
        return value

    @field_validator("number", "subject", "counterparty")
    @classmethod
    def require_printable_text(cls, value: str) -> str:
        if not value.isprintable():
            raise ValueError("Текст содержит недопустимые символы")
        return value


class IncomingDocumentAssign(ApiModel):
    operation_id: UUID
    expected_revision: int = Field(ge=1)
    instruction: str = Field(min_length=1, max_length=10_000)
    assignee_id: UUID
    co_assignee_ids: list[UUID] = Field(default_factory=list, max_length=50)
    file_ids: list[UUID] = Field(max_length=100)
    due_at: datetime

    @field_validator("instruction")
    @classmethod
    def clean_instruction(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Укажите поручение")
        return value

    @field_validator("due_at")
    @classmethod
    def aware_deadline(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Срок должен содержать часовой пояс")
        return value

    @model_validator(mode="after")
    def distinct_participants(self) -> "IncomingDocumentAssign":
        if len(set(self.co_assignee_ids)) != len(self.co_assignee_ids):
            raise ValueError("Соисполнители не должны повторяться")
        if self.assignee_id in self.co_assignee_ids:
            raise ValueError("Основной исполнитель уже участвует в поручении")
        if len(set(self.file_ids)) != len(self.file_ids):
            raise ValueError("Документы не должны повторяться")
        return self
