# Frontend foundation — POC-03

Implements [issue #15](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/15) against the [HTTP contract](http-api.md) merged in PR #48. Assets live under `src/AssessorAssignment.Api/wwwroot`, using HTML, CSS and native JavaScript modules. There is no npm installation, frontend framework or build step.

## Preview

From the repository root, with Python 3 installed:

```powershell
python tools/preview_frontend.py
```

Open <http://127.0.0.1:8765/> for the default **HTTP** mode. Without an API connection, this intentionally displays a loading error with a retry button.

Open <http://127.0.0.1:8765/?adapter=examples> to explicitly enable **example mode**. A visible yellow indicator identifies it. The preview serves `/examples/` directly from `docs/examples`; fixtures are never copied into `wwwroot` or duplicated in JavaScript. User discovery returns the unmodified `users-response.json` collection, including all five names and domains. The only currently supported example exchange is `GET /api/users`; other requests fail explicitly with `exampleNotAvailable`, rather than fabricating data for missing domains. Extend the adapter registry alongside subsequent screen tickets and their validated exchanges.

When a real API is available, the preview can proxy GET requests on the same origin:

```powershell
python tools/preview_frontend.py --api-url http://localhost:5000
```

Replace the origin with the API's actual listening address. The proxy preserves `X-Demo-User-Id`, HTTP status and JSON errors. Use the API's HTTPS origin if its HTTP listener redirects to HTTPS; local certificate trust must be configured separately. The preview binds only to `127.0.0.1`, exposes the frontend and JSON examples, and does not expose a repository directory listing. Stop it with Ctrl+C. `--port` changes its port. It is an isolated development tool, not production static hosting, authentication or a business endpoint implementation.

## Scope and design

The reference was the supplied `Windesheim_demo_v2.html`, found locally in Downloads. The shell retains its purple/yellow palette, Segoe UI typography, 88px header, 232px sidebar, navigation icons, spacing, rounded content panels and upper-right user selection. `images/windesheim.png` and `images/campus.png` are the two original embedded PNGs extracted without modification. The full demo, its seed records, detailed screens and localStorage persistence are not included.

Dashboard, Toetsmomenten, Toewijzingen and Beoordelaars are hash destinations with native links, browser history, one `aria-current="page"` indicator and visible keyboard focus. Navigation moves focus to the content; user switching keeps the native selector usable. A skip link and polite status announcement support keyboard/screen-reader use. The four destinations show their title, active name/domain and an honest placeholder. No business data, statistics, tables or assignment operations are implemented in this ticket. Desktop is the target; screenshots cover 1440px and 1024px widths.

The dropdown simulates identity. Discovery's `domainId` is display metadata; it is never sent as authorization. Actual scope enforcement belongs to the backend. There is no login, account management or SSO.

## Extension points

| File | Responsibility |
|---|---|
| `wwwroot/index.html`, `css/app.css`, `images/` | Shared shell, original visual assets and common styles |
| `js/app.js` | Navigation, user discovery, selector and page lifecycle; inject/extend `loadPage` for later screens |
| `js/context.js` | Single active user/page, transient selections/data and request lifetime |
| `js/client.js` | HTTP/example adapters, common error handling, header injection and stale-response protection |
| `js/components.js` | Loading, error/retry, empty and heading components; dialog cleanup |
| `tools/preview_frontend.py` | Isolated preview and optional GET proxy |

`createClient({ context })` defaults to HTTP. `getUsers()` sends no demo header. `request('/api/...', options)` captures the active user and adds `X-Demo-User-Id` for business requests. It refuses calls without a user, rejects external URLs, overrides a caller-supplied identity header, accepts an optional abort signal and preserves error status/problem details in `ApiError`. A failed HTTP call never invokes the example adapter. There is no relationship/source-record persistence in the frontend.

Every navigation or user change aborts the previous request lifetime and clears its selections and data before rendering. The shell closes open native dialogs and removes previous content immediately. `context.load(loader)` guards both success and failure against the captured lifetime, even when a transport ignores cancellation, and stores only current page data. Loaders receive the user, page, signal and client; they should return content, without writing directly to the live DOM. The shell commits that content only after the lifetime check. Long-running page work should use the provided signal and client. Native dialog elements should be used for subsequent dialogs so the shared cleanup applies.

## Validation

```powershell
node --test tests/frontend/*.test.mjs
python tools/check_http_examples.py
dotnet build AssessorAssignment.sln --configuration Release
dotnet test AssessorAssignment.sln --configuration Release --no-build
```

Node 24 runs the dependency-free frontend tests; CI runs these alongside the solution tests. They exercise all five context headers, discovery's header exception, missing context, HTTP errors without fallback, canonical example discovery, unsupported examples, cancellation and late successes/errors after switching or navigating.

With the preview running **without** `--api-url`, run the browser checks:

```powershell
node tools/validate_frontend_browser.mjs
```

The browser script uses installed Chrome/Edge headlessly through the native DevTools protocol, without npm packages. Set `CHROME_PATH` if needed and `FRONTEND_URL` for another preview origin. It checks all four destinations using Enter, Tab/focus outlines, five native-selector choices, example indicator, original images, desktop overflow, default HTTP errors without fixture requests, loading/error/retry, empty user discovery, dialog/selection/data cleanup, navigation during discovery, stale responses and the actual outgoing business-request header. Screenshots are saved to ignored `.artifacts/frontend/`. Controlled loaders and delayed transports validate the lifecycle without introducing business functionality into the production UI.

Validation on 19 December 2026: all six frontend tests, all browser checks and all 108 existing .NET tests passed (0 failed/skipped); 62 JSON files/54 exchanges passed contract validation; the Release solution build succeeded with the existing xUnit2031 warning in `DatasetIntegrityTests.cs`. An isolated local proxy check also verified canonical fixture serving, module MIME type, default HTTP errors, path isolation and upstream header/query/status/error preservation. Screenshots include `example-dashboard.png`, `example-fifth-user.png`, `example-desktop-1024.png`, `http-unavailable.png`, `loading.png` and `page-error.png`.

Two representative browser captures are checked in for review: [example-mode shell](images/frontend-example.png) and [HTTP-unavailable state](images/frontend-http-error.png). Additional captures remain in `.artifacts/frontend/` and can be regenerated with the browser command above.

## Backend handoff

At the implementation baseline `b3cc83c`, `Program.cs` serves health/OpenAPI and configures existing infrastructure; it does not serve this shell or implement `/api/users` or the business routes. Static hosting and central API startup remain Bas's work. No changes were made to API startup, services, migrations, messaging or persistence.

Backend integration still needs same-origin frontend hosting and `GET /api/users` with the fixed user/domain mapping, followed by server-side scope enforcement for future business routes. Backend hosting should map `/` to `wwwroot/index.html` and serve its module/CSS/image assets. Example mode additionally needs the development-only `/examples/` mapping if used outside this preview; HTTP mode does not request example files. Frontend screenshots/tests demonstrate shell behavior and request isolation, not backend authorization or live business endpoints.
