# Stage the assessor assignment PoC

Run one continuously active central API instance. Keep the two source hosts
and AssessmentConsumer on the private network. The API serves the frontend
and SignalR at `/live/assignments`. Use the same versioned images across
environments and inject configuration per component. Follow the
[MariaDB migration procedure](mariadb-deployment.md) before application startup.
The [Service Bus hosting guide](service-bus-hosting.md) covers topology and identity
permissions. For the Compose runner and Windesheim handoff, see [deployment](deployment.md).

## Runtime configuration

Provide settings through standard .NET configuration, for example environment variables injected by the host. A platform that understands Key Vault references resolves them before passing values to the app. Keep resolved values out of the repository, build arguments and printed Compose output.

| Environment variable | Component and requirement | Example or validation |
| --- | --- | --- |
| `ASPNETCORE_ENVIRONMENT` | API and migrator | `Staging` for pre-migrated operation. Existing `Development` startup can still migrate. |
| `ConnectionStrings__DefaultConnection` | API in either live mode | Separate runtime login to MariaDB 11.4. Use `SslMode=VerifyFull` and the database DNS name. |
| `ConnectionStrings__MigrationConnection` | Migration command only | DDL-enabled login to the same database. Inject this connection into the one-shot task. |
| `Database__RequireTls` | API and migrator | Defaults to true outside Development. Use false only for an isolated local exercise where MariaDB is deliberately configured without deployment TLS. |
| `Sources__Student__BaseAddress`, `Sources__Assessor__BaseAddress` | API in either live mode | `http://student-publisher:8080/` and `http://assessor-publisher:8080/`. Absolute HTTP(S) URLs without credentials, query or fragment. |
| `Sources__Student__TimeoutSeconds`, `Sources__Assessor__TimeoutSeconds` | API in either live mode | `10` by default, allowed range 1–300 seconds. |
| `SERVICE_BUS_CONNECTION_STRING` | All four components in integration using SAS | Inject the emulator connection string or an authorized namespace connection string. Leave empty in HTTP-only mode. |
| `ServiceBus__FullyQualifiedNamespace` | All four components in integration using Azure identity | `example.servicebus.windows.net`. Supply a hostname and omit SAS configuration. |
| `ServiceBus__ManagedIdentityClientId` | Messaging clients using a user-assigned identity | Use the client UUID for that component. Leave unset for system-assigned identity. |
| `AssignmentFeedback__TimeoutSeconds` | Central API | Default `60`. Valid values are positive whole seconds. |
| `Demo__TechnologyColleagues` | Central API | `false` default. `true` enables the extra technology demo identities. |
| `Demo__ReferenceDate` | Central API | See [demonstration date](setup.md#demonstration-date) for the override and reset. |
| `ReverseProxy__KnownProxies__0` | API behind the reverse proxy | Direct peer IP such as `192.0.2.10`. Add indexed entries via .NET configuration when there are several known peers. |
| `AllowedHosts` | API behind the reverse proxy | Expected host names as a semicolon-delimited list, for example `assignments.example.invalid`. |
| `ASPNETCORE_HTTPS_PORT` | Optional API redirection | Redirect port, usually `443` if enabled. A private HTTP upstream can let the reverse proxy enforce HTTPS. |
| `ASPNETCORE_URLS` | Per component | `http://+:8080` in containers. Retain the matching network and port configuration. |

AssessmentConsumer and the one-shot fixture publishing commands require a broker.
The browser-only example mode uses only packaged fixtures. Invalid mandatory
settings fail during startup with the setting name. Restrict administrative
access to the injected environment and connection diagnostics.

For four user-assigned identities in Compose set `API_SERVICEBUS_CLIENT_ID`, `STUDENT_SERVICEBUS_CLIENT_ID`, `ASSESSOR_SERVICEBUS_CLIENT_ID`, and `CONSUMER_SERVICEBUS_CLIENT_ID` separately. Compose supplies each to its component as `ServiceBus__ManagedIdentityClientId`.

## HTTPS and the reverse proxy

Terminate TLS at the proxy with a certificate for the application DNS name.
Keep the API upstream private. Configure an exact
`ReverseProxy__KnownProxies__0` for the hop that connects to Kestrel. The API
accepts a single pair of `X-Forwarded-For` and `X-Forwarded-Proto` headers
from trusted peers. Have the proxy overwrite those headers with the client
address and observed scheme. Preserve the expected Host header and allow
WebSocket upgrades and long-lived connections. Forwarded-header middleware
runs before HTTPS redirection. Leave the generic forwarded-header switches
unset and use the explicit trusted proxy list.

The relevant Nginx directives fit inside the HTTPS virtual host. Set the certificate, TLS policy, DNS, access restrictions and upstream to the values of the hosting environment.

```nginx
# Define this map at the HTTP level.
map $http_upgrade $connection_upgrade {
    default upgrade;
    '' close;
}

# Define this location in the TLS virtual host.
location / {
    proxy_pass http://api:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_read_timeout 90s;
}
```

Configure the host to keep the API instance active regardless of browser
traffic. The outbox publisher and feedback and source listeners run as
background services in full integration. On an API restart, browsers
reconnect and rejoin their active sessions. MariaDB retains assignments,
audit and revisions, outbox records and feedback receipts.

## Health and recovery

| Route | Behavior |
| --- | --- |
| `/health`, `/health/live` | Process liveness and the existing plain-text `Healthy` response. |
| `/health/ready` | HTTP 503 when a required dependency is unhealthy. Defaults to HTTP 200 in example mode. |
| `/health/dependencies` | Same HTTP status as readiness, with JSON containing only the overall status and four dependency states. |

The readiness probe checks the database schema history, both sources' `/health` routes, and, in full integration, peeks the feedback subscription using the API's existing receive permission. Each probe has a four-second cancellation timeout. HTTP-only mode marks the broker disabled. Example mode marks all dependencies disabled.

Use liveness to decide whether to restart a failed process. Use readiness to
identify temporary dependency failures. A broker failure leaves the live host
and local writes available while publication is retried. A source outage
affects reads and writes that need the corresponding facts. A MariaDB outage
affects persistent assignment work. After recovery, check readiness and
review transfer statuses. Inspect per-component logs in the configured runner
or hosting platform. Use `docker compose logs` with the same project and
overlay selection when running in Compose. Health responses use status
labels and omit internal exception and connection details. Follow the
[database recovery procedure](mariadb-deployment.md#recover-from-failure)
before resuming a rollout after a failed migration.

## Windesheim verification

Translate the Compose configuration into the chosen platform's settings for
service discovery, secret injection, trusted proxy addresses, WebSocket
lifecycle, continuous operation and one-shot tasks. Confirm that the
environment provides MariaDB connectivity and TLS trust, broker and managed
identity network access, and a backup and restore path. The
[handoff checklist](deployment.md#windesheim-handoff) records which settings
and services Windesheim must supply. Use isolated fictitious test data to
verify the target.
