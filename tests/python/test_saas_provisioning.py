import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Barrier
from uuid import UUID

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from scripts.saas.manage import (
    DEFAULT_STORAGE_QUOTA_BYTES,
    PRIVATE_MODULES,
    PolicyOperationConflict,
    PolicyRevisionConflict,
    ProvisioningError,
    canonical_json,
    configure,
    create_owner_key,
    main,
    provision,
    read_tenant_policy,
    renew,
    sign_policy,
    trusted_keys,
    unlock_private_key,
    verify_policy,
)

NOW = datetime(2026, 12, 14, tzinfo=UTC)
PASSPHRASE = "ephemeral-test-passphrase-only"
IMAGE = "example.invalid/workspace@sha256:" + "a" * 64
PREVIEW_IMAGE = "example.invalid/preview@sha256:" + "b" * 64
DOCUMENTS_PILOT_MODULES = [
    "calendar",
    "employees",
    "home",
    "incoming_letters",
    "tasks",
    "team_overview",
]


@pytest.fixture
def owner_inputs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict:
    monkeypatch.setenv("SAAS_TEST_PASSPHRASE", PASSPHRASE)
    owners = [Ed25519PrivateKey.generate(), Ed25519PrivateKey.generate()]
    trust = {
        f"owner-{index}": base64.b64encode(key.public_key().public_bytes_raw()).decode()
        for index, key in enumerate(owners, start=1)
    }
    public_path = tmp_path / "trusted.json"
    public_path.write_bytes(canonical_json(trust))
    key_path = tmp_path / "test-owner.pem"
    key_path.write_bytes(
        owners[0].private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.BestAvailableEncryption(PASSPHRASE.encode()),
        )
    )
    return {
        "output_root": tmp_path,
        "slug": "test-company",
        "origin": "https://test.example",
        "company_name": "Тестовая организация",
        "product_name": "Рабочий кабинет",
        "expires_at": "2027-01-14T00:00:00Z",
        "enabled_modules": ["home", "projects", "tasks"],
        "image": IMAGE,
        "preview_image": PREVIEW_IMAGE,
        "key_id": "owner-1",
        "private_key": key_path,
        "public_keys": public_path,
        "passphrase_env": "SAAS_TEST_PASSPHRASE",
        "now": NOW,
    }


@pytest.fixture
def provision_command(owner_inputs: dict) -> list[str]:
    expiry = datetime.now(UTC) + timedelta(days=30)
    options = {
        "output-root": owner_inputs["output_root"],
        "slug": owner_inputs["slug"],
        "origin": owner_inputs["origin"],
        "company-name": owner_inputs["company_name"],
        "product-name": owner_inputs["product_name"],
        "expires-at": expiry.isoformat(),
        "image": owner_inputs["image"],
        "preview-image": owner_inputs["preview_image"],
        "key-id": owner_inputs["key_id"],
        "private-key": owner_inputs["private_key"],
        "passphrase-env": owner_inputs["passphrase_env"],
        "trusted-keys": owner_inputs["public_keys"],
    }
    command = ["provision"]
    for name, value in options.items():
        command.extend((f"--{name}", str(value)))
    return command


def environment(directory: Path) -> dict[str, str]:
    return {
        key: value[1:-1]
        for key, value in (
            line.split("=", 1) for line in (directory / ".env").read_text().splitlines()
        )
    }


def load_policy(directory: Path) -> dict:
    return json.loads((directory / "policy" / "saas-policy.json").read_bytes())


def renewal_arguments(directory: Path, owner_inputs: dict) -> dict:
    return {
        "tenant_dir": directory,
        "expires_at": "2027-02-14T00:00:00Z",
        "key_id": owner_inputs["key_id"],
        "private_key": owner_inputs["private_key"],
        "passphrase_env": owner_inputs["passphrase_env"],
        "now": NOW,
    }


def configuration_arguments(directory: Path, owner_inputs: dict) -> dict:
    arguments = renewal_arguments(directory, owner_inputs)
    arguments.pop("expires_at")
    return arguments


@pytest.mark.parametrize(
    ("module_options", "expected_modules"),
    [
        (["--profile", "documents-pilot"], DOCUMENTS_PILOT_MODULES),
        (
            ["--enabled-module", "tasks", "--enabled-module", "projects"],
            ["home", "projects", "tasks"],
        ),
        ([], ["home"]),
    ],
)
def test_provision_cli_signs_selected_modules(
    provision_command: list[str],
    owner_inputs: dict,
    module_options: list[str],
    expected_modules: list[str],
) -> None:
    assert main([*provision_command, *module_options]) == 0
    directory = owner_inputs["output_root"] / owner_inputs["slug"]
    payload = verify_policy(load_policy(directory), trusted_keys(owner_inputs["public_keys"]))
    assert payload["enabledModules"] == expected_modules
    assert payload["storageQuotaBytes"] == 5_000_000_000


