from calendar import monthrange
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, time, timedelta
from typing import Any, Literal, NotRequired, TypedDict, Unpack, cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import (
    Select,
    Table,
    Text,
    Uuid,
    and_,
    case,
    delete,
    false,
    func,
    insert,
    or_,
    select,
    true,
    tuple_,
    update,
)
from sqlalchemy import cast as sql_cast
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.sql.elements import ColumnElement

from . import messenger_service
from .absence_service import presence_summary, visible_absences
from .access_control import (
    ModuleAction,
    can_reopen_completed_tasks,
    ensure_module_action,
    module_permissions_for_user,
)
from .ai_referent_incoming_access import named_responsible
from .ai_referent_visibility import OPERATOR_VISIBLE_STATUSES, may_view_letter
from .auth import AuthenticatedUser, load_authenticated_user
from .calendar_audience import calendar_audience_ids, can_invite_calendar_audience
from .efficiency_service import METHODOLOGY_VERSION, record_task_event
from .employee_availability import ensure_trip_available
from .errors import WorkspaceRepositoryError as WorkspaceRepositoryError
from .incoming_document_tables import incoming_document_executions
from .payment_routes import (
    ROUTE_ACTORS,
    ROUTE_STEP,
    is_payment_deputy,
    payment_route_actor,
    payment_route_actors,
    payment_route_step,
)
from .personal_preferences import get_preferences as get_personal_preferences
from .position_policy import is_executive_leader
from .tables import (
    absence_requests,
    ai_referent_letters,
    approval_actions,
    approval_deadline_events,
    approval_edges,
    approval_nodes,
    approval_request_versions,
    approval_requests,
    approval_templates,
    attachments,
    audit_events,
    calendar_event_attendees,
    calendar_events,
    chat_dismissals,
    chat_members,
    chats,
    departments,
    feed_comment_reactions,
    feed_comments,
    feed_posts,
    feed_reactions,
    hr_settings,
    message_receipts,
    messages,
    pin_dismissals,
    pinned_messages,
    positions,
    project_hub_items,
    project_hub_projects,
    project_hub_requests,
    project_stage_actions,
    task_checklist_items,
    task_comment_reactions,
    task_comments,
    task_cycles,
    task_deadline_requests,
    task_dependencies,
    task_efficiency_events,
    task_participants,
    task_proposals,
    tasks,
    trip_request_actions,
    trip_request_employees,
    trip_requests,
    users,
    workspace_notification_preferences,
    workspace_notifications,
    workspace_projects,
    zoom_meeting_participants,
    zoom_meetings,
)
from .task_visibility import task_visibility_condition
from .trip_brief_generator import generate_trip_brief, validate_edited_trip_brief
from .workday_service import working_user_ids
from .workspace_schemas import (
    CHAT_MESSAGE_PAGE_SIZE,
    CHAT_MESSAGE_PIN_LIMIT,
    CHAT_MESSAGE_PREVIEW_LENGTH,
    CHAT_MESSAGE_SEARCH_CHAT_LIMIT,
    ApprovalActionHistoryResponse,
    ApprovalActionRequest,
    ApprovalArchiveCounts,
    ApprovalArchiveScope,
    ApprovalArchiveStatus,
    ApprovalDeadlineControlResponse,
    ApprovalDeadlineEventResponse,
    ApprovalRequestDetail,
    ApprovalRequestLink,
    ApprovalRequestLinkDetails,
    ApprovalRequestResponse,
    ApprovalRequestVersionResponse,
    ApprovalStageResponse,
    ArchivePage,
    AttachmentOwnerType,
    AttachmentResponse,
    CalendarEventAttendeeResponse,
    CalendarEventResponse,
    ChangeProjectStageRequest,
    ChangeTaskStatusRequest,
    ChatMessagePageResponse,
    ChatMessagePreview,
    ChatMessageResponse,
    ChatPermissions,
    CreateApprovalRequest,
    CreateCalendarEventRequest,
    CreateChecklistItemRequest,
    CreateFeedCommentRequest,
    CreateFeedPostRequest,
    CreateProjectRequest,
    CreateTaskCommentRequest,
    CreateTaskRequest,
    CreateTripRequest,
    DecideTaskDeadlineExtension,
    EffectiveModuleAccessResponse,
    ExtendTaskDeadline,
    FeedCommentResponse,
    FeedPostResponse,
    MessageReactionResponse,
    ModulePermissionSet,
    NotificationPreferencesResponse,
    NotificationPreferencesUpdate,
    NotificationResponse,
    PaymentRequestDetails,
    PaymentRouteApprover,
    PersonResponse,
    PinFeedPostRequest,
    ProjectResponse,
    ProjectStageActionResponse,
    ReopenTaskRequest,
    RequestTaskDeadlineExtension,
    RespondCalendarEventRequest,
    ReturnTaskForRevisionRequest,
    SaveWorkflowRequest,
    SendMessageRequest,
    SubmitTaskResultRequest,
    TaskChecklistItemResponse,
    TaskCommentResponse,
    TaskCreateCycleRequest,
    TaskCycleRequest,
    TaskCycleResponse,
    TaskDeadlineRequestResponse,
    TaskDependencyRequest,
    TaskDependencyResponse,
    TaskEfficiencyExclusionRequest,
    TaskHistoryResponse,
    TaskParticipantRequest,
    TaskParticipantResponse,
    TaskProjectOption,
    TaskResponse,
    TaskReturnResponse,
    TripAction,
    TripActionHistoryResponse,
    TripActionRequest,
    TripDocumentVersionResponse,
    TripMapEntry,
    TripMapResponse,
    TripRequestResponse,
    TripStatus,
    TripWriteRequest,
    UpdateApprovalRequest,
    UpdateCalendarEventRequest,
    UpdateChecklistItemRequest,
    UpdateProjectRequest,
    UpdateTaskRequest,
    UpdateTripRequest,
    WorkflowEdgeResponse,
    WorkflowNodeResponse,
    WorkflowPositionResponse,
    WorkflowResponse,
    WorkspaceApprovalArchiveCounts,
    WorkspaceBootstrapResponse,
    WorkspaceDepartmentResponse,
)

PERSON_COLORS = ("#0f6cbd", "#6b5b95", "#0e7a0d", "#9b3a4d", "#8a4f12")
SUBSIDY_ROUTE_VARIANT: Literal["subsidy"] = "subsidy"
PAYMENT_DEPUTY_APPROVAL_NODE = "deputy_chair"
PAYMENT_DEPUTY_USERNAME = "umid_rajabov"
PAYMENT_QUEUE_VIEWER_USERNAMES = frozenset({"davronbek_lyutfiddinov"})
SUBSIDY_APPROVAL_LABEL = "Утверждение первым заместителем председателя"
STATUS_LABELS = {
    "draft": "Черновик",
    "running": "Ожидает решения",
    "needs_revision": "На доработке",  # noqa: RUF001
    "approved": "Согласовано",
    "rejected": "Отклонено",
    "cancelled": "Отменено",
}
DEFAULT_APPROVAL_REMINDER_HOURS = (24, 2)
DEFAULT_APPROVAL_ESCALATION_AFTER_HOURS = 4
PROJECT_STAGE_STATUS = {
    "start": "new",
    "preparation": "in_progress",
    "approval": "in_progress",
    "success": "completed",
    "failure": "completed",
}
PROJECT_TRANSITIONS = {
    "start": {"preparation"},
    "preparation": {"start", "approval"},
    "approval": {"preparation", "success", "failure"},
    "success": {"approval"},
    "failure": {"approval"},
}
TRIP_STAGE_LABELS = {
    "launch": "Запуск",
    "deputy_approval": "Согласование первого заместителя",
    "manager_approval": "Утверждение председателем",
    "hr": "Кадровая служба",
    "approved": "Утверждено",
    "rejected": "Отклонено",
}
TRIP_STATUS_LABELS = {
    "draft": "Черновик",
    "running": "На согласовании",  # noqa: RUF001 - Russian UI label.
    "needs_revision": "На доработке",  # noqa: RUF001 - Russian UI label.
    "approved": "Утверждено",
    "rejected": "Отклонено",
    "annulled": "Аннулировано",
}

Record = Mapping[str, Any] | RowMapping


def _initials(full_name: str) -> str:
    return "".join(part[0] for part in full_name.split()[:2]).upper()


def person_from_record(row: Record, color_index: int = 0) -> PersonResponse:
    mode = row.get("admin_mode_enabled") if row["role"] in {"admin", "superadmin"} else None
    return PersonResponse(
        id=str(row["id"]),
        username=row["username"],
        name=row["full_name"],
        initials=_initials(row["full_name"]),
        role="employee" if mode is False else row["role"],
        admin_mode_enabled=mode,
        department_id=(str(row["department_id"]) if row.get("department_id") else None),
        position_id=(str(row["position_id"]) if row.get("position_id") else None),
        job_title=row["job_title"],
        color=PERSON_COLORS[color_index % len(PERSON_COLORS)],
        avatar_version=(
            row["avatar_updated_at"].isoformat() if row.get("avatar_updated_at") else None
        ),
        # Some focused queries and test doubles predate the employment-status field.
        # Treat an omitted value as the legacy active state while preserving explicit
        # blocked/archived values for workspace people references.
        status=row.get("status", "active"),
    )


def _time_label(value: datetime | None) -> str:
    if value is None:
        return ""
    local = value.astimezone()
    now = datetime.now(UTC).astimezone()
    if local.date() == now.date():
        return local.strftime("%H:%M")
    return local.strftime("%d.%m")


def _due_label(value: datetime | None) -> str:
    if value is None:
        return "Срок не указан"
    return value.astimezone(ZoneInfo("Asia/Tashkent")).strftime("%d.%m.%Y, %H:%M")


def _task_cycle(row: Record) -> TaskCycleResponse:
    config = row["schedule_config"] or {}
    return TaskCycleResponse(
        id=str(row["id"]),
        title=row["title"],
        schedule_kind=row["schedule_kind"],
        interval=int(config.get("interval", 1)),
        calendar_rule=config.get("calendarRule"),
        weekdays=list(config.get("weekdays", [])),
        month_days=list(config.get("monthDays", [])),
        timezone=row["timezone"],
        next_run_at=row["next_run_at"],
        is_enabled=row["is_enabled"],
    )


def _task_checklist_item(row: Record) -> TaskChecklistItemResponse:
    return TaskChecklistItemResponse(
        id=str(row["id"]),
        title=row["title"],
        is_completed=row["is_completed"],
        sort_order=row["sort_order"],
        created_by_user_id=str(row["created_by_user_id"]),
        completed_by_user_id=(
            str(row["completed_by_user_id"]) if row["completed_by_user_id"] else None
        ),
        completed_at=row["completed_at"],
        created_at=row["created_at"],
    )


def _task_comment(
    row: Record,
    current_user: AuthenticatedUser | None = None,
    reactions: Mapping[str, set[UUID]] | None = None,
) -> TaskCommentResponse:
    return TaskCommentResponse(
        id=str(row["id"]),
        author_user_id=str(row["author_user_id"]),
        body=row["body"],
        created_at=row["created_at"],
        edited_at=row["edited_at"],
        reactions=(
            _reaction_summaries(reactions or {}, current_user)
            if current_user is not None
            else []
        ),
    )


def _task_dependency(row: Record, dependency: Record) -> TaskDependencyResponse:
    return TaskDependencyResponse(
        depends_on_task_id=str(row["depends_on_task_id"]),
        dependency_kind=row["dependency_kind"],
        title=dependency["title"],
        status=dependency["status"],
    )


def _task(
    row: Record,
    *,
    participants: Sequence[TaskParticipantResponse] = (),
    checklist: Sequence[TaskChecklistItemResponse] = (),
    comments: Sequence[TaskCommentResponse] = (),
    dependencies: Sequence[TaskDependencyResponse] = (),
    cycle: TaskCycleResponse | None = None,
    parent_task_title: str | None = None,
    chat_id: UUID | None = None,
    latest_return: TaskReturnResponse | None = None,
    efficiency_excluded: bool = False,
    deadline_requests: Sequence[TaskDeadlineRequestResponse] = (),
) -> TaskResponse:
    checklist_done = sum(item.is_completed for item in checklist)
    return TaskResponse(
        id=str(row["id"]),
        title=row["title"],
        description=row["description"],
        project=row["project_key"] or "Без проекта",
        project_id=(
            str(row["project_hub_project_id"]) if row.get("project_hub_project_id") else None
        ),
        author_id=str(row["author_user_id"]),
        assignee_id=str(row["primary_assignee_user_id"]),
        due_label=_due_label(row["due_at"]),
        starts_at=row["starts_at"],
        due_at=row["due_at"],
        status=row["status"],
        priority=row["priority"],
        checklist_done=checklist_done,
        checklist_total=len(checklist),
        source_message_id=(str(row["source_message_id"]) if row["source_message_id"] else None),
        incoming_document_id=(
            str(row["incoming_document_id"]) if row.get("incoming_document_id") else None
        ),
        calendar_event_id=(str(row["calendar_event_id"]) if row.get("calendar_event_id") else None),
        result_text=row["result_text"],
        parent_task_id=(
            str(row["parent_task_id"])
            if row.get("parent_task_id") and parent_task_title is not None else None
        ),
        parent_task_title=parent_task_title,
        chat_id=str(chat_id) if chat_id else None,
        latest_return=latest_return,
        efficiency_excluded=efficiency_excluded,
        deadline_requests=list(deadline_requests),
        participants=list(participants),
        checklist=list(checklist),
        comments=list(comments),
        dependencies=list(dependencies),
        cycle=cycle,
    )


def _approval_version(row: Record) -> ApprovalRequestVersionResponse:
    payload = row["payload"] or {}
    return ApprovalRequestVersionResponse(
        version=row["version"],
        title=row["title"],
        amount=int(payload.get("amount", 0)),
        currency=str(payload.get("currency", "UZS")),
        purpose=str(payload.get("purpose", "")),
        details=_payment_details(payload),
        attachment_ids=[str(value) for value in row["attachment_ids"] or []],
        edited_by_user_id=str(row["edited_by_user_id"]),
        change_reason=row["change_reason"],
        change_comment=row["change_comment"],
        created_at=row["created_at"],
    )


def _approval_action(row: Record) -> ApprovalActionHistoryResponse:
    return ApprovalActionHistoryResponse(
        action=row["action"],
        comment=row["comment"],
        actor_user_id=str(row["actor_user_id"]),
        delegated_to_user_id=(
            str(row["delegated_to_user_id"]) if row.get("delegated_to_user_id") else None
        ),
        node_key=row["node_key"],
        created_at=row["created_at"],
    )


def _attachment(row: Record) -> AttachmentResponse:
    return AttachmentResponse(
        id=str(row["id"]),
        owner_type=row["owner_type"],
        owner_id=str(row["owner_id"]),
        file_name=row["file_name"],
        content_type=row["content_type"],
        byte_size=row["byte_size"],
        sha256=row["sha256"],
        uploaded_by_user_id=str(row["uploaded_by_user_id"]),
        document_role=row.get("document_role") or "general",
        media_kind=row.get("media_kind") or "file",
        media_duration_ms=row.get("media_duration_ms"),
        media_codec=row.get("media_codec"),
        image_width=row.get("image_width"),
        image_height=row.get("image_height"),
        created_at=row["created_at"],
    )


def _payment_details(
    payload: Mapping[str, Any],
    responsible_user_id: UUID | str | None = None,
) -> PaymentRequestDetails:
    return PaymentRequestDetails(
        budget_article_id=payload.get("budget_article_id"),
        budget_article_title=str(payload.get("budget_article_title", "")),
        transfer_type=payload.get("transfer_type"),
        project_name=str(payload.get("project_name", "")),
        project_code=str(payload.get("project_code", "")),
        project_id=payload.get("project_id"),
        workstream_id=payload.get("workstream_id"),
        project_item_id=payload.get("project_item_id"),
        calendar_event_id=payload.get("calendar_event_id"),
        source_account=str(payload.get("source_account", "")),
        destination_account=str(payload.get("destination_account", "")),
        request_priority=payload.get("request_priority", "normal"),
        deadline=payload.get("deadline"),
        comment=str(payload.get("comment", "")),
        trip_purpose=str(payload.get("trip_purpose", "")),
        trip_start_date=payload.get("trip_start_date"),
        trip_end_date=payload.get("trip_end_date"),
        employee_ids=[str(value) for value in payload.get("employee_ids", [])],
        payment_purpose=payload.get("payment_purpose"),
        payment_reason=str(payload.get("payment_reason", "")),
        responsible_user_id=(
            str(responsible_user_id)
            if responsible_user_id is not None
            else payload.get("responsible_user_id")
        ),
    )


def _approval_request(
    row: Record,
    versions: Sequence[ApprovalRequestVersionResponse] = (),
    actions: Sequence[ApprovalActionHistoryResponse] = (),
    active_stages: Sequence[ApprovalStageResponse] = (),
    deadline_control: ApprovalDeadlineControlResponse | None = None,
) -> ApprovalRequestResponse:
    payload = row["payload"] or {}
    status_value = str(row["status"])
    return ApprovalRequestResponse(
        id=str(row["id"]),
        workflow_id=str(row["template_id"]),
        number=str(payload.get("number", str(row["id"])[:8])),
        title=row["title"],
        amount=int(payload.get("amount", 0)),
        currency=str(payload.get("currency", "UZS")),
        status=row["status"],
        status_label=STATUS_LABELS.get(status_value, status_value),
        route_variant=(
            SUBSIDY_ROUTE_VARIANT
            if payload.get("payment_route_variant") == SUBSIDY_ROUTE_VARIANT else None
        ),
        payment_approval_route=(
            [PaymentRouteApprover(**actor) for actor in payment_route_actors(payload) or []]
            if payment_route_actors(payload) is not None else None
        ),
        payment_approval_step=payment_route_step(payload),
        active_node_keys=list(row["active_node_keys"] or []),
        active_stages=list(active_stages),
        stage_label=(
            " · ".join(stage.label for stage in active_stages)
            if active_stages
            else "Выполнено"
            if status_value == "approved"
            else "Отмена"
            if status_value in {"rejected", "cancelled"}
            else STATUS_LABELS.get(status_value, status_value)
        ),
        requester_id=str(row["requester_user_id"]),
        responsible_user_id=str(row.get("responsible_user_id") or row["requester_user_id"]),
        source_task_id=(str(row["source_task_id"]) if row["source_task_id"] else None),
        calendar_event_id=(str(row["calendar_event_id"]) if row.get("calendar_event_id") else None),
        purpose=str(payload.get("purpose", "")),
        details=_payment_details(
            payload,
            row.get("responsible_user_id") or row["requester_user_id"],
        ),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        revision=int(row.get("current_version", 1)),
        versions=list(versions),
        actions=list(actions),
        deadline_control=deadline_control or _approval_deadline_control(row),
    )


