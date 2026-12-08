from io import BytesIO
from unittest import TestCase
from unittest.mock import MagicMock
from uuid import uuid4

import httpx
from PIL import Image
from postgrest.exceptions import APIError

from app.core.image_upload import MAX_IMAGE_BYTES
from app.services.delivery_service import DeliveryNotFound, DeliveryUnavailable
from app.services.operation_evidence import InvalidEvidenceFile, OperationEvidence


class OperationEvidenceTests(TestCase):
    def setUp(self):
        self.client = MagicMock()
        self.client.storage.get_bucket.return_value.public = False
        self.objects = self.client.storage.from_.return_value
        self.evidence = OperationEvidence(self.client, "evidencias-operaciones")
        self.evidence_id = uuid4()
        self.args = (7, 2, uuid4(), self.evidence_id, "return", "photo", "a" * 64)
        buffer = BytesIO()
        Image.new("RGB", (40, 40)).save(buffer, "PNG")
        self.png = buffer.getvalue()

    def test_invalid_files_are_rejected_before_contacting_storage(self):
        files = (
            ("image/jpeg", self.png),
            ("image/png", self.png[:30]),
            ("image/png", b"x" * (MAX_IMAGE_BYTES + 1)),
        )
        for mime, content in files:
            with self.subTest(mime=mime, size=len(content)), self.assertRaises(InvalidEvidenceFile):
                self.evidence.upload(*self.args, mime, content)
        self.client.rpc.assert_not_called()
        self.objects.upload.assert_not_called()

    def test_rejection_compensates_only_the_object_uploaded_by_this_attempt(self):
        self.client.rpc.return_value.execute.side_effect = [
            MagicMock(data="allowed"),
            APIError({"code": "AD409", "message": "Rejected"}),
        ]
        with self.assertRaises(APIError):
            self.evidence.upload(*self.args, "image/png", self.png)
        uploaded_path = self.objects.upload.call_args.args[0]
        self.objects.remove.assert_called_once_with([uploaded_path])

    def test_uncertain_registration_preserves_the_uploaded_object(self):
        self.client.rpc.return_value.execute.side_effect = [
            MagicMock(data="allowed"),
            httpx.ReadTimeout("Response lost"),
        ]
        with self.assertRaises(DeliveryUnavailable):
            self.evidence.upload(*self.args, "image/png", self.png)
        self.objects.upload.assert_called_once()
        self.objects.remove.assert_not_called()

    def test_missing_access_authorization_never_signs_url(self):
        self.client.rpc.return_value.execute.return_value.data = None
        with self.assertRaises(DeliveryNotFound):
            self.evidence.access(7, 2, self.evidence_id)
        self.objects.create_signed_url.assert_not_called()

    def test_wrong_preparation_or_phase_does_not_reach_storage(self):
        self.client.rpc.return_value.execute.side_effect = APIError({"code": "AD404", "message": "private"})
        args = (*self.args[:4], "delivery", "signature", self.args[-1])
        with self.assertRaises(APIError):
            self.evidence.upload(*args, "image/png", self.png)
        self.assertEqual(self.client.rpc.call_args.args[1]["p_phase"], "delivery")
        self.objects.upload.assert_not_called()

    def test_register_and_replay_do_not_upload_twice(self):
        self.client.rpc.return_value.execute.side_effect = [
            MagicMock(data="allowed"), MagicMock(data=str(self.evidence_id)), MagicMock(data="registered"),
        ]
        self.assertEqual(self.evidence.upload(*self.args, "image/png", self.png), self.evidence_id)
        self.assertEqual(self.evidence.upload(*self.args, "image/png", self.png), self.evidence_id)
        self.objects.upload.assert_called_once()

    def test_concurrent_identical_registration_reuses_the_winning_evidence(self):
        self.client.rpc.return_value.execute.side_effect = [
            MagicMock(data="allowed"), APIError({"code": "AD410", "message": "Concurrent registration"}),
            MagicMock(data="registered"),
        ]
        self.assertEqual(self.evidence.upload(*self.args, "image/png", self.png), self.evidence_id)
        self.objects.remove.assert_called_once_with([self.objects.upload.call_args.args[0]])

    def test_authorized_access_uses_private_bucket_and_short_lived_url(self):
        path = "a" * 32 + "/" + "b" * 32 + ".png"
        self.client.rpc.return_value.execute.return_value.data = {"bucket": "evidencias-operaciones", "path": path}
        self.objects.create_signed_url.return_value = {"signedURL": "https://example.test/storage/v1/object/sign/test?token=test"}
        self.assertEqual(self.evidence.access(7, 2, self.evidence_id)["expires_in"], 60)
        self.objects.create_signed_url.assert_called_once_with(path, 60)
        self.client.storage.get_bucket.return_value.public = True
        with self.assertRaises(DeliveryUnavailable):
            self.evidence.access(7, 2, self.evidence_id)
        self.objects.create_signed_url.assert_called_once()

    def test_malformed_signed_response_never_leaves_the_service(self):
        self.client.rpc.return_value.execute.return_value.data = {
            "bucket": "evidencias-operaciones", "path": "a" * 32 + "/" + "b" * 32 + ".png",
        }
        for response in (None, {"signedURL": "http://example.test/object/sign/file?token=test"},
                         {"signedURL": "https://example.test/object/sign/file"}):
            with self.subTest(response=response), self.assertRaises(DeliveryUnavailable):
                self.objects.create_signed_url.return_value = response
                self.evidence.access(7, 2, self.evidence_id)
