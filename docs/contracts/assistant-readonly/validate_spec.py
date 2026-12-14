"""Offline contract checks only. No API calls, database, OAuth server or permission engine."""

from __future__ import annotations

import copy
import json
from datetime import datetime, timedelta

import yaml
from build_spec import DEFS, ERRORS, META, OPERATIONS, ROOT, SCHEMA, SCOPES, artifacts
from jsonschema import Draft202012Validator, FormatChecker
from openapi_spec_validator import OpenAPIV31SpecValidator


def read(name: str):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def walk(value):
    yield value
    if isinstance(value, dict):
        for child in value.values():
            yield from walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk(child)


def validator(name: str):
    return Draft202012Validator(
        {"$schema": SCHEMA["$schema"], "$defs": DEFS, "$ref": f"#/$defs/{name}"},
        format_checker=FormatChecker(),
    )


def date(value: str):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def semantic(value, schema: str):
    """Cross-field document constraints, not role or object authorization."""
    for node in walk(value):
        if not isinstance(node, dict):
            continue
        if {"text", "truncated", "totalChars"} <= node.keys():
            length = len(node["text"])
            assert node["totalChars"] >= length, "excerpt totalChars smaller than text"
            assert node["truncated"] == (node["totalChars"] > length), "excerpt truncation mismatch"
        if {"items", "totalCount", "truncated"} <= node.keys():
            assert node["totalCount"] >= len(node["items"]), "collection count too small"
            assert node["truncated"] == (node["totalCount"] > len(node["items"])), (
                "collection truncation mismatch"
            )
        if {"checklistDone", "checklistTotal"} <= node.keys():
            assert node["checklistDone"] <= node["checklistTotal"], "checklist count overflow"
        if {"currentDueAt", "proposedDueAt"} <= node.keys():
            assert date(node["proposedDueAt"]) > date(node["currentDueAt"]), (
                "extension must move forward"
            )
        if {"startsAt", "endsAt"} <= node.keys() and node["startsAt"] and node["endsAt"]:
            assert date(node["startsAt"]) < date(node["endsAt"]), "event period reversed"
        if isinstance(node.get("items"), list) and node["items"] and "id" in node["items"][0]:
            ids = [item["id"] for item in node["items"]]
            assert len(ids) == len(set(ids)), "duplicate item ID"
    if "page" in value:
        data = value["data"]
        items = data["items"] if isinstance(data, dict) else data
        assert len(items) <= value["page"]["limit"], "page limit exceeded"
        assert not value["page"]["hasMore"] or items, "empty page cannot claim more"
    if schema == "DecisionListResponse":
        for item in value["data"]["items"]:
            assert value["data"]["coverage"][item["type"]] == "available", (
                "closed category contains items"
            )
    if schema == "TaskResponse" and value["data"]["pendingDeadlineRequest"]:
        assert value["data"]["dueAt"] == value["data"]["pendingDeadlineRequest"]["currentDueAt"], (
            "extension not for current deadline"
        )
    if schema == "OverviewResponse":
        counters = value["data"]["taskCounters"]
        assert all(
            count <= counters["active"] for key, count in counters.items() if key != "active"
        ), "counter exceeds active population"
    if schema == "TaskListInput":
        assert "q" not in value or value["q"].strip(), "blank search"
        if "dueBefore" in value and "dueAfter" in value:
            assert date(value["dueAfter"]) <= date(value["dueBefore"]), "reversed due filter"
    if schema == "CalendarListInput":
        starts = date(value.get("from", META["generatedAt"]))
        ends = date(value["to"]) if "to" in value else starts + timedelta(days=7)
        assert timedelta(0) < ends - starts <= timedelta(days=31), "calendar window invalid"


def patched(value, patches):
    result = copy.deepcopy(value)
    for patch in patches:
        assert patch["op"] == "set"
        keys = patch["path"].strip("/").split("/")
        node = result
        for key in keys[:-1]:
            node = node[int(key)] if isinstance(node, list) else node[key]
        final = int(keys[-1]) if isinstance(node, list) else keys[-1]
        node[final] = patch["value"]
    return result


