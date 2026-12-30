# Documentation verification

> Historical record. See the [evidence index](../../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/demo/verification.md).

## Scope

Application revision [4874b55](https://github.com/JarnoGerrets/assessor-assignment-poc/commit/4874b5514c497f513ce3e5b821eb69c4f14ed0ce), Windows, 28 December 2026. A separate local clone started with a clean worktree. Only the documentation was edited. Dependencies and container images may have been cached. This was not a first installation on a new computer.

The run used .NET SDK 10.0.405, Python 3.12.10, Node.js 25.9.0, Chrome 159.0.8154.113 and Playwright Core 1.58.2. The [CI workflow](../../../../.github/workflows/ci.yml) uses Node.js 24. See [CI on the same revision](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52279291648).

## Observed results

| Check | Result | Reproduction |
|---|---|---|
| Development Compose configuration | Passed with temporary environment values | `docker compose -f infrastructure/docker-compose.yml config --quiet` |
| Release restore and build | Passed with existing xUnit2031 in DatasetIntegrityTests.cs | [Build and test](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md#running-the-net-test-suite) |
| .NET tests with isolated MariaDB | 337 passed, none failed or skipped | `dotnet test AssessorAssignment.sln -c Release --no-build` |
| Frontend tests | 76 passed | `node --test tests/frontend/*.test.mjs` |
| HTTP examples | 62 JSON files and 54 exchanges passed | `python tools/check_http_examples.py` |
| Real HTTP sources and central API | 29/29 passed both with and without a restart of the isolated database | `python tools/validate_phase2.py` and `python tools/validate_phase2.py --restart-test-database` |
| Standalone preview | HTTP 200 on port 8975 using the example adapter | `python tools/preview_frontend.py --port 8975` |
| Chromium regression scripts | frontend, assignment, results and transfer each exited 0 in one local run | [Browser instructions](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/README.md#browser-regression-testing) with `FRONTEND_URL=http://127.0.0.1:8975` and `CHROME_PATH` set to Chrome |

Each temporary database used its own project, credentials and port. An initial run without the database restart failed at the table snapshot because the Compose CLI and Python helper selected different projects. Rerunning with the same `COMPOSE_PROJECT_NAME` in the shell for both commands passed. The ordinary setup uses the default Compose project. Avoid using a one-off `-p` override with the helper.

## Checks still requiring a separate run

- The HTTP harness starts its own hosts. The interactive [first assignment](first-run.md) replay on MariaDB still requires an independent operator.
- The full emulator chain has [existing evidence](exchange.md) on `a9a5e2f`. The setup prompts, isolated live browser tests, source mutations and full broker run were not repeated during this documentation check.
- [#35](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/35) and [#46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/46) retain their manual acceptance steps. The three extra management tests in draft PR #100 are outside the 337-test baseline.
- [#96](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/96) tracks Chromium CI and reproducibility. One local run does not demonstrate repeated CI stability.
