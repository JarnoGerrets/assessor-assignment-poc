# Service Bus hosting

The central API, both publishers and the assessment consumer use the same authentication selection. Settings are read at startup. Inject secrets through the host's supported secret provider or environment mechanism. Hosted Azure deployments can use a managed identity without injecting SAS credentials.

| Mode | Runtime settings | Components |
| --- | --- | --- |
| Example preview | Leave Service Bus settings unset. | Standalone frontend in the API image |
| Live HTTP | Leave Service Bus settings unset or blank. | API, StudentPublisher `serve`, AssessorPublisher `serve` |
| SAS | Set `SERVICE_BUS_CONNECTION_STRING`. The local emulator connection string includes `UseDevelopmentEmulator=true`. | Full chain and one-shot publishing |
| Managed identity | Set `ServiceBus__FullyQualifiedNamespace` to the namespace DNS name, such as `assessor-poc-example.servicebus.windows.net`. Optionally set `ServiceBus__ManagedIdentityClientId` to the user-assigned identity's client ID GUID. An omitted or blank client ID selects the system-assigned identity. | Full chain and one-shot publishing |

Set exactly one of the connection string or managed identity namespace. A standalone client ID, a namespace containing a scheme, port or path, a malformed connection string, or a conflicting combination fails with a configuration error. The consumer and one-shot publishers require messaging. The API and consumer need access to multiple entities, so use a namespace-level connection string when running them in SAS mode. Each publisher also accepts an entity-scoped connection string for its own topic. The SDK uses `ManagedIdentityCredential` in managed identity mode.

## Topology

`infrastructure/servicebus/topology.bicep` targets a named, existing Standard or Premium namespace in the supplied resource group. It declares the four topic and subscription pairs. The namespace, identities, network access and role assignments are supplied separately.

| Topic | Subscription | Sender | Receiver |
| --- | --- | --- | --- |
| `student-events` | `assignment-service` | StudentPublisher | Central API |
| `assessor-events` | `assignment-service` | AssessorPublisher | Central API |
| `assignment-events` | `assessment-consumer` | Central API | AssessmentConsumer |
| `assignment-feedback` | `assignment-service` | AssessmentConsumer | Central API |

The topics and subscriptions use a one-hour default TTL. Subscriptions use a one-minute peek lock, allow five delivery attempts and have sessions disabled. Broker duplicate detection is disabled, which preserves the application's existing event identity, revision and outbox handling.

Handlers explicitly dead-letter invalid or unsupported events where their listener defines that disposition. A message that exceeds its delivery count is moved to the subscription's dead-letter queue. Azure expiry dead-lettering is explicitly off, which matches the emulator configuration's omitted expiry setting and avoids retaining every expired demonstration message. Expired messages are discarded by the broker. Keep policy changes aligned across environments if expired messages later need to be retained. Inspect and settle dead-lettered messages as a separate operational action after correcting the source problem. [Azure Service Bus dead-letter queues](https://learn.microsoft.com/azure/service-bus-messaging/service-bus-dead-letter-queues)

Validate the template and example parameters locally using the Bicep CLI:

```powershell
New-Item -ItemType Directory -Force .artifacts | Out-Null
bicep build infrastructure/servicebus/topology.bicep --outfile .artifacts/servicebus-topology.json
bicep build-params infrastructure/servicebus/topology.example.bicepparam --outfile .artifacts/servicebus-topology.parameters.json
```

## Azure access

Attach an identity to each hosted component and grant data roles at the narrowest applicable entity scope. Runtime identities need data-plane rights. Creating or updating the topology requires a separate deployment identity with management-plane rights.

| Identity | Azure Service Bus Data Sender | Azure Service Bus Data Receiver |
| --- | --- | --- |
| StudentPublisher | `student-events` topic | None |
| AssessorPublisher | `assessor-events` topic | None |
| Central API | `assignment-events` topic | `assignment-service` subscriptions under `student-events`, `assessor-events`, and `assignment-feedback` |
| AssessmentConsumer | `assignment-feedback` topic | `assessment-consumer` subscription under `assignment-events` |

The subscription resource scope is `<namespace-resource-id>/topics/<topic>/subscriptions/<subscription>`. The Azure CLI can assign roles at subscription resource scope. The API also uses its existing feedback subscription receive permission for its non-consuming broker health probe. [Microsoft Learn on Service Bus roles and scopes](https://learn.microsoft.com/azure/service-bus-messaging/service-bus-managed-service-identity)

The local emulator tests exercise the SAS client, topic/subscription behavior and application recovery. Resource-side authorization and Managed Identity token exchange require the chosen Azure hosting and namespace. Verify identity attachment, token acquisition, per-entity role propagation, DNS and AMQP network access, and a real end-to-end publish/consume cycle in Windesheim's isolated environment when available.
