"""Record full-table hashes and a synthetic lifecycle from the baseline HTTP harness."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

BASELINE = "231f335532f1f545491a184148c7510ec023275d"
root = Path.cwd()
sys.path.insert(0, str(root / "tools"))
import validate_phase2 as phase2


def describe(data):
    return {
        table: {
            "rows": len(rows),
            "sha256": hashlib.sha256(
                json.dumps(rows, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
            ).hexdigest(),
        }
        for table, rows in data.items()
    }


def sample(data):
    revision = next(row for row in data["AssignmentRevisions"] if row["Revision"] == 5)
    participant = revision["ParticipationId"]
    assignments = sorted(
        (row for row in data["Assignments"] if row["ParticipationId"] == participant),
        key=lambda row: row["StartedAt"],
    )
    ids = {row["Id"] for row in assignments}
    audit = sorted(
        (row for row in data["AssignmentAuditLogs"] if row["AssignmentId"] in ids),
        key=lambda row: row["PerformedAt"],
    )
    outbox = sorted(
        (row for row in data["OutboxMessages"] if row["ParticipationId"] == participant),
        key=lambda row: row["Revision"],
    )
    assert len(assignments) == 4 and len(audit) == len(outbox) == 5
    assert [row["Action"] for row in audit] == ["Created", "Replaced", "Corrected", "Terminated", "Created"]
    assert [row["Revision"] for row in outbox] == list(range(1, 6))
    assert [row["StartedAt"] for row in assignments] == [audit[i]["PerformedAt"] for i in [0, 1, 2, 4]]
    assert [row["EndedAt"] for row in assignments] == [audit[i]["PerformedAt"] for i in [1, 2, 3]] + [None]
    assert [row["CreatedAt"] for row in outbox] == [row["PerformedAt"] for row in audit]
    events = []
    for row in outbox:
        payload = json.loads(row["Payload"])
        assert payload["eventId"].lower() == row["EventId"].lower()
        assert payload["data"]["revision"] == row["Revision"] and row["PublishedAt"] is None
        events.append({"eventId": row["EventId"], "createdAtTicks": row["CreatedAt"], "payload": payload})
    return {"revision": revision, "assignments": assignments, "audit": audit, "outbox": events,
            "observedTransferStatus": "pendingPublication", "feedbackReceipts": data["FeedbackReceipts"]}


def run(output):
    if not __debug__:
        raise RuntimeError("Run with Python assertions enabled")
    if subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() != BASELINE:
        raise RuntimeError("Run from the pinned application checkout")
    if os.environ.get("COMPOSE_PROJECT_NAME") != "assessor-p46-database" or os.environ.get("ASSIGNMENT_TEST_PORT") != "3346":
        raise RuntimeError("Select the proof's dedicated MariaDB project on port 3346")

    read_snapshot = phase2.snapshot
    snapshots = []

    def observe(work):
        state = read_snapshot(work)
        snapshots.append(state)
        return state

    phase2.snapshot = observe
    try:
        with TemporaryDirectory(prefix="assignment-http-observation-") as directory:
            work = Path(directory)
            with phase2.test_database.database(work), \
                    phase2.host(work, None, "mocks/StudentPublisher", "serve") as student, \
                    phase2.host(work, None, "mocks/AssessorPublisher", "serve") as assessor:
                phase2.run(work, None, student, assessor, restart=True)
    finally:
        phase2.snapshot = read_snapshot

    empty, before, after = snapshots
    assert before == after
    report = {
        "commit": BASELINE,
        "project": "assessor-p46-database",
        "source": "live HTTP lifecycle with synthetic publishers and messaging disabled",
        "states": {"initial": describe(empty), "beforeRestart": describe(before), "afterRestart": describe(after)},
        "sample": sample(after),
    }
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    run(Path(sys.argv[1]))
