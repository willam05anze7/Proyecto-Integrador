import base64
import hashlib
import secrets
from unicodedata import combining, normalize

HASH_ALGORITHM = "pbkdf2_sha256"
HASH_ITERATIONS = 600_000
SESSION_COOKIE_NAME = "autoruta_session"
EMPLOYEE_ROLE_KEYS = {
    "administrador": "owner",
    "vendedor": "counter",
    "entrega y recepcion": "handover",
    "mantenimiento": "maintenance",
    "cajero": "billing",
}


def normalize_role(name: str) -> str:
    return "".join(character for character in normalize("NFD", name.strip().casefold()) if not combining(character))


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived_key = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, HASH_ITERATIONS
    )
    salt_text = base64.urlsafe_b64encode(salt).decode("ascii")
    key_text = base64.urlsafe_b64encode(derived_key).decode("ascii")
    return f"{HASH_ALGORITHM}${HASH_ITERATIONS}${salt_text}${key_text}"