def test_provision_cli_rejects_combining_profile_and_modules(
    provision_command: list[str],
    owner_inputs: dict,
    capsys: pytest.CaptureFixture,
) -> None:
    with pytest.raises(SystemExit) as rejected:
        main([*provision_command, "--profile", "documents-pilot", "--enabled-module", "tasks"])
    assert rejected.value.code == 2
    assert "not allowed with argument --profile" in capsys.readouterr().err
    assert not (owner_inputs["output_root"] / owner_inputs["slug"]).exists()


def test_profile_preview_needs_no_keys_and_writes_no_files(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture,
) -> None:
    monkeypatch.chdir(tmp_path)
    assert main(["profile", "documents-pilot"]) == 0
    assert json.loads(capsys.readouterr().out) == {
        "name": "documents-pilot",
        "enabledModules": DOCUMENTS_PILOT_MODULES,
    }
    assert not list(tmp_path.iterdir())


def test_tenant_resources_and_credentials_are_unique_and_private(owner_inputs: dict) -> None:
    first = provision(**owner_inputs)
    second = provision(
        **{**owner_inputs, "slug": "another-company", "origin": "https://another.example"}
    )
    first_env, second_env = environment(first), environment(second)
    for name in (
        "COMPOSE_PROJECT_NAME",
        "POSTGRES_DB",
        "POSTGRES_USER",
        "POSTGRES_PASSWORD",
        "MINIO_ROOT_USER",
        "MINIO_ROOT_PASSWORD",
        "REDIS_PASSWORD",
        "YUKSALISH_AUTH_SIGNING_KEY",
        "YUKSALISH_AUTH_ENCRYPTION_KEY",
        "YUKSALISH_S3_BUCKET",
        "YUKSALISH_DEPLOYMENT_ID",
    ):
        assert first_env[name] != second_env[name], name
    assert re.fullmatch(r"workspace_[a-f0-9]{32}", first_env["POSTGRES_DB"])
    assert first_env["POSTGRES_DB"] == first_env["POSTGRES_USER"]
    assert re.fullmatch(r"workspace-[a-f0-9]{32}", first_env["YUKSALISH_S3_BUCKET"])
    assert first_env["YUKSALISH_SEED_DEMO_DATA"] == "false"
    for name in (
        "POSTGRES_PASSWORD",
        "MINIO_ROOT_PASSWORD",
        "REDIS_PASSWORD",
        "YUKSALISH_AUTH_SIGNING_KEY",
        "YUKSALISH_AUTH_ENCRYPTION_KEY",
    ):
        assert len(first_env[name]) >= 64
        for path in first.rglob("*"):
            if path.is_file() and path.name != ".env":
                assert first_env[name].encode() not in path.read_bytes(), path.name
    for name in (
        "GEMINI_API_KEY",
        "MEMBERS_INTEGRATION_KEY",
        "AI_REFERENT_AGENT_TOKEN",
        "HISOBOT_BRIDGE_TOKEN",
        "EDO_SERVICE_CREDENTIAL",
        "EDO_ASSERTION_KEY_BASE64",
        "TELEGRAM_NOTIFICATIONS_BRIDGE_TOKEN",
        "GMAIL_CLIENT_SECRET",
        "ZOOM_CLIENT_SECRET",
    ):
        assert first_env["YUKSALISH_" + name] == ""
    assert not list(first.rglob("*.pem"))
    assert not list(first.rglob("*.key"))


def test_manifest_policy_signature_and_compose_isolation(owner_inputs: dict) -> None:
    directory = provision(**owner_inputs)
    manifest = json.loads((directory / "manifest.json").read_bytes())
    trust = trusted_keys(directory / "policy" / "trusted-public-keys.json")
    payload = verify_policy(load_policy(directory), trust)
    assert payload["tenantId"] == manifest["tenantId"]
    assert payload["slug"] == manifest["slug"]
    assert payload["companyName"] == owner_inputs["company_name"]
    assert payload["origin"] == manifest["origin"]
    assert not set(payload["enabledModules"]) & PRIVATE_MODULES
    env = environment(directory)
    assert json.loads(env["YUKSALISH_SAAS_TRUSTED_PUBLIC_KEYS"]) == trust
    assert env["YUKSALISH_SAAS_TENANT_ID"] == payload["tenantId"]
    compose = (directory / "compose.yaml").read_text()
    assert not re.search(r"^\s*(ports|container_name|external|build):", compose, flags=re.M)
    assert "name: ${COMPOSE_PROJECT_NAME:" in compose
    assert "backend: {internal: true}" in compose
    assert "./policy:/workspace/saas:ro" in compose
    assert "image: ${WORKSPACE_IMAGE:" in compose
    assert compose.count("<<: *python-service") == 3
    assert "../../" not in compose
    if os.name != "nt":
        assert (directory / ".env").stat().st_mode & 0o777 == 0o600
        assert (directory / "policy").stat().st_mode & 0o777 == 0o755
        assert (directory / "policy" / "saas-policy.json").stat().st_mode & 0o777 == 0o644


