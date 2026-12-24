"""Exercise the isolated Service Bus compose project. Start with empty subscriptions."""
import argparse
from http.client import HTTPConnection
import json
import os
import subprocess
import tempfile
import threading
import test_database
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from validate_phase2 import ROOT, change as modify, create, host, request, snapshot

BUS = ("Endpoint=sb://localhost:5673;SharedAccessKeyName=RootManageSharedAccessKey;"
       "SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;")


def probe(*args, lines=()):
    result = subprocess.run(["dotnet", "run", "--file", str(ROOT / "tools/BusProbe.cs"), "--", *args],
                            input="".join(line + "\n" for line in lines), text=True, stdout=subprocess.PIPE,
                            check=True, timeout=120)
    return [json.loads(line) for line in result.stdout.splitlines() if line.startswith("{")]


def wait(log, text, count=1, timeout=120):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if log.read_text(errors="replace").count(text) >= count:
            return
        time.sleep(0.1)
    raise TimeoutError((text, count, log.read_text(errors="replace")[-1400:]))


@contextmanager
def student_proxy(port, fixtures=None):
    # Disconnect only the central reader. The authoritative host can still mutate and send.
    offline = threading.Event()

    class Proxy(BaseHTTPRequestHandler):
        def forward(self):
            if offline.is_set():
                self.send_error(503)
                return
            body = None
            if self.headers.get("Transfer-Encoding") == "chunked":
                chunks = []
                while size := int(self.rfile.readline(), 16):
                    chunks.append(self.rfile.read(size))
                    assert self.rfile.read(2) == b"\r\n"
                body = b"".join(chunks)
            elif self.command == "POST":
                body = self.rfile.read(int(self.headers["Content-Length"]))
            if fixtures and self.path in fixtures:
                # The standard fixture has at most 29 enrolled per session.
                rows = fixtures[self.path]
                result = json.dumps({"items": [rows[k] for k in json.loads(body)["keys"]], "notFound": []})
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(result.encode())
                return
            upstream = HTTPConnection("127.0.0.1", port, timeout=15)
            try:
                upstream.request(self.command, self.path, body, {"Content-Type": "application/json"})
                reply = upstream.getresponse()
                result = reply.read()
                self.send_response(reply.status)
            finally:
                upstream.close()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(result)

        do_GET = do_POST = forward

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Proxy) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield server.server_port, offline
        finally:
            server.shutdown()
            thread.join()


def eventually(read, ready, timeout=90):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = read()
        if ready(result):
            return result
        time.sleep(0.1)
    raise TimeoutError(f"Condition at line {ready.__code__.co_firstlineno} still false after {timeout}s")


def confirmed(work, count):
    data = eventually(lambda: snapshot(work), lambda d: len(d["FeedbackReceipts"]) >= count and
                      all(m["PublishedAt"] for m in d["OutboxMessages"]), 180)
    receipts = data["FeedbackReceipts"]
    assert len(receipts) == count and all(f["Succeeded"] for f in receipts)
    assert {(f["OriginalEventId"], f["ParticipationId"], f["Revision"]) for f in receipts} == {
        (m["EventId"], m["ParticipationId"], m["Revision"]) for m in data["OutboxMessages"]}
    current = {r["ParticipationId"]: r["Revision"] for r in data["AssignmentRevisions"]}
    assert all(m["FeedbackReceivedAt"] and not m["FeedbackError"] for m in data["OutboxMessages"]
               if current[m["ParticipationId"]] == m["Revision"])
    return data


