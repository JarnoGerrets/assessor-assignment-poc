"""Verify an isolated full-integration deployment with fictitious test data."""

import argparse
import json
import ssl
import sys
import time
import uuid
from http.client import HTTPException
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener


DEFAULT_TIMEOUT = 120
DEFAULT_CLEANUP_TIMEOUT = 60
SMOKE_ERRORS = (RuntimeError, ValueError, OSError, KeyError, IndexError, TypeError)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def report_failure(error):
    print(f"Deployment smoke failed: {error}", file=sys.stderr)
    if diagnostic := getattr(error, "recovery_diagnostic", None):
        print(diagnostic, file=sys.stderr)


def smoke(url, ca, timeout, cleanup_timeout=DEFAULT_CLEANUP_TIMEOUT):
    target = urlsplit(url)
    require(target.scheme == "https" and target.hostname and not target.username
            and not target.password and target.path in ("", "/") and not target.query
            and not target.fragment, "--url must be an HTTPS origin without credentials")
    client = build_opener(HTTPSHandler(context=ssl.create_default_context(cafile=ca)), NoRedirect())
    deadline = time.monotonic() + timeout

    def request(path, user=None, body=None, raw=False, *, until=deadline, key=None):
        headers = {"Accept": "text/html" if raw else "application/json"}
        if user:
            headers["X-Demo-User-Id"] = user
        if body is not None:
            headers["Content-Type"] = "application/json"
            headers["Idempotency-Key"] = key
        remaining = until - time.monotonic()
        require(remaining > 0, "Smoke check exceeded its deadline")
        try:
            req = Request(url.rstrip("/") + path, headers=headers,
                          data=None if body is None else json.dumps(body).encode())
            with client.open(req, timeout=min(remaining, 15)) as response:
                return response.read() if raw else json.load(response)
        except (URLError, OSError, HTTPException, ValueError) as error:
            status = getattr(error, "code", "unavailable")
            raise RuntimeError(f"Deployment request to {path} failed ({status})") from None

    require(b'id="user"' in request("/", raw=True), "Deployed frontend shell is missing")
    require(b"startApp" in request("/js/app.js", raw=True), "Deployed frontend module is missing")
    require(len(request("/vendor/signalr-10.0.0/signalr.min.js", raw=True)) > 1000,
            "Deployed SignalR bundle is missing")
    health = request("/health/dependencies")
    for dependency in ("database", "student-source", "assessor-source", "broker"):
        require(health["dependencies"].get(dependency) == "Healthy",
                f"Required deployment dependency is unhealthy ({dependency})")
    print("PASS deployed frontend assets and four healthy dependencies", flush=True)

    user = request("/api/users")["items"][0]["userId"]
    selected = None
    for session in request("/api/sessions", user)["items"]:
        if session["status"] != "scheduled":
            continue
        roster = request(f"/api/sessions/{session['sessionId']}/participations", user)["items"]
        for row in reversed(roster):
            if row["activeAssignment"] or "assign" not in row["availableActions"]:
                continue
            participation = row["participationId"]
            candidates = request(f"/api/participations/{participation}/candidates", user)["items"]
            if candidates:
                selected = (participation, row["revision"], candidates[0]["assessorId"])
                break
        if selected:
            break
    require(selected, "No assignable demo participation with an eligible assessor")
    participation, revision, assessor = selected
    details_path = f"/api/participations/{participation}"

    def command_row(suffix, item, until, key):
        response = request("/api/assignments" + suffix, user, {"items": [item]}, until=until, key=key)
        require(response["requestId"] == key and len(response["results"]) == 1,
                "Assignment command response did not match the smoke request")
        row = response["results"][0]
        require(row["participationId"] == participation, "Assignment command returned a different participation")
        return row

    def wait_for_feedback(result, until):
        event_id = (result.get("transfer") or {}).get("eventId")
        require(event_id, "Assignment did not emit a transfer event")
        while time.monotonic() < until:
            transfer = request(details_path + "/transfer", user, until=until)
            if transfer["eventId"] == event_id:
                require(transfer["status"] != "failed", "Assessment consumer returned failed feedback")
                require(transfer["status"] != "unconfirmed", "Timed out waiting for confirmed assignment feedback")
                if transfer["status"] == "confirmed":
                    require(transfer["revision"] == result["currentRevision"],
                            "Feedback is for an unexpected assignment revision")
                    return
            require(transfer["revision"] <= result["currentRevision"],
                    "Assignment changed before feedback for the smoke revision was confirmed")
            time.sleep(min(1, max(0, until - time.monotonic())))
        raise RuntimeError("Timed out waiting for confirmed assignment feedback")

    require(time.monotonic() < deadline, "Smoke check exceeded its deadline before assignment creation")
    create_key = str(uuid.uuid4())
    try:
        created = command_row("", {
            "participationId": participation, "assessorId": assessor, "expectedRevision": revision
        }, deadline, create_key)
        created_status = created["status"]
        require(created_status in ("processed", "failed", "unchanged", "skipped"),
                "Create response returned an unknown assignment status")
        if created_status == "processed":
            assignment = created["assignmentId"]
            require(isinstance(assignment, str) and uuid.UUID(assignment).int != 0
                    and type(created["currentRevision"]) is int and created["currentRevision"] == revision + 1,
                    "Create response did not identify the assignment and revision")
    except SMOKE_ERRORS as error:
        # A correlation key cannot prove ownership of an assignment when the create response is lost.
        error.recovery_diagnostic = (f"Smoke creation outcome is unknown for participation {participation} "
                                     f"(request {create_key}). Inspect its assignment history before manual recovery.")
        raise
    require(created_status == "processed", "Assignment creation was not processed")

    created_revision = created["currentRevision"]
    feedback_error = None
    try:
        wait_for_feedback(created, deadline)
    except BaseException as error:
        feedback_error = error
        raise
    finally:
        until = time.monotonic() + cleanup_timeout
        cleanup_key = str(uuid.uuid4())
        try:
            current = request(details_path, user, until=until)["participation"]
            require(current["participationId"] == participation, "Cleanup read returned a different participation")
            active = current["activeAssignment"]
            if active is None:
                # Another operation already ended the relationship. Leave the current revision intact.
                require(feedback_error is not None,
                        "Assignment was already terminated before cleanup could verify termination feedback")
            else:
                require(active["assignmentId"] == assignment and current["revision"] == created_revision,
                        "Assignment or revision changed before cleanup. No termination was submitted.")
                ended = command_row("/terminate", {
                    "participationId": participation, "expectedRevision": created_revision,
                    "expectedActiveAssignmentId": assignment, "reason": "Deployment smoke cleanup"
                }, until, cleanup_key)
                require(ended["status"] == "processed" and ended["currentRevision"] == created_revision + 1,
                        "Termination was not confirmed as committed. Check current state before retrying.")
                try:
                    wait_for_feedback(ended, until)
                except SMOKE_ERRORS as error:
                    raise RuntimeError(f"Termination committed locally, but feedback was not confirmed: {error}") from None
        except SMOKE_ERRORS as error:
            diagnostic = (f"Deployment smoke cleanup failed for participation {participation}, assignment {assignment}, "
                          f"revision {created_revision} (cleanup request {cleanup_key}): {error}")
            if feedback_error is not None:
                # The CLI reports this after the original exception. Cleanup must not replace it.
                feedback_error.recovery_diagnostic = diagnostic
            else:
                failure = RuntimeError("Smoke cleanup did not complete")
                failure.recovery_diagnostic = diagnostic
                raise failure from None
    print("PASS assignment and termination confirmed by the consumer", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True, help="Deployed HTTPS origin")
    parser.add_argument("--ca", help="PEM certificate for the rehearsal HTTPS proxy")
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT, help="Functional smoke deadline in seconds")
    parser.add_argument("--cleanup-timeout", type=int, default=DEFAULT_CLEANUP_TIMEOUT,
                        help="Independent cleanup deadline in seconds")
    args = parser.parse_args()
    if args.timeout <= 0 or args.cleanup_timeout <= 0:
        parser.error("--timeout and --cleanup-timeout must be positive")
    try:
        smoke(args.url, args.ca, args.timeout, args.cleanup_timeout)
    except SMOKE_ERRORS as error:
        report_failure(error)
        sys.exit(1)
