"""Dedicated HTTPS reverse-proxied read-only connector process, one worker."""

from fastapi import FastAPI

from .config import ConnectorSettings
from .pilot import create_app


def create_connector_app(settings: ConnectorSettings | None = None) -> FastAPI:
    return create_app(settings or ConnectorSettings())


def run() -> None:
    import uvicorn

    uvicorn.run(
        create_connector_app(),
        # Private Docker network; no host port is published.
        host="0.0.0.0",  # nosec B104
        port=5191,
        workers=1,
        access_log=False,
        proxy_headers=False,
    )


if __name__ == "__main__":
    run()
