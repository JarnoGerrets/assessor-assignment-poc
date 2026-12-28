"""Run D06 twice on an isolated broker. See docs/demo/exchange.md."""
import json
import os
import subprocess
import sys

from validate_events import probe
from validate_phase2 import ROOT


def outcome(report):
    # Fresh transactions generate different IDs and timings. Their correlations
    # are checked inside each run before comparing the business outcomes.
    keys = ("label", "participationId", "studentId", "sessionId", "assessmentId", "assessorId",
            "revision", "status", "reason", "result", "screen")
    return (report["counts"], [[step.get(key) for key in keys] for step in report["steps"]],
            [(s["eventType"], s["enabled"]) for s in report["sources"]])


def main():
    directory = ROOT / ".artifacts/live"
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    env = dict(os.environ, PYTHON=sys.executable)
    for name in ("LIVE_ROOT", "LIVE_TRANSFERS", "LIVE_ASSESSORS", "LIVE_PRESENCE"):
        env.pop(name, None)
    probe("check")
    runs = []
    for number in (1, 2):
        print(f"D06 run {number} at {commit}", flush=True)
        subprocess.run(["node", "tools/validate_live_browser.mjs", "--exchange"],
                       env=env, cwd=ROOT, check=True)
        # Inspect after all listeners have stopped, including the consumer.
        probe("check")
        print("PASS four subscriptions and their dead-letter queues empty", flush=True)
        runs.append(json.loads((directory / "exchange.json").read_text(encoding="utf-8")))
    if outcome(runs[0]) != outcome(runs[1]):
        raise AssertionError("D06 outcomes differ")
    for field in ("assignment", "eventId", "auditId"):
        left, right = ({step[field] for step in run["steps"]} for run in runs)
        if left & right:
            raise AssertionError(f"Second run reused {field}")
    evidence = {"commit": commit, "runs": runs}
    (directory / "exchange-runs.json").write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    print("PASS two equivalent D06 runs with independent transaction identities")


if __name__ == "__main__":
    main()
