import contextlib
import io
import json
import unittest
import uuid
from unittest.mock import patch
from urllib.parse import urlsplit

from tools import deployment_smoke


ORIGIN = "https://localhost"
PARTICIPATION = "24b6a419-1628-434b-8e37-62f879d57ae5"
ASSIGNMENT = "1063c8c0-1816-4603-8ea6-1f3a322115c1"
OTHER_ASSIGNMENT = "d1f37738-3c88-436e-8725-4def3b5695e0"
DETAILS = f"/api/participations/{PARTICIPATION}"
CREATE_EVENT = "74e781b2-bb9b-44b7-9e45-471875aec144"
TERMINATE_EVENT = "447ed4f3-a478-4315-98c1-1b7a2946104f"


class Clock:
    def __init__(self):
        self.seconds = 0

    def monotonic(self):
        return self.seconds

    def sleep(self, seconds):
        self.seconds += seconds


class SmokeTarget:
    def __init__(self, clock):
        self.clock = clock
        self.calls = []
        self.active_id = None
        self.revision = 8
        self.created = False
        self.terminated = False
        self.create_feedback = "confirmed"
        self.cleanup_feedback = "confirmed"
        self.before_cleanup_read = None
        self.break_asset = False
        self.break_create_transfer = False
        self.lose_create_response = False
        self.cleanup_write_error = False
        self.concurrent_cleanup_write = False

    def open(self, request, timeout):
        path = urlsplit(request.full_url).path
        body = json.loads(request.data) if request.data is not None else None
        key = request.get_header("Idempotency-key")
        self.calls.append((path, body, key, self.clock.monotonic(), timeout))
        value = self.reply(path, body, key)
        return io.BytesIO(value if isinstance(value, bytes) else json.dumps(value).encode())

    def reply(self, path, body, key):
        if path == "/":
            return b"" if self.break_asset else b'<select id="user"></select>'
        if path == "/js/app.js":
            return b"startApp()"
        if path == "/vendor/signalr-10.0.0/signalr.min.js":
            return b"x" * 1001
        if path == "/health/dependencies":
            return {"dependencies": dict.fromkeys(("database", "student-source", "assessor-source", "broker"), "Healthy")}
        if path == "/api/users":
            return {"items": [{"userId": "demo-user"}]}
        if path == "/api/sessions":
            return {"items": [{"status": "scheduled", "sessionId": "demo-session"}]}
        if path == "/api/sessions/demo-session/participations":
            return {"items": [{"participationId": PARTICIPATION, "revision": self.revision,
                               "activeAssignment": None, "availableActions": ["assign"]}]}
        if path == DETAILS + "/candidates":
            return {"items": [{"assessorId": "demo-assessor"}]}
        if path == "/api/assignments":
            assert body["items"][0]["expectedRevision"] == self.revision
            self.created = True
            self.active_id = ASSIGNMENT
            self.revision += 1
            if self.lose_create_response:
                raise TimeoutError
            return self.result(key, CREATE_EVENT, self.break_create_transfer)
        if path == DETAILS + "/transfer":
            return {"eventId": TERMINATE_EVENT if self.terminated else CREATE_EVENT, "revision": self.revision,
                    "status": self.cleanup_feedback if self.terminated else self.create_feedback}
        if path == DETAILS:
            if self.before_cleanup_read:
                self.before_cleanup_read(self)
            return {"participation": {"participationId": PARTICIPATION, "revision": self.revision,
                                      "activeAssignment": {"assignmentId": self.active_id} if self.active_id else None}}
        if path == "/api/assignments/terminate":
            if self.cleanup_write_error:
                raise TimeoutError
            if self.concurrent_cleanup_write:
                self.active_id = OTHER_ASSIGNMENT
                self.revision += 1
            item = body["items"][0]
            if item["expectedRevision"] != self.revision or item["expectedActiveAssignmentId"] != self.active_id:
                return {"requestId": key, "results": [{"participationId": PARTICIPATION, "status": "failed"}]}
            self.terminated = True
            self.active_id = None
            self.revision += 1
            return self.result(key, TERMINATE_EVENT)
        raise AssertionError(f"Unexpected smoke request: {path}")

    def result(self, key, event, no_transfer=False):
        return {"requestId": key, "results": [{"participationId": PARTICIPATION, "status": "processed",
                                              "assignmentId": self.active_id, "currentRevision": self.revision,
                                              "transfer": None if no_transfer else {"eventId": event}}]}


