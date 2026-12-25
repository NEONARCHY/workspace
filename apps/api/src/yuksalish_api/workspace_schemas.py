from datetime import date, datetime
from typing import Any, Generic, Literal, TypeVar
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator


def to_camel(value: str) -> str:
    first, *rest = value.split("_")
    return first + "".join(word.capitalize() for word in rest)


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


ApprovalArchiveStatus = Literal["completed", "cancelled", "finished"]
ApprovalArchiveScope = Literal["all", "mine"]
ArchiveItem = TypeVar("ArchiveItem")


class ArchivePage(ApiModel, Generic[ArchiveItem]):
    items: list[ArchiveItem]
    total: int
    offset: int


class ApprovalArchiveCounts(ApiModel):
    completed: int = 0
    cancelled: int = 0


class PaymentArchiveYearTotal(ApiModel):
    year: int
    status: Literal["completed", "cancelled"]
    currency: str
    amount: str


class PaymentArchiveYears(ApiModel):
    current_year: int
    totals: list[PaymentArchiveYearTotal]


class WorkspaceApprovalArchiveCounts(ApiModel):
    payments: ApprovalArchiveCounts
    trips: ApprovalArchiveCounts


class TripMapEntry(ApiModel):
    id: str
    number: str
    status: Literal["approved"]
    destination: str
    start_date: date
    end_date: date
    employee_ids: list[str]


class TripMapResponse(ApiModel):
    items: list[TripMapEntry]


class PersonResponse(ApiModel):
    id: str
    username: str
    name: str
    initials: str
    role: str
    department_id: str | None
    position_id: str | None
    job_title: str | None
    color: str
    status: Literal["pending", "active", "blocked", "archived"]
    avatar_version: str | None = None
    admin_mode_enabled: bool | None = None


class ProfileAvatarResponse(ApiModel):
    avatar_version: str


class ModulePermissionSet(ApiModel):
    view: bool
    create: bool
    edit: bool
    approve: bool
    admin: bool


class EffectiveModuleAccessResponse(ApiModel):
    module_key: str
    permissions: ModulePermissionSet


class WorkflowPositionResponse(ApiModel):
    id: str
    name: str


class DevelopmentSessionRequest(ApiModel):
    username: str = Field(min_length=1, max_length=64)


