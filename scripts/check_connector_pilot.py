"""Run the connector tests only in a disposable, loopback PostgreSQL database.

With YUKSALISH_TEST_DATABASE_URL: create a separate DB on that confirmed test service.
Without it: start and remove one labeled Docker container. Never read an office .env.
"""

import argparse
import asyncio
import os
import re
import secrets
import subprocess
import sys
import time
from pathlib import Path
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.ext.asyncio import create_async_engine

ROOT = Path(__file__).resolve().parents[1]


def command(arguments: list[str], *, env: dict[str, str] | None = None) -> str:
    result = subprocess.run(arguments, cwd=ROOT, env=env, capture_output=True, text=True)
    if result.returncode:
        # Do not print environment/connection strings on infrastructure failures.
        raise RuntimeError(f"Test infrastructure command failed: {arguments[0]}")
    return result.stdout.strip()


async def database(url: URL, name: str, *, drop: bool = False) -> None:
    if not re.fullmatch(r"yuksalish_test_connector_[a-f0-9]{16}", name):
        raise ValueError("Unexpected disposable database name")
    engine = create_async_engine(url, isolation_level="AUTOCOMMIT")
    try:
        async with engine.connect() as connection:
            # name is generated internally and validated above, never user input.
            sql = f'DROP DATABASE "{name}" WITH (FORCE)' if drop else f'CREATE DATABASE "{name}"'
            await connection.execute(text(sql))
    finally:
        await engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--full-suite", action="store_true", help="Run all Python tests with coverage"
    )
    args = parser.parse_args()
    suffix = uuid4().hex[:16]
    name = "yuksalish_test_connector_" + suffix
    container = "codex-connector-" + suffix
    own_container, own_database = False, False
    test_url: URL | None = None
    service_url: URL | None = None
    try:
        base = os.environ.get("YUKSALISH_TEST_DATABASE_URL")
        if base:
            service_url = make_url(base)
            if (
                service_url.drivername != "postgresql+asyncpg"
                or service_url.host not in {"localhost", "127.0.0.1", "::1"}
                or not re.fullmatch(r"yuksalish_test(?:_[a-z0-9_]+)?", service_url.database or "")
            ):
                raise ValueError("Only an explicitly configured loopback test service is allowed")
            asyncio.run(database(service_url, name))
            own_database = True
            test_url = service_url.set(database=name)
        else:
            password = secrets.token_urlsafe(32)
            docker_env = {**os.environ, "POSTGRES_PASSWORD": password}
            command(
                [
                    "docker",
                    "run",
                    "--detach",
                    "--rm",
                    "--name",
                    container,
                    "--label",
                    "codex.connector-test=" + suffix,
                    "--memory=256m",
                    "--cpus=1",
                    "-p",
                    "127.0.0.1::5432",
                    "-e",
                    "POSTGRES_PASSWORD",
                    "-e",
                    "POSTGRES_USER=connector_test",
                    "-e",
                    "POSTGRES_DB=" + name,
                    "postgres:17-alpine",
                ],
                env=docker_env,
            )
            own_container = True
            port = command(["docker", "port", container, "5432/tcp"]).rsplit(":", 1)[1]
            test_url = URL.create(
                "postgresql+asyncpg",
                username="connector_test",
                password=password,
                host="127.0.0.1",
                port=int(port),
                database=name,
            )
            for _ in range(60):
                ready = subprocess.run(
                    ["docker", "exec", container, "pg_isready", "-U", "connector_test", "-d", name],
                    capture_output=True,
                )
                if ready.returncode == 0:
                    break
                time.sleep(0.25)
            else:
                raise RuntimeError("Disposable PostgreSQL did not become ready")
        env = {
            **os.environ,
            "YUKSALISH_ENVIRONMENT": "test",
            "YUKSALISH_DATABASE_URL": test_url.render_as_string(hide_password=False),
            "YUKSALISH_TEST_DATABASE_URL": test_url.render_as_string(hide_password=False),
            "YUKSALISH_CONNECTOR_TEST_DATABASE_URL": test_url.render_as_string(hide_password=False),
            "PYTHONPATH": os.pathsep.join(
                str(ROOT / p)
                for p in [
                    "apps/api/src",
                    "apps/worker/src",
                    "apps/scheduler/src",
                    "modules/hisobot/importer/src",
                ]
            ),
        }
        command(
            [sys.executable, "-m", "alembic", "-c", "apps/api/alembic.ini", "upgrade", "head"],
            env=env,
        )
        print("Isolated migration ready; running synthetic OAuth/REST/MCP scenarios.", flush=True)
        pytest_args = (
            ["--tb=short"]
            if args.full_suite
            else ["--no-cov", "--tb=short", *[
                str(path.relative_to(ROOT))
                for path in sorted((ROOT / "tests/python").glob("test_connector*.py"))
            ]]
        )
        return subprocess.run(
            [sys.executable, "-m", "pytest", *pytest_args],
            cwd=ROOT,
            env=env,
        ).returncode
    finally:
        if own_database and service_url is not None:
            asyncio.run(database(service_url, name, drop=True))
        if own_container:
            label = command(
                [
                    "docker",
                    "inspect",
                    "--format",
                    '{{index .Config.Labels "codex.connector-test"}}',
                    container,
                ]
            )
            if label != suffix:
                raise RuntimeError("Container ownership changed; refusing to stop")
            command(["docker", "stop", container])


if __name__ == "__main__":
    raise SystemExit(main())