def main():
    # No remote references are permitted. This check runs before the OpenAPI
    # validator can resolve any schema; only this local schema file is allowed.
    Draft202012Validator.check_schema(SCHEMA)
    for name in DEFS:
        Draft202012Validator.check_schema(
            {"$schema": SCHEMA["$schema"], "$defs": DEFS, "$ref": f"#/$defs/{name}"}
        )
    for relative, expected in artifacts().items():
        assert (ROOT / relative).read_text(encoding="utf-8") == expected, (
            f"generated-file drift: {relative}"
        )
    document = yaml.safe_load((ROOT / "openapi.yaml").read_text(encoding="utf-8"))
    tools = read("mcp-tools.json")
    for source in [SCHEMA, document, tools]:
        for node in walk(source):
            if isinstance(node, dict) and "$ref" in node:
                ref = node["$ref"]
                assert ref.startswith(("#/$defs/", "./assistant.schema.json#/$defs/")), (
                    f"nonlocal reference: {ref}"
                )
                assert ref.split("/")[-1] in DEFS, f"dangling reference: {ref}"
    OpenAPIV31SpecValidator(document, base_uri=(ROOT / "openapi.yaml").as_uri()).validate()
    assert len(document["paths"]) == 6
    for path, _, response_schema, _, requirements, _ in OPERATIONS:
        assert set(document["paths"][path]) == {"get"}, "write operation exposed"
        operation = document["paths"][path]["get"]
        assert operation["security"] == [{"workspaceOAuth": scopes} for scopes in requirements]
        assert set(operation["responses"]) == {"200", *map(str, ERRORS)}
        assert operation["responses"]["200"]["content"]["application/json"]["schema"][
            "$ref"
        ].endswith(f"/{response_schema}")
    assert len(tools["tools"]) == 5
    for tool in tools["tools"]:
        assert tool["annotations"] == {
            "readOnlyHint": True,
            "destructiveHint": False,
            "idempotentHint": True,
            "openWorldHint": False,
        }
        for field in ["inputSchema", "outputSchema"]:
            Draft202012Validator.check_schema(tool[field])
            assert tool[field]["type"] == "object"
            for node in walk(tool[field]):
                if isinstance(node, dict) and "$ref" in node:
                    assert node["$ref"].startswith("#/$defs/")
                    assert node["$ref"].split("/")[-1] in tool[field]["$defs"]
    cases = read("examples/success.json") + read("examples/errors.json")
    assert len({case["name"] for case in cases}) == len(cases)
    for case in cases:
        validator(case["schema"]).validate(case["value"])
        semantic(case["value"], case["schema"])
        if "status" in case:
            assert case["value"]["error"]["code"] in ERRORS[case["status"]]
            assert case["headers"]["Cache-Control"] == "private, no-store"
            if case["status"] in {401, 429}:
                assert ("WWW-Authenticate" if case["status"] == 401 else "Retry-After") in case[
                    "headers"
                ]
            if case["status"] == 401 or case["name"] == "insufficient_scope":
                assert "/api/v1/assistant" in case["headers"]["WWW-Authenticate"]
                assert "/mcp" not in case["headers"]["WWW-Authenticate"]
    # Also validate the actual embedded examples under their OpenAPI response schema.
    for item in document["paths"].values():
        for response in item["get"]["responses"].values():
            media = response["content"]["application/json"]
            name = media["schema"]["$ref"].split("/")[-1]
            for example in media["examples"].values():
                validator(name).validate(example["value"])
    by_name = {case["name"]: case for case in cases}
    negatives = read("examples/negative.json")
    for case in negatives:
        base = by_name[case["base"]]
        value = patched(base["value"], case["patch"])
        errors = list(validator(base["schema"]).iter_errors(value))
        if case["level"] == "schema":
            assert errors, f"schema accepted negative example: {case['name']}"
        else:
            assert not errors, f"semantic case is structurally invalid: {case['name']}"
            try:
                semantic(value, base["schema"])
            except AssertionError:
                pass
            else:
                raise AssertionError(f"semantic checker accepted {case['name']}")
    requests = read("examples/requests.json")
    for case in requests:
        errors = list(validator(case["schema"]).iter_errors(case["value"]))
        if case["valid"]:
            assert not errors, case["name"]
            semantic(case["value"], case["schema"])
        elif case.get("level") == "semantic":
            assert not errors, case["name"]
            try:
                semantic(case["value"], case["schema"])
            except AssertionError:
                pass
            else:
                raise AssertionError(f"request checker accepted {case['name']}")
        else:
            assert errors, f"request schema accepted {case['name']}"
    # Exercise bundled MCP schemas independently from OpenAPI/local-file resolution.
    for _, _, output, input_schema, _, tool_name in OPERATIONS:
        if tool_name:
            tool = next(tool for tool in tools["tools"] if tool["name"] == tool_name)
            wire_output = Draft202012Validator(tool["outputSchema"], format_checker=FormatChecker())
            wire_input = Draft202012Validator(tool["inputSchema"], format_checker=FormatChecker())
            for case in cases:
                if case["schema"] == output:
                    wire_output.validate(case["value"])
            for case in requests:
                if case["schema"] == input_schema and case["valid"]:
                    wire_input.validate(case["value"])
    policy = read("oauth-policy.json")
    assert set(policy["dataScopes"]) == set(SCOPES)
    assert policy["optionalSessionScope"] == "offline_access"
    assert policy["resourceAudiences"]["mcp"] != policy["resourceAudiences"]["rest"]
    assert all("example.invalid" in url for url in policy["resourceAudiences"].values())
    scenarios = read("authorization-cases.json")
    assert scenarios["status"] == "acceptance_scenarios_not_executable_authorization"
    for case in scenarios["cases"]:
        assert set(case) == {"name", "given", "request", "expected"}
        assert all(isinstance(value, str) and value for value in case.values())
    print(
        f"PASS: OpenAPI 3.1.1; {len(DEFS)} named schemas; "
        "6 GET methods; 5 self-contained MCP tool schemas."
    )
    print(
        f"PASS: {len(cases)} positive/error examples; "
        f"{len(negatives)} negative examples; {len(requests)} input examples."
    )
    print(
        f"Documented, NOT executed: {len(scenarios['cases'])} "
        "authorization/integration acceptance scenarios."
    )
    print(
        "No API, production network, database, server "
        "or business authorization engine was exercised."
    )


if __name__ == "__main__":
    main()