class SessionResponse(ApiModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: PersonResponse


class ChatPermissions(ApiModel):
    send_messages: bool = True
    upload_files: bool = True
    invite_members: bool = False
    manage_members: bool = False
    edit_info: bool = False
    manage_messages: bool = False


class ChatMemberResponse(ApiModel):
    user_id: str
    role: Literal["owner", "moderator", "member"]
    permissions: ChatPermissions


ChatAvatarIconKey = Literal[
    "team",
    "plane",
    "project",
    "briefcase",
    "building",
    "globe",
    "calendar",
    "document",
    "target",
    "compass",
    "star",
    "sparkles",
]


class UpdateChatAvatarRequest(ApiModel):
    avatar_icon_key: ChatAvatarIconKey | None


class CreateChatRequest(ApiModel):
    kind: Literal["direct", "group"]
    title: str = Field(default="", max_length=240)
    description: str = Field(default="", max_length=4000)
    member_ids: list[UUID] = Field(min_length=1, max_length=200)
    avatar_icon_key: ChatAvatarIconKey | None = None

    @model_validator(mode="after")
    def validate_chat(self) -> "CreateChatRequest":
        self.title = self.title.strip()
        if len(set(self.member_ids)) != len(self.member_ids):
            raise ValueError("Duplicate chat members")
        if self.kind == "group" and not self.title:
            raise ValueError("Group title is required")
        if self.kind == "direct" and len(self.member_ids) != 1:
            raise ValueError("Select exactly one colleague")
        if self.kind == "direct" and self.avatar_icon_key is not None:
            raise ValueError("Direct chats use the colleague's profile avatar")
        return self


class UpdateChatRequest(ApiModel):
    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=4000)

    @field_validator("title")
    @classmethod
    def nonblank_title(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Group title is required")
        return value.strip()


class AddChatMembersRequest(ApiModel):
    member_ids: list[UUID] = Field(min_length=1, max_length=200)
    show_history: bool = False


class SetChatMemberRequest(ApiModel):
    role: Literal["moderator", "member"]
    permissions: ChatPermissions


class TransferChatOwnerRequest(ApiModel):
    user_id: UUID


class ChatSummaryResponse(ApiModel):
    id: str
    title: str
    kind: Literal["direct", "group", "department", "project", "task", "approval"]
    context_type: str | None = None
    context_id: str | None = None
    preview: str
    time: str
    last_message_at: datetime | None = None
    unread: int
    first_unread_message_id: str | None = None
    description: str = ""
    owner_id: str | None = None
    can_delete: bool = False
    can_leave: bool = False
    avatar_icon_key: ChatAvatarIconKey | None = None
    can_edit_avatar: bool = False
    can_add_members: bool = False
    can_remove_members: bool = False
    members: list[ChatMemberResponse] = Field(default_factory=list)
    permissions: ChatPermissions = Field(default_factory=ChatPermissions)


class MessageReactionResponse(ApiModel):
    emoji: str = Field(min_length=1, max_length=16)
    count: int = Field(ge=1)
    reacted_by_current_user: bool = False
    reactor_user_ids: list[str] = Field(default_factory=list)


class ForwardedContentResponse(ApiModel):
    kind: Literal["message", "feed"]
    author_id: str | None
    author_name: str
    post_id: str | None = None
    title: str | None = None
    available: bool = True


class ForwardMessageRequest(ApiModel):
    request_id: UUID
    kind: Literal["message", "feed"]
    source_id: UUID


class ZoomInvitationParticipant(ApiModel):
    user_id: str
    response: Literal["pending", "accepted", "declined"] = "pending"


class ZoomInvitationResponse(ApiModel):
    meeting_id: str
    topic: str
    starts_at: datetime
    ends_at: datetime
    timezone: str
    status: str
    organizer_id: str | None
    participants: list[ZoomInvitationParticipant] = Field(default_factory=list)
    join_url: str | None = None
    passcode: str | None = None
    response: Literal["pending", "accepted", "declined"] | None = None
    can_respond: bool = False
    available: bool = True


class ZoomInvitationReplyRequest(ApiModel):
    response: Literal["accepted", "declined"]


class MessageEntity(ApiModel):
    type: Literal["bold", "italic", "underline", "strikethrough", "code", "quote", "link"]
    offset: int = Field(ge=0, strict=True)
    length: int = Field(gt=0, strict=True)
    url: str | None = Field(default=None, max_length=2048)

    @model_validator(mode="after")
    def safe_link(self) -> "MessageEntity":
        if self.type == "link":
            try:
                parts = urlsplit(self.url or "")
                valid = parts.scheme.lower() in {"https", "http"} and bool(parts.hostname)
            except ValueError:
                valid = False
            if not valid or any(ord(c) <= 32 for c in (self.url or "")):
                raise ValueError("Link must be an absolute HTTP(S) URL")
        elif self.url is not None:
            raise ValueError("Only link entities may contain a URL")
        return self


class MessageQuote(ApiModel):
    offset: int = Field(ge=0, strict=True)
    text: str = Field(min_length=1, max_length=4096)

    @field_validator("text")
    @classmethod
    def valid_unicode(cls, value: str) -> str:
        value.encode("utf-16-le")
        return value


class MessageReadReceiptResponse(ApiModel):
    user_id: str
    name: str
    read_at: datetime


class ChatMessageResponse(ApiModel):
    entities: list[MessageEntity] = Field(default_factory=list)
    reply_quote: MessageQuote | None = None
    pin_protected: bool = False
    pin_hidden_for_me: bool = False
    can_unpin_for_self: bool = False
    can_unpin_for_all: bool = False
    id: str
    chat_id: str
    author_id: str
    body: str
    forwarded: ForwardedContentResponse | None = None
    zoom_invitation: ZoomInvitationResponse | None = None
    system_kind: Literal["member_left", "ownership_transferred", "task_deadline_request"] | None = (
        None
    )
    time: str
    created_at: datetime
    own: bool
    read_by_recipient: bool = False
    reply_to_message_id: str | None = None
    mention_user_ids: list[str] = Field(default_factory=list)
    edited_at: datetime | None = None
    deleted_at: datetime | None = None
    revision: int = 1
    can_edit: bool = False
    can_delete: bool = False
    reactions: list[MessageReactionResponse] = Field(default_factory=list)
    is_pinned: bool = False
    pinned_at: datetime | None = None
    pinned_by_user_id: str | None = None
    can_pin: bool = False


class LinkPreviewResponse(ApiModel):
    url: str
    canonical_url: str
    kind: Literal["page", "video", "youtube", "instagram"]
    title: str
    description: str = ""
    site_name: str
    image_url: str | None = None
    embed_url: str | None = None


AttachmentOwnerType = Literal[
    "grant",
    "message",
    "task",
    "project",
    "approval_request",
    "absence",
    "ai_referent_letter",
    "project_funding_request",
]


class AttachmentResponse(ApiModel):
    id: str
    owner_type: AttachmentOwnerType
    owner_id: str
    file_name: str
    content_type: str
    byte_size: int
    sha256: str
    uploaded_by_user_id: str
    document_role: Literal["general", "primary", "additional"] = "general"
    media_kind: Literal["file", "voice"] = "file"
    media_duration_ms: int | None = Field(default=None, ge=500, le=600_000)
    media_codec: Literal["opus"] | None = None
    image_width: int | None = Field(default=None, ge=1, le=100_000)
    image_height: int | None = Field(default=None, ge=1, le=100_000)
    created_at: datetime


CHAT_MESSAGE_PAGE_SIZE = 15
CHAT_MESSAGE_PREVIEW_LENGTH = 240
CHAT_MESSAGE_PIN_LIMIT = 50
CHAT_MESSAGE_SEARCH_CHAT_LIMIT = 1000


class ChatMessagePreview(ApiModel):
    id: str
    chat_id: str
    author_id: str
    body: str = Field(max_length=CHAT_MESSAGE_PREVIEW_LENGTH)
    time: str
    created_at: datetime
    pinned_at: datetime | None = None
    is_pinned: bool = False
    pin_hidden_for_me: bool = False
    attachment_name: str | None = None


class ChatMessagePageResponse(ApiModel):
    messages: list[ChatMessageResponse] = Field(max_length=CHAT_MESSAGE_PAGE_SIZE)
    attachments: list[AttachmentResponse]
    has_older: bool
    has_newer: bool
    pins: list[ChatMessagePreview] = Field(max_length=CHAT_MESSAGE_PIN_LIMIT)
    reply_previews: list[ChatMessagePreview] = Field(max_length=CHAT_MESSAGE_PAGE_SIZE)


class ChatMessageSearchResponse(ApiModel):
    chat_ids: list[str] = Field(max_length=CHAT_MESSAGE_SEARCH_CHAT_LIMIT)


class SendMessageRequest(ApiModel):
    entities: list[MessageEntity] = Field(default_factory=list, max_length=128)
    reply_quote: MessageQuote | None = None
    body: str = Field(min_length=1, max_length=20_000)
    reply_to_message_id: UUID | None = None
    mention_user_ids: list[UUID] = Field(default_factory=list, max_length=100)

    @field_validator("body")
    @classmethod
    def message_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Message must not be blank")
        return stripped

    @model_validator(mode="after")
    def valid_rich_text(self) -> "SendMessageRequest":
        # JS selections use UTF-16, not Python code-point offsets. No split emoji.
        boundaries = {0}
        size = 0
        for char in self.body:
            size += len(char.encode("utf-16-le")) // 2
            boundaries.add(size)
        if size > 20_000:
            raise ValueError("Message is too long")
        for entity in self.entities:
            if entity.offset not in boundaries or entity.offset + entity.length not in boundaries:
                raise ValueError("Formatting range is outside the message or splits a character")
        if self.reply_quote and self.reply_to_message_id is None:
            raise ValueError("A quote requires a reply message")
        return self


class EditMessageRequest(SendMessageRequest):
    expected_revision: int = Field(ge=1)


class DeleteMessageRequest(ApiModel):
    expected_revision: int = Field(ge=1)


class MessageReactionRequest(ApiModel):
    emoji: str = Field(min_length=1, max_length=16)


class PinMessageRequest(ApiModel):
    pinned: bool
    scope: Literal["all", "self"] = "all"

    @model_validator(mode="after")
    def valid_scope(self) -> "PinMessageRequest":
        if self.scope == "self" and self.pinned:
            raise ValueError("Personal scope only hides an existing pin")
        return self


TaskStatus = Literal[
    "new",
    "in_progress",
    "awaiting_review",
    "completed",
    "overdue",
    "cancelled",
]


TaskParticipantRole = Literal["co_assignee", "observer"]


class TaskParticipantResponse(ApiModel):
    user_id: str
    role: TaskParticipantRole


class TaskChecklistItemResponse(ApiModel):
    id: str
    title: str
    is_completed: bool
    sort_order: int
    created_by_user_id: str
    completed_by_user_id: str | None
    completed_at: datetime | None
    created_at: datetime


class TaskCommentResponse(ApiModel):
    id: str
    author_user_id: str
    body: str
    created_at: datetime
    edited_at: datetime | None
    reactions: list[MessageReactionResponse] = Field(default_factory=list)


class TaskDependencyResponse(ApiModel):
    depends_on_task_id: str
    dependency_kind: Literal["blocks", "relates"]
    title: str
    status: TaskStatus


class TaskCycleResponse(ApiModel):
    id: str
    title: str
    schedule_kind: Literal["daily", "weekly", "monthly", "calendar"]
    interval: int
    calendar_rule: Literal["weekdays", "month_days"] | None = None
    weekdays: list[int] = Field(default_factory=list)
    month_days: list[int] = Field(default_factory=list)
    timezone: str
    next_run_at: datetime | None
    is_enabled: bool


class TaskReturnResponse(ApiModel):
    reason_code: str
    reason_text: str | None = None
    actor_user_id: str
    created_at: datetime


class TaskDeadlineRequestResponse(ApiModel):
    id: str
    message_id: str
    requester_user_id: str
    old_due_at: datetime
    proposed_due_at: datetime
    reason: str
    status: Literal["pending", "approved", "rejected", "superseded"]
    decided_by_user_id: str | None = None
    decided_at: datetime | None = None
    created_at: datetime


class TaskHistoryEventResponse(ApiModel):
    id: str
    kind: str
    occurred_at: datetime
    actor_user_id: str | None = None
    actor_name: str | None = None
    old_due_at: datetime | None = None
    due_at: datetime | None = None
    old_status: str | None = None
    status: str | None = None
    reason_code: str | None = None
    reason: str | None = None


class TaskHistoryResponse(ApiModel):
    events: list[TaskHistoryEventResponse]
    history_complete: bool
    next_offset: int | None = None


class TaskResponse(ApiModel):
    id: str
    title: str
    description: str
    project: str
    project_id: str | None = None
    author_id: str
    assignee_id: str
    due_label: str
    starts_at: datetime | None
    due_at: datetime | None
    status: TaskStatus
    priority: Literal["low", "normal", "high", "urgent"]
    checklist_done: int = 0
    checklist_total: int = 0
    source_message_id: str | None = None
    incoming_document_id: str | None = None
    calendar_event_id: str | None = None
    result_text: str | None = None
    parent_task_id: str | None = None
    parent_task_title: str | None = None
    chat_id: str | None = None
    latest_return: TaskReturnResponse | None = None
    efficiency_excluded: bool = False
    deadline_requests: list[TaskDeadlineRequestResponse] = Field(default_factory=list)
    participants: list[TaskParticipantResponse] = Field(default_factory=list)
    checklist: list[TaskChecklistItemResponse] = Field(default_factory=list)
    comments: list[TaskCommentResponse] = Field(default_factory=list)
    dependencies: list[TaskDependencyResponse] = Field(default_factory=list)
    cycle: TaskCycleResponse | None = None


class TaskProjectOption(ApiModel):
    id: str
    code: str
    title: str


class TaskCreateParticipantRequest(ApiModel):
    user_id: str
    role: TaskParticipantRole


class TaskCreateChecklistItemRequest(ApiModel):
    title: str = Field(min_length=1, max_length=500)

    @field_validator("title")
    @classmethod
    def checklist_title_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Checklist title must not be blank")
        return stripped


class TaskCreateDependencyRequest(ApiModel):
    depends_on_task_id: str
    dependency_kind: Literal["blocks", "relates"] = "blocks"


class TaskCreateCycleRequest(ApiModel):
    title: str = Field(min_length=1, max_length=240)
    schedule_kind: Literal["daily", "weekly", "monthly", "calendar"]
    interval: int = Field(default=1, ge=1, le=365)
    calendar_rule: Literal["weekdays", "month_days"] | None = None
    weekdays: list[int] = Field(default_factory=list, max_length=7)
    month_days: list[int] = Field(default_factory=list, max_length=31)
    timezone: str = Field(default="Asia/Tashkent", min_length=1, max_length=64)
    next_run_at: datetime | None = None
    is_enabled: bool = True

    @model_validator(mode="after")
    def validate_calendar_rule(self) -> "TaskCreateCycleRequest":
        self.weekdays = sorted(set(self.weekdays))
        self.month_days = sorted(set(self.month_days))
        if any(day < 0 or day > 6 for day in self.weekdays):
            raise ValueError("Weekdays must be between 0 and 6")
        if any(day < 1 or day > 31 for day in self.month_days):
            raise ValueError("Month days must be between 1 and 31")
        if self.schedule_kind != "calendar":
            self.calendar_rule = None
            self.weekdays = []
            self.month_days = []
            return self
        if self.calendar_rule == "weekdays" and self.weekdays:
            self.month_days = []
            return self
        if self.calendar_rule == "month_days" and self.month_days:
            self.weekdays = []
            return self
        raise ValueError("Select at least one calendar day")


class CreateTaskRequest(ApiModel):
    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=20_000)
    project: str = Field(default="Без проекта", max_length=240)
    project_id: str | None = None
    plan_ids: list[UUID] | None = Field(default=None, max_length=100)
    assignee_id: str | None = None
    source_message_id: str | None = None
    calendar_event_id: str | None = None
    parent_task_id: str | None = None
    priority: Literal["low", "normal", "high", "urgent"] = "normal"
    due_at: datetime | None = None
    participants: list[TaskCreateParticipantRequest] = Field(default_factory=list, max_length=100)
    checklist: list[TaskCreateChecklistItemRequest] = Field(default_factory=list, max_length=200)
    dependencies: list[TaskCreateDependencyRequest] = Field(default_factory=list, max_length=100)
    cycle: TaskCreateCycleRequest | None = None

    @field_validator("title")
    @classmethod
    def create_task_title_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Task title must not be blank")
        return stripped


