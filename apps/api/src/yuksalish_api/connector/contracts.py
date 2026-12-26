# ruff: noqa: RUF001 - Russian user-facing permission labels are intentional.
"""Closed, packaged schemas shared by REST and MCP. Never load a remote $ref."""

import json
from functools import lru_cache
from importlib.resources import files
from typing import cast

from jsonschema import Draft202012Validator, FormatChecker
from pydantic import JsonValue, TypeAdapter

JsonDict = dict[str, JsonValue]
MODULE_READ_SCOPES = {
    "workspace.payments.read": "Заявки на оплату, суммы и статусы в пределах моих прав",
    "workspace.projects.read": "Доступные мне проекты и направления",
    "workspace.referent.read": "Доступные мне входящие и исходящие письма AI Referent",
    "workspace.messenger.read": "Доступные мне чаты Workspace и текст сообщений",
    "workspace.trips.read": "Доступные мне командировки и их статусы",
    "workspace.leaves.read": "Доступные мне заявки на отпуск и даты",
    "workspace.grants.read": "Доступные мне заявки на гранты и их статусы",
    "workspace.calendar.events.read": "Доступные мне события общего календаря",
}
SCOPES = frozenset(
    {
        "workspace.identity.read",
        "workspace.tasks.read",
        "workspace.decisions.read",
        "workspace.overview.read",
        "workspace.calendar.read",
        *MODULE_READ_SCOPES,
    }
)
ACTION_SCOPES = {
    "workspace.tasks.write": "Создавать и вести задачи, сдавать, принимать и возвращать результаты",
    "workspace.tasks.deadlines.write": (
        "Запрашивать и продлевать сроки задач, одобрять или отклонять запросы по моим правам"
    ),
    "workspace.payments.write": (
        "Создавать заявки на оплату, согласовывать и возвращать на моём этапе"
    ),
    "workspace.messenger.write": "Отправлять сообщения от моего имени в доступные чаты",
    "workspace.absences.write": "Подавать больничные и принимать доступные решения по отсутствиям",
    "workspace.leaves.write": "Подавать и согласовывать отпуска на моём этапе кадрового маршрута",
    "workspace.trips.write": (
        "Создавать заявки на командировки, согласовывать и возвращать на моём этапе"
    ),
    "workspace.referent.write": (
        "Готовить письма AI Referent и принимать доступные решения по маршруту"
    ),
    "workspace.mail.send": "Готовить и отправлять письма через мою подключённую почту",
    "workspace.projects.write": (
        "Вести проекты, направления и работы, менять доступные сроки и статусы"
    ),
    "workspace.grants.write": (
        "Вести гранты, проверять результаты и согласовывать перенос сроков на моём этапе"
    ),
    "workspace.calendar.write": "Создавать и изменять события, отвечать на приглашения",
}
EXTRA_READ_SCOPES = {
    "workspace.reports.monthly.read": "Читать доступные мне месячные отчёты и статусы сдачи",
    "workspace.reports.annual.read": "Читать доступные мне годовые отчёты и статусы сдачи",
    "workspace.hisobot.read": "Читать доступные мне отчёты в AI Hisobot",
    "workspace.referent.signatures.content.read": (
        "Передавать оригинал назначенного мне письма в Claude для просмотра"
    ),
    "workspace.referent.signatures.read": "Видеть и открывать назначенные мне письма на подпись",
    "workspace.people.read": "Искать сотрудников по имени для выбора исполнителя или адресата",
    "workspace.files.read": "Читать файлы доступных мне задач и проектов",
    "workspace.files.upload": "Открывать в Workspace форму загрузки файлов задач и проектов",
}
FILE_OWNER_SCOPES = {"task": "workspace.tasks.read", "project": "workspace.projects.read"}
FILE_METHOD_SCOPES = {
    "list_files": "workspace.files.read",
    "read_file": "workspace.files.read",
    "open_file_upload": "workspace.files.upload",
}
ALL_SCOPES = SCOPES | ACTION_SCOPES.keys() | EXTRA_READ_SCOPES.keys() | {"offline_access"}
SCOPE_LABELS = {
    "workspace.identity.read": "Моё имя и сведения о подключении",
    "workspace.tasks.read": "Доступные мне задачи и их результаты",
    "workspace.decisions.read": "Моя очередь ожидающих решений, без выполнения действий",
    "workspace.overview.read": "Сводка доступных задач и сроков",
    "workspace.calendar.read": "Встречи, где я организатор или участник",
    "offline_access": "Сохранять подключение до 30 дней без повторного входа",
    **MODULE_READ_SCOPES,
    **ACTION_SCOPES,
    **EXTRA_READ_SCOPES,
}
MODULE_TOOLS = {
    "payments": ("workspace.payments.read", "payment_requests"),
    "projects": ("workspace.projects.read", "project_hub"),
    "project_workstreams": ("workspace.projects.read", "project_hub"),
    "referent_letters": ("workspace.referent.read", "ai_referent"),
    "referent_incoming": ("workspace.referent.read", "ai_referent"),
    "chats": ("workspace.messenger.read", "messenger"),
    "chat_messages": ("workspace.messenger.read", "messenger"),
    "trips": ("workspace.trips.read", "trip_approvals"),
    "leaves": ("workspace.leaves.read", "leave_approvals"),
    "grants": ("workspace.grants.read", "grants"),
    "calendar_history": ("workspace.calendar.events.read", "calendar"),
}
TOOL_SPECS = (
    ("get_overview", "OverviewResponse", "EmptyInput", "overview"),
    ("get_decision_queue", "DecisionListResponse", "DecisionListInput", "decisions"),
    ("list_tasks", "TaskListResponse", "TaskListInput", "tasks"),
    ("get_task", "TaskResponse", "TaskInput", "task"),
    ("list_workspace_files", "WorkspaceFileListResponse", "WorkspaceFileListInput", "list_files"),
    ("read_workspace_file", "WorkspaceFileResponse", "WorkspaceFileInput", "read_file"),
    ("open_workspace_file_upload", "FileUploadResponse", "FileTargetInput", "open_file_upload"),
    ("get_upcoming_meetings", "CalendarListResponse", "CalendarListInput", "calendar"),
    ("list_calendar_events", "CalendarListResponse", "CalendarListInput", "calendar_history"),
    ("list_payment_requests", "PaymentListResponse", "ModuleListInput", "payments"),
    ("list_projects", "ProjectListResponse", "ModuleListInput", "projects"),
    (
        "list_project_workstreams", "WorkstreamListResponse", "ProjectWorkstreamInput",
        "project_workstreams",
    ),
    ("list_referent_letters", "ReferentLetterListResponse", "ModuleListInput", "referent_letters"),
    (
        "list_referent_incoming",
        "IncomingLetterListResponse",
        "ModuleListInput",
        "referent_incoming",
    ),
    ("list_chats", "ChatListResponse", "ModuleListInput", "chats"),
    ("list_chat_messages", "ChatMessageListResponse", "ChatMessageInput", "chat_messages"),
    ("list_trips", "TripListResponse", "ModuleListInput", "trips"),
    ("list_leaves", "LeaveListResponse", "ModuleListInput", "leaves"),
    ("list_grants", "GrantListResponse", "ModuleListInput", "grants"),
)


