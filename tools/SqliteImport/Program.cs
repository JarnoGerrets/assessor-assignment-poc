using AssessorAssignment.Infrastructure.Persistence;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using MySqlConnector;

if (args.Length != 1)
    throw new ArgumentException("Supply the path of a verified SQLite backup.");
var connection = Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection")
    ?? throw new InvalidOperationException("Set ConnectionStrings__DefaultConnection to an empty MariaDB database.");
var options = new DbContextOptionsBuilder<AssignmentDbContext>();
options.UseAssignmentDatabase(connection);
await using var db = new AssignmentDbContext(options.Options);
await LegacyImport.CopyAsync(args[0], db);
Console.WriteLine("Import verified and committed.");

public static class LegacyImport
{
    // Fixed identifiers, in FK order. Never construct target SQL from source schema or data.
    private static readonly Dictionary<string, string> Tables = new()
    {
        ["Assignments"] = "Id ParticipationId AssessorId StartedAt EndedAt AssignedBy EndedBy EndReason",
        ["AssignmentRevisions"] = "ParticipationId Revision",
        ["AssignmentAuditLogs"] = "Id AssignmentId Action PerformedBy PerformedAt Reason SourceEventId",
        ["OutboxMessages"] = "EventId ParticipationId Revision EventType Payload CreatedAt PublishedAt RetryCount LastError"
    };

    public static async Task CopyAsync(string backup, AssignmentDbContext target)
    {
        using var source = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = Path.GetFullPath(backup), Mode = SqliteOpenMode.ReadOnly, Pooling = false
        }.ToString());
        source.Open();
        using var snapshot = source.BeginTransaction(deferred: true);
        using var read = source.CreateCommand();
        read.Transaction = snapshot;
        object? Scalar(string sql)
        {
            read.CommandText = sql;
            return read.ExecuteScalar();
        }
        if (Scalar("PRAGMA integrity_check") is not "ok" || Scalar("PRAGMA foreign_key_check") != null)
            throw new InvalidDataException("SQLite integrity check failed.");
        if (Scalar("SELECT MAX(MigrationId) FROM __EFMigrationsHistory") is not
            ("20261222212756_ExternalAssignmentReferences" or "20261222222500_RemoveSourceProjections"))
            throw new InvalidDataException("Expected a phase 2, 3 or 4 backup.");
        if (Scalar("SELECT 1 FROM sqlite_schema WHERE name='SourceEvents'") != null &&
            Scalar("SELECT 1 FROM SourceEvents WHERE Outcome IS NULL OR Outcome NOT IN ('Applied','Stale','Invalid','Conflict')") != null)
            throw new InvalidDataException("Resolve pending source events before cutover.");

        // DDL commits implicitly. Provision separately, then transact all four data sets together.
        await target.Database.MigrateAsync();
        await using var tx = await target.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
        var connection = (MySqlConnection)target.Database.GetDbConnection();
        await using var command = connection.CreateCommand();
        command.Transaction = (MySqlTransaction)tx.GetDbTransaction();
        command.CommandText = "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() " +
            "AND ENGINE='InnoDB' AND TABLE_NAME IN ('Assignments','AssignmentRevisions','AssignmentAuditLogs','OutboxMessages')";
        if (Convert.ToInt32(await command.ExecuteScalarAsync()) != Tables.Count)
            throw new InvalidOperationException("Expected four InnoDB tables.");
        foreach (var table in Tables.Keys)
        {
            command.CommandText = $"SELECT 1 FROM `{table}` LIMIT 1";
            if (await command.ExecuteScalarAsync() != null)
                throw new InvalidOperationException($"Target {table} must be empty.");
        }

        foreach (var (table, names) in Tables)
        {
            var fields = names.Split(' ');
            var columns = string.Join(",", fields.Select(f => $"`{f}`"));
            var parameters = string.Join(",", fields.Select(f => $"@{f}"));
            read.CommandText = $"SELECT {columns} FROM `{table}`";
            using var rows = read.ExecuteReader();
            var expected = new Dictionary<Guid, object[]>();
            command.CommandText = $"INSERT INTO `{table}` ({columns}) VALUES ({parameters})";
            while (rows.Read())
            {
                command.Parameters.Clear();
                var values = new object[fields.Length];
                for (int i = 0; i < fields.Length; i++)
                {
                    values[i] = rows.IsDBNull(i) ? DBNull.Value : fields[i] switch
                    {
                        "Id" or "ParticipationId" or "AssignmentId" or "AssessorId" or "EventId" or "SourceEventId" => rows.GetGuid(i),
                        "StartedAt" or "EndedAt" or "CreatedAt" or "PublishedAt" or "PerformedAt" => rows.GetDateTimeOffset(i).UtcTicks,
                        "RetryCount" => rows.GetInt32(i),
                        "Revision" => rows.GetInt64(i),
                        _ => rows.GetString(i)
                    };
                    command.Parameters.AddWithValue("@" + fields[i], values[i]);
                }
                expected.Add((Guid)values[0], values);
                await command.ExecuteNonQueryAsync();
            }
            int count = expected.Count;
            command.Parameters.Clear();
            command.CommandText = read.CommandText;
            await using var actual = await command.ExecuteReaderAsync();
            var stored = new object[fields.Length];
            while (await actual.ReadAsync())
            {
                actual.GetValues(stored);
                if (!expected.Remove(actual.GetGuid(0), out var row) || !stored.SequenceEqual(row))
                    throw new InvalidDataException($"Value mismatch in {table}.");
            }
            if (expected.Count != 0) throw new InvalidDataException($"Missing rows in {table}.");
            Console.WriteLine($"{table}: {count} rows verified.");
        }
        await tx.CommitAsync();
    }
}