def run(work, output, student, assessor, consumer, proxy, offline, restart_database):
    def central():
        return host(work, output, "src/AssessorAssignment.Api",
                    "--Sources:Student:TimeoutSeconds=10", "--Sources:Assessor:TimeoutSeconds=10",
                    f"--Sources:Student:BaseAddress=http://127.0.0.1:{proxy}/",
                    f"--Sources:Assessor:BaseAddress=http://127.0.0.1:{assessor}/",
                    "--Logging:LogLevel:AssessorAssignment.Infrastructure.Messaging=Information", bus=BUS)

    def api(path, items=None):
        headers = {"X-Demo-User-Id": user} if user else {}
        body = None
        if items:
            headers.update({"Idempotency-Key": str(uuid.uuid4()), "Content-Type": "application/json"})
            body = json.dumps({"items": items})
        return json.loads(request(port, "/api/" + path, body, headers))

    def assign(*items):
        rows = api("assignments", items)["results"]
        assert all(r["status"] == "processed" for r in rows), rows

    def change(source, path, enabled, status=200):
        result = json.loads(request(source, "/simulation/" + path, json.dumps({"enabled": enabled}),
                                    {"Content-Type": "application/json"}, status))
        if status == 200:
            assert result["eventId"] not in ids
            ids.add(result["eventId"])
            return result["eventId"]

    def settled(source, path, enabled):
        event = change(source, path, enabled)
        wait(log, "message " + event)
        return event

    def state():
        return json.loads(request(consumer, "/api/state"))

    def check(active, changes):
        data = confirmed(work, changes)
        assert {r["ParticipationId"].lower() for r in data["Assignments"] if not r["EndedAt"]} == set(active)
        assert len(data["OutboxMessages"]) == len(data["AssignmentAuditLogs"]) == changes
        assert sum(r["Revision"] for r in data["AssignmentRevisions"]) == changes
        assert all(not m["LastError"] and not m["RetryCount"] for m in data["OutboxMessages"])
        observed = eventually(state, lambda s: s["received"] >= changes)
        assert observed["received"] == observed["processed"] == changes
        assert {a["participationId"] for a in observed["assignments"] if a["activeAssignmentId"]} == set(active)
        latest = {}
        for m in sorted(data["OutboxMessages"], key=lambda x: x["Revision"]):
            latest[m["ParticipationId"].lower()] = json.loads(m["Payload"])["data"]
        assert latest == {a["participationId"]: a for a in observed["assignments"]}
        return data

    ids = set()
    user = None
    with central() as (port, log):
        user = api("users")["items"][0]["userId"]
        session = next(s for s in api("sessions")["items"] if s["status"] == "scheduled"
                       and s["enrolledParticipantCount"] == 29)
        sid = session["sessionId"]
        path = f"sessions/{sid}/participations"
        rows = [r for r in api(path)["items"] if r["enrollmentStatus"] == "enrolled"]
        p, q, r = [row["participationId"] for row in rows[:3]]
        a, b = [c["assessorId"] for c in api(f"participations/{p}/candidates")["items"][:2]]
        assign(create(p, a))
        assign(create(q, a), create(r, b))
        assert api(path)["session"]["validAssignmentCount"] == 3
        before = check([p, q, r], 3)

    if restart_database:
        subprocess.run(test_database.COMPOSE + ["restart", "database"], check=True, timeout=90)
        subprocess.run(test_database.COMPOSE + ["up", "-d", "--wait"], check=True, timeout=90)
    with central() as (port, log):
        assert api(f"participations/{p}/transfer")["status"] == "confirmed"
        assert check([p, q, r], 3) == before
        assert api(path)["session"]["validAssignmentCount"] == 3
        print("1 PASS: individual, bulk, progress and restart")
        enroll = f"participations/{p}/enrollment"
        qualification = f"assessors/{a}/qualifications/" + session["assessment"]["assessmentId"]
        cert = f"assessors/{b}/certification"
        change(student, f"participations/{uuid.uuid4()}/enrollment", False, 404)
        change(assessor, f"assessors/{a}/qualifications/{uuid.uuid4()}", False, 404)
        withdrawal = settled(student, enroll, False)
        data = check([q, r], 4)
        audit, = [x for x in data["AssignmentAuditLogs"] if x["SourceEventId"]]
        assert audit["SourceEventId"].lower() == withdrawal and audit["Reason"] == "Participation withdrawn"
        print("2 PASS: autonomous withdrawal", withdrawal)
        settled(student, enroll, True)
        check([q, r], 4)
        assign(create(p, a, 2))
        print("3 PASS: reenrolled and explicitly assigned at revision 3")
        revoked = settled(assessor, qualification, False)
        data = check([r], 7)
        assert sum((x["SourceEventId"] or "").lower() == revoked for x in data["AssignmentAuditLogs"]) == 2
        assert api(path)["session"]["validAssignmentCount"] == 1
        settled(assessor, qualification, True)
        check([r], 7)
        assign(create(p, a, 4))
        print("4 PASS: two targeted closures, no revival")

        delayed_id = str(uuid.uuid4())
        delayed = json.dumps(dict(eventId=delayed_id, eventType="ParticipationUpserted", schemaVersion=1,
                                  occurredAt="2026-01-02T00:00:00Z", source="StudentPublisher",
                                  data=dict(participationId=p, studentId=rows[0]["studentId"], sessionId=sid,
                                            status="withdrawn", isResit=rows[0]["isResit"])))
        probe("send", "student-events", lines=[delayed, delayed])
        wait(log, "message " + delayed_id, 2)
        check([p, r], 8)
        print("5 PASS: same delayed withdrawal twice, current enrollment wins")

        offline.set()
        failure = change(student, enroll, False)
        wait(log, "MessageId=" + failure)
        check([p, r], 8)
        offline.clear()
        wait(log, "message " + failure)
        check([r], 9)
        settled(student, enroll, False)
        settled(student, enroll, True)
        check([r], 9)
        print("6 PASS: outage, no premature change, redelivery and repeated publication")

        settled(assessor, cert, False)
        check([], 10)
        settled(assessor, cert, True)
        check([], 10)
        assign(create(r, b, 2))
        baseline = check([r], 11)
        print("Certification loss and restoration PASS")

        replay_start = len(log.read_bytes())
        for project, count in [("StudentPublisher", 900), ("AssessorPublisher", 100)]:
            folder = output or ROOT / "mocks" / project / "bin/Release/net10.0"
            result = subprocess.check_output(["dotnet", str((folder / (project + ".dll")).resolve())],
                                             cwd=work, env=dict(os.environ, SERVICE_BUS_CONNECTION_STRING=BUS),
                                             text=True, timeout=240)
            assert f"Successfully published {count} events." in result, result
        for topic, count in [("student", 900), ("assessor", 100)]:
            marker = f"Completed {topic}-events message".encode()
            eventually(lambda: log.read_bytes()[replay_start:].count(marker), lambda n: n >= count, 300)
        probe("check")
        replay = log.read_bytes()[replay_start:]
        assert replay.count(b"Completed student-events message") == 900
        assert replay.count(b"Completed assessor-events message") == 100
        after = check([r], 11)
        assert after == baseline
        print("7 PASS: 900 + 100, intact business state, empty subscriptions and dead letters")
        for topic in ["student", "assessor"]:
            print(topic, log.read_text().count("Completed " + topic + "-events message"))
        print("Failed attempts", log.read_text().count("Source event processing failed"))
        print("Tables", {k: len(v) for k, v in after.items()})
        print("Revisions", sorted(row["Revision"] for row in after["AssignmentRevisions"]))
        print("Closures", [x["Reason"] for x in after["AssignmentAuditLogs"] if x["SourceEventId"]])

        assert state()["activeAssignments"] == 1
        assert snapshot(work) == after
        print("Publisher PASS: 11 automatic sends, 11 success replies, 1 active at consumer")

        schema = (work / "schema").read_text()

        def sql(statement):
            return test_database.execute(statement, schema)

        # A failed transaction cannot be observed by the publisher.
        sql("CREATE TRIGGER FailInsert BEFORE INSERT ON OutboxMessages FOR EACH ROW "
            "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='rollback'")
        request(port, "/api/assignments", json.dumps({"items": [create(q, a, 2)]}),
                {"X-Demo-User-Id": user, "Idempotency-Key": str(uuid.uuid4()), "Content-Type": "application/json"}, 500)
        sql("DROP TRIGGER FailInsert")
        assert snapshot(work) == after

        # Fail only the post-send DB write, then terminate the API with the event still pending.
        sql("CREATE TRIGGER FailAck BEFORE UPDATE ON OutboxMessages FOR EACH ROW "
            "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ack lost'")
        # Prevent early feedback from proving delivery until the publisher replays the send.
        sql("DELIMITER //\nCREATE TRIGGER DelayFeedback BEFORE INSERT ON FeedbackReceipts FOR EACH ROW "
            "BEGIN IF EXISTS (SELECT 1 FROM OutboxMessages WHERE EventId=NEW.OriginalEventId AND PublishedAt IS NULL) "
            "THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='await replay'; END IF; END//\n")
        first, = api("assignments", [create(q, a, 2)])["results"]
        assert first["transfer"]["status"] == "pendingPublication"
        event = first["transfer"]["eventId"]
        wait(log, "Outbox processing failed")
        assert eventually(state, lambda s: s["received"] == 12)["activity"][0]["eventId"] == event

    saved = snapshot(work)
    pending, = [m for m in saved["OutboxMessages"] if not m["PublishedAt"]]
    assert pending["EventId"].lower() == event
    sql("DROP TRIGGER FailAck")
    with central() as (port, log):
        repeated = eventually(state, lambda s: s["ignored"] == 1)
        assert repeated["received"] == 13 and repeated["processed"] == 12
        assert repeated["activity"][0]["eventId"] == event and repeated["activeAssignments"] == 2
        ready = confirmed(work, 13)
        sql("DROP TRIGGER DelayFeedback")
        recorded, = [m for m in ready["OutboxMessages"] if m["EventId"].lower() == event]
        for field in ("PublishedAt", "FeedbackReceivedAt"):
            assert recorded[field]
            pending[field] = recorded[field]
        deliveries = [f for f in ready["FeedbackReceipts"] if f["OriginalEventId"].lower() == event]
        assert len(deliveries) == 2
        saved["FeedbackReceipts"] = sorted(saved["FeedbackReceipts"] + deliveries, key=lambda f: f["EventId"])
        ready["FeedbackReceipts"].sort(key=lambda f: f["EventId"])
        assert ready == saved
        for kind, target in [("replace", b), ("correct", a), ("terminate", None)]:
            route = "assignments/" + ("replace" if target else "terminate")
            first, = api(route, [modify(first, kind, target)])["results"]
            assert first["status"] == "processed"
        final = eventually(state, lambda s: s["processed"] == 15)
        assert final["activeAssignments"] == 1
        assert [x["revision"] for x in final["activity"][:3]] == [6, 5, 4]
        transfer = eventually(lambda: api(f"participations/{q}")["participation"]["transfer"],
                              lambda t: t["status"] == "confirmed")
        assert transfer["status"] == "confirmed" and transfer["eventId"] == first["transfer"]["eventId"]
        assert len(snapshot(work)["AssignmentAuditLogs"]) == 15
        confirmed(work, 16)
        print("PASS rollback, accepted send with failed DB update, restart, duplicate, replace/correct/end")

        # Simulate lost publication metadata on an older revision, alongside an invalid row.
        sql("START TRANSACTION; INSERT INTO OutboxMessages "
            "(EventId, ParticipationId, Revision, EventType, Payload, CreatedAt, RetryCount) "
            "VALUES (UUID(), UUID(), 1, 'AssignmentStateChanged', '{}', 1, 0); "
            f"UPDATE OutboxMessages SET PublishedAt=NULL WHERE EventId='{uuid.UUID(event)}'; COMMIT")
        late = eventually(state, lambda s: s["ignored"] == 2)
        assert late["activity"][0]["eventId"] == event and late["assignments"] == final["assignments"]
        assert late["activeAssignments"] == 1 and late["processed"] == 15
        data = eventually(lambda: snapshot(work), lambda d: sum(bool(m["PublishedAt"]) for m in d["OutboxMessages"]) == 15)
        invalid, = [m for m in data["OutboxMessages"] if not m["PublishedAt"]]
        assert invalid["RetryCount"] == 1 and invalid["LastError"] and invalid["NextAttemptAt"]
        assert api(f"participations/{q}")["participation"]["transfer"] == transfer
        receipts = eventually(lambda: snapshot(work)["FeedbackReceipts"], lambda f: len(f) == 17)
        assert sum(f["OriginalEventId"].lower() == event for f in receipts) == 3
        assert api(f"participations/{q}/transfer") == transfer
        probe("check")
        print("PASS invalid row isolated, delayed revision ignored after termination")


