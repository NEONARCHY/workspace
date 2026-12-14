# ruff: noqa: RUF001 - Russian user-facing permission labels are intentional.
"""Closed, packaged schemas shared by REST and MCP. Never load a remote $ref."""

import json
from functools import lru_cache
from importlib.resources import files
from typing import cast

from jsonschema import Draft202012Validator, FormatChecker
from pydantic import JsonValue, TypeAdapter

JsonDict = dict[str, JsonValue]
SCOPES = frozenset(
    {
        "workspace.identity.read",
        "workspace.tasks.read",
        "workspace.decisions.read",
        "workspace.overview.read",
        "workspace.calendar.read",
    }
)
ALL_SCOPES = SCOPES | {"offline_access"}
SCOPE_LABELS = {
    "workspace.identity.read": "Моё имя и сведения о подключении",
    "workspace.tasks.read": "Доступные мне задачи и их результаты",
    "workspace.decisions.read": "Моя очередь ожидающих решений, без выполнения действий",
    "workspace.overview.read": "Сводка доступных задач и сроков",
    "workspace.calendar.read": "Встречи, где я организатор или участник",
    "offline_access": "Сохранять подключение до 30 дней без повторного входа",
}
TOOL_SPECS = (
    ("get_overview", "OverviewResponse", "EmptyInput", "overview"),
    ("get_decision_queue", "DecisionListResponse", "DecisionListInput", "decisions"),
    ("list_tasks", "TaskListResponse", "TaskListInput", "tasks"),
    ("get_task", "TaskResponse", "TaskInput", "task"),
    ("get_upcoming_meetings", "CalendarListResponse", "CalendarListInput", "calendar"),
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
            "type": "object",
            "$ref": f"#/$defs/{name}",
            "$defs": {key: definitions[key] for key in sorted(found)},
        }
    )


def tool_description(name: str) -> str:
    descriptions = cast(dict[str, str], schema_document()["x-toolDescriptions"])
    return descriptions[name]