class UpdateTaskRequest(ApiModel):
    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=20_000)
    project: str = Field(default="Без проекта", max_length=240)
    project_id: str | None = None
    plan_ids: list[UUID] | None = Field(default=None, max_length=100)
    assignee_id: str
    priority: Literal["low", "normal", "high", "urgent"] = "normal"
    due_at: datetime | None = None

    @field_validator("title")
    @classmethod
    def task_title_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Task title must not be blank")
        return stripped


class RequestTaskDeadlineExtension(ApiModel):
    proposed_due_at: datetime
    reason: str = Field(min_length=1, max_length=2_000)

    @field_validator("reason")
    @classmethod
    def reason_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("A reason is required")
        return stripped


class ExtendTaskDeadline(ApiModel):
    proposed_due_at: datetime


class DecideTaskDeadlineExtension(ApiModel):
    approved: bool


class ChangeTaskStatusRequest(ApiModel):
    status: TaskStatus


class SubmitTaskResultRequest(ApiModel):
    result_text: str = Field(min_length=1, max_length=20_000)

    @field_validator("result_text")
    @classmethod
    def result_text_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Task result must not be blank")
        return stripped


TaskReturnReason = Literal[
    "incomplete_result",
    "requirements_not_met",
    "corrections_required",
    "other",
]
TaskEfficiencyExclusionReason = Literal[
    "cancelled",
    "external_dependency",
    "requirements_changed",
    "duplicate",
    "other",
]


class ReturnTaskForRevisionRequest(ApiModel):
    reason_code: TaskReturnReason
    reason_text: str = Field(default="", max_length=2_000)

    @model_validator(mode="after")
    def require_return_reason_text(self) -> "ReturnTaskForRevisionRequest":
        if self.reason_code == "other" and not self.reason_text.strip():
            raise ValueError("A text explanation is required for another return reason")
        return self


