using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using MySqlConnector;

namespace AssessorAssignment.Infrastructure.Persistence;

public sealed class AssignmentSchemaException(string message) : Exception(message);

public static class AssignmentSchema
{
    public static async Task<(int Applied, int Pending)> RunAsync(string connectionString, bool migrate, CancellationToken cancellationToken)
    {
        var options = new DbContextOptionsBuilder<AssignmentDbContext>();
        // Closing the dedicated session releases the advisory lock even after a failure.
        var settings = new MySqlConnectionStringBuilder(connectionString) { Pooling = false };
        options.UseAssignmentDatabase(settings.ConnectionString);
        await using var db = new AssignmentDbContext(options.Options);
        await db.Database.OpenConnectionAsync(cancellationToken);

        // Hold one session across the schema inspection and EF's own migration lock.
        await using var acquire = db.Database.GetDbConnection().CreateCommand();
        acquire.CommandText = "SELECT GET_LOCK(SHA2(CONCAT('assessor-assignment:', DATABASE()), 256), 15)";
        if (Convert.ToInt64(await acquire.ExecuteScalarAsync(cancellationToken)) != 1L)
            throw new AssignmentSchemaException("Could not acquire the database migration lock. Wait for the active migration or status check.");

        var migrations = db.Database.GetMigrations().ToArray();
        var applied = await CheckAsync(db, migrations, cancellationToken);
        if (migrate && applied < migrations.Length)
        {
            await db.Database.MigrateAsync(cancellationToken);
            applied = await CheckAsync(db, migrations, cancellationToken);
        }
        return (applied, migrations.Length - applied);
    }

    private static async Task<int> CheckAsync(AssignmentDbContext db, string[] migrations, CancellationToken cancellationToken)
    {
        var applied = (await db.Database.GetAppliedMigrationsAsync(cancellationToken)).ToArray();
        if (!applied.SequenceEqual(migrations.Take(applied.Length)))
            throw new AssignmentSchemaException("The migration history is not a compatible prefix of this application release. Stop and investigate.");

        var assembly = db.GetService<IMigrationsAssembly>();
        var initializer = db.GetService<IModelRuntimeInitializer>();
        var snapshots = migrations.Select(id =>
        {
            var target = assembly.CreateMigration(assembly.Migrations[id], db.Database.ProviderName!).TargetModel;
            return initializer.Initialize(target, designTime: true).GetRelationalModel().Tables.ToArray();
        }).ToArray();
        var managed = snapshots.SelectMany(tables => tables).Select(table => table.Name).ToHashSet(StringComparer.Ordinal);
        var current = applied.Length == 0 ? [] : snapshots[applied.Length - 1];
        var expected = new HashSet<(string Table, string Kind, string Name)>();
        foreach (var table in current)
        {
            expected.Add((table.Name, "table", ""));
            expected.UnionWith(table.Columns.Select(column => (table.Name, "column", column.Name)));
            expected.UnionWith(table.Indexes.Select(index => (table.Name, "index", index.Name)));
            expected.UnionWith(table.ForeignKeyConstraints.Select(key => (table.Name, "foreign key", key.Name)));
            if (table.PrimaryKey is not null)
                expected.Add((table.Name, "index", "PRIMARY"));
        }

        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.CommandText = """
            SELECT TABLE_NAME, 'table', '' FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = DATABASE() AND ENGINE = 'InnoDB'
            UNION ALL
            SELECT TABLE_NAME, 'column', COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
            UNION ALL
            SELECT TABLE_NAME, 'index', INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
            UNION ALL
            SELECT TABLE_NAME, 'foreign key', CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS
            WHERE CONSTRAINT_SCHEMA = DATABASE()
            """;
        var actual = new HashSet<(string Table, string Kind, string Name)>();
        await using var rows = await command.ExecuteReaderAsync(cancellationToken);
        while (await rows.ReadAsync(cancellationToken))
        {
            var table = rows.GetString(0);
            if (managed.Contains(table))
                actual.Add((table, rows.GetString(1), rows.GetString(2)));
        }

        if (!expected.SetEquals(actual))
            throw new AssignmentSchemaException("The MariaDB schema does not match the recorded migration history. "
                + "Inspect the schema and follow the migration recovery procedure before retrying.");
        return applied.Length;
    }
}
