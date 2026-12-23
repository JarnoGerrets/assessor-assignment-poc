"""Verify the documented source mutations against an empty isolated emulator and test MariaDB."""
import argparse
import json
import tempfile
import uuid
from datetime import datetime
from pathlib import Path

import test_database
from validate_events import BUS, broker_outage, confirmed, probe, wait
from validate_phase2 import create, host, request, snapshot

# STU-0002 in Technology (ASM-001 resit, ASM-002) and Social Sciences (ASM-013).
RESIT = "3aab019d-61a0-d17b-28e3-996e779fb2da"
OTHER = "898fb7cc-de2e-fa9b-a537-eadb13e93cd3"
SOCIAL = "0af0dc0a-771b-d5cf-052d-af653bd61181"
EMP = "72b0aaa0-c725-e98e-7994-baa900ff8162"
ASM = "da57e677-3f09-6d36-1a16-a025c1a3eb45"
ENROLL = f"/simulation/participations/{RESIT}/enrollment"
QUALIFY = f"/simulation/assessors/{EMP}/qualifications/{ASM}"
CERTIFY = f"/simulation/assessors/{EMP}/certification"
JSON = {"Content-Type": "application/json"}


def facts(student, staff, domains):
    sessions, rows, profiles, pairs = {}, {}, {}, {}
    for domain in domains:
        root = f"/api/domains/{domain}"
        assessments = set()
        for session in json.loads(request(student, root + "/sessions")):
            assessments.add(session["assessment"]["assessmentId"])
            sid = session["sessionId"]
            roster = json.loads(request(student, f"{root}/sessions/{sid}/participations"))
            assert set(session.pop("enrolledParticipationIds")) == {
                p["participationId"] for p in roster if p["enrollmentStatus"] == "enrolled"}
            sessions[sid] = session
            rows.update({p["participationId"]: p for p in roster})
        for aid in assessments:
            for candidate in json.loads(request(staff, f"{root}/assessments/{aid}/candidates")):
                profile = candidate["assessor"]
                key = profile["assessorId"]
                assert profiles.setdefault(key, profile) == profile
                pairs[key, aid] = candidate["isQualified"]
    assert (len(sessions), len(rows), len(profiles), len(pairs)) == (30, 600, 25, 75)
    return sessions, rows, profiles, pairs


def check_closures(before, after, targets, event, reason):
    if not targets:
        assert after == before
        return
    active = {r["ParticipationId"]: r["Id"] for r in before["Assignments"] if not r["EndedAt"]}
    closing = {active[p] for p in targets}

    def preserved(data):
        return [r for r in data["Assignments"] if r["Id"] not in closing]

    assert preserved(before) == preserved(after)
    revisions = {r["ParticipationId"]: r["Revision"] for r in before["AssignmentRevisions"]}
    assert {r["ParticipationId"]: r["Revision"] for r in after["AssignmentRevisions"]} == {
        p: revision + (p in targets) for p, revision in revisions.items()}
    assert len(before["Assignments"]) == len(after["Assignments"])
    assert {r["Id"] for r in after["Assignments"] if not r["EndedAt"]} == set(active.values()) - closing
    old = before["AssignmentAuditLogs"]
    new = after["AssignmentAuditLogs"]
    assert all(r in new for r in old) and len(new) == len(old) + len(targets)
    assert {r["AssignmentId"] for r in new if r["SourceEventId"] == event and r["Reason"] == reason} == closing


