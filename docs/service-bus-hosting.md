# Service Bus hosting

The central API, both publishers and AssessmentConsumer use the
[shared Service Bus configuration](../src/AssessorAssignment.ServiceBus/ServiceBusConnection.cs).
Each host reads its settings at startup. Inject any SAS secrets through the
host's secret provider or environment mechanism. On compatible Azure hosts,
configure a managed identity and its topic or subscription access.

| Mode | Runtime settings | Components |
| --- | --- | --- |
| Example preview | Leave Service Bus settings unset. | Standalone frontend in the API image |
| Live HTTP | Leave Service Bus settings unset or blank. | API, StudentPublisher `serve`, AssessorPublisher `serve` |
| SAS | Set `SERVICE_BUS_CONNECTION_STRING`. The local emulator connection string includes `UseDevelopmentEmulator=true`. | Full chain and one-shot publishing |
| Managed identity | Set `ServiceBus__FullyQualifiedNamespace` to the namespace DNS name, such as `assessor-poc-example.servicebus.windows.net`. Optionally set `ServiceBus__ManagedIdentityClientId` to the user-assigned identity's client ID GUID. An omitted or blank client ID selects the system-assigned identity. | Full chain and one-shot publishing |

For full integration, choose one of the connection string or managed identity
namespace. A standalone client ID, a namespace containing a scheme, port or
path, a malformed connection string, or a conflicting combination fails with a
configuration error. The API and consumer use multiple entities, so provide a
namespace-level connection string in SAS mode. Each publisher also accepts an
entity-scoped connection string for its own topic. Managed identity mode uses
`ManagedIdentityCredential`. The [hosting configuration](hosting.md#runtime-configuration)
lists the separate Compose overrides for per-component identity client IDs.

## Topology

The [Bicep template](../infrastructure/servicebus/topology.bicep) targets a
named, existing Standard or Premium namespace in the supplied resource group.
It declares the four topic and subscription pairs. Provision the namespace,
identities, network access and role assignments separately. Use the
[local broker guide](service-bus-setup.md) for emulator verification.

| Topic | Subscription | Sender | Receiver |
| --- | --- | --- | --- |
| `student-events` | `assignment-service` | StudentPublisher | Central API |
| `assessor-events` | `assignment-service` | AssessorPublisher | Central API |
| `assignment-events` | `assessment-consumer` | Central API | AssessmentConsumer |
| `assignment-feedback` | `assignment-service` | AssessmentConsumer | Central API |

The Azure topics and subscriptions use a one-hour default TTL, a one-minute
subscription peek lock and five delivery attempts. Sessions and broker
duplicate detection are disabled. The [emulator configuration](../infrastructure/servicebus/Config.json)
sets the equivalent topic TTL and subscription delivery settings. See
[messaging](contracts/messaging.md) for application-level identity, revision
and duplicate handling.

The subscriptions dead-letter messages after the delivery limit. Azure expiry
dead-lettering is disabled, which matches the emulator configuration's
omitted expiry option. Inspect dead-lettered messages separately and agree a
replay or settlement procedure after correcting the problem.
[Azure Service Bus dead-letter queues](https://learn.microsoft.com/azure/service-bus-messaging/service-bus-dead-letter-queues)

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

The local emulator tests exercise the emulator SAS client, topic and
subscription behavior, and application recovery. Verify identity attachment,
token acquisition, per-entity role propagation, DNS and AMQP network access,
and an end-to-end publish and consume cycle on the chosen Windesheim
infrastructure when available. Record results with the deployed release
revision and the actual resource scope.
