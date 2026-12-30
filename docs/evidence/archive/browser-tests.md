# Chromium preview tests

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/browser-tests.md).

Run from the repository root with Node 24.x, npm and Python 3.12 or 3.13. Only the test tools need npm. The example preview needs no database, broker or running API. The [live tests](phase-4.md#reproduction) share the locked Playwright Core import but have their own service setup and browser selection.

## Clean checkout

Windows PowerShell

```powershell
npm.cmd ci --prefix tools --ignore-scripts --no-audit --no-fund
npm.cmd run browser:install --prefix tools
python tools/run_browser_tests.py
```

Linux Bash on Ubuntu 24.04 with permission to install OS packages

```bash
npm ci --prefix tools --ignore-scripts --no-audit --no-fund
npm run browser:linux --prefix tools
python3 tools/run_browser_tests.py
```

The lockfile pins `playwright-core` 1.58.2. Both installers select full Chromium (Chrome for Testing 145.0.7632.6, revision 1208) without the separate headless shell. Linux uses Playwright's versioned `--with-deps` list, including NSS, NSPR, ATK, GBM, DRM, X11, Pango, Cairo, ALSA, CUPS and fontconfig. Fonts include Liberation Sans (Arial fallback), FreeFont, Noto Color Emoji and WenQuanYi Zen Hei. Windows normally uses Segoe UI. Font metrics and the space reserved for scrollbars vary by platform.

### Exact Linux reference

The [workflow](../../../.github/workflows/ci.yml) pins the Playwright Noble image by digest. It supplies Ubuntu 24.04, Node 24.13.0, npm 11.6.2, Python 3.12.3, libraries, fonts and `/ms-playwright/chromium-1208/chrome-linux64/chrome`. Reproduce a committed revision in an empty Linux container with Docker and Bash. The container below discards its files on exit.

```bash
set -o pipefail
git archive HEAD | docker run --rm --init --shm-size=1g -i \
  mcr.microsoft.com/playwright:v1.58.2-noble@sha256:6446946a1d9fd62d9ae501312a2d76a43ee688542b21622056a372959b65d63d \
  bash -ec 'mkdir /work && cd /work && tar xf - && npm ci --prefix tools --ignore-scripts --no-audit --no-fund && python3 tools/run_browser_tests.py'
```

Update the image digest, package, lock, expected version and revision together. CI logs the installed versions and checks the executable before launch. The fixed image already supplies the large binaries. There is only one npm package, so CI does a fresh install without a project cache.

### Individual suites

Start `python tools/preview_frontend.py` (Linux `python3`) without `--api-url`. In another terminal run any of the following commands.

```sh
node tools/validate_frontend_browser.mjs
node tools/validate_assignment_browser.mjs
node tools/validate_results_browser.mjs
node tools/validate_transfer_browser.mjs
node tools/validate_browser_controls.mjs
```

The default is `http://127.0.0.1:8765`. For a manually started preview with `--port 8766` set `$env:FRONTEND_URL = 'http://127.0.0.1:8766'` or `export FRONTEND_URL=http://127.0.0.1:8766`. Supply the origin only. The runner verifies the same checkout's index, users and scenarios. Stop your external preview with Ctrl+C.

For local comparisons set `$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'` or `export CHROME_PATH=/usr/bin/chromium`. An explicit path takes precedence over the pinned executable, followed by installed Chrome, Chromium or Edge. Clear overrides with `Remove-Item Env:CHROME_PATH, Env:FRONTEND_URL -ErrorAction SilentlyContinue` or `unset CHROME_PATH FRONTEND_URL`. The suites use CSS pixels at deviceScaleFactor 1. Desktop checks include 1024×768, 1366×600, 1366×768, 1440×1000, 1536×864 and 1920×1080.

## Failure analysis

**Browser regression tests** runs alongside **Build and test** and **Validate infrastructure**. The runner starts a loopback preview on an OS-assigned port, waits up to 10 seconds for its announcement and checks each resource with a 5-second HTTP timeout. Each suite gets its own process, temporary browser profile, page and output directory. The runner continues after failures and exits nonzero if any suite fails. There are no retries. A suite has a 100-second watchdog and a 150-second process limit. If the renderer stops responding, the screen query stops after two seconds so Playwright can close the browser within the remaining process budget. The job limit is 15 minutes. Closing the browser releases its profile. The runner stops only the processes it started, including on Ctrl+C where the host permits cleanup.

On failure, open the Actions run summary and download `browser-<run id>-<attempt>` under Artifacts within seven days. The local equivalent is `.artifacts/browser/run-*/`. Start with `run.log` for exit codes and durations, then `preview.log` for requests and `<suite>/test.log` for Chromium version, viewport, scenario, console messages, page errors and stack. Inspect `failure.png` when the page was still responsive and `frontend/layout-*.json` for measured columns, text fragments and row heights. Expected offline HTTP failures are part of the preview scenarios. The controls deliberately create two failing child runs. Check the parent exit code. For failures before the runner starts, use the Actions setup log. Single-script captures default to `.artifacts/frontend/`. After stopping tests, remove only the run directory whose diagnostics you no longer need.

## Regression evidence

S02 previously compared row height to a fixed baseline. At 1366×600 on Linux, “Brongegevens onbeschikbaar” wrapped onto two readable lines. The row grew from 52.5 to 58.28125 px while the column stayed 224 px wide. The test checks all column edges and widths (0.5 CSS px for shared 1 px borders), actual text rectangles, clipping ancestors, bar and icon geometry, row link hit targets and overflow. The minimum uses measured padding plus the larger of the 32 px progress minimum and rendered content including the bar gap. Four sizes cover all five statuses, including “Geen deelnemers”.

A cancelled Web Animation rejects its original `finished` promise. Transfer first requires the expected screen or dialog, waits for fonts and rechecks animations after each completion or cancellation. Only an AbortError with idle state or a replaced promise is accepted. Three consecutive frames must agree on geometry within a five-second deadline before capture.

| Isolated probe | Required and observed outcome |
| --- | --- |
| A. Clip a label to 5 px | Frontend detected `Clipped text: 2 van 3 toegewezen` |
| B. Move the bar up 12 px | Frontend detected `Overlapping text, icon or bar` |
| C. Inject an exception and an unhandled rejection | Each child reported the injected error and exited 1 |
| D. Cancel a running animation and start a replacement | Exactly one cancellation and the final text `Replaced` |
| E. Animate indefinitely, then remove the required node | `did not stabilize within 300ms` and `Missing visible main` |

The CSS is removed after each probe. The other probes run in isolated pages. The [POC-41 validation record](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/96) tracks the three consecutive full runs on one revision, with commit, individual timings and Actions logs. Keeping the measurements there lets the tested commit remain unchanged.
