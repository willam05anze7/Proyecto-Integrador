from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest import TestCase
from unittest.mock import Mock
from uuid import UUID

from app.core.supabase_auth import (
    IdentityProviderUnavailableError, IdentityRateLimitedError, InvalidIdentityError,
    InvalidPasswordError, SupabaseAuth, VerifiedIdentity,
)
from app.models.user import CustomerProfile
from app.repositories.access_repository import AccessRepository
from app.repositories.user_repository import UserRepository
from app.services.access_control import AccessControl, AccessPolicy, TemporaryAccessBlock
from app.services.auth_service import AuthService, ProfileAccessDeniedError

SUBJECT = UUID(int=10)


class AccessControlTests(TestCase):
    def setUp(self):
        self.policy = Mock(spec=AccessRepository)
        self.identity = Mock(spec=SupabaseAuth)
        self.users = Mock(spec=UserRepository)
        self.users.find_employees.return_value = []
        self.users.find_customers.return_value = [CustomerProfile(1, "Prueba", "activo")]
        self.identity.verify.return_value = VerifiedIdentity(SUBJECT, "case@example.test", 9999999999, True)
        self.access = AccessControl(self.policy, AccessPolicy(3, 60, 30))
        self.auth = AuthService(self.users, self.identity, access=self.access)

    def test_password_failures_only_go_to_atomic_repository_operation(self):
        self.identity.sign_in.side_effect = InvalidPasswordError()
        with self.assertRaises(InvalidPasswordError):
            self.auth.login("case@example.test", "wrong")
        self.policy.failed_password.assert_called_once_with("case@example.test", 3, 60, 30)
        for failure in (IdentityProviderUnavailableError, IdentityRateLimitedError, InvalidIdentityError):
            self.identity.sign_in.side_effect = failure()
            with self.assertRaises(failure):
                self.auth.login("case@example.test", "wrong")
        self.policy.failed_password.assert_called_once()
        self.policy.successful_password.assert_not_called()

    def test_login_checks_lock_and_accepts_after_repository_reports_expiry(self):
        self.policy.successful_password.side_effect = [False, True]
        with self.assertRaises(TemporaryAccessBlock):
            self.auth.login("case@example.test", "correct")
        self.identity.sign_out.assert_called_once()
        self.assertEqual(self.auth.login("case@example.test", "correct").profile.tipo_perfil, "cliente")

    def test_existing_session_block_and_inactive_profile(self):
        self.policy.blocked.side_effect = [True, False]
        with self.assertRaises(TemporaryAccessBlock):
            self.auth.get_profile("previous-token")
        self.users.find_customers.return_value = [CustomerProfile(1, "Prueba", "inactivo")]
        with self.assertRaises(ProfileAccessDeniedError):
            self.auth.get_profile("previous-token")

    def test_parallel_bad_credentials_each_delegate_one_increment(self):
        participants = 4
        start = Barrier(participants)

        def fail(*_):
            start.wait(timeout=3)
            raise InvalidPasswordError()

        self.identity.sign_in.side_effect = fail

        def attempt():
            try:
                self.auth.login("case@example.test", "wrong")
            except InvalidPasswordError:
                return True
            return False

        with ThreadPoolExecutor(max_workers=participants) as pool:
            self.assertTrue(all(pool.map(lambda _: attempt(), range(participants))))
        self.assertEqual(self.policy.failed_password.call_count, participants)

    def test_recovery_proof_is_not_an_operational_session(self):
        self.identity.verify.return_value = VerifiedIdentity(SUBJECT, "case@example.test", 9999999999)
        with self.assertRaises(InvalidIdentityError):
            self.auth.get_profile("provider-recovery-access-token")
        self.users.find_customers.assert_not_called()
