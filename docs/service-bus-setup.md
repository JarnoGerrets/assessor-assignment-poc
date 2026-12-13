# Azure Service Bus â€“ Local Development Setup



## Purpose



This document describes how to initialise the local messaging infrastructure and validate communication between independent .NET applications.



## Prerequisites



- .NET 10 SDK (stable)

- Docker Desktop

- Docker Compose

- Git



## Infrastructure



The local infrastructure consists of two containers:



- Azure Service Bus Emulator

- Microsoft SQL Server 2022



The emulator exposes ports 5672 and 5300 exclusively through localhost.



### Topics and subscriptions



| Topic | Subscription |

|---|---|

| student-events | assignment-service |

| assessor-events | assignment-service |

| assignment-events | assessment-consumer |



These entities are provisioned through the emulator configuration file.



## Configuration



Navigate to the infrastructure directory and copy the environment template:



```powershell

cd infrastructure

Copy-Item .env.example .env

```



Configure a strong local SQL Server password and accept the applicable licence terms in the `.env` file.



The `.env` file must never be committed to version control.



## Starting the infrastructure



```powershell

docker compose up -d

docker compose ps

```



Verify emulator readiness:



```powershell

Invoke-WebRequest http://localhost:5300/health

```



The health endpoint should return HTTP 200. During initialisation, it may temporarily return HTTP 503.



## Messaging smoke test



Return to the repository root:



```powershell

cd ..

```



Configure the local emulator connection string:



```powershell

$env:SERVICE\_BUS\_CONNECTION\_STRING = "Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS\_KEY\_VALUE;UseDevelopmentEmulator=true;"

```



The connection string contains the emulator's documented static development credentials and must not be used in production.



Publish a synthetic student event:



```powershell

dotnet run --project mocks/StudentPublisher

```



Receive and acknowledge the event:



```powershell

dotnet run --project mocks/AssessmentConsumer

```



### Expected result



- The publisher successfully publishes a JSON message.

- The service bus routes the message to the configured subscription.

- The consumer receives the message after the publisher has terminated.

- The consumer acknowledges successful message processing.



## Troubleshooting



Inspect container logs:



```powershell

cd infrastructure

docker compose logs servicebus --tail 50

docker compose logs mssql --tail 50

```



## Stopping the infrastructure



```powershell

docker compose down

```



## Limitations



This environment is intended exclusively for local development and technical validation.



The current consumer implementation temporarily subscribes to student events for smoke-testing purposes. This does not represent the final application architecture.



The current message contracts, topic names and configuration settings are provisional.



## References



- https://learn.microsoft.com/en-us/azure/service-bus-messaging/test-locally-with-service-bus-emulator

- https://github.com/Azure/azure-service-bus-emulator-installer