def _approval_deadline(row: Record) -> datetime | None:
    raw_value = (row.get("payload") or {}).get("deadline")
    if not raw_value:
        return None
    if isinstance(raw_value, datetime):
        return raw_value if raw_value.tzinfo is not None else raw_value.replace(tzinfo=UTC)
    try:
        parsed = datetime.fromisoformat(str(raw_value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _approval_reminder_hours(configs: Sequence[Mapping[str, Any]]) -> list[int]:
    configured: set[int] = set()
    for config in configs:
        values = config.get("reminderHoursBefore")
        if not isinstance(values, list):
            values = list(DEFAULT_APPROVAL_REMINDER_HOURS)
        for value in values:
            try:
                hour = int(value)
            except (TypeError, ValueError):
                continue
            if 1 <= hour <= 24 * 30:
                configured.add(hour)
    return sorted(configured or DEFAULT_APPROVAL_REMINDER_HOURS, reverse=True)


def _approval_escalation_hours(configs: Sequence[Mapping[str, Any]]) -> int | None:
    values: list[int] = []
    for config in configs:
        if config.get("escalationEnabled", True) is False:
            continue
        try:
            value = int(config.get("escalationAfterHours", DEFAULT_APPROVAL_ESCALATION_AFTER_HOURS))
        except (TypeError, ValueError):
            value = DEFAULT_APPROVAL_ESCALATION_AFTER_HOURS
        if 1 <= value <= 24 * 30:
            values.append(value)
    return min(values) if values else None


def _deadline_event(row: Record) -> ApprovalDeadlineEventResponse:
    return ApprovalDeadlineEventResponse(
        id=str(row["id"]),
        event_type=row["event_type"],
        recipient_user_id=str(row["recipient_user_id"]),
        recipient_role=row["recipient_role"],
        node_key=row["node_key"],
        threshold_hours=int(row["threshold_hours"]),
        deadline_at=row["deadline_at"],
        created_at=row["created_at"],
    )


def _approval_deadline_control(
    row: Record,
    configs: Sequence[Mapping[str, Any]] = (),
    events: Sequence[ApprovalDeadlineEventResponse] = (),
    *,
    now: datetime | None = None,
) -> ApprovalDeadlineControlResponse:
    current_time = now or datetime.now(UTC)
    deadline = _approval_deadline(row)
    reminder_hours = _approval_reminder_hours(configs)
    escalation_hours = _approval_escalation_hours(configs)
    if deadline is None:
        return ApprovalDeadlineControlResponse(
            status="not_set",
            reminder_hours_before=reminder_hours,
            escalation_after_hours=escalation_hours,
            events=list(events),
        )
    remaining_seconds = int((deadline - current_time).total_seconds())
    finished = row["status"] in {"approved", "rejected", "cancelled"}
    status: Literal["not_set", "on_track", "due_soon", "overdue", "finished"]
    if finished:
        status = "finished"
    elif remaining_seconds < 0:
        status = "overdue"
    elif remaining_seconds <= max(reminder_hours, default=24) * 3600:
        status = "due_soon"
    else:
        status = "on_track"
    escalation_at = (
        deadline + timedelta(hours=escalation_hours)
        if escalation_hours is not None and not finished
        else None
    )
    candidates = (
        []
        if finished
        else [
            candidate
            for candidate in [
                *(deadline - timedelta(hours=hours) for hours in reminder_hours),
                deadline,
                escalation_at,
            ]
            if candidate is not None and candidate > current_time
        ]
    )
    return ApprovalDeadlineControlResponse(
        status=status,
        remaining_seconds=remaining_seconds,
        reminder_hours_before=reminder_hours,
        escalation_after_hours=escalation_hours,
        next_event_at=min(candidates) if candidates else None,
        escalation_at=escalation_at,
        events=list(events),
    )


def _is_ordinary_payment_deputy_stage(request_row: Record, node_key: str) -> bool:
    return node_key == PAYMENT_DEPUTY_APPROVAL_NODE and (
        (request_row.get("payload") or {}).get("payment_route_variant") != SUBSIDY_ROUTE_VARIANT
    ) and payment_route_actors(request_row.get("payload") or {}) is None


def _can_act_from_config(
    current_user: AuthenticatedUser,
    request_row: Record,
    node_key: str,
    config: Mapping[str, Any],
) -> bool:
    request_payload = request_row.get("payload") or {}
    if (node_key == PAYMENT_DEPUTY_APPROVAL_NODE
            and payment_route_actors(request_payload) is not None):
        actor = payment_route_actor(request_payload)
        return actor is not None and str(current_user.id) == actor["user_id"]
    if _is_ordinary_payment_deputy_stage(request_row, node_key):
        return current_user.username.casefold() == PAYMENT_DEPUTY_USERNAME
    if current_user.role in {"admin", "superadmin"}:
        return True
    override = (request_row.get("actor_overrides") or {}).get(node_key)
    if override is not None:
        return str(current_user.id) == str(override)
    request_payload = request_row.get("payload") or {}
    if (node_key == PAYMENT_DEPUTY_APPROVAL_NODE
            and request_payload.get("payment_route_variant") == SUBSIDY_ROUTE_VARIANT):
        approver_id = request_payload.get("subsidy_approver_user_id")
        return bool(approver_id) and str(current_user.id) == str(approver_id)
    approver_user_id = config.get("approverUserId")
    if approver_user_id:
        return str(current_user.id) == str(approver_user_id)
    position_id = str(current_user.position_id) if current_user.position_id else None
    approver_position_ids = config.get("approverPositionIds")
    if isinstance(approver_position_ids, list):
        return position_id is not None and position_id in {
            str(value) for value in approver_position_ids
        }
    approver_position_id = config.get("approverPositionId")
    if approver_position_id:
        return position_id == str(approver_position_id)
    approver_role = config.get("approverRole", "manager")
    if approver_role == "manager":
        return current_user.role in {"manager", "admin"}
    return current_user.role == approver_role or current_user.role == "admin"


def _is_privileged(current_user: AuthenticatedUser) -> bool:
    return current_user.role in {"manager", "admin", "superadmin"}


def _can_manage_project(current_user: AuthenticatedUser, row: Record) -> bool:
    if current_user.role in {"admin", "superadmin"}:
        return True
    if is_executive_leader(current_user.job_title):
        return current_user.id in {row["manager_user_id"], row["created_by_user_id"]}
    return current_user.role == "manager"


def _project_action(row: Record) -> ProjectStageActionResponse:
    return ProjectStageActionResponse(
        id=str(row["id"]),
        actor_user_id=str(row["actor_user_id"]),
        from_stage=row["from_stage"],
        to_stage=row["to_stage"],
        action=row["action"],
        comment=row["comment"],
        created_at=row["created_at"],
    )


def _project(
    row: Record,
    current_user: AuthenticatedUser,
    history: Sequence[ProjectStageActionResponse] = (),
    chat_id: UUID | None = None,
) -> ProjectResponse:
    can_manage = _can_manage_project(current_user, row)
    return ProjectResponse(
        id=str(row["id"]),
        code=row["code"],
        title=row["title"],
        description=row["description"] or "",
        manager_user_id=str(row["manager_user_id"]),
        start_date=row["start_date"],
        end_date=row["end_date"],
        budget=int(row["budget"]),
        spent_budget=int(row["spent_budget"]),
        remaining_budget=int(row["budget"]) - int(row["spent_budget"]),
        currency=row["currency"],
        status=row["status"],
        stage=row["stage"],
        created_by_user_id=str(row["created_by_user_id"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        can_edit=can_manage,
        can_move=can_manage,
        chat_id=str(chat_id) if chat_id else None,
        history=list(history),
    )


def _trip_action(row: Record) -> TripActionHistoryResponse:
    return TripActionHistoryResponse(
        id=str(row["id"]),
        actor_user_id=str(row["actor_user_id"]),
        from_stage=row["from_stage"],
        to_stage=row["to_stage"],
        action=row["action"],
        comment=row["comment"],
        created_at=row["created_at"],
    )


async def _trip_directory_deputy_id(connection: AsyncConnection) -> UUID | None:
    """Resolve the original first-deputy position for trips predating route pinning."""
    candidate_ids = (await connection.execute(
        select(users.c.id).join(positions, users.c.position_id == positions.c.id).where(
            users.c.status == "active", positions.c.is_active.is_(True),
            positions.c.name.ilike("Rais birinchi%"),
        ).limit(2)
    )).scalars().all()
    return candidate_ids[0] if len(candidate_ids) == 1 else None


async def _trip_visibility_people(
    connection: AsyncConnection,
) -> tuple[UUID | None, UUID | None, UUID | None]:
    settings = (await connection.execute(
        select(hr_settings.c.chair_user_id, hr_settings.c.hr_user_id).where(hr_settings.c.id == 1)
    )).first()
    return (
        settings[0] if settings else None,
        settings[1] if settings else None,
        await _trip_directory_deputy_id(connection),
    )


def _trip_participating_ids(user_id: UUID) -> Select[tuple[UUID]]:
    return select(trip_request_employees.c.request_id).where(
        trip_request_employees.c.user_id == user_id,
    )


def _trip_visibility_condition(
    current_user: AuthenticatedUser,
    chair_user_id: UUID | None,
    hr_user_id: UUID | None,
    legacy_deputy_id: UUID | None,
) -> ColumnElement[bool]:
    existing = trip_requests.c.deleted_at.is_(None)
    if current_user.role != "employee":
        return existing
    user_id = current_user.id
    visible = [
        trip_requests.c.requester_user_id == user_id,
        trip_requests.c.id.in_(_trip_participating_ids(user_id)),
        trip_requests.c.hr_processor_user_id == user_id,
        and_(
            trip_requests.c.status == "approved",
            or_(trip_requests.c.order_revision_snapshot["hrUserId"].astext == str(user_id),
                true() if hr_user_id == user_id else false()),
        ),
        and_(trip_requests.c.deputy_approver_user_id == user_id, trip_requests.c.stage != "launch"),
    ]
    if chair_user_id == user_id:
        visible.append(and_(
            or_(trip_requests.c.workflow_version >= 2, trip_requests.c.hr_processing_required,
                trip_requests.c.order_revision_stage.is_not(None)),
            trip_requests.c.stage != "launch",
        ))
    if legacy_deputy_id == user_id:
        visible.append(and_(
            trip_requests.c.workflow_version == 3, trip_requests.c.stage != "launch",
            trip_requests.c.deputy_approver_user_id.is_(None),
        ))
    return and_(existing, or_(*visible))


async def _trip_deputy_user_id(connection: AsyncConnection) -> UUID | None:
    """Resolve the published trip approver, falling back to the directory position."""
    config = await connection.scalar(
        select(approval_nodes.c.config)
        .join(approval_templates, approval_templates.c.id == approval_nodes.c.template_id)
        .where(
            approval_templates.c.template_key == "trip",
            approval_templates.c.status == "published",
            approval_nodes.c.node_key == "deputy_approval",
            approval_nodes.c.kind == "approval",
        )
        .order_by(approval_templates.c.version.desc())
        .limit(1)
    ) or {}
    if config.get("approverUserId"):
        try:
            approver_id = UUID(str(config["approverUserId"]))
        except ValueError:
            return None
        return await connection.scalar(select(users.c.id).where(
            users.c.id == approver_id, users.c.status == "active",
        ))
    position_id = config.get("approverPositionId")
    if position_id:
        try:
            configured_position_id = UUID(str(position_id))
        except ValueError:
            return None
        candidate_ids = (await connection.execute(
            select(users.c.id).join(positions, users.c.position_id == positions.c.id).where(
                users.c.status == "active", positions.c.is_active.is_(True),
                positions.c.id == configured_position_id,
            ).limit(2)
        )).scalars().all()
        return candidate_ids[0] if len(candidate_ids) == 1 else None
    return await _trip_directory_deputy_id(connection)


def _trip_row_deputy_id(
    row: Record, configured_id: UUID | None, legacy_id: UUID | None = None,
) -> UUID | None:
    if row.get("deputy_approver_user_id"):
        return cast(UUID, row["deputy_approver_user_id"])
    if row.get("workflow_version") == 3 and row.get("stage") != "launch":
        return legacy_id
    return configured_id


def _can_manage_trip(row: Record, current_user: AuthenticatedUser) -> bool:
    return current_user.role == "superadmin" or row["requester_user_id"] == current_user.id


def _can_delete_trip(row: Record, current_user: AuthenticatedUser) -> bool:
    if not _can_manage_trip(row, current_user):
        return False
    editable = row["stage"] == "launch" and row["status"] in {"draft", "needs_revision"}
    archived_decision = current_user.role == "superadmin" and row["status"] in {
        "rejected", "annulled",
    }
    return editable or archived_decision


def _trip_allowed_actions(
    row: Record, current_user: AuthenticatedUser, chair_user_id: UUID | None = None,
    deputy_user_id: UUID | None = None,
    hr_user_id: UUID | None = None,
) -> list[TripAction]:
    stage = row["stage"]
    status = row["status"]
    if status == "annulled":
        return []
    if status == "approved":
        from .trip_order_revision_permissions import order_revision_actions

        actions = order_revision_actions(row, current_user, chair_user_id, hr_user_id)
        if not row.get("order_revision_stage") and _can_manage_trip(row, current_user):
            return ["annul", *actions]
        return actions
    management_actions: list[TripAction] = (
        ["withdraw"] if status == "running" and not row.get("order_pdf_key")
        and (row["workflow_version"] >= 2 or row.get("hr_processing_required")
             or current_user.role == "superadmin")
        and _can_manage_trip(row, current_user) else []
    )
    if row.get("hr_processing_required"):
        if stage == "manager_approval":
            return ["approve", "return", "reject", *management_actions] \
                if current_user.id == chair_user_id else management_actions
        if stage == "hr":
            if not row.get("resolved_brief_key"):
                return ["approve", *management_actions] \
                    if current_user.id == chair_user_id else management_actions
            return ["complete", "return", "reject", *management_actions] \
                if current_user.id == row.get("hr_processor_user_id") else management_actions
    if stage == "launch" and row["requester_user_id"] == current_user.id:
        return ["resubmit"] if status == "needs_revision" else ["submit"]
    if stage == "deputy_approval" and row["workflow_version"] == 3 and (
        current_user.id == (row.get("deputy_approver_user_id") or deputy_user_id)
    ):
        return ["approve", "return", "reject", *management_actions]
    if stage == "manager_approval" and (
        (row["workflow_version"] >= 2 and current_user.id == chair_user_id)
        or (row["workflow_version"] == 1 and _is_privileged(current_user))
    ):
        return ["approve", "return", "reject", *management_actions]
    if stage == "hr" and row["workflow_version"] == 1 and current_user.role in {
        "admin", "superadmin",
    }:
        return ["approve", "return", "reject"]
    return management_actions


async def _trip_document_versions(
    connection: AsyncConnection, request_ids: Sequence[UUID],
) -> dict[UUID, list[TripDocumentVersionResponse]]:
    from .tables import trip_document_revisions

    versions: dict[UUID, list[TripDocumentVersionResponse]] = {}
    if not request_ids:
        return versions
    rows = (await connection.execute(select(trip_document_revisions).where(
        trip_document_revisions.c.request_id.in_(request_ids),
        trip_document_revisions.c.kind.in_(["order", "resolution", "brief"]),
    ).order_by(trip_document_revisions.c.created_at.desc()))).mappings().all()
    for row in rows:
        facts = row["facts"] or {}
        versions.setdefault(row["request_id"], []).append(TripDocumentVersionResponse(
            id=str(row["id"]), kind=row["kind"], number=str(facts.get("number") or ""),
            series=str(facts.get("series") or ""), issued=str(facts.get("issued") or ""),
            created_at=row["created_at"],
        ))
    return versions


def _trip_number(request_id: UUID) -> str:
    return f"TR-{request_id.hex[:8].upper()}"


def _trip_request(
    row: Record,
    current_user: AuthenticatedUser,
    employee_ids: Sequence[UUID] = (),
    actions: Sequence[TripActionHistoryResponse] = (),
    chat_id: UUID | None = None,
    chair_user_id: UUID | None = None,
    deputy_user_id: UUID | None = None,
    hr_user_id: UUID | None = None,
    document_versions: Sequence[TripDocumentVersionResponse] = (),
) -> TripRequestResponse:
    return TripRequestResponse(
        id=str(row["id"]),
        number=_trip_number(row["id"]),
        requester_user_id=str(row["requester_user_id"]),
        workflow_version=row["workflow_version"],
        hr_processing_required=bool(row.get("hr_processing_required")),
        hr_processor_user_id=str(row["hr_processor_user_id"])
        if row.get("hr_processor_user_id") else None,
        has_resolution=bool(row.get("resolved_brief_key")),
        resolution_at=row.get("resolution_at"),
        order_series=row.get("order_series") or "",
        order_purpose=row.get("order_purpose") or "",
        order_manually_registered=bool(row.get("order_manually_registered")),
        order_revision_stage=row.get("order_revision_stage"),
        order_revision_hr_user_id=(row.get("order_revision_snapshot") or {}).get("hrUserId"),
        document_versions=list(document_versions),
        purpose=row["purpose"],
        destination=row["destination"],
        start_date=row["start_date"],
        end_date=row["end_date"],
        employee_ids=[str(value) for value in employee_ids],
        brief_text=row["brief_text"] or "",
        brief_format=row.get("brief_format") or "manual",
        brief_font_size=row.get("brief_font_size") or 11,
        brief_font_weight=row.get("brief_font_weight") or "regular",
        expense_source=row["expense_source"] or "",
        brief_attachment_name=row["brief_attachment_name"],
        brief_attachment_type=row["brief_attachment_type"],
        brief_attachment_size=row["brief_attachment_size"],
        original_signature_confirmed=bool(row["original_signature_confirmed_at"]),
        has_employee_signature=bool(row["employee_signature_key"]),
        has_signed_brief=bool(row["signed_brief_key"]),
        order_number=row["order_number"],
        order_issued_at=row["order_issued_at"],
        has_order_pdf=bool(row["order_pdf_key"]),
        stage=row["stage"],
        stage_label=(
            "Аннулировано" if row["status"] == "annulled"
            else "Утверждение руководителем"
            if row["workflow_version"] == 1 and row["stage"] == "manager_approval"
            and not row.get("hr_processing_required")
            else TRIP_STAGE_LABELS[row["stage"]]
        ),
        status=row["status"],
        status_label=TRIP_STATUS_LABELS[row["status"]],
        can_edit=_can_manage_trip(row, current_user) and row["stage"] == "launch"
        and row["status"] in {"draft", "needs_revision"},
        can_delete=_can_delete_trip(row, current_user),
        allowed_actions=_trip_allowed_actions(
            row, current_user, chair_user_id, deputy_user_id, hr_user_id,
        ),
        chat_id=str(chat_id) if chat_id else None,
        actions=list(actions),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        finished_at=row["finished_at"],
    )


async def _project_action_map(
    connection: AsyncConnection,
    project_ids: Sequence[UUID],
) -> dict[UUID, list[ProjectStageActionResponse]]:
    if not project_ids:
        return {}
    rows = (
        (
            await connection.execute(
                select(project_stage_actions)
                .where(project_stage_actions.c.project_id.in_(project_ids))
                .order_by(project_stage_actions.c.project_id, project_stage_actions.c.created_at)
            )
        )
        .mappings()
        .all()
    )
    result: dict[UUID, list[ProjectStageActionResponse]] = {}
    for row in rows:
        result.setdefault(row["project_id"], []).append(_project_action(row))
    return result


async def _trip_employees_by_request(
    connection: AsyncConnection,
    request_ids: Sequence[UUID] | Select[tuple[UUID]],
) -> dict[UUID, list[UUID]]:
    if not isinstance(request_ids, Select) and not request_ids:
        return {}
    employees: dict[UUID, list[UUID]] = {}
    rows = (await connection.execute(
        select(trip_request_employees.c.request_id, trip_request_employees.c.user_id)
        .where(trip_request_employees.c.request_id.in_(request_ids))
        .order_by(trip_request_employees.c.request_id, trip_request_employees.c.user_id),
    )).all()
    for request_id, user_id in rows:
        employees.setdefault(request_id, []).append(user_id)
    return employees


async def _trip_detail_maps(
    connection: AsyncConnection,
    request_ids: Sequence[UUID],
) -> tuple[dict[UUID, list[UUID]], dict[UUID, list[TripActionHistoryResponse]]]:
    if not request_ids:
        return {}, {}
    employees = await _trip_employees_by_request(connection, request_ids)
    action_rows = (
        (
            await connection.execute(
                select(trip_request_actions)
                .where(trip_request_actions.c.request_id.in_(request_ids))
                .order_by(trip_request_actions.c.request_id, trip_request_actions.c.created_at)
            )
        )
        .mappings()
        .all()
    )
    actions: dict[UUID, list[TripActionHistoryResponse]] = {}
    for row in action_rows:
        actions.setdefault(row["request_id"], []).append(_trip_action(row))
    return employees, actions


def _reaction_summaries(
    grouped: Mapping[str, set[UUID]],
    current_user: AuthenticatedUser,
) -> list[MessageReactionResponse]:
    return [
        MessageReactionResponse(
            emoji=cast(Any, emoji),
            count=len(user_ids),
            reacted_by_current_user=current_user.id in user_ids,
            reactor_user_ids=[str(user_id) for user_id in sorted(user_ids, key=str)],
        )
        for emoji in messenger_service.REACTION_EMOJIS
        if (user_ids := grouped.get(emoji))
    ]


def _feed_comment(
    row: Record,
    current_user: AuthenticatedUser,
    reactions: Mapping[str, set[UUID]] | None = None,
) -> FeedCommentResponse:
    return FeedCommentResponse(
        id=str(row["id"]),
        author_user_id=str(row["author_user_id"]),
        body=row["body"],
        parent_comment_id=(str(row["parent_comment_id"]) if row["parent_comment_id"] else None),
        reactions=_reaction_summaries(reactions or {}, current_user),
        can_delete=row["author_user_id"] == current_user.id
        or current_user.role in {"admin", "superadmin"},
        created_at=row["created_at"],
    )


def _feed_post(
    row: Record,
    current_user: AuthenticatedUser,
    comments: Sequence[FeedCommentResponse] = (),
    reactions: Mapping[str, set[UUID]] | None = None,
) -> FeedPostResponse:
    grouped_reactions = reactions or {}
    like_user_ids = grouped_reactions.get("👍", set())
    return FeedPostResponse(
        id=str(row["id"]),
        author_user_id=str(row["author_user_id"]) if row["author_user_id"] else None,
        system_kind=row["system_kind"],
        birthday_user_id=str(row["birthday_user_id"]) if row["birthday_user_id"] else None,
        title=row["title"],
        body=row["body"],
        is_pinned=row["is_pinned"],
        liked_by_current_user=current_user.id in like_user_ids,
        like_count=len(like_user_ids),
        reactions=_reaction_summaries(grouped_reactions, current_user),
        can_edit=not row["system_kind"] and (
            row["author_user_id"] == current_user.id or _is_privileged(current_user)
        ),
        can_delete=current_user.role in {"admin", "superadmin"} or (
            not row["system_kind"] and row["author_user_id"] == current_user.id
        ),
        can_pin=not row["system_kind"] and (
            row["author_user_id"] == current_user.id
            or current_user.role in {"admin", "superadmin"}
        ),
        comments=list(comments),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


async def _feed_detail_maps(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    post_ids: Sequence[UUID],
) -> tuple[
    dict[UUID, list[FeedCommentResponse]],
    dict[UUID, dict[str, set[UUID]]],
]:
    if not post_ids:
        return {}, {}
    comment_rows = (
        (
            await connection.execute(
                select(feed_comments)
                .where(feed_comments.c.post_id.in_(post_ids))
                .order_by(feed_comments.c.post_id, feed_comments.c.created_at)
            )
        )
        .mappings()
        .all()
    )
    post_reaction_rows = (
        (
            await connection.execute(
                select(feed_reactions).where(feed_reactions.c.post_id.in_(post_ids))
            )
        )
        .mappings()
        .all()
    )
    comment_ids = [row["id"] for row in comment_rows]
    comment_reaction_rows = (
        (
            await connection.execute(
                select(feed_comment_reactions).where(
                    feed_comment_reactions.c.comment_id.in_(comment_ids)
                )
            )
        ).mappings().all()
        if comment_ids
        else []
    )
    comments: dict[UUID, list[FeedCommentResponse]] = {}
    post_reactions: dict[UUID, dict[str, set[UUID]]] = {}
    comment_reactions: dict[UUID, dict[str, set[UUID]]] = {}
    for row in comment_reaction_rows:
        comment_reactions.setdefault(row["comment_id"], {}).setdefault(
            row["emoji"], set()
        ).add(row["user_id"])
    for row in comment_rows:
        comments.setdefault(row["post_id"], []).append(
            _feed_comment(row, current_user, comment_reactions.get(row["id"]))
        )
    for row in post_reaction_rows:
        post_reactions.setdefault(row["post_id"], {}).setdefault(
            row["kind"], set()
        ).add(row["user_id"])
    return comments, post_reactions


def _calendar_event(
    row: Record,
    current_user: AuthenticatedUser,
    attendees: Sequence[Record] = (),
) -> CalendarEventResponse:
    attendance_by_user = {attendee["user_id"]: attendee for attendee in attendees}
    current_attendance = attendance_by_user.get(current_user.id)
    linked_trip = row.get("trip_request_id") is not None
    return CalendarEventResponse(
        id=str(row["id"]),
        organizer_user_id=str(row["organizer_user_id"]),
        project_id=str(row["project_id"]) if row.get("project_id") else None,
        workstream_id=str(row["workstream_id"]) if row.get("workstream_id") else None,
        project_item_id=str(row["project_item_id"]) if row.get("project_item_id") else None,
        title=row["title"],
        description=row["description"] or "",
        event_type=row["event_type"],
        color=row.get("color"),
        icon_key=row.get("icon_key"),
        starts_at=row["starts_at"],
        ends_at=row["ends_at"],
        all_day=row["all_day"],
        location=row["location"] or "",
        status=row["status"],
        attendee_ids=[str(attendee["user_id"]) for attendee in attendees],
        attendees=[
            CalendarEventAttendeeResponse(
                user_id=str(attendee["user_id"]),
                status=attendee["status"],
                responded_at=attendee["responded_at"],
            )
            for attendee in attendees
        ],
        current_user_attendance_status=(
            current_attendance["status"] if current_attendance is not None else None
        ),
        can_respond=(
            not linked_trip and current_attendance is not None
            and current_user.id != row["organizer_user_id"]
            and row["status"] == "scheduled"
        ),
        can_edit=not linked_trip and (
            row["organizer_user_id"] == current_user.id or _is_privileged(current_user)
        ),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


async def _calendar_attendee_map(
    connection: AsyncConnection,
    event_ids: Sequence[UUID],
) -> dict[UUID, list[Record]]:
    if not event_ids:
        return {}
    rows = (
        (
            await connection.execute(
                select(calendar_event_attendees)
                .where(calendar_event_attendees.c.event_id.in_(event_ids))
                .order_by(calendar_event_attendees.c.event_id, calendar_event_attendees.c.user_id)
            )
        )
        .mappings()
        .all()
    )
    result: dict[UUID, list[Record]] = {}
    for row in rows:
        result.setdefault(row["event_id"], []).append(row)
    return result


async def _active_stages_for_requests(
    connection: AsyncConnection,
    request_rows: Sequence[Record],
    current_user: AuthenticatedUser,
) -> dict[UUID, list[ApprovalStageResponse]]:
    template_ids = list({row["template_id"] for row in request_rows})
    if not template_ids:
        return {}
    node_rows = (
        (
            await connection.execute(
                select(approval_nodes).where(approval_nodes.c.template_id.in_(template_ids))
            )
        )
        .mappings()
        .all()
    )
    nodes = {(row["template_id"], row["node_key"]): row for row in node_rows}
    result: dict[UUID, list[ApprovalStageResponse]] = {}
    for request_row in request_rows:
        stages: list[ApprovalStageResponse] = []
        for key in request_row["active_node_keys"] or []:
            node = nodes.get((request_row["template_id"], key))
            if node is None:
                continue
            stages.append(
                ApprovalStageResponse(
                    key=node["node_key"],
                    label=(
                        f"Согласование: {actor['name']}"
                        if key == PAYMENT_DEPUTY_APPROVAL_NODE
                        and (actor := payment_route_actor(request_row.get("payload") or {}))
                        else
                        SUBSIDY_APPROVAL_LABEL
                        if key == PAYMENT_DEPUTY_APPROVAL_NODE
                        and (request_row.get("payload") or {}).get("payment_route_variant")
                        == SUBSIDY_ROUTE_VARIANT
                        else node["title"]
                    ),
                    kind=node["kind"],
                    can_act=_can_act_from_config(
                        current_user,
                        request_row,
                        key,
                        node["config"] or {},
                    ),
                )
            )
        result[request_row["id"]] = stages
    return result


def _payment_queue_read_all(current_user: AuthenticatedUser) -> bool:
    return (
        current_user.role in {"admin", "superadmin"}
        or current_user.username.casefold() in PAYMENT_QUEUE_VIEWER_USERNAMES
    )


async def _payment_visibility_nodes(
    connection: AsyncConnection,
    template_ids: set[UUID] | None = None,
) -> Sequence[RowMapping]:
    statement = (
        select(approval_nodes, approval_templates.c.status.label("template_status"))
        .join(approval_templates, approval_templates.c.id == approval_nodes.c.template_id)
        .where(
            approval_templates.c.template_key == "payment",
            approval_nodes.c.kind == "approval",
        )
    )
    if template_ids is not None:
        statement = statement.where(or_(
            approval_templates.c.status == "published",
            approval_nodes.c.template_id.in_(template_ids),
        ))
    return (await connection.execute(statement)).mappings().all()


def _has_published_payment_assignment(
    current_user: AuthenticatedUser,
    nodes: Sequence[Record],
) -> bool:
    return any(
        node["template_status"] == "published"
        and _can_act_from_config(current_user, {}, node["node_key"], node["config"] or {})
        for node in nodes
    )


async def _visible_approval_requests(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_rows: Sequence[Record] | None = None,
) -> list[Record]:
    if request_rows is None:
        request_rows = (await connection.execute(
            select(approval_requests).order_by(approval_requests.c.updated_at.desc()),
        )).mappings().all()
    # Named read access is independent of workflow decision assignments.
    if not request_rows or _payment_queue_read_all(current_user):
        return list(request_rows)
    template_ids = {row["template_id"] for row in request_rows}
    nodes = await _payment_visibility_nodes(connection, template_ids)
    # Launch/correction permissions and unpublished edits do not grant a global queue.
    if _has_published_payment_assignment(current_user, nodes):
        return list(request_rows)
    nodes_by_template: dict[UUID, list[Record]] = {}
    for node in nodes:
        nodes_by_template.setdefault(node["template_id"], []).append(node)
    return [
        row for row in request_rows
        if row["requester_user_id"] == current_user.id
        or any(
            actor["user_id"] == str(current_user.id)
            for actor in payment_route_actors(row.get("payload") or {}) or []
        )
        or any(
            _can_act_from_config(current_user, row, node["node_key"], node["config"] or {})
            for node in nodes_by_template.get(row["template_id"], [])
        )
    ]


async def _approval_visibility_condition(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
) -> ColumnElement[bool]:
    """Apply the same queue and snapshot assignments before SQL pagination."""
    if _payment_queue_read_all(current_user):
        return true()
    nodes = await _payment_visibility_nodes(connection)
    if _has_published_payment_assignment(current_user, nodes):
        return true()

    user_id = str(current_user.id)
    payload = approval_requests.c.payload
    project_route = payload[ROUTE_ACTORS]
    has_project_route = func.jsonb_typeof(project_route).is_not_distinct_from("array")
    is_subsidy = payload["payment_route_variant"].astext.is_not_distinct_from(
        SUBSIDY_ROUTE_VARIANT
    )
    access = [
        approval_requests.c.requester_user_id == current_user.id,
        project_route.contains([{"user_id": user_id}]),
    ]
    for node in nodes:
        key = node["node_key"]
        override = approval_requests.c.actor_overrides[key].astext
        default_assignment = _can_act_from_config(current_user, {}, key, node["config"] or {})
        assigned: ColumnElement[bool]
        if key == PAYMENT_DEPUTY_APPROVAL_NODE:
            # Project assignments are checked above, independent of the current route step.
            subsidy_assignment = or_(
                override == user_id,
                and_(override.is_(None), payload["subsidy_approver_user_id"].astext == user_id),
            )
            assigned = and_(~has_project_route, or_(
                and_(is_subsidy, subsidy_assignment),
                ~is_subsidy if default_assignment else false(),
            ))
        else:
            assigned = (
                or_(override == user_id, override.is_(None))
                if default_assignment else override == user_id
            )
        access.append(and_(approval_requests.c.template_id == node["template_id"], assigned))
    return or_(*access)


_ARCHIVE_PAGE_SIZE = 15
_PAYMENT_COMPLETED = approval_requests.c.status == "approved"
_PAYMENT_CANCELLED = approval_requests.c.status.in_(("rejected", "cancelled"))
_TRIP_COMPLETED = and_(
    trip_requests.c.status == "approved", trip_requests.c.order_revision_stage.is_(None),
)
_TRIP_CANCELLED = and_(
    trip_requests.c.status.in_(("rejected", "annulled")),
    trip_requests.c.order_revision_stage.is_(None),
)


def _archive_status_condition(
    status: ApprovalArchiveStatus,
    completed: ColumnElement[bool],
    cancelled: ColumnElement[bool],
) -> ColumnElement[bool]:
    if status == "finished":
        return or_(completed, cancelled)
    return completed if status == "completed" else cancelled


async def _archive_counts(
    connection: AsyncConnection,
    table: Table,
    visible: ColumnElement[bool],
    completed: ColumnElement[bool],
    cancelled: ColumnElement[bool],
) -> ApprovalArchiveCounts:
    row = (await connection.execute(
        select(func.count().filter(completed), func.count().filter(cancelled))
        .select_from(table)
        .where(visible, or_(completed, cancelled)),
    )).one()
    return ApprovalArchiveCounts(completed=row[0], cancelled=row[1])


async def _archive_rows(
    connection: AsyncConnection,
    table: Table,
    condition: ColumnElement[bool],
    offset: int,
) -> tuple[Sequence[RowMapping], int]:
    order_at = func.coalesce(table.c.finished_at, table.c.updated_at)
    page = (
        select(table, order_at.label("archive_order_at"))
        .where(condition).order_by(order_at.desc(), table.c.id.desc())
        .limit(_ARCHIVE_PAGE_SIZE).offset(offset).subquery()
    )
    total = (
        select(func.count().label("archive_total")).select_from(table).where(condition).subquery()
    )
    # A left join still returns the count when the requested window has become empty.
    rows = (await connection.execute(
        select(page, total.c.archive_total)
        .select_from(total.outerjoin(page, true()))
        .order_by(page.c.archive_order_at.desc(), page.c.id.desc()),
    )).mappings().all()
    return [row for row in rows if row["id"] is not None], rows[0]["archive_total"]


def _approval_request_number() -> ColumnElement[str]:
    return func.coalesce(
        approval_requests.c.payload["number"].astext,
        func.left(sql_cast(approval_requests.c.id, Text), 8),
    )


def _payment_archive_filter(
    current_user: AuthenticatedUser,
    visible: ColumnElement[bool],
    query: str,
    scope: ApprovalArchiveScope,
) -> ColumnElement[bool]:
    filters = [visible]
    if scope == "mine":
        filters.append(approval_requests.c.requester_user_id == current_user.id)
    if query := query.strip():
        fields = (
            _approval_request_number(),
            approval_requests.c.title,
            *(approval_requests.c.payload[key].astext
              for key in ("purpose", "project_name", "project_code")),
        )
        filters.append(or_(*(field.icontains(query, autoescape=True) for field in fields)))
    return and_(*filters)


async def _linked_archived_payments(
    connection: AsyncConnection,
    visible: ColumnElement[bool],
) -> list[ApprovalRequestLink]:
    payload = approval_requests.c.payload
    references = ("project_id", "workstream_id", "project_item_id")
    rows = (await connection.execute(
        select(
            approval_requests.c.id,
            approval_requests.c.title,
            _approval_request_number().label("number"),
            approval_requests.c.status,
            approval_requests.c.calendar_event_id,
            *(payload[key].astext.label(key) for key in references),
        ).where(
            visible,
            or_(_PAYMENT_COMPLETED, _PAYMENT_CANCELLED),
            or_(payload["project_id"].astext.is_not(None),
                approval_requests.c.calendar_event_id.is_not(None)),
        ).order_by(approval_requests.c.updated_at.desc(), approval_requests.c.id.desc()),
    )).mappings().all()
    return [
        ApprovalRequestLink(
            id=str(row["id"]), title=row["title"], number=row["number"],
            status_label=STATUS_LABELS[row["status"]],
            stage_label="Выполнено" if row["status"] == "approved" else "Отмена",
            calendar_event_id=str(row["calendar_event_id"]) if row["calendar_event_id"] else None,
            details=ApprovalRequestLinkDetails(**{key: row[key] for key in references}),
        )
        for row in rows
    ]


async def _request_versions(
    connection: AsyncConnection,
    request_ids: Sequence[UUID],
) -> dict[UUID, list[ApprovalRequestVersionResponse]]:
    if not request_ids:
        return {}
    rows = (
        (
            await connection.execute(
                select(approval_request_versions)
                .where(approval_request_versions.c.request_id.in_(request_ids))
                .order_by(
                    approval_request_versions.c.request_id,
                    approval_request_versions.c.version,
                )
            )
        )
        .mappings()
        .all()
    )
    result: dict[UUID, list[ApprovalRequestVersionResponse]] = {}
    for row in rows:
        result.setdefault(row["request_id"], []).append(_approval_version(row))
    return result


async def _request_actions(
    connection: AsyncConnection,
    request_ids: Sequence[UUID],
) -> dict[UUID, list[ApprovalActionHistoryResponse]]:
    if not request_ids:
        return {}
    rows = (
        (
            await connection.execute(
                select(approval_actions)
                .where(approval_actions.c.request_id.in_(request_ids))
                .order_by(approval_actions.c.request_id, approval_actions.c.created_at)
            )
        )
        .mappings()
        .all()
    )
    result: dict[UUID, list[ApprovalActionHistoryResponse]] = {}
    for row in rows:
        result.setdefault(row["request_id"], []).append(_approval_action(row))
    return result


async def _request_deadline_controls(
    connection: AsyncConnection,
    request_rows: Sequence[Record],
) -> dict[UUID, ApprovalDeadlineControlResponse]:
    if not request_rows:
        return {}
    request_ids = [row["id"] for row in request_rows]
    template_ids = list({row["template_id"] for row in request_rows})
    node_rows = (
        (
            await connection.execute(
                select(
                    approval_nodes.c.template_id,
                    approval_nodes.c.node_key,
                    approval_nodes.c.config,
                ).where(approval_nodes.c.template_id.in_(template_ids))
            )
        )
        .mappings()
        .all()
    )
    configs_by_node = {
        (row["template_id"], row["node_key"]): row["config"] or {} for row in node_rows
    }
    event_rows = (
        (
            await connection.execute(
                select(approval_deadline_events)
                .where(approval_deadline_events.c.request_id.in_(request_ids))
                .order_by(
                    approval_deadline_events.c.request_id,
                    approval_deadline_events.c.created_at,
                )
            )
        )
        .mappings()
        .all()
    )
    events_by_request: dict[UUID, list[ApprovalDeadlineEventResponse]] = {}
    for event_row in event_rows:
        events_by_request.setdefault(event_row["request_id"], []).append(_deadline_event(event_row))
    return {
        row["id"]: _approval_deadline_control(
            row,
            [
                configs_by_node.get((row["template_id"], node_key), {})
                for node_key in row["active_node_keys"] or []
            ],
            events_by_request.get(row["id"], []),
        )
        for row in request_rows
    }


async def _request_response(
    connection: AsyncConnection,
    request_id: UUID,
    current_user: AuthenticatedUser,
) -> ApprovalRequestResponse:
    row = (
        (
            await connection.execute(
                select(approval_requests).where(approval_requests.c.id == request_id)
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Request was not found")
    return (await _approval_responses(connection, current_user, [row]))[0]


async def _approval_responses(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    rows: Sequence[Record],
) -> list[ApprovalRequestResponse]:
    request_ids = [row["id"] for row in rows]
    versions = await _request_versions(connection, request_ids)
    actions = await _request_actions(connection, request_ids)
    stages = await _active_stages_for_requests(connection, rows, current_user)
    deadline_controls = await _request_deadline_controls(connection, rows)
    return [
        _approval_request(
            row, versions.get(row["id"], []), actions.get(row["id"], []),
            stages.get(row["id"], []), deadline_controls.get(row["id"]),
        )
        for row in rows
    ]


async def load_payment_archive(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    status: ApprovalArchiveStatus,
    query: str,
    scope: ApprovalArchiveScope,
    offset: int,
) -> ArchivePage[ApprovalRequestResponse]:
    await ensure_module_action(connection, current_user, "payment_requests", "view")
    visible = await _approval_visibility_condition(connection, current_user)
    condition = and_(
        _payment_archive_filter(current_user, visible, query, scope),
        _archive_status_condition(status, _PAYMENT_COMPLETED, _PAYMENT_CANCELLED),
    )
    rows, total = await _archive_rows(connection, approval_requests, condition, offset)
    items = await _approval_responses(connection, current_user, rows)
    return ArchivePage(items=items, total=total, offset=offset)


async def load_payment_archive_counts(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    query: str,
    scope: ApprovalArchiveScope,
) -> ApprovalArchiveCounts:
    await ensure_module_action(connection, current_user, "payment_requests", "view")
    visible = await _approval_visibility_condition(connection, current_user)
    return await _archive_counts(
        connection, approval_requests, _payment_archive_filter(current_user, visible, query, scope),
        _PAYMENT_COMPLETED, _PAYMENT_CANCELLED,
    )


async def read_approval_request(
    connection: AsyncConnection, current_user: AuthenticatedUser, request_id: UUID,
) -> ApprovalRequestDetail:
    await ensure_module_action(connection, current_user, "payment_requests", "view")
    row = (await connection.execute(
        select(approval_requests).where(approval_requests.c.id == request_id),
    )).mappings().first()
    if row is None or not await _visible_approval_requests(connection, current_user, [row]):
        raise WorkspaceRepositoryError(404, "Request was not found")
    request = (await _approval_responses(connection, current_user, [row]))[0]
    attachment_rows = (await connection.execute(
        select(attachments).where(
            attachments.c.owner_type == "approval_request", attachments.c.owner_id == request_id,
        ).order_by(attachments.c.created_at),
    )).mappings().all()
    return ApprovalRequestDetail(
        request=request, attachments=[_attachment(attachment) for attachment in attachment_rows],
    )


async def find_active_user_by_username(
    connection: AsyncConnection,
    username: str,
) -> RowMapping | None:
    statement = select(users).where(users.c.username == username, users.c.status == "active")
    return (await connection.execute(statement)).mappings().first()


async def _workflow_response(
    connection: AsyncConnection,
    template: Record,
) -> WorkflowResponse:
    node_rows = (
        (
            await connection.execute(
                select(approval_nodes)
                .where(approval_nodes.c.template_id == template["id"])
                .order_by(approval_nodes.c.node_key)
            )
        )
        .mappings()
        .all()
    )
    edge_rows = (
        (
            await connection.execute(
                select(approval_edges)
                .where(approval_edges.c.template_id == template["id"])
                .order_by(approval_edges.c.source_node_key, approval_edges.c.sort_order)
            )
        )
        .mappings()
        .all()
    )
    published_version = await connection.scalar(
        select(func.max(approval_templates.c.version)).where(
            approval_templates.c.template_key == template["template_key"],
            approval_templates.c.status == "published",
        )
    )
    return WorkflowResponse(
        id=str(template["id"]),
        name=template["name"],
        version=template["version"],
        status=template["status"],
        published_version=published_version,
        form_schema=template["form_schema"] or {},
        nodes=[
            WorkflowNodeResponse(
                id=row["node_key"],
                kind=row["kind"],
                label=row["title"],
                detail=str((row["config"] or {}).get("detail", "")),
                position_x=row["position_x"],
                position_y=row["position_y"],
                config=row["config"] or {},
            )
            for row in node_rows
        ],
        edges=[
            WorkflowEdgeResponse(
                id=str(row["id"]),
                source=row["source_node_key"],
                target=row["target_node_key"],
                outcome=row["outcome"],
                label=row["label"],
                condition=row["condition"] or {},
                sort_order=row["sort_order"],
            )
            for row in edge_rows
        ],
    )


async def _request_workflows(
    connection: AsyncConnection,
    request_rows: Sequence[Record],
) -> dict[UUID, WorkflowResponse]:
    template_ids = list(dict.fromkeys(row["template_id"] for row in request_rows))
    if not template_ids:
        return {}
    template_rows = (
        (
            await connection.execute(
                select(approval_templates).where(approval_templates.c.id.in_(template_ids))
            )
        )
        .mappings()
        .all()
    )
    return {
        row["id"]: await _workflow_response(connection, row)
        for row in template_rows
    }


async def get_workflow(
    connection: AsyncConnection,
    template_key: str = "payment",
) -> WorkflowResponse:
    template = (
        (
            await connection.execute(
                select(approval_templates)
                .where(
                    approval_templates.c.template_key == template_key,
                    approval_templates.c.status == "draft",
                )
                .order_by(approval_templates.c.version.desc())
                .limit(1)
            )
        )
        .mappings()
        .first()
    )
    if template is None:
        template = (
            (
                await connection.execute(
                    select(approval_templates)
                    .where(
                        approval_templates.c.template_key == template_key,
                        approval_templates.c.status == "published",
                    )
                    .order_by(approval_templates.c.version.desc())
                    .limit(1)
                )
            )
            .mappings()
            .first()
        )
    if template is None:
        raise WorkspaceRepositoryError(503, f"{template_key.title()} workflow is not configured")
    return await _workflow_response(connection, template)


async def _published_payment_template(connection: AsyncConnection) -> RowMapping:
    template = (
        (
            await connection.execute(
                select(approval_templates)
                .where(
                    approval_templates.c.template_key == "payment",
                    approval_templates.c.status == "published",
                )
                .order_by(approval_templates.c.version.desc())
                .limit(1)
            )
        )
        .mappings()
        .first()
    )
    if template is None:
        template = (
            (
                await connection.execute(
                    select(approval_templates)
                    .where(
                        approval_templates.c.template_key == "payment",
                        approval_templates.c.status == "draft",
                    )
                    .order_by(approval_templates.c.version.desc())
                    .limit(1)
                )
            )
            .mappings()
            .first()
        )
    if template is None:
        raise WorkspaceRepositoryError(503, "Payment workflow is not configured")
    return template


async def _task_detail_maps(
    connection: AsyncConnection,
    task_rows: Sequence[Record],
    current_user: AuthenticatedUser,
) -> tuple[
    dict[UUID, list[TaskParticipantResponse]],
    dict[UUID, list[TaskChecklistItemResponse]],
    dict[UUID, list[TaskCommentResponse]],
    dict[UUID, list[TaskDependencyResponse]],
    dict[UUID, TaskCycleResponse],
    dict[UUID, str],
    dict[UUID, UUID],
    dict[UUID, TaskReturnResponse],
    dict[UUID, list[TaskDeadlineRequestResponse]],
    dict[UUID, bool],
]:
    task_ids = [row["id"] for row in task_rows]
    if not task_ids:
        return {}, {}, {}, {}, {}, {}, {}, {}, {}, {}

    participant_rows = (
        (
            await connection.execute(
                select(task_participants)
                .where(task_participants.c.task_id.in_(task_ids))
                .order_by(task_participants.c.task_id, task_participants.c.participant_role)
            )
        )
        .mappings()
        .all()
    )
    participants: dict[UUID, list[TaskParticipantResponse]] = {}
    for row in participant_rows:
        participants.setdefault(row["task_id"], []).append(
            TaskParticipantResponse(
                user_id=str(row["user_id"]),
                role=row["participant_role"],
            )
        )

    checklist_rows = (
        (
            await connection.execute(
                select(task_checklist_items)
                .where(task_checklist_items.c.task_id.in_(task_ids))
                .order_by(
                    task_checklist_items.c.task_id,
                    task_checklist_items.c.sort_order,
                    task_checklist_items.c.created_at,
                )
            )
        )
        .mappings()
        .all()
    )
    checklist: dict[UUID, list[TaskChecklistItemResponse]] = {}
    for row in checklist_rows:
        checklist.setdefault(row["task_id"], []).append(_task_checklist_item(row))

    comment_rows = (
        (
            await connection.execute(
                select(task_comments)
                .where(task_comments.c.task_id.in_(task_ids))
                .order_by(task_comments.c.task_id, task_comments.c.created_at)
            )
        )
        .mappings()
        .all()
    )
    comments: dict[UUID, list[TaskCommentResponse]] = {}
    comment_ids = [row["id"] for row in comment_rows]
    reaction_rows = (
        (
            await connection.execute(
                select(task_comment_reactions).where(
                    task_comment_reactions.c.comment_id.in_(comment_ids)
                )
            )
        ).mappings().all()
        if comment_ids
        else []
    )
    comment_reactions: dict[UUID, dict[str, set[UUID]]] = {}
    for reaction in reaction_rows:
        comment_reactions.setdefault(reaction["comment_id"], {}).setdefault(
            reaction["emoji"], set()
        ).add(reaction["user_id"])
    for row in comment_rows:
        comments.setdefault(row["task_id"], []).append(
            _task_comment(row, current_user, comment_reactions.get(row["id"]))
        )

    dependency_rows = (
        (
            await connection.execute(
                select(task_dependencies)
                .where(task_dependencies.c.task_id.in_(task_ids))
                .order_by(task_dependencies.c.task_id, task_dependencies.c.created_at)
            )
        )
        .mappings()
        .all()
    )
    dependency_ids = list({row["depends_on_task_id"] for row in dependency_rows})
    dependency_task_rows = (
        (await connection.execute(select(tasks).where(
            tasks.c.id.in_(dependency_ids),
            task_visibility_condition(current_user),
        )))
        .mappings()
        .all()
        if dependency_ids
        else []
    )
    dependency_tasks = {row["id"]: row for row in dependency_task_rows}
    dependencies: dict[UUID, list[TaskDependencyResponse]] = {}
    for row in dependency_rows:
        dependency = dependency_tasks.get(row["depends_on_task_id"])
        if dependency is not None:
            dependencies.setdefault(row["task_id"], []).append(_task_dependency(row, dependency))

    cycle_ids = list({row["cycle_id"] for row in task_rows if row["cycle_id"] is not None})
    cycle_rows = (
        (await connection.execute(select(task_cycles).where(task_cycles.c.id.in_(cycle_ids))))
        .mappings()
        .all()
        if cycle_ids
        else []
    )
    cycles = {row["id"]: _task_cycle(row) for row in cycle_rows}
    parent_ids = list({row["parent_task_id"] for row in task_rows if row.get("parent_task_id")})
    parent_rows = (
        (
            await connection.execute(
                select(tasks.c.id, tasks.c.title).where(
                    tasks.c.id.in_(parent_ids),
                    task_visibility_condition(current_user),
                )
            )
        )
        .mappings()
        .all()
        if parent_ids
        else []
    )
    parent_titles = {row["id"]: row["title"] for row in parent_rows}
    task_chat_rows = (
        (
            await connection.execute(
                select(chats.c.id, chats.c.context_id).where(
                    chats.c.context_type == "task",
                    chats.c.context_id.in_(task_ids),
                )
            )
        )
        .mappings()
        .all()
    )
    task_chat_ids = {row["context_id"]: row["id"] for row in task_chat_rows}
    return_rows = (
        (
            await connection.execute(
                select(task_efficiency_events)
                .where(
                    task_efficiency_events.c.task_id.in_(task_ids),
                    task_efficiency_events.c.event_type == "result_returned_for_revision",
                )
                .order_by(
                    task_efficiency_events.c.task_id,
                    task_efficiency_events.c.occurred_at.desc(),
                )
            )
        )
        .mappings()
        .all()
    )
    latest_returns: dict[UUID, TaskReturnResponse] = {}
    for row in return_rows:
        latest_returns.setdefault(
            row["task_id"],
            TaskReturnResponse(
                reason_code=row["reason_code"] or "other",
                reason_text=row["reason_text"],
                actor_user_id=str(row["actor_user_id"]),
                created_at=row["occurred_at"],
            ),
        )
    deadline_rows = (
        (await connection.execute(
            select(task_deadline_requests)
            .where(task_deadline_requests.c.task_id.in_(task_ids))
            .order_by(task_deadline_requests.c.created_at)
        )).mappings().all()
    )
    deadline_by_task: dict[UUID, list[TaskDeadlineRequestResponse]] = {}
    for row in deadline_rows:
        deadline_by_task.setdefault(row["task_id"], []).append(TaskDeadlineRequestResponse(
            id=str(row["id"]), message_id=str(row["message_id"]),
            requester_user_id=str(row["requester_user_id"]),
            old_due_at=row["old_due_at"], proposed_due_at=row["proposed_due_at"],
            reason=row["reason"], status=row["status"],
            decided_by_user_id=(
                str(row["decided_by_user_id"]) if row["decided_by_user_id"] else None
            ),
            decided_at=row["decided_at"], created_at=row["created_at"],
        ))
    exclusion_rows = (
        (await connection.execute(
            select(task_efficiency_events)
            .where(
                task_efficiency_events.c.task_id.in_(task_ids),
                task_efficiency_events.c.event_type.in_(
                    {"efficiency_excluded", "efficiency_exclusion_changed"}
                ),
            )
            .order_by(
                task_efficiency_events.c.task_id,
                task_efficiency_events.c.occurred_at.desc(),
            )
        )).mappings().all()
    )
    efficiency_excluded: dict[UUID, bool] = {}
    for row in exclusion_rows:
        efficiency_excluded.setdefault(
            row["task_id"], bool((row["new_value"] or {}).get("excluded")),
        )
    return (
        participants,
        checklist,
        comments,
        dependencies,
        cycles,
        parent_titles,
        task_chat_ids,
        latest_returns,
        deadline_by_task,
        efficiency_excluded,
    )


async def _task_response(
    connection: AsyncConnection,
    task_id: UUID,
    current_user: AuthenticatedUser,
) -> TaskResponse:
    # Callers authorize the action before building its response. A permitted
    # reassignment can remove the actor's future access; related titles must
    # still use the actor's current scope in that final response.
    row = (await connection.execute(select(
        tasks, incoming_document_executions.c.source_id.label("incoming_document_id"),
    ).outerjoin(
        incoming_document_executions, incoming_document_executions.c.task_id == tasks.c.id,
    ).where(tasks.c.id == task_id))).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Task was not found")
    (
        participants,
        checklist,
        comments,
        dependencies,
        cycles,
        parent_titles,
        task_chat_ids,
        latest_returns,
        deadline_by_task,
        efficiency_excluded,
    ) = await _task_detail_maps(connection, [row], current_user)
    return _task(
        row,
        participants=participants.get(task_id, []),
        checklist=checklist.get(task_id, []),
        comments=comments.get(task_id, []),
        dependencies=dependencies.get(task_id, []),
        cycle=cycles.get(row["cycle_id"]),
        parent_task_title=parent_titles.get(row["parent_task_id"]),
        chat_id=task_chat_ids.get(task_id),
        latest_return=latest_returns.get(task_id),
        deadline_requests=deadline_by_task.get(task_id, []),
        efficiency_excluded=efficiency_excluded.get(task_id, False),
    )


def _notification(row: Record) -> NotificationResponse:
    return NotificationResponse(
        id=str(row["id"]),
        kind=row["kind"],
        priority=row["priority"],
        title=row["title"],
        body=row["body"] or "",
        section=row["section"],
        entity_id=str(row["entity_id"]) if row["entity_id"] else None,
        requires_action=bool(row["requires_action"]),
        is_reminder=bool(row["is_reminder"]),
        occurred_at=row["occurred_at"],
        read_at=row["read_at"],
        resolved_at=row["resolved_at"],
        desktop_delivered_at=row["desktop_delivered_at"],
    )


async def get_notification_preferences(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
) -> NotificationPreferencesResponse:
    now = datetime.now(UTC)
    await connection.execute(
        pg_insert(workspace_notification_preferences)
        .values(user_id=current_user.id, sound_volume=100, updated_at=now)
        .on_conflict_do_nothing(index_elements=[workspace_notification_preferences.c.user_id])
    )
    row = (
        (
            await connection.execute(
                select(workspace_notification_preferences).where(
                    workspace_notification_preferences.c.user_id == current_user.id
                )
            )
        )
        .mappings()
        .one()
    )
    return NotificationPreferencesResponse(
        feed_enabled=bool(row["feed_enabled"]),
        sound_enabled=bool(row["sound_enabled"]),
        sound_volume=row["sound_volume"],
        desktop_enabled=bool(row["desktop_enabled"]),
        messages_enabled=bool(row["messages_enabled"]),
        tasks_enabled=bool(row["tasks_enabled"]),
        approvals_enabled=bool(row["approvals_enabled"]),
        trips_enabled=bool(row["trips_enabled"]),
        calendar_enabled=bool(row["calendar_enabled"]),
        absences_enabled=bool(row["absences_enabled"]),
        zoom_enabled=bool(row["zoom_enabled"]),
        reminders_enabled=bool(row["reminders_enabled"]),
    )


async def update_notification_preferences(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    payload: NotificationPreferencesUpdate,
) -> NotificationPreferencesResponse:
    values = payload.model_dump(exclude_none=True)
    values["updated_at"] = datetime.now(UTC)
    await connection.execute(
        pg_insert(workspace_notification_preferences)
        .values(user_id=current_user.id, **values)
        .on_conflict_do_update(
            index_elements=[workspace_notification_preferences.c.user_id],
            set_=values,
        )
    )
    return await get_notification_preferences(connection, current_user)


class _NotificationInput(TypedDict):
    user_id: UUID
    event_key: str
    kind: str
    priority: str
    title: str
    body: str
    section: str
    entity_id: UUID | None
    requires_action: bool
    occurred_at: datetime
    is_reminder: NotRequired[bool]


def _notification_values(notification: _NotificationInput) -> dict[str, Any]:
    return {
        **notification,
        "id": uuid4(),
        "title": notification["title"][:240],
        "body": notification["body"][:4000],
        "is_reminder": notification.get("is_reminder", False),
        "read_at": None,
        "resolved_at": None,
        "desktop_delivered_at": None,
    }


async def _upsert_notification_rows(
    connection: AsyncConnection,
    values: dict[str, Any] | list[dict[str, Any]],
) -> None:
    if not values:
        return
    statement = pg_insert(workspace_notifications).values(values)
    await connection.execute(
        statement.on_conflict_do_update(
            index_elements=[workspace_notifications.c.user_id, workspace_notifications.c.event_key],
            set_={
                "priority": statement.excluded.priority,
                "title": statement.excluded.title,
                "body": statement.excluded.body,
            },
        )
    )


async def _upsert_notification(
    connection: AsyncConnection, **notification: Unpack[_NotificationInput],
) -> None:
    await _upsert_notification_rows(connection, _notification_values(notification))


async def _upsert_unread_message_notifications(
    connection: AsyncConnection, user_id: UUID, message_rows: Sequence[Record],
) -> None:
    user_key = str(user_id)
    notification_rows: list[dict[str, Any]] = []
    # Acquire overlapping notification locks in the same order for concurrent bootstraps.
    for message_row in sorted(message_rows, key=lambda row: row["id"]):
        mentioned = user_key in (message_row["mention_user_ids"] or [])
        notice = "Упоминание в чате" if mentioned else "Новое сообщение"
        notification_rows.append(_notification_values({
            "user_id": user_id,
            "event_key": f"message:{message_row['id']}",
            "kind": "message",
            "priority": "attention" if mentioned else "normal",
            "title": f"{notice} · {message_row['chat_title'] or message_row['author_name']}",
            "body": f"{message_row['author_name']}: {message_row['body']}",
            "section": "messenger",
            "entity_id": message_row["chat_id"],
            "requires_action": False,
            "occurred_at": message_row["created_at"],
        }))
    await _upsert_notification_rows(connection, notification_rows)


async def _sync_notifications_for_user(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    *,
    task_rows: Sequence[Record],
    request_rows: Sequence[Record],
    stages_by_request: Mapping[UUID, Sequence[ApprovalStageResponse]],
    trip_rows: Sequence[Record],
    payment_visible_ids: Select[tuple[UUID]] | None = None,
    trip_visible_ids: Select[tuple[UUID]] | None = None,
    mobile_since: datetime | None = None,
) -> list[NotificationResponse]:
    now = datetime.now(UTC)
    active_attention_keys: set[str] = set()
    from .grant_tables import grant_requests

    notification_rights = await module_permissions_for_user(connection, current_user)
    accessible_grant_ids = select(grant_requests.c.id)
    if current_user.role not in {"admin", "superadmin"}:
        accessible_grant_ids = accessible_grant_ids.where(or_(
            grant_requests.c.author_user_id == current_user.id,
            grant_requests.c.initiator_user_id == current_user.id,
            grant_requests.c.assignee_id == current_user.id,
            grant_requests.c.leader_user_id == current_user.id,
            grant_requests.c.chair_user_id == current_user.id,
            grant_requests.c.co_assignee_ids.contains([str(current_user.id)]),
        ))
    if not notification_rights.get("grants", {}).get("view", False):
        accessible_grant_ids = accessible_grant_ids.where(grant_requests.c.id.is_(None))
    trip_chair_user_id = await connection.scalar(
        select(hr_settings.c.chair_user_id).where(hr_settings.c.id == 1)
    ) if trip_rows else None
    trip_deputy_user_id = await _trip_deputy_user_id(connection) if trip_rows else None
    legacy_trip_deputy_id = await _trip_directory_deputy_id(connection) if trip_rows else None
    accessible_chat_ids = select(chat_members.c.chat_id).where(
        chat_members.c.user_id == current_user.id
    )
    if mobile_since is not None:
        accessible_chat_ids = select(chat_members.c.chat_id).join(
            chats, chats.c.id == chat_members.c.chat_id,
        ).where(
            chat_members.c.user_id == current_user.id,
            chats.c.deleted_at.is_(None),
            chat_members.c.chat_id.not_in(select(chat_dismissals.c.chat_id).where(
                chat_dismissals.c.user_id == current_user.id,
            )),
            true() if notification_rights.get("messenger", {}).get("view", False) else false(),
        )
        if not notification_rights.get("grants", {}).get("view", False):
            accessible_chat_ids = accessible_chat_ids.where(
                chats.c.context_type.is_distinct_from("grant"),
            )
    elif not notification_rights.get("grants", {}).get("view", False):
        accessible_chat_ids = accessible_chat_ids.join(
            chats, chats.c.id == chat_members.c.chat_id,
        ).where(or_(chats.c.context_type.is_(None), chats.c.context_type != "grant"))

    unread_message_rows = (
        (
            await connection.execute(
                select(
                    messages.c.id,
                    messages.c.chat_id,
                    messages.c.body,
                    messages.c.mention_user_ids,
                    messages.c.created_at,
                    chats.c.title.label("chat_title"),
                    users.c.full_name.label("author_name"),
                )
                .select_from(
                    message_receipts.join(messages, message_receipts.c.message_id == messages.c.id)
                    .join(chats, chats.c.id == messages.c.chat_id)
                    .join(users, users.c.id == messages.c.author_user_id)
                )
                .where(
                    message_receipts.c.user_id == current_user.id,
                    message_receipts.c.read_at.is_(None),
                    messages.c.deleted_at.is_(None),
                    messages.c.author_user_id != current_user.id,
                    messages.c.chat_id.in_(accessible_chat_ids),
                    true() if mobile_since is None else messages.c.created_at > mobile_since,
                )
                .order_by(messages.c.created_at.desc())
                .limit(200)
            )
        )
        .mappings()
        .all()
    )
    await _upsert_unread_message_notifications(connection, current_user.id, unread_message_rows)

    for task_row in task_rows:
        if (
            task_row["author_user_id"] == current_user.id
            and task_row["status"] == "awaiting_review"
        ):
            review_key = (
                f"task:review:pending:{task_row['id']}:{task_row['updated_at'].isoformat()}"
            )
            active_attention_keys.add(review_key)
            await _upsert_notification(
                connection,
                user_id=current_user.id,
                event_key=review_key,
                kind="task",
                priority="attention",
                title="Результат ожидает вашей проверки",
                body=task_row["title"],
                section="tasks",
                entity_id=task_row["id"],
                requires_action=True,
                occurred_at=task_row["updated_at"],
            )
        if task_row["primary_assignee_user_id"] != current_user.id or task_row["status"] in {
            "completed",
            "cancelled",
        }:
            continue
        overdue = task_row["due_at"] is not None and task_row["due_at"] <= now
        event_key = (
            f"task:{task_row['id']}:overdue:{task_row['due_at'].isoformat()}"
            if overdue
            else f"task:{task_row['id']}:{task_row['status']}:{task_row['updated_at'].isoformat()}"
        )
        active_attention_keys.add(event_key)
        await _upsert_notification(
            connection,
            user_id=current_user.id,
            event_key=event_key,
            kind="task",
            priority="urgent" if overdue or task_row["priority"] == "urgent" else "attention",
            title="Просроченная задача" if overdue else "Задача требует внимания",
            body=task_row["title"],
            section="tasks",
            entity_id=task_row["id"],
            requires_action=True,
            occurred_at=task_row["updated_at"],
        )

    pending_extensions = (await connection.execute(
        select(task_deadline_requests, users.c.full_name.label("requester_name"))
        .join(users, users.c.id == task_deadline_requests.c.requester_user_id)
        .where(
            task_deadline_requests.c.task_id.in_([
                row["id"] for row in task_rows
                if row["author_user_id"] == current_user.id
                and row["status"] not in {"completed", "cancelled"}
            ]),
            task_deadline_requests.c.status == "pending",
        )
    )).mappings().all()
    task_by_id = {row["id"]: row for row in task_rows}
    for extension in pending_extensions:
        task_row = task_by_id[extension["task_id"]]
        if task_row["due_at"] != extension["old_due_at"]:
            continue
        active_attention_keys.add(f"task:deadline:request:{extension['id']}")
        await _notify_task_deadline_request(
            connection, task_row, extension["id"], extension["requester_name"],
            extension["proposed_due_at"], extension["reason"], extension["created_at"],
        )

    for request_row in request_rows:
        for stage in stages_by_request.get(request_row["id"], []):
            if not stage.can_act:
                continue
            event_key = (
                f"approval:{request_row['id']}:{stage.key}:{request_row['updated_at'].isoformat()}"
            )
            active_attention_keys.add(event_key)
            await _upsert_notification(
                connection,
                user_id=current_user.id,
                event_key=event_key,
                kind="approval",
                priority=(
                    "urgent"
                    if (request_row["payload"] or {}).get("request_priority") == "urgent"
                    else "attention"
                ),
                title="Нужно решение по заявке",
                body=f"{request_row['title']} · {stage.label}",
                section="payment_requests",
                entity_id=request_row["id"],
                requires_action=True,
                occurred_at=request_row["updated_at"],
            )

    for trip_row in trip_rows:
        allowed_actions = _trip_allowed_actions(
            trip_row, current_user, trip_chair_user_id,
            _trip_row_deputy_id(trip_row, trip_deputy_user_id, legacy_trip_deputy_id),
        )
        if not any(action not in {
            "withdraw", "annul", "revise_order", "cancel_revision", "update_order_details",
        }
                   for action in allowed_actions):
            continue
        event_key = (
            f"trip:{trip_row['id']}:{trip_row['stage']}:{trip_row['updated_at'].isoformat()}"
        )
        active_attention_keys.add(event_key)
        await _upsert_notification(
            connection,
            user_id=current_user.id,
            event_key=event_key,
            kind="trip",
            priority="attention",
            title="Приказ требует переоформления" if trip_row.get("order_revision_stage")
            else "Командировка требует действия",
            body=f"{trip_row['destination']} · {TRIP_STAGE_LABELS[trip_row['stage']]}",
            section="trip_approvals",
            entity_id=trip_row["id"],
            requires_action=True,
            occurred_at=trip_row["updated_at"],
        )

    unresolved_rows = (
        (
            await connection.execute(
                select(
                    workspace_notifications.c.id, workspace_notifications.c.event_key,
                    workspace_notifications.c.section, workspace_notifications.c.entity_id,
                ).where(
                    workspace_notifications.c.user_id == current_user.id,
                    workspace_notifications.c.requires_action.is_(True),
                    workspace_notifications.c.resolved_at.is_(None),
                )
            )
        )
        .mappings()
        .all()
    )
    visible_process_ids = {
        "tasks": {row["id"] for row in task_rows},
        "payment_requests": {row["id"] for row in request_rows},
        "trip_approvals": {row["id"] for row in trip_rows},
    }
    if current_user.admin_mode_enabled is False:
        for section, selectable in (
            ("payment_requests", payment_visible_ids), ("trip_approvals", trip_visible_ids),
        ):
            if selectable is not None:
                candidates = {
                    row["entity_id"] for row in unresolved_rows
                    if row["section"] == section and row["event_key"] not in active_attention_keys
                }
                if candidates:
                    visible_process_ids[section].update((await connection.execute(
                        selectable.where(selectable.selected_columns[0].in_(candidates)),
                    )).scalars())
    stale_ids = {
        item["id"]
        for item in unresolved_rows
        if item["event_key"] not in active_attention_keys
        # Suspending privileges hides administrative work; it does not resolve
        # that work or change another device's administrator notification queue.
        and (current_user.admin_mode_enabled is not False
             or item["section"] not in visible_process_ids
             or item["entity_id"] in visible_process_ids[item["section"]])
        and not item["event_key"].startswith("hr:")
        and not item["event_key"].startswith("ai-letter:")
        and not item["event_key"].startswith("hisobot:")
        and not item["event_key"].startswith("support:")
        and not item["event_key"].startswith("task-proposal:")
        and not item["event_key"].startswith("grant:")
    }
    if stale_ids and mobile_since is None:
        await connection.execute(
            update(workspace_notifications)
            .where(workspace_notifications.c.id.in_(stale_ids))
            .values(resolved_at=now)
        )

    referent_rights = (await module_permissions_for_user(connection, current_user)).get(
        "ai_referent", {}
    )
    referent_participants = or_(
        ai_referent_letters.c.created_by_user_id == current_user.id,
        ai_referent_letters.c.reviewer_user_id == current_user.id,
        ai_referent_letters.c.final_reviewer_user_id == current_user.id,
        ai_referent_letters.c.initial_reviewer_user_id == current_user.id,
    )
    referent_non_sent = and_(ai_referent_letters.c.status != "sent", referent_participants)
    if referent_rights.get("admin"):
        referent_non_sent = or_(
            referent_non_sent,
            ai_referent_letters.c.status.in_(OPERATOR_VISIBLE_STATUSES),
        )
    referent_sent = ai_referent_letters.c.status == "sent"
    if current_user.role not in {"manager", "admin", "superadmin"} and not referent_rights.get(
        "admin"
    ):
        referent_sent = and_(
            referent_sent,
            ai_referent_letters.c.created_by_user_id == current_user.id,
        )
    referent_letters = select(ai_referent_letters.c.id).where(
        or_(referent_sent, referent_non_sent)
    )
    from .hisobot_service import collapse_hisobot_notification_backlog

    await collapse_hisobot_notification_backlog(connection, now, user_id=current_user.id)
    from .support_service import _is_support_operator

    visible_absence_ids = select(absence_requests.c.id)
    if current_user.role not in {"admin", "superadmin"}:
        visible_absence_ids = visible_absence_ids.where(or_(
            absence_requests.c.requester_user_id == current_user.id,
            absence_requests.c.direct_manager_user_id == current_user.id,
        ))
    rows = (
        (
            await connection.execute(
                select(workspace_notifications)
                .where(
                    workspace_notifications.c.user_id == current_user.id,
                    workspace_notifications.c.dismissed_at.is_(None),
                    true() if mobile_since is None else and_(
                        workspace_notifications.c.occurred_at > mobile_since,
                        workspace_notifications.c.read_at.is_(None),
                        workspace_notifications.c.resolved_at.is_(None),
                    ),
                    true() if _is_support_operator(current_user)
                    else ~workspace_notifications.c.event_key.like("support:created:%"),
                    or_(
                        and_(
                            workspace_notifications.c.section == "messenger",
                            workspace_notifications.c.entity_id.in_(accessible_chat_ids),
                        ),
                        and_(
                            workspace_notifications.c.section == "tasks",
                            or_(
                                workspace_notifications.c.entity_id.in_(
                                    [row["id"] for row in task_rows]
                                ),
                                and_(
                                    workspace_notifications.c.event_key.like("task-proposal:%"),
                                    workspace_notifications.c.entity_id.in_(
                                        select(task_proposals.c.id).where(or_(
                                            task_proposals.c.creator_user_id == current_user.id,
                                            task_proposals.c.author_user_id == current_user.id,
                                        )),
                                    ),
                                ),
                                and_(
                                    workspace_notifications.c.entity_id.is_(None),
                                    workspace_notifications.c.event_key.like("efficiency:daily:%"),
                                ),
                            ),
                        ),
                        and_(
                            workspace_notifications.c.section == "payment_requests",
                            workspace_notifications.c.entity_id.in_(
                                payment_visible_ids if payment_visible_ids is not None
                                else [row["id"] for row in request_rows]
                            ),
                        ),
                        and_(
                            workspace_notifications.c.section == "trip_approvals",
                            workspace_notifications.c.entity_id.in_(
                                trip_visible_ids if trip_visible_ids is not None
                                else [row["id"] for row in trip_rows]
                            ),
                        ),
                        workspace_notifications.c.section == "calendar",
                        and_(workspace_notifications.c.section == "absences",
                             workspace_notifications.c.entity_id.in_(visible_absence_ids)),
                        workspace_notifications.c.section == "hr",
                        workspace_notifications.c.section == "project_hub",
                        workspace_notifications.c.section == "project_funding",
                        and_(workspace_notifications.c.section == "grants",
                             workspace_notifications.c.entity_id.in_(accessible_grant_ids)),
                        workspace_notifications.c.section == "ai_hisobot",
                        workspace_notifications.c.section == "ai_monthly_reports",
                        workspace_notifications.c.section == "notifications",
                        and_(workspace_notifications.c.section == "ai_referent",
                             workspace_notifications.c.entity_id.in_(referent_letters)),
                    ),
                )
                .order_by(workspace_notifications.c.occurred_at.desc())
                .limit(300)
            )
        )
        .mappings()
        .all()
    )
    return [
        _notification(row) for row in rows
        if mobile_since is None or row["id"] not in stale_ids
    ]


async def mobile_notification_candidates(
    connection: AsyncConnection, current_user: AuthenticatedUser, since: datetime,
) -> list[NotificationResponse]:
    access = await module_permissions_for_user(connection, current_user)
    task_rows = (await connection.execute(
        select(tasks).where(task_visibility_condition(current_user))
    )).mappings().all() if access.get("tasks", {}).get("view") else []
    payment_visible = (
        await _approval_visibility_condition(connection, current_user)
        if access.get("payment_requests", {}).get("view") else false()
    )
    request_rows = (await connection.execute(
        select(approval_requests).where(
            payment_visible, ~or_(_PAYMENT_COMPLETED, _PAYMENT_CANCELLED),
        )
    )).mappings().all()
    trip_chair, trip_hr, trip_deputy = await _trip_visibility_people(connection)
    trip_visible = (
        _trip_visibility_condition(current_user, trip_chair, trip_hr, trip_deputy)
        if access.get("trip_approvals", {}).get("view") else false()
    )
    trip_rows = (await connection.execute(
        select(trip_requests).where(trip_visible, ~or_(_TRIP_COMPLETED, _TRIP_CANCELLED))
    )).mappings().all()
    notices = await _sync_notifications_for_user(
        connection,
        current_user,
        task_rows=task_rows,
        request_rows=request_rows,
        stages_by_request=await _active_stages_for_requests(connection, request_rows, current_user),
        trip_rows=trip_rows,
        payment_visible_ids=select(approval_requests.c.id).where(payment_visible),
        trip_visible_ids=select(trip_requests.c.id).where(trip_visible),
        mobile_since=since,
    )
    return [
        item for item in notices
        if item.section == "notifications" or access.get(item.section, {}).get("view", False)
    ]


async def ensure_mobile_notification_current(
    connection: AsyncConnection, user: AuthenticatedUser, notice: RowMapping,
) -> None:
    section, entity_id, event_key = notice["section"], notice["entity_id"], notice["event_key"]
    if section != "notifications":
        await ensure_module_action(connection, user, section, "view")
    await _ensure_notification_row_visible(connection, user, notice)
    if section == "messenger" and entity_id is not None:
        _, membership = await messenger_service.chat_access(connection, user, entity_id)
        if membership.get("implicit_membership"):
            raise WorkspaceRepositoryError(404, "Notification was not found")
    if section == "payment_requests" and event_key.startswith("approval:"):
        request = (await connection.execute(
            select(approval_requests).where(
                approval_requests.c.id == entity_id, ~or_(_PAYMENT_COMPLETED, _PAYMENT_CANCELLED),
            ),
        )).mappings().first()
        if request is not None:
            stages = (await _active_stages_for_requests(connection, [request], user))[entity_id]
            if any(
                stage.can_act and event_key == (
                    f"approval:{entity_id}:{stage.key}:{request['updated_at'].isoformat()}"
                )
                for stage in stages
            ):
                return
        raise WorkspaceRepositoryError(404, "The approval stage has changed")


async def mark_notification_read(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    notification_id: UUID,
) -> NotificationResponse:
    await _load_visible_notification_row(connection, current_user, notification_id)
    await connection.execute(
        update(workspace_notifications)
        .where(
            workspace_notifications.c.id == notification_id,
            workspace_notifications.c.user_id == current_user.id,
        )
        .values(read_at=func.coalesce(workspace_notifications.c.read_at, datetime.now(UTC)))
    )
    row = (
        (
            await connection.execute(
                select(workspace_notifications).where(
                    workspace_notifications.c.id == notification_id,
                    workspace_notifications.c.user_id == current_user.id,
                )
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Notification was not found")
    return _notification(row)


async def dismiss_notification(
    connection: AsyncConnection, current_user: AuthenticatedUser, notification_id: UUID,
) -> None:
    await _load_visible_notification_row(connection, current_user, notification_id)
    await connection.execute(update(workspace_notifications).where(
        workspace_notifications.c.id == notification_id,
        workspace_notifications.c.user_id == current_user.id,
    ).values(dismissed_at=func.coalesce(
        workspace_notifications.c.dismissed_at, datetime.now(UTC),
    )))


async def _load_visible_notification_row(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    notification_id: UUID,
) -> RowMapping:
    row = (
        (
            await connection.execute(
                select(workspace_notifications).where(
                    workspace_notifications.c.id == notification_id,
                    workspace_notifications.c.user_id == current_user.id,
                )
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Notification was not found")
    await _ensure_notification_row_visible(connection, current_user, row)
    return row


async def _ensure_notification_row_visible(
    connection: AsyncConnection, current_user: AuthenticatedUser, row: RowMapping,
) -> None:
    if (
        row["section"] == "tasks" and row["entity_id"] is not None
        and not row["event_key"].startswith("task-proposal:")
    ):
        await ensure_module_action(connection, current_user, "tasks", "view")
        await _task_access_row(connection, current_user, row["entity_id"])
    if row["section"] == "payment_requests":
        await ensure_module_action(connection, current_user, "payment_requests", "view")
        await validate_attachment_owner(
            connection, current_user, "approval_request", row["entity_id"], write=False,
        )
    await _ensure_ai_referent_notification_visible(connection, current_user, row)
    if row["section"] == "grants":
        from .grant_service import access_grant

        await access_grant(connection, current_user, row["entity_id"])


async def _ensure_ai_referent_notification_visible(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    row: RowMapping,
) -> None:
    if row["section"] != "ai_referent" or row["entity_id"] is None:
        return
    letter = (
        (
            await connection.execute(
                select(ai_referent_letters).where(ai_referent_letters.c.id == row["entity_id"])
            )
        )
        .mappings()
        .one_or_none()
    )
    rights = (await module_permissions_for_user(connection, current_user)).get(
        "ai_referent", {}
    )
    if letter is None or not rights.get("view") or not may_view_letter(
        letter, current_user, may_operate=rights.get("admin", False)
    ):
        raise WorkspaceRepositoryError(404, "Notification was not found")


async def mark_all_notifications_read(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
) -> None:
    await connection.execute(
        update(workspace_notifications)
        .where(
            workspace_notifications.c.user_id == current_user.id,
            workspace_notifications.c.read_at.is_(None),
        )
        .values(read_at=datetime.now(UTC))
    )


async def mark_notification_desktop_delivered(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    notification_id: UUID,
) -> NotificationResponse:
    await _load_visible_notification_row(connection, current_user, notification_id)
    await connection.execute(
        update(workspace_notifications)
        .where(
            workspace_notifications.c.id == notification_id,
            workspace_notifications.c.user_id == current_user.id,
        )
        .values(
            desktop_delivered_at=func.coalesce(
                workspace_notifications.c.desktop_delivered_at, datetime.now(UTC)
            )
        )
    )
    row = (
        (
            await connection.execute(
                select(workspace_notifications).where(
                    workspace_notifications.c.id == notification_id,
                    workspace_notifications.c.user_id == current_user.id,
                )
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Notification was not found")
    return _notification(row)


def _authenticated_user_from_row(row: Record) -> AuthenticatedUser:
    return AuthenticatedUser(
        id=row["id"],
        username=row["username"],
        full_name=row["full_name"],
        position_id=row["position_id"],
        job_title=row["job_title"],
        role=row["role"],
    )


def _approval_actor_ids(
    request_row: Record,
    node_key: str,
    config: Mapping[str, Any],
    user_rows: Sequence[Record],
) -> set[UUID]:
    if request_row["status"] == "needs_revision":
        return {request_row["requester_user_id"]}
    return {
        row["id"]
        for row in user_rows
        if _can_act_from_config(
            _authenticated_user_from_row(row),
            request_row,
            node_key,
            config,
        )
    }


def _approval_escalation_recipient_ids(
    config: Mapping[str, Any],
    user_rows: Sequence[Record],
    template_owner_id: UUID,
) -> set[UUID]:
    by_id = config.get("escalationUserId")
    if by_id:
        return {row["id"] for row in user_rows if str(row["id"]) == str(by_id)}
    by_position = config.get("escalationPositionId")
    if by_position:
        return {
            row["id"]
            for row in user_rows
            if row["position_id"] is not None and str(row["position_id"]) == str(by_position)
        }
    by_role = config.get("escalationRole")
    if by_role:
        return {row["id"] for row in user_rows if row["role"] == by_role}
    return {row["id"] for row in user_rows if row["id"] == template_owner_id}


async def _create_approval_deadline_delivery(
    connection: AsyncConnection,
    *,
    request_row: Record,
    recipient_user_id: UUID,
    node_key: str,
    node_title: str,
    event_type: str,
    recipient_role: str,
    threshold_hours: int,
    deadline: datetime,
    occurred_at: datetime,
) -> int:
    inserted_id = await connection.scalar(
        pg_insert(approval_deadline_events)
        .values(
            id=uuid4(),
            request_id=request_row["id"],
            recipient_user_id=recipient_user_id,
            node_key=node_key,
            event_type=event_type,
            recipient_role=recipient_role,
            threshold_hours=threshold_hours,
            deadline_at=deadline,
            created_at=occurred_at,
        )
        .on_conflict_do_nothing(constraint="uq_approval_deadline_delivery")
        .returning(approval_deadline_events.c.id)
    )
    if inserted_id is None:
        return 0
    local_deadline = deadline.astimezone(ZoneInfo("Asia/Tashkent"))
    if event_type == "reminder":
        title = "Срок заявки приближается"
        body = (
            f"{request_row['title']} · {node_title} · осталось менее {threshold_hours} ч. · "
            f"до {local_deadline:%d.%m %H:%M} (Ташкент)"
        )
        priority = "urgent" if threshold_hours <= 2 else "attention"
    elif event_type == "overdue":
        title = "Срок заявки истёк"
        body = (
            f"{request_row['title']} · {node_title} · срок был "
            f"{local_deadline:%d.%m %H:%M} (Ташкент)"
        )
        priority = "urgent"
    else:
        title = "Эскалация просроченной заявки"
        body = f"{request_row['title']} · {node_title} · просрочка более {threshold_hours} ч."
        priority = "urgent"
    await _upsert_notification(
        connection,
        user_id=recipient_user_id,
        event_key=(
            f"approval-deadline:{request_row['id']}:{deadline.isoformat()}:"
            f"{node_key}:{event_type}:{threshold_hours}"
        ),
        kind="approval",
        priority=priority,
        title=title,
        body=body,
        section="payment_requests",
        entity_id=request_row["id"],
        requires_action=False,
        occurred_at=occurred_at,
        is_reminder=True,
    )
    return 1


async def _materialize_approval_deadline_notifications(
    connection: AsyncConnection,
    now: datetime,
) -> int:
    request_rows = (
        (
            await connection.execute(
                select(
                    approval_requests,
                    approval_templates.c.created_by_user_id.label("template_owner_user_id"),
                )
                .join(
                    approval_templates,
                    approval_templates.c.id == approval_requests.c.template_id,
                )
                .where(approval_requests.c.status.in_({"running", "needs_revision"}))
            )
        )
        .mappings()
        .all()
    )
    due_rows = [row for row in request_rows if _approval_deadline(row) is not None]
    if not due_rows:
        return 0
    template_ids = list({row["template_id"] for row in due_rows})
    node_rows = (
        (
            await connection.execute(
                select(approval_nodes).where(approval_nodes.c.template_id.in_(template_ids))
            )
        )
        .mappings()
        .all()
    )
    node_by_key = {(row["template_id"], row["node_key"]): row for row in node_rows}
    user_rows = (
        (await connection.execute(select(users).where(users.c.status == "active"))).mappings().all()
    )
    created = 0
    for request_row in due_rows:
        deadline = _approval_deadline(request_row)
        if deadline is None:
            continue
        active_keys = request_row["active_node_keys"] or ["request"]
        requester_notified = False
        for node_key in active_keys:
            node = node_by_key.get((request_row["template_id"], node_key))
            config = node["config"] or {} if node is not None else {}
            node_title = str(node["title"] if node is not None else "Текущий этап")
            actor_ids = _approval_actor_ids(request_row, node_key, config, user_rows)
            actor_role = "requester" if request_row["status"] == "needs_revision" else "approver"
            if request_row["requester_user_id"] in actor_ids:
                requester_notified = True
            reminder_hours = _approval_reminder_hours([config])
            if now < deadline:
                reached = [
                    hours for hours in reminder_hours if now >= deadline - timedelta(hours=hours)
                ]
                if reached:
                    threshold = min(reached)
                    for recipient_id in actor_ids:
                        created += await _create_approval_deadline_delivery(
                            connection,
                            request_row=request_row,
                            recipient_user_id=recipient_id,
                            node_key=node_key,
                            node_title=node_title,
                            event_type="reminder",
                            recipient_role=actor_role,
                            threshold_hours=threshold,
                            deadline=deadline,
                            occurred_at=now,
                        )
                continue
            for recipient_id in actor_ids:
                created += await _create_approval_deadline_delivery(
                    connection,
                    request_row=request_row,
                    recipient_user_id=recipient_id,
                    node_key=node_key,
                    node_title=node_title,
                    event_type="overdue",
                    recipient_role=(
                        "requester"
                        if recipient_id == request_row["requester_user_id"]
                        else actor_role
                    ),
                    threshold_hours=0,
                    deadline=deadline,
                    occurred_at=now,
                )
            escalation_hours = _approval_escalation_hours([config])
            if escalation_hours is not None and now >= deadline + timedelta(hours=escalation_hours):
                for recipient_id in _approval_escalation_recipient_ids(
                    config,
                    user_rows,
                    request_row["template_owner_user_id"],
                ):
                    created += await _create_approval_deadline_delivery(
                        connection,
                        request_row=request_row,
                        recipient_user_id=recipient_id,
                        node_key=node_key,
                        node_title=node_title,
                        event_type="escalation",
                        recipient_role="process_owner",
                        threshold_hours=escalation_hours,
                        deadline=deadline,
                        occurred_at=now,
                    )
        if now >= deadline and not requester_notified:
            created += await _create_approval_deadline_delivery(
                connection,
                request_row=request_row,
                recipient_user_id=request_row["requester_user_id"],
                node_key="request",
                node_title="Заявка целиком",
                event_type="overdue",
                recipient_role="requester",
                threshold_hours=0,
                deadline=deadline,
                occurred_at=now,
            )
    return created


async def materialize_due_notifications(
    connection: AsyncConnection,
    current_time: datetime | None = None,
) -> int:
    """Create deadline reminders once; the unique event key makes every run idempotent."""
    now = current_time or datetime.now(UTC)
    if now.tzinfo is None:
        now = now.replace(tzinfo=UTC)
    reminder_limit = now + timedelta(hours=24)
    created = 0
    due_tasks = (
        (
            await connection.execute(
                select(tasks).where(
                    tasks.c.status.not_in({"completed", "cancelled"}),
                    tasks.c.due_at.is_not(None),
                    tasks.c.due_at >= now,
                    tasks.c.due_at <= reminder_limit,
                )
            )
        )
        .mappings()
        .all()
    )
    for row in due_tasks:
        statement = (
            pg_insert(workspace_notifications)
            .values(
                id=uuid4(),
                user_id=row["primary_assignee_user_id"],
                event_key=f"task:{row['id']}:deadline:24h:{row['due_at'].isoformat()}",
                kind="task",
                priority="urgent" if row["due_at"] <= now + timedelta(hours=2) else "attention",
                title="Срок задачи приближается",
                body=(
                    f"{row['title']} · до "
                    f"{row['due_at'].astimezone(ZoneInfo('Asia/Tashkent')):%d.%m %H:%M} (Ташкент)"
                ),
                section="tasks",
                entity_id=row["id"],
                requires_action=False,
                is_reminder=True,
                occurred_at=now,
                read_at=None,
                resolved_at=None,
                desktop_delivered_at=None,
            )
            .on_conflict_do_nothing(
                index_elements=[
                    workspace_notifications.c.user_id,
                    workspace_notifications.c.event_key,
                ]
            )
            .returning(workspace_notifications.c.id)
        )
        created += int((await connection.scalar(statement)) is not None)

    due_events = (
        (
            await connection.execute(
                select(calendar_events).where(
                    calendar_events.c.status == "scheduled",
                    calendar_events.c.starts_at >= now,
                    calendar_events.c.starts_at <= reminder_limit,
                )
            )
        )
        .mappings()
        .all()
    )
    attendee_map = await _calendar_attendee_map(connection, [row["id"] for row in due_events])
    for row in due_events:
        recipient_ids = {
            attendee["user_id"]
            for attendee in attendee_map.get(row["id"], [])
            if attendee["status"] == "accepted"
        } | {row["organizer_user_id"]}
        for user_id in recipient_ids:
            statement = (
                pg_insert(workspace_notifications)
                .values(
                    id=uuid4(),
                    user_id=user_id,
                    event_key=f"calendar:{row['id']}:24h:{row['starts_at'].isoformat()}",
                    kind="calendar",
                    priority=(
                        "attention" if row["starts_at"] <= now + timedelta(hours=1) else "normal"
                    ),
                    title="Событие скоро начнётся",
                    body=(
                        f"{row['title']} · "
                        f"{row['starts_at'].astimezone(ZoneInfo('Asia/Tashkent')):%d.%m %H:%M} "
                        "(Ташкент)"
                    ),
                    section="calendar",
                    entity_id=row["id"],
                    requires_action=False,
                    is_reminder=True,
                    occurred_at=now,
                    read_at=None,
                    resolved_at=None,
                    desktop_delivered_at=None,
                )
                .on_conflict_do_nothing(
                    index_elements=[
                        workspace_notifications.c.user_id,
                        workspace_notifications.c.event_key,
                    ]
                )
                .returning(workspace_notifications.c.id)
            )
            created += int((await connection.scalar(statement)) is not None)
    created += await _materialize_approval_deadline_notifications(connection, now)
    return created


def _workspace_visible_chat_ids(
    current_user: AuthenticatedUser, *, can_view_grants: bool,
) -> Select[tuple[UUID]]:
    member_chat_ids = select(chat_members.c.chat_id).where(
        chat_members.c.user_id == current_user.id
    )
    leadership_contexts = messenger_service.leadership_chat_contexts(current_user)
    scope: ColumnElement[bool] = chats.c.id.in_(member_chat_ids)
    if leadership_contexts:
        scope = or_(scope, chats.c.context_type.in_(leadership_contexts))
    chat_ids = select(chats.c.id).where(
        scope,
        chats.c.deleted_at.is_(None),
        chats.c.id.not_in(select(chat_dismissals.c.chat_id).where(
            chat_dismissals.c.user_id == current_user.id,
        )),
    )
    if not can_view_grants:
        chat_ids = chat_ids.where(chats.c.context_type.is_distinct_from("grant"))
    return chat_ids


async def load_workspace(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    *,
    include_message_history: bool = True,
    windowed_approval_archive: bool = False,
) -> WorkspaceBootstrapResponse:
    module_access = await module_permissions_for_user(connection, current_user)

    def can(module_key: str, action: ModuleAction = "view") -> bool:
        return bool(module_access.get(module_key, {}).get(action, False))

    people_rows = (
        (
            await connection.execute(
                select(users)
                .where(
                    or_(
                        users.c.status == "active",
                        users.c.id.in_(select(tasks.c.author_user_id)),
                        users.c.id.in_(select(tasks.c.primary_assignee_user_id)),
                        users.c.id.in_(select(task_participants.c.user_id)),
                    )
                )
                .order_by(users.c.full_name)
            )
        )
        .mappings()
        .all()
    )
    people = [person_from_record(row, index) for index, row in enumerate(people_rows)]
    current = next(person for person in people if person.id == str(current_user.id))
    current = current.model_copy(update={
        "role": current_user.role, "admin_mode_enabled": current_user.admin_mode_enabled,
    })
    people = [current if person.id == current.id else person for person in people]
    position_rows = (
        (
            await connection.execute(
                select(positions.c.id, positions.c.name)
                .where(positions.c.is_active.is_(True))
                .order_by(positions.c.sort_order, positions.c.name)
            )
        )
        .mappings()
        .all()
    )
    published_payment_template = await _published_payment_template(connection)

    task_statement = select(
        tasks, incoming_document_executions.c.source_id.label("incoming_document_id"),
    ).outerjoin(
        incoming_document_executions, incoming_document_executions.c.task_id == tasks.c.id,
    ).where(
        task_visibility_condition(current_user),
    ).order_by(tasks.c.updated_at.desc())
    task_rows = (await connection.execute(task_statement)).mappings().all()
    (
        task_participants_by_task,
        task_checklist_by_task,
        task_comments_by_task,
        task_dependencies_by_task,
        task_cycles_by_id,
        task_parent_titles,
        task_chat_ids,
        task_latest_returns,
        task_deadline_by_task,
        task_efficiency_excluded,
    ) = await _task_detail_maps(connection, task_rows, current_user)

    payment_visible: ColumnElement[bool] = false()
    request_rows: Sequence[Record] = []
    if can("payment_requests"):
        if windowed_approval_archive:
            payment_visible = await _approval_visibility_condition(connection, current_user)
            request_rows = (await connection.execute(
                select(approval_requests)
                .where(payment_visible, ~or_(_PAYMENT_COMPLETED, _PAYMENT_CANCELLED))
                .order_by(approval_requests.c.updated_at.desc()),
            )).mappings().all()
        else:
            request_rows = await _visible_approval_requests(connection, current_user)
    stages_by_request = await _active_stages_for_requests(connection, request_rows, current_user)
    request_ids = [row["id"] for row in request_rows]
    versions_by_request = await _request_versions(connection, request_ids)
    actions_by_request = await _request_actions(connection, request_ids)
    deadline_controls_by_request = await _request_deadline_controls(connection, request_rows)
    request_workflows = (
        await _request_workflows(connection, request_rows)
        if can("payment_requests")
        else {}
    )

    project_rows = (
        (
            await connection.execute(
                select(workspace_projects).order_by(workspace_projects.c.updated_at.desc())
            )
        )
        .mappings()
        .all()
    )
    project_history = await _project_action_map(
        connection,
        [row["id"] for row in project_rows],
    )
    project_chat_ids: dict[UUID, UUID] = {
        cast(UUID, row[0]): cast(UUID, row[1])
        for row in (await connection.execute(select(
            chats.c.context_id, chats.c.id,
        ).where(
            chats.c.context_type == "project",
            chats.c.context_id.in_([row["id"] for row in project_rows]),
            chats.c.deleted_at.is_(None),
        ))).all()
    } if project_rows else {}

    trip_chair_user_id, trip_hr_user_id, legacy_trip_deputy_id = await _trip_visibility_people(
        connection,
    )
    trip_visible = _trip_visibility_condition(
        current_user, trip_chair_user_id, trip_hr_user_id, legacy_trip_deputy_id,
    )
    trip_visible_ids = select(trip_requests.c.id).where(trip_visible)
    trip_statement = select(trip_requests).where(trip_visible).order_by(
        trip_requests.c.updated_at.desc(),
    )
    if windowed_approval_archive:
        trip_statement = trip_statement.where(~or_(_TRIP_COMPLETED, _TRIP_CANCELLED))
    trip_rows = (await connection.execute(trip_statement)).mappings().all()
    absence_responses = (
        await visible_absences(connection, current_user, can("absences", "admin"))
        if can("absences")
        else []
    )
    presence_responses = (
        await presence_summary(connection, can("absences", "admin")) if can("absences") else []
    )

    feed_rows = (
        (
            await connection.execute(
                select(feed_posts).where(feed_posts.c.deleted_at.is_(None)).order_by(
                    feed_posts.c.is_pinned.desc(),
                    feed_posts.c.created_at.desc(),
                )
            )
        )
        .mappings()
        .all()
    )
    feed_comment_map, feed_reaction_map = await _feed_detail_maps(
        connection,
        current_user,
        [row["id"] for row in feed_rows],
    )
    calendar_rows = (
        (await connection.execute(
            select(calendar_events).where(
                or_(
                    calendar_events.c.trip_request_id.is_(None),
                    calendar_events.c.trip_request_id.in_(trip_visible_ids),
                )
            ).order_by(calendar_events.c.starts_at)
        ))
        .mappings()
        .all()
    )
    calendar_attendees = await _calendar_attendee_map(
        connection,
        [row["id"] for row in calendar_rows],
    )
    notification_responses = await _sync_notifications_for_user(
        connection,
        current_user,
        task_rows=task_rows,
        request_rows=request_rows,
        stages_by_request=stages_by_request,
        trip_rows=trip_rows,
        payment_visible_ids=select(approval_requests.c.id).where(payment_visible)
        if windowed_approval_archive else None,
        trip_visible_ids=trip_visible_ids if windowed_approval_archive else None,
    )
    notification_preferences = await get_notification_preferences(connection, current_user)

    # Read chat history after notification materialization. Under READ COMMITTED,
    # reading it earlier can return a notification for a message missing from
    # the same bootstrap when a send commits during this request.
    accessible_chat_ids = _workspace_visible_chat_ids(
        current_user, can_view_grants=can("grants"),
    )
    chat_rows = (
        (
            await connection.execute(
                select(chats)
                .where(chats.c.id.in_(accessible_chat_ids))
                .order_by(chats.c.updated_at.desc())
            )
        )
        .mappings()
        .all()
    ) if can("messenger") else []
    message_rows = (
        (
            await connection.execute(
                select(messages)
                .outerjoin(
                    chat_members,
                    and_(
                        chat_members.c.chat_id == messages.c.chat_id,
                        chat_members.c.user_id == current_user.id,
                    ),
                )
                .where(
                    messages.c.chat_id.in_(accessible_chat_ids),
                    messages.c.deleted_at.is_(None),
                    or_(
                        chat_members.c.history_visible_from.is_(None),
                        messages.c.created_at >= chat_members.c.history_visible_from,
                    ),
                    or_(
                        messages.c.system_target_user_id.is_(None),
                        messages.c.system_target_user_id == current_user.id,
                    ),
                )
                .order_by(messages.c.created_at, messages.c.id)
            )
        )
        .mappings()
        .all()
    ) if include_message_history and can("messenger") else []
    chat_responses = [
        await messenger_service.chat_summary(connection, current_user, row["id"])
        for row in chat_rows
    ]
    send_permissions = {chat.id: chat.permissions.send_messages for chat in chat_responses}
    pin_permissions = {
        chat.id: messenger_service.can_pin_messages(
            chat.kind,
            chat.permissions,
            is_member=any(member.user_id == current.id for member in chat.members),
        )
        for chat in chat_responses
    }
    manage_message_permissions = {
        chat.id: messenger_service.can_manage_messages(chat.kind, chat.permissions)
        for chat in chat_responses
    }
    reaction_map, pin_map = await messenger_service.message_detail_maps(
        connection, current_user, [row["id"] for row in message_rows]
    )
    forward_map = await messenger_service.forward_detail_map(
        connection, current_user, list(message_rows)
    )
    invitations = await messenger_service.invitation_detail_map(
        connection, current_user, list(message_rows)
    )
    read_ids = await messenger_service.read_message_ids(
        connection, current_user, [row["id"] for row in message_rows]
    )
    quote_map = await messenger_service.reply_quote_map(
        connection, current_user, list(message_rows)
    )
    message_responses = [
        messenger_service.message_response(
            row,
            current_user,
            can_send=send_permissions.get(str(row["chat_id"]), False),
            can_pin=pin_permissions.get(str(row["chat_id"]), False),
            can_delete_others=manage_message_permissions.get(str(row["chat_id"]), False),
            reactions=reaction_map.get(row["id"]),
            pin=pin_map.get(row["id"]),
            forwarded=forward_map.get(row["id"]),
            zoom_invitation=invitations.get(row["id"]),
            reply_quote=quote_map.get(row["id"]),
            read_by_recipient=row["id"] in read_ids,
        )
        for row in message_rows
    ]

    attachment_filters = []
    message_ids = [
        row["id"] for row in message_rows if row["deleted_at"] is None and can("messenger")
    ]
    task_ids = [row["id"] for row in task_rows] if can("tasks") else []
    if message_ids:
        attachment_filters.append(
            and_(attachments.c.owner_type == "message", attachments.c.owner_id.in_(message_ids))
        )
    if task_ids:
        attachment_filters.append(
            and_(attachments.c.owner_type == "task", attachments.c.owner_id.in_(task_ids))
        )
    if request_ids and can("payment_requests"):
        attachment_filters.append(
            and_(
                attachments.c.owner_type == "approval_request",
                attachments.c.owner_id.in_(request_ids),
            )
        )
    attachment_rows: Sequence[RowMapping] = ()
    if attachment_filters:
        attachment_rows = (
            (
                await connection.execute(
                    select(attachments)
                    .where(or_(*attachment_filters))
                    .order_by(attachments.c.created_at)
                )
            )
            .mappings()
            .all()
        )

    department_rows = (await connection.execute(
        select(departments).order_by(departments.c.name)
    )).mappings().all()
    department_member_rows = (await connection.execute(
        select(users.c.department_id, users.c.id).where(
            users.c.department_id.is_not(None), users.c.status == "active"
        )
    )).all()
    department_members: dict[UUID, list[str]] = {}
    for department_id, user_id in department_member_rows:
        department_members.setdefault(department_id, []).append(str(user_id))
    department_chat_rows = (await connection.execute(select(
        chats.c.context_id, chats.c.id
    ).where(chats.c.context_type == "department", chats.c.deleted_at.is_(None)))).all()
    department_chats = {context_id: str(chat_id) for context_id, chat_id in department_chat_rows}

    archive_counts = None
    linked_archived_payments = None
    if windowed_approval_archive:
        archive_counts = WorkspaceApprovalArchiveCounts(
            payments=await _archive_counts(
                connection, approval_requests, payment_visible, _PAYMENT_COMPLETED,
                _PAYMENT_CANCELLED,
            ) if can("payment_requests") else ApprovalArchiveCounts(),
            trips=await _archive_counts(
                connection, trip_requests, trip_visible, _TRIP_COMPLETED, _TRIP_CANCELLED,
            ) if can("trip_approvals") else ApprovalArchiveCounts(),
        )
        linked_archived_payments = (
            await _linked_archived_payments(connection, payment_visible)
            if can("payment_requests") and (can("project_hub") or can("calendar")) else []
        )
    return WorkspaceBootstrapResponse(
        current_user=current,
        module_access=[
            EffectiveModuleAccessResponse(
                module_key=key,
                permissions=ModulePermissionSet.model_validate(permissions),
            )
            for key, permissions in module_access.items()
        ],
        can_create_payment_requests=(
            can("payment_requests", "create")
            and await _can_create_payment_request(
                connection,
                current_user,
                published_payment_template["id"],
            )
        ),
        people=people,
        can_invite_calendar_audience=can("calendar", "create")
        and can_invite_calendar_audience(current_user),
        can_reopen_completed_tasks=can("tasks")
        and await can_reopen_completed_tasks(connection, current_user),
        departments=[WorkspaceDepartmentResponse(
            id=str(row["id"]), code=row["code"], name=row["name"], scope=row["scope"],
            parent_id=str(row["parent_id"]) if row["parent_id"] else None,
            assigned_users_count=len(department_members.get(row["id"], [])),
            member_ids=department_members.get(row["id"], []),
            chat_id=department_chats.get(row["id"]),
        ) for row in department_rows],
        positions=[
            WorkflowPositionResponse(id=str(row["id"]), name=row["name"]) for row in position_rows
        ],
        chats=chat_responses if can("messenger") else [],
        message_history_paged=not include_message_history,
        messages=message_responses if can("messenger") else [],
        tasks=[
            _task(
                row,
                participants=task_participants_by_task.get(row["id"], []),
                checklist=task_checklist_by_task.get(row["id"], []),
                comments=task_comments_by_task.get(row["id"], []),
                dependencies=task_dependencies_by_task.get(row["id"], []),
                cycle=task_cycles_by_id.get(row["cycle_id"]),
                parent_task_title=task_parent_titles.get(row["parent_task_id"]),
                chat_id=task_chat_ids.get(row["id"]),
                latest_return=task_latest_returns.get(row["id"]),
                deadline_requests=task_deadline_by_task.get(row["id"], []),
                efficiency_excluded=task_efficiency_excluded.get(row["id"], False),
            )
            for row in task_rows
        ]
        if can("tasks")
        else [],
        requests=[
            _approval_request(
                row,
                versions_by_request.get(row["id"], []),
                actions_by_request.get(row["id"], []),
                stages_by_request.get(row["id"], []),
                deadline_controls_by_request.get(row["id"]),
            )
            for row in request_rows
        ]
        if can("payment_requests")
        else [],
        approval_archive_counts=archive_counts,
        linked_archived_payments=linked_archived_payments,
        request_workflows=(
            list(request_workflows.values()) if can("payment_requests") else []
        ),
        projects=[
            _project(
                row, current_user, project_history.get(row["id"], []),
                project_chat_ids.get(row["id"]),
            ) for row in project_rows
        ]
        if can("projects")
        else [],
        trip_requests=await _trip_responses(
            connection, current_user, trip_rows,
            (trip_chair_user_id, trip_hr_user_id, legacy_trip_deputy_id),
        )
        if can("trip_approvals")
        else [],
        absence_requests=absence_responses,
        presence_summary=presence_responses,
        working_user_ids=await working_user_ids(
            connection, [row["id"] for row in people_rows]
        ) if can("tasks") else [],
        feed_posts=[
            _feed_post(
                row,
                current_user,
                feed_comment_map.get(row["id"], []),
                feed_reaction_map.get(row["id"], {}),
            )
            for row in feed_rows
        ]
        if can("feed")
        else [],
        calendar_events=[
            _calendar_event(row, current_user, calendar_attendees.get(row["id"], []))
            for row in calendar_rows
        ]
        if can("calendar")
        else [],
        notifications=[
            notification
            for notification in notification_responses
            if notification.section == "notifications" or can(notification.section)
        ],
        notification_preferences=notification_preferences,
        personal_preferences=await get_personal_preferences(connection, current_user),
        attachments=[_attachment(row) for row in attachment_rows],
        workflow=await get_workflow(connection, "payment") if can("payment_requests") else None,
        project_workflow=await get_workflow(connection, "project") if can("projects") else None,
        trip_workflow=(
            await get_workflow(connection, "trip") if can("trip_approvals") else None
        ),
    )


async def send_message(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    chat_id: UUID,
    payload: SendMessageRequest,
) -> ChatMessageResponse:
    return await messenger_service.send_chat_message(connection, current_user, chat_id, payload)


async def mark_chat_read(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    chat_id: UUID,
) -> bool:
    membership = (
        await connection.execute(
            select(chat_members).where(
                chat_members.c.chat_id == chat_id, chat_members.c.user_id == current_user.id
            )
        )
    ).mappings().first()
    if membership is None:
        raise WorkspaceRepositoryError(404, "Chat was not found")
    chat_message_ids = select(messages.c.id).where(
        messages.c.chat_id == chat_id,
        messages.c.deleted_at.is_(None),
        or_(
            messages.c.system_target_user_id.is_(None),
            messages.c.system_target_user_id == current_user.id,
        ),
    )
    if membership["history_visible_from"] is not None:
        chat_message_ids = chat_message_ids.where(
            messages.c.created_at >= membership["history_visible_from"]
        )
    changed = await connection.execute(
        update(message_receipts)
        .where(
            message_receipts.c.user_id == current_user.id,
            message_receipts.c.message_id.in_(chat_message_ids),
            message_receipts.c.read_at.is_(None),
        )
        .values(read_at=datetime.now(UTC))
    )
    await connection.execute(
        update(workspace_notifications)
        .where(
            workspace_notifications.c.user_id == current_user.id,
            workspace_notifications.c.section == "messenger",
            workspace_notifications.c.entity_id == chat_id,
            workspace_notifications.c.read_at.is_(None),
        )
        .values(read_at=datetime.now(UTC))
    )
    return changed.rowcount > 0


def _message_forward_visible(can_view_feed: bool) -> ColumnElement[bool]:
    """Apply feed access before matching keywords or determining page boundaries."""
    is_not_feed = cast(
        ColumnElement[bool], messages.c.forwarded["kind"].as_string().is_distinct_from("feed"),
    )
    if not can_view_feed:
        return is_not_feed
    return or_(is_not_feed, select(feed_posts.c.id).where(
        feed_posts.c.id == sql_cast(messages.c.forwarded["post_id"].as_string(), Uuid),
        feed_posts.c.deleted_at.is_(None),
    ).exists())


def _message_invitation_visible(user_id: UUID) -> ColumnElement[bool]:
    is_attendee = select(zoom_meeting_participants.c.meeting_id).where(
        zoom_meeting_participants.c.meeting_id == zoom_meetings.c.id,
        zoom_meeting_participants.c.user_id == user_id,
    ).exists()
    return or_(messages.c.zoom_meeting_id.is_(None), select(zoom_meetings.c.id).where(
        zoom_meetings.c.id == messages.c.zoom_meeting_id,
        or_(zoom_meetings.c.organizer_user_id == user_id, is_attendee),
    ).exists())


def _chat_message_preview_statement(
    user_id: UUID, *, can_view_feed: bool,
) -> Select[tuple[Any, ...]]:
    attachment_name = select(attachments.c.file_name).where(
        attachments.c.owner_type == "message",
        attachments.c.owner_id == messages.c.id,
        messages.c.system_kind.is_(None),
    ).order_by(attachments.c.created_at, attachments.c.id).limit(1).scalar_subquery()
    return select(
        messages.c.id, messages.c.chat_id, messages.c.author_user_id, messages.c.created_at,
        case(
            (~_message_invitation_visible(user_id), "Приглашение недоступно"),
            (~_message_forward_visible(can_view_feed), "Объявление недоступно"),
            else_=func.left(messages.c.body, CHAT_MESSAGE_PREVIEW_LENGTH),
        ).label("body"),
        pinned_messages.c.pinned_at,
        pinned_messages.c.protected,
        users.c.job_title.label("pinner_title"),
        pin_dismissals.c.pinned_at.label("dismissed_pin_at"),
        attachment_name.label("attachment_name"),
    ).select_from(
        messages.outerjoin(pinned_messages, pinned_messages.c.message_id == messages.c.id)
        .outerjoin(users, users.c.id == pinned_messages.c.pinned_by_user_id)
        .outerjoin(pin_dismissals, and_(
            pin_dismissals.c.message_id == messages.c.id,
            pin_dismissals.c.user_id == user_id,
        )),
    )


def _chat_message_preview(row: Record) -> ChatMessagePreview:
    return ChatMessagePreview(
        id=str(row["id"]),
        chat_id=str(row["chat_id"]),
        author_id=str(row["author_user_id"]),
        body=row["body"],
        time=row["created_at"].astimezone(ZoneInfo("Asia/Tashkent")).strftime("%H:%M"),
        created_at=row["created_at"],
        pinned_at=row["pinned_at"],
        is_pinned=row["pinned_at"] is not None,
        pin_hidden_for_me=messenger_service.pin_hidden_for_user(row),
        attachment_name=row["attachment_name"],
    )


async def load_chat_message_page(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    chat_id: UUID,
    *,
    limit: int = CHAT_MESSAGE_PAGE_SIZE,
    before: UUID | None = None,
    after: UUID | None = None,
    around: UUID | None = None,
    pinned: bool = False,
    own: bool = False,
    query: str | None = None,
) -> ChatMessagePageResponse:
    if sum(cursor is not None for cursor in (before, after, around)) > 1:
        raise WorkspaceRepositoryError(422, "Укажите только один курсор истории")
    if not 1 <= limit <= CHAT_MESSAGE_PAGE_SIZE:
        raise WorkspaceRepositoryError(422, "Недопустимый размер страницы истории")
    chat, member = await messenger_service.chat_access(connection, current_user, chat_id)
    visible = (
        messages.c.chat_id == chat_id,
        messages.c.deleted_at.is_(None),
        messenger_service.message_access_filter(member, current_user.id),
    )
    cursor_id = before or after or around
    anchor: tuple[datetime, UUID] | None = None
    if cursor_id is not None:
        cursor = (await connection.execute(select(messages.c.created_at, messages.c.id).where(
            *visible, messages.c.id == cursor_id,
        ))).one_or_none()
        if cursor is None:
            raise WorkspaceRepositoryError(404, "Сообщение не найдено")
        anchor = cursor.created_at, cursor.id

    rights = await module_permissions_for_user(connection, current_user)
    can_view_feed = rights["feed"]["view"]
    previews = _chat_message_preview_statement(current_user.id, can_view_feed=can_view_feed)
    pin_rows = (await connection.execute(previews.where(
        *visible, pinned_messages.c.chat_id == chat_id,
    ).order_by(pinned_messages.c.pinned_at.desc(), messages.c.id.desc())
        .limit(CHAT_MESSAGE_PIN_LIMIT))).mappings().all()
    filters = list(visible)
    if pinned:
        filters.append(messages.c.id.in_([
            row["id"] for row in pin_rows if not messenger_service.pin_hidden_for_user(row)
        ]))
    if own:
        filters.extend((
            messages.c.author_user_id == current_user.id,
            messages.c.system_kind.is_(None),
        ))
    if query and (normalized := query.strip()):
        filters.extend((
            messages.c.body.icontains(normalized, autoescape=True),
            _message_forward_visible(can_view_feed),
            _message_invitation_visible(current_user.id),
        ))

    statement = select(messages).where(*filters)
    key = tuple_(messages.c.created_at, messages.c.id)
    ascending = messages.c.created_at.asc(), messages.c.id.asc()
    descending = messages.c.created_at.desc(), messages.c.id.desc()

    async def page_rows(
        size: int, clause: ColumnElement[bool] | None = None, *, newest_first: bool = False,
    ) -> list[RowMapping]:
        if size == 0:
            return []
        matched = statement.where(clause) if clause is not None else statement
        records = (await connection.execute(matched.order_by(
            *(descending if newest_first else ascending),
        ).limit(size))).mappings().all()
        return list(reversed(records)) if newest_first else list(records)

    if anchor is None:
        rows = await page_rows(limit, newest_first=True)
    elif around is not None:
        center = await page_rows(1, messages.c.id == around)
        if not center:
            raise WorkspaceRepositoryError(404, "Сообщение не найдено")
        older = await page_rows((limit - 1) // 2, key < anchor, newest_first=True)
        newer = await page_rows(limit - 1 - len(older), key > anchor)
        boundary = (older[0]["created_at"], older[0]["id"]) if older else anchor
        extra = await page_rows(limit - 1 - len(older) - len(newer),
                                key < boundary, newest_first=True)
        rows = [*extra, *older, *center, *newer]
    elif before is not None:
        rows = await page_rows(limit, key < anchor, newest_first=True)
    else:
        rows = await page_rows(limit, key > anchor)

    oldest = (rows[0]["created_at"], rows[0]["id"]) if rows else anchor
    newest = (rows[-1]["created_at"], rows[-1]["id"]) if rows else anchor
    has_older = False
    has_newer = False
    if oldest is not None and newest is not None:
        candidates = select(1).select_from(messages).where(*filters)
        pagination = (await connection.execute(select(
            candidates.where(key < oldest).exists(),
            candidates.where(key > newest).exists() if anchor is not None else false(),
        ))).one()
        has_older, has_newer = pagination

    message_ids = {row["id"] for row in rows}
    reply_ids = {row["reply_to_message_id"] for row in rows if row["reply_to_message_id"]}
    missing_reply_ids = reply_ids - message_ids
    reply_rows = (await connection.execute(previews.where(
        *visible, messages.c.id.in_(missing_reply_ids),
    ).order_by(*ascending))).mappings().all() if missing_reply_ids else []
    attachment_owner_ids = [row["id"] for row in rows if row["system_kind"] is None]
    attachment_rows = (
        (await connection.execute(select(attachments).where(
            attachments.c.owner_type == "message",
            attachments.c.owner_id.in_(attachment_owner_ids),
        ).order_by(attachments.c.created_at, attachments.c.id))).mappings().all()
        if attachment_owner_ids else []
    )
    return ChatMessagePageResponse(
        messages=await messenger_service.messages_with_details(
            connection, current_user, rows, chat, member,
        ),
        attachments=[_attachment(row) for row in attachment_rows],
        has_older=has_older,
        has_newer=has_newer,
        pins=[_chat_message_preview(row) for row in pin_rows],
        reply_previews=[_chat_message_preview(row) for row in reply_rows],
    )


async def search_chat_ids_by_message(
    connection: AsyncConnection, current_user: AuthenticatedUser, query: str,
) -> list[str]:
    normalized = query.strip()
    if not normalized:
        return []
    rights = await module_permissions_for_user(connection, current_user)
    visible_ids = _workspace_visible_chat_ids(
        current_user, can_view_grants=rights["grants"]["view"],
    )
    membership = chat_members.alias()
    has_match = select(1).select_from(messages).where(
        messages.c.chat_id == chats.c.id,
        messages.c.deleted_at.is_(None),
        or_(membership.c.history_visible_from.is_(None),
            messages.c.created_at >= membership.c.history_visible_from),
        or_(messages.c.system_target_user_id.is_(None),
            messages.c.system_target_user_id == current_user.id),
        messages.c.body.icontains(normalized, autoescape=True),
        _message_forward_visible(rights["feed"]["view"]),
        _message_invitation_visible(current_user.id),
    ).exists()
    matches = (await connection.execute(select(chats.c.id, chats.c.context_type).outerjoin(
        membership, and_(membership.c.chat_id == chats.c.id,
                         membership.c.user_id == current_user.id),
    ).where(chats.c.id.in_(visible_ids), has_match)
        .order_by(chats.c.updated_at.desc(), chats.c.id)
        .limit(CHAT_MESSAGE_SEARCH_CHAT_LIMIT))).all()
    chat_ids = []
    for chat_id, context_type in matches:
        if context_type == "grant":
            try:
                await messenger_service.chat_access(connection, current_user, chat_id)
            except WorkspaceRepositoryError as error:
                if error.status_code == 404:
                    continue
                raise
        chat_ids.append(str(chat_id))
    return chat_ids


async def search_messages(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    query: str,
) -> list[ChatMessageResponse]:
    normalized = query.strip()
    if not normalized:
        return []
    rows = (
        (
            await connection.execute(
                select(
                    messages,
                    chat_members.c.member_role,
                    chat_members.c.permissions,
                    chats.c.kind,
                )
                .join(
                    chat_members,
                    and_(
                        chat_members.c.chat_id == messages.c.chat_id,
                        chat_members.c.user_id == current_user.id,
                    ),
                )
                .join(chats, chats.c.id == messages.c.chat_id)
                .where(
                    messages.c.deleted_at.is_(None),
                    messages.c.body.ilike(f"%{normalized}%"),
                    or_(
                        chat_members.c.history_visible_from.is_(None),
                        messages.c.created_at >= chat_members.c.history_visible_from,
                    ),
                    or_(
                        messages.c.system_target_user_id.is_(None),
                        messages.c.system_target_user_id == current_user.id,
                    ),
                )
                .order_by(messages.c.created_at.desc())
                .limit(100)
            )
        )
        .mappings()
        .all()
    )
    reaction_map, pin_map = await messenger_service.message_detail_maps(
        connection, current_user, [row["id"] for row in rows]
    )
    forward_map = await messenger_service.forward_detail_map(connection, current_user, list(rows))
    quote_map = await messenger_service.reply_quote_map(connection, current_user, list(rows))
    invitations = await messenger_service.invitation_detail_map(
        connection, current_user, list(rows)
    )
    read_ids = await messenger_service.read_message_ids(
        connection, current_user, [row["id"] for row in rows]
    )
    results = []
    for row in rows:
        # Unavailable excerpts must not be discoverable by probing search keywords.
        origin = forward_map.get(row["id"])
        if origin is not None and not origin.available:
            continue
        permissions = messenger_service.member_permissions(row)
        results.append(
            messenger_service.message_response(
                row,
                current_user,
                can_send=permissions.send_messages,
                reply_quote=quote_map.get(row["id"]),
                can_pin=messenger_service.can_pin_messages(
                    row["kind"], permissions, is_member=True
                ),
                can_delete_others=messenger_service.can_manage_messages(row["kind"], permissions),
                reactions=reaction_map.get(row["id"]),
                pin=pin_map.get(row["id"]),
                forwarded=origin,
                zoom_invitation=invitations.get(row["id"]),
                read_by_recipient=row["id"] in read_ids,
            )
        )
    return results


async def _feed_post_response(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    post_id: UUID,
) -> FeedPostResponse:
    row = (
        (await connection.execute(select(feed_posts).where(
            feed_posts.c.id == post_id, feed_posts.c.deleted_at.is_(None),
        )))
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Feed post was not found")
    comments, reactions = await _feed_detail_maps(connection, current_user, [post_id])
    return _feed_post(
        row,
        current_user,
        comments.get(post_id, []),
        reactions.get(post_id, {}),
    )


async def load_feed_post(
    connection: AsyncConnection, current_user: AuthenticatedUser, post_id: UUID,
) -> FeedPostResponse:
    await ensure_module_action(connection, current_user, "feed", "view")
    return await _feed_post_response(connection, current_user, post_id)


async def create_feed_post(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    payload: CreateFeedPostRequest,
) -> FeedPostResponse:
    post_id = uuid4()
    now = datetime.now(UTC)
    await connection.execute(
        insert(feed_posts).values(
            id=post_id,
            author_user_id=current_user.id,
            title=payload.title,
            body=payload.body,
            is_pinned=False,
            created_at=now,
            updated_at=now,
        )
    )
    await notify_feed_publication(connection, current_user, post_id, payload.title, now)
    return await _feed_post_response(connection, current_user, post_id)


async def notify_feed_publication(
    connection: AsyncConnection, author: AuthenticatedUser, post_id: UUID,
    title: str, occurred_at: datetime,
) -> None:
    recipients = (await connection.execute(select(users.c.id).outerjoin(
        workspace_notification_preferences,
        workspace_notification_preferences.c.user_id == users.c.id,
    ).where(users.c.status == "active", users.c.id != author.id,
            func.coalesce(workspace_notification_preferences.c.feed_enabled, True)))).scalars()
    for recipient_id in recipients:
        recipient = await load_authenticated_user(connection, recipient_id)
        if recipient is None:
            continue
        if not (await module_permissions_for_user(connection, recipient))["feed"]["view"]:
            continue
        await _upsert_notification(
            connection, user_id=recipient_id, event_key=f"feed:{post_id}", kind="feed",
            priority="normal", title="Новое объявление в ленте",
            body=f"{author.full_name} · {title}",
            section="feed", entity_id=post_id, requires_action=False, occurred_at=occurred_at,
        )


async def add_feed_comment(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    post_id: UUID,
    payload: CreateFeedCommentRequest,
) -> FeedPostResponse:
    exists = await connection.scalar(select(feed_posts.c.id).where(
        feed_posts.c.id == post_id, feed_posts.c.deleted_at.is_(None),
    ))
    if exists is None:
        raise WorkspaceRepositoryError(404, "Feed post was not found")
    if payload.parent_comment_id is not None:
        parent_post_id = await connection.scalar(
            select(feed_comments.c.post_id).where(
                feed_comments.c.id == payload.parent_comment_id
            )
        )
        if parent_post_id != post_id:
            raise WorkspaceRepositoryError(422, "Reply target must belong to the same feed post")
    now = datetime.now(UTC)
    await connection.execute(
        insert(feed_comments).values(
            id=uuid4(),
            post_id=post_id,
            author_user_id=current_user.id,
            parent_comment_id=payload.parent_comment_id,
            body=payload.body,
            created_at=now,
        )
    )
    await connection.execute(
        update(feed_posts).where(feed_posts.c.id == post_id).values(updated_at=now)
    )
    return await _feed_post_response(connection, current_user, post_id)


async def delete_feed_comment(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    post_id: UUID,
    comment_id: UUID,
) -> FeedPostResponse:
    exists = await connection.scalar(select(feed_posts.c.id).where(
        feed_posts.c.id == post_id, feed_posts.c.deleted_at.is_(None),
    ))
    if exists is None:
        raise WorkspaceRepositoryError(404, "Feed post was not found")
    comment = (
        (
            await connection.execute(
                select(feed_comments.c.post_id, feed_comments.c.author_user_id).where(
                    feed_comments.c.id == comment_id
                )
            )
        )
        .mappings()
        .first()
    )
    if comment is None or comment["post_id"] != post_id:
        raise WorkspaceRepositoryError(404, "Feed comment was not found")
    if comment["author_user_id"] != current_user.id and current_user.role not in {
        "admin",
        "superadmin",
    }:
        raise WorkspaceRepositoryError(403, "Недостаточно прав для удаления комментария")
    await connection.execute(
        update(feed_comments)
        .where(feed_comments.c.parent_comment_id == comment_id)
        .values(parent_comment_id=None)
    )
    await connection.execute(
        delete(feed_comment_reactions).where(feed_comment_reactions.c.comment_id == comment_id)
    )
    await connection.execute(delete(feed_comments).where(feed_comments.c.id == comment_id))
    await connection.execute(
        update(feed_posts)
        .where(feed_posts.c.id == post_id)
        .values(updated_at=datetime.now(UTC))
    )
    return await _feed_post_response(connection, current_user, post_id)


async def set_feed_like(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    post_id: UUID,
    liked: bool,
) -> FeedPostResponse:
    exists = await connection.scalar(select(feed_posts.c.id).where(
        feed_posts.c.id == post_id, feed_posts.c.deleted_at.is_(None),
    ))
    if exists is None:
        raise WorkspaceRepositoryError(404, "Feed post was not found")
    await connection.execute(
        delete(feed_reactions).where(
            feed_reactions.c.post_id == post_id,
            feed_reactions.c.user_id == current_user.id,
            feed_reactions.c.kind == "👍",
        )
    )
    if liked:
        await connection.execute(
            insert(feed_reactions).values(
                post_id=post_id,
                user_id=current_user.id,
                kind="👍",
                created_at=datetime.now(UTC),
            )
        )
    return await _feed_post_response(connection, current_user, post_id)


async def toggle_feed_reaction(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    post_id: UUID,
    emoji: str,
    reacted: bool,
    comment_id: UUID | None = None,
) -> FeedPostResponse:
    if emoji not in messenger_service.REACTION_EMOJIS:
        raise WorkspaceRepositoryError(422, "Unsupported reaction")
    exists = await connection.scalar(select(feed_posts.c.id).where(
        feed_posts.c.id == post_id, feed_posts.c.deleted_at.is_(None),
    ))
    if exists is None:
        raise WorkspaceRepositoryError(404, "Feed post was not found")
    if comment_id is None:
        conditions = (
            feed_reactions.c.post_id == post_id,
            feed_reactions.c.user_id == current_user.id,
            feed_reactions.c.kind == emoji,
        )
        await connection.execute(delete(feed_reactions).where(*conditions))
        if reacted:
            await connection.execute(insert(feed_reactions).values(
                post_id=post_id,
                user_id=current_user.id,
                kind=emoji,
                created_at=datetime.now(UTC),
            ))
    else:
        comment_post_id = await connection.scalar(
            select(feed_comments.c.post_id).where(feed_comments.c.id == comment_id)
        )
        if comment_post_id != post_id:
            raise WorkspaceRepositoryError(404, "Feed comment was not found")
        conditions = (
            feed_comment_reactions.c.comment_id == comment_id,
            feed_comment_reactions.c.user_id == current_user.id,
            feed_comment_reactions.c.emoji == emoji,
        )
        await connection.execute(delete(feed_comment_reactions).where(*conditions))
        if reacted:
            await connection.execute(insert(feed_comment_reactions).values(
                comment_id=comment_id,
                user_id=current_user.id,
                emoji=emoji,
                created_at=datetime.now(UTC),
            ))
    return await _feed_post_response(connection, current_user, post_id)


async def pin_feed_post(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    post_id: UUID,
    payload: PinFeedPostRequest,
) -> FeedPostResponse:
    post = (
        (
            await connection.execute(
                select(feed_posts.c.author_user_id, feed_posts.c.system_kind)
                .where(feed_posts.c.id == post_id, feed_posts.c.deleted_at.is_(None))
            )
        )
        .mappings()
        .first()
    )
    if post is None:
        raise WorkspaceRepositoryError(404, "Feed post was not found")
    if post["system_kind"]:
        raise WorkspaceRepositoryError(403, "System posts cannot be pinned")
    if post["author_user_id"] != current_user.id and current_user.role not in {
        "admin",
        "superadmin",
    }:
        raise WorkspaceRepositoryError(
            403,
            "Only the author or an administrator can pin feed posts",
        )
    result = await connection.execute(
        update(feed_posts)
        .where(feed_posts.c.id == post_id)
        .values(is_pinned=payload.is_pinned, updated_at=datetime.now(UTC))
    )
    if result.rowcount == 0:
        raise WorkspaceRepositoryError(404, "Feed post was not found")
    return await _feed_post_response(connection, current_user, post_id)


async def delete_feed_post(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    post_id: UUID,
) -> None:
    post = (
        (
            await connection.execute(
                select(feed_posts).where(
                    feed_posts.c.id == post_id, feed_posts.c.deleted_at.is_(None),
                ).with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if post is None:
        raise WorkspaceRepositoryError(404, "Feed post was not found")
    if post["system_kind"] and current_user.role not in {"admin", "superadmin"}:
        raise WorkspaceRepositoryError(403, "System posts cannot be deleted")
    if post["author_user_id"] != current_user.id and current_user.role not in {
        "admin",
        "superadmin",
    }:
        raise WorkspaceRepositoryError(
            403,
            "Only the author or an administrator can delete feed posts",
        )
    if post["system_kind"]:
        now = datetime.now(UTC)
        await connection.execute(update(feed_posts).where(feed_posts.c.id == post_id).values(
            deleted_at=now, deleted_by_user_id=current_user.id, updated_at=now,
        ))
    else:
        await connection.execute(delete(feed_posts).where(feed_posts.c.id == post_id))
    await connection.execute(delete(workspace_notifications).where(
        workspace_notifications.c.kind.in_(["feed", "birthday"]),
        workspace_notifications.c.entity_id == post_id,
    ))


async def _calendar_event_response(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    event_id: UUID,
) -> CalendarEventResponse:
    row = (
        (await connection.execute(select(calendar_events).where(calendar_events.c.id == event_id)))
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Calendar event was not found")
    attendees = await _calendar_attendee_map(connection, [event_id])
    return _calendar_event(row, current_user, attendees.get(event_id, []))


async def _validate_calendar_attendees(
    connection: AsyncConnection,
    values: Sequence[str],
) -> list[UUID]:
    try:
        attendee_ids = list(dict.fromkeys(UUID(value) for value in values))
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid calendar attendee identifier") from error
    if not attendee_ids:
        return []
    active_ids = set(
        (
            await connection.execute(
                select(users.c.id).where(
                    users.c.id.in_(attendee_ids),
                    users.c.status == "active",
                )
            )
        ).scalars()
    )
    if len(active_ids) != len(attendee_ids):
        raise WorkspaceRepositoryError(422, "Every calendar attendee must be active")
    return attendee_ids


async def _replace_calendar_attendees(
    connection: AsyncConnection,
    event_id: UUID,
    attendee_ids: Sequence[UUID],
    organizer_user_id: UUID,
    *,
    preserve_responses: bool = False,
) -> None:
    previous = {
        row["user_id"]: row
        for row in (await _calendar_attendee_map(connection, [event_id])).get(event_id, [])
    } if preserve_responses else {}
    await connection.execute(
        delete(calendar_event_attendees).where(calendar_event_attendees.c.event_id == event_id)
    )
    if attendee_ids:
        await connection.execute(
            insert(calendar_event_attendees),
            [
                {
                    "event_id": event_id,
                    "user_id": user_id,
                    "status": (
                        "accepted" if user_id == organizer_user_id
                        else previous[user_id]["status"] if user_id in previous else "pending"
                    ),
                    "responded_at": (
                        datetime.now(UTC) if user_id == organizer_user_id
                        else previous[user_id]["responded_at"] if user_id in previous else None
                    ),
                }
                for user_id in attendee_ids
            ],
        )


def _calendar_participant_ids(organizer_user_id: UUID, attendee_ids: Sequence[UUID]) -> list[UUID]:
    return list(dict.fromkeys([organizer_user_id, *attendee_ids]))


async def _ensure_calendar_participants_are_available(
    connection: AsyncConnection,
    participant_ids: Sequence[UUID],
    *,
    starts_at: datetime,
    ends_at: datetime,
    excluding_event_id: UUID | None = None,
) -> None:
    """Reserve only confirmed attendance, serialising decisions without exposing event details."""
    locked_ids = list(
        (
            await connection.execute(
                select(users.c.id)
                .where(users.c.id.in_(participant_ids), users.c.status == "active")
                .order_by(users.c.id)
                .with_for_update()
            )
        ).scalars()
    )
    if len(locked_ids) != len(participant_ids):
        raise WorkspaceRepositoryError(422, "Every calendar participant must be active")

    statement = (
        select(
            users.c.full_name,
            calendar_event_attendees.c.status,
        )
        .select_from(
            calendar_event_attendees.join(
                calendar_events,
                calendar_events.c.id == calendar_event_attendees.c.event_id,
            ).join(users, users.c.id == calendar_event_attendees.c.user_id)
        )
        .where(
            calendar_event_attendees.c.user_id.in_(participant_ids),
            calendar_event_attendees.c.status == "accepted",
            calendar_events.c.status == "scheduled",
            calendar_events.c.starts_at < ends_at,
            calendar_events.c.ends_at > starts_at,
        )
        .distinct()
    )
    if excluding_event_id is not None:
        statement = statement.where(calendar_events.c.id != excluding_event_id)
    busy_rows = (await connection.execute(statement)).mappings().all()
    busy_names = sorted({
        row["full_name"] for row in busy_rows
        if row["status"] == "accepted"
    })
    if busy_names:
        names = ", ".join(sorted(busy_names)[:3])
        suffix = " и другие" if len(busy_names) > 3 else ""
        raise WorkspaceRepositoryError(
            409,
            f"Невозможно назначить мероприятие: заняты {names}{suffix}. Выберите другое время.",
        )


async def _notify_calendar_invitees(
    connection: AsyncConnection,
    event_row: Record,
    attendee_ids: Sequence[UUID],
) -> None:
    now = datetime.now(UTC)
    starts_at = event_row["starts_at"].astimezone(ZoneInfo("Asia/Tashkent"))
    for attendee_id in attendee_ids:
        if attendee_id == event_row["organizer_user_id"]:
            continue
        await _upsert_notification(
            connection,
            user_id=attendee_id,
            event_key=f"calendar:invitation:{event_row['id']}",
            kind="calendar",
            priority="attention",
            title="Приглашение на мероприятие",
            body=f"{event_row['title']} · {starts_at:%d.%m %H:%M} (Ташкент)",
            section="calendar",
            entity_id=event_row["id"],
            requires_action=True,
            occurred_at=now,
        )
        await connection.execute(
            update(workspace_notifications)
            .where(
                workspace_notifications.c.user_id == attendee_id,
                workspace_notifications.c.event_key == f"calendar:invitation:{event_row['id']}",
            )
            .values(requires_action=True, resolved_at=None, read_at=None)
        )


async def create_calendar_event(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    payload: CreateCalendarEventRequest,
) -> CalendarEventResponse:
    calendar_zone = ZoneInfo("Asia/Tashkent")
    requested_start = payload.starts_at
    if requested_start.tzinfo is None:
        requested_start = requested_start.replace(tzinfo=UTC)
    requested_date = requested_start.astimezone(calendar_zone).date()
    current_date = datetime.now(UTC).astimezone(calendar_zone).date()
    if requested_date < current_date:
        raise WorkspaceRepositoryError(
            422,
            "New calendar events cannot be created for a past date",
        )
    await _validated_payment_project_names(
        connection, current_user, payload.project_id, payload.workstream_id,
        payload.project_item_id,
    )
    attendee_ids = (
        await calendar_audience_ids(connection, current_user, payload.audience_scope)
        if payload.audience_scope else
        await _validate_calendar_attendees(connection, payload.attendee_ids)
    )
    participant_ids = _calendar_participant_ids(current_user.id, attendee_ids)
    await _ensure_calendar_participants_are_available(
        connection,
        participant_ids,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
    )
    event_id = uuid4()
    now = datetime.now(UTC)
    await connection.execute(
        insert(calendar_events).values(
            id=event_id,
            organizer_user_id=current_user.id,
            project_id=UUID(payload.project_id) if payload.project_id else None,
            workstream_id=UUID(payload.workstream_id) if payload.workstream_id else None,
            project_item_id=UUID(payload.project_item_id) if payload.project_item_id else None,
            title=payload.title,
            description=payload.description,
            event_type=payload.event_type,
            color=payload.color,
            icon_key=payload.icon_key,
            starts_at=payload.starts_at,
            ends_at=payload.ends_at,
            all_day=payload.all_day,
            location=payload.location,
            status="scheduled",
            created_at=now,
            updated_at=now,
        )
    )
    await _replace_calendar_attendees(connection, event_id, participant_ids, current_user.id)
    event_row = (
        (await connection.execute(select(calendar_events).where(calendar_events.c.id == event_id)))
        .mappings()
        .one()
    )
    await _notify_calendar_invitees(connection, event_row, participant_ids)
    return await _calendar_event_response(connection, current_user, event_id)


async def update_calendar_event(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    event_id: UUID,
    payload: UpdateCalendarEventRequest,
) -> CalendarEventResponse:
    row = (
        (
            await connection.execute(
                select(calendar_events).where(calendar_events.c.id == event_id).with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Calendar event was not found")
    if row["organizer_user_id"] != current_user.id and not _is_privileged(current_user):
        raise WorkspaceRepositoryError(403, "Calendar event cannot be changed by this user")
    if row.get("trip_request_id") is not None:
        raise WorkspaceRepositoryError(409, "Change the trip in the trip approval section")
    if row["status"] == "cancelled":
        raise WorkspaceRepositoryError(409, "Cancelled calendar events cannot be edited")
    project_ids = (
        (
            payload.project_id if "project_id" in payload.model_fields_set
            else str(row["project_id"]) if row["project_id"] else None
        ),
        (
            payload.workstream_id if "workstream_id" in payload.model_fields_set
            else str(row["workstream_id"]) if row["workstream_id"] else None
        ),
        (
            payload.project_item_id if "project_item_id" in payload.model_fields_set
            else str(row["project_item_id"]) if row["project_item_id"] else None
        ),
    )
    published_item = (
        (
            await connection.execute(
                select(project_hub_items.c.id, project_hub_items.c.project_id,
                       project_hub_items.c.workstream_id)
                .where(project_hub_items.c.calendar_event_id == event_id)
            )
        )
        .mappings()
        .first()
    )
    if published_item and project_ids != (
        str(published_item["project_id"]),
        str(published_item["workstream_id"]),
        str(published_item["id"]),
    ):
        raise WorkspaceRepositoryError(
            409, "A published project event cannot be moved to another project work"
        )
    retaining_project_link = project_ids == (
        str(row["project_id"]) if row["project_id"] else None,
        str(row["workstream_id"]) if row["workstream_id"] else None,
        str(row["project_item_id"]) if row["project_item_id"] else None,
    )
    if not retaining_project_link:
        await _validated_payment_project_names(connection, current_user, *project_ids)
    attendee_ids = (
        await calendar_audience_ids(connection, current_user, payload.audience_scope)
        if payload.audience_scope else
        await _validate_calendar_attendees(connection, payload.attendee_ids)
    )
    participant_ids = _calendar_participant_ids(row["organizer_user_id"], attendee_ids)
    await _ensure_calendar_participants_are_available(
        connection,
        participant_ids,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        excluding_event_id=event_id,
    )
    await connection.execute(
        update(calendar_events)
        .where(calendar_events.c.id == event_id)
        .values(
            project_id=UUID(project_ids[0]) if project_ids[0] else None,
            workstream_id=UUID(project_ids[1]) if project_ids[1] else None,
            project_item_id=UUID(project_ids[2]) if project_ids[2] else None,
            title=payload.title,
            description=payload.description,
            event_type=payload.event_type,
            color=payload.color if "color" in payload.model_fields_set else row.get("color"),
            icon_key=(
                payload.icon_key if "icon_key" in payload.model_fields_set else row.get("icon_key")
            ),
            starts_at=payload.starts_at,
            ends_at=payload.ends_at,
            all_day=payload.all_day,
            location=payload.location,
            updated_at=datetime.now(UTC),
        )
    )
    # Published project events remain one planning object when edited in the calendar.
    await connection.execute(
        update(project_hub_items)
        .where(project_hub_items.c.calendar_event_id == event_id)
        .values(
            title=payload.title,
            description=payload.description,
            starts_at=payload.starts_at,
            due_at=payload.ends_at,
            updated_at=datetime.now(UTC),
        )
    )
    await _replace_calendar_attendees(
        connection,
        event_id,
        participant_ids,
        row["organizer_user_id"],
        preserve_responses=(
            row["starts_at"] == payload.starts_at and row["ends_at"] == payload.ends_at
            and row["all_day"] == payload.all_day
        ),
    )
    updated_row = (
        (await connection.execute(select(calendar_events).where(calendar_events.c.id == event_id)))
        .mappings()
        .one()
    )
    updated_attendees = (await _calendar_attendee_map(connection, [event_id])).get(event_id, [])
    await _notify_calendar_invitees(connection, updated_row, [
        attendee["user_id"] for attendee in updated_attendees if attendee["status"] == "pending"
    ])
    return await _calendar_event_response(connection, current_user, event_id)


async def cancel_calendar_event(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    event_id: UUID,
) -> CalendarEventResponse:
    row = (
        (await connection.execute(select(calendar_events).where(calendar_events.c.id == event_id)))
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Calendar event was not found")
    if row["organizer_user_id"] != current_user.id and not _is_privileged(current_user):
        raise WorkspaceRepositoryError(403, "Calendar event cannot be cancelled by this user")
    if row.get("trip_request_id") is not None:
        raise WorkspaceRepositoryError(409, "Change the trip in the trip approval section")
    await connection.execute(
        update(calendar_events)
        .where(calendar_events.c.id == event_id)
        .values(status="cancelled", updated_at=datetime.now(UTC))
    )
    await connection.execute(
        update(project_hub_items)
        .where(project_hub_items.c.calendar_event_id == event_id)
        .values(status="cancelled", updated_at=datetime.now(UTC))
    )
    await connection.execute(
        update(workspace_notifications)
        .where(
            workspace_notifications.c.section == "calendar",
            workspace_notifications.c.entity_id == event_id,
            workspace_notifications.c.resolved_at.is_(None),
        )
        .values(resolved_at=datetime.now(UTC))
    )
    return await _calendar_event_response(connection, current_user, event_id)


async def respond_to_calendar_event(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    event_id: UUID,
    payload: RespondCalendarEventRequest,
) -> CalendarEventResponse:
    event_row = (
        (
            await connection.execute(
                select(calendar_events).where(calendar_events.c.id == event_id).with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if event_row is None:
        raise WorkspaceRepositoryError(404, "Calendar event was not found")
    if event_row["status"] != "scheduled":
        raise WorkspaceRepositoryError(409, "Cancelled calendar events cannot receive a response")
    if event_row["organizer_user_id"] == current_user.id:
        raise WorkspaceRepositoryError(409, "The organiser is already attending this event")
    attendance = (
        (
            await connection.execute(
                select(calendar_event_attendees)
                .where(
                    calendar_event_attendees.c.event_id == event_id,
                    calendar_event_attendees.c.user_id == current_user.id,
                )
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if attendance is None:
        raise WorkspaceRepositoryError(403, "Only an invited colleague can respond to this event")
    if event_row.get("trip_request_id") is not None:
        raise WorkspaceRepositoryError(409, "Trip participants are fixed by the approved order")
    if payload.status == "accepted":
        await _ensure_calendar_participants_are_available(
            connection,
            [current_user.id],
            starts_at=event_row["starts_at"],
            ends_at=event_row["ends_at"],
            excluding_event_id=event_id,
        )
    now = datetime.now(UTC)
    await connection.execute(
        update(calendar_event_attendees)
        .where(
            calendar_event_attendees.c.event_id == event_id,
            calendar_event_attendees.c.user_id == current_user.id,
        )
        .values(status=payload.status, responded_at=now)
    )
    await connection.execute(
        update(workspace_notifications)
        .where(
            workspace_notifications.c.user_id == current_user.id,
            workspace_notifications.c.event_key == f"calendar:invitation:{event_id}",
            workspace_notifications.c.resolved_at.is_(None),
        )
        .values(resolved_at=now)
    )
    response_label = (
        "подтвердил участие" if payload.status == "accepted" else "отказался от участия"
    )
    await _upsert_notification(
        connection,
        user_id=event_row["organizer_user_id"],
        event_key=f"calendar:response:{event_id}:{current_user.id}:{payload.status}",
        kind="calendar",
        priority="normal",
        title="Ответ на приглашение",
        body=f"{current_user.full_name} {response_label}: {event_row['title']}",
        section="calendar",
        entity_id=event_id,
        requires_action=False,
        occurred_at=now,
    )
    return await _calendar_event_response(connection, current_user, event_id)


async def _task_access_row(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    *,
    edit: bool = False,
    manage: bool = False,
) -> Record:
    row = (await connection.execute(select(tasks).where(
        tasks.c.id == task_id, task_visibility_condition(current_user),
    ))).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Task was not found")
    participant_roles = (
        (
            await connection.execute(
                select(task_participants.c.participant_role).where(
                    task_participants.c.task_id == task_id,
                    task_participants.c.user_id == current_user.id,
                )
            )
        )
        .scalars()
        .all()
    )
    is_executive = is_executive_leader(current_user.job_title)
    privileged = current_user.role in {"admin", "superadmin"} or (
        current_user.role == "manager" and not is_executive
    )
    is_author = row["author_user_id"] == current_user.id
    is_assignee = row["primary_assignee_user_id"] == current_user.id
    can_edit = privileged or is_author or is_assignee or "co_assignee" in participant_roles
    can_manage = privileged or is_author
    if manage and not can_manage:
        raise WorkspaceRepositoryError(403, "Task participants cannot be managed by this user")
    if edit and not can_edit:
        raise WorkspaceRepositoryError(403, "Task cannot be changed by this user")
    return row


async def _active_user_id(connection: AsyncConnection, value: str) -> UUID:
    try:
        user_id = UUID(value)
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid user identifier") from error
    exists = await connection.scalar(
        select(func.count())
        .select_from(users)
        .where(
            users.c.id == user_id,
            users.c.status == "active",
        )
    )
    if not exists:
        raise WorkspaceRepositoryError(422, "User is not active")
    return user_id


async def _sync_context_chat(
    connection: AsyncConnection,
    *,
    context_type: Literal["project", "project_hub", "trip", "grant"],
    context_id: UUID,
    title: str,
    description: str,
    owner_user_id: UUID,
    member_user_ids: Sequence[UUID],
    occurred_at: datetime | None = None,
    avatar_icon_key: str | None = None,
) -> UUID:
    """Create one managed object chat and reconcile its explicit participants."""
    now = occurred_at or datetime.now(UTC)
    chat_id = await connection.scalar(
        select(chats.c.id).where(
            chats.c.context_type == context_type,
            chats.c.context_id == context_id,
        ).with_for_update()
    )
    kind = "approval" if context_type in {"trip", "grant"} else "project"
    label = {"trip": "Поездка", "grant": "Грант"}.get(context_type, "Проект")
    if chat_id is None:
        chat_id = await connection.scalar(
            pg_insert(chats)
            .values(
                id=uuid4(), kind=kind, title=f"{label} · {title}"[:240],
                description=description[:4000], context_type=context_type,
                context_id=context_id, direct_key=None, created_by_user_id=owner_user_id,
                avatar_icon_key=avatar_icon_key,
                created_at=now, updated_at=now,
            )
            .on_conflict_do_nothing(
                index_elements=[chats.c.context_type, chats.c.context_id],
                index_where=and_(
                    chats.c.context_type.is_not(None),
                    chats.c.context_id.is_not(None),
                ),
            )
            .returning(chats.c.id)
        )
        if chat_id is None:
            chat_id = await connection.scalar(select(chats.c.id).where(
                chats.c.context_type == context_type, chats.c.context_id == context_id,
            ).with_for_update())
    if chat_id is None:
        raise WorkspaceRepositoryError(500, "Object chat could not be created")
    await connection.execute(update(chats).where(chats.c.id == chat_id).values(
        title=f"{label} · {title}"[:240], description=description[:4000], updated_at=now,
    ))
    desired_ids = set(member_user_ids) | {owner_user_id}
    desired_ids -= set((await connection.execute(select(chat_dismissals.c.user_id).where(
        chat_dismissals.c.chat_id == chat_id,
    ))).scalars().all())
    await connection.execute(delete(chat_members).where(
        chat_members.c.chat_id == chat_id, chat_members.c.user_id.not_in(desired_ids),
    ))
    values = [{
        "chat_id": chat_id, "user_id": user_id,
        "member_role": "owner" if user_id == owner_user_id else "member",
        "permissions": (
            messenger_service.FULL_PERMISSIONS if user_id == owner_user_id else ChatPermissions()
        ).model_dump(),
        "joined_at": now, "muted_until": None,
    } for user_id in sorted(desired_ids)]
    if context_type == "grant":
        # Release the unique owner slot before promoting the chairman. UUID sort
        # order must not decide whether an atomic grant launch succeeds.
        await connection.execute(update(chat_members).where(
            chat_members.c.chat_id == chat_id,
            chat_members.c.member_role == "owner",
            chat_members.c.user_id != owner_user_id,
        ).values(member_role="member", permissions=ChatPermissions().model_dump()))
    if not values:
        return cast(UUID, chat_id)
    member_insert = pg_insert(chat_members).values(values)
    await connection.execute(member_insert.on_conflict_do_update(
        index_elements=[chat_members.c.chat_id, chat_members.c.user_id],
        set_={
            "member_role": member_insert.excluded.member_role,
            "permissions": member_insert.excluded.permissions,
        },
    ))
    return cast(UUID, chat_id)


async def _sync_task_chat(
    connection: AsyncConnection,
    *,
    task_id: UUID,
    title: str,
    description: str,
    author_user_id: UUID,
    assignee_user_id: UUID,
    occurred_at: datetime | None = None,
    created_by_user_id: UUID | None = None,
) -> UUID:
    """Create one task chat and keep its membership aligned with task roles."""
    now = occurred_at or datetime.now(UTC)
    chat_id = await connection.scalar(
        select(chats.c.id).where(
            chats.c.context_type == "task",
            chats.c.context_id == task_id,
        )
    )
    if chat_id is None:
        proposed_id = uuid4()
        chat_id = await connection.scalar(
            pg_insert(chats)
            .values(
                id=proposed_id,
                kind="task",
                title=f"Задача · {title}"[:240],
                description=description[:4000],
                context_type="task",
                context_id=task_id,
                direct_key=None,
                created_by_user_id=created_by_user_id or author_user_id,
                created_at=now,
                updated_at=now,
            )
            .on_conflict_do_nothing(
                index_elements=[chats.c.context_type, chats.c.context_id],
                index_where=and_(
                    chats.c.context_type.is_not(None),
                    chats.c.context_id.is_not(None),
                ),
            )
            .returning(chats.c.id)
        )
        if chat_id is None:
            chat_id = await connection.scalar(
                select(chats.c.id).where(
                    chats.c.context_type == "task",
                    chats.c.context_id == task_id,
                )
            )
        if chat_id is None:
            raise WorkspaceRepositoryError(500, "Task chat could not be created")
    else:
        await connection.execute(
            update(chats)
            .where(chats.c.id == chat_id)
            .values(
                title=f"Задача · {title}"[:240],
                description=description[:4000],
                updated_at=now,
            )
        )

    participant_ids = set(
        (
            await connection.execute(
                select(task_participants.c.user_id).where(task_participants.c.task_id == task_id)
            )
        ).scalars()
    )
    desired_ids = participant_ids | {author_user_id, assignee_user_id}
    await connection.execute(
        delete(chat_members).where(
            chat_members.c.chat_id == chat_id,
            chat_members.c.user_id.not_in(desired_ids),
        )
    )
    await connection.execute(
        update(chat_members)
        .where(
            chat_members.c.chat_id == chat_id,
            chat_members.c.user_id != author_user_id,
        )
        .values(
            member_role="member",
            permissions=ChatPermissions().model_dump(),
        )
    )
    await connection.execute(
        pg_insert(chat_members)
        .values(
            chat_id=chat_id,
            user_id=author_user_id,
            member_role="owner",
            permissions=messenger_service.FULL_PERMISSIONS.model_dump(),
            joined_at=now,
            muted_until=None,
        )
        .on_conflict_do_update(
            index_elements=[chat_members.c.chat_id, chat_members.c.user_id],
            set_={
                "member_role": "owner",
                "permissions": messenger_service.FULL_PERMISSIONS.model_dump(),
            },
        )
    )
    member_values = [
        {
            "chat_id": chat_id,
            "user_id": user_id,
            "member_role": "member",
            "permissions": ChatPermissions().model_dump(),
            "joined_at": now,
            "muted_until": None,
        }
        for user_id in sorted(desired_ids - {author_user_id})
    ]
    if member_values:
        await connection.execute(
            pg_insert(chat_members).values(member_values).on_conflict_do_nothing()
        )
    return cast(UUID, chat_id)


async def list_task_project_options(
    connection: AsyncConnection, current_user: AuthenticatedUser,
) -> list[TaskProjectOption]:
    from .project_hub_service import _can_view_project

    rows = (
        (await connection.execute(
            select(project_hub_projects)
            .where(project_hub_projects.c.lifecycle_status == "active")
            .order_by(project_hub_projects.c.title)
        )).mappings().all()
    )
    return [
        TaskProjectOption(id=str(row["id"]), code=row["code"], title=row["title"])
        for row in rows if await _can_view_project(connection, current_user, row)
    ]


async def _selected_task_project(
    connection: AsyncConnection, current_user: AuthenticatedUser, project_id: str,
) -> tuple[UUID, str]:
    from .project_hub_service import _can_view_project

    try:
        project_uuid = UUID(project_id)
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid project identifier") from error
    row = (
        (await connection.execute(
            select(project_hub_projects).where(project_hub_projects.c.id == project_uuid)
        )).mappings().first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Project was not found")
    if not await _can_view_project(connection, current_user, row):
        raise WorkspaceRepositoryError(403, "Project is not accessible")
    if row["lifecycle_status"] != "active":
        raise WorkspaceRepositoryError(409, "Project is no longer active")
    return project_uuid, cast(str, row["title"])


async def create_task(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    payload: CreateTaskRequest,
    *,
    author_user_id: UUID | None = None,
) -> TaskResponse:
    from .task_plan_service import _replace_task_plan_links, validate_task_plan_ids

    selected_plans = await validate_task_plan_ids(connection, current_user, payload.plan_ids or [])
    # Internal plan import may assign the plan owner as task author while the
    # authenticated importer remains the actor of creation and audit events.
    task_author_id = author_user_id or current_user.id
    try:
        assignee_id = UUID(payload.assignee_id) if payload.assignee_id else current_user.id
        source_message_id = UUID(payload.source_message_id) if payload.source_message_id else None
        calendar_event_id = UUID(payload.calendar_event_id) if payload.calendar_event_id else None
        parent_task_id = UUID(payload.parent_task_id) if payload.parent_task_id else None
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid linked object identifier") from error
    assignee_exists = await connection.scalar(
        select(func.count())
        .select_from(users)
        .where(
            users.c.id == assignee_id,
            users.c.status == "active",
        )
    )
    if not assignee_exists:
        raise WorkspaceRepositoryError(422, "Assignee is not active")
    if source_message_id is not None:
        message_exists = await connection.scalar(
            select(func.count())
            .select_from(messages.join(chat_members, chat_members.c.chat_id == messages.c.chat_id))
            .where(
                messages.c.id == source_message_id,
                messages.c.deleted_at.is_(None),
                chat_members.c.user_id == current_user.id,
            )
        )
        if not message_exists:
            raise WorkspaceRepositoryError(422, "Source message is not accessible")
    if calendar_event_id is not None:
        calendar_event = (
            (
                await connection.execute(
                    select(calendar_events).where(calendar_events.c.id == calendar_event_id)
                )
            )
            .mappings()
            .first()
        )
        if calendar_event is None:
            raise WorkspaceRepositoryError(422, "Calendar event was not found")
        if calendar_event["status"] != "scheduled":
            raise WorkspaceRepositoryError(409, "A cancelled calendar event cannot receive a task")
        if (
            calendar_event["organizer_user_id"] != current_user.id
            and not _is_privileged(current_user)
        ):
            raise WorkspaceRepositoryError(403, "Only the organiser can add tasks to this event")
    parent_row: Record | None = None
    if parent_task_id is not None:
        parent_row = await _task_access_row(connection, current_user, parent_task_id, edit=True)
        if parent_row["status"] in {"completed", "cancelled"}:
            raise WorkspaceRepositoryError(409, "A closed task cannot receive new subtasks")
    selected_project_id: UUID | None = None
    project_label = payload.project.strip() or "Без проекта"
    if payload.project_id:
        selected_project_id, project_label = await _selected_task_project(
            connection, current_user, payload.project_id
        )
    elif (
        parent_row is not None and "project_id" not in payload.model_fields_set
        and parent_row["project_hub_project_id"] is not None
        and project_label in {"Без проекта", parent_row["project_key"]}
    ):
        selected_project_id = cast(UUID, parent_row["project_hub_project_id"])
        project_label = cast(str, parent_row["project_key"])
    participant_ids: list[tuple[UUID, str]] = []
    seen_participants: set[UUID] = set()
    for participant in payload.participants:
        participant_id = await _active_user_id(connection, participant.user_id)
        if participant_id == assignee_id:
            raise WorkspaceRepositoryError(
                409, "The primary assignee is already a task participant"
            )
        if participant_id in seen_participants:
            raise WorkspaceRepositoryError(409, "A task participant can have only one role")
        seen_participants.add(participant_id)
        participant_ids.append((participant_id, participant.role))
    dependency_ids: list[tuple[UUID, str]] = []
    seen_dependencies: set[UUID] = set()
    for dependency in payload.dependencies:
        try:
            dependency_id = UUID(dependency.depends_on_task_id)
        except ValueError as error:
            raise WorkspaceRepositoryError(422, "Invalid dependency task identifier") from error
        if dependency_id in seen_dependencies:
            raise WorkspaceRepositoryError(409, "A dependency can be added only once")
        await _task_access_row(connection, current_user, dependency_id)
        seen_dependencies.add(dependency_id)
        dependency_ids.append((dependency_id, dependency.dependency_kind))
    task_id = uuid4()
    now = datetime.now(UTC)
    cycle_id: UUID | None = None
    if payload.cycle is not None:
        cycle_id = await _create_task_cycle(
            connection, current_user, payload.cycle, now, author_user_id=task_author_id,
        )
    values = {
        "id": task_id,
        "title": payload.title.strip(),
        "description": payload.description,
        "status": "new",
        "priority": payload.priority,
        "author_user_id": task_author_id,
        "primary_assignee_user_id": assignee_id,
        "parent_task_id": parent_task_id,
        "cycle_id": cycle_id,
        "cycle_occurrence_key": "initial" if cycle_id is not None else None,
        "project_key": project_label,
        "project_hub_project_id": selected_project_id,
        "starts_at": now,
        "due_at": payload.due_at,
        "result_text": None,
        "source_message_id": source_message_id,
        "calendar_event_id": calendar_event_id,
        "created_at": now,
        "updated_at": now,
    }
    await connection.execute(insert(tasks).values(**values))
    if participant_ids:
        await connection.execute(
            insert(task_participants).values(
                [
                    {
                        "task_id": task_id,
                        "user_id": participant_id,
                        "participant_role": role,
                    }
                    for participant_id, role in participant_ids
                ]
            )
        )
    if payload.checklist:
        await connection.execute(
            insert(task_checklist_items).values(
                [
                    {
                        "id": uuid4(),
                        "task_id": task_id,
                        "title": item.title,
                        "is_completed": False,
                        "sort_order": index,
                        "created_by_user_id": current_user.id,
                        "completed_by_user_id": None,
                        "completed_at": None,
                        "created_at": now,
                        "updated_at": now,
                    }
                    for index, item in enumerate(payload.checklist, start=1)
                ]
            )
        )
    if dependency_ids:
        await connection.execute(
            insert(task_dependencies).values(
                [
                    {
                        "task_id": task_id,
                        "depends_on_task_id": dependency_id,
                        "dependency_kind": dependency_kind,
                        "created_by_user_id": current_user.id,
                        "created_at": now,
                    }
                    for dependency_id, dependency_kind in dependency_ids
                ]
            )
        )
    task_executor_ids = {assignee_id}
    task_executor_ids.update(
        participant_id for participant_id, role in participant_ids if role == "co_assignee"
    )
    await record_task_event(
        connection,
        task_id=task_id,
        event_type="task_created",
        occurred_at=now,
        actor_user_id=current_user.id,
        assignee_user_id=assignee_id,
        due_at=payload.due_at,
        new_value={
            "status": "new",
            "assigneeId": str(assignee_id),
            "dueAt": payload.due_at.isoformat() if payload.due_at else None,
            "parentTaskId": str(parent_task_id) if parent_task_id else None,
        },
        metadata={"executorIds": sorted(str(user_id) for user_id in task_executor_ids)},
    )
    await _sync_task_chat(
        connection,
        task_id=task_id,
        title=payload.title,
        description=payload.description,
        author_user_id=task_author_id,
        assignee_user_id=assignee_id,
        occurred_at=now,
        created_by_user_id=current_user.id,
    )
    from .telegram_notification_events import queue_task

    await queue_task(connection, task_id)
    if selected_plans:
        await _replace_task_plan_links(connection, current_user, task_id, selected_plans)
    return await _task_response(connection, task_id, current_user)


async def _create_task_cycle(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    payload: TaskCreateCycleRequest,
    now: datetime,
    *,
    author_user_id: UUID | None = None,
) -> UUID:
    try:
        ZoneInfo(payload.timezone)
    except (KeyError, ValueError) as error:
        raise WorkspaceRepositoryError(422, "Unknown cycle timezone") from error
    schedule_config: dict[str, Any] = {
        "interval": payload.interval,
        "calendarRule": payload.calendar_rule,
        "weekdays": payload.weekdays,
        "monthDays": payload.month_days,
    }
    if payload.schedule_kind == "calendar":
        next_run_at = _next_calendar_occurrence(
            payload.next_run_at or now + timedelta(minutes=1),
            schedule_config,
            payload.timezone,
            include_current=True,
        )
    else:
        next_run_at = payload.next_run_at or _advance_cycle_time(
            now, payload.schedule_kind, payload.interval
        )
    cycle_id = uuid4()
    await connection.execute(
        insert(task_cycles).values(
            id=cycle_id,
            title=payload.title,
            schedule_kind=payload.schedule_kind,
            schedule_config=schedule_config,
            timezone=payload.timezone,
            next_run_at=next_run_at,
            is_enabled=payload.is_enabled,
            created_by_user_id=author_user_id or current_user.id,
            created_at=now,
            updated_at=now,
        )
    )
    return cycle_id


async def update_task(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: UpdateTaskRequest,
) -> TaskResponse:
    from .task_plan_service import _replace_task_plan_links, validate_task_plan_ids

    await _task_access_row(connection, current_user, task_id, edit=True)
    task_row = (
        (await connection.execute(select(tasks).where(tasks.c.id == task_id).with_for_update()))
        .mappings().one()
    )
    selected_plans = None
    if payload.plan_ids is not None:
        await ensure_module_action(connection, current_user, "tasks", "edit")
        await _task_access_row(connection, current_user, task_id, manage=True)
        selected_plans = await validate_task_plan_ids(connection, current_user, payload.plan_ids)
    if task_row["due_at"] != payload.due_at:
        _require_task_deadline_author(task_row, current_user)
    assignee_id = await _active_user_id(connection, payload.assignee_id)
    selected_project_id = task_row["project_hub_project_id"]
    project_label = payload.project.strip() or "Без проекта"
    if "project_id" in payload.model_fields_set:
        if payload.project_id:
            selected_project_id, project_label = await _selected_task_project(
                connection, current_user, payload.project_id
            )
        else:
            selected_project_id = None
    elif project_label != task_row["project_key"]:
        # Installed older clients send only a free-text label. Preserve a link on
        # unrelated edits, but unlink when they explicitly change that label.
        selected_project_id = None
    now = datetime.now(UTC)
    await connection.execute(
        update(tasks)
        .where(tasks.c.id == task_id)
        .values(
            title=payload.title,
            description=payload.description,
            project_key=project_label,
            project_hub_project_id=selected_project_id,
            primary_assignee_user_id=assignee_id,
            priority=payload.priority,
            due_at=payload.due_at,
            updated_at=now,
        )
    )
    if task_row["primary_assignee_user_id"] != assignee_id:
        previous_executors = await _task_executor_ids(
            connection, task_id, task_row["primary_assignee_user_id"]
        )
        revised_executors = (previous_executors - {task_row["primary_assignee_user_id"]}) | {
            assignee_id
        }
        await record_task_event(
            connection,
            task_id=task_id,
            event_type="assignee_changed",
            occurred_at=now,
            actor_user_id=current_user.id,
            assignee_user_id=assignee_id,
            due_at=payload.due_at,
            old_value={"assigneeId": str(task_row["primary_assignee_user_id"])},
            new_value={"assigneeId": str(assignee_id)},
            metadata={"executorIds": [str(user_id) for user_id in revised_executors]},
        )
    if task_row["due_at"] != payload.due_at:
        await connection.execute(update(task_deadline_requests).where(
            task_deadline_requests.c.task_id == task_id,
            task_deadline_requests.c.status == "pending",
        ).values(status="superseded", decided_by_user_id=current_user.id, decided_at=now))
        await record_task_event(
            connection,
            task_id=task_id,
            event_type="deadline_changed",
            occurred_at=now,
            actor_user_id=current_user.id,
            assignee_user_id=assignee_id,
            due_at=payload.due_at,
            old_value={"dueAt": task_row["due_at"].isoformat() if task_row["due_at"] else None},
            new_value={"dueAt": payload.due_at.isoformat() if payload.due_at else None},
        )
        if payload.due_at is not None:
            await _resume_overdue_task_after_extension(
                connection, task_row, task_id, current_user, payload.due_at, now,
            )
    await connection.execute(
        delete(task_participants).where(
            task_participants.c.task_id == task_id,
            task_participants.c.user_id == assignee_id,
        )
    )
    await _sync_task_chat(
        connection,
        task_id=task_id,
        title=payload.title,
        description=payload.description,
        author_user_id=task_row["author_user_id"],
        assignee_user_id=assignee_id,
        occurred_at=now,
    )
    if selected_plans is not None:
        await _replace_task_plan_links(connection, current_user, task_id, selected_plans)
    return await _task_response(connection, task_id, current_user)


def _require_task_deadline_author(row: Record, user: AuthenticatedUser) -> None:
    if row["author_user_id"] != user.id:
        raise WorkspaceRepositoryError(
            403, "Изменить срок или согласовать перенос может только постановщик задачи.",
        )


def _forward_deadline(current_due_at: datetime | None, proposed_due_at: datetime) -> None:
    if proposed_due_at.utcoffset() is None:
        raise WorkspaceRepositoryError(422, "Specify a timezone for the deadline")
    if current_due_at is None:
        raise WorkspaceRepositoryError(409, "The task has no deadline")
    if proposed_due_at <= current_due_at or proposed_due_at <= datetime.now(UTC):
        raise WorkspaceRepositoryError(
            422, "The new deadline must be later than the current deadline and now"
        )


async def _resume_overdue_task_after_extension(
    connection: AsyncConnection,
    row: Record,
    task_id: UUID,
    current_user: AuthenticatedUser,
    new_due_at: datetime,
    occurred_at: datetime,
) -> None:
    if row["status"] != "overdue" or new_due_at <= occurred_at:
        return
    await connection.execute(update(tasks).where(tasks.c.id == task_id).values(
        status="in_progress", updated_at=occurred_at,
    ))
    await record_task_event(
        connection, task_id=task_id, event_type="task_status_changed",
        occurred_at=occurred_at + timedelta(microseconds=1),
        actor_user_id=current_user.id, assignee_user_id=row["primary_assignee_user_id"],
        due_at=new_due_at,
        old_value={"status": "overdue"}, new_value={"status": "in_progress"},
    )


async def load_task_history(
    connection: AsyncConnection, current_user: AuthenticatedUser, task_id: UUID,
    *, offset: int = 0,
) -> TaskHistoryResponse:
    from .task_history import task_history_page

    row = await _task_access_row(connection, current_user, task_id)
    events = (await connection.execute(select(task_efficiency_events).where(
        task_efficiency_events.c.task_id == task_id,
    ))).mappings().all()
    requests = (await connection.execute(select(task_deadline_requests).where(
        task_deadline_requests.c.task_id == task_id,
    ))).mappings().all()
    actor_ids = {event["actor_user_id"] for event in events if event["actor_user_id"]}
    actor_ids.add(row["author_user_id"])
    for request in requests:
        actor_ids.add(request["requester_user_id"])
        if request["decided_by_user_id"]:
            actor_ids.add(request["decided_by_user_id"])
    people = (await connection.execute(select(users.c.id, users.c.full_name).where(
        users.c.id.in_(actor_ids),
    ))).mappings().all()
    return task_history_page(row, events, requests, {
        person["id"]: person["full_name"] for person in people
    }, offset=offset)


async def extend_task_deadline(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: ExtendTaskDeadline,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id)
    row = (
        (await connection.execute(select(tasks).where(tasks.c.id == task_id).with_for_update()))
        .mappings().one()
    )
    _require_task_deadline_author(row, current_user)
    if row["status"] in {"completed", "cancelled"}:
        raise WorkspaceRepositoryError(409, "A closed task cannot be extended")
    _forward_deadline(row["due_at"], payload.proposed_due_at)
    now = datetime.now(UTC)
    await connection.execute(update(task_deadline_requests).where(
        task_deadline_requests.c.task_id == task_id,
        task_deadline_requests.c.status == "pending",
    ).values(status="superseded", decided_by_user_id=current_user.id, decided_at=now))
    await connection.execute(update(tasks).where(tasks.c.id == task_id).values(
        due_at=payload.proposed_due_at, updated_at=now,
    ))
    await record_task_event(
        connection, task_id=task_id, event_type="deadline_changed", occurred_at=now,
        actor_user_id=current_user.id, assignee_user_id=row["primary_assignee_user_id"],
        due_at=payload.proposed_due_at,
        old_value={"dueAt": row["due_at"].isoformat()},
        new_value={"dueAt": payload.proposed_due_at.isoformat()},
    )
    await _resume_overdue_task_after_extension(
        connection, row, task_id, current_user, payload.proposed_due_at, now,
    )
    return await _task_response(connection, task_id, current_user)


async def _notify_task_deadline_request(
    connection: AsyncConnection, task: Record, request_id: UUID, requester_name: str,
    proposed_due_at: datetime, reason: str, created_at: datetime,
) -> None:
    await _upsert_notification(
        connection, user_id=task["author_user_id"],
        event_key=f"task:deadline:request:{request_id}",
        kind="task", priority="attention", title="Запрос на перенос срока задачи",
        body=(
            f"{requester_name} просит перенести срок задачи «{task['title']}». "
            f"Текущий срок: {_due_label(task['due_at'])}. "
            f"Предлагаемый срок: {_due_label(proposed_due_at)}. Причина: {reason}"
        ),
        section="tasks", entity_id=task["id"], requires_action=True, occurred_at=created_at,
    )


async def request_task_deadline_extension(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: RequestTaskDeadlineExtension,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id)
    row = (
        (await connection.execute(select(tasks).where(tasks.c.id == task_id).with_for_update()))
        .mappings().one()
    )
    executor_ids = await _task_executor_ids(connection, task_id, row["primary_assignee_user_id"])
    if current_user.id not in executor_ids:
        raise WorkspaceRepositoryError(403, "Only a task executor can request an extension")
    if row["status"] in {"completed", "cancelled"}:
        raise WorkspaceRepositoryError(409, "A closed task cannot be extended")
    _forward_deadline(row["due_at"], payload.proposed_due_at)
    existing = await connection.scalar(select(task_deadline_requests.c.id).where(
        task_deadline_requests.c.task_id == task_id,
        task_deadline_requests.c.status == "pending",
    ))
    if existing is not None:
        raise WorkspaceRepositoryError(409, "An extension request is already awaiting a decision")
    chat_id = await connection.scalar(select(chats.c.id).where(
        chats.c.context_type == "task", chats.c.context_id == task_id,
    ))
    if chat_id is None:
        raise WorkspaceRepositoryError(409, "The task chat is unavailable")
    body = f"Прошу перенести срок задачи «{row['title']}». Причина: {payload.reason}"
    message = await messenger_service.send_chat_message(
        connection, current_user, chat_id, SendMessageRequest(body=body),
    )
    message_id = UUID(message.id)
    await connection.execute(update(messages).where(messages.c.id == message_id).values(
        system_kind="task_deadline_request",
    ))
    request_id = uuid4()
    now = datetime.now(UTC)
    await connection.execute(insert(task_deadline_requests).values(
        id=request_id, task_id=task_id, message_id=message_id,
        requester_user_id=current_user.id, old_due_at=row["due_at"],
        proposed_due_at=payload.proposed_due_at, reason=payload.reason,
        status="pending", decided_by_user_id=None, decided_at=None,
        created_at=now,
    ))
    await _notify_task_deadline_request(
        connection, row, request_id, current_user.full_name,
        payload.proposed_due_at, payload.reason, now,
    )
    return await _task_response(connection, task_id, current_user)


async def decide_task_deadline_extension(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    request_id: UUID,
    payload: DecideTaskDeadlineExtension,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id)
    row = (
        (await connection.execute(select(tasks).where(tasks.c.id == task_id).with_for_update()))
        .mappings().one()
    )
    _require_task_deadline_author(row, current_user)
    request_row = (await connection.execute(select(task_deadline_requests).where(
        task_deadline_requests.c.id == request_id,
        task_deadline_requests.c.task_id == task_id,
    ).with_for_update())).mappings().first()
    if request_row is None:
        raise WorkspaceRepositoryError(404, "Extension request was not found")
    desired = "approved" if payload.approved else "rejected"
    if request_row["status"] == desired:
        return await _task_response(connection, task_id, current_user)
    if request_row["status"] != "pending":
        raise WorkspaceRepositoryError(409, "This request has already been resolved")
    if row["status"] in {"completed", "cancelled"} or row["due_at"] != request_row["old_due_at"]:
        raise WorkspaceRepositoryError(
            409, "The task or its deadline has changed; refresh the request"
        )
    now = datetime.now(UTC)
    if payload.approved:
        _forward_deadline(row["due_at"], request_row["proposed_due_at"])
        await connection.execute(update(tasks).where(tasks.c.id == task_id).values(
            due_at=request_row["proposed_due_at"], updated_at=now,
        ))
        await record_task_event(
            connection, task_id=task_id, event_type="deadline_changed", occurred_at=now,
            actor_user_id=current_user.id, assignee_user_id=row["primary_assignee_user_id"],
            due_at=request_row["proposed_due_at"],
            old_value={"dueAt": row["due_at"].isoformat()},
            new_value={"dueAt": request_row["proposed_due_at"].isoformat()},
            metadata={"requestId": str(request_id)},
        )
        await _resume_overdue_task_after_extension(
            connection, row, task_id, current_user, request_row["proposed_due_at"], now,
        )
    await connection.execute(update(task_deadline_requests).where(
        task_deadline_requests.c.id == request_id,
    ).values(status=desired, decided_by_user_id=current_user.id, decided_at=now))
    await connection.execute(update(workspace_notifications).where(
        workspace_notifications.c.event_key == f"task:deadline:request:{request_id}",
    ).values(resolved_at=now, requires_action=False))
    if request_row["requester_user_id"] != current_user.id:
        await _upsert_notification(
            connection,
            user_id=request_row["requester_user_id"],
            event_key=f"task:deadline:decision:{request_id}",
            kind="task", priority="normal",
            title="Перенос срока подтверждён" if payload.approved else "Перенос срока отклонён",
            body=row["title"], section="tasks", entity_id=task_id,
            requires_action=False, occurred_at=now,
        )
    return await _task_response(connection, task_id, current_user)


async def delete_task(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
) -> None:
    """Permanently remove a task for its author or an administrator."""
    row = (
        (
            await connection.execute(
                select(tasks).where(tasks.c.id == task_id).with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Task was not found")
    if row["author_user_id"] != current_user.id and current_user.role not in {
        "admin",
        "superadmin",
    }:
        raise WorkspaceRepositoryError(
            403, "Only the task author or an administrator can delete it"
        )

    task_ids = {task_id}
    frontier = {task_id}
    while frontier:
        descendants = set(
            (
                await connection.execute(
                    select(tasks.c.id).where(tasks.c.parent_task_id.in_(frontier))
                )
            )
            .scalars()
            .all()
        )
        frontier = descendants - task_ids
        task_ids.update(frontier)

    if await connection.scalar(select(incoming_document_executions.c.source_id).where(
        incoming_document_executions.c.task_id.in_(task_ids),
    ).limit(1)):
        raise WorkspaceRepositoryError(
            409, "Это поручение входящего письма. Вместо удаления отмените задачу."
        )

    task_chat_ids = set(
        (
            await connection.execute(
                select(chats.c.id).where(
                    chats.c.context_type == "task",
                    chats.c.context_id.in_(task_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    if task_chat_ids:
        message_ids = set(
            (
                await connection.execute(
                    select(messages.c.id).where(messages.c.chat_id.in_(task_chat_ids))
                )
            )
            .scalars()
            .all()
        )
        if message_ids:
            await connection.execute(
                delete(attachments).where(
                    attachments.c.owner_type == "message",
                    attachments.c.owner_id.in_(message_ids),
                )
            )
        # The database allows this explicit task purge, but still rejects all
        # ordinary edits or deletions of message history.
        await connection.scalar(select(func.set_config("yuksalish.task_chat_purge", "on", True)))
        await connection.execute(delete(chats).where(chats.c.id.in_(task_chat_ids)))
        await connection.scalar(select(func.set_config("yuksalish.task_chat_purge", "off", True)))

    await connection.execute(
        delete(attachments).where(
            attachments.c.owner_type == "task",
            attachments.c.owner_id.in_(task_ids),
        )
    )
    await connection.execute(
        delete(task_efficiency_events).where(task_efficiency_events.c.task_id.in_(task_ids))
    )
    await connection.execute(delete(tasks).where(tasks.c.id == task_id))
    await connection.execute(
        insert(audit_events).values(
            id=uuid4(),
            actor_user_id=current_user.id,
            action="task.deleted",
            target_type="task",
            target_id=task_id,
            details={
                "title": row["title"],
                "status": row["status"],
                "deletedTaskCount": len(task_ids),
            },
            created_at=datetime.now(UTC),
        )
    )


async def change_task_status(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: ChangeTaskStatusRequest,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id, edit=True)
    task_row = (
        (await connection.execute(select(tasks).where(tasks.c.id == task_id).with_for_update()))
        .mappings().one()
    )
    if payload.status in {"awaiting_review", "completed"}:
        raise WorkspaceRepositoryError(
            409,
            "Use result submission or result acceptance for this status",
        )
    if payload.status == task_row["status"]:
        return await _task_response(connection, task_id, current_user)
    allowed_transitions = {
        "new": {"in_progress", "cancelled"},
        "in_progress": {"new", "cancelled"},
        "overdue": {"in_progress", "cancelled"},
    }
    if payload.status not in allowed_transitions.get(task_row["status"], set()):
        raise WorkspaceRepositoryError(409, "This task status transition is not allowed")
    if payload.status == "cancelled":
        is_author = task_row["author_user_id"] == current_user.id
        if not is_author and not _is_privileged(current_user):
            raise WorkspaceRepositoryError(403, "Only the task author can cancel it")
    updated_at = datetime.now(UTC)
    if payload.status == "cancelled":
        await connection.execute(update(task_deadline_requests).where(
            task_deadline_requests.c.task_id == task_id,
            task_deadline_requests.c.status == "pending",
        ).values(
            status="superseded", decided_by_user_id=current_user.id, decided_at=updated_at,
        ))
    await connection.execute(
        update(tasks)
        .where(tasks.c.id == task_id)
        .values(status=payload.status, updated_at=updated_at)
    )
    if payload.status != task_row["status"]:
        base_event = {
            "connection": connection,
            "task_id": task_id,
            "occurred_at": updated_at,
            "actor_user_id": current_user.id,
            "assignee_user_id": task_row["primary_assignee_user_id"],
            "due_at": task_row["due_at"],
            "old_value": {"status": task_row["status"]},
            "new_value": {"status": payload.status},
        }
        if payload.status == "cancelled":
            await record_task_event(
                event_type="task_cancelled", reason_code="cancelled", **base_event
            )
        else:
            await record_task_event(event_type="task_status_changed", **base_event)
    return await _task_response(connection, task_id, current_user)


async def _ensure_task_can_be_submitted(
    connection: AsyncConnection,
    task_id: UUID,
) -> None:
    incomplete_blockers = await connection.scalar(
        select(func.count())
        .select_from(
            task_dependencies.join(
                tasks,
                tasks.c.id == task_dependencies.c.depends_on_task_id,
            )
        )
        .where(
            task_dependencies.c.task_id == task_id,
            task_dependencies.c.dependency_kind == "blocks",
            tasks.c.status != "completed",
        )
    )
    if incomplete_blockers:
        raise WorkspaceRepositoryError(
            409,
            "Task cannot be submitted until its blocking dependencies are completed",
        )


async def _ensure_subtasks_are_closed(
    connection: AsyncConnection,
    task_id: UUID,
) -> None:
    incomplete_subtasks = await connection.scalar(
        select(func.count())
        .select_from(tasks)
        .where(
            tasks.c.parent_task_id == task_id,
            tasks.c.status.not_in({"completed", "cancelled"}),
        )
    )
    if incomplete_subtasks:
        raise WorkspaceRepositoryError(
            409,
            "Complete or cancel every subtask before accepting the parent task",
        )


async def _task_executor_ids(
    connection: AsyncConnection,
    task_id: UUID,
    primary_assignee_id: UUID,
) -> set[UUID]:
    co_assignees = (
        await connection.execute(
            select(task_participants.c.user_id).where(
                task_participants.c.task_id == task_id,
                task_participants.c.participant_role == "co_assignee",
            )
        )
    ).scalars()
    return {primary_assignee_id, *co_assignees}


async def submit_task_result(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: SubmitTaskResultRequest,
) -> TaskResponse:
    task_row = await _task_access_row(connection, current_user, task_id, edit=True)
    participant_roles = set(
        (
            await connection.execute(
                select(task_participants.c.participant_role).where(
                    task_participants.c.task_id == task_id,
                    task_participants.c.user_id == current_user.id,
                )
            )
        ).scalars()
    )
    can_submit = (
        task_row["primary_assignee_user_id"] == current_user.id
        or "co_assignee" in participant_roles
        or _is_privileged(current_user)
    )
    if not can_submit:
        raise WorkspaceRepositoryError(403, "Only an assignee can submit the result")
    if task_row["status"] not in {"new", "in_progress", "overdue"}:
        raise WorkspaceRepositoryError(409, "This task cannot be submitted for review")
    await _ensure_task_can_be_submitted(connection, task_id)
    now = datetime.now(UTC)
    await connection.execute(
        update(tasks)
        .where(tasks.c.id == task_id)
        .values(
            status="awaiting_review",
            result_text=payload.result_text,
            updated_at=now,
        )
    )
    executor_ids = await _task_executor_ids(
        connection, task_id, task_row["primary_assignee_user_id"]
    )
    event_id = await record_task_event(
        connection,
        task_id=task_id,
        event_type="result_submitted_for_review",
        occurred_at=now,
        actor_user_id=current_user.id,
        assignee_user_id=task_row["primary_assignee_user_id"],
        due_at=task_row["due_at"],
        old_value={"status": task_row["status"]},
        new_value={"status": "awaiting_review"},
        metadata={
            "resultLength": len(payload.result_text),
            "executorIds": [str(user_id) for user_id in executor_ids],
        },
    )
    if task_row["author_user_id"] != current_user.id:
        await _upsert_notification(
            connection,
            user_id=task_row["author_user_id"],
            event_key=f"task:review:{event_id}",
            kind="task",
            priority="attention",
            title="Результат ожидает проверки",
            body=task_row["title"],
            section="tasks",
            entity_id=task_id,
            requires_action=True,
            occurred_at=now,
        )
    for user_id in executor_ids - {current_user.id, task_row["author_user_id"]}:
        await _upsert_notification(
            connection,
            user_id=user_id,
            event_key=f"task:review:executor:{event_id}:{user_id}",
            kind="task",
            priority="normal",
            title="Результат отправлен на проверку",
            body=task_row["title"],
            section="tasks",
            entity_id=task_id,
            requires_action=False,
            occurred_at=now,
        )
    return await _task_response(connection, task_id, current_user)


async def accept_task_result(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id, manage=True)
    task_row = (
        (await connection.execute(select(tasks).where(tasks.c.id == task_id).with_for_update()))
        .mappings().one()
    )
    if task_row["author_user_id"] != current_user.id:
        raise WorkspaceRepositoryError(403, "Only the task author can accept the result")
    if task_row["status"] != "awaiting_review":
        raise WorkspaceRepositoryError(409, "Only a submitted result can be accepted")
    await _ensure_task_can_be_submitted(connection, task_id)
    await _ensure_subtasks_are_closed(connection, task_id)
    now = datetime.now(UTC)
    await connection.execute(update(task_deadline_requests).where(
        task_deadline_requests.c.task_id == task_id,
        task_deadline_requests.c.status == "pending",
    ).values(status="superseded", decided_by_user_id=current_user.id, decided_at=now))
    await connection.execute(
        update(tasks).where(tasks.c.id == task_id).values(status="completed", updated_at=now)
    )
    event_values = {
        "connection": connection,
        "task_id": task_id,
        "occurred_at": now,
        "actor_user_id": current_user.id,
        "assignee_user_id": task_row["primary_assignee_user_id"],
        "due_at": task_row["due_at"],
        "old_value": {"status": "awaiting_review"},
        "new_value": {"status": "completed"},
    }
    event_id = await record_task_event(event_type="result_accepted", **event_values)
    await record_task_event(event_type="task_completed", **event_values)
    executor_ids = await _task_executor_ids(
        connection, task_id, task_row["primary_assignee_user_id"]
    )
    for user_id in (executor_ids | {task_row["author_user_id"]}) - {current_user.id}:
        await _upsert_notification(
            connection,
            user_id=user_id,
            event_key=f"task:accepted:{event_id}:{user_id}",
            kind="task",
            priority="normal",
            title="Результат принят",
            body=task_row["title"],
            section="tasks",
            entity_id=task_id,
            requires_action=False,
            occurred_at=now,
        )
    return await _task_response(connection, task_id, current_user)


async def return_task_for_revision(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: ReturnTaskForRevisionRequest,
) -> TaskResponse:
    task_row = await _task_access_row(connection, current_user, task_id, manage=True)
    if task_row["status"] != "awaiting_review":
        raise WorkspaceRepositoryError(409, "Only a submitted result can be returned for revision")
    now = datetime.now(UTC)
    await connection.execute(
        update(tasks).where(tasks.c.id == task_id).values(status="in_progress", updated_at=now)
    )
    event_id = await record_task_event(
        connection,
        task_id=task_id,
        event_type="result_returned_for_revision",
        occurred_at=now,
        actor_user_id=current_user.id,
        assignee_user_id=task_row["primary_assignee_user_id"],
        due_at=task_row["due_at"],
        old_value={"status": task_row["status"]},
        new_value={"status": "in_progress"},
        reason_code=payload.reason_code,
        reason_text=payload.reason_text.strip() or None,
    )
    reason_labels = {
        "incomplete_result": "результат неполный",
        "requirements_not_met": "требования не выполнены",
        "corrections_required": "нужны исправления",
        "other": "указана другая причина",
    }
    executor_ids = await _task_executor_ids(
        connection, task_id, task_row["primary_assignee_user_id"]
    )
    for user_id in (executor_ids | {task_row["author_user_id"]}) - {current_user.id}:
        await _upsert_notification(
            connection,
            user_id=user_id,
            event_key=f"efficiency:return:{event_id}:{METHODOLOGY_VERSION}:{user_id}",
            kind="task",
            priority="attention" if user_id in executor_ids else "normal",
            title="Задача возвращена на доработку",
            body=f"{task_row['title']} · {reason_labels[payload.reason_code]}",
            section="tasks",
            entity_id=task_id,
            requires_action=user_id in executor_ids,
            occurred_at=now,
        )
    return await _task_response(connection, task_id, current_user)


async def reopen_completed_task(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: ReopenTaskRequest,
) -> TaskResponse:
    await ensure_module_action(connection, current_user, "tasks", "view")
    if not await can_reopen_completed_tasks(connection, current_user):
        raise WorkspaceRepositoryError(403, "Нет права возвращать закрытые задачи в работу")
    visible = await _task_access_row(connection, current_user, task_id)
    # Parent acceptance locks this same row before verifying all its subtasks are closed.
    if visible["parent_task_id"] is not None:
        parent_status = await connection.scalar(select(tasks.c.status).where(
            tasks.c.id == visible["parent_task_id"],
        ).with_for_update())
        if parent_status in {"completed", "cancelled"}:
            raise WorkspaceRepositoryError(409, "Сначала откройте родительскую задачу")
    row = (await connection.execute(select(tasks).where(
        tasks.c.id == task_id,
    ).with_for_update())).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Task was not found")
    if row["status"] != "completed":
        raise WorkspaceRepositoryError(409, "Вернуть в работу можно только завершённую задачу")
    now = datetime.now(UTC)
    await connection.execute(update(tasks).where(tasks.c.id == task_id).values(
        status="in_progress", updated_at=now,
    ))
    # Retain the previous result and completion history; this is not a review rejection.
    event_id = await record_task_event(
        connection, task_id=task_id, event_type="task_status_changed", occurred_at=now,
        actor_user_id=current_user.id, assignee_user_id=row["primary_assignee_user_id"],
        due_at=row["due_at"], old_value={"status": "completed"},
        new_value={"status": "in_progress"}, reason_code="completed_task_reopened",
        reason_text=payload.reason,
    )
    executors = await _task_executor_ids(connection, task_id, row["primary_assignee_user_id"])
    for user_id in (executors | {row["author_user_id"]}) - {current_user.id}:
        await _upsert_notification(
            connection, user_id=user_id, event_key=f"task:reopened:{event_id}:{user_id}",
            kind="task", priority="attention" if user_id in executors else "normal",
            title="Задача возвращена в работу", body=f"{row['title']} · {payload.reason}",
            section="tasks", entity_id=task_id, requires_action=user_id in executors,
            occurred_at=now,
        )
    return await _task_response(connection, task_id, current_user)


async def set_task_efficiency_exclusion(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: TaskEfficiencyExclusionRequest,
) -> TaskResponse:
    task_row = await _task_access_row(connection, current_user, task_id, manage=True)
    latest = (
        (
            await connection.execute(
                select(task_efficiency_events)
                .where(
                    task_efficiency_events.c.task_id == task_id,
                    task_efficiency_events.c.event_type.in_(
                        {"efficiency_excluded", "efficiency_exclusion_changed"}
                    ),
                )
                .order_by(task_efficiency_events.c.occurred_at.desc())
                .limit(1)
            )
        )
        .mappings()
        .first()
    )
    previously_excluded = bool((latest["new_value"] or {}).get("excluded")) if latest else False
    if previously_excluded == payload.excluded and (
        not payload.excluded
        or (
            latest
            and latest["reason_code"] == payload.reason_code
            and (latest["reason_text"] or "") == payload.reason_text.strip()
        )
    ):
        return await _task_response(connection, task_id, current_user)
    now = datetime.now(UTC)
    await record_task_event(
        connection,
        task_id=task_id,
        event_type="efficiency_exclusion_changed" if latest else "efficiency_excluded",
        occurred_at=now,
        actor_user_id=current_user.id,
        assignee_user_id=task_row["primary_assignee_user_id"],
        due_at=task_row["due_at"],
        old_value={"excluded": previously_excluded},
        new_value={"excluded": payload.excluded},
        reason_code=payload.reason_code if payload.excluded else None,
        reason_text=payload.reason_text.strip() or None,
    )
    return await _task_response(connection, task_id, current_user)


async def set_task_participant(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: TaskParticipantRequest,
) -> TaskResponse:
    task_row = await _task_access_row(connection, current_user, task_id, manage=True)
    user_id = await _active_user_id(connection, payload.user_id)
    if user_id == task_row["primary_assignee_user_id"]:
        raise WorkspaceRepositoryError(409, "The primary assignee is already a task participant")
    previous_executors = await _task_executor_ids(
        connection, task_id, task_row["primary_assignee_user_id"]
    )
    await connection.execute(
        delete(task_participants).where(
            task_participants.c.task_id == task_id,
            task_participants.c.user_id == user_id,
        )
    )
    await connection.execute(
        insert(task_participants).values(
            task_id=task_id,
            user_id=user_id,
            participant_role=payload.role,
        )
    )
    current_executors = await _task_executor_ids(
        connection, task_id, task_row["primary_assignee_user_id"]
    )
    if current_executors != previous_executors:
        await record_task_event(
            connection,
            task_id=task_id,
            event_type="task_executors_changed",
            occurred_at=datetime.now(UTC),
            actor_user_id=current_user.id,
            assignee_user_id=task_row["primary_assignee_user_id"],
            due_at=task_row["due_at"],
            metadata={"executorIds": [str(item) for item in current_executors]},
        )
    await _sync_task_chat(
        connection,
        task_id=task_id,
        title=task_row["title"],
        description=task_row["description"],
        author_user_id=task_row["author_user_id"],
        assignee_user_id=task_row["primary_assignee_user_id"],
    )
    return await _task_response(connection, task_id, current_user)


async def remove_task_participant(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    user_id: UUID,
) -> TaskResponse:
    task_row = await _task_access_row(connection, current_user, task_id, manage=True)
    previous_executors = await _task_executor_ids(
        connection, task_id, task_row["primary_assignee_user_id"]
    )
    await connection.execute(
        delete(task_participants).where(
            task_participants.c.task_id == task_id,
            task_participants.c.user_id == user_id,
        )
    )
    current_executors = await _task_executor_ids(
        connection, task_id, task_row["primary_assignee_user_id"]
    )
    if current_executors != previous_executors:
        await record_task_event(
            connection,
            task_id=task_id,
            event_type="task_executors_changed",
            occurred_at=datetime.now(UTC),
            actor_user_id=current_user.id,
            assignee_user_id=task_row["primary_assignee_user_id"],
            due_at=task_row["due_at"],
            metadata={"executorIds": [str(item) for item in current_executors]},
        )
    await _sync_task_chat(
        connection,
        task_id=task_id,
        title=task_row["title"],
        description=task_row["description"],
        author_user_id=task_row["author_user_id"],
        assignee_user_id=task_row["primary_assignee_user_id"],
    )
    return await _task_response(connection, task_id, current_user)


async def add_task_checklist_item(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: CreateChecklistItemRequest,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id, edit=True)
    current_max = await connection.scalar(
        select(func.max(task_checklist_items.c.sort_order)).where(
            task_checklist_items.c.task_id == task_id
        )
    )
    now = datetime.now(UTC)
    await connection.execute(
        insert(task_checklist_items).values(
            id=uuid4(),
            task_id=task_id,
            title=payload.title,
            is_completed=False,
            sort_order=int(current_max or 0) + 1,
            created_by_user_id=current_user.id,
            completed_by_user_id=None,
            completed_at=None,
            created_at=now,
            updated_at=now,
        )
    )
    return await _task_response(connection, task_id, current_user)


async def update_task_checklist_item(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    item_id: UUID,
    payload: UpdateChecklistItemRequest,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id, edit=True)
    completed = await connection.scalar(
        select(task_checklist_items.c.is_completed)
        .where(
            task_checklist_items.c.id == item_id,
            task_checklist_items.c.task_id == task_id,
        ).with_for_update()
    )
    if completed is None:
        raise WorkspaceRepositoryError(404, "Checklist item was not found")
    if completed == payload.is_completed:
        # A retried check must not move yesterday's work into today's report.
        return await _task_response(connection, task_id, current_user)
    now = datetime.now(UTC)
    await connection.execute(
        update(task_checklist_items)
        .where(task_checklist_items.c.id == item_id)
        .values(
            is_completed=payload.is_completed,
            completed_by_user_id=current_user.id if payload.is_completed else None,
            completed_at=now if payload.is_completed else None,
            updated_at=now,
        )
    )
    return await _task_response(connection, task_id, current_user)


async def delete_task_checklist_item(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    item_id: UUID,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id, edit=True)
    await connection.execute(
        delete(task_checklist_items).where(
            task_checklist_items.c.id == item_id,
            task_checklist_items.c.task_id == task_id,
        )
    )
    return await _task_response(connection, task_id, current_user)


async def add_task_comment(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: CreateTaskCommentRequest,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id)
    now = datetime.now(UTC)
    await connection.execute(
        insert(task_comments).values(
            id=uuid4(),
            task_id=task_id,
            author_user_id=current_user.id,
            body=payload.body,
            created_at=now,
            edited_at=None,
        )
    )
    return await _task_response(connection, task_id, current_user)


async def toggle_task_comment_reaction(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    comment_id: UUID,
    emoji: str,
    reacted: bool,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id)
    comment_task_id = await connection.scalar(
        select(task_comments.c.task_id).where(task_comments.c.id == comment_id)
    )
    if comment_task_id != task_id:
        raise WorkspaceRepositoryError(404, "Task comment was not found")
    if emoji not in messenger_service.REACTION_EMOJIS:
        raise WorkspaceRepositoryError(422, "Unsupported reaction")
    conditions = (
        task_comment_reactions.c.comment_id == comment_id,
        task_comment_reactions.c.user_id == current_user.id,
        task_comment_reactions.c.emoji == emoji,
    )
    await connection.execute(delete(task_comment_reactions).where(*conditions))
    if reacted:
        await connection.execute(insert(task_comment_reactions).values(
            comment_id=comment_id,
            user_id=current_user.id,
            emoji=emoji,
            created_at=datetime.now(UTC),
        ))
    return await _task_response(connection, task_id, current_user)


async def _would_create_dependency_cycle(
    connection: AsyncConnection,
    task_id: UUID,
    depends_on_task_id: UUID,
) -> bool:
    rows = (
        await connection.execute(
            select(
                task_dependencies.c.task_id,
                task_dependencies.c.depends_on_task_id,
            ).where(task_dependencies.c.dependency_kind == "blocks")
        )
    ).all()
    graph: dict[UUID, list[UUID]] = {}
    for source, target in rows:
        graph.setdefault(source, []).append(target)
    pending = [depends_on_task_id]
    visited: set[UUID] = set()
    while pending:
        current = pending.pop()
        if current == task_id:
            return True
        if current in visited:
            continue
        visited.add(current)
        pending.extend(graph.get(current, []))
    return False


async def set_task_dependency(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: TaskDependencyRequest,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id, edit=True)
    try:
        depends_on_task_id = UUID(payload.depends_on_task_id)
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid dependency task identifier") from error
    if depends_on_task_id == task_id:
        raise WorkspaceRepositoryError(422, "A task cannot depend on itself")
    await _task_access_row(connection, current_user, depends_on_task_id)
    if payload.dependency_kind == "blocks" and await _would_create_dependency_cycle(
        connection, task_id, depends_on_task_id
    ):
        raise WorkspaceRepositoryError(409, "This dependency would create a cycle")
    await connection.execute(
        delete(task_dependencies).where(
            task_dependencies.c.task_id == task_id,
            task_dependencies.c.depends_on_task_id == depends_on_task_id,
        )
    )
    await connection.execute(
        insert(task_dependencies).values(
            task_id=task_id,
            depends_on_task_id=depends_on_task_id,
            dependency_kind=payload.dependency_kind,
            created_by_user_id=current_user.id,
            created_at=datetime.now(UTC),
        )
    )
    return await _task_response(connection, task_id, current_user)


async def remove_task_dependency(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    depends_on_task_id: UUID,
) -> TaskResponse:
    await _task_access_row(connection, current_user, task_id, edit=True)
    await connection.execute(
        delete(task_dependencies).where(
            task_dependencies.c.task_id == task_id,
            task_dependencies.c.depends_on_task_id == depends_on_task_id,
        )
    )
    return await _task_response(connection, task_id, current_user)


def _next_calendar_occurrence(
    value: datetime,
    config: Mapping[str, Any],
    timezone: str,
    *,
    include_current: bool = False,
) -> datetime:
    zone = ZoneInfo(timezone)
    aware_value = value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    local_value = aware_value.astimezone(zone)
    weekdays = {int(day) for day in config.get("weekdays", [])}
    month_days = {int(day) for day in config.get("monthDays", [])}
    rule = config.get("calendarRule")
    start_offset = 0 if include_current else 1
    for offset in range(start_offset, 366 * 8):
        candidate = local_value + timedelta(days=offset)
        matches = (rule == "weekdays" and candidate.weekday() in weekdays) or (
            rule == "month_days" and candidate.day in month_days
        )
        if matches:
            return candidate.astimezone(UTC)
    raise WorkspaceRepositoryError(422, "Calendar rule has no future occurrence")


def _advance_cycle_time(
    value: datetime,
    schedule_kind: str,
    interval: int,
    config: Mapping[str, Any] | None = None,
    timezone: str = "Asia/Tashkent",
) -> datetime:
    if schedule_kind == "daily":
        return value + timedelta(days=interval)
    if schedule_kind == "weekly":
        return value + timedelta(weeks=interval)
    if schedule_kind == "calendar":
        return _next_calendar_occurrence(value, config or {}, timezone)
    month_index = value.month - 1 + interval
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    day = min(value.day, monthrange(year, month)[1])
    return value.replace(year=year, month=month, day=day)


async def set_task_cycle(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    payload: TaskCycleRequest,
) -> TaskResponse:
    task_row = await _task_access_row(connection, current_user, task_id, edit=True)
    now = datetime.now(UTC)
    try:
        ZoneInfo(payload.timezone)
    except (KeyError, ValueError) as error:
        raise WorkspaceRepositoryError(422, "Unknown cycle timezone") from error
    schedule_config: dict[str, Any] = {
        "interval": payload.interval,
        "calendarRule": payload.calendar_rule,
        "weekdays": payload.weekdays,
        "monthDays": payload.month_days,
    }
    if payload.schedule_kind == "calendar":
        next_run_at = _next_calendar_occurrence(
            payload.next_run_at or now + timedelta(minutes=1),
            schedule_config,
            payload.timezone,
            include_current=True,
        )
    else:
        next_run_at = payload.next_run_at or _advance_cycle_time(
            now, payload.schedule_kind, payload.interval
        )
    cycle_id = task_row["cycle_id"] or uuid4()
    values = {
        "title": payload.title,
        "schedule_kind": payload.schedule_kind,
        "schedule_config": schedule_config,
        "timezone": payload.timezone,
        "next_run_at": next_run_at,
        "is_enabled": payload.is_enabled,
        "updated_at": now,
    }
    if task_row["cycle_id"] is None:
        await connection.execute(
            insert(task_cycles).values(
                id=cycle_id,
                created_by_user_id=current_user.id,
                created_at=now,
                **values,
            )
        )
        await connection.execute(
            update(tasks)
            .where(tasks.c.id == task_id)
            .values(cycle_id=cycle_id, cycle_occurrence_key="initial", updated_at=now)
        )
    else:
        await connection.execute(
            update(task_cycles).where(task_cycles.c.id == cycle_id).values(**values)
        )
    return await _task_response(connection, task_id, current_user)


async def materialize_due_task_cycles(
    connection: AsyncConnection,
    now: datetime | None = None,
) -> int:
    current_time = now or datetime.now(UTC)
    cycle_rows = (
        (
            await connection.execute(
                select(task_cycles)
                .where(
                    task_cycles.c.is_enabled.is_(True),
                    task_cycles.c.next_run_at.is_not(None),
                    task_cycles.c.next_run_at <= current_time,
                )
                .order_by(task_cycles.c.next_run_at)
                .with_for_update(skip_locked=True)
            )
        )
        .mappings()
        .all()
    )
    created = 0
    for cycle in cycle_rows:
        scheduled_at = cycle["next_run_at"]
        schedule_config = cycle["schedule_config"] or {}
        interval = int(schedule_config.get("interval", 1))
        next_run_at = _advance_cycle_time(
            scheduled_at,
            cycle["schedule_kind"],
            interval,
            schedule_config,
            cycle["timezone"],
        )
        template = (
            (
                await connection.execute(
                    select(tasks)
                    .where(tasks.c.cycle_id == cycle["id"])
                    .order_by(tasks.c.created_at.desc())
                    .limit(1)
                )
            )
            .mappings()
            .first()
        )
        occurrence_key = scheduled_at.isoformat()
        exists = await connection.scalar(
            select(func.count())
            .select_from(tasks)
            .where(
                tasks.c.cycle_id == cycle["id"],
                tasks.c.cycle_occurrence_key == occurrence_key,
            )
        )
        if template is not None and not exists:
            task_id = uuid4()
            duration = (
                template["due_at"] - template["starts_at"]
                if template["due_at"] is not None and template["starts_at"] is not None
                else None
            )
            await connection.execute(
                insert(tasks).values(
                    id=task_id,
                    title=cycle["title"],
                    description=template["description"],
                    status="new",
                    priority=template["priority"],
                    author_user_id=cycle["created_by_user_id"],
                    primary_assignee_user_id=template["primary_assignee_user_id"],
                    cycle_id=cycle["id"],
                    cycle_occurrence_key=occurrence_key,
                    project_key=template["project_key"],
                    project_hub_project_id=template["project_hub_project_id"],
                    starts_at=scheduled_at,
                    due_at=scheduled_at + duration if duration is not None else None,
                    result_text=None,
                    source_message_id=None,
                    created_at=current_time,
                    updated_at=current_time,
                )
            )
            generated_due_at = scheduled_at + duration if duration is not None else None
            participant_rows = (
                (
                    await connection.execute(
                        select(task_participants).where(
                            task_participants.c.task_id == template["id"]
                        )
                    )
                )
                .mappings()
                .all()
            )
            if participant_rows:
                await connection.execute(
                    insert(task_participants),
                    [
                        {
                            "task_id": task_id,
                            "user_id": row["user_id"],
                            "participant_role": row["participant_role"],
                        }
                        for row in participant_rows
                    ],
                )
            await record_task_event(
                connection,
                task_id=task_id,
                event_type="task_created",
                occurred_at=current_time,
                actor_user_id=cycle["created_by_user_id"],
                assignee_user_id=template["primary_assignee_user_id"],
                due_at=generated_due_at,
                new_value={
                    "status": "new",
                    "assigneeId": str(template["primary_assignee_user_id"]),
                    "dueAt": generated_due_at.isoformat() if generated_due_at else None,
                    "source": "task_cycle",
                },
                metadata={"executorIds": [
                    str(user_id) for user_id in await _task_executor_ids(
                        connection, task_id, template["primary_assignee_user_id"]
                    )
                ]},
            )
            checklist_rows = (
                (
                    await connection.execute(
                        select(task_checklist_items).where(
                            task_checklist_items.c.task_id == template["id"]
                        )
                    )
                )
                .mappings()
                .all()
            )
            if checklist_rows:
                await connection.execute(
                    insert(task_checklist_items),
                    [
                        {
                            "id": uuid4(),
                            "task_id": task_id,
                            "title": row["title"],
                            "is_completed": False,
                            "sort_order": row["sort_order"],
                            "created_by_user_id": cycle["created_by_user_id"],
                            "completed_by_user_id": None,
                            "completed_at": None,
                            "created_at": current_time,
                            "updated_at": current_time,
                        }
                        for row in checklist_rows
                    ],
                )
            await _sync_task_chat(
                connection,
                task_id=task_id,
                title=cycle["title"],
                description=template["description"],
                author_user_id=cycle["created_by_user_id"],
                assignee_user_id=template["primary_assignee_user_id"],
                occurred_at=current_time,
            )
            from .telegram_notification_events import queue_task

            await queue_task(connection, task_id)
            created += 1
        await connection.execute(
            update(task_cycles)
            .where(task_cycles.c.id == cycle["id"])
            .values(next_run_at=next_run_at, updated_at=current_time)
        )
    return created


def _validate_graph(payload: SaveWorkflowRequest) -> None:
    node_ids = [node.id for node in payload.nodes]
    if len(node_ids) != len(set(node_ids)):
        raise WorkspaceRepositoryError(422, "Workflow node identifiers must be unique")
    starts = [node.id for node in payload.nodes if node.kind == "start"]
    ends = [node.id for node in payload.nodes if node.kind == "end"]
    if len(starts) != 1 or not ends:
        raise WorkspaceRepositoryError(422, "Workflow needs exactly one start and at least one end")
    node_set = set(node_ids)
    if any(edge.source not in node_set or edge.target not in node_set for edge in payload.edges):
        raise WorkspaceRepositoryError(422, "Every workflow edge must reference existing nodes")
    routes = [(edge.source, edge.outcome, edge.sort_order) for edge in payload.edges]
    if len(routes) != len(set(routes)):
        raise WorkspaceRepositoryError(
            422,
            "Outgoing workflow routes must have unique sort order per outcome",
        )
    adjacency: dict[str, list[str]] = {node_id: [] for node_id in node_ids}
    for edge in payload.edges:
        adjacency[edge.source].append(edge.target)
    reachable: set[str] = set()
    pending = [starts[0]]
    while pending:
        node_id = pending.pop()
        if node_id in reachable:
            continue
        reachable.add(node_id)
        pending.extend(adjacency[node_id])
    if reachable != node_set:
        raise WorkspaceRepositoryError(422, "Every workflow node must be reachable from start")


async def save_workflow(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    template_id: UUID,
    payload: SaveWorkflowRequest,
) -> WorkflowResponse:
    if current_user.role not in {"admin", "superadmin"}:
        raise WorkspaceRepositoryError(403, "Only administrators can edit workflows")
    _validate_graph(payload)
    template = (
        (
            await connection.execute(
                select(approval_templates)
                .where(approval_templates.c.id == template_id)
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if template is None:
        raise WorkspaceRepositoryError(404, "Workflow was not found")
    if template["status"] != "draft":
        raise WorkspaceRepositoryError(409, "Published workflow versions cannot be edited")
    referenced = await connection.scalar(
        select(func.count())
        .select_from(approval_requests)
        .where(approval_requests.c.template_id == template_id)
    )
    if referenced:
        raise WorkspaceRepositoryError(409, "A workflow used by requests cannot be edited")
    await connection.execute(
        delete(approval_edges).where(approval_edges.c.template_id == template_id)
    )
    await connection.execute(
        delete(approval_nodes).where(approval_nodes.c.template_id == template_id)
    )
    await connection.execute(
        insert(approval_nodes),
        [
            {
                "id": uuid4(),
                "template_id": template_id,
                "node_key": node.id,
                "kind": node.kind,
                "title": node.label,
                "config": {**node.config, "detail": node.detail},
                "position_x": node.position_x,
                "position_y": node.position_y,
            }
            for node in payload.nodes
        ],
    )
    await connection.execute(
        insert(approval_edges),
        [
            {
                "id": uuid4(),
                "template_id": template_id,
                "source_node_key": edge.source,
                "target_node_key": edge.target,
                "outcome": edge.outcome,
                "label": edge.label,
                "condition": edge.condition,
                "sort_order": edge.sort_order,
            }
            for edge in payload.edges
        ],
    )
    return await _workflow_response(connection, template)


async def publish_workflow(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    template_id: UUID,
) -> WorkflowResponse:
    if current_user.role not in {"admin", "superadmin"}:
        raise WorkspaceRepositoryError(403, "Only administrators can publish workflows")
    template = (
        (
            await connection.execute(
                select(approval_templates)
                .where(approval_templates.c.id == template_id)
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if template is None:
        raise WorkspaceRepositoryError(404, "Workflow was not found")
    if template["status"] != "draft":
        raise WorkspaceRepositoryError(409, "Only a draft workflow can be published")
    referenced = await connection.scalar(
        select(func.count())
        .select_from(approval_requests)
        .where(approval_requests.c.template_id == template_id)
    )
    if referenced:
        raise WorkspaceRepositoryError(409, "A workflow used by requests cannot be published")

    node_rows = (
        (
            await connection.execute(
                select(approval_nodes).where(approval_nodes.c.template_id == template_id)
            )
        )
        .mappings()
        .all()
    )
    edge_rows = (
        (
            await connection.execute(
                select(approval_edges).where(approval_edges.c.template_id == template_id)
            )
        )
        .mappings()
        .all()
    )
    _validate_graph(
        SaveWorkflowRequest(
            nodes=[
                WorkflowNodeResponse(
                    id=row["node_key"],
                    kind=row["kind"],
                    label=row["title"],
                    detail=str((row["config"] or {}).get("detail", "")),
                    position_x=row["position_x"],
                    position_y=row["position_y"],
                    config=row["config"] or {},
                )
                for row in node_rows
            ],
            edges=[
                WorkflowEdgeResponse(
                    id=str(row["id"]),
                    source=row["source_node_key"],
                    target=row["target_node_key"],
                    outcome=row["outcome"],
                    label=row["label"],
                    condition=row["condition"] or {},
                    sort_order=row["sort_order"],
                )
                for row in edge_rows
            ],
        )
    )
    if template["template_key"] == "trip":
        route_nodes = {row["node_key"]: row for row in node_rows}
        deputy_node = route_nodes.get("deputy_approval")
        chair_node = route_nodes.get("manager_approval")
        if deputy_node is None or deputy_node["kind"] != "approval" or (
            chair_node is None or chair_node["kind"] != "approval"
        ):
            raise WorkspaceRepositoryError(
                422, "Маршрут поездок должен содержать этапы заместителя и председателя",
            )
        deputy_config = deputy_node["config"] or {}
        if deputy_config.get("approverUserId") and deputy_config.get("approverPositionId"):
            raise WorkspaceRepositoryError(422, "Выберите сотрудника или должность, но не оба")  # noqa: RUF001
        if deputy_config.get("approverUserId"):
            try:
                selected_user_id = UUID(str(deputy_config["approverUserId"]))
            except ValueError as error:
                raise WorkspaceRepositoryError(422, "Некорректный сотрудник маршрута") from error
            active_user_id = await connection.scalar(select(users.c.id).where(
                users.c.id == selected_user_id, users.c.status == "active",
            ))
            if active_user_id is None:
                raise WorkspaceRepositoryError(422, "Согласующий сотрудник неактивен")
        elif deputy_config.get("approverPositionId"):
            try:
                selected_position_id = UUID(str(deputy_config["approverPositionId"]))
            except ValueError as error:
                raise WorkspaceRepositoryError(422, "Некорректная должность маршрута") from error
            active_holders = (await connection.execute(
                select(users.c.id).join(positions, users.c.position_id == positions.c.id)
                .where(
                    users.c.status == "active", positions.c.is_active.is_(True),
                    positions.c.id == selected_position_id,
                ).limit(2)
            )).scalars().all()
            if len(active_holders) != 1:
                raise WorkspaceRepositoryError(
                    422, "Для должности согласующего нужен один активный сотрудник",
                )
    now = datetime.now(UTC)
    await connection.execute(
        update(approval_templates)
        .where(
            approval_templates.c.template_key == template["template_key"],
            approval_templates.c.status == "published",
        )
        .values(status="archived")
    )
    await connection.execute(
        update(approval_templates)
        .where(approval_templates.c.id == template_id)
        .values(status="published", published_at=now)
    )

    next_version = (
        int(
            await connection.scalar(
                select(func.max(approval_templates.c.version)).where(
                    approval_templates.c.template_key == template["template_key"]
                )
            )
            or template["version"]
        )
        + 1
    )
    draft_id = uuid4()
    draft_values = {
        "id": draft_id,
        "template_key": template["template_key"],
        "name": template["name"],
        "request_kind": template["request_kind"],
        "version": next_version,
        "status": "draft",
        "form_schema": template["form_schema"] or {},
        "created_by_user_id": current_user.id,
        "created_at": now,
        "published_at": None,
    }
    await connection.execute(insert(approval_templates).values(**draft_values))
    if node_rows:
        await connection.execute(
            insert(approval_nodes),
            [
                {
                    "id": uuid4(),
                    "template_id": draft_id,
                    "node_key": row["node_key"],
                    "kind": row["kind"],
                    "title": row["title"],
                    "config": row["config"] or {},
                    "position_x": row["position_x"],
                    "position_y": row["position_y"],
                }
                for row in node_rows
            ],
        )
    if edge_rows:
        await connection.execute(
            insert(approval_edges),
            [
                {
                    "id": uuid4(),
                    "template_id": draft_id,
                    "source_node_key": row["source_node_key"],
                    "target_node_key": row["target_node_key"],
                    "outcome": row["outcome"],
                    "label": row["label"],
                    "condition": row["condition"] or {},
                    "sort_order": row["sort_order"],
                }
                for row in edge_rows
            ],
        )
    return await _workflow_response(connection, draft_values)


PAYMENT_DETAIL_FIELDS = {
    "budget_article_id",
    "budget_article_title",
    "transfer_type",
    "project_name",
    "project_code",
    "project_id",
    "workstream_id",
    "project_item_id",
    "calendar_event_id",
    "source_account",
    "destination_account",
    "request_priority",
    "deadline",
    "comment",
    "trip_purpose",
    "trip_start_date",
    "trip_end_date",
    "employee_ids",
    "payment_purpose",
    "payment_reason",
    "responsible_user_id",
}


def _payment_payload(model: CreateApprovalRequest | UpdateApprovalRequest) -> dict[str, Any]:
    return model.model_dump(mode="json", include=PAYMENT_DETAIL_FIELDS)


async def _validated_payment_project_names(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    project_id: str | None,
    workstream_id: str | None,
    item_id: str | None,
    *,
    retaining_link: bool = False,
) -> tuple[str, str]:
    # Imported on demand: project_hub_service also uses the payment repository.
    from .project_hub_service import validate_payment_project_link

    return await validate_payment_project_link(
        connection, current_user, project_id, workstream_id, item_id,
        retaining_link=retaining_link,
    )


async def _payment_route_variant_payload(
    connection: AsyncConnection,
    template_id: UUID,
    project_id: str | None,
    project_name: str,
) -> dict[str, Any]:
    if project_id:
        configured = await connection.scalar(
            select(project_hub_projects.c.payment_approver_user_ids)
            .where(project_hub_projects.c.id == UUID(project_id))
            .with_for_update(read=True)
        )
        if configured is not None:
            node = await connection.scalar(select(approval_nodes.c.node_key).where(
                approval_nodes.c.template_id == template_id,
                approval_nodes.c.node_key == PAYMENT_DEPUTY_APPROVAL_NODE,
                approval_nodes.c.kind == "approval",
            ))
            if node is None:
                raise WorkspaceRepositoryError(409, "Маршрут не содержит этап заместителей")
            candidates = (await connection.execute(select(
                users.c.id, users.c.full_name, users.c.job_title,
            ).where(users.c.id.in_([UUID(value) for value in configured]),
                    users.c.status == "active"))).mappings().all() if configured else []
            by_id = {str(person["id"]): person for person in candidates}
            if len(by_id) != len(configured) or not all(
                is_payment_deputy(person["job_title"]) for person in candidates
            ):
                raise WorkspaceRepositoryError(
                    409, "Проверьте активных заместителей в маршруте оплаты проекта",
                )
            return {ROUTE_ACTORS: [
                {"user_id": value, "name": by_id[value]["full_name"]} for value in configured
            ]}
    if not project_id or project_name.strip().casefold() != "субсидия":
        return {}
    subsidy_node = await connection.scalar(
        select(approval_nodes.c.node_key).where(
            approval_nodes.c.template_id == template_id,
            approval_nodes.c.node_key == PAYMENT_DEPUTY_APPROVAL_NODE,
            approval_nodes.c.kind == "approval",
        )
    )
    if subsidy_node is None:
        raise WorkspaceRepositoryError(
            409, "В опубликованном маршруте нет этапа для Субсидии"  # noqa: RUF001
        )
    candidates = (
        (await connection.execute(
            select(users.c.id, users.c.username, users.c.full_name)
            .where(users.c.status == "active")
        )).mappings().all()
    )
    askar_ids = {
        row["id"] for row in candidates
        if str(row["username"] or "").casefold() == "askar_mamatxanov"
        or named_responsible(str(row["full_name"] or "")) == "askar"
    }
    if len(askar_ids) != 1:
        raise WorkspaceRepositoryError(
            409, "Нужен один активный аккаунт Аскара Маматханова для согласования Субсидии"
        )
    return {
        "payment_route_variant": SUBSIDY_ROUTE_VARIANT,
        "subsidy_approver_user_id": str(askar_ids.pop()),
    }


async def _validate_request_people(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    responsible_user_id: str | None,
    employee_ids: Sequence[str],
) -> tuple[UUID, list[str]]:
    responsible_id = (
        await _active_user_id(connection, responsible_user_id)
        if responsible_user_id
        else current_user.id
    )
    validated_employees: list[str] = []
    for value in dict.fromkeys(employee_ids):
        validated_employees.append(str(await _active_user_id(connection, value)))
    return responsible_id, validated_employees


async def _can_create_payment_request(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    template_id: UUID,
) -> bool:
    if current_user.role == "superadmin":
        return True
    start_config = await connection.scalar(
        select(approval_nodes.c.config).where(
            approval_nodes.c.template_id == template_id,
            approval_nodes.c.kind == "start",
        )
    )
    creator_position_ids = (start_config or {}).get("creatorPositionIds")
    if not isinstance(creator_position_ids, list):
        return True
    position_id = str(current_user.position_id) if current_user.position_id else None
    return position_id is not None and position_id in {str(value) for value in creator_position_ids}


async def _validated_payment_event_id(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    event_id: str | None,
    payment_purpose: str | None,
    project_id: str | None,
    workstream_id: str | None,
    project_item_id: str | None,
    *,
    retaining_existing: bool = False,
) -> UUID | None:
    if payment_purpose == "Мероприятия" and not event_id:
        raise WorkspaceRepositoryError(
            422, "Select a calendar meeting or event for event payments"
        )
    if not event_id:
        return None
    try:
        event_uuid = UUID(event_id)
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid calendar event identifier") from error
    event = (
        (
            await connection.execute(
                select(calendar_events).where(calendar_events.c.id == event_uuid)
            )
        )
        .mappings()
        .first()
    )
    if event is None:
        raise WorkspaceRepositoryError(422, "Calendar event was not found")
    if retaining_existing:
        return event_uuid
    if event["status"] != "scheduled":
        raise WorkspaceRepositoryError(409, "A cancelled calendar event cannot receive a payment")
    if payment_purpose == "Мероприятия" and event["event_type"] not in {"meeting", "general"}:
        raise WorkspaceRepositoryError(422, "Select a meeting or event from the calendar")
    if event["organizer_user_id"] != current_user.id and not _is_privileged(current_user):
        raise WorkspaceRepositoryError(403, "Only the organiser can add payments to this event")
    if event["project_id"] and (
        project_id != str(event["project_id"])
        or workstream_id != str(event["workstream_id"])
        or (project_item_id and project_item_id != str(event["project_item_id"]))
    ):
        raise WorkspaceRepositoryError(
            422, "Payment project link does not match the selected calendar event"
        )
    return event_uuid


async def create_approval_request(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    payload: CreateApprovalRequest,
    *,
    request_id: UUID | None = None,
    submission_hash: str | None = None,
) -> ApprovalRequestResponse:
    template = await _published_payment_template(connection)
    if not await _can_create_payment_request(connection, current_user, template["id"]):
        raise WorkspaceRepositoryError(
            403,
            "This position cannot create payment requests",
        )
    try:
        source_task_id = UUID(payload.source_task_id) if payload.source_task_id else None
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid linked object identifier") from error
    if source_task_id is not None:
        try:
            await _task_access_row(connection, current_user, source_task_id)
        except WorkspaceRepositoryError as error:
            raise WorkspaceRepositoryError(422, "Source task is not accessible") from error
    calendar_event_id = await _validated_payment_event_id(
        connection, current_user, payload.calendar_event_id, payload.payment_purpose,
        payload.project_id, payload.workstream_id, payload.project_item_id,
    )
    responsible_id, employee_ids = await _validate_request_people(
        connection,
        current_user,
        payload.responsible_user_id,
        payload.employee_ids,
    )
    project_name, project_code = await _validated_payment_project_names(
        connection, current_user, payload.project_id, payload.workstream_id,
        payload.project_item_id,
    )
    route_variant_payload = await _payment_route_variant_payload(
        connection, template["id"], payload.project_id, project_name,
    )
    from .project_budget_service import validate_article_link

    article_title = await validate_article_link(
        connection, payload.budget_article_id, payload.project_id,
    )
    request_id = request_id or uuid4()
    now = datetime.now(UTC)
    number = str(int(now.timestamp() * 1000))[-6:]
    request_payload = {
        **_payment_payload(payload),
        "budget_article_title": article_title,
        **({"project_name": project_name, "project_code": project_code}
           if payload.project_id else {}),
        "amount": payload.amount,
        "currency": payload.currency.upper(),
        "purpose": payload.purpose,
        "number": number,
        "responsible_user_id": str(responsible_id),
        "employee_ids": employee_ids,
        **route_variant_payload,
    }
    targets = await _resolve_workflow_targets(
        connection,
        template["id"],
        "start",
        "submit",
        request_payload,
    )
    active_node_keys = [key for key, kind in targets if kind != "end"]
    if not active_node_keys:
        raise WorkspaceRepositoryError(409, "Workflow start is not connected")
    values = {
        "id": request_id,
        "template_id": template["id"],
        "requester_user_id": current_user.id,
        "responsible_user_id": responsible_id,
        "title": payload.title.strip(),
        "payload": request_payload,
        "status": "running",
        "active_node_keys": active_node_keys,
        "actor_overrides": {},
        "source_task_id": source_task_id,
        "calendar_event_id": calendar_event_id,
        "current_version": 1,
        "created_at": now,
        "updated_at": now,
        "finished_at": None,
    }
    await connection.execute(insert(approval_requests).values(**values))
    version_values = {
        "id": uuid4(),
        "request_id": request_id,
        "version": 1,
        "title": values["title"],
        "payload": {
            **request_payload,
            **({"_submission_hash": submission_hash} if submission_hash is not None else {}),
        },
        "attachment_ids": [],
        "edited_by_user_id": current_user.id,
        "change_reason": "initial",
        "change_comment": None,
        "created_at": now,
    }
    await connection.execute(insert(approval_request_versions).values(**version_values))
    from .telegram_notification_events import queue_payment

    await queue_payment(connection, request_id)
    return await _request_response(connection, request_id, current_user)


async def _attachment_ids_for_request(
    connection: AsyncConnection,
    request_id: UUID,
) -> list[str]:
    values = (
        (
            await connection.execute(
                select(attachments.c.id)
                .where(
                    attachments.c.owner_type == "approval_request",
                    attachments.c.owner_id == request_id,
                )
                .order_by(attachments.c.created_at)
            )
        )
        .scalars()
        .all()
    )
    return [str(value) for value in values]


async def _append_request_version(
    connection: AsyncConnection,
    request_row: Record,
    editor_id: UUID,
    *,
    title: str,
    payload: Mapping[str, Any],
    change_reason: str,
    change_comment: str | None,
) -> int:
    request_id = request_row["id"]
    next_version = int(request_row.get("current_version", 1)) + 1
    now = datetime.now(UTC)
    await connection.execute(
        insert(approval_request_versions).values(
            id=uuid4(),
            request_id=request_id,
            version=next_version,
            title=title,
            payload=dict(payload),
            attachment_ids=await _attachment_ids_for_request(connection, request_id),
            edited_by_user_id=editor_id,
            change_reason=change_reason,
            change_comment=change_comment,
            created_at=now,
        )
    )
    await connection.execute(
        update(approval_requests)
        .where(approval_requests.c.id == request_id)
        .values(current_version=next_version, updated_at=now)
    )
    return next_version


async def update_approval_request(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_id: UUID,
    payload: UpdateApprovalRequest,
) -> ApprovalRequestResponse:
    row = (
        (
            await connection.execute(
                select(approval_requests)
                .where(approval_requests.c.id == request_id)
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None or not await _visible_approval_requests(connection, current_user, [row]):
        raise WorkspaceRepositoryError(404, "Request was not found")
    if row["status"] not in {"running", "needs_revision"}:
        raise WorkspaceRepositoryError(409, "Only an active request can be edited")
    can_revise = (
        current_user.role == "superadmin"
        or row["requester_user_id"] == current_user.id
        or (
            row["status"] == "needs_revision"
            and any(
                [
                    await _can_act_on_node(connection, current_user, row, node_key)
                    for node_key in row["active_node_keys"] or []
                ]
            )
        )
    )
    if not can_revise:
        raise WorkspaceRepositoryError(403, "This user cannot edit this request")
    if row["status"] == "running" and not (payload.change_comment or "").strip():
        raise WorkspaceRepositoryError(422, "Explain why the active request is being changed")

    from .project_budget_service import ensure_unbooked, validate_article_link

    await ensure_unbooked(connection, request_id)

    responsible_id, employee_ids = await _validate_request_people(
        connection,
        current_user,
        payload.responsible_user_id or str(row["responsible_user_id"]),
        payload.employee_ids,
    )
    submitted_details = _payment_payload(payload)
    if "project_id" not in payload.model_fields_set:
        for field in ("project_id", "workstream_id", "project_item_id"):
            submitted_details[field] = (row["payload"] or {}).get(field)
    project_id = submitted_details["project_id"]
    if "budget_article_id" not in payload.model_fields_set:
        submitted_details["budget_article_id"] = (
            (row["payload"] or {}).get("budget_article_id")
            if project_id == (row["payload"] or {}).get("project_id") else None
        )
    previous_details = row["payload"] or {}
    if "calendar_event_id" not in payload.model_fields_set:
        submitted_details["calendar_event_id"] = (
            str(row["calendar_event_id"]) if row["calendar_event_id"] else None
        )
    retaining_link = all(
        submitted_details[field] == previous_details.get(field)
        for field in ("project_id", "workstream_id", "project_item_id")
    )
    project_name, project_code = await _validated_payment_project_names(
        connection, current_user, project_id, submitted_details["workstream_id"],
        submitted_details["project_item_id"],
        retaining_link=retaining_link,
    )
    if project_id:
        submitted_details.update(project_name=project_name, project_code=project_code)
    submitted_details["budget_article_title"] = await validate_article_link(
        connection, submitted_details["budget_article_id"], project_id,
    )
    previous_route_payload = row["payload"] or {}
    # Once submitted, route identity is immutable even after a project change or resubmission.
    route_variant_payload = {
        key: previous_route_payload[key]
        for key in ("payment_route_variant", "subsidy_approver_user_id", ROUTE_ACTORS)
        if key in previous_route_payload
    }
    calendar_event_id = await _validated_payment_event_id(
        connection, current_user, submitted_details["calendar_event_id"],
        submitted_details["payment_purpose"], project_id,
        submitted_details["workstream_id"], submitted_details["project_item_id"],
        retaining_existing=(
            retaining_link
            and submitted_details["calendar_event_id"]
            == (str(row["calendar_event_id"]) if row["calendar_event_id"] else None)
            and submitted_details["payment_purpose"] == previous_details.get("payment_purpose")
        ),
    )
    updated_payload = {
        **(row["payload"] or {}),
        **submitted_details,
        "amount": payload.amount,
        "currency": payload.currency.upper(),
        "purpose": payload.purpose,
        "responsible_user_id": str(responsible_id),
        "employee_ids": employee_ids,
    }
    for key in ("payment_route_variant", "subsidy_approver_user_id", ROUTE_ACTORS):
        updated_payload.pop(key, None)
    updated_payload.update(route_variant_payload)
    title = payload.title.strip()
    next_version = await _append_request_version(
        connection,
        row,
        current_user.id,
        title=title,
        payload=updated_payload,
        change_reason="correction",
        change_comment=payload.change_comment,
    )
    await connection.execute(
        update(approval_requests)
        .where(approval_requests.c.id == request_id)
        .values(
            title=title,
            payload=updated_payload,
            responsible_user_id=responsible_id,
            calendar_event_id=calendar_event_id,
            current_version=next_version,
        )
    )
    await connection.execute(insert(approval_actions).values(
        id=uuid4(), request_id=request_id,
        node_key=(row["active_node_keys"] or ["start"])[0],
        actor_user_id=current_user.id, delegated_to_user_id=None,
        action="edit", comment=(payload.change_comment or "").strip() or None,
        created_at=datetime.now(UTC),
    ))
    from .telegram_notification_events import queue_payment

    await queue_payment(connection, request_id)
    return await _request_response(connection, request_id, current_user)


async def delete_approval_request(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_id: UUID,
) -> None:
    """Permanently remove a payment request; only administrators may do so."""
    if current_user.role not in {"admin", "superadmin"}:
        raise WorkspaceRepositoryError(403, "Only administrators can delete payment requests")
    row = (
        (
            await connection.execute(
                select(approval_requests)
                .where(approval_requests.c.id == request_id)
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Request was not found")

    from .project_budget_service import ensure_unbooked

    await ensure_unbooked(connection, request_id)

    # Keep recorded expenses immutable rather than cascading financial history.
    # Request history and deadline/action rows cascade from approval_requests. The
    # attachment table intentionally has a polymorphic owner, so clean its rows
    # explicitly to avoid leaving metadata that points at a deleted request.
    await connection.execute(
        delete(attachments).where(
            attachments.c.owner_type == "approval_request",
            attachments.c.owner_id == request_id,
        )
    )
    await connection.execute(delete(approval_requests).where(approval_requests.c.id == request_id))
    await connection.execute(
        insert(audit_events).values(
            id=uuid4(),
            actor_user_id=current_user.id,
            action="approval_request.deleted",
            target_type="approval_request",
            target_id=request_id,
            details={"number": (row["payload"] or {}).get("number"), "title": row["title"]},
            created_at=datetime.now(UTC),
        )
    )


async def validate_attachment_owner(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    owner_type: AttachmentOwnerType,
    owner_id: UUID,
    *,
    write: bool,
) -> None:
    if owner_type == "grant":
        from .grant_service import access_grant, allowed_actions

        await ensure_module_action(connection, current_user, "grants", "edit" if write else "view")
        grant = await access_grant(connection, current_user, owner_id, lock=write)
        if write and "upload" not in allowed_actions(grant, current_user):
            raise WorkspaceRepositoryError(403, "Вложения этой заявки доступны только для чтения")
        return
    if owner_type == "message":
        chat_id = await connection.scalar(
            select(messages.c.chat_id).where(messages.c.id == owner_id)
        )
        if chat_id is None:
            raise WorkspaceRepositoryError(404, "Message was not found")
        _, member = await messenger_service.chat_access(
            connection, current_user, chat_id, lock=write,
        )
        if write:
            permissions = messenger_service.member_permissions(member)
            if not permissions.send_messages or not permissions.upload_files:
                raise WorkspaceRepositoryError(403, "Нет права отправлять файлы в этой группе")
        # Leadership can read managed chats without a physical membership row.
        statement = select(messages.c.id).where(
            messages.c.id == owner_id,
            messages.c.chat_id == chat_id,
            messages.c.deleted_at.is_(None),
            messages.c.system_kind.is_(None),
            messenger_service.message_access_filter(member, current_user.id),
        )
        if write:
            statement = statement.join(
                chat_members, chat_members.c.chat_id == messages.c.chat_id,
            ).where(
                chat_members.c.user_id == current_user.id,
                messages.c.author_user_id == current_user.id,
            )
        if await connection.scalar(statement) is None:
            raise WorkspaceRepositoryError(404, "Message was not found")
        return

    if owner_type == "task":
        await _task_access_row(connection, current_user, owner_id, edit=write)
        return

    if owner_type == "project_funding_request":
        row = (
            (
                await connection.execute(
                    select(project_hub_requests, project_hub_projects.c.manager_user_id)
                    .join(
                        project_hub_projects,
                        project_hub_projects.c.id == project_hub_requests.c.project_id,
                    )
                    .where(project_hub_requests.c.id == owner_id)
                )
            ).mappings().first()
        )
        visible = row is not None and (
            (row["status"] == "draft" and row["requester_user_id"] == current_user.id)
            or (
                row["status"] != "draft"
                and (
                    current_user.role in {"admin", "superadmin"}
                    or current_user.id in {row["manager_user_id"], row["requester_user_id"]}
                    or str(current_user.id) in row["approver_ids"]
                )
            )
        )
        writable = (
            row is not None
            and row["status"] in {"draft", "pending"}
            and row["requester_user_id"] == current_user.id
        )
        if not visible or (write and not writable):
            raise WorkspaceRepositoryError(404, "Project request was not found")
        return

    if owner_type == "absence":
        absence = (
            (
                await connection.execute(
                    select(absence_requests).where(absence_requests.c.id == owner_id)
                )
            )
            .mappings()
            .first()
        )
        if absence is None:
            raise WorkspaceRepositoryError(404, "Больничный документ не найден")
        allowed = (
            current_user.role in {"admin", "superadmin"}
            or absence["requester_user_id"] == current_user.id
        )
        writable = (
            allowed
            and absence["requester_user_id"] == current_user.id
            and absence["kind"] == "sick_leave"
        )
        if not allowed or (write and not writable):
            raise WorkspaceRepositoryError(404, "Больничный документ не найден")
        return

    if owner_type == "ai_referent_letter":
        query = select(ai_referent_letters).where(ai_referent_letters.c.id == owner_id)
        if write:
            query = query.with_for_update()
        letter = (
            (
                await connection.execute(
                    query
                )
            )
            .mappings()
            .first()
        )
        if letter is None:
            raise WorkspaceRepositoryError(404, "Исходящее письмо не найдено")
        module_access = await module_permissions_for_user(connection, current_user)
        accessible = (
            module_access.get("ai_referent", {}).get("view", False)
            and may_view_letter(
                letter,
                current_user,
                may_operate=module_access.get("ai_referent", {}).get("admin", False),
            )
        )
        writable = (
            module_access.get("ai_referent", {}).get("edit", False)
            and letter["status"] in {"draft", "needs_revision"}
            and letter["created_by_user_id"] == current_user.id
        )
        if letter["status"] == "operator_revision":
            writable = bool(module_access.get("ai_referent", {}).get("admin", False))
        if not accessible or (write and not writable):
            raise WorkspaceRepositoryError(404, "Исходящее письмо не найдено")
        return

    row = (
        (
            await connection.execute(
                select(approval_requests).where(approval_requests.c.id == owner_id)
            )
        )
        .mappings()
        .first()
    )
    assigned_actor = False
    if row is not None and write:
        assigned_actor = any(
            [
                await _can_act_on_node(connection, current_user, row, node_key)
                for node_key in row["active_node_keys"] or []
            ]
        )
    accessible = row is not None and bool(
        await _visible_approval_requests(connection, current_user, [row])
    )
    writable = (
        row is not None
        and row["status"] in {"running", "needs_revision"}
        and (
            current_user.role == "superadmin"
            or row["requester_user_id"] == current_user.id
            or (row["status"] == "needs_revision" and assigned_actor)
        )
    )
    if not accessible or (write and not writable):
        raise WorkspaceRepositoryError(404, "Approval request was not found")


async def create_attachment(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    owner_type: AttachmentOwnerType,
    owner_id: UUID,
    *,
    file_name: str,
    content_type: str,
    byte_size: int,
    sha256: str,
    storage_key: str,
    document_role: str = "general",
    media_kind: str = "file",
    media_duration_ms: int | None = None,
    media_codec: str | None = None,
    image_width: int | None = None,
    image_height: int | None = None,
) -> AttachmentResponse:
    await validate_attachment_owner(connection, current_user, owner_type, owner_id, write=True)
    if owner_type == "ai_referent_letter":
        if document_role == "primary" and file_name.lower().endswith(".docx"):
            from .ai_referent_preflight import ensure_check

            workflow_kind = await connection.scalar(
                select(ai_referent_letters.c.workflow_kind).where(
                    ai_referent_letters.c.id == owner_id
                )
            )
            await ensure_check(
                connection,
                current_user.id,
                sha256,
                str(workflow_kind),
                file_name,
                storage_key,
                restart_failed=True,
            )
        existing = (await connection.execute(select(attachments).where(
            attachments.c.owner_type == owner_type,
            attachments.c.owner_id == owner_id,
            attachments.c.sha256 == sha256,
            attachments.c.file_name == file_name,
            attachments.c.document_role == document_role,
        ))).mappings().first()
        if existing is not None:
            return _attachment(existing)
        if document_role == "primary":
            # Keep earlier versions downloadable, but never sign a superseded document.
            await connection.execute(
                update(attachments)
                .where(
                    attachments.c.owner_type == owner_type,
                    attachments.c.owner_id == owner_id,
                    attachments.c.document_role == "primary",
                )
                .values(document_role="general")
            )
    now = datetime.now(UTC)
    values = {
        "id": uuid4(),
        "owner_type": owner_type,
        "owner_id": owner_id,
        "file_name": file_name,
        "content_type": content_type,
        "byte_size": byte_size,
        "sha256": sha256,
        "storage_key": storage_key,
        "uploaded_by_user_id": current_user.id,
        "document_role": document_role,
        "media_kind": media_kind,
        "media_duration_ms": media_duration_ms,
        "media_codec": media_codec,
        "image_width": image_width,
        "image_height": image_height,
        "created_at": now,
    }
    await connection.execute(insert(attachments).values(**values))
    if owner_type == "grant":
        from .grant_service import record_attachment

        await record_attachment(connection, current_user, owner_id, file_name)
    if owner_type == "ai_referent_letter":
        await connection.execute(update(ai_referent_letters).where(
            ai_referent_letters.c.id == owner_id,
        ).values(revision=ai_referent_letters.c.revision + 1, updated_at=now))
    if owner_type == "approval_request":
        request_row = (
            (
                await connection.execute(
                    select(approval_requests)
                    .where(approval_requests.c.id == owner_id)
                    .with_for_update()
                )
            )
            .mappings()
            .one()
        )
        await _append_request_version(
            connection,
            request_row,
            current_user.id,
            title=request_row["title"],
            payload=request_row["payload"] or {},
            change_reason="attachment_added",
            change_comment=file_name,
        )
    return _attachment(values)


async def get_attachment(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    attachment_id: UUID,
) -> tuple[AttachmentResponse, str]:
    row = (
        (await connection.execute(select(attachments).where(attachments.c.id == attachment_id)))
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Attachment was not found")
    await validate_attachment_owner(
        connection,
        current_user,
        row["owner_type"],
        row["owner_id"],
        write=False,
    )
    return _attachment(row), row["storage_key"]


async def delete_approval_attachment(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_id: UUID,
    attachment_id: UUID,
) -> None:
    # Serialize with decisions and revisions before checking the current permissions/stage.
    request_row = (await connection.execute(select(approval_requests).where(
        approval_requests.c.id == request_id,
    ).with_for_update())).mappings().first()
    if request_row is None:
        raise WorkspaceRepositoryError(404, "Approval request was not found")
    await validate_attachment_owner(
        connection, current_user, "approval_request", request_id, write=True,
    )
    row = (await connection.execute(select(attachments).where(
        attachments.c.id == attachment_id,
        attachments.c.owner_type == "approval_request",
        attachments.c.owner_id == request_id,
    ).with_for_update())).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Attachment was not found")
    # Revoke ordinary download/preview access, retaining the private object for recovery.
    await connection.execute(delete(attachments).where(attachments.c.id == attachment_id))
    version = await _append_request_version(
        connection, request_row, current_user.id,
        title=request_row["title"], payload=request_row["payload"] or {},
        change_reason="attachment_removed", change_comment=row["file_name"],
    )
    await connection.execute(insert(audit_events).values(
        id=uuid4(), actor_user_id=current_user.id, action="approval.attachment_deleted",
        target_type="approval_request", target_id=request_id,
        details={"attachmentId": str(attachment_id), "fileName": row["file_name"],
                 "documentRole": row["document_role"], "storageKey": row["storage_key"],
                 "version": version}, created_at=datetime.now(UTC),
    ))


async def delete_task_attachment(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    task_id: UUID,
    attachment_id: UUID,
) -> None:
    await _task_access_row(connection, current_user, task_id, edit=False)
    row = (await connection.execute(select(attachments).where(
        attachments.c.id == attachment_id,
        attachments.c.owner_type == "task",
        attachments.c.owner_id == task_id,
    ).with_for_update())).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Attachment was not found")
    if current_user.role not in {"admin", "superadmin"} and (
        row["uploaded_by_user_id"] != current_user.id
    ):
        raise WorkspaceRepositoryError(403, "Можно удалить только собственный файл")
    # Keep the private object for administrative recovery; removing metadata
    # immediately revokes all ordinary download/preview access to this file.
    await connection.execute(delete(attachments).where(attachments.c.id == attachment_id))
    await connection.execute(insert(audit_events).values(
        id=uuid4(), actor_user_id=current_user.id, action="task.attachment_deleted",
        target_type="task", target_id=task_id,
        details={"attachmentId": str(attachment_id), "fileName": row["file_name"],
                 "storageKey": row["storage_key"]}, created_at=datetime.now(UTC),
    ))


async def _project_response(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    project_id: UUID,
) -> ProjectResponse:
    row = (
        (
            await connection.execute(
                select(workspace_projects).where(workspace_projects.c.id == project_id)
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Project was not found")
    history = await _project_action_map(connection, [project_id])
    chat_id = await connection.scalar(select(chats.c.id).where(
        chats.c.context_type == "project",
        chats.c.context_id == project_id,
        chats.c.deleted_at.is_(None),
    ))
    return _project(row, current_user, history.get(project_id, []), chat_id)


async def create_project(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    payload: CreateProjectRequest,
) -> ProjectResponse:
    if not _is_privileged(current_user):
        raise WorkspaceRepositoryError(403, "Only managers can create projects")
    manager_id = await _active_user_id(connection, payload.manager_user_id)
    normalized_code = payload.code.upper()
    duplicate = await connection.scalar(
        select(workspace_projects.c.id).where(
            func.lower(workspace_projects.c.code) == normalized_code.lower()
        )
    )
    if duplicate is not None:
        raise WorkspaceRepositoryError(409, "Project code is already in use")
    project_id = uuid4()
    action_id = uuid4()
    now = datetime.now(UTC)
    await connection.execute(
        insert(workspace_projects).values(
            id=project_id,
            code=normalized_code,
            title=payload.title,
            description=payload.description,
            manager_user_id=manager_id,
            start_date=payload.start_date,
            end_date=payload.end_date,
            budget=payload.budget,
            spent_budget=payload.spent_budget,
            currency=payload.currency,
            status="new",
            stage="start",
            created_by_user_id=current_user.id,
            created_at=now,
            updated_at=now,
        )
    )
    await connection.execute(
        insert(project_stage_actions).values(
            id=action_id,
            project_id=project_id,
            actor_user_id=current_user.id,
            from_stage=None,
            to_stage="start",
            action="created",
            comment=None,
            created_at=now,
        )
    )
    await _sync_context_chat(
        connection,
        context_type="project",
        context_id=project_id,
        title=payload.title,
        description=payload.description,
        owner_user_id=current_user.id,
        member_user_ids=[manager_id],
        occurred_at=now,
        avatar_icon_key=payload.chat_icon_key,
    )
    return await _project_response(connection, current_user, project_id)


async def update_project(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    project_id: UUID,
    payload: UpdateProjectRequest,
) -> ProjectResponse:
    if not _is_privileged(current_user):
        raise WorkspaceRepositoryError(403, "Only managers can edit projects")
    exists = await connection.scalar(
        select(workspace_projects.c.id).where(workspace_projects.c.id == project_id)
    )
    if exists is None:
        raise WorkspaceRepositoryError(404, "Project was not found")
    manager_id = await _active_user_id(connection, payload.manager_user_id)
    normalized_code = payload.code.upper()
    duplicate = await connection.scalar(
        select(workspace_projects.c.id).where(
            func.lower(workspace_projects.c.code) == normalized_code.lower(),
            workspace_projects.c.id != project_id,
        )
    )
    if duplicate is not None:
        raise WorkspaceRepositoryError(409, "Project code is already in use")
    await connection.execute(
        update(workspace_projects)
        .where(workspace_projects.c.id == project_id)
        .values(
            code=normalized_code,
            title=payload.title,
            description=payload.description,
            manager_user_id=manager_id,
            start_date=payload.start_date,
            end_date=payload.end_date,
            budget=payload.budget,
            spent_budget=payload.spent_budget,
            currency=payload.currency,
            updated_at=datetime.now(UTC),
        )
    )
    created_by_user_id = await connection.scalar(
        select(workspace_projects.c.created_by_user_id).where(workspace_projects.c.id == project_id)
    )
    if created_by_user_id is not None:
        await _sync_context_chat(
            connection,
            context_type="project",
            context_id=project_id,
            title=payload.title,
            description=payload.description,
            owner_user_id=created_by_user_id,
            member_user_ids=[manager_id],
        )
    return await _project_response(connection, current_user, project_id)


async def change_project_stage(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    project_id: UUID,
    payload: ChangeProjectStageRequest,
) -> ProjectResponse:
    row = (
        (
            await connection.execute(
                select(workspace_projects)
                .where(workspace_projects.c.id == project_id)
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Project was not found")
    if not _can_manage_project(current_user, row):
        raise WorkspaceRepositoryError(403, "Only the responsible manager can move this project")
    is_administrator = current_user.role in {"admin", "superadmin"}
    if not is_administrator and payload.stage not in PROJECT_TRANSITIONS[row["stage"]]:
        raise WorkspaceRepositoryError(409, "Project cannot move between these stages")
    if payload.stage == row["stage"]:
        raise WorkspaceRepositoryError(409, "Project is already in this stage")
    comment = payload.comment.strip() or None
    if payload.stage == "failure" and comment is None:
        raise WorkspaceRepositoryError(422, "A failure comment is required")
    now = datetime.now(UTC)
    await connection.execute(
        update(workspace_projects)
        .where(workspace_projects.c.id == project_id)
        .values(
            stage=payload.stage,
            status=PROJECT_STAGE_STATUS[payload.stage],
            updated_at=now,
        )
    )
    await connection.execute(
        insert(project_stage_actions).values(
            id=uuid4(),
            project_id=project_id,
            actor_user_id=current_user.id,
            from_stage=row["stage"],
            to_stage=payload.stage,
            action="moved",
            comment=comment,
            created_at=now,
        )
    )
    return await _project_response(connection, current_user, project_id)


async def _trip_responses(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    rows: Sequence[Record],
    visibility_people: tuple[UUID | None, UUID | None, UUID | None],
) -> list[TripRequestResponse]:
    if not rows:
        return []
    chair_id, hr_id, legacy_deputy_id = visibility_people
    configured_deputy_id = await _trip_deputy_user_id(connection)
    request_ids = [row["id"] for row in rows]
    versions = await _trip_document_versions(connection, request_ids)
    employees, actions = await _trip_detail_maps(connection, request_ids)
    chat_ids: dict[UUID, UUID] = dict((await connection.execute(
        select(chats.c.context_id, chats.c.id).where(
            chats.c.context_type == "trip", chats.c.context_id.in_(request_ids),
            chats.c.deleted_at.is_(None),
        ),
    )).tuples().all())
    return [
        _trip_request(
            row, current_user, employees.get(row["id"], []), actions.get(row["id"], []),
            chat_ids.get(row["id"]), chair_id,
            _trip_row_deputy_id(row, configured_deputy_id, legacy_deputy_id), hr_id,
            versions.get(row["id"], []),
        )
        for row in rows
    ]


def _trip_archive_filter(
    current_user: AuthenticatedUser,
    visible: ColumnElement[bool],
    query: str,
    scope: ApprovalArchiveScope,
) -> ColumnElement[bool]:
    filters = [visible]
    if scope == "mine":
        filters.append(or_(
            trip_requests.c.requester_user_id == current_user.id,
            trip_requests.c.id.in_(_trip_participating_ids(current_user.id)),
        ))
    if query := query.strip():
        number = func.concat("TR-", func.left(sql_cast(trip_requests.c.id, Text), 8))
        stage_label = case(
            (trip_requests.c.status == "annulled", TRIP_STATUS_LABELS["annulled"]),
            value=None,
            else_=case(TRIP_STAGE_LABELS, value=trip_requests.c.stage),
        )
        participant_match = select(trip_request_employees.c.request_id).join(
            users, users.c.id == trip_request_employees.c.user_id,
        ).where(users.c.full_name.icontains(query, autoescape=True))
        filters.append(or_(
            *(field.icontains(query, autoescape=True) for field in (
                number, trip_requests.c.purpose, trip_requests.c.destination, stage_label,
            )),
            trip_requests.c.id.in_(participant_match),
        ))
    return and_(*filters)


async def load_trip_archive(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    status: ApprovalArchiveStatus,
    query: str,
    scope: ApprovalArchiveScope,
    offset: int,
) -> ArchivePage[TripRequestResponse]:
    await ensure_module_action(connection, current_user, "trip_approvals", "view")
    visibility_people = await _trip_visibility_people(connection)
    visible = _trip_visibility_condition(current_user, *visibility_people)
    condition = and_(
        _trip_archive_filter(current_user, visible, query, scope),
        _archive_status_condition(status, _TRIP_COMPLETED, _TRIP_CANCELLED),
    )
    rows, total = await _archive_rows(connection, trip_requests, condition, offset)
    items = await _trip_responses(connection, current_user, rows, visibility_people)
    return ArchivePage(items=items, total=total, offset=offset)


async def load_trip_archive_counts(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    query: str,
    scope: ApprovalArchiveScope,
) -> ApprovalArchiveCounts:
    await ensure_module_action(connection, current_user, "trip_approvals", "view")
    visible = _trip_visibility_condition(current_user, *await _trip_visibility_people(connection))
    return await _archive_counts(
        connection, trip_requests, _trip_archive_filter(current_user, visible, query, scope),
        _TRIP_COMPLETED, _TRIP_CANCELLED,
    )


async def read_trip_request(
    connection: AsyncConnection, current_user: AuthenticatedUser, request_id: UUID,
) -> TripRequestResponse:
    await ensure_module_action(connection, current_user, "trip_approvals", "view")
    visibility_people = await _trip_visibility_people(connection)
    row = (await connection.execute(select(trip_requests).where(
        trip_requests.c.id == request_id,
        _trip_visibility_condition(current_user, *visibility_people),
    ))).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Trip request was not found")
    return (await _trip_responses(connection, current_user, [row], visibility_people))[0]


async def load_trip_map(
    connection: AsyncConnection, current_user: AuthenticatedUser,
) -> TripMapResponse:
    await ensure_module_action(connection, current_user, "trip_approvals", "view")
    visible = _trip_visibility_condition(current_user, *await _trip_visibility_people(connection))
    approved = and_(visible, trip_requests.c.status == "approved")
    rows = (await connection.execute(select(
        trip_requests.c.id, trip_requests.c.destination,
        trip_requests.c.start_date, trip_requests.c.end_date,
    ).where(approved).order_by(
        trip_requests.c.updated_at.desc(), trip_requests.c.id.desc(),
    ))).all()
    employees = await _trip_employees_by_request(
        connection, select(trip_requests.c.id).where(approved),
    )
    return TripMapResponse(items=[
        TripMapEntry(
            id=str(request_id), number=_trip_number(request_id), status="approved",
            destination=destination, start_date=start_date, end_date=end_date,
            employee_ids=[str(user_id) for user_id in employees.get(request_id, [])],
        )
        for request_id, destination, start_date, end_date in rows
    ])


async def _trip_response(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_id: UUID,
    *,
    after_authorized_action: bool = False,
) -> TripRequestResponse:
    row = (
        (await connection.execute(select(trip_requests).where(
            trip_requests.c.id == request_id, trip_requests.c.deleted_at.is_(None),
        )))
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Trip request was not found")
    employees, actions = await _trip_detail_maps(connection, [request_id])
    chair_user_id = await connection.scalar(select(hr_settings.c.chair_user_id).where(
        hr_settings.c.id == 1,
    ))
    hr_user_id = await connection.scalar(select(hr_settings.c.hr_user_id).where(
        hr_settings.c.id == 1,
    ))
    deputy_user_id = await _trip_deputy_user_id(connection)
    legacy_deputy_id = (
        await _trip_directory_deputy_id(connection)
        if row["workflow_version"] == 3 and row["stage"] != "launch"
        and not row.get("deputy_approver_user_id") else None
    )
    effective_deputy_id = _trip_row_deputy_id(row, deputy_user_id, legacy_deputy_id)
    if (
        not after_authorized_action
        and current_user.role == "employee"
        and row["requester_user_id"] != current_user.id
        and current_user.id not in employees.get(request_id, [])
        and current_user.id != row.get("hr_processor_user_id")
        and not (row["status"] == "approved" and (
            current_user.id == hr_user_id or str(current_user.id)
            == (row.get("order_revision_snapshot") or {}).get("hrUserId")
        ))
        and not (
            (row["workflow_version"] >= 2 or row.get("hr_processing_required")
             or row.get("order_revision_stage"))
            and row["stage"] != "launch"
            and current_user.id == chair_user_id
        )
        and not (
            row["workflow_version"] == 3
            and row["stage"] != "launch"
            and current_user.id == effective_deputy_id
        )
    ):
        raise WorkspaceRepositoryError(404, "Trip request was not found")
    return _trip_request(
        row,
        current_user,
        employees.get(request_id, []),
        actions.get(request_id, []),
        await connection.scalar(select(chats.c.id).where(
            chats.c.context_type == "trip",
            chats.c.context_id == request_id,
            chats.c.deleted_at.is_(None),
        )),
        chair_user_id,
        effective_deputy_id, hr_user_id,
        (await _trip_document_versions(connection, [request_id])).get(request_id, []),
    )


async def get_trip_request(
    connection: AsyncConnection, current_user: AuthenticatedUser, request_id: UUID,
) -> TripRequestResponse:
    """Return a trip after a private document mutation with the same visibility rules."""
    return await _trip_response(connection, current_user, request_id)


async def _validate_trip_employees(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    values: Sequence[str],
) -> list[UUID]:
    try:
        employee_ids = list(dict.fromkeys(UUID(value) for value in values))
    except ValueError as error:
        raise WorkspaceRepositoryError(422, "Invalid trip employee identifier") from error
    rows = (
        await connection.execute(
            select(users.c.id).where(users.c.id.in_(employee_ids), users.c.status == "active")
        )
    ).all()
    if len(rows) != len(employee_ids):
        raise WorkspaceRepositoryError(422, "Every trip employee must be active")
    if current_user.role == "employee" and employee_ids != [current_user.id]:
        raise WorkspaceRepositoryError(
            403, "Employees can create trip requests only for themselves"
        )
    return employee_ids


def _trip_brief_text(
    payload: TripWriteRequest, brief_format: Literal["manual", "generated", "edited"],
    *, cyrillic: bool = False,
) -> str:
    from .trip_cyrillic import uzbek_cyrillic

    if brief_format == "manual":
        manual = payload.brief_text.strip()
        return uzbek_cyrillic(manual) if cyrillic else manual
    generated = generate_trip_brief(
        destination=payload.destination, start=payload.start_date,
        end=payload.end_date, purpose=payload.purpose,
        expense_source=payload.expense_source,
    )
    text = generated if brief_format == "generated" else validate_edited_trip_brief(
        payload.brief_text, preserve_script=cyrillic,
    )
    return uzbek_cyrillic(text) if cyrillic else text


async def create_trip_request(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    payload: CreateTripRequest,
) -> TripRequestResponse:
    try:
        brief_text = _trip_brief_text(payload, payload.brief_format, cyrillic=True)
    except ValueError as error:
        raise WorkspaceRepositoryError(422, str(error)) from error
    employee_ids = await _validate_trip_employees(connection, current_user, payload.employee_ids)
    request_id = uuid4()
    now = datetime.now(UTC)
    await connection.execute(
        insert(trip_requests).values(
            id=request_id,
            requester_user_id=current_user.id,
            workflow_version=3,
            hr_processing_required=True,
            purpose=payload.purpose,
            destination=payload.destination,
            start_date=payload.start_date,
            end_date=payload.end_date,
            brief_text=brief_text,
            brief_format=payload.brief_format,
            brief_font_size=payload.brief_font_size,
            brief_font_weight=payload.brief_font_weight,
            expense_source=payload.expense_source.strip(),
            stage="launch",
            status="draft",
            created_at=now,
            updated_at=now,
            finished_at=None,
        )
    )
    await connection.execute(
        insert(trip_request_employees),
        [{"request_id": request_id, "user_id": user_id} for user_id in employee_ids],
    )
    await connection.execute(
        insert(trip_request_actions).values(
            id=uuid4(),
            request_id=request_id,
            actor_user_id=current_user.id,
            from_stage=None,
            to_stage="launch",
            action="created",
            comment=None,
            created_at=now,
        )
    )
    await _sync_context_chat(
        connection,
        context_type="trip",
        context_id=request_id,
        title=(
            f"{payload.destination} · {payload.purpose}"
            if payload.purpose else payload.destination
        ),
        description=payload.purpose,
        owner_user_id=current_user.id,
        member_user_ids=employee_ids,
        occurred_at=now,
        avatar_icon_key=payload.chat_icon_key,
    )
    return await _trip_response(connection, current_user, request_id)


async def update_trip_request(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_id: UUID,
    payload: UpdateTripRequest,
) -> TripRequestResponse:
    row = (
        (
            await connection.execute(
                select(trip_requests).where(trip_requests.c.id == request_id).with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Trip request was not found")
    if row.get("deleted_at") is not None:
        raise WorkspaceRepositoryError(404, "Trip request was not found")
    if not _can_manage_trip(row, current_user):
        raise WorkspaceRepositoryError(403, "Only the requester or superadmin can edit this trip")
    if row["stage"] != "launch" or row["status"] not in {"draft", "needs_revision"}:
        raise WorkspaceRepositoryError(409, "Only a draft or returned trip can be edited")
    if row["workflow_version"] == 1 and not payload.purpose:
        raise WorkspaceRepositoryError(422, "Цель обязательна для поездки прежнего маршрута")
    brief_format = cast(
        Literal["manual", "generated", "edited"], row.get("brief_format") or "manual"
    )
    if "brief_format" in payload.model_fields_set:
        if brief_format in {"generated", "edited"} and payload.brief_format == "manual":
            raise WorkspaceRepositoryError(
                422, "Билдирги новой заявки нельзя заменить старым ручным форматом"
            )
        brief_format = payload.brief_format
    try:
        brief_text = _trip_brief_text(
            payload, brief_format, cyrillic=bool(row.get("hr_processing_required")),
        )
    except ValueError as error:
        raise WorkspaceRepositoryError(422, str(error)) from error
    employee_ids = await _validate_trip_employees(connection, current_user, payload.employee_ids)
    values: dict[str, object] = {
        "purpose": payload.purpose,
        "destination": payload.destination,
        "start_date": payload.start_date,
        "end_date": payload.end_date,
        "updated_at": datetime.now(UTC),
    }
    if row["workflow_version"] >= 2:
        if "brief_text" in payload.model_fields_set or brief_format == "generated":
            values["brief_text"] = brief_text
        values["brief_format"] = brief_format
        if "brief_font_size" in payload.model_fields_set:
            values["brief_font_size"] = payload.brief_font_size
        if "brief_font_weight" in payload.model_fields_set:
            values["brief_font_weight"] = payload.brief_font_weight
        if "expense_source" in payload.model_fields_set:
            values["expense_source"] = payload.expense_source.strip()
        # A revision must be signed again; no old signature may cover new terms.
        values.update(
            employee_signature_key=None,
            employee_signature_sha256=None,
            original_signature_confirmed_at=None,
            signed_brief_key=None,
            signed_brief_sha256=None,
        )
    await connection.execute(
        update(trip_requests)
        .where(trip_requests.c.id == request_id)
        .values(**values)
    )
    await connection.execute(
        delete(trip_request_employees).where(trip_request_employees.c.request_id == request_id)
    )
    await connection.execute(
        insert(trip_request_employees),
        [{"request_id": request_id, "user_id": user_id} for user_id in employee_ids],
    )
    await _sync_context_chat(
        connection,
        context_type="trip",
        context_id=request_id,
        title=(
            f"{payload.destination} · {payload.purpose}"
            if payload.purpose else payload.destination
        ),
        description=payload.purpose,
        owner_user_id=row["requester_user_id"],
        member_user_ids=employee_ids,
    )
    return await _trip_response(connection, current_user, request_id)


async def delete_trip_request(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_id: UUID,
) -> None:
    """Archive an eligible trip and chat while retaining documents and decision history."""
    row = (await connection.execute(select(trip_requests).where(
        trip_requests.c.id == request_id,
        trip_requests.c.deleted_at.is_(None),
    ).with_for_update())).mappings().first()
    if row is None:
        raise WorkspaceRepositoryError(404, "Trip request was not found")
    if not _can_manage_trip(row, current_user):
        raise WorkspaceRepositoryError(403, "Only the requester or superadmin can delete this trip")
    if not _can_delete_trip(row, current_user):
        raise WorkspaceRepositoryError(
            409, "Withdraw the trip or annul its signed order before deleting it",
        )
    now = datetime.now(UTC)
    await connection.execute(update(trip_requests).where(
        trip_requests.c.id == request_id,
    ).values(deleted_at=now, updated_at=now))
    await connection.execute(update(chats).where(
        chats.c.context_type == "trip",
        chats.c.context_id == request_id,
        chats.c.deleted_at.is_(None),
    ).values(deleted_at=now, updated_at=now))
    await connection.execute(insert(trip_request_actions).values(
        id=uuid4(), request_id=request_id, actor_user_id=current_user.id,
        from_stage=row["stage"], to_stage=row["stage"], action="deleted",
        comment=None, created_at=now,
    ))


async def _sync_trip_calendar_event(
    connection: AsyncConnection,
    trip: Record,
    *,
    approved: bool,
    now: datetime,
) -> None:
    """Keep the official all-day trip and its travelers in the calendar atomically."""
    request_id = cast(UUID, trip["id"])
    if not approved:
        await connection.execute(
            update(calendar_events)
            .where(calendar_events.c.trip_request_id == request_id)
            .values(status="cancelled", updated_at=now)
        )
        return

    tashkent = ZoneInfo("Asia/Tashkent")
    starts_at = datetime.combine(trip["start_date"], time.min, tzinfo=tashkent)
    ends_at = datetime.combine(trip["end_date"] + timedelta(days=1), time.min, tzinfo=tashkent)
    event_insert = pg_insert(calendar_events).values(
        id=uuid4(), trip_request_id=request_id,
        organizer_user_id=trip["requester_user_id"],
        title=f"Командировка · {trip['destination']}"[:240],
        description=(f"Приказ № {trip['order_number']}" if trip["order_number"]
                     else "Утверждённая командировка"),
        event_type="trip", color="#0091A8", icon_key="trip",
        starts_at=starts_at, ends_at=ends_at, all_day=True,
        location=trip["destination"], status="scheduled",
        created_at=now, updated_at=now,
    )
    event_id = (await connection.execute(
        event_insert.on_conflict_do_update(
            index_elements=[calendar_events.c.trip_request_id],
            set_={
                "title": event_insert.excluded.title,
                "description": event_insert.excluded.description,
                "starts_at": event_insert.excluded.starts_at,
                "ends_at": event_insert.excluded.ends_at,
                "location": event_insert.excluded.location,
                "status": "scheduled",
                "updated_at": now,
            },
        )
        .returning(calendar_events.c.id)
    )).scalar_one()
    traveler_ids = (await connection.execute(
        select(trip_request_employees.c.user_id).where(
            trip_request_employees.c.request_id == request_id
        )
    )).scalars().all()
    for traveler_id in traveler_ids:
        await connection.execute(
            pg_insert(calendar_event_attendees).values(
                event_id=event_id, user_id=traveler_id,
                status="accepted", responded_at=now,
            ).on_conflict_do_update(
                index_elements=[
                    calendar_event_attendees.c.event_id,
                    calendar_event_attendees.c.user_id,
                ],
                set_={"status": "accepted", "responded_at": now},
            )
        )
    await connection.execute(delete(calendar_event_attendees).where(
        calendar_event_attendees.c.event_id == event_id,
        calendar_event_attendees.c.user_id.not_in(traveler_ids),
    ))


async def act_on_trip_request(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_id: UUID,
    payload: TripActionRequest,
) -> TripRequestResponse:
    row = (
        (
            await connection.execute(
                select(trip_requests).where(trip_requests.c.id == request_id).with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise WorkspaceRepositoryError(404, "Trip request was not found")
    if row.get("deleted_at") is not None:
        raise WorkspaceRepositoryError(404, "Trip request was not found")
    chair_user_id = await connection.scalar(select(hr_settings.c.chair_user_id).where(
        hr_settings.c.id == 1,
    ))
    deputy_user_id = await _trip_deputy_user_id(connection)
    legacy_deputy_id = (
        await _trip_directory_deputy_id(connection)
        if row["workflow_version"] == 3 and row["stage"] != "launch"
        and not row.get("deputy_approver_user_id") else None
    )
    effective_deputy_id = _trip_row_deputy_id(row, deputy_user_id, legacy_deputy_id)
    if (
        row["workflow_version"] >= 2 and payload.action == "approve"
        and row["stage"] == "approved" and row["status"] == "approved"
        and row["order_pdf_key"]
        and row["order_signer_user_id"] == current_user.id == chair_user_id
    ):
        # A repeated HTTP request must never allocate a second order number.
        return await _trip_response(connection, current_user, request_id)
    if payload.action == "move":
        if row["workflow_version"] >= 2 or row.get("hr_processing_required"):
            raise WorkspaceRepositoryError(403, "Новый маршрут нельзя обойти ручным переносом")
        if current_user.role not in {"admin", "superadmin"}:
            raise WorkspaceRepositoryError(403, "Only administrators can move a trip freely")
        if payload.target_stage is None:
            raise WorkspaceRepositoryError(422, "A destination trip stage is required")
        if payload.target_stage == row["stage"]:
            raise WorkspaceRepositoryError(409, "Trip request is already in this stage")
        target_status: TripStatus
        if payload.target_stage == "launch":
            target_status = "needs_revision"
        elif payload.target_stage in {"manager_approval", "hr"}:
            target_status = "running"
        else:
            target_status = "approved" if payload.target_stage == "approved" else "rejected"
        now = datetime.now(UTC)
        finished_at = now if payload.target_stage in {"approved", "rejected"} else None
        if target_status == "approved":
            await ensure_trip_available(
                connection, request_id, row["start_date"], row["end_date"],
            )
        await connection.execute(
            update(trip_requests)
            .where(trip_requests.c.id == request_id)
            .values(
                stage=payload.target_stage,
                status=target_status,
                updated_at=now,
                finished_at=finished_at,
            )
        )
        await connection.execute(
            insert(trip_request_actions).values(
                id=uuid4(),
                request_id=request_id,
                actor_user_id=current_user.id,
                from_stage=row["stage"],
                to_stage=payload.target_stage,
                action="move",
                comment=payload.comment.strip() or None,
                created_at=now,
            )
        )
        if target_status == "approved":
            await _sync_trip_calendar_event(connection, row, approved=True, now=now)
        elif row["status"] == "approved":
            await _sync_trip_calendar_event(connection, row, approved=False, now=now)
        return await _trip_response(connection, current_user, request_id)
    if row.get("hr_processing_required") and (
        (payload.action == "approve" and row["stage"] == "hr"
         and row.get("resolved_brief_key")
         and row.get("resolution_actor_user_id") == current_user.id)
        or (payload.action == "complete" and row["status"] == "approved"
            and row.get("hr_processor_user_id") == current_user.id and row.get("order_pdf_key"))
    ):
        return await _trip_response(connection, current_user, request_id)
    allowed = _trip_allowed_actions(row, current_user, chair_user_id, effective_deputy_id)
    if payload.action not in allowed:
        raise WorkspaceRepositoryError(403, "This trip action is not allowed for the user")
    comment = payload.comment.strip() or None
    if payload.action in {"return", "reject", "annul"} and comment is None:
        raise WorkspaceRepositoryError(422, "A decision comment is required")

    from_stage = row["stage"]
    if payload.action == "withdraw":
        if row["order_pdf_key"]:
            raise WorkspaceRepositoryError(409, "Подписанный приказ нельзя отозвать")
        to_stage, status, finished_at = "launch", "needs_revision", None
    elif payload.action == "annul":
        to_stage, status, finished_at = "approved", "annulled", datetime.now(UTC)
    elif payload.action in {"submit", "resubmit"}:
        if row["workflow_version"] >= 2 and not row["signed_brief_key"]:
            raise WorkspaceRepositoryError(409, "Сначала подпишите билдирги")
        if row["workflow_version"] == 3 and deputy_user_id is None:
            raise WorkspaceRepositoryError(
                409, "Назначьте одного активного согласующего в опубликованном маршруте поездок",
            )
        if row["workflow_version"] == 3 and deputy_user_id == chair_user_id:
            raise WorkspaceRepositoryError(
                409, "Первый заместитель и председатель должны различаться",
            )
        to_stage = "deputy_approval" if row["workflow_version"] == 3 else "manager_approval"
        status, finished_at = "running", None
    elif payload.action == "approve" and from_stage == "deputy_approval":
        if chair_user_id is None:
            raise WorkspaceRepositoryError(409, "Назначьте председателя в настройках HR")
        to_stage, status, finished_at = "manager_approval", "running", None
    elif payload.action == "approve" and from_stage == "manager_approval":
        if row.get("hr_processing_required"):
            if not row.get("resolved_brief_key") or not row.get("hr_processor_user_id"):
                raise WorkspaceRepositoryError(409, "Сначала сохраните резолюцию председателя")
            to_stage, status, finished_at = "hr", "running", None
        elif row["workflow_version"] >= 2:
            if not row["order_pdf_key"] or not row["order_number"]:
                raise WorkspaceRepositoryError(409, "Подписанный приказ ещё не готов")
            to_stage, status, finished_at = "approved", "approved", datetime.now(UTC)
        else:
            to_stage, status, finished_at = "hr", "running", None
    elif payload.action == "complete":
        if not all(row.get(field) for field in ("order_pdf_key", "order_number", "order_series")):
            raise WorkspaceRepositoryError(409, "Сначала оформите приказ")
        to_stage, status, finished_at = "approved", "approved", datetime.now(UTC)
    elif payload.action == "approve":
        to_stage, status, finished_at = "approved", "approved", datetime.now(UTC)
    elif payload.action == "return":
        to_stage, status, finished_at = "launch", "needs_revision", None
    else:
        to_stage, status, finished_at = "rejected", "rejected", datetime.now(UTC)

    now = datetime.now(UTC)
    changed: dict[str, object] = {
        "stage": to_stage, "status": status, "updated_at": now,
        "finished_at": finished_at,
    }
    if row.get("hr_processing_required") and payload.action in {"return", "withdraw"}:
        changed.update(resolved_brief_key=None, resolved_brief_sha256=None,
                       resolution_snapshot={}, resolution_actor_user_id=None,
                       resolution_at=None, hr_processor_user_id=None)
    if status == "approved":
        await ensure_trip_available(connection, request_id, row["start_date"], row["end_date"])
    if row["workflow_version"] >= 2 and payload.action in {"return", "withdraw"}:
        changed.update(
            employee_signature_key=None,
            employee_signature_sha256=None,
            original_signature_confirmed_at=None,
            signed_brief_key=None,
            signed_brief_sha256=None,
        )
    if row["workflow_version"] == 3 and payload.action in {"submit", "resubmit"}:
        changed["deputy_approver_user_id"] = deputy_user_id
    elif payload.action == "withdraw":
        changed["deputy_approver_user_id"] = None
    await connection.execute(
        update(trip_requests)
        .where(trip_requests.c.id == request_id)
        .values(**changed)
    )
    await connection.execute(
        insert(trip_request_actions).values(
            id=uuid4(),
            request_id=request_id,
            actor_user_id=current_user.id,
            from_stage=from_stage,
            to_stage=to_stage,
            action=payload.action,
            comment=comment,
            created_at=now,
        )
    )
    if status == "approved" and row["status"] != "approved":
        await _sync_trip_calendar_event(connection, row, approved=True, now=now)
    elif status == "annulled":
        await _sync_trip_calendar_event(connection, row, approved=False, now=now)
    if (row["workflow_version"] >= 2 or row.get("hr_processing_required")) \
            and payload.action in {"approve", "complete", "reject", "annul"} and (
        payload.action in {"reject", "annul"} or to_stage == "approved"
    ):
        # Action-needed notifications for submission and return are produced by
        # _sync_notifications_for_user; do not send a second copy here.
        recipient_ids = {row["requester_user_id"]}
        if payload.action in {"approve", "complete", "annul"}:
            participant_ids = (await connection.execute(
                select(trip_request_employees.c.user_id).where(
                    trip_request_employees.c.request_id == request_id,
                )
            )).scalars().all()
            recipient_ids.update(participant_ids)
            title, body = (
                ("Командировка утверждена", f"{row['destination']} · приказ доступен в карточке.")
                if payload.action in {"approve", "complete"} else
                ("Приказ о командировке аннулирован", f"{row['destination']} · {comment}")  # noqa: RUF001
            )
        else:
            title, body = "Командировка отклонена", comment or ""
        for recipient_id in recipient_ids:
            await connection.execute(
                pg_insert(workspace_notifications)
                .values(
                    id=uuid4(), user_id=recipient_id,
                    event_key=f"trip-decision:{request_id}:{now.isoformat()}:{recipient_id}",
                    kind="trip", priority="normal",
                    title=title, body=body, section="trip_approvals",
                    entity_id=request_id, requires_action=False,
                    is_reminder=False, occurred_at=now,
                )
                .on_conflict_do_nothing()
            )
    # A reviewer who returns the request loses draft access at this transition.
    # Return the just-authorized decision receipt without failing/rolling it back;
    # subsequent reads still enforce the normal private-draft visibility.
    return await _trip_response(
        connection, current_user, request_id, after_authorized_action=True,
    )


def _condition_outcome(condition: Mapping[str, Any], request_payload: Mapping[str, Any]) -> bool:
    field = str(condition.get("field", ""))
    operator = condition.get("operator")
    expected = condition.get("value")
    actual = request_payload.get(field)
    if not isinstance(actual, (int, float)) or not isinstance(expected, (int, float)):
        return False
    if operator == "gt":
        return actual > expected
    if operator == "gte":
        return actual >= expected
    if operator == "lt":
        return actual < expected
    if operator == "lte":
        return actual <= expected
    return actual == expected


async def _resolve_workflow_targets(
    connection: AsyncConnection,
    template_id: UUID,
    source: str,
    outcome: str,
    request_payload: Mapping[str, Any],
    visited: set[str] | None = None,
) -> list[tuple[str, str]]:
    seen = set() if visited is None else set(visited)
    if source in seen:
        raise WorkspaceRepositoryError(409, "Workflow routing contains an endless cycle")
    seen.add(source)
    edges = (
        (
            await connection.execute(
                select(approval_edges)
                .where(
                    approval_edges.c.template_id == template_id,
                    approval_edges.c.source_node_key == source,
                    approval_edges.c.outcome == outcome,
                )
                .order_by(approval_edges.c.sort_order)
            )
        )
        .mappings()
        .all()
    )
    if not edges:
        if outcome != "return":
            return []
        correction = (
            await connection.execute(
                select(approval_nodes.c.node_key)
                .where(
                    approval_nodes.c.template_id == template_id,
                    approval_nodes.c.kind == "correction",
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        return [(correction, "correction")] if correction is not None else []

    resolved: list[tuple[str, str]] = []
    for edge in edges:
        target = edge["target_node_key"]
        target_row = (
            (
                await connection.execute(
                    select(approval_nodes).where(
                        approval_nodes.c.template_id == template_id,
                        approval_nodes.c.node_key == target,
                    )
                )
            )
            .mappings()
            .first()
        )
        if target_row is None:
            continue
        target_kind = target_row["kind"]
        if target == PAYMENT_DEPUTY_APPROVAL_NODE and payment_route_actors(request_payload) == []:
            resolved.extend(await _resolve_workflow_targets(
                connection, template_id, target, "approve", request_payload, seen,
            ))
            continue
        if target_kind == "condition":
            condition_edges = (
                (
                    await connection.execute(
                        select(approval_edges)
                        .where(
                            approval_edges.c.template_id == template_id,
                            approval_edges.c.source_node_key == target,
                        )
                        .order_by(approval_edges.c.sort_order)
                    )
                )
                .mappings()
                .all()
            )
            chosen = next(
                (
                    candidate
                    for candidate in condition_edges
                    if _condition_outcome(candidate["condition"] or {}, request_payload)
                ),
                None,
            )
            if chosen is not None:
                resolved.extend(
                    await _resolve_workflow_targets(
                        connection,
                        template_id,
                        target,
                        chosen["outcome"],
                        request_payload,
                        seen,
                    )
                )
            continue
        if target_kind == "parallel":
            branch_edges = (
                (
                    await connection.execute(
                        select(approval_edges)
                        .where(
                            approval_edges.c.template_id == template_id,
                            approval_edges.c.source_node_key == target,
                        )
                        .order_by(approval_edges.c.sort_order)
                    )
                )
                .mappings()
                .all()
            )
            skipped_targets: list[tuple[str, str]] = []
            remaining_branches: list[str] = []
            for branch in branch_edges:
                branch_target = branch["target_node_key"]
                branch_kind = await connection.scalar(
                    select(approval_nodes.c.kind).where(
                        approval_nodes.c.template_id == template_id,
                        approval_nodes.c.node_key == branch_target,
                    )
                )
                if branch_kind is not None:
                    if (branch_target == PAYMENT_DEPUTY_APPROVAL_NODE
                            and payment_route_actors(request_payload) == []):
                        skipped_targets.extend(await _resolve_workflow_targets(
                            connection, template_id, branch_target, "approve",
                            request_payload, seen,
                        ))
                    else:
                        remaining_branches.append(branch_target)
                        resolved.append((branch_target, str(branch_kind)))
            if skipped_targets:
                # A skipped deputy must not open a shared join before another branch approves.
                pending_joins = set((await connection.execute(select(
                    approval_edges.c.target_node_key,
                ).where(
                    approval_edges.c.template_id == template_id,
                    approval_edges.c.source_node_key.in_(remaining_branches),
                    approval_edges.c.outcome == "approve",
                ))).scalars().all()) if remaining_branches else set()
                resolved.extend(item for item in skipped_targets if item[0] not in pending_joins)
            continue
        if target_kind == "start":
            resolved.extend(
                await _resolve_workflow_targets(
                    connection,
                    template_id,
                    target,
                    "submit",
                    request_payload,
                    seen,
                )
            )
            continue
        resolved.append((target, str(target_kind)))
    return list(dict.fromkeys(resolved))


async def _parallel_context(
    connection: AsyncConnection,
    template_id: UUID,
    node_key: str,
) -> tuple[str, set[str]] | None:
    parallel_rows = (
        (
            await connection.execute(
                select(approval_nodes).where(
                    approval_nodes.c.template_id == template_id,
                    approval_nodes.c.kind == "parallel",
                )
            )
        )
        .mappings()
        .all()
    )
    for parallel in parallel_rows:
        siblings = set(
            (
                await connection.execute(
                    select(approval_edges.c.target_node_key).where(
                        approval_edges.c.template_id == template_id,
                        approval_edges.c.source_node_key == parallel["node_key"],
                    )
                )
            )
            .scalars()
            .all()
        )
        if node_key in siblings:
            mode = str((parallel["config"] or {}).get("decisionMode", "all"))
            return mode, siblings
    return None


async def _can_act_on_node(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_row: Record,
    node_key: str,
) -> bool:
    config = (
        await connection.scalar(
            select(approval_nodes.c.config).where(
                approval_nodes.c.template_id == request_row["template_id"],
                approval_nodes.c.node_key == node_key,
            )
        )
        or {}
    )
    return _can_act_from_config(current_user, request_row, node_key, config)


async def act_on_request(
    connection: AsyncConnection,
    current_user: AuthenticatedUser,
    request_id: UUID,
    payload: ApprovalActionRequest,
) -> ApprovalRequestResponse:
    row = (
        (
            await connection.execute(
                select(approval_requests)
                .where(approval_requests.c.id == request_id)
                .with_for_update()
            )
        )
        .mappings()
        .first()
    )
    if row is None or not await _visible_approval_requests(connection, current_user, [row]):
        raise WorkspaceRepositoryError(404, "Request was not found")
    if payload.action == "move":
        if not payload.node_key:
            raise WorkspaceRepositoryError(422, "A destination workflow stage is required")
        target = (
            (
                await connection.execute(
                    select(approval_nodes.c.node_key, approval_nodes.c.kind)
                    .where(
                        approval_nodes.c.template_id == row["template_id"],
                        approval_nodes.c.node_key == payload.node_key,
                    )
                )
            )
            .mappings()
            .first()
        )
        if target is None or target["kind"] not in {"approval", "correction"}:
            raise WorkspaceRepositoryError(422, "The destination is not a movable workflow stage")
        if (payload.node_key == PAYMENT_DEPUTY_APPROVAL_NODE
                and payment_route_actors(row["payload"] or {}) == []):
            raise WorkspaceRepositoryError(409, "Этап заместителей пропущен в этой заявке")
        is_administrator = current_user.role in {"admin", "superadmin"}
        if (payment_route_actors(row["payload"] or {}) is not None and not is_administrator):
            raise WorkspaceRepositoryError(
                403, "Используйте решение этапа: маршрут заявки закреплён при подаче",
            )
        move_active_nodes: Sequence[str] = row["active_node_keys"] or []
        can_move_current = any(
            [
                await _can_act_on_node(connection, current_user, row, node)
                for node in move_active_nodes
            ]
        )
        if not is_administrator and not can_move_current:
            raise WorkspaceRepositoryError(403, "This user cannot move the request")
        from .project_budget_service import ensure_unbooked

        await ensure_unbooked(connection, request_id)
        now = datetime.now(UTC)
        await connection.execute(
            insert(approval_actions).values(
                id=uuid4(),
                request_id=request_id,
                node_key=payload.node_key,
                actor_user_id=current_user.id,
                delegated_to_user_id=None,
                action="move",
                comment=payload.comment,
                created_at=now,
            )
        )
        await connection.execute(
            update(approval_requests)
            .where(approval_requests.c.id == request_id)
            .values(
                status="needs_revision" if target["kind"] == "correction" else "running",
                active_node_keys=[payload.node_key],
                payload={**(row["payload"] or {}), ROUTE_STEP: 0},
                actor_overrides={},
                updated_at=now,
                finished_at=None,
            )
        )
        from .telegram_notification_events import queue_payment

        await queue_payment(connection, request_id)
        return await _request_response(connection, request_id, current_user)
    if row["status"] not in {"running", "needs_revision"}:
        raise WorkspaceRepositoryError(409, "Request is already finished")
    if payload.action in {"return", "reject"} and not (payload.comment or "").strip():
        raise WorkspaceRepositoryError(422, "A decision comment is required")
    resubmitting = payload.action == "resubmit"
    if not resubmitting and (
        payload.action == "cancel"
        and row["requester_user_id"] != current_user.id
        and current_user.role
        not in {
            "admin",
            "superadmin",
        }
    ):
        raise WorkspaceRepositoryError(403, "Only the requester can cancel this request")
    active_nodes: Sequence[str] = row["active_node_keys"] or []
    if not active_nodes:
        raise WorkspaceRepositoryError(409, "Request has no active workflow node")
    active_node = payload.node_key or active_nodes[0]
    if active_node not in active_nodes:
        raise WorkspaceRepositoryError(409, "The selected workflow stage is not active")
    if resubmitting and (
        row["status"] != "needs_revision"
        or (
            row["requester_user_id"] != current_user.id
            and current_user.role != "superadmin"
            and not await _can_act_on_node(connection, current_user, row, active_node)
        )
    ):
        raise WorkspaceRepositoryError(403, "This user cannot resubmit the correction")
    if (
        not resubmitting
        and payload.action != "cancel"
        and not await _can_act_on_node(connection, current_user, row, active_node)
    ):
        raise WorkspaceRepositoryError(403, "This user cannot decide on the selected stage")
    delegated_to_user_id = None
    if payload.action == "delegate":
        if (active_node == PAYMENT_DEPUTY_APPROVAL_NODE
                and payment_route_actors(row["payload"] or {}) is not None):
            raise WorkspaceRepositoryError(403, "Состав согласующих закреплён в заявке")
        if _is_ordinary_payment_deputy_stage(row, active_node):
            raise WorkspaceRepositoryError(
                403, "Решение заместителя принимает Умид Ражабов."
            )
        if not payload.delegate_to_user_id:
            raise WorkspaceRepositoryError(422, "A delegation target is required")
        delegated_to_user_id = await _active_user_id(connection, payload.delegate_to_user_id)
    now = datetime.now(UTC)
    await connection.execute(
        insert(approval_actions).values(
            id=uuid4(),
            request_id=request_id,
            node_key=active_node,
            actor_user_id=current_user.id,
            delegated_to_user_id=delegated_to_user_id,
            action=payload.action,
            comment=payload.comment,
            created_at=now,
        )
    )
    status = row["status"]
    finished_at = None
    next_nodes = list(active_nodes)
    actor_overrides = dict(row.get("actor_overrides") or {})
    request_payload = dict(row["payload"] or {})
    route = payment_route_actors(request_payload)
    route_step = payment_route_step(request_payload)
    if payload.action == "delegate":
        actor_overrides[active_node] = str(delegated_to_user_id)
    elif payload.action == "cancel":
        status = "cancelled"
        next_nodes = []
        finished_at = now
    elif payload.action == "reject":
        status = "rejected"
        next_nodes = []
        finished_at = now
    elif payload.action in {"clarify", "delegate"}:
        pass
    elif (payload.action == "approve" and active_node == PAYMENT_DEPUTY_APPROVAL_NODE
          and route and route_step + 1 < len(route)):
        request_payload[ROUTE_STEP] = route_step + 1
        actor_overrides.pop(active_node, None)
    else:
        if payload.action in {"return", "resubmit"} and route is not None:
            request_payload[ROUTE_STEP] = 0
        outcome = (
            "resubmit"
            if payload.action == "resubmit"
            else "return"
            if payload.action == "return"
            else "approve"
        )
        targets = await _resolve_workflow_targets(
            connection,
            row["template_id"],
            active_node,
            outcome,
            request_payload,
        )
        if (route is not None and active_node != PAYMENT_DEPUTY_APPROVAL_NODE
                and any(key == PAYMENT_DEPUTY_APPROVAL_NODE for key, _ in targets)):
            request_payload[ROUTE_STEP] = 0
        if not targets:
            raise WorkspaceRepositoryError(409, f"No route for action {payload.action}")
        next_nodes = [node for node in active_nodes if node != active_node]
        parallel = await _parallel_context(connection, row["template_id"], active_node)
        if parallel is not None:
            mode, siblings = parallel
            active_siblings = siblings.intersection(active_nodes)
            if mode == "any":
                next_nodes = [node for node in next_nodes if node not in siblings]
                for sibling in siblings:
                    actor_overrides.pop(sibling, None)
            elif remaining_siblings := active_siblings - {active_node}:
                pending_join_targets = set(
                    (
                        await connection.execute(
                            select(approval_edges.c.target_node_key).where(
                                approval_edges.c.template_id == row["template_id"],
                                approval_edges.c.source_node_key.in_(remaining_siblings),
                                approval_edges.c.outcome == "approve",
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                targets = [
                    target
                    for target in targets
                    if target[1] != "end" and target[0] not in pending_join_targets
                ]

        non_terminal = [target for target in targets if target[1] != "end"]
        corrections = [target for target in targets if target[1] == "correction"]
        next_nodes.extend(target[0] for target in non_terminal)
        next_nodes = list(dict.fromkeys(next_nodes))
        actor_overrides.pop(active_node, None)
        if corrections:
            status = "needs_revision"
            next_nodes = [corrections[0][0]]
            actor_overrides = {}
        elif any(target[1] == "end" for target in targets) and not next_nodes:
            status = "approved"
            next_nodes = []
            finished_at = now
        else:
            status = "running"
    if status == "approved":
        from .project_budget_service import record_expense

        await record_expense(
            connection, request_id, current_user.id, row["payload"] or {},
            int(row["current_version"]),
        )
    await connection.execute(
        update(approval_requests)
        .where(approval_requests.c.id == request_id)
        .values(
            status=status,
            payload=request_payload,
            active_node_keys=next_nodes,
            actor_overrides=actor_overrides,
            updated_at=now,
            finished_at=finished_at,
        )
    )
    from .telegram_notification_events import queue_payment

    await queue_payment(connection, request_id)
    return await _request_response(connection, request_id, current_user)