def test_generated_policy_is_accepted_by_runtime(
    owner_inputs: dict,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "apps/api/src"))
    from yuksalish_api.saas_policy import verify_policy as runtime_verify

    directory = provision(**{**owner_inputs, "enabled_modules": ["tasks"]})
    envelope = load_policy(directory)
    policy = runtime_verify(
        canonical_json(envelope),
        trusted_keys(owner_inputs["public_keys"]),
        UUID(envelope["payload"]["tenantId"]),
    )
    assert set(policy.enabled_modules) == {"home", "tasks"}
    assert policy.company_name == owner_inputs["company_name"]


def test_public_module_allowlist_matches_the_runtime_catalog(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "apps/api/src"))
    from scripts.saas.manage import PUBLIC_MODULES

    from yuksalish_api.catalog import MODULE_CATALOG

    assert {module.key for module in MODULE_CATALOG} - PRIVATE_MODULES == PUBLIC_MODULES


def test_generated_compose_resolves_as_an_isolated_stack(owner_inputs: dict) -> None:
    docker = shutil.which("docker")
    if not docker:
        pytest.skip("Docker Compose is unavailable; this test never starts a Docker service")
    available = subprocess.run([docker, "compose", "version"], capture_output=True, timeout=30)
    if available.returncode:
        pytest.skip("Docker Compose plugin is unavailable")
    directory = provision(**owner_inputs)
    result = subprocess.run(
        [
            docker,
            "compose",
            "--project-directory",
            str(directory),
            "--env-file",
            str(directory / ".env"),
            "-f",
            str(directory / "compose.yaml"),
            "config",
            "--format=json",
        ],
        capture_output=True,
        timeout=30,
    )
    assert result.returncode == 0, "Generated Compose did not validate; no services were started"
    parsed = json.loads(result.stdout)
    project = environment(directory)["COMPOSE_PROJECT_NAME"]
    assert parsed["name"] == project
    for name in ("api", "worker", "scheduler"):
        assert parsed["services"][name]["image"] == IMAGE
    assert not any(service.get("ports") for service in parsed["services"].values())
    assert parsed["networks"]["backend"]["internal"]
    assert all(network["name"].startswith(project + "_") for network in parsed["networks"].values())
    assert all(volume["name"].startswith(project + "_") for volume in parsed["volumes"].values())
    assert parsed["services"]["office-preview"]["tmpfs"] == [
        "/tmp:size=192m,mode=1777,noexec,nosuid,nodev",
    ]


@pytest.mark.parametrize(
    "overrides",
    [
        {"slug": "../escape"},
        {"slug": "Capitalized"},
        {"slug": "bad/slug"},
        {"slug": "admin"},
        {"origin": "https://example.test/path"},
        {"origin": "https://example.test/"},
        {"origin": "https://user@example.test"},
        {"origin": "http://example.test"},
        {"origin": "https://EXAMPLE.test"},
        {"origin": "https://example.test?query=1"},
        {"origin": "https://example.test:8443"},
        {"enabled_modules": ["assistant"]},
        {"enabled_modules": ["unknown_module"]},
        {"expires_at": "2026-12-14T00:00:00Z"},
        {"expires_at": "2027-01-14T00:00:00"},
        {"image": "workspace:latest"},
        {"preview_image": "preview:latest"},
        {"company_name": "A" * 161},
        {"product_name": "A" * 101},
    ],
)
def test_invalid_inputs_write_nothing(owner_inputs: dict, overrides: dict) -> None:
    before = set(owner_inputs["output_root"].iterdir())
    with pytest.raises(ProvisioningError):
        provision(**{**owner_inputs, **overrides})
    assert set(owner_inputs["output_root"].iterdir()) == before


def test_refuses_overwrite_and_directory_traversal(owner_inputs: dict) -> None:
    directory = provision(**owner_inputs)
    original = (directory / ".env").read_bytes()
    with pytest.raises(ProvisioningError):
        provision(**owner_inputs)
    assert (directory / ".env").read_bytes() == original
    with pytest.raises(ProvisioningError, match="parent traversal"):
        provision(**{**owner_inputs, "output_root": directory / ".."})
    with pytest.raises(ProvisioningError, match="absolute"):
        provision(**{**owner_inputs, "output_root": Path("relative")})


