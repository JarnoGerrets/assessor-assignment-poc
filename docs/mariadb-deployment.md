# Initialize or upgrade MariaDB

Use a dedicated MariaDB 11.4 database and take a verified backup before upgrading a database with existing data. The API image includes the EF Core migrations for that exact application version. Its `migrate` and `migration-status` commands run without opening an HTTP listener or contacting the sources or Service Bus. The database must already exist.

## Accounts and TLS

Have the database administrator create separate application and migration accounts, restricted to the designated database and deployment network. The application reads and writes its data with `SELECT`, `INSERT` and `UPDATE`. The migrations in this release also need `CREATE`, `ALTER`, `INDEX` and `REFERENCES` to initialize and update the database. Review permissions again when a new release introduces migrations with additional operations.

The following statements illustrate grants. Replace the network placeholder with the host scope used by the database host. Create the accounts with credentials from the environment’s secret store and enforce `REQUIRE SSL` on both accounts.

```sql
CREATE DATABASE assignments CHARACTER SET utf8mb4;
GRANT SELECT, INSERT, UPDATE ON assignments.* TO 'assignment_app'@'<app-network>';
GRANT SELECT, INSERT, UPDATE, CREATE, ALTER, INDEX, REFERENCES
  ON assignments.* TO 'assignment_migrator'@'<migration-network>';
```

Supply these settings through the hosting platform or an ignored, access-controlled environment file.

| Setting | Consumer | Example or requirement |
| --- | --- | --- |
| `ConnectionStrings__DefaultConnection` | API | `Server=db.example.test;Port=3306;Database=assignments;User ID=assignment_app;Password=<secret>;SslMode=VerifyFull` |
| `ConnectionStrings__MigrationConnection` | Migration command | Same host and database with `User ID=assignment_migrator` and its separate secret. |
| `Database__RequireTls` | API and migration command | Defaults to `true` outside Development. Use `false` only for an isolated local database without managed certificates. |
| `ASPNETCORE_ENVIRONMENT` | API and migration command | Use `Staging` for a deployment rehearsal and `Production` for a hosted environment requiring production defaults. |

When TLS is required and `SslMode` is omitted, the application selects `VerifyFull`. Explicit weaker modes and deferred certificate validation are rejected. Use the server DNS name listed in its certificate and a trusted certificate chain. For a private CA, mount its public PEM read-only into both `api` and `migrate` through a hosting overlay, and set `SslCa=/run/ca/mariadb.pem` in both connection strings. Manage the database server’s private key on the server. Typical local unencrypted rehearsals use `Database__RequireTls=false` and `SslMode=Disabled` against infrastructure dedicated to the rehearsal. [MySqlConnector TLS options](https://mysqlconnector.net/connection-options/)

## Run the migration

Configure the Compose environment and select the release API image. Start the database and wait until it accepts connections. In PowerShell, use the same project and overlay configuration as the deployment. The Compose wrapper keeps legacy development exports out of the selected migration profile.

```powershell
$compose = 'infrastructure/Invoke-ContainerCompose.ps1'
$deploy = @('-p', 'assessor-staging', '--env-file', '.artifacts/staging.env',
  '-f', 'infrastructure/compose.app.yml', '-f', 'infrastructure/compose.migration.yml')
& $compose @deploy run --rm --no-deps migrate migration-status
if ($LASTEXITCODE) { throw 'Schema inspection failed. Stop and investigate before migrating.' }
& $compose @deploy run --rm --no-deps migrate
if ($LASTEXITCODE) { throw 'Migration failed. Stop and follow the recovery procedure.' }
& $compose @deploy run --rm --no-deps migrate migration-status
```

Add the same MariaDB or custom mount overlays to `$deploy` when they are part of the target environment. On a host with a matching Release build, use `dotnet AssessorAssignment.Api.dll migration-status` and `dotnet AssessorAssignment.Api.dll migrate` with the equivalent environment. Keep the migration connection out of the web API container. The Developer API continues to migrate on startup using its existing development configuration.

`migration-status` reports applied and pending migration counts. It exits successfully for an empty or older compatible schema so the deployment can continue to `migrate`. The migration command serializes execution with a database advisory lock and applies only pending migrations. Both commands compare the migration history with the release and inspect the InnoDB tables, columns, indexes and foreign-key names managed by the migrations. A successful migration leaves zero pending migrations. Repeat the command with the same image to confirm it is up to date. Start the application after the migration command succeeds.

## Recover from failure

MariaDB DDL can commit individual statements before EF records the migration in `__EFMigrationsHistory`. Stop the rollout and keep competing deployment jobs away from the schema. Preserve the error, image revision, and a snapshot or backup for diagnosis. Inspect the migration history and `SHOW CREATE TABLE` for affected application tables. Compare against the relevant `Up` operations in `src/AssessorAssignment.Infrastructure/Persistence/Migrations/`. Check columns, types, defaults, indexes and constraints as well as which migration rows exist.

If the failure occurred before a schema change, correct the access or connectivity problem, run `migration-status`, and rerun `migrate`. If any DDL applied without a matching migration row, plan recovery with the database owner. Restore a verified pre-upgrade backup into a clean database or use a reviewed correction that restores the schema recorded in migration history. Run `migration-status` again before applying the pending migrations. Treat unknown or newer migration entries as an incompatible application version and select the correct image. Avoid editing history as a shortcut. Keep migration errors and health responses free of connection details and credentials.

## Verify the deployment path

With a dedicated MariaDB test instance, run `dotnet test -c Release --filter FullyQualifiedName~AssignmentSchemaTests`. The tests cover an empty schema, repeat migration, upgrading a populated schema and refusing partially applied DDL until its prior shape is restored.

For a TLS rehearsal, use a test CA, a server certificate with a DNS subject alternative name, and a MariaDB instance provisioned with `--ssl-ca`, `--ssl-cert`, `--ssl-key` and `--require-secure-transport=ON`. Use a database reserved for the test. In `Staging`, `migration-status` should succeed with a trusted CA and the certificate’s DNS name. Run the same command with the CA removed from both the trust store and `SslCa`, then with the CA restored and a hostname absent from the certificate. Both calls should fail. With the correct CA and hostname, `migrate` should fail against the empty database using the restricted account and succeed using the migration account. Start the API with the restricted account and verify an assignment can be read and written after migration.
