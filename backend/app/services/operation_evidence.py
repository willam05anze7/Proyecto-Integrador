from hashlib import sha256
import logging
import re
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import httpx
from postgrest.exceptions import APIError
from storage3.exceptions import StorageException
from supabase import Client

from app.core.image_upload import MAX_IMAGE_BYTES, ImageDecoderUnavailable, image_extension
from app.services.delivery_service import DeliveryConflict, DeliveryNotFound, DeliveryUnavailable

EvidenceKind = Literal["photo", "signature", "document"]
Phase = Literal["delivery", "return"]
MAX_SIGNATURE_BYTES = 1024 * 1024
SIGNED_SECONDS = 60
logger = logging.getLogger(__name__)


class InvalidEvidenceFile(Exception):
    pass


class OperationEvidence:
    def __init__(self, client: Client, bucket: str) -> None:
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", bucket) or bucket == "vehiculos":
            raise DeliveryUnavailable()
        self.client = client
        self.bucket = bucket

    def upload(
        self, actor: int, branch: int, preparation: UUID, evidence: UUID,
        phase: Phase, kind: EvidenceKind, fingerprint: str, mime: str, content: bytes,
    ) -> UUID:
        if kind == "document":
            raise DeliveryUnavailable()
        limit = MAX_SIGNATURE_BYTES if kind == "signature" else MAX_IMAGE_BYTES
        if not content or len(content) > limit or (kind == "signature" and mime != "image/png"):
            raise InvalidEvidenceFile()
        try:
            extension = image_extension(mime, content)
        except ImageDecoderUnavailable as error:
            raise DeliveryUnavailable() from error
        if extension is None:
            raise InvalidEvidenceFile()
        args = {
            "p_actor": actor, "p_branch": branch, "p_preparation": str(preparation), "p_evidence": str(evidence),
            "p_phase": phase, "p_kind": kind, "p_fingerprint": fingerprint,
            "p_sha256": sha256(content).hexdigest(), "p_size": len(content), "p_mime": mime, "p_bucket": self.bucket,
        }
        status = self.client.rpc("autoruta_operation_evidence_preflight", args).execute().data
        if status == "registered":
            return evidence
        if status != "allowed":
            raise DeliveryNotFound()
        # Each attempt owns one unique object. A rejected retry cannot delete a previous upload.
        path = f"{preparation.hex}/{uuid4().hex}.{extension}"
        try:
            if self.client.storage.get_bucket(self.bucket).public is not False:
                raise DeliveryUnavailable()
            objects = self.client.storage.from_(self.bucket)
            objects.upload(path, content, {"content-type": mime, "upsert": "false"})
            try:
                result = self.client.rpc("autoruta_register_operation_evidence", args | {"p_path": path}).execute().data
            except APIError as error:
                if error.code in {"AD404", "AD409", "AD410", "AD412", "23505"}:
                    try:
                        objects.remove([path])
                    except (httpx.HTTPError, StorageException):
                        logger.warning("Could not compensate a rejected operation evidence upload")
                if error.code in {"AD410", "23505"} and self.client.rpc(
                    "autoruta_operation_evidence_preflight", args,
                ).execute().data == "registered":
                    return evidence
                raise
        except (httpx.HTTPError, StorageException) as error:
            raise DeliveryUnavailable() from error
        if result != str(evidence):
            # A malformed response may follow a committed write.
            raise DeliveryUnavailable()
        return evidence

    def access(self, actor: int, branch: int, evidence: UUID) -> dict[str, str | int]:
        data = self.client.rpc("autoruta_operation_evidence_access", {
            "p_actor": actor, "p_branch": branch, "p_evidence": str(evidence),
        }).execute().data
        if not isinstance(data, dict) or data.get("bucket") != self.bucket:
            raise DeliveryNotFound()
        path = data.get("path")
        if not isinstance(path, str) or not re.fullmatch(r"[a-f0-9]{32}/[a-f0-9]{32}\.(jpg|png|webp|pdf)", path):
            raise DeliveryConflict("referencia_de_evidencia_invalida")
        try:
            if self.client.storage.get_bucket(self.bucket).public is not False:
                raise DeliveryUnavailable()
            result = self.client.storage.from_(self.bucket).create_signed_url(path, SIGNED_SECONDS)
        except (httpx.HTTPError, StorageException) as error:
            raise DeliveryUnavailable() from error
        url = result.get("signedURL") if isinstance(result, dict) else None
        try:
            parsed = urlsplit(url) if isinstance(url, str) else None
        except ValueError as error:
            raise DeliveryUnavailable() from error
        if (
            parsed is None or parsed.scheme != "https" or not parsed.hostname
            or parsed.username is not None or parsed.password is not None
            or "/object/sign/" not in parsed.path or not parsed.query
        ):
            raise DeliveryUnavailable()
        return {"url": url, "expires_in": SIGNED_SECONDS}
