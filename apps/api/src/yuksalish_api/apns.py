import base64
import json
import time
from datetime import datetime
from enum import Enum
from uuid import UUID

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

from .settings import Settings


class PushResult(Enum):
    ACCEPTED = "accepted"
    RETRY = "retry"
    INVALID_DEVICE = "invalid_device"
    REJECTED = "rejected"


def _encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


class ApplePushClient:
    def __init__(self, settings: Settings, client: httpx.AsyncClient) -> None:
        key = serialization.load_pem_private_key(
            settings.mobile_push_private_key.get_secret_value().replace("\\n", "\n").encode(),
            password=None,
        )
        if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(
            key.curve, ec.SECP256R1,
        ):
            raise ValueError("APNs requires a P-256 signing key")
        self._key = key
        self._client = client
        self._team_id = settings.mobile_push_team_id
        self._key_id = settings.mobile_push_key_id
        self._topic = settings.mobile_push_bundle_id
        self._endpoint = (
            "https://api.sandbox.push.apple.com"
            if settings.mobile_push_environment == "sandbox"
            else "https://api.push.apple.com"
        )
        self._authorization = ""
        self._signed_at = 0

    def _bearer(self) -> str:
        now = int(time.time())
        # Apple permits reuse for up to one hour and limits frequent token rotation.
        if not self._authorization or now - self._signed_at >= 50 * 60:
            header = _encode(json.dumps({"alg": "ES256", "kid": self._key_id}).encode())
            payload = _encode(json.dumps({"iss": self._team_id, "iat": now}).encode())
            message = f"{header}.{payload}"
            r, s = decode_dss_signature(self._key.sign(message.encode(), ec.ECDSA(hashes.SHA256())))
            signature = _encode(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
            self._authorization = f"bearer {message}.{signature}"
            self._signed_at = now
        return self._authorization

    async def send(
        self, token: str, notice_id: UUID, expires: datetime, *, sound: bool,
    ) -> PushResult:
        identifier = str(notice_id)
        alert: dict[str, object] = {"alert": {
            "title": "Yuksalish Workspace",
            "body": "Новое уведомление в Workspace.",
        }}
        if sound:
            alert["sound"] = "default"
        try:
            response = await self._client.post(
                f"{self._endpoint}/3/device/{token}",
                headers={
                    "authorization": self._bearer(),
                    "apns-topic": self._topic,
                    "apns-push-type": "alert",
                    "apns-priority": "10",
                    "apns-collapse-id": identifier,
                    "apns-expiration": str(int(expires.timestamp())),
                },
                json={"aps": alert, "workspaceNotificationId": identifier},
            )
        except httpx.RequestError:
            return PushResult.RETRY
        if response.status_code == 200:
            return PushResult.ACCEPTED
        try:
            details = response.json()
        except ValueError:
            details = {}
        reason = details.get("reason") if isinstance(details, dict) else None
        if response.status_code == 410 or reason in ("BadDeviceToken", "DeviceTokenNotForTopic"):
            return PushResult.INVALID_DEVICE
        if response.status_code in (403, 429) or response.status_code >= 500:
            return PushResult.RETRY
        return PushResult.REJECTED
