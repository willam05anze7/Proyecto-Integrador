from io import BytesIO
from typing import Literal

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_MULTIPART_BYTES = MAX_IMAGE_BYTES + 16 * 1024
MAX_IMAGE_PIXELS = 20_000_000

ImageExtension = Literal["jpg", "png", "webp"]
FORMATS: dict[str, tuple[str, ImageExtension]] = {
    "image/jpeg": ("JPEG", "jpg"),
    "image/png": ("PNG", "png"),
    "image/webp": ("WEBP", "webp"),
}


class ImageDecoderUnavailable(Exception):
    pass


def image_extension(mime: str, content: bytes) -> ImageExtension | None:
    expected = FORMATS.get(mime)
    if not expected or not 0 < len(content) <= MAX_IMAGE_BYTES:
        return None
    signatures = {
        "image/jpeg": b"\xff\xd8\xff",
        "image/png": b"\x89PNG\r\n\x1a\n",
        "image/webp": b"RIFF",
    }
    if not content.startswith(signatures[mime]):
        return None
    try:
        from PIL import Image
    except ImportError as error:
        raise ImageDecoderUnavailable() from error

    image_format, extension = expected
    try:
        with Image.open(BytesIO(content), formats=[image_format]) as image:
            if image.width * image.height > MAX_IMAGE_PIXELS or getattr(image, "is_animated", False):
                return None
            image.verify()
        with Image.open(BytesIO(content), formats=[image_format]) as image:
            image.load()
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        return None
    return extension


class LimitImageRequest:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope.get("path", "").rstrip("/")
        bounded = path == "/api/v1/operation-evidence" or (
            path.startswith("/api/v1/vehicles/") and path.endswith("/image")
        ) or (
            path.startswith("/api/v1/incidents/") and path.endswith("/evidence")
        )
        if scope["type"] != "http" or scope.get("method") != "POST" or not bounded:
            await self.app(scope, receive, send)
            return

        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(body) + len(chunk) > MAX_MULTIPART_BYTES:
                response = JSONResponse({"detail": "La imagen no puede superar los 5 MiB."}, status_code=413)
                await response(scope, receive, send)
                return
            body.extend(chunk)
            if not message.get("more_body"):
                break

        delivered = False

        async def replay():
            nonlocal delivered
            if delivered:
                return await receive()
            delivered = True
            return {"type": "http.request", "body": bytes(body), "more_body": False}

        await self.app(scope, replay, send)
