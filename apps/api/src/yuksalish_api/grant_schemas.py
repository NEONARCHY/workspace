"""Grant preparation and its three explicit review decisions."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator

from .workspace_schemas import ApiModel, AttachmentResponse

GrantStatus = Literal[
    "launch_review",
    "launch_revision",
    "launch_rejected",
    "in_progress",
    "needs_revision",
    "author_review",
    "leader_review",
    "chair_review",
    "completed",
]


class GrantRegistry(ApiModel):
    stage: Literal["planned", "submitted", "ongoing", "rejected"] | None = None
    donor: str = Field(default="", max_length=240)
    country: str = Field(default="", max_length=120)
    budget_amount: str | None = Field(
        default=None, pattern=r"^(0|[1-9][0-9]{0,14})(\.[0-9]{1,2})?$", max_length=18,
    )
    budget_currency: str = Field(default="USD", pattern=r"^[A-Z]{3}$")
    submission_due_at: datetime | None = None

    @field_validator("donor", "country")
    @classmethod
    def clean_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("submission_due_at")
    @classmethod
    def aware_deadline(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("Укажите часовой пояс срока подачи")
        return value


class GrantRegistryWrite(GrantRegistry):
    expected_revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=2000)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        if len(value.strip()) < 3:
            raise ValueError("Укажите причину изменения реестра")
        return value.strip()


class GrantFields(ApiModel):
    title: str = Field(min_length=3, max_length=240)
    description: str = Field(default="", max_length=12000)
    assignee_id: UUID
    co_assignee_ids: list[UUID] = Field(default_factory=list, max_length=100)
    due_at: datetime
    checklist: list[str] = Field(default_factory=list, max_length=100)

    @field_validator("title", "description")
    @classmethod
    def clean_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("due_at")
    @classmethod
    def aware_deadline(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError("Укажите часовой пояс срока")
        return value

    @field_validator("checklist")
    @classmethod
    def clean_checklist(cls, value: list[str]) -> list[str]:
        if any(not item.strip() or len(item.strip()) > 500 for item in value):
            raise ValueError("Пункт чек-листа должен содержать от 1 до 500 символов")
        cleaned = [item.strip() for item in value]
        if len(cleaned) != len(set(cleaned)):
            raise ValueError("Пункты чек-листа не должны повторяться")
        return cleaned


class GrantCreate(GrantFields):
    request_id: UUID


class GrantEdit(GrantFields):
    expected_revision: int = Field(ge=1)


class GrantAction(ApiModel):
    action: Literal[
        "submit", "approve", "return", "comment", "check",
        "approve_launch", "return_launch", "reject_launch", "submit_launch",
        "extend_deadline", "request_deadline", "approve_deadline", "reject_deadline",
    ]
    expected_revision: int = Field(ge=1)
    text: str = Field(default="", max_length=12000)
    item_id: UUID | None = None
    completed: bool | None = None
    due_at: datetime | None = None
    request_id: UUID | None = None

    @field_validator("due_at")
    @classmethod
    def aware_deadline(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("Укажите часовой пояс срока")
        return value


class GrantChecklistItem(ApiModel):
    id: str
    title: str
    completed: bool
    completed_by_user_id: str | None = None
    completed_at: datetime | None = None


class GrantSettings(ApiModel):
    leader_user_id: str | None
    chair_user_id: str | None
    revision: int


class GrantSettingsWrite(ApiModel):
    leader_user_id: UUID
    chair_user_id: UUID
    expected_revision: int = Field(ge=0)


class GrantReviewersWrite(GrantSettingsWrite):
    expected_revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=2000)


class GrantDeadlineRequest(ApiModel):
    id: str
    requested_by_user_id: str
    old_due_at: datetime
    due_at: datetime
    reason: str
    status: Literal["pending", "approved", "rejected", "superseded"]
    decided_by_user_id: str | None
    decision_reason: str
    created_at: datetime
    decided_at: datetime | None


class GrantSummary(ApiModel):
    registry: GrantRegistry | None = None
    id: str
    title: str
    description: str
    author_user_id: str | None
    initiator_user_id: str
    workflow_version: Literal[1, 2, 3]
    launch_approved_at: datetime | None
    launch_approved_by_user_id: str | None
    assignee_id: str
    co_assignee_ids: list[str]
    leader_user_id: str | None
    chair_user_id: str | None
    historical_participant_names: dict[str, str] | None = None
    # Preserve the string contract for older desktop clients without inventing a date.
    due_at: datetime | Literal[""]
    status: GrantStatus
    revision: int
    checklist: list[GrantChecklistItem]
    result_text: str
    chat_id: str
    created_at: datetime
    updated_at: datetime
    allowed_actions: list[str]
    pending_deadline_request: GrantDeadlineRequest | None = None


class GrantEvent(ApiModel):
    id: str
    actor_user_id: str
    action: str
    text: str
    from_status: GrantStatus
    to_status: GrantStatus
    created_at: datetime
    old_due_at: datetime | None = None
    due_at: datetime | None = None


class GrantDetail(GrantSummary):
    events: list[GrantEvent]
    attachments: list[AttachmentResponse]
    deadline_requests: list[GrantDeadlineRequest] = Field(default_factory=list)
