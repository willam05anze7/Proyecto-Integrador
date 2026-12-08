from dataclasses import dataclass
from uuid import UUID

import httpx
import jwt


class InvalidIdentityError(Exception):
    pass


class InvalidPasswordError(InvalidIdentityError):
    pass


class IdentityProviderUnavailableError(Exception):
    pass


class IdentityRateLimitedError(Exception):
    pass


class IdentityConflictError(Exception):
    pass


@dataclass(frozen=True)
class VerifiedIdentity:
    subject: UUID
    email: str
    expires_at: int
    password_authenticated: bool = False


@dataclass(frozen=True, repr=False)
class TokenPair:
    access: str
    refresh: str


class SupabaseAuth:
    def __init__(self, url: str, public_key: str, client: httpx.Client) -> None:
        self.issuer = f"{url.rstrip('/')}/auth/v1"
        self.public_key = public_key
        self.client = client

    def sign_in(self, email: str, password: str) -> str:
        return self._access_token(self._password_grant(email, password))

    def sign_in_tokens(self, email: str, password: str) -> TokenPair:
        return self._tokens(self._password_grant(email, password))

    def _password_grant(self, email: str, password: str) -> dict[str, object]:
        return self._json(self._request(
            "POST", "/token?grant_type=password", credentials={"email": email, "password": password},
        ))

    def refresh(self, refresh: str) -> TokenPair:
        response = self._request("POST", "/token?grant_type=refresh_token", credentials={"refresh_token": refresh})
        return self._tokens(self._json(response))

    @staticmethod
    def _access_token(payload: dict[str, object]) -> str:
        token = payload.get("access_token")
        if not isinstance(token, str) or not token:
            raise IdentityProviderUnavailableError()
        return token

    def _tokens(self, payload: dict[str, object]) -> TokenPair:
        refresh = payload.get("refresh_token")
        if not isinstance(refresh, str) or not refresh:
            raise IdentityProviderUnavailableError()
        return TokenPair(self._access_token(payload), refresh)

    def verify(self, token: str) -> VerifiedIdentity:
        if not token or len(token) > 3800 or token.count(".") != 2:
            raise InvalidIdentityError()

        # Auth validates the token signature using the project's signing keys.
        user = self._json(self._request("GET", "/user", token=token))
        try:
            # Only inspect claims after the project has authenticated this exact token.
            claims = jwt.decode(
                token,
                issuer=self.issuer,
                audience="authenticated",
                options={
                    "verify_signature": False,
                    "verify_iss": True,
                    "verify_aud": True,
                    "verify_exp": True,
                    "require": ["sub", "iss", "aud", "exp"],
                },
            )
            subject = UUID(claims["sub"])
            email = user["email"]
            if UUID(user["id"]) != subject or not isinstance(email, str) or not email:
                raise InvalidIdentityError()
        except (jwt.InvalidTokenError, KeyError, ValueError, TypeError, AttributeError, OverflowError) as error:
            raise InvalidIdentityError() from error
        methods = claims.get("amr")
        password_authenticated = isinstance(methods, list) and any(
            isinstance(method, dict) and method.get("method") == "password" for method in methods
        )
        return VerifiedIdentity(subject, email, int(claims["exp"]), password_authenticated)

    def sign_out(self, token: str) -> None:
        if not token or len(token) > 3800:
            raise InvalidIdentityError()
        self._request("POST", "/logout?scope=local", token=token)

    def sign_up(self, email: str, password: str, ticket: str) -> None:
        self._request("POST", "/signup", credentials={
            "email": email, "password": password, "data": {"autoruta_ticket": ticket},
        }, provisioning=True)

    def invite(self, email: str, ticket: str, server_key: str) -> None:
        self._request("POST", "/invite", server_key=server_key, credentials={
            "email": email, "data": {"autoruta_ticket": ticket},
        }, provisioning=True)

    def verify_invitation(self, token_hash: str) -> str:
        return self._verify_email_proof("invite", token_hash)

    def request_recovery(self, email: str) -> None:
        try:
            self._request("POST", "/recover", credentials={"email": email})
        except (InvalidIdentityError, IdentityRateLimitedError):
            # Provider cooldown and identity-specific errors cannot reveal account existence.
            pass

    def verify_recovery(self, token_hash: str) -> str:
        return self._verify_email_proof("recovery", token_hash)

    def _verify_email_proof(self, purpose: str, token_hash: str) -> str:
        response = self._json(self._request("POST", "/verify", credentials={
            "type": purpose, "token_hash": token_hash,
        }))
        token = response.get("access_token")
        if not isinstance(token, str) or not token:
            raise IdentityProviderUnavailableError()
        return token

    def set_password(self, token: str, password: str) -> None:
        self._request("PUT", "/user", token=token, credentials={"password": password}, provisioning=True)

    @staticmethod
    def _json(response: httpx.Response) -> dict[str, object]:
        try:
            payload = response.json()
        except ValueError as error:
            raise IdentityProviderUnavailableError() from error
        if not isinstance(payload, dict):
            raise IdentityProviderUnavailableError()
        return payload

    def _request(
        self, method: str, path: str, *, token: str | None = None,
        credentials: dict | None = None, server_key: str | None = None,
        provisioning: bool = False,
    ) -> httpx.Response:
        headers = {"apikey": server_key or self.public_key}
        if server_key and not server_key.startswith("sb_secret_"):
            headers["Authorization"] = f"Bearer {server_key}"
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        try:
            response = self.client.request(method, self.issuer + path, headers=headers, json=credentials)
        except (httpx.HTTPError, ValueError) as error:
            raise IdentityProviderUnavailableError() from error
        if response.status_code == 429:
            raise IdentityRateLimitedError()
        if path == "/token?grant_type=password" and response.status_code in {400, 401}:
            if self._json(response).get("error_code") == "invalid_credentials":
                raise InvalidPasswordError()
        if provisioning and not response.is_success:
            code = self._json(response).get("error_code")
            if code in {"email_exists", "user_already_exists", "identity_already_exists"}:
                raise IdentityConflictError()
            if code in {"weak_password", "same_password", "email_address_invalid", "validation_failed"}:
                raise InvalidIdentityError()
            raise IdentityProviderUnavailableError()
        if response.status_code in {400, 401, 403, 404, 422}:
            raise InvalidIdentityError()
        if not response.is_success:
            raise IdentityProviderUnavailableError()
        return response