class DeploymentSmokeTests(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.target = SmokeTarget(self.clock)
        self.stdout = io.StringIO()
        self.stderr = io.StringIO()
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(deployment_smoke, "time", self.clock))
        stack.enter_context(patch.object(deployment_smoke, "build_opener", return_value=self.target))
        stack.enter_context(patch.object(deployment_smoke.ssl, "create_default_context"))
        stack.enter_context(contextlib.redirect_stdout(self.stdout))
        stack.enter_context(contextlib.redirect_stderr(self.stderr))

    def run_smoke(self):
        try:
            deployment_smoke.smoke(ORIGIN, None, timeout=4, cleanup_timeout=3)
        except deployment_smoke.SMOKE_ERRORS as error:
            deployment_smoke.report_failure(error)
            raise

    def assert_cleaned(self):
        self.assertTrue(self.target.terminated)
        self.assertIsNone(self.target.active_id)
        create, terminate = [call for call in self.target.calls if call[1] is not None]
        self.assertEqual(terminate[1]["items"][0], {
            "participationId": PARTICIPATION, "expectedRevision": 9,
            "expectedActiveAssignmentId": ASSIGNMENT, "reason": "Deployment smoke cleanup"
        })
        self.assertTrue(uuid.UUID(create[2]).int)
        self.assertTrue(uuid.UUID(terminate[2]).int)
        self.assertNotEqual(create[2], terminate[2])

    def assert_no_termination(self):
        self.assertNotIn("/api/assignments/terminate", [call[0] for call in self.target.calls])

    def test_successful_assignment_and_termination_are_confirmed(self):
        self.run_smoke()
        self.assert_cleaned()
        self.assertIn("PASS assignment and termination confirmed", self.stdout.getvalue())

    def test_failed_assignment_feedback_still_terminates(self):
        self.target.create_feedback = "failed"
        with self.assertRaisesRegex(RuntimeError, "consumer returned failed feedback"):
            self.run_smoke()
        self.assert_cleaned()
        self.assertNotIn("PASS assignment and termination", self.stdout.getvalue())

    def test_exhausted_functional_deadline_still_allows_cleanup(self):
        self.target.create_feedback = "awaitingFeedback"
        with self.assertRaisesRegex(RuntimeError, "Timed out waiting for confirmed assignment feedback"):
            self.run_smoke()
        self.assert_cleaned()
        cleanup = next(call for call in self.target.calls if call[0] == DETAILS)
        self.assertEqual(cleanup[3:], (4, 3))

    def test_consumer_observation_timeout_also_cleans_up(self):
        self.target.create_feedback = "unconfirmed"
        with self.assertRaisesRegex(RuntimeError, "Timed out waiting for confirmed assignment feedback"):
            self.run_smoke()
        self.assert_cleaned()

    def test_failure_before_creation_has_no_cleanup(self):
        self.target.break_asset = True
        with self.assertRaisesRegex(RuntimeError, "frontend shell is missing"):
            self.run_smoke()
        self.assertFalse(self.target.created)
        self.assert_no_termination()

    def test_failure_after_creation_without_event_identity_still_cleans_up(self):
        self.target.break_create_transfer = True
        with self.assertRaisesRegex(RuntimeError, "did not emit a transfer event"):
            self.run_smoke()
        self.assert_cleaned()

    def test_ambiguous_creation_does_not_infer_assignment_ownership(self):
        self.target.lose_create_response = True
        with self.assertRaisesRegex(RuntimeError, "request to /api/assignments failed"):
            self.run_smoke()
        self.assertTrue(self.target.created)
        self.assert_no_termination()
        self.assertIn("creation outcome is unknown", self.stderr.getvalue())
        self.assertIn(PARTICIPATION, self.stderr.getvalue())

    def test_already_terminated_assignment_is_not_terminated_again(self):
        self.target.create_feedback = "failed"
        self.target.before_cleanup_read = lambda target: setattr(target, "active_id", None)
        with self.assertRaisesRegex(RuntimeError, "consumer returned failed feedback"):
            self.run_smoke()
        self.assert_no_termination()
        self.assertNotIn("cleanup failed", self.stderr.getvalue())

    def test_changed_assignment_or_revision_is_never_terminated(self):
        for field, value in (("active_id", OTHER_ASSIGNMENT), ("revision", 10)):
            with self.subTest(field=field):
                self.target.before_cleanup_read = lambda target: setattr(target, field, value)
                self.target.revision = 8
                self.target.calls.clear()
                with self.assertRaisesRegex(RuntimeError, "cleanup did not complete"):
                    self.run_smoke()
                self.assert_no_termination()
                self.assertIn("Assignment or revision changed", self.stderr.getvalue())

    def test_api_optimistic_conflict_prevents_cleanup_after_the_read(self):
        self.target.concurrent_cleanup_write = True
        with self.assertRaisesRegex(RuntimeError, "cleanup did not complete"):
            self.run_smoke()
        self.assertEqual(OTHER_ASSIGNMENT, self.target.active_id)
        self.assertFalse(self.target.terminated)
        self.assertIn("Termination was not confirmed as committed", self.stderr.getvalue())

    def test_cleanup_request_failure_reports_assignment_and_revision(self):
        self.target.cleanup_write_error = True
        with self.assertRaisesRegex(RuntimeError, "cleanup did not complete"):
            self.run_smoke()
        self.assertEqual(ASSIGNMENT, self.target.active_id)
        self.assertIn(f"assignment {ASSIGNMENT}, revision 9", self.stderr.getvalue())

    def test_cleanup_feedback_timeout_reports_committed_termination(self):
        self.target.cleanup_feedback = "awaitingFeedback"
        with self.assertRaisesRegex(RuntimeError, "cleanup did not complete"):
            self.run_smoke()
        self.assert_cleaned()
        self.assertEqual(3, self.clock.monotonic())
        self.assertIn("Termination committed locally, but feedback was not confirmed", self.stderr.getvalue())

    def test_cleanup_failure_does_not_replace_original_failure(self):
        self.target.create_feedback = "failed"
        self.target.cleanup_write_error = True
        with self.assertRaisesRegex(RuntimeError, "^Assessment consumer returned failed feedback$"):
            self.run_smoke()
        primary, cleanup = self.stderr.getvalue().splitlines()
        self.assertEqual(primary, "Deployment smoke failed: Assessment consumer returned failed feedback")
        self.assertIn("Deployment smoke cleanup failed", cleanup)
        self.assertNotIn("PASS assignment and termination", self.stdout.getvalue())


if __name__ == "__main__":
    unittest.main()