def test_failed_bundle_write_cleans_only_its_new_directory(
    owner_inputs: dict,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    before = set(owner_inputs["output_root"].iterdir())

    def failed_sync(descriptor: int) -> None:
        raise OSError("Simulated full disk")

    monkeypatch.setattr("scripts.saas.manage.os.fsync", failed_sync)
    with pytest.raises(OSError):
        provision(**owner_inputs)
    assert set(owner_inputs["output_root"].iterdir()) == before


def test_refuses_linked_output_or_policy(owner_inputs: dict, tmp_path: Path) -> None:
    actual = tmp_path / "actual"
    actual.mkdir()
    linked = tmp_path / "linked"
    try:
        linked.symlink_to(actual, target_is_directory=True)
    except OSError:
        pytest.skip("Creating a symlink requires Windows Developer Mode or administrator access")
    with pytest.raises(ProvisioningError, match="Symlinks"):
        provision(**{**owner_inputs, "output_root": linked})
    directory = provision(**owner_inputs)
    policy = directory / "policy" / "saas-policy.json"
    original = policy.read_bytes()
    policy.unlink()
    protected = tmp_path / "protected-policy.json"
    protected.write_bytes(original)
    policy.symlink_to(protected)
    with pytest.raises(ProvisioningError, match="Symlinks"):
        renew(**renewal_arguments(directory, owner_inputs))
    assert protected.read_bytes() == original


def test_renewal_advances_only_expiry_revision_and_issued_time(owner_inputs: dict) -> None:
    directory = provision(**owner_inputs)
    previous = load_policy(directory)["payload"]
    original_env = (directory / ".env").read_bytes()
    result = renew(**renewal_arguments(directory, owner_inputs))
    assert result["revision"] == 2
    assert result["subscriptionExpiresAt"] == "2027-02-14T00:00:00Z"
    assert {
        key: value
        for key, value in result.items()
        if key not in {"revision", "subscriptionExpiresAt", "issuedAt"}
    } == {
        key: value
        for key, value in previous.items()
        if key not in {"revision", "subscriptionExpiresAt", "issuedAt"}
    }
    assert (
        verify_policy(
            load_policy(directory),
            trusted_keys(owner_inputs["public_keys"]),
        )
        == result
    )
    assert (directory / ".env").read_bytes() == original_env
    records = [json.loads(line) for line in (directory / "audit.jsonl").read_bytes().splitlines()]
    assert [record["event"] for record in records] == [
        "tenant.provisioned",
        "subscription.renewal_prepared",
        "subscription.renewed",
    ]
    assert not (directory / ".policy-renew.lock").exists()
    assert not list((directory / "policy").glob("*.tmp"))


@pytest.mark.parametrize(
    "old_expiry,current,period,expected",
    [
        ("2027-01-31T15:30:00Z", "2027-01-01T00:00:00Z", "month", "2027-02-28T15:30:00Z"),
        ("2028-01-31T15:30:00Z", "2027-01-01T00:00:00Z", "month", "2028-02-29T15:30:00Z"),
        ("2028-02-29T15:30:00Z", "2027-01-01T00:00:00Z", "year", "2029-02-28T15:30:00Z"),
        ("2027-01-14T00:00:00Z", "2027-03-31T12:45:00Z", "month", "2027-04-30T12:45:00Z"),
    ],
)
def test_calendar_billing_period_uses_paid_expiry_or_current_utc(
    owner_inputs: dict,
    old_expiry: str,
    current: str,
    period: str,
    expected: str,
) -> None:
    directory = provision(**{**owner_inputs, "expires_at": old_expiry})
    arguments = renewal_arguments(directory, owner_inputs)
    arguments.pop("expires_at")
    result = renew(
        **{
            **arguments,
            "period": period,
            "now": datetime.fromisoformat(current.replace("Z", "+00:00")),
        }
    )
    assert result["subscriptionExpiresAt"] == expected
    assert result["revision"] == 2


def test_renewal_rejects_tampering_replay_and_nonadvancing_expiry(owner_inputs: dict) -> None:
    directory = provision(**owner_inputs)
    path = directory / "policy" / "saas-policy.json"
    original = path.read_bytes()
    arguments = renewal_arguments(directory, owner_inputs)
    with pytest.raises(ProvisioningError, match="advance"):
        renew(**{**arguments, "expires_at": "2027-01-14T00:00:00Z"})
    modified = json.loads(original)
    modified["payload"]["subscriptionExpiresAt"] = "2035-01-01T00:00:00Z"
    path.write_bytes(canonical_json(modified))
    with pytest.raises(ProvisioningError, match="signature"):
        renew(**arguments)
    path.write_bytes(original)
    renew(**arguments)
    path.write_bytes(original)
    with pytest.raises(ProvisioningError, match="audited"):
        renew(**arguments)
    assert not (directory / ".policy-renew.lock").exists()


def test_active_renewal_lock_preserves_policy(owner_inputs: dict) -> None:
    directory = provision(**owner_inputs)
    original = load_policy(directory)
    lock = directory / ".policy-renew.lock"
    lock.write_text("another owner operation")
    with pytest.raises(ProvisioningError, match="Another renewal"):
        renew(**renewal_arguments(directory, owner_inputs))
    assert load_policy(directory) == original
    assert lock.exists()


def test_failed_replace_preserves_policy_and_retry_advances_once(
    owner_inputs: dict,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    directory = provision(**owner_inputs)
    previous = load_policy(directory)

    def failed_replace(source: Path, destination: Path) -> None:
        raise OSError("Simulated interruption before replacing the policy")

    with monkeypatch.context() as patch:
        patch.setattr("scripts.saas.manage.os.replace", failed_replace)
        with pytest.raises(OSError):
            renew(**renewal_arguments(directory, owner_inputs))
    assert load_policy(directory) == previous
    assert not (directory / ".policy-renew.lock").exists()
    assert not list((directory / "policy").glob("*.tmp"))
    assert renew(**renewal_arguments(directory, owner_inputs))["revision"] == 2


def test_interrupted_completion_is_reconciled_before_next_renewal(
    owner_inputs: dict,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from scripts.saas import manage

    directory = provision(**owner_inputs)
    append = manage.append_audit

    def interrupted_append(path: Path, event: dict) -> None:
        if event["event"] == "subscription.renewed":
            raise OSError("Simulated interruption after atomic replacement")
        append(path, event)

    with monkeypatch.context() as patch:
        patch.setattr(manage, "append_audit", interrupted_append)
        with pytest.raises(OSError):
            renew(**renewal_arguments(directory, owner_inputs))
    assert load_policy(directory)["payload"]["revision"] == 2
    result = renew(
        **{**renewal_arguments(directory, owner_inputs), "expires_at": "2027-03-14T00:00:00Z"}
    )
    assert result["revision"] == 3
    records = [json.loads(line) for line in (directory / "audit.jsonl").read_bytes().splitlines()]
    recovered = [record for record in records if record.get("recovered")]
    assert len(recovered) == 1
    assert recovered[0]["revision"] == 2
    assert recovered[0]["event"] == "subscription.renewed"


def test_wrong_owner_and_not_exactly_two_trusted_keys_fail(owner_inputs: dict) -> None:
    with pytest.raises(ProvisioningError, match="does not match"):
        provision(**{**owner_inputs, "key_id": "owner-2"})
    trust_path = owner_inputs["public_keys"]
    data = json.loads(trust_path.read_bytes())
    trust_path.write_bytes(canonical_json({"owner-1": data["owner-1"]}))
    with pytest.raises(ProvisioningError, match="exactly two"):
        provision(**owner_inputs)


def test_owner_key_is_explicit_encrypted_and_never_overwritten(
    owner_inputs: dict,
    tmp_path: Path,
) -> None:
    directory = create_owner_key("owner-a", tmp_path / "owner-a", "SAAS_TEST_PASSPHRASE")
    key_content = (directory / "owner-private.pem").read_bytes()
    assert b"BEGIN ENCRYPTED PRIVATE KEY" in key_content
    with pytest.raises(TypeError):
        serialization.load_pem_private_key(key_content, password=None)
    assert isinstance(
        serialization.load_pem_private_key(key_content, password=PASSPHRASE.encode()),
        Ed25519PrivateKey,
    )
    with pytest.raises(ProvisioningError):
        create_owner_key("owner-a", directory, "SAAS_TEST_PASSPHRASE")
    assert (directory / "owner-private.pem").read_bytes() == key_content


def test_cli_does_not_print_credentials(owner_inputs: dict, capsys: pytest.CaptureFixture) -> None:
    directory = provision(**owner_inputs)
    assert main(["verify", "--tenant-dir", str(directory)]) == 0
    output = capsys.readouterr()
    for value in environment(directory).values():
        if len(value) >= 48:
            assert value not in output.out
            assert value not in output.err
    assert PASSPHRASE not in output.out + output.err


def test_verify_rejects_another_tenants_correctly_signed_policy(
    owner_inputs: dict,
    capsys: pytest.CaptureFixture,
) -> None:
    first = provision(**owner_inputs)
    second = provision(
        **{**owner_inputs, "slug": "another-company", "origin": "https://another.example"}
    )
    (first / "policy" / "saas-policy.json").write_bytes(
        (second / "policy" / "saas-policy.json").read_bytes(),
    )
    assert main(["verify", "--tenant-dir", str(first)]) == 1
    assert "does not match this tenant manifest" in capsys.readouterr().err


def test_configure_changes_only_public_modules_and_policy_metadata(owner_inputs: dict) -> None:
    directory = provision(**owner_inputs)
    original = load_policy(directory)["payload"]
    unchanged = {
        path: path.read_bytes()
        for path in directory.rglob("*")
        if path.is_file() and path.name not in {"saas-policy.json", "audit.jsonl"}
    }
    configured = configure(
        **configuration_arguments(directory, owner_inputs),
        add_modules=["grants", "feed"],
        remove_modules=["projects"],
    )
    assert set(configured["enabledModules"]) == {"home", "tasks", "grants", "feed"}
    assert configured["revision"] == 2
    assert {
        key: value
        for key, value in configured.items()
        if key not in {"enabledModules", "revision", "issuedAt"}
    } == {
        key: value
        for key, value in original.items()
        if key not in {"enabledModules", "revision", "issuedAt"}
    }
    assert all(path.read_bytes() == content for path, content in unchanged.items())
    assert (
        verify_policy(load_policy(directory), trusted_keys(owner_inputs["public_keys"]))
        == configured
    )
    assert not (directory / ".policy-renew.lock").exists()
    assert not list((directory / "policy").glob("*.tmp"))
    records = [json.loads(line) for line in (directory / "audit.jsonl").read_bytes().splitlines()]
    assert [record["event"] for record in records] == [
        "tenant.provisioned",
        "modules.configuration_prepared",
        "modules.configured",
    ]


def test_configure_hot_file_reloads_runtime_without_changing_settings(
    owner_inputs: dict,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "apps/api/src"))
    from yuksalish_api.saas_policy import current_tenant_policy, tenant_module_enabled
    from yuksalish_api.settings import Settings

    directory = provision(**owner_inputs)
    payload = load_policy(directory)["payload"]
    settings = Settings(
        _env_file=None,
        saas_enabled=True,
        saas_tenant_id=UUID(payload["tenantId"]),
        saas_policy_path=directory / "policy" / "saas-policy.json",
        saas_trusted_public_keys=trusted_keys(owner_inputs["public_keys"]),
    )
    before = current_tenant_policy(settings)
    assert before is not None and before.revision == 1
    assert tenant_module_enabled(settings, "tasks")
    configure(**configuration_arguments(directory, owner_inputs), enabled_modules=["feed"])
    after = current_tenant_policy(settings)
    assert after is not None and after.revision == 2
    assert after.enabled_modules == ("feed", "home")
    assert not tenant_module_enabled(settings, "tasks")
    assert tenant_module_enabled(settings, "feed")
    assert after.subscription_expires_at == before.subscription_expires_at


def test_configuring_expired_subscription_does_not_renew_or_reactivate_it(
    owner_inputs: dict,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "apps/api/src"))
    from yuksalish_api.saas_policy import verify_policy as runtime_verify

    instant = datetime.now(UTC)
    directory = provision(
        **{
            **owner_inputs,
            "now": instant - timedelta(days=60),
            "expires_at": (instant - timedelta(days=30)).isoformat(),
        }
    )
    previous = load_policy(directory)["payload"]
    configured = configure(
        **{**configuration_arguments(directory, owner_inputs), "now": instant}, add_modules=["feed"]
    )
    assert configured["subscriptionExpiresAt"] == previous["subscriptionExpiresAt"]
    policy = runtime_verify(
        canonical_json(load_policy(directory)),
        trusted_keys(owner_inputs["public_keys"]),
        UUID(configured["tenantId"]),
    )
    assert policy.revision == 2
    assert "feed" in policy.enabled_modules
    assert not policy.writable()
    renewed = renew(
        **{
            **renewal_arguments(directory, owner_inputs),
            "now": instant,
            "expires_at": (instant + timedelta(days=30)).isoformat(),
        }
    )
    assert renewed["revision"] == 3
    assert renewed["enabledModules"] == configured["enabledModules"]


@pytest.mark.parametrize("module", [*sorted(PRIVATE_MODULES), "unknown_module"])
def test_configure_cannot_enable_a_private_or_unknown_module(
    owner_inputs: dict, module: str
) -> None:
    directory = provision(**owner_inputs)
    previous = load_policy(directory)
    journal = (directory / "audit.jsonl").read_bytes()
    for selection in ({"add_modules": [module]}, {"enabled_modules": ["home", module]}):
        with pytest.raises(ProvisioningError, match="Only public"):
            configure(**configuration_arguments(directory, owner_inputs), **selection)
    assert load_policy(directory) == previous
    assert (directory / "audit.jsonl").read_bytes() == journal


@pytest.mark.parametrize(
    "selection",
    [
        {},
        {"remove_modules": ["home"]},
        {"add_modules": ["tasks"]},
        {"add_modules": ["feed"], "remove_modules": ["feed"]},
        {"enabled_modules": ["feed"], "add_modules": ["grants"]},
    ],
)
def test_configure_rejects_ambiguous_or_unchanged_selections(
    owner_inputs: dict,
    selection: dict,
) -> None:
    directory = provision(**owner_inputs)
    previous = load_policy(directory)
    journal = (directory / "audit.jsonl").read_bytes()
    with pytest.raises(ProvisioningError):
        configure(**configuration_arguments(directory, owner_inputs), **selection)
    assert load_policy(directory) == previous
    assert (directory / "audit.jsonl").read_bytes() == journal


def test_configure_uses_the_same_exclusive_lock_as_renewal(owner_inputs: dict) -> None:
    directory = provision(**owner_inputs)
    original = load_policy(directory)
    lock = directory / ".policy-renew.lock"
    lock.write_text("another policy operation")
    with pytest.raises(ProvisioningError, match="Another renewal"):
        configure(**configuration_arguments(directory, owner_inputs), add_modules=["feed"])
    assert load_policy(directory) == original
    assert lock.exists()


@pytest.mark.parametrize("failure", ["tampered-signature", "wrong-manifest", "wrong-owner"])
def test_configure_checks_existing_signature_identity_and_owner_key(
    owner_inputs: dict,
    failure: str,
) -> None:
    directory = provision(**owner_inputs)
    arguments = configuration_arguments(directory, owner_inputs)
    if failure == "tampered-signature":
        path = directory / "policy" / "saas-policy.json"
        envelope = load_policy(directory)
        envelope["payload"]["companyName"] = "Unsigned replacement"
        path.write_bytes(canonical_json(envelope))
    elif failure == "wrong-manifest":
        path = directory / "manifest.json"
        manifest = json.loads(path.read_bytes())
        manifest["tenantId"] = "31cda720-0151-4b64-af1e-e6b599c2e263"
        path.write_bytes(canonical_json(manifest))
    else:
        arguments["key_id"] = "owner-2"
    previous = load_policy(directory)
    journal = (directory / "audit.jsonl").read_bytes()
    with pytest.raises(ProvisioningError):
        configure(**arguments, add_modules=["feed"])
    assert load_policy(directory) == previous
    assert (directory / "audit.jsonl").read_bytes() == journal
    assert not (directory / ".policy-renew.lock").exists()


def test_configure_rejects_replay_and_shares_revision_sequence_with_renewal(
    owner_inputs: dict,
) -> None:
    directory = provision(**owner_inputs)
    path = directory / "policy" / "saas-policy.json"
    original = path.read_bytes()
    configure(**configuration_arguments(directory, owner_inputs), add_modules=["feed"])
    configured = path.read_bytes()
    path.write_bytes(original)
    with pytest.raises(ProvisioningError, match="audited"):
        configure(**configuration_arguments(directory, owner_inputs), add_modules=["calendar"])
    path.write_bytes(configured)
    assert renew(**renewal_arguments(directory, owner_inputs))["revision"] == 3
    assert (
        configure(**configuration_arguments(directory, owner_inputs), enabled_modules=[])[
            "revision"
        ]
        == 4
    )
    assert load_policy(directory)["payload"]["enabledModules"] == ["home"]


def test_configure_interrupted_completion_is_recovered_by_renewal(
    owner_inputs: dict,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from scripts.saas import manage

    directory = provision(**owner_inputs)
    append = manage.append_audit

    def interrupted_append(path: Path, event: dict) -> None:
        if event["event"] == "modules.configured":
            raise OSError("Simulated interruption after module policy replacement")
        append(path, event)

    with monkeypatch.context() as patch:
        patch.setattr(manage, "append_audit", interrupted_append)
        with pytest.raises(OSError):
            configure(**configuration_arguments(directory, owner_inputs), add_modules=["feed"])
    assert load_policy(directory)["payload"]["revision"] == 2
    audit_file = directory / "audit.jsonl"
    before_read = audit_file.read_bytes()
    assert read_tenant_policy(directory, public_keys=owner_inputs["public_keys"])["revision"] == 2
    assert audit_file.read_bytes() == before_read
    assert renew(**renewal_arguments(directory, owner_inputs))["revision"] == 3
    records = [json.loads(line) for line in audit_file.read_bytes().splitlines()]
    recovered = [record for record in records if record.get("recovered")]
    assert len(recovered) == 1
    assert recovered[0]["event"] == "modules.configured"
    assert recovered[0]["revision"] == 2


def test_configure_cli_changes_modules_and_refuses_expiry_arguments(
    owner_inputs: dict,
    capsys: pytest.CaptureFixture,
) -> None:
    directory = provision(**owner_inputs)
    original_expiry = load_policy(directory)["payload"]["subscriptionExpiresAt"]
    command = [
        "configure",
        "--tenant-dir",
        str(directory),
        "--key-id",
        owner_inputs["key_id"],
        "--private-key",
        str(owner_inputs["private_key"]),
        "--passphrase-env",
        owner_inputs["passphrase_env"],
        "--add-module",
        "feed",
    ]
    assert main(command) == 0
    assert "feed" in load_policy(directory)["payload"]["enabledModules"]
    assert load_policy(directory)["payload"]["subscriptionExpiresAt"] == original_expiry
    with pytest.raises(SystemExit) as rejected:
        main([*command, "--expires-at", "2035-01-01T00:00:00Z"])
    assert rejected.value.code == 2
    output = capsys.readouterr()
    assert PASSPHRASE not in output.out + output.err

    assert main([*command[:-2], "--storage-quota-bytes", "8000000000"]) == 0
    assert load_policy(directory)["payload"]["storageQuotaBytes"] == 8_000_000_000


def test_cli_provisions_with_an_explicit_storage_quota(
    owner_inputs: dict, provision_command: list[str]
) -> None:
    assert main([*provision_command, "--storage-quota-bytes", "20000000000"]) == 0
    policy = read_tenant_policy(
        owner_inputs["output_root"] / owner_inputs["slug"], public_keys=owner_inputs["public_keys"]
    )
    assert policy["storageQuotaBytes"] == 20_000_000_000


def test_legacy_envelope_is_verified_before_projecting_default_quota(owner_inputs: dict) -> None:
    directory = provision(**owner_inputs)
    policy_path = directory / "policy" / "saas-policy.json"
    audit_path = directory / "audit.jsonl"
    trust = trusted_keys(owner_inputs["public_keys"])
    key = unlock_private_key(owner_inputs["private_key"], PASSPHRASE.encode())
    payload = load_policy(directory)["payload"]
    del payload["storageQuotaBytes"]
    envelope = sign_policy(payload, owner_inputs["key_id"], key, trust)
    signed_bytes = canonical_json(envelope)
    policy_path.write_bytes(signed_bytes + b"\n")
    audit = json.loads(audit_path.read_bytes())
    audit["policySha256"] = hashlib.sha256(signed_bytes).hexdigest()
    audit_bytes = canonical_json(audit) + b"\n"
    audit_path.write_bytes(audit_bytes)

    assert verify_policy(load_policy(directory), trust) == payload
    assert read_tenant_policy(directory, public_keys=owner_inputs["public_keys"]) == {
        **payload,
        "storageQuotaBytes": DEFAULT_STORAGE_QUOTA_BYTES,
    }
    assert policy_path.read_bytes() == signed_bytes + b"\n"
    assert audit_path.read_bytes() == audit_bytes


def test_owner_mutations_accept_session_key_and_fence_stale_revisions(owner_inputs: dict) -> None:
    key = unlock_private_key(owner_inputs["private_key"], PASSPHRASE.encode())
    provision_args = {
        name: value
        for name, value in owner_inputs.items()
        if name not in {"private_key", "passphrase_env"}
    }
    directory = provision(**provision_args, signing_key=key)
    owner = {
        "tenant_dir": directory,
        "key_id": owner_inputs["key_id"],
        "signing_key": key,
        "public_keys": owner_inputs["public_keys"],
        "now": NOW,
    }

    configured = configure(
        **owner, add_modules=["feed"], storage_quota_bytes=10_000_000_000, expected_revision=1
    )
    assert configured["revision"] == 2
    assert configured["storageQuotaBytes"] == 10_000_000_000
    assert "feed" in configured["enabledModules"]
    assert configured["subscriptionExpiresAt"] == owner_inputs["expires_at"]
    assert read_tenant_policy(directory, public_keys=owner_inputs["public_keys"]) == configured

    audit_before = (directory / "audit.jsonl").read_bytes()
    with pytest.raises(PolicyRevisionConflict):
        renew(**owner, period="month", expected_revision=1)
    with pytest.raises(PolicyRevisionConflict):
        configure(**owner, storage_quota_bytes=50, expected_revision=1)
    assert (directory / "audit.jsonl").read_bytes() == audit_before

    renewed = renew(**owner, period="month", expected_revision=2)
    assert renewed["storageQuotaBytes"] == configured["storageQuotaBytes"]
    assert renewed["subscriptionExpiresAt"] == "2027-02-14T00:00:00Z"


@pytest.mark.parametrize("quota", [0, -1, True, 1.5, "5000000000", 9_007_199_254_740_992])
def test_storage_quota_must_be_a_bounded_whole_number(owner_inputs: dict, quota: object) -> None:
    with pytest.raises(ProvisioningError, match="Storage quota"):
        provision(**owner_inputs, storage_quota_bytes=quota)
    directory = provision(**owner_inputs)
    previous = load_policy(directory)
    with pytest.raises(ProvisioningError, match="Storage quota"):
        configure(**configuration_arguments(directory, owner_inputs), storage_quota_bytes=quota)
    assert load_policy(directory) == previous


def test_platform_reader_rejects_a_bundle_from_other_owners(owner_inputs: dict) -> None:
    directory = provision(**owner_inputs)
    other_trust = owner_inputs["output_root"] / "other-platform.json"
    other_trust.write_bytes(
        canonical_json(
            {
                owner_id: base64.b64encode(
                    Ed25519PrivateKey.generate().public_key().public_bytes_raw()
                ).decode()
                for owner_id in ["owner-1", "owner-2"]
            }
        )
    )
    with pytest.raises(ProvisioningError, match="platform owners"):
        read_tenant_policy(directory, public_keys=other_trust)


def test_simultaneous_provision_cannot_assign_the_same_hostname(owner_inputs: dict) -> None:
    ready = Barrier(2)

    def create(slug: str) -> str | None:
        ready.wait(timeout=5)
        try:
            return provision(**{**owner_inputs, "slug": slug}).name
        except PolicyOperationConflict:
            return None

    with ThreadPoolExecutor(max_workers=2) as workers:
        created = list(workers.map(create, ["first-tenant", "second-tenant"]))
    assert sum(slug is not None for slug in created) == 1
    with pytest.raises(PolicyOperationConflict, match="hostname"):
        provision(**{**owner_inputs, "slug": "third-tenant"})
    assert not (owner_inputs["output_root"] / ".tenant-provision.lock").exists()
