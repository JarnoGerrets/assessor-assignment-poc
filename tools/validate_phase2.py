"""Run after dotnet build -c Release. Only the Python 3 standard library is needed."""
import argparse
import json
import os
import re
import sqlite3
import subprocess
import tempfile
import time
import uuid
from collections import Counter
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCES = {"EducationalDomains", "Students", "Assessors", "Assessments",
           "AssessmentSessions", "Participations", "AssessorQualifications"}


@contextmanager
def host(work, output, project, *args, bus=None):
    name = Path(project).name
    dll = (output or ROOT / project / "bin/Release/net10.0") / (name + ".dll")
    if not dll.is_file():
        raise FileNotFoundError(dll)
    # Kestrel chooses the port. No launch profile, broker, user database or shared logs.
    command = ["dotnet", str(dll.resolve()), *args, "--urls=http://127.0.0.1:0",
               "--Logging:LogLevel:Default=Warning",
               "--Logging:EventLog:LogLevel:Default=None",
               "--Logging:LogLevel:Microsoft.Hosting.Lifetime=Information",
               "--Logging:LogLevel:Microsoft.AspNetCore.Routing.EndpointMiddleware=Information"]
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "PATH", "DOTNET_ROOT", "HOME", "USERPROFILE", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR"}}
    env.update(DOTNET_ENVIRONMENT="Development", NO_PROXY="127.0.0.1")
    if bus:
        env["SERVICE_BUS_CONNECTION_STRING"] = bus
    log = work / (name + ".log")
    with log.open("wb") as stream:
        process = subprocess.Popen(command, cwd=work, stdout=stream, stderr=subprocess.STDOUT, env=env)
        try:
            deadline = time.monotonic() + 40
            while process.poll() is None and time.monotonic() < deadline:
                match = re.search(rb"Now listening on: http://127\.0\.0\.1:(\d+)\s", log.read_bytes())
                if match:
                    yield int(match[1]), log
                    return
                time.sleep(0.05)
            raise RuntimeError(f"{name} did not start: {log.read_text(errors='replace')[-1500:]}")
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def request(port, path, body=None, headers=None, status=200):
    with closing(HTTPConnection("127.0.0.1", port, timeout=60)) as client:
        client.request("GET" if body is None else "POST", path, body, headers or {})
        response = client.getresponse()
        assert response.status == status, (path, response.status, status)
        return response.read()


def calls(source):
    # The health route is a barrier for asynchronous console output. Count only
    # business endpoints, once per execution, without logging any payloads.
    port, log = source
    marker = b"Executing endpoint 'Health checks'"
    previous = log.read_bytes().count(marker)
    request(port, "/health")
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        data = log.read_bytes()
        if data.count(marker) > previous:
            return data.count(b"Executing endpoint 'HTTP:")
        time.sleep(0.01)
    raise TimeoutError("Missing Kestrel endpoint log")


@contextmanager
def central(work, output, student, assessor):
    args = ["--ConnectionStrings:DefaultConnection=Data Source=phase2.db;Foreign Keys=True",
            "--SERVICE_BUS_CONNECTION_STRING="]
    for name, source in [("Student", student), ("Assessor", assessor)]:
        args += [f"--Sources:{name}:BaseAddress=http://127.0.0.1:{source[0]}/",
                 f"--Sources:{name}:TimeoutSeconds=10"]
    with host(work, output, "src/AssessorAssignment.Api", *args) as (port, _):
        counts = (calls(student), calls(assessor))

        def api(label, path, user=None, expected=(1, 1), items=None, status=200):
            nonlocal counts
            headers = {"X-Demo-User-Id": user} if user else {}
            body = None
            if items:
                headers.update({"Idempotency-Key": str(uuid.uuid4()), "Content-Type": "application/json"})
                body = json.dumps({"items": items})
            result = json.loads(request(port, "/api/" + path, body, headers, status))
            after = (calls(student), calls(assessor))
            measured = tuple(a - b for a, b in zip(after, counts))
            counts = after
            print(f"{label:30} student={measured[0]} assessor={measured[1]}")
            assert measured == expected, (label, measured, expected)
            if items:
                rows = result["results"]
                assert result["requestId"] == headers["Idempotency-Key"]
                assert result["summary"]["totalSubmitted"] == len(rows) == len(items)
                statuses = Counter(row["status"] for row in rows)
                for state in ("processed", "unchanged", "failed", "skipped"):
                    assert result["summary"][state + "Count"] == statuses[state]
                for i, row in enumerate(rows):
                    assert row["rowIndex"] == i and row["participationId"] == items[i]["participationId"]
                return rows
            return result

        yield api


