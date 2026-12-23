"""Read-only public activation endpoint for customer-hosted Spacy installations."""

import argparse
import hashlib
import json
import re
import secrets
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from fastapi import FastAPI, Request, Response
from scripts.saas import manage


def create_app(*, tenant_root: Path, public_keys: Path, origin: str) -> FastAPI:
    root = manage.external_path(tenant_root, existing=True)
    trust = manage.trusted_keys(public_keys)
    hostname = urlsplit(manage.validate_origin(origin)).netloc
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)
    no_cache = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}

    @app.get("/v1/licenses/{slug}")
    def check(slug: str, request: Request) -> Response:
        token = request.headers.get("authorization", "")
        if (request.headers.get("host") != hostname
                or not re.fullmatch(r"Bearer [A-Za-z0-9_-]{43}", token)):
            return Response(status_code=404, headers=no_cache)
        try:
            directory = manage.external_path(root / manage.validate_slug(slug), existing=True)
            manifest = manage.read_json(directory / "manifest.json")
            if not isinstance(manifest, dict):
                return Response(status_code=404, headers=no_cache)
            token_digest = hashlib.sha256(token[7:].encode("ascii")).hexdigest()
            expected = manifest.get("boxTokenDigest")
            if (not isinstance(expected, str) or not re.fullmatch(r"[a-f0-9]{64}", expected)
                    or not secrets.compare_digest(expected, token_digest)):
                return Response(status_code=404, headers=no_cache)

            signed = manage.read_bytes(directory / "policy" / "saas-policy.json", limit=64 * 1024)
            policy = manage.verify_policy(json.loads(signed), trust)
            if (policy.get("licenseOrigin") != origin or policy["slug"] != slug
                    or policy["tenantId"] != manifest.get("tenantId")
                    or policy["origin"] != manifest.get("origin")):
                return Response(status_code=404, headers=no_cache)
        except (ValueError, OSError):
            return Response(status_code=404, headers=no_cache)
        headers = {**no_cache, "X-Spacy-License-Time": datetime.now(UTC).isoformat()}
        return Response(signed, media_type="application/json", headers=headers)

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tenant-root", required=True, type=Path)
    parser.add_argument("--public-keys", required=True, type=Path)
    parser.add_argument("--origin", required=True, help="Public HTTPS activation origin")
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port is out of range")
    try:
        app = create_app(
            tenant_root=args.tenant_root, public_keys=args.public_keys, origin=args.origin,
        )
    except (manage.ProvisioningError, OSError) as error:
        parser.exit(2, f"Spacy license authority configuration error: {error}\n")
    uvicorn.run(
        app, host="127.0.0.1", port=args.port, proxy_headers=False,
        access_log=False, limit_concurrency=128,
    )


if __name__ == "__main__":
    main()
