from hashlib import sha256
import logging
import re
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import httpx
from postgrest.exceptions import APIError
from storage3.exceptions import StorageException
from supabase import Client

from app.core.image_upload import image_extension
from app.models.user import UserProfile
from app.services.delivery_service import DeliveryUnavailable
from app.services.operation_evidence import InvalidEvidenceFile, SIGNED_SECONDS

logger = logging.getLogger(__name__)


class IncidentEvidenceService:
    def __init__(self, client: Client, bucket: str) -> None:
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", bucket) or bucket == "vehiculos":
            raise DeliveryUnavailable()
        self.client = client
        self.bucket = bucket

    def call(self, actor: UserProfile, incident: int, evidence: UUID, action: str, **data: object) -> object:
        if actor.tipo_perfil == "empleado" and actor.id_sucursal is None:
            raise DeliveryUnavailable()
        return self.client.rpc("autoruta_incident_evidence", {
            "p_actor": actor.id_perfil, "p_branch": actor.id_sucursal if actor.tipo_perfil == "empleado" else None,
            "p_incident": incident, "p_id": str(evidence), "p_action": action, "p_data": data,
        }).execute().data

    def upload(self, actor: UserProfile, incident: int, evidence: UUID, mime: str, content: bytes) -> UUID:
        extension = image_extension(mime, content)
        if extension is None:
            raise InvalidEvidenceFile()
        metadata = {"bucket": self.bucket, "mime": mime, "size": len(content), "sha256": sha256(content).hexdigest()}
        state = self.call(actor, incident, evidence, "preflight", **metadata)
        if state == "registered":
            return evidence
        if state != "allowed" or self.client.storage.get_bucket(self.bucket).public is not False:
            raise DeliveryUnavailable()
        path = f"incident/{incident}/{uuid4().hex}.{extension}"
        objects = self.client.storage.from_(self.bucket)
        objects.upload(path, content, {"content-type": mime, "upsert": "false"})
        try:
            outcome = self.call(actor, incident, evidence, "register", **metadata, path=path)
        except APIError as error:
            if error.code in {"AM404", "AM409", "AM410", "AM422", "23505"}:
                try:
                    objects.remove([path])
                except (httpx.HTTPError, StorageException):
                    logger.warning("Could not compensate rejected incident evidence")
                if error.code in {"AM410", "23505"} and self.call(actor, incident, evidence, "preflight", **metadata) == "registered":
                    return evidence
            raise
        if outcome != str(evidence):
            raise DeliveryUnavailable()
        return evidence

    def access(self, actor: UserProfile, incident: int, evidence: UUID) -> dict[str, object]:
        data = self.call(actor, incident, evidence, "access")
        if not isinstance(data, dict) or data.get("bucket") != self.bucket:
            raise DeliveryUnavailable()
        path = data.get("path")
        if not isinstance(path, str) or not re.fullmatch(rf"incident/{incident}/[a-f0-9]{{32}}\.(jpg|png|webp)", path):
            raise DeliveryUnavailable()
        if self.client.storage.get_bucket(self.bucket).public is not False:
            raise DeliveryUnavailable()
        result = self.client.storage.from_(self.bucket).create_signed_url(path, SIGNED_SECONDS)
        url = result.get("signedURL") if isinstance(result, dict) else None
        parsed = urlsplit(url) if isinstance(url, str) else None
        if not parsed or parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or "/object/sign/" not in parsed.path or not parsed.query:
            raise DeliveryUnavailable()
        return {"url": url, "expires_in": SIGNED_SECONDS}