class ReopenTaskRequest(ApiModel):
    reason: str = Field(min_length=1, max_length=2_000)

    @field_validator("reason", mode="before")
    @classmethod
    def strip_reason(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class TaskEfficiencyExclusionRequest(ApiModel):
    excluded: bool
    reason_code: TaskEfficiencyExclusionReason | None = None
    reason_text: str = Field(default="", max_length=2_000)

    @model_validator(mode="after")
    def require_exclusion_reason(self) -> "TaskEfficiencyExclusionRequest":
        if self.excluded and self.reason_code is None:
            raise ValueError("An exclusion reason is required")
        if self.excluded and self.reason_code == "other" and not self.reason_text.strip():
            raise ValueError("A text explanation is required for another exclusion reason")
        return self


HistoryCompleteness = Literal["complete", "partial", "unavailable"]


class EfficiencyHistoryPointResponse(ApiModel):
    period: str
    percentage: float | None
    on_time_count: int
    eligible_count: int
    history_completeness: HistoryCompleteness


class EmployeeEfficiencyResponse(ApiModel):
    user_id: str
    name: str
    job_title: str
    avatar_version: str | None = None
    period: str
    timezone: str
    percentage: float | None
    on_time_count: int
    eligible_count: int
    overdue_count: int
    awaiting_review_count: int
    no_due_date_count: int
    returned_for_revision_count: int
    excluded_count: int
    sample_size: int
    methodology_version: str
    tracking_started_at: datetime
    history_completeness: HistoryCompleteness
    small_sample: bool
    history: list[EfficiencyHistoryPointResponse]


class EfficiencyOverviewResponse(ApiModel):
    period: str
    timezone: str
    methodology_version: str
    tracking_started_at: datetime
    current_user_id: str
    employees: list[EmployeeEfficiencyResponse]


class PersonalEfficiencyTaskResponse(ApiModel):
    id: str
    title: str
    status: str
    due_at: datetime | None
    updated_at: datetime
    on_time_count: int
    overdue_count: int
    excluded_count: int
    returned_for_revision_count: int


class PersonalEfficiencyWorkloadResponse(ApiModel):
    new: int
    in_progress: int
    awaiting_review: int
    completed: int


class PersonalEfficiencyResponse(ApiModel):
    employee: EmployeeEfficiencyResponse
    task_details_visible: bool
    workload: PersonalEfficiencyWorkloadResponse
    recent_tasks: list[PersonalEfficiencyTaskResponse]
    impact_tasks: list[PersonalEfficiencyTaskResponse]
    impact_task_count: int


class TaskParticipantRequest(ApiModel):
    user_id: str
    role: TaskParticipantRole


class CreateChecklistItemRequest(ApiModel):
    title: str = Field(min_length=1, max_length=500)

    @field_validator("title")
    @classmethod
    def checklist_title_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Checklist title must not be blank")
        return stripped


class UpdateChecklistItemRequest(ApiModel):
    is_completed: bool


class CreateTaskCommentRequest(ApiModel):
    body: str = Field(min_length=1, max_length=20_000)

    @field_validator("body")
    @classmethod
    def comment_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Comment must not be blank")
        return stripped


class TaskDependencyRequest(ApiModel):
    depends_on_task_id: str
    dependency_kind: Literal["blocks", "relates"] = "blocks"


class TaskCycleRequest(ApiModel):
    title: str = Field(min_length=1, max_length=240)
    schedule_kind: Literal["daily", "weekly", "monthly", "calendar"]
    interval: int = Field(default=1, ge=1, le=365)
    calendar_rule: Literal["weekdays", "month_days"] | None = None
    weekdays: list[int] = Field(default_factory=list, max_length=7)
    month_days: list[int] = Field(default_factory=list, max_length=31)
    timezone: str = Field(default="Asia/Tashkent", min_length=1, max_length=64)
    next_run_at: datetime | None = None
    is_enabled: bool = True

    @model_validator(mode="after")
    def validate_calendar_rule(self) -> "TaskCycleRequest":
        self.weekdays = sorted(set(self.weekdays))
        self.month_days = sorted(set(self.month_days))
        if any(day < 0 or day > 6 for day in self.weekdays):
            raise ValueError("Weekdays must be between 0 and 6")
        if any(day < 1 or day > 31 for day in self.month_days):
            raise ValueError("Month days must be between 1 and 31")
        if self.schedule_kind != "calendar":
            self.calendar_rule = None
            self.weekdays = []
            self.month_days = []
            return self
        if self.calendar_rule == "weekdays" and self.weekdays:
            self.month_days = []
            return self
        if self.calendar_rule == "month_days" and self.month_days:
            self.weekdays = []
            return self
        raise ValueError("Select at least one calendar day")


ApprovalStatus = Literal[
    "draft",
    "running",
    "needs_revision",
    "approved",
    "rejected",
    "cancelled",
]


class ApprovalActionHistoryResponse(ApiModel):
    action: str
    comment: str | None
    actor_user_id: str
    delegated_to_user_id: str | None = None
    node_key: str
    created_at: datetime


class ApprovalStageResponse(ApiModel):
    key: str
    label: str
    kind: str
    can_act: bool = False


class ApprovalDeadlineEventResponse(ApiModel):
    id: str
    event_type: Literal["reminder", "overdue", "escalation"]
    recipient_user_id: str
    recipient_role: Literal["approver", "requester", "process_owner"]
    node_key: str
    threshold_hours: int
    deadline_at: datetime
    created_at: datetime


class ApprovalDeadlineControlResponse(ApiModel):
    status: Literal["not_set", "on_track", "due_soon", "overdue", "finished"]
    remaining_seconds: int | None = None
    reminder_hours_before: list[int] = Field(default_factory=list)
    escalation_after_hours: int | None = None
    next_event_at: datetime | None = None
    escalation_at: datetime | None = None
    events: list[ApprovalDeadlineEventResponse] = Field(default_factory=list)


class PaymentRequestDetails(ApiModel):
    budget_article_id: str | None = None
    budget_article_title: str = Field(default="", max_length=500)
    transfer_type: (
        Literal[
            "Гонорар (с расчетом)",  # noqa: RUF001 - Cyrillic enum value
            "Конвертация",
            "Другие услуги",
        ]
        | None
    ) = None
    project_name: str = Field(default="", max_length=240)
    project_code: str = Field(default="", max_length=96)
    project_id: str | None = None
    workstream_id: str | None = None
    project_item_id: str | None = None
    calendar_event_id: str | None = None
    source_account: str = Field(default="", max_length=500)
    destination_account: str = Field(default="", max_length=500)
    request_priority: Literal["normal", "urgent"] = "normal"
    deadline: datetime | None = None
    comment: str = Field(default="", max_length=20_000)
    trip_purpose: str = Field(default="", max_length=4000)
    trip_start_date: date | None = None
    trip_end_date: date | None = None
    employee_ids: list[str] = Field(default_factory=list, max_length=100)
    payment_purpose: (
        Literal[
            "Мероприятия",
            "Гонорары",
            "Зарплаты",
            "Перелеты",
            "Оплата за услуги",
            "Другие",
        ]
        | None
    ) = None
    payment_reason: str = Field(default="", max_length=20_000)
    responsible_user_id: str | None = None

    @field_validator("trip_end_date")
    @classmethod
    def trip_dates_must_be_ordered(cls, value: date | None, info: Any) -> date | None:
        start = info.data.get("trip_start_date")
        if value is not None and start is not None and value < start:
            raise ValueError("Trip end date must not be before its start date")
        return value


class PaymentRouteApprover(ApiModel):
    user_id: str
    name: str


class ApprovalRequestResponse(ApiModel):
    id: str
    workflow_id: str
    number: str
    title: str
    amount: int
    currency: str
    status: ApprovalStatus
    status_label: str
    route_variant: Literal["subsidy"] | None = None
    payment_approval_route: list[PaymentRouteApprover] | None = None
    payment_approval_step: int = 0
    active_node_keys: list[str]
    active_stages: list[ApprovalStageResponse] = Field(default_factory=list)
    stage_label: str
    requester_id: str
    responsible_user_id: str
    source_task_id: str | None = None
    calendar_event_id: str | None = None
    purpose: str = ""
    details: PaymentRequestDetails = Field(default_factory=PaymentRequestDetails)
    created_at: datetime
    updated_at: datetime
    revision: int = 1
    versions: list["ApprovalRequestVersionResponse"] = Field(default_factory=list)
    actions: list[ApprovalActionHistoryResponse] = Field(default_factory=list)
    deadline_control: ApprovalDeadlineControlResponse


class ApprovalRequestVersionResponse(ApiModel):
    version: int
    title: str
    amount: int
    currency: str
    purpose: str
    details: PaymentRequestDetails = Field(default_factory=PaymentRequestDetails)
    attachment_ids: list[str]
    edited_by_user_id: str
    change_reason: str
    change_comment: str | None
    created_at: datetime


class CreateApprovalRequest(PaymentRequestDetails):
    title: str = Field(min_length=1, max_length=240)
    amount: int = Field(gt=0, le=9_007_199_254_740_991)
    currency: str = Field(default="UZS", min_length=3, max_length=3)
    purpose: str = Field(default="", max_length=20_000)
    source_task_id: str | None = None

    @field_validator("title")
    @classmethod
    def create_title_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Title must not be blank")
        return stripped

    @model_validator(mode="after")
    def event_payment_needs_calendar_event(self) -> "CreateApprovalRequest":
        if self.payment_purpose == "Мероприятия" and not self.calendar_event_id:
            raise ValueError("Select a calendar meeting or event for event payments")
        return self


class SubmitApprovalRequest(CreateApprovalRequest):
    request_id: UUID


class UpdateApprovalRequest(PaymentRequestDetails):
    title: str = Field(min_length=1, max_length=240)
    amount: int = Field(gt=0, le=9_007_199_254_740_991)
    currency: str = Field(default="UZS", min_length=3, max_length=3)
    purpose: str = Field(default="", max_length=20_000)
    change_comment: str | None = Field(default=None, max_length=4000)

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Title must not be blank")
        return stripped


class ApprovalActionRequest(ApiModel):
    action: Literal[
        "approve",
        "reject",
        "return",
        "clarify",
        "delegate",
        "resubmit",
        "cancel",
        "move",
    ]
    comment: str | None = Field(default=None, max_length=4000)
    node_key: str | None = Field(default=None, max_length=96)
    delegate_to_user_id: str | None = None


class WorkflowNodeResponse(ApiModel):
    id: str
    kind: Literal["start", "approval", "condition", "parallel", "correction", "end"]
    label: str
    detail: str
    position_x: float
    position_y: float
    config: dict[str, Any] = Field(default_factory=dict)


class WorkflowEdgeResponse(ApiModel):
    id: str
    source: str
    target: str
    outcome: str = "approve"
    label: str | None = None
    condition: dict[str, Any] = Field(default_factory=dict)
    sort_order: int = 0


class WorkflowResponse(ApiModel):
    id: str
    name: str
    version: int
    status: str
    published_version: int | None = None
    form_schema: dict[str, Any] = Field(default_factory=dict)
    nodes: list[WorkflowNodeResponse]
    edges: list[WorkflowEdgeResponse]


class SaveWorkflowRequest(ApiModel):
    nodes: list[WorkflowNodeResponse]
    edges: list[WorkflowEdgeResponse]


ProjectStage = Literal["start", "preparation", "approval", "success", "failure"]
ProjectStatus = Literal["new", "in_progress", "completed"]


class ProjectStageActionResponse(ApiModel):
    id: str
    actor_user_id: str
    from_stage: ProjectStage | None
    to_stage: ProjectStage
    action: Literal["created", "moved"]
    comment: str | None
    created_at: datetime


class ProjectResponse(ApiModel):
    id: str
    code: str
    title: str
    description: str
    manager_user_id: str
    start_date: date | None
    end_date: date | None
    budget: int
    spent_budget: int
    remaining_budget: int
    currency: Literal["UZS", "USD", "EUR"]
    status: ProjectStatus
    stage: ProjectStage
    created_by_user_id: str
    created_at: datetime
    updated_at: datetime
    can_edit: bool
    can_move: bool
    chat_id: str | None = None
    history: list[ProjectStageActionResponse] = Field(default_factory=list)


class ProjectWriteRequest(ApiModel):
    code: str = Field(min_length=1, max_length=48)
    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=20_000)
    manager_user_id: str
    start_date: date | None = None
    end_date: date | None = None
    budget: int = Field(default=0, ge=0)
    spent_budget: int = Field(default=0, ge=0)
    currency: Literal["UZS", "USD", "EUR"] = "UZS"

    @field_validator("code", "title")
    @classmethod
    def project_text_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Project code and title must not be blank")
        return stripped

    @model_validator(mode="after")
    def validate_project_limits(self) -> "ProjectWriteRequest":
        if (
            self.end_date is not None
            and self.start_date is not None
            and self.end_date < self.start_date
        ):
            raise ValueError("Project end date must not precede start date")
        if self.spent_budget > self.budget:
            raise ValueError("Spent budget must not exceed project budget")
        return self