def snapshot(work):
    # Open only the temporary database in read-only mode. Include EF's own tables.
    with closing(sqlite3.connect((work / "phase2.db").as_uri() + "?mode=ro", uri=True)) as db:
        assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        tables = [t for t, in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
        db.row_factory = sqlite3.Row
        data = {t: [dict(row) for row in db.execute(f'SELECT * FROM "{t}" ORDER BY rowid')] for t in tables}
    assert not (SOURCES | {"SourceEvents", "SourceEventPositions"}) & data.keys()
    assert set(data) == {"Assignments", "AssignmentRevisions", "AssignmentAuditLogs", "OutboxMessages",
                         "__EFMigrationsHistory", "__EFMigrationsLock"}
    migrations = ROOT / "src/AssessorAssignment.Infrastructure/Persistence/Migrations"
    expected = {p.stem for p in migrations.glob("[0-9]*.cs") if not p.name.endswith(".Designer.cs")}
    assert {row["MigrationId"] for row in data["__EFMigrationsHistory"]} == expected
    assert not re.search(r"STU-|EMP-|ASM-|Student \d|Assessor \d|studentNumber|employeeNumber|"
                         r"firstName|lastName|isCertified|isQualified|enrollmentStatus", json.dumps(data), re.I)
    return data


def create(pid, assessor, revision=0):
    return dict(participationId=pid, assessorId=assessor, expectedRevision=revision)


def change(result, kind, assessor=None):
    item = dict(participationId=result["participationId"], expectedRevision=result["currentRevision"],
                expectedActiveAssignmentId=result["assignmentId"], reason="Test " + kind)
    if assessor:
        item.update(kind=kind, replacementAssessorId=assessor)
    return item


def exercise(api, user, roster):
    enrolled = [r["participationId"] for r in roster if r["enrollmentStatus"] == "enrolled"]
    withdrawn, = [r["participationId"] for r in roster if r["enrollmentStatus"] == "withdrawn"]
    assert len(enrolled) == 29 and all(r["activeAssignment"] is None and r["revision"] == 0 for r in roster)
    first, second, third = enrolled[:3]
    candidates = api("Candidates", f"participations/{first}/candidates", user)
    a, b = [c["assessorId"] for c in candidates["items"][:2]]

    def write(label, items, suffix=""):
        expected = (1, 0) if suffix == "/terminate" else (1, 1)
        rows = api(label, "assignments" + suffix, user, expected, items)
        for item, row in zip(items, rows):
            assert row["status"] == "processed" and row["errorCode"] is None, (label, row["errorCode"])
            assert row["currentRevision"] == item["expectedRevision"] + 1
            assert row["transfer"]["status"] == "pendingPublication"
        return rows

    original, = write("Create", [create(first, a)])
    replacement, = write("Replace", [change(original, "replace", b)], "/replace")
    correction, = write("Correct", [change(replacement, "correct", a)], "/replace")
    terminated, = write("Terminate", [change(correction, "terminate")], "/terminate")
    assert terminated["assignmentId"] is None
    latest, = write("Create after termination", [create(first, b, 4)])
    pair = write("Bulk create", [create(second, a), create(third, a)])
    group = api("Group candidates", f"sessions/{roster[0]['sessionId']}/candidates?purpose=replace", user)
    assert group["totalCount"] == len(group["items"]) == len(roster)
    by_id = {row["participationId"]: row for row in group["items"]}
    for row in pair:
        snapshot = by_id[row["participationId"]]
        assert snapshot["currentRevision"] == 1 and snapshot["activeAssignmentId"] == row["assignmentId"]
        allowed = {c["assessorId"] for c in snapshot["items"]}
        assert a not in allowed and b in allowed
    replaced = write("Bulk replace", [change(row, "replace", b) for row in pair], "/replace")
    write("Bulk terminate", [change(row, "terminate") for row in replaced], "/terminate")

    # The fixture has 30 rows in this session. Exercise 300 distinct keys
    # without adding or changing source data, including a stale revision.
    items = [create(first, b, 5), create(second, a), create(withdrawn, a), create(third, a, 3)]
    items += [create(pid, a) for pid in enrolled[3:]]
    items += [create(str(uuid.uuid4()), a) for _ in range(270)]
    assert len({item["participationId"] for item in items}) == 300
    rows = api("Mixed bulk (300)", "assignments", user, items=items)
    assert Counter(row["status"] for row in rows) == dict(processed=27, unchanged=1, failed=272)
    assert rows[0]["status"] == "unchanged"
    assert rows[1]["errorCode"] == "revisionConflict" and rows[1]["currentRevision"] == 3
    assert rows[2]["errorCode"] == "participationNotEnrolled"
    assert all(r["status"] == "processed" for r in rows[3:30])
    assert all(r["errorCode"] == "resourceNotFound" and r["student"] is None
               and r["currentRevision"] is None for r in rows[30:])
    retry = create(second, a, 3)
    done, duplicate = api("Retry and duplicate", "assignments", user, items=[retry, retry])
    assert done["status"] == "processed" and done["currentRevision"] == 4
    assert duplicate["status"] == "skipped" and duplicate["errorCode"] == "duplicateParticipation"
    return [original, replacement, correction, latest]


def verify(data, user, roster, history):
    assert len(data["Assignments"]) == 36
    assert len(data["AssignmentAuditLogs"]) == len(data["OutboxMessages"]) == 39
    assert len(data["AssignmentRevisions"]) == 29
    assignments = {row["Id"].lower(): row for row in data["Assignments"]}
    audits = data["AssignmentAuditLogs"]
    assert Counter(row["Action"] for row in audits) == dict(Created=32, Replaced=3, Corrected=1, Terminated=3)
    assert all(row["PerformedBy"] == user for row in audits)
    for change_row, reason in zip(history, ["Test replace", "Test correct", "Test terminate", None]):
        stored = assignments[change_row["assignmentId"]]
        assert stored["ParticipationId"].lower() == change_row["participationId"]
        assert stored["EndReason"] == reason and (stored["EndedAt"] is None) == (reason is None)
    revisions = {row["ParticipationId"].lower(): row["Revision"] for row in data["AssignmentRevisions"]}
    assert sorted(revisions.values()) == [1] * 26 + [4, 4, 5]
    events = {(row["ParticipationId"].lower(), row["Revision"]): row for row in data["OutboxMessages"]}
    for person in roster:
        pid = person["participationId"]
        if person["enrollmentStatus"] == "withdrawn":
            assert person["revision"] == 0 and person["activeAssignment"] is None
            continue
        assert revisions[pid] == person["revision"] and person["assignmentValidity"] == "valid"
        active = person["activeAssignment"]
        assert assignments[active["assignmentId"]]["EndedAt"] is None
        for revision in range(1, revisions[pid] + 1):
            message = events[pid, revision]
            envelope = json.loads(message["Payload"])
            assert set(envelope) == {"eventId", "eventType", "schemaVersion", "occurredAt", "source", "data"}
            assert envelope["eventId"] == message["EventId"].lower()
            assert message["PublishedAt"] is None and envelope["eventType"] == "AssignmentStateChanged"
            aid = envelope["data"]["activeAssignmentId"]
            if aid:
                assert assignments[aid]["ParticipationId"].lower() == pid
            assert envelope["data"] == dict(
                participationId=pid, studentId=person["studentId"],
                sessionId=person["sessionId"], revision=revision, activeAssignmentId=aid,
                assessorId=assignments[aid]["AssessorId"].lower() if aid else None,
                assignmentRequirementMet=aid is not None,
            )
        assert aid == active["assignmentId"] and envelope["eventId"] == person["transfer"]["eventId"]
        assert person["transfer"]["status"] == "pendingPublication"


def run(work, output, student, assessor):
    with central(work, output, student, assessor) as api:
        before = snapshot(work)
        assert all(not rows for name, rows in before.items() if name != "__EFMigrationsHistory")
        users = api("Demo users", "users", expected=(0, 0))["items"]
        user, other = users[0]["userId"], users[1]["userId"]
        sessions = api("Sessions before", "sessions", user, (1, 0))["items"]
        assert len(sessions) == 6 and all(s["domain"] == users[0]["domain"] for s in sessions)
        session = next(s for s in sessions if s["status"] == "scheduled" and s["enrolledParticipantCount"] == 29)
        assert session["readiness"] == "notAssigned"
        sid = session["sessionId"]
        path = f"sessions/{sid}/participations"
        roster = api("Roster", path, user, (2, 1))["items"]
        history = exercise(api, user, roster)
        sessions = api("Sessions after", "sessions", user)["items"]
        current = next(s for s in sessions if s["sessionId"] == sid)
        assert current["readiness"] == "fullyAssigned" and current["validAssignmentCount"] == 29
        updated = api("Roster after", path, user, (2, 1))
        assert updated["session"] == current
        saved = snapshot(work)
        verify(saved, user, updated["items"], history)
    with central(work, output, student, assessor) as api:
        assert api("Restarted sessions", "sessions", user)["items"] == sessions
        assert api("Restarted roster", path, user, (2, 1))["items"] == updated["items"]
        pid = history[0]["participationId"]
        for route in [path, f"participations/{pid}/candidates", f"sessions/{sid}/candidates?purpose=correct"]:
            error = api("Other domain", route, other, (1, 0), status=404)
            assert error["error"]["code"] == "resourceNotFound"
        after = snapshot(work)
        assert after == saved
    print(f"{'Table':30} before  after")
    for name, rows in after.items():
        print(f"{name:30} {len(before[name]):6} {len(rows):6}")
    print("PASS: 29/29 valid, history, audit, revisions, outbox, restart and domain isolation")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without Python optimization to enable assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bin", type=Path, help="Optional common directory containing all three built DLLs")
    output = parser.parse_args().bin
    with tempfile.TemporaryDirectory(prefix="assignment-http-") as directory:
        work = Path(directory)
        with host(work, output, "mocks/StudentPublisher", "serve") as student, \
                host(work, output, "mocks/AssessorPublisher", "serve") as assessor:
            run(work, output, student, assessor)
