from threading import Event, Lock, Thread
from unittest import TestCase
from unittest.mock import Mock
from uuid import UUID

from cryptography.fernet import Fernet

from app.core.supabase_auth import InvalidIdentityError, SupabaseAuth, TokenPair, VerifiedIdentity
from app.repositories.session_repository import SessionRecord
from app.services.web_sessions import SessionRenewalInProgress, WebSessions

SUBJECT = UUID(int=99)


class SessionMemory:
    def __init__(self, clock):
        self.clock = clock
        self.mutex = Lock()
        self.row = None
        self.absolute = 0
        self.seen = 0

    def create(self, digest, subject, sealed, expires, lifetime, idle):
        self.row = SessionRecord(subject, sealed, expires, 0, False)
        self.absolute = self.clock() + lifetime
        self.seen = self.clock()

    def read(self, digest, idle):
        return self.row if self.clock() < min(self.seen + idle, self.absolute) else None

    def claim(self, digest, idle, version):
        with self.mutex:
            row = self.read(digest, idle)
            if not row or row.version != version or row.refreshing:
                return False
            self.row = SessionRecord(row.subject, row.sealed, row.expires, version, True)
            return True

    def complete(self, digest, idle, version, sealed, expires):
        row = self.read(digest, idle)
        if not row or not row.refreshing or row.version != version:
            return False
        self.row = SessionRecord(row.subject, sealed, expires, version + 1, False)
        return True

    def touch(self, digest, idle):
        if self.read(digest, idle) is None:
            return False
        self.seen = self.clock()
        return True

    def close(self, digest):
        row, self.row = self.row, None
        return row.sealed if row else None


class WebSessionTests(TestCase):
    def setUp(self):
        self.now = 100
        clock = lambda: self.now
        self.repository = SessionMemory(clock)
        self.identity = Mock(spec=SupabaseAuth)
        self.identity.refresh.return_value = TokenPair("new-access", "new-refresh")
        self.identity.verify.return_value = VerifiedIdentity(SUBJECT, "session@example.test", 125, True)
        self.sessions = WebSessions(self.repository, self.identity, Fernet(Fernet.generate_key()), 30, 90, clock)
        self.handle, self.expires = self.sessions.create(SUBJECT, TokenPair("old-access", "old-refresh"), 110)

    def test_handle_inactivity_and_touch(self):
        self.assertTrue(self.handle.startswith("s1_"))
        self.assertNotIn("old-refresh", self.repository.row.sealed)
        self.now = 104
        self.assertEqual(self.sessions.access_token(self.handle), "old-access")
        self.assertEqual(self.repository.seen, 100)
        self.sessions.touch(self.handle)
        self.assertEqual(self.repository.seen, 104)
        self.now = 134
        with self.assertRaises(InvalidIdentityError):
            self.sessions.access_token(self.handle)
        self.identity.refresh.assert_not_called()

    def test_refresh_rotates_and_uses_the_new_refresh_token(self):
        self.now = 111
        self.assertEqual(self.sessions.access_token(self.handle), "new-access")
        self.identity.refresh.assert_called_once_with("old-refresh")
        self.now = 126
        self.identity.verify.return_value = VerifiedIdentity(SUBJECT, "session@example.test", 140, True)
        self.sessions.access_token(self.handle)
        self.identity.refresh.assert_called_with("new-refresh")

    def test_refresh_in_parallel_claimed_once(self):
        self.now = 111
        entered, resume = Event(), Event()
        result = []

        def refresh(_):
            entered.set()
            if not resume.wait(3):
                raise AssertionError("Concurrent test was not released")
            return TokenPair("new-access", "new-refresh")

        self.identity.refresh.side_effect = refresh
        worker = Thread(target=lambda: result.append(self.sessions.access_token(self.handle)))
        worker.start()
        try:
            self.assertTrue(entered.wait(3))
            with self.assertRaises(SessionRenewalInProgress):
                self.sessions.access_token(self.handle)
        finally:
            resume.set()
            worker.join(3)
        self.assertEqual(result, ["new-access"])
        self.assertEqual(self.sessions.access_token(self.handle), "new-access")
        self.identity.refresh.assert_called_once()

    def test_interrupted_renewal_never_reuses_the_old_token(self):
        self.now = 111
        digest = self.sessions._digest(self.handle)
        self.assertTrue(self.repository.claim(digest, self.sessions.idle, 0))
        with self.assertRaises(SessionRenewalInProgress):
            self.sessions.access_token(self.handle)
        self.repository.close(digest)  # Models the RPC excluding the expired claim.
        with self.assertRaises(InvalidIdentityError):
            self.sessions.access_token(self.handle)
        self.identity.refresh.assert_not_called()

    def test_logout_without_session_cannot_confirm_provider_revocation(self):
        self.repository.close(self.sessions._digest(self.handle))
        with self.assertRaises(InvalidIdentityError):
            self.sessions.logout(self.handle)
        self.identity.sign_out.assert_not_called()

    def test_invalid_refresh_and_logout_revoke_handle(self):
        self.now = 111
        self.identity.refresh.side_effect = InvalidIdentityError()
        with self.assertRaises(InvalidIdentityError):
            self.sessions.access_token(self.handle)
        self.assertIsNone(self.repository.row)
        handle, _ = self.sessions.create(SUBJECT, TokenPair("current-access", "current-refresh"), 125)
        self.sessions.logout(handle)
        self.identity.sign_out.assert_called_once_with("current-access")
        with self.assertRaises(InvalidIdentityError):
            self.sessions.access_token(handle)