class CreateProjectRequest(ProjectWriteRequest):
    chat_icon_key: ChatAvatarIconKey | None = None


class UpdateProjectRequest(ProjectWriteRequest):
    pass


class ChangeProjectStageRequest(ApiModel):
    stage: ProjectStage
    comment: str = Field(default="", max_length=4000)


TripStage = Literal[
    "launch",
    "deputy_approval",
    "manager_approval",
    "hr",
    "approved",
    "rejected",
]
TripStatus = Literal["draft", "running", "needs_revision", "approved", "rejected", "annulled"]
TripAction = Literal[
    "submit",
    "approve",
    "return",
    "reject",
    "resubmit",
    "move",
    "withdraw",
    "annul",
    "complete",
    "revise_order",
    "update_order_details",
    "approve_revision",
    "complete_revision",
    "cancel_revision",
]

AbsenceKind = Literal["vacation", "personal_time", "late_arrival", "sick_leave", "business_event"]
AbsenceStatus = Literal["draft", "pending", "approved", "acknowledged", "rejected", "cancelled"]
AbsenceAction = Literal["submit", "approve", "acknowledge", "reject", "cancel"]

LeaveStatus = Literal[
    "pending_hr", "pending_deputy", "needs_revision", "approved", "rejected", "withdrawn"
]
LeaveDecision = Literal["approve", "return", "reject"]


class LeaveActionHistoryResponse(ApiModel):
    id: str
    actor_user_id: str
    from_status: LeaveStatus | None
    to_status: LeaveStatus
    action: Literal[
        "created", "revised", "hr_corrected", "hr_approved", "deputy_approved",
        "returned", "rejected", "withdrawn"
    ]
    comment: str | None
    created_at: datetime