def run(work, output, outage):
    def central():
        return host(work, output, "src/AssessorAssignment.Api",
                    "--Sources:Student:TimeoutSeconds=10", "--Sources:Assessor:TimeoutSeconds=10",
                    f"--Sources:Student:BaseAddress=http://127.0.0.1:{student}/",
                    f"--Sources:Assessor:BaseAddress=http://127.0.0.1:{staff}/",
                    "--Logging:LogLevel:AssessorAssignment.Infrastructure.Messaging=Information", bus=BUS)

    def assign(pid, assessor, revision=0):
        domain = rows[pid]["domainId"]
        body = json.dumps({"items": [create(pid, assessor, revision)]})
        headers = {**JSON, "X-Demo-User-Id": users[domain], "Idempotency-Key": str(uuid.uuid4())}
        result, = json.loads(request(port, "/api/assignments", body, headers))["results"]
        assert result["status"] == "processed", result

    def sources(bus):
        return (host(work, output, "mocks/StudentPublisher", "serve", bus=bus),
                host(work, output, "mocks/AssessorPublisher", "serve", bus=bus))

    def read():
        return facts(student, staff, users)

    students, assessors = sources(None)
    with students as (student, _), assessors as (staff, _), central() as (port, log):
        users = {u["domain"]["domainId"]: u["userId"] for u in json.loads(request(port, "/api/users"))["items"]}
        original = read()
        for source, path in [(student, ENROLL), (staff, QUALIFY), (staff, CERTIFY)]:
            request(source, path, '{"enabled":false}', JSON, 503)
        assert read() == original
        probe("check")
        print("PASS missing bus configuration leaves both sources unchanged")

    students, assessors = sources(BUS)
    with students as (student, _), assessors as (staff, _):
        expected = read()
        assert expected == original
        _, rows, profiles, pairs = expected
        p = rows[RESIT]
        attempts = [r for r in rows.values() if r["studentId"] == p["studentId"]]
        assert len(attempts) == 9 and all(r["enrollmentStatus"] == "enrolled" for r in attempts)
        assert p["student"]["studentNumber"] == "STU-0002" and p["assessmentId"] == ASM and p["isResit"]
        assert rows[OTHER] in attempts and rows[SOCIAL] in attempts
        assert profiles[EMP]["isCertified"] and pairs[EMP, ASM]
        unknown = str(uuid.uuid4())
        for source, path in [(student, ENROLL.replace(RESIT, unknown)), (staff, CERTIFY.replace(EMP, unknown)),
                             (staff, QUALIFY.replace(EMP, unknown)), (staff, QUALIFY.replace(ASM, unknown)),
                             (staff, QUALIFY.replace(ASM, rows[SOCIAL]["assessmentId"]))]:
            request(source, path, '{"enabled":false}', JSON, 404)
        for source, path in [(student, ENROLL), (staff, QUALIFY), (staff, CERTIFY)]:
            for body in ('{', '{}', '{"enabled":"false"}', '{"enabled":null}', '{"enabled":false,"extra":1}'):
                request(source, path, body, JSON, 400)
            request(source, path, '{"enabled":false}', {"Content-Type": "text/plain"}, 415)
        assert read() == original
        probe("check")
        print("PASS unknown IDs, absent pair and invalid requests without mutation or publication")

        with central() as (port, log):
            assign(RESIT, EMP)
            assign(OTHER, EMP)
            assign(SOCIAL, "4120291d-fe26-63b1-fe60-ae971e435ba6")
            current = confirmed(work, 3)

        seen = set()

        def apply(path, enabled, targets=(), reason=None):
            nonlocal current
            if path == ENROLL:
                kind = "ParticipationUpserted"
                p["enrollmentStatus"] = "enrolled" if enabled else "withdrawn"
                payload = {k: p[k] for k in ("participationId", "studentId", "sessionId", "isResit")}
                payload["status"] = p["enrollmentStatus"]
            elif path == QUALIFY:
                kind = "AssessorQualificationUpserted"
                pairs[EMP, ASM] = enabled
                payload = dict(assessorId=EMP, assessmentId=ASM, isQualified=enabled)
            else:
                kind = "AssessorUpserted"
                profiles[EMP]["isCertified"] = enabled
                payload = {k: v for k, v in profiles[EMP].items() if k != "domainId"}

            source, topic, publisher = ((student, "student-events", "StudentPublisher") if path == ENROLL
                                        else (staff, "assessor-events", "AssessorPublisher"))
            result = json.loads(request(source, path, json.dumps({"enabled": enabled}), JSON))
            event = result["eventId"]
            assert uuid.UUID(event).int and event not in seen and result["eventType"] == kind
            seen.add(event)
            assert read() == expected, path

            message, = probe("peek-sources")
            occurred = message["body"]["occurredAt"]
            assert datetime.fromisoformat(occurred.replace("Z", "+00:00")).tzinfo
            assert message == dict(topic=topic, messageId=event, subject=kind, contentType="application/json",
                                   body=dict(eventId=event, eventType=kind, schemaVersion=1, occurredAt=occurred,
                                             source=publisher, data=payload)), message
            with central() as (_, log):
                wait(log, f"Completed {topic} message {event}")
                after = confirmed(work, len(current["AssignmentAuditLogs"]) + len(targets))
                check_closures(current, after, targets, event, reason)
                assert log.read_text(errors="replace").count("-events message ") == 1
                current = after
            print("PASS", kind, enabled, event, "ended", targets)

        apply(ENROLL, False, [RESIT], "Participation withdrawn")
        apply(ENROLL, False)
        apply(ENROLL, True)
        with central() as (port, log):
            assign(RESIT, EMP, 2)
            current = confirmed(work, 5)
        apply(QUALIFY, False, [RESIT], "Assessment qualification revoked")
        apply(QUALIFY, True)
        with central() as (port, log):
            assign(RESIT, EMP, 4)
            current = confirmed(work, 7)
        apply(CERTIFY, False, [RESIT, OTHER], "Assessor certification revoked")
        apply(CERTIFY, True)
        assert read() == original

        if outage:
            with broker_outage():
                failure = json.loads(request(student, ENROLL, '{"enabled":false}', JSON, 503))
                assert failure["error"] == "publicationUnconfirmed" and failure["eventId"] not in seen
                seen.add(failure["eventId"])
                p["enrollmentStatus"] = "withdrawn"
                assert read() == expected and snapshot(work) == current
            print("PASS unconfirmed send with changed source", failure["eventId"])
        apply(ENROLL, False)
        apply(QUALIFY, False)
        apply(CERTIFY, False)

    students, assessors = sources(BUS)
    with students as (student, _), assessors as (staff, _):
        assert read() == original
        probe("check")
        assert snapshot(work) == current
        print("PASS source restart restores fixtures without publication or local history changes")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without Python optimization")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bin", type=Path)
    parser.add_argument("--restart-test-broker", action="store_true")
    args = parser.parse_args()
    probe("check")
    with tempfile.TemporaryDirectory(prefix="assignment-mutations-") as directory:
        work = Path(directory)
        with test_database.database(work), host(work, args.bin, "mocks/AssessmentConsumer", bus=BUS):
            run(work, args.bin, args.restart_test_broker)