def obj(value: object) -> JsonDict:
    return TypeAdapter(JsonDict).validate_python(value)


@lru_cache
def schema_document() -> JsonDict:
    return obj(json.loads(files(__package__).joinpath("contracts.json").read_text("utf-8")))


@lru_cache
def validator(name: str) -> Draft202012Validator:
    document = schema_document()
    return Draft202012Validator(
        {
            "$schema": document["$schema"],
            "$defs": document["$defs"],
            "$ref": f"#/$defs/{name}",
        },
        format_checker=FormatChecker(),
    )


def bundled(name: str) -> JsonDict:
    definitions = cast(dict[str, JsonDict], schema_document()["$defs"])
    pending, found = [name], set[str]()

    def visit(value: JsonValue) -> None:
        if isinstance(value, dict):
            ref = value.get("$ref")
            if isinstance(ref, str):
                pending.append(ref.split("/")[-1])
            for child in value.values():
                visit(child)
        elif isinstance(value, list):
            for child in value:
                visit(child)

    while pending:
        key = pending.pop()
        if key in found:
            continue
        found.add(key)
        visit(definitions[key])
    return obj(
        {
            **definitions[name],
            "$defs": {key: definitions[key] for key in sorted(found)},
        }
    )


def tool_description(name: str) -> str:
    descriptions = cast(dict[str, str], schema_document()["x-toolDescriptions"])
    return descriptions[name]
