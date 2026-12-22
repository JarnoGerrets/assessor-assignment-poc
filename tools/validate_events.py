"""Exercise the isolated Service Bus compose project. Start with empty subscriptions."""
import argparse
from http.client import HTTPConnection
import json
import os
import subprocess
import tempfile
import threading
import time
import uuid
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from validate_phase2 import ROOT, create, host, request, snapshot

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
def student_proxy(port):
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


def run(work, output, student, assessor, consumer, proxy, offline, restart):
    def central():
        return host(work, output, "src/AssessorAssignment.Api",
                    "--ConnectionStrings:DefaultConnection=Data Source=phase2.db;Foreign Keys=True",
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

    def check(active, changes):
        data = snapshot(work)
        assert {r["ParticipationId"].lower() for r in data["Assignments"] if not r["EndedAt"]} == set(active)
        assert len(data["OutboxMessages"]) == len(data["AssignmentAuditLogs"]) == changes
        assert sum(r["Revision"] for r in data["AssignmentRevisions"]) == changes
        assert all(not m["PublishedAt"] for m in data["OutboxMessages"])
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

    with central() as (port, log):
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
        assert sum(x["SourceEventId"] == revoked.upper() for x in data["AssignmentAuditLogs"]) == 2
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

        if restart:
            container = "poc72-2212-live-servicebus-1"
            info = json.loads(subprocess.check_output(["docker", "inspect", container]))[0]
            assert info["Config"]["Labels"]["com.docker.compose.project"] == "poc72-2212-live"
            assert info["NetworkSettings"]["Ports"]["5672/tcp"][0]["HostPort"] == "5673"
            probe("check")
            subprocess.run(["docker", "restart", container], check=True, timeout=100)
            for _ in range(120):
                try:
                    if json.loads(request(5301, "/health"))["status"] == "healthy":
                        break
                except (OSError, AssertionError):
                    pass
                time.sleep(1)
            else:
                raise TimeoutError("Isolated broker failed to recover")

        settled(assessor, cert, False)
        check([], 10)
        settled(assessor, cert, True)
        check([], 10)
        assign(create(r, b, 2))
        baseline = check([r], 11)
        print("Certification loss and restoration PASS, broker restarted:", restart)

        for project, count in [("StudentPublisher", 900), ("AssessorPublisher", 100)]:
            folder = output or ROOT / "mocks" / project / "bin/Release/net10.0"
            result = subprocess.check_output(["dotnet", str((folder / (project + ".dll")).resolve())],
                                             cwd=work, env=dict(os.environ, SERVICE_BUS_CONNECTION_STRING=BUS),
                                             text=True, timeout=240)
            assert f"Successfully published {count} events." in result, result
        wait(log, "Completed student-events message", 907, 300)
        wait(log, "Completed assessor-events message", 104)
        probe("check")
        after = check([r], 11)
        assert after == baseline
        print("7 PASS: 900 + 100, intact business state, empty subscriptions and dead letters")
        for topic in ["student", "assessor"]:
            print(topic, log.read_text().count("Completed " + topic + "-events message"))
        print("Failed attempts", log.read_text().count("Source event processing failed"))
        print("Tables", {k: len(v) for k, v in after.items()})
        print("Revisions", sorted(row["Revision"] for row in after["AssignmentRevisions"]))
        print("Closures", [x["Reason"] for x in after["AssignmentAuditLogs"] if x["SourceEventId"]])

        # An explicit test injection across the unimplemented #36 boundary.
        assert json.loads(request(consumer, "/api/state"))["received"] == 0
        messages = sorted(after["OutboxMessages"], key=lambda m: m["Revision"])
        probe("send", "assignment-events", lines=[m["Payload"] for m in messages])
        feedback = probe("feedback", str(len(messages)))
        expected = {(m["EventId"].lower(), m["ParticipationId"].lower(), m["Revision"]) for m in messages}
        assert {(f["data"]["originalEventId"], f["data"]["participationId"], f["data"]["revision"])
                for f in feedback if f["data"]["status"] == "succeeded"} == expected
        state = json.loads(request(consumer, "/api/state"))
        assert state["received"] == state["processed"] == len(messages) and state["activeAssignments"] == 1
        assert snapshot(work) == after
        print("Probe only: injected 11 pending payloads, received 11 success replies, 1 active at consumer")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without Python optimization")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bin", type=Path)
    parser.add_argument("--restart-test-broker", action="store_true")
    args = parser.parse_args()
    output = args.bin
    probe("check")
    with tempfile.TemporaryDirectory(prefix="assignment-bus-") as directory:
        work = Path(directory)
        with host(work, output, "mocks/StudentPublisher", "serve", bus=BUS) as student, \
                host(work, output, "mocks/AssessorPublisher", "serve", bus=BUS) as assessor, \
                host(work, output, "mocks/AssessmentConsumer", bus=BUS) as consumer, \
                student_proxy(student[0]) as (proxy, offline):
            run(work, output, student[0], assessor[0], consumer[0], proxy, offline, args.restart_test_broker)