class LeaveRequestResponse(ApiModel):
    id: str
    requester_user_id: str
    application_text: str
    requested_starts_on: date
    requested_ends_on: date | None
    starts_on: date | None
    ends_on: date | None
    work_year_starts_on: date | None
    work_year_ends_on: date | None
    calendar_days: int | None
    paid_days: int | None
    tenure_additional_days: int | None
    organization_employment_date: date | None
    return_on: date | None
    accounting_officer: str | None
    order_employee_name: str | None
    order_job_title: str | None
    order_signer_name: str | None
    order_clause_1: str | None
    order_clause_2: str | None
    order_clause_3: str | None
    status: LeaveStatus
    status_label: str
    order_number: str | None
    order_year: int | None
    signed_by_user_id: str | None
    approved_at: datetime | None
    can_revise: bool
    can_review_hr: bool
    can_review_deputy: bool
    can_withdraw: bool
    has_order: bool
    actions: list[LeaveActionHistoryResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class LeaveTenureRule(ApiModel):
    after_years: int = Field(ge=0, le=50)
    extra_days: int = Field(ge=1, le=30)


class LeaveContextResponse(ApiModel):
    hr_user_id: str
    deputy_user_id: str
    can_configure_signature: bool
    signature_ready: bool
    tenure_rules: list[LeaveTenureRule]
    can_edit_tenure_rules: bool


class LeaveTenureRulesWrite(ApiModel):
    rules: list[LeaveTenureRule] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def validate_rules(self) -> "LeaveTenureRulesWrite":
        years = [rule.after_years for rule in self.rules]
        days = [rule.extra_days for rule in self.rules]
        if years != sorted(set(years)) or days != sorted(set(days)):
            raise ValueError("Пороги и дополнительные дни должны строго возрастать")
        return self


class LeaveWriteRequest(ApiModel):
    expected_updated_at: AwareDatetime | None = None
    application_text: str = Field(min_length=1, max_length=12000)
    starts_on: date
    ends_on: date | None = None

    @model_validator(mode="after")
    def valid_leave(self) -> "LeaveWriteRequest":
        self.application_text = self.application_text.strip()
        if not self.application_text:
            raise ValueError("Текст заявления обязателен")
        if self.ends_on is not None and self.ends_on < self.starts_on:
            raise ValueError("Конец отпуска не может быть раньше начала")
        return self


class LeaveHrDecisionRequest(ApiModel):
    expected_updated_at: AwareDatetime | None = None
    action: LeaveDecision
    starts_on: date | None = None
    ends_on: date | None = None
    work_year_starts_on: date | None = None
    work_year_ends_on: date | None = None
    calendar_days: int | None = Field(default=None, ge=1, le=366)
    paid_days: int | None = Field(default=None, ge=1, le=366)
    tenure_additional_days: int = Field(default=0, ge=0, le=30)
    return_on: date | None = None
    accounting_officer: str = Field(default="", max_length=200)
    order_employee_name: str = Field(default="", max_length=200)
    order_job_title: str = Field(default="", max_length=240)
    order_signer_name: str = Field(default="", max_length=200)
    order_number: str = Field(default="", max_length=40)
    order_clause_1: str = Field(default="", max_length=4000)
    order_clause_2: str = Field(default="", max_length=2000)
    order_clause_3: str = Field(default="", max_length=3000)
    comment: str = Field(default="", max_length=4000)

    @model_validator(mode="after")
    def valid_day_counts(self) -> "LeaveHrDecisionRequest":
        if self.action == "approve":
            if (self.paid_days is not None and self.calendar_days is not None
                    and self.paid_days > self.calendar_days):
                raise ValueError("Дней для расчёта не может быть больше дней отпуска")
            if (self.starts_on is not None and self.ends_on is not None
                    and self.calendar_days is not None
                    and self.calendar_days > (self.ends_on - self.starts_on).days + 1):
                raise ValueError("Количество дней превышает указанный период отпуска")
        return self


class LeaveDeputyDecisionRequest(ApiModel):
    expected_updated_at: AwareDatetime | None = None
    action: LeaveDecision
    comment: str = Field(default="", max_length=4000)


class AbsenceActionHistoryResponse(ApiModel):
    id: str
    actor_user_id: str
    action: str
    comment: str | None
    created_at: datetime


class AbsenceRequestResponse(ApiModel):
    id: str
    requester_user_id: str
    direct_manager_user_id: str
    kind: AbsenceKind
    reason: str
    starts_at: datetime
    ends_at: datetime
    status: AbsenceStatus
    status_label: str
    document_status: Literal["not_required", "required", "uploaded", "overdue"]
    can_edit: bool
    allowed_actions: list[AbsenceAction]
    actions: list[AbsenceActionHistoryResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class AbsenceWriteRequest(ApiModel):
    kind: AbsenceKind
    reason: str = Field(min_length=1, max_length=4000)
    starts_at: datetime
    ends_at: datetime

    @field_validator("reason")
    @classmethod
    def absence_reason_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Причина отсутствия обязательна")
        return value.strip()

    @model_validator(mode="after")
    def absence_period_is_valid(self) -> "AbsenceWriteRequest":
        if self.ends_at <= self.starts_at:
            raise ValueError("Окончание отсутствия должно быть позже начала")
        return self


class AbsenceActionRequest(ApiModel):
    action: AbsenceAction
    comment: str = Field(default="", max_length=4000)


class PresenceSummaryItemResponse(ApiModel):
    user_id: str
    status: str
    starts_at: datetime | None = None
    ends_at: datetime | None = None


class TripActionHistoryResponse(ApiModel):
    id: str
    actor_user_id: str
    from_stage: TripStage | None
    to_stage: TripStage
    action: Literal["created", "deleted"] | TripAction
    comment: str | None
    created_at: datetime


class TripDocumentVersionResponse(ApiModel):
    id: str
    kind: Literal["order", "resolution", "brief"]
    number: str = ""
    series: str = ""
    issued: str = ""
    created_at: datetime


class TripRequestResponse(ApiModel):
    id: str
    number: str
    requester_user_id: str
    workflow_version: int = 1
    hr_processing_required: bool = False
    hr_processor_user_id: str | None = None
    has_resolution: bool = False
    resolution_at: datetime | None = None
    order_series: str = ""
    order_purpose: str = ""
    order_manually_registered: bool = False
    order_revision_stage: Literal["chair", "hr"] | None = None
    order_revision_hr_user_id: str | None = None
    document_versions: list[TripDocumentVersionResponse] = Field(default_factory=list)
    purpose: str
    destination: str
    start_date: date
    end_date: date
    employee_ids: list[str]
    brief_text: str = ""
    brief_format: Literal["manual", "generated", "edited"] = "manual"
    brief_font_size: int = 11
    brief_font_weight: Literal["regular", "bold"] = "regular"
    expense_source: str = ""
    brief_attachment_name: str | None = None
    brief_attachment_type: str | None = None
    brief_attachment_size: int | None = None
    original_signature_confirmed: bool = False
    has_employee_signature: bool = False
    has_signed_brief: bool = False
    order_number: str | None = None
    order_issued_at: datetime | None = None
    has_order_pdf: bool = False
    has_travel_certificate: bool = False
    can_edit_travel_certificate: bool = False
    stage: TripStage
    stage_label: str
    status: TripStatus
    status_label: str
    can_edit: bool
    can_delete: bool = False
    allowed_actions: list[TripAction]
    chat_id: str | None = None
    actions: list[TripActionHistoryResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
    finished_at: datetime | None


class TripWriteRequest(ApiModel):
    purpose: str = Field(default="", max_length=4000)
    destination: str = Field(min_length=1, max_length=240)
    start_date: date
    end_date: date
    employee_ids: list[str] = Field(min_length=1, max_length=100)
    brief_text: str = Field(default="", max_length=6000)
    brief_format: Literal["manual", "generated", "edited"] = "manual"
    brief_font_size: int = Field(default=11, ge=9, le=14)
    brief_font_weight: Literal["regular", "bold"] = "regular"
    expense_source: str = Field(default="", max_length=300)

    @field_validator("destination")
    @classmethod
    def trip_destination_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Trip destination must not be blank")
        return stripped

    @field_validator("purpose")
    @classmethod
    def strip_trip_purpose(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def validate_trip_dates(self) -> "TripWriteRequest":
        if self.end_date < self.start_date:
            raise ValueError("Trip end date must not precede start date")
        if len(set(self.employee_ids)) != len(self.employee_ids):
            raise ValueError("Trip employees must be unique")
        return self


class CreateTripRequest(TripWriteRequest):
    chat_icon_key: ChatAvatarIconKey | None = None


class UpdateTripRequest(TripWriteRequest):
    pass


class TripActionRequest(ApiModel):
    action: TripAction
    comment: str = Field(default="", max_length=4000)
    target_stage: TripStage | None = None
    order_number: str = Field(default="", max_length=40)
    order_series: str = Field(default="", max_length=24)
    order_purpose: str = Field(default="", max_length=4000)
    order_date: date | None = None

    @model_validator(mode="after")
    def validate_order_fields(self) -> "TripActionRequest":
        self.order_number = self.order_number.strip()
        self.order_series = self.order_series.strip()
        self.order_purpose = self.order_purpose.strip()
        if self.action in {"complete", "complete_revision", "update_order_details"} and (
            not self.order_number or not self.order_series
        ):
            raise ValueError("Укажите номер и серию приказа")
        if self.action not in {"complete", "complete_revision", "update_order_details"} and (
            self.order_number or self.order_series or self.order_purpose or self.order_date
        ):
            raise ValueError("Реквизиты приказа доступны только при кадровом оформлении")
        if self.action == "update_order_details" and self.order_purpose:
            raise ValueError("Кадровые реквизиты не изменяют цель утверждённой поездки")
        if self.action in {"revise_order", "cancel_revision"} and not self.comment.strip():
            raise ValueError("Укажите причину переоформления или отмены")
        return self


class FeedCommentResponse(ApiModel):
    id: str
    author_user_id: str
    body: str
    parent_comment_id: str | None = None
    reactions: list[MessageReactionResponse] = Field(default_factory=list)
    can_delete: bool = False
    created_at: datetime


class FeedPostResponse(ApiModel):
    id: str
    author_user_id: str | None
    system_kind: str | None = None
    birthday_user_id: str | None = None
    title: str
    body: str
    is_pinned: bool
    liked_by_current_user: bool
    like_count: int
    reactions: list[MessageReactionResponse] = Field(default_factory=list)
    can_edit: bool
    can_delete: bool
    can_pin: bool
    comments: list[FeedCommentResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class CreateFeedPostRequest(ApiModel):
    title: str = Field(min_length=1, max_length=240)
    body: str = Field(min_length=1, max_length=20_000)

    @field_validator("title", "body")
    @classmethod
    def feed_text_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Feed post must not be blank")
        return stripped


class CreateFeedCommentRequest(ApiModel):
    body: str = Field(min_length=1, max_length=4000)
    parent_comment_id: UUID | None = None

    @field_validator("body")
    @classmethod
    def feed_comment_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Feed comment must not be blank")
        return stripped


class PinFeedPostRequest(ApiModel):
    is_pinned: bool


CalendarEventType = Literal["meeting", "deadline", "trip", "task", "general"]
CalendarAttendanceStatus = Literal["accepted", "pending", "declined"]


class CalendarEventAttendeeResponse(ApiModel):
    user_id: str
    status: CalendarAttendanceStatus
    responded_at: datetime | None


CalendarEventIcon = Literal[
    "trees",
    "blood",
    "hearing",
    "assembly",
    "meeting",
    "trip",
    "project",
    "teambuilding",
    "mountains",
    "contract",
    "memorandum",
    "training",
    "interview",
]


class CalendarEventResponse(ApiModel):
    id: str
    organizer_user_id: str
    project_id: str | None = None
    workstream_id: str | None = None
    project_item_id: str | None = None
    title: str
    description: str
    event_type: CalendarEventType
    color: str | None = None
    icon_key: CalendarEventIcon | None = None
    starts_at: datetime
    ends_at: datetime
    all_day: bool
    location: str
    status: Literal["scheduled", "cancelled"]
    attendee_ids: list[str]
    attendees: list[CalendarEventAttendeeResponse]
    current_user_attendance_status: CalendarAttendanceStatus | None
    can_respond: bool
    can_edit: bool
    created_at: datetime
    updated_at: datetime


class CalendarEventWriteRequest(ApiModel):
    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=20_000)
    event_type: CalendarEventType = "general"
    color: str | None = Field(
        default=None, min_length=7, max_length=7, pattern=r"^#[0-9A-Fa-f]{6}$"
    )
    icon_key: CalendarEventIcon | None = None
    starts_at: datetime
    ends_at: datetime
    all_day: bool = False
    location: str = Field(default="", max_length=240)
    attendee_ids: list[str] = Field(default_factory=list, max_length=100)
    audience_scope: Literal["central", "regional", "all"] | None = None
    project_id: str | None = None
    workstream_id: str | None = None
    project_item_id: str | None = None

    @field_validator("title")
    @classmethod
    def event_title_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Calendar event title must not be blank")
        return stripped

    @model_validator(mode="after")
    def validate_event_period(self) -> "CalendarEventWriteRequest":
        if self.ends_at <= self.starts_at:
            raise ValueError("Calendar event end must be after start")
        if len(set(self.attendee_ids)) != len(self.attendee_ids):
            raise ValueError("Calendar attendees must be unique")
        if self.project_id and not self.workstream_id:
            raise ValueError("A project direction is required for a linked event")
        if not self.project_id and (self.workstream_id or self.project_item_id):
            raise ValueError("A project is required for a linked event")
        if self.project_id and self.event_type not in {"meeting", "general"}:
            raise ValueError("Only meetings and events can be linked to a project")
        return self


class CreateCalendarEventRequest(CalendarEventWriteRequest):
    pass


class UpdateCalendarEventRequest(CalendarEventWriteRequest):
    pass


class RespondCalendarEventRequest(ApiModel):
    status: Literal["accepted", "declined"]


NotificationKind = Literal[
    "message",
    "task",
    "approval",
    "trip",
    "calendar",
    "absence",
    "zoom",
    "hisobot",
    "support",
    "leadership_suggestion",
    "birthday",
    "feed",
]
NotificationPriority = Literal["normal", "attention", "urgent"]
NotificationSection = Literal[
    "home",
    "grants",
    "ai_referent",
    "ai_hisobot",
    "ai_monthly_reports",
    "messenger",
    "tasks",
    "team_overview",
    "payment_requests",
    "trip_approvals",
    "leave_approvals",
    "calendar",
    "absences",
    "zoom_meetings",
    "hr",
    "project_hub",
    "project_funding",
    "notifications",
]


class NotificationResponse(ApiModel):
    id: str
    kind: NotificationKind
    priority: NotificationPriority
    title: str
    body: str
    section: NotificationSection
    entity_id: str | None
    requires_action: bool
    is_reminder: bool
    occurred_at: datetime
    read_at: datetime | None
    resolved_at: datetime | None
    desktop_delivered_at: datetime | None


class NotificationPreferencesResponse(ApiModel):
    feed_enabled: bool = True
    sound_enabled: bool = True
    sound_volume: int = Field(default=100, ge=0, le=100)
    desktop_enabled: bool = True
    messages_enabled: bool = True
    tasks_enabled: bool = True
    approvals_enabled: bool = True
    trips_enabled: bool = True
    calendar_enabled: bool = True
    absences_enabled: bool = True
    zoom_enabled: bool = True
    reminders_enabled: bool = True


class NotificationPreferencesUpdate(ApiModel):
    # Older clients must not overwrite these new preferences.
    feed_enabled: bool | None = None
    sound_enabled: bool | None = None
    sound_volume: int | None = Field(default=None, ge=0, le=100)
    desktop_enabled: bool
    messages_enabled: bool
    tasks_enabled: bool
    approvals_enabled: bool
    trips_enabled: bool
    calendar_enabled: bool
    absences_enabled: bool = True
    zoom_enabled: bool = True
    reminders_enabled: bool


NavigationKey = Literal[
    "mail",
    "grants",
    "survey_analytics",
    "home",
    "tasks",
    "team_overview",
    "reference",
    "payment_requests",
    "ai_referent",
    "incoming_letters",
    "ai_hisobot",
    "ai_monthly_reports",
    "telegram_access",
    "feed",
    "projects",
    "project_hub",
    "project_funding",
    "trip_approvals",
    "leave_approvals",
    "messenger",
    "calendar",
    "zoom_meetings",
    "absences",
    "members",
    "hr",
    "employees",
    "notifications",
    "settings",
]
DEFAULT_NAVIGATION: list[NavigationKey] = [
    "home",
    "tasks",
    "grants",
    "team_overview",
    "payment_requests",
    "ai_referent",
    "incoming_letters",
    "ai_hisobot",
    "ai_monthly_reports",
    "telegram_access",
    "feed",
    "projects",
    "project_hub",
    "reference",
    "project_funding",
    "trip_approvals",
    "leave_approvals",
    "messenger",
    "mail",
    "calendar",
    "zoom_meetings",
    "absences",
    "members",
    "hr",
    "employees",
    "survey_analytics",
    "notifications",
    "settings",
]


class PersonalPreferencesResponse(ApiModel):
    pinned_chat_ids: list[str] = Field(default_factory=list)
    archived_chat_ids: list[str] = Field(default_factory=list)
    navigation_order: list[NavigationKey] = Field(default_factory=lambda: list(DEFAULT_NAVIGATION))
    locale: Literal["ru", "uz_cyrl", "uz_latn"] = "uz_latn"
    revision: int = 0
    hidden_navigation_keys: list[NavigationKey] = Field(default_factory=list)


class SidebarVisibilityResponse(ApiModel):
    user_id: str
    hidden_keys: list[NavigationKey] = Field(default_factory=list)
    revision: int = 0


class SidebarVisibilityUpdate(ApiModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    hidden_keys: list[NavigationKey] = Field(max_length=len(DEFAULT_NAVIGATION))
    revision: int = Field(ge=0)

    @field_validator("hidden_keys")
    @classmethod
    def unique_keys(cls, value: list[NavigationKey]) -> list[NavigationKey]:
        if len(value) != len(set(value)):
            raise ValueError("Разделы не должны повторяться")
        if "settings" in value:
            raise ValueError("Настройки профиля должны оставаться доступными")
        return value


class InterfaceLocaleUpdate(ApiModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    locale: Literal["ru", "uz_cyrl", "uz_latn"]
    revision: int = Field(ge=0)


class PersonalChatAction(ApiModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    action: Literal["pin", "unpin", "archive", "unarchive"]


class PinnedChatOrder(ApiModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    chat_ids: list[UUID] = Field(max_length=100)
    revision: int = Field(ge=0)

    @field_validator("chat_ids")
    @classmethod
    def unique_chats(cls, value: list[UUID]) -> list[UUID]:
        if len(value) != len(set(value)):
            raise ValueError("Чаты не должны повторяться")
        return value


class NavigationOrder(ApiModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    # Derived from the catalog so adding a section never silently breaks reordering.
    order: list[NavigationKey] = Field(
        min_length=len(DEFAULT_NAVIGATION) - 4, max_length=len(DEFAULT_NAVIGATION)
    )
    revision: int = Field(ge=0)

    @field_validator("order")
    @classmethod
    def complete_order(cls, value: list[NavigationKey]) -> list[NavigationKey]:
        # Older clients may omit Home and/or the newly added leave module.
        missing = set(DEFAULT_NAVIGATION) - set(value)
        if len(value) != len(set(value)) or missing - {"home", "leave_approvals", "grants", "mail"}:
            raise ValueError("Меню должно содержать все разделы без повторений")
        value = list(value)
        if "home" in missing:
            value.insert(0, "home")
        if "leave_approvals" in missing:
            value.insert(value.index("trip_approvals") + 1, "leave_approvals")
        if "grants" in missing:
            value.insert(value.index("tasks") + 1, "grants")
        if "mail" in missing:
            value.insert(value.index("messenger") + 1, "mail")
        if set(value) != set(DEFAULT_NAVIGATION):
            raise ValueError("Меню должно содержать все разделы без повторений")
        return value


class ApprovalRequestDetail(ApiModel):
    request: ApprovalRequestResponse
    attachments: list[AttachmentResponse]


class ApprovalRequestLinkDetails(ApiModel):
    project_id: str | None = None
    workstream_id: str | None = None
    project_item_id: str | None = None


class ApprovalRequestLink(ApiModel):
    id: str
    title: str
    number: str
    status_label: str
    stage_label: str
    calendar_event_id: str | None = None
    details: ApprovalRequestLinkDetails


class WorkspaceBootstrapResponse(ApiModel):
    current_user: PersonResponse
    module_access: list[EffectiveModuleAccessResponse]
    can_create_payment_requests: bool
    can_invite_calendar_audience: bool = False
    can_reopen_completed_tasks: bool = False
    owner_console_url: str | None = None
    people: list[PersonResponse]
    departments: list["WorkspaceDepartmentResponse"]
    positions: list[WorkflowPositionResponse]
    chats: list[ChatSummaryResponse]
    message_history_paged: bool = False
    messages: list[ChatMessageResponse]
    tasks: list[TaskResponse]
    requests: list[ApprovalRequestResponse]
    approval_archive_counts: WorkspaceApprovalArchiveCounts | None = None
    linked_archived_payments: list[ApprovalRequestLink] | None = None
    request_workflows: list[WorkflowResponse]
    projects: list[ProjectResponse]
    trip_requests: list[TripRequestResponse]
    absence_requests: list[AbsenceRequestResponse]
    presence_summary: list[PresenceSummaryItemResponse]
    working_user_ids: list[UUID] = Field(default_factory=list)
    feed_posts: list[FeedPostResponse]
    calendar_events: list[CalendarEventResponse]
    notifications: list[NotificationResponse]
    notification_preferences: NotificationPreferencesResponse
    personal_preferences: PersonalPreferencesResponse
    attachments: list[AttachmentResponse]
    workflow: WorkflowResponse | None
    project_workflow: WorkflowResponse | None
    trip_workflow: WorkflowResponse | None


class WorkspaceDepartmentResponse(ApiModel):
    id: str
    code: str
    name: str
    scope: Literal["central", "regional"]
    parent_id: str | None = None
    assigned_users_count: int
    member_ids: list[str] = Field(default_factory=list)
    chat_id: str | None = None
