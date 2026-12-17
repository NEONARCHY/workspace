"""Typed, closed MCP operations; business services retain all authorization checks."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import TypeVar
from uuid import UUID

from jsonschema import Draft202012Validator, FormatChecker
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel
from sqlalchemy.ext.asyncio import AsyncConnection

from ..access_control import ModuleAction, ensure_module_action
from ..auth import AuthenticatedUser
from ..object_storage import ObjectStorage
from ..settings import Settings
from .contracts import JsonDict, obj


class ToolInput(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel)


class ActionInput(ToolInput):
    request_id: UUID


@dataclass
class ActionContext:
    connection: AsyncConnection
    user: AuthenticatedUser
    settings: Settings
    storage: ObjectStorage
    events: list[JsonDict] = field(default_factory=list)

    async def require(self, module: str, action: ModuleAction) -> None:
        # The shared module guard also respects the user's effective admin mode.
        await ensure_module_action(self.connection, self.user, module, action)

    def emit(self, event_type: str, entity_id: UUID | str | None = None) -> None:
        event: JsonDict = {"type": event_type}
        if entity_id is not None:
            event["entityId"] = str(entity_id)
        self.events.append(event)


@dataclass(frozen=True)
class PreparedTool:
    request_id: UUID | None
    arguments: JsonDict
    execute: Callable[[ActionContext], Awaitable[JsonDict]]


@dataclass(frozen=True)
class ActionSpec:
    name: str
    scope: str
    module: str
    description: str
    input_schema: JsonDict
    prepare: Callable[[JsonDict], PreparedTool]
    read_only: bool = False
    destructive: bool = False
    open_world: bool = False


Input = TypeVar("Input", bound=ToolInput)


def tool(
    name: str,
    scope: str,
    module: str,
    model: type[Input],
    handler: Callable[[ActionContext, Input], Awaitable[JsonDict]],
    description: str,
    *,
    read_only: bool = False,
    destructive: bool = False,
    open_world: bool = False,
    preserve_unset: bool = False,
) -> ActionSpec:
    schema = obj(model.model_json_schema(by_alias=True))
    validator = Draft202012Validator(schema, format_checker=FormatChecker())

    def prepare(arguments: JsonDict) -> PreparedTool:
        validator.validate(arguments)
        parsed = model.model_validate(arguments)

        async def execute(context: ActionContext) -> JsonDict:
            return await handler(context, parsed)

        return PreparedTool(
            parsed.request_id if isinstance(parsed, ActionInput) else None,
            # Partial edits distinguish omitted fields (preserve) from explicit null
            # (clear). Keep legacy normalization for existing full-input operations.
            obj(parsed.model_dump(mode="json", by_alias=True, exclude_unset=preserve_unset)),
            execute,
        )

    return ActionSpec(
        name, scope, module, description, schema, prepare, read_only, destructive, open_world,
    )
