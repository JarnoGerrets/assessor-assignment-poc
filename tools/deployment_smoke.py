"""Verify an isolated full-integration deployment with fictitious test data."""

import argparse
import json
import ssl
import sys
import time
import uuid
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def smoke(url, ca, timeout):
    target = urlsplit(url)
    require(target.scheme == "https" and target.hostname and not target.username
            and not target.password and target.path in ("", "/") and not target.query
            and not target.fragment, "--url must be an HTTPS origin without credentials")
    client = build_opener(HTTPSHandler(context=ssl.create_default_context(cafile=ca)), NoRedirect())
    deadline = time.monotonic() + timeout

    def request(path, user=None, body=None, raw=False):
        headers = {"Accept": "text/html" if raw else "application/json"}
        if user:
            headers["X-Demo-User-Id"] = user
        if body is not None:
            headers["Content-Type"] = "application/json"
            headers["Idempotency-Key"] = str(uuid.uuid4())
        remaining = deadline - time.monotonic()
        require(remaining > 0, "Smoke check exceeded its deadline")
        try:
            req = Request(url.rstrip("/") + path, headers=headers,
                          data=None if body is None else json.dumps(body).encode())
            with client.open(req, timeout=min(remaining, 15)) as response:
                return response.read() if raw else json.load(response)
        except URLError as error:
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
    transfer_path = f"/api/participations/{participation}/transfer"

    def write(path, item):
        result = request(path, user, {"items": [item]})
        require(result["summary"]["processedCount"] == 1, f"Smoke command failed at {path}")
        return result["results"][0]

    def wait_for_feedback(result):
        event_id = result["transfer"]["eventId"]
        require(event_id, "Assignment did not emit a transfer event")
        while time.monotonic() < deadline:
            transfer = request(transfer_path, user)
            if transfer["eventId"] == event_id:
                require(transfer["status"] != "failed", "Assessment consumer returned failed feedback")
                if transfer["status"] == "confirmed":
                    require(transfer["revision"] == result["currentRevision"],
                            "Feedback is for an unexpected assignment revision")
                    return
            time.sleep(1)
        raise RuntimeError("Timed out waiting for confirmed assignment feedback")

    created = write("/api/assignments", {
        "participationId": participation, "assessorId": assessor, "expectedRevision": revision
    })
    wait_for_feedback(created)
    ended = write("/api/assignments/terminate", {
        "participationId": participation, "expectedRevision": created["currentRevision"],
        "expectedActiveAssignmentId": created["assignmentId"], "reason": "Deployment smoke cleanup"
    })
    wait_for_feedback(ended)
    print("PASS assignment and termination confirmed by the consumer", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True, help="Deployed HTTPS origin")
    parser.add_argument("--ca", help="PEM certificate for the rehearsal HTTPS proxy")
    parser.add_argument("--timeout", type=int, default=120, help="Overall smoke deadline in seconds")
    args = parser.parse_args()
    if args.timeout <= 0:
        parser.error("--timeout must be positive")
    try:
        smoke(args.url, args.ca, args.timeout)
    except (RuntimeError, ValueError, OSError, KeyError, IndexError, TypeError) as error:
        print(f"Deployment smoke failed: {error}", file=sys.stderr)
        sys.exit(1)
