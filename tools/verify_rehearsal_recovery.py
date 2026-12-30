"""Verify broker recovery and durable assignment state in an isolated rehearsal."""

import argparse
import json
import ssl
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid


def docker(*args, input_text=None):
    return subprocess.check_output(
        ["docker", *args], input=input_text, encoding="utf-8", timeout=120
    ).strip()


def container(project, service):
    matches = docker(
        "ps", "--filter", f"label=com.docker.compose.project={project}",
        "--filter", f"label=com.docker.compose.service={service}", "--format", "{{.ID}}"
    ).splitlines()
    if len(matches) != 1:
        raise RuntimeError(f"Expected one running {service} in the rehearsal project.")
    return matches[0]


def wait_for(description, check, timeout=300):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if result := check():
                return result
        except (OSError, urllib.error.URLError):
            pass
        time.sleep(1)
    raise TimeoutError(f"Timed out waiting for {description}.")


def verify(args):
    address = urllib.parse.urlsplit(args.url)
    if address.scheme != "https" or address.hostname not in ("localhost", "127.0.0.1"):
        raise ValueError("Recovery verification requires the loopback HTTPS rehearsal proxy.")
    proxy = container(args.project, "proxy")
    config = json.loads(docker("inspect", proxy))[0]
    if config["Config"]["Labels"].get("org.assessor-assignment.rehearsal") != "true":
        raise ValueError("Recovery verification requires the dedicated rehearsal Compose overlay.")
    bindings = config["NetworkSettings"]["Ports"].get("8443/tcp") or []
    if not any(item["HostIp"] == "127.0.0.1" and item["HostPort"] == str(address.port or 443) for item in bindings):
        raise ValueError("--url must use the selected project's published HTTPS port.")

    api = container(args.project, "api")
    db = container(args.project, "mariadb")
    broker = container(args.project, "servicebus")
    consumer = container(args.project, "assessment-consumer")
    tls = ssl.create_default_context(cafile=args.ca)

    def request(path, user=None, body=None, expected=200):
        headers = {"X-Demo-User-Id": user} if user is not None else {}
        payload = None
        if body is not None:
            headers.update({"Idempotency-Key": str(uuid.uuid4()), "Content-Type": "application/json"})
            payload = json.dumps(body).encode()
        call = urllib.request.Request(args.url.rstrip("/") + path, data=payload, headers=headers)
        try:
            response = urllib.request.urlopen(call, context=tls, timeout=10)
        except urllib.error.HTTPError as error:
            if expected is not None and error.code != expected:
                raise
            response = error
        with response:
            assert expected is None or response.status == expected, path
            if response.headers.get_content_type() == "application/json":
                return json.load(response)
            return response.read().decode()

    def ready():
        return request("/health/ready") == "Healthy"

    wait_for("the deployment to be ready", ready)
    user = request("/api/users")["items"][0]["userId"]
    sessions = request("/api/sessions", user)["items"]
    session = next(item for item in sessions if item["status"] == "scheduled" and item["enrolledParticipantCount"] >= 10)
    roster = request(f"/api/sessions/{session['sessionId']}/participations", user)["items"]
    row = next(item for item in reversed(roster)
               if item["enrollmentStatus"] == "enrolled" and not item.get("activeAssignment"))
    participant = str(uuid.UUID(row["participationId"]))
    path = f"/api/participations/{participant}"
    candidates = request(path + "/candidates", user)
    assessor = candidates["items"][0]["assessorId"]

    started = docker("inspect", "--format", "{{.State.StartedAt}}", api)
    docker("stop", "-t", "35", broker)
    try:
        def broker_unavailable():
            return request("/health/dependencies", expected=None)["dependencies"]["broker"] == "Unhealthy"

        assert wait_for("readiness to report broker outage", broker_unavailable)
        assert request("/health/live") == "Healthy"
        result = request("/api/assignments", user, {"items": [{
            "participationId": participant, "assessorId": assessor, "expectedRevision": candidates["currentRevision"],
        }]})
        assert result["summary"]["processedCount"] == 1
        transfer_path = path + "/transfer"
        initial = request(transfer_path, user)
        assert initial["status"] == "pendingPublication"
    finally:
        docker("start", broker)

    wait_for("the broker to recover", ready)

    def confirmed():
        transfer = request(transfer_path, user)
        return transfer if transfer["status"] == "confirmed" else False

    final = wait_for("background publication and feedback", confirmed)
    assert final["eventId"] == initial["eventId"]
    assert docker("inspect", "--format", "{{.State.StartedAt}}", api) == started
    print("PASS broker outage, pending publication and recovery with the same API process and event.")

    query = f"""
        SELECT 'assignments', COUNT(*) FROM Assignments WHERE ParticipationId='{participant}'
        UNION ALL SELECT 'audit', COUNT(*) FROM AssignmentAuditLogs
            WHERE AssignmentId IN (SELECT Id FROM Assignments WHERE ParticipationId='{participant}')
        UNION ALL SELECT 'outbox', COUNT(*) FROM OutboxMessages WHERE ParticipationId='{participant}'
        UNION ALL SELECT 'feedback', COUNT(*) FROM FeedbackReceipts WHERE ParticipationId='{participant}';
    """

    def snapshot():
        rows = docker(
            "exec", "-i", db, "sh", "-c",
            'export MYSQL_PWD="$MARIADB_PASSWORD"; exec mariadb -u"$MARIADB_USER" '
            '-D "$MARIADB_DATABASE" --batch --skip-column-names',
            input_text=query,
        )
        return dict((key, int(value)) for key, value in (line.split("\t") for line in rows.splitlines()))

    before = snapshot()
    assert set(before) == {"assignments", "audit", "outbox", "feedback"}
    assert all(value >= 1 for value in before.values())
    for service in (db, consumer, api):
        docker("restart", "-t", "35", service)
        wait_for("the chain after component restart", ready)
    assert snapshot() == before
    persisted = request(transfer_path, user)
    assert persisted["eventId"] == final["eventId"] and persisted["status"] == "confirmed"
    print(f"PASS MariaDB, consumer and API restart preserved {json.dumps(before, sort_keys=True)}.")


def main():
    if not __debug__:
        raise RuntimeError("Run recovery validation with Python assertions enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--url", required=True)
    parser.add_argument("--ca", required=True)
    verify(parser.parse_args())


if __name__ == "__main__":
    main()
