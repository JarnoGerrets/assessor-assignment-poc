"""Measure POST response-body latency on the dedicated POC-46 HTTP test database."""

import argparse
import csv
import json
import os
import subprocess
import sys
import tempfile
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from threading import Barrier

sys.path.insert(0, str(Path.cwd() / "tools"))
import test_database
from validate_phase2 import calls, create, host, request, snapshot


PROJECT = "assessor-p46-performance"
BASELINE = "231f335532f1f545491a184148c7510ec023275d"


def verify_target():
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if revision != BASELINE:
        raise ValueError(f"Check out the application baseline {BASELINE}.")
    if os.environ.get("COMPOSE_PROJECT_NAME") != PROJECT:
        raise ValueError(f"Set COMPOSE_PROJECT_NAME to the dedicated project {PROJECT}.")
    port = os.environ.get("ASSIGNMENT_TEST_PORT")
    if not port or port in {"3315", "3316"}:
        raise ValueError("Select the unused loopback port of the dedicated database.")
    container_id = subprocess.check_output(
        test_database.COMPOSE + ["ps", "-q", "database"], text=True
    ).strip()
    if not container_id:
        raise ValueError("Start the dedicated database before measuring.")
    container, = json.loads(subprocess.check_output(["docker", "inspect", container_id]))
    labels = container["Config"]["Labels"]
    bindings = container["NetworkSettings"]["Ports"]["3306/tcp"]
    if labels["com.docker.compose.project"] != PROJECT or (
        {"HostIp": "127.0.0.1", "HostPort": port} not in bindings
    ):
        raise ValueError("The MariaDB container does not match the selected project and port.")


def post(port, user, items, gate=None):
    key = str(uuid.uuid4())
    body = json.dumps({"items": items})
    headers = {
        "X-Demo-User-Id": user,
        "Idempotency-Key": key,
        "Content-Type": "application/json",
    }
    if gate:
        gate.wait(timeout=10)
    start = time.perf_counter_ns()
    raw = request(port, "/api/assignments", body, headers)
    end = time.perf_counter_ns()
    result = json.loads(raw)
    assert result["requestId"] == key
    assert [row["participationId"] for row in result["results"]] == [
        item["participationId"] for item in items
    ]
    return start, end, result["results"]


def measure(port, user, sources, number, name, batches):
    before = [calls(source) for source in sources]
    if len(batches) == 1:
        responses = [post(port, user, batches[0])]
    else:
        gate = Barrier(len(batches))
        with ThreadPoolExecutor(max_workers=len(batches)) as pool:
            requests = [pool.submit(post, port, user, batch, gate) for batch in batches]
            responses = [submission.result() for submission in requests]
    after = [calls(source) for source in sources]
    rows = [row for _, _, result in responses for row in result]
    successes = [row for row in rows if row["status"] == "processed"]
    failures = [row for row in rows if row["status"] == "failed"]
    if name == "same-participation":
        winner, = successes
        loser, = failures
        assert loser["errorCode"] == "revisionConflict"
        assert loser["currentRevision"] == 1
        assert loser["assignmentId"] == winner["assignmentId"]
    else:
        assert len(successes) == len(rows) and not failures
    assert all(row["currentRevision"] == 1 for row in successes)
    assert all(row["transfer"]["status"] == "pendingPublication" for row in successes)
    return {
        "run": number,
        "scenario": name,
        "posted_rows": len(rows),
        "http_posts": len(batches),
        "processed": len(successes),
        "failed": len(failures),
        "elapsed_ms": f"{(max(end for _, end, _ in responses) - min(start for start, _, _ in responses)) / 1e6:.2f}",
        "individual_post_ms": "|".join(f"{(end - start) / 1e6:.2f}" for start, end, _ in responses),
        "student_http_calls": after[0] - before[0],
        "assessor_http_calls": after[1] - before[1],
    }, successes


def measure_round(work, sources, number):
    args = ["--SERVICE_BUS_CONNECTION_STRING="]
    for kind, source in zip(("Student", "Assessor"), sources):
        args += [
            f"--Sources:{kind}:BaseAddress=http://127.0.0.1:{source[0]}/",
            f"--Sources:{kind}:TimeoutSeconds=10",
        ]
    with test_database.database(work), host(work, None, "src/AssessorAssignment.Api", *args) as api:
        port, _ = api
        user = json.loads(request(port, "/api/users"))["items"][0]["userId"]
        headers = {"X-Demo-User-Id": user}
        sessions = json.loads(request(port, "/api/sessions", headers=headers))["items"]
        session = next(item for item in sessions if item["status"] == "scheduled" and item["enrolledParticipantCount"] == 29)
        roster = json.loads(request(port, f"/api/sessions/{session['sessionId']}/participations", headers=headers))
        enrolled = [row["participationId"] for row in roster["items"] if row["enrollmentStatus"] == "enrolled"]
        assert len(enrolled) == 29
        assert all(row["activeAssignment"] is None and row["revision"] == 0 for row in roster["items"])
        candidates = json.loads(request(port, f"/api/participations/{enrolled[0]}/candidates", headers=headers))
        a, b = [item["assessorId"] for item in candidates["items"][:2]]

        scenario_batches = [
            ("warmup", [[create(enrolled[0], a)]]),
            ("individual", [[create(enrolled[1], a)]]),
            ("small-group-3", [[create(pid, a) for pid in enrolled[2:5]]]),
            ("larger-group-20", [[create(pid, a) for pid in enrolled[5:25]]]),
            ("same-session-distinct", [[create(enrolled[25], a)], [create(enrolled[26], a)]]),
            ("same-participation", [[create(enrolled[27], a)], [create(enrolled[27], b)]]),
        ]
        observations = []
        persisted = {}
        for scenario, batches in scenario_batches:
            observation, written = measure(port, user, sources, number, scenario, batches)
            observations.append(observation)
            persisted.update((row["participationId"], row["assignmentId"]) for row in written)

        data = snapshot(work)
        assert len(persisted) == 28
        assert {row["ParticipationId"].lower(): row["Id"].lower() for row in data["Assignments"]} == persisted
        assert all(row["EndedAt"] is None for row in data["Assignments"])
        assert all(len(data[table]) == 28 for table in ("AssignmentAuditLogs", "AssignmentRevisions", "OutboxMessages"))
        assert not data["FeedbackReceipts"]
        return observations


def main():
    if not __debug__:
        raise RuntimeError("Run with Python assertions enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    verify_target()
    with tempfile.TemporaryDirectory(prefix="p46-perf-http-") as directory, ExitStack() as stack:
        work = Path(directory)
        sources = [stack.enter_context(host(work, None, publisher, "serve"))
                   for publisher in ("mocks/StudentPublisher", "mocks/AssessorPublisher")]
        observations = [row for number in range(1, 4) for row in measure_round(work, sources, number)]
    with args.output.open("x", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(observations[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(observations)


if __name__ == "__main__":
    main()