@contextmanager
def broker_outage():
    project = "poc26-feedback-bus"
    container = project + "-servicebus-1"
    info = json.loads(subprocess.check_output(["docker", "inspect", container]))[0]
    labels = info["Config"]["Labels"]
    assert labels["com.docker.compose.project"] == project and labels["com.docker.compose.service"] == "servicebus"
    assert info["NetworkSettings"]["Ports"]["5672/tcp"][0]["HostPort"] == "5673"
    probe("check")
    subprocess.run(["docker", "stop", container], check=True, timeout=100)
    try:
        yield
    finally:
        subprocess.run(["docker", "start", container], check=True, timeout=100)
        for _ in range(120):
            try:
                if json.loads(request(5301, "/health"))["status"] == "healthy":
                    break
            except (OSError, AssertionError):
                pass
            time.sleep(1)
        else:
            raise TimeoutError("Isolated broker failed to recover")


def load_test(work, output, student, assessor, restart):
    fixtures = {}
    with test_database.database(work), student_proxy(student, fixtures) as (proxy, _), \
            host(work, output, "mocks/AssessmentConsumer", bus=BUS) as (consumer, _), \
            host(work, output, "src/AssessorAssignment.Api",
                 "--Sources:Student:TimeoutSeconds=10", "--Sources:Assessor:TimeoutSeconds=10",
                 "--AssignmentFeedback:TimeoutSeconds=8",
                 f"--Sources:Student:BaseAddress=http://127.0.0.1:{proxy}/",
                 f"--Sources:Assessor:BaseAddress=http://127.0.0.1:{assessor}/", bus=BUS) as (port, log):
        def state():
            return json.loads(request(consumer, "/api/state"))

        def get(user, path):
            return json.loads(request(port, "/api/" + path, headers={"X-Demo-User-Id": user["userId"]}))

        def write(user, items):
            headers = {"X-Demo-User-Id": user["userId"], "Idempotency-Key": str(uuid.uuid4()),
                       "Content-Type": "application/json"}
            result = json.loads(request(port, "/api/assignments", json.dumps({"items": items}), headers))
            assert result["summary"]["processedCount"] == len(items), result["summary"]
            return round(time.monotonic() - started, 3)

        def sample(user):
            session = next(s for s in get(user, "sessions")["items"]
                           if s["status"] == "scheduled" and s["enrolledParticipantCount"] == 29)
            path = f"/api/domains/{user['domain']['domainId']}/sessions/{session['sessionId']}/participations"
            row = next(r for r in json.loads(request(student, path)) if r["enrollmentStatus"] == "enrolled")
            candidate = get(user, f"participations/{row['participationId']}/candidates")["items"][0]
            return row, candidate["assessorId"]

        tech, business = json.loads(request(port, "/api/users"))["items"][:2]
        template, target = sample(tech)
        other, second = sample(business)
        rows = {}
        fixtures[f"/api/domains/{template['domainId']}/participations/lookup"] = rows

        def batch():
            commands = []
            for _ in range(300):
                pid = str(uuid.uuid4())
                rows[pid] = dict(template, participationId=pid, studentId=str(uuid.uuid4()),
                                 student=dict(template["student"], studentNumber=f"LOAD-{len(rows)}"))
                commands.append(create(pid, target))
            return commands

        def measure(items, baseline):
            count = len(items)
            current = eventually(state, lambda s: s["received"] >= baseline + count, 180)
            consumed = round(time.monotonic() - started, 3)
            assert current["received"] == current["processed"] == current["activeAssignments"] == baseline + count
            data = confirmed(work, baseline + count)
            assert all(len(data[t]) == baseline + count for t in
                       ["AssignmentRevisions", "Assignments", "AssignmentAuditLogs", "OutboxMessages"])
            ids = {x["participationId"] for x in items}
            messages = [m for m in data["OutboxMessages"] if m["ParticipationId"].lower() in ids]
            assert len(messages) == count and all(m["Revision"] == 1 and not m["LastError"] for m in messages)
            assert {a["participationId"]: a for a in current["assignments"] if a["participationId"] in ids} == {
                m["ParticipationId"].lower(): json.loads(m["Payload"])["data"] for m in messages}
            published = [round((m["PublishedAt"] - ticks) / 10_000_000, 3) for m in messages]
            retries = sum(m["RetryCount"] for m in messages)
            unique = {f["OriginalEventId"].lower() for f in data["FeedbackReceipts"]
                      if f["ParticipationId"].lower() in ids}
            feedback = [round((m["FeedbackReceivedAt"] - ticks) / 10_000_000, 3) for m in messages]
            print("Feedback", dict(first=min(feedback), last=max(feedback), confirmed=len(feedback)))
            assert unique == {m["EventId"].lower() for m in messages}
            print("PASS", dict(local=local, first=min(published), last=max(published), consumer=consumed,
                               attempts=count + retries, retries=retries, received=current["received"] - baseline,
                               unique=len(unique), active=current["activeAssignments"] - baseline))

        def recover():
            roster = get(tech, f"sessions/{template['sessionId']}/participations")["items"]
            extra = [r for r in roster if r["enrollmentStatus"] == "enrolled" and r["revision"] == 0][:2]
            assert len(extra) == 2

            def mode(name):
                assert json.loads(request(consumer, "/api/mode/" + name, ""))["mode"] == name

            for row, name, status, code in zip(extra, ("Failure", "Silent"), ("failed", "unconfirmed"),
                                                ("externalProcessingFailed", "feedbackTimeout")):
                pid = row["participationId"]
                path = f"participations/{pid}/transfer"
                original = json.loads(request(student, f"/api/domains/{template['domainId']}/{path[:-9]}"))
                rows[pid] = original
                mode(name)
                write(tech, [create(pid, target)])
                failed = eventually(lambda: get(tech, path), lambda t: t["status"] == status)
                assert failed["retryAllowed"] and failed["errorCode"] == code
                assert failed == get(tech, path[:-9])["participation"]["transfer"]
                if name == "Failure":
                    assert "SIMULATED_FAILURE" in failed["errorMessage"]
                before = snapshot(work)
                previous = state()
                mode("Normal")
                headers = {"X-Demo-User-Id": tech["userId"], "Idempotency-Key": str(uuid.uuid4()),
                           "Content-Type": "application/json"}
                body = json.dumps(dict(expectedRevision=1, originalEventId=failed["eventId"]))
                pending = json.loads(request(port, "/api/" + path + "/retry", body, headers))
                assert pending["status"] == "pendingPublication" and not pending["retryAllowed"]
                assert not any(pending[k] for k in ("feedbackReceivedAt", "errorCode", "errorMessage"))
                success = eventually(lambda: get(tech, path), lambda t: t["status"] == "confirmed")
                assert not success["retryAllowed"] and success["eventId"] == failed["eventId"]
                current = state()
                assert current["received"] == previous["received"] + 1
                assert current["processed"] == previous["processed"] + (name == "Failure")
                assert current["ignored"] == previous["ignored"] + (name == "Silent")
                assert current["activity"][0]["eventId"] == failed["eventId"]
                after = snapshot(work)
                for table in ("Assignments", "AssignmentRevisions", "AssignmentAuditLogs"):
                    assert before[table] == after[table]
                for data in (before, after):
                    message, = [m for m in data["OutboxMessages"] if m["ParticipationId"].lower() == pid]
                    for key in ("RetriedAt", "FeedbackReceivedAt", "FeedbackError", "PublishedAt"):
                        message.pop(key)
                assert before["OutboxMessages"] == after["OutboxMessages"]
                print("PASS", name, status, "-> pendingPublication -> confirmed, other transfers unchanged")
            probe("check")

        items = batch()
        concurrent = [create(other["participationId"], second)]
        ticks = time.time_ns() // 100 + 621355968000000000
        started = time.monotonic()
        with ThreadPoolExecutor(2) as pool:
            bulk = pool.submit(write, tech, items)
            single = pool.submit(write, business, concurrent)
            local = bulk.result()
            print("Business concurrent POST", single.result())
        measure(items + concurrent, 0)
        if not restart:
            recover()
            return

        # Keep the API, source hosts and consumer running through the entire outage.
        with broker_outage():
            items = batch()
            # Include an ordinary source row so the real detail endpoint can report the failure.
            pid = template["participationId"]
            rows[pid] = template
            items[0] = create(pid, target)
            ticks = time.time_ns() // 100 + 621355968000000000
            started = time.monotonic()
            local = write(tech, items)
            path = f"participations/{pid}"
            def transfer():
                return get(tech, path)["participation"]["transfer"]

            failed = eventually(transfer, lambda t: t["status"] == "failed")
            assert failed["errorCode"] == "publicationFailed" and not failed["retryAllowed"]
            pending = [m for m in snapshot(work)["OutboxMessages"] if not m["PublishedAt"]]
            assert len(pending) == 300 and state()["received"] == 301
            assert any(m["RetryCount"] and m["LastError"] and m["NextAttemptAt"] for m in pending)
            assert "SAS_KEY_VALUE" not in log.read_text(errors="replace") + str(pending)
            print("PASS broker offline, 300 pending")
        print("Broker healthy at", round(time.monotonic() - started, 3))
        measure(items, 301)
        assert transfer()["status"] == "confirmed"
        recover()


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without Python optimization")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bin", type=Path)
    parser.add_argument("--restart-test-database", action="store_true")
    parser.add_argument("--restart-test-broker", action="store_true")
    parser.add_argument("--load-only", action="store_true", help="Run just the planning and optional outage measurements")
    args = parser.parse_args()
    output = args.bin
    probe("check")
    with tempfile.TemporaryDirectory(prefix="assignment-bus-") as directory:
        work = Path(directory)
        if not args.load_only:
            with test_database.database(work), host(work, output, "mocks/StudentPublisher", "serve", bus=BUS) as student, \
                    host(work, output, "mocks/AssessorPublisher", "serve", bus=BUS) as assessor, \
                    host(work, output, "mocks/AssessmentConsumer", bus=BUS) as consumer, \
                    student_proxy(student[0]) as (proxy, offline):
                run(work, output, student[0], assessor[0], consumer[0], proxy, offline, args.restart_test_database)
        with host(work, output, "mocks/StudentPublisher", "serve", bus=BUS) as student, \
                host(work, output, "mocks/AssessorPublisher", "serve", bus=BUS) as assessor:
            load_test(work, output, student[0], assessor[0], args.restart_test_broker)
