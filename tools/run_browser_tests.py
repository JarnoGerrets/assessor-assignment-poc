"""Run isolated browser suites sequentially against one verified example preview."""
import os
import platform
import re
import signal
import subprocess
import sys
import tempfile
import time
import traceback
from contextlib import contextmanager
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
SUITES = ("frontend", "assignment", "results", "transfer", "refresh", "details", "navigation", "controls", "memory")


@contextmanager
def process(command, log, **kwargs):
    with log.open("wb") as stream:
        child = subprocess.Popen(command, cwd=ROOT, stdout=stream, stderr=subprocess.STDOUT,
                                 start_new_session=os.name != "nt", **kwargs)
        try:
            yield child
        finally:
            if child.poll() is None:
                if os.name == "nt":
                    subprocess.run(["taskkill.exe", "/PID", str(child.pid), "/T", "/F"], timeout=10)
                else:
                    os.killpg(child.pid, signal.SIGTERM)
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()


@contextmanager
def preview(output):
    log = output / "preview.log"
    external = os.getenv("FRONTEND_URL")
    if external:
        log.write_text("External FRONTEND_URL, server logs managed by its owner.\n")
        yield external.rstrip("/")
        return
    with process([sys.executable, "tools/preview_frontend.py", "--port", "0"], log) as server:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if server.poll() is not None:
                raise RuntimeError(f"Preview startup failed: {log.read_text(errors='replace')}")
            match = re.search(rb"Frontend preview: (http://127\.0\.0\.1:\d+)/", log.read_bytes())
            if match:
                yield match[1].decode()
                if server.poll() is not None:
                    raise RuntimeError("Preview exited during tests")
                return
            time.sleep(0.05)
        raise TimeoutError("Preview did not report its port within 10s")


def verify(origin):
    for path, file in [
        ("/", "src/AssessorAssignment.Api/wwwroot/index.html"),
        ("/examples/users-response.json", "docs/examples/users-response.json"),
        ("/examples/scenarios.json", "docs/examples/scenarios.json"),
    ]:
        with urlopen(origin + path, timeout=5) as response:
            if response.status != 200 or response.read() != (ROOT / file).read_bytes():
                raise RuntimeError(f"Unexpected preview content for {path}")


def run_suite(suite, output, origin):
    folder = output / suite
    folder.mkdir()
    log = folder / "test.log"
    script = "validate_browser_controls" if suite == "controls" else f"validate_{suite}_browser"
    command = ["node", f"tools/{script}.mjs"]
    if suite == "navigation":
        command = ["node", "tools/validate_memory_browser.mjs", "--behavior"]
    started = time.monotonic()
    print(f"Starting {suite}", flush=True)
    try:
        with process(command, log,
                     env=dict(os.environ, FRONTEND_URL=origin, BROWSER_OUTPUT=str(folder))) as child:
            # Browser-side timeout at 100s leaves room for screenshot and graceful close.
            code = child.wait(timeout=150)
    except Exception:
        with log.open("a", encoding="utf-8") as stream:
            traceback.print_exc(file=stream)
        code = 1
    print(log.read_text(encoding="utf-8", errors="replace"), flush=True)
    return code, time.monotonic() - started


def interrupt(signum, frame):
    raise KeyboardInterrupt(f"Interrupted by signal {signum}")


def main():
    signal.signal(signal.SIGTERM, interrupt)
    root = ROOT / ".artifacts/browser"
    root.mkdir(exist_ok=True, parents=True)
    output = Path(tempfile.mkdtemp(dir=root, prefix="run-"))
    started = time.monotonic()
    failed = False
    print(f"Diagnostics: {output}", flush=True)
    with (output / "run.log").open("w", encoding="utf-8") as log:
        def report(message):
            print(message, flush=True)
            print(message, file=log, flush=True)

        report(f"{platform.platform()} Python {platform.python_version()} SHA {os.getenv('GITHUB_SHA', 'local')}")
        try:
            with preview(output) as origin:
                verify(origin)
                report("Preview verified: index, users and scenarios")
                for suite in SUITES:
                    code, duration = run_suite(suite, output, origin)
                    report(f"BROWSER {suite} exit={code} seconds={duration:.2f}")
                    failed |= code != 0
        except (Exception, KeyboardInterrupt):
            report(traceback.format_exc())
            failed = True
        report(f"BROWSER total seconds={time.monotonic() - started:.2f}")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
