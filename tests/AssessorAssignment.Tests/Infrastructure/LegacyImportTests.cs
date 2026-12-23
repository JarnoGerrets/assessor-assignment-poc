using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using MySqlConnector;

namespace AssessorAssignment.Tests.Infrastructure;

public class LegacyImportTests
{
    [Theory]
    [InlineData("20261222212756_ExternalAssignmentReferences")]
    [InlineData("20261222222500_RemoveSourceProjections")]
    public async Task Verified_copy_preserves_history_precise_instants_audit_and_delivery(string migration)
    {
        using var folder = new TemporaryBackup(migration);
        using var database = new TestDatabase();
        await using var target = database.CreateContext();
        await LegacyImport.CopyAsync(folder.Path, target);
        await Assert.ThrowsAsync<InvalidOperationException>(() => LegacyImport.CopyAsync(folder.Path, target));
        await using var check = database.CreateContext();
        var rows = await check.Assignments.OrderBy(a => a.StartedAt).ToArrayAsync();
        Assert.Equal(2, rows.Length);
        Assert.Equal(rows[0].EndedAt, rows[1].StartedAt);
        Assert.True(rows[1].IsActive);
        Assert.Equal(TimeSpan.Zero, rows[0].StartedAt.Offset);
        Assert.Equal(1234567L, rows[0].StartedAt.Ticks % TimeSpan.TicksPerSecond);
        Assert.Equal(2, (await check.AssignmentRevisions.SingleAsync()).Revision);
        var audit = await check.AssignmentAuditLogs.SingleAsync(a => a.SourceEventId != null);
        Assert.Equal(folder.EventId, audit.SourceEventId);
        Assert.Equal(rows[1].Id, audit.AssignmentId);
        var messages = await check.OutboxMessages.OrderBy(m => m.Revision).ToArrayAsync();
        Assert.Equal(2, messages.Length);
        Assert.Equal(rows[1].StartedAt, messages[0].PublishedAt);
        Assert.Null(messages[1].PublishedAt);
        Assert.Equal(3, messages[1].RetryCount);
        Assert.Equal("timeout", messages[1].LastError);
        Assert.Equal("{\"text\": \"café\"}", messages[1].Payload);
    }

    [Fact]
    public async Task Failure_on_last_table_rolls_back_whole_import()
    {
        using var folder = new TemporaryBackup("20261222222500_RemoveSourceProjections");
        using var database = new TestDatabase();
        await using var target = database.CreateContext();
        await target.Database.MigrateAsync();
        await target.Database.ExecuteSqlRawAsync("""
            CREATE TRIGGER FailImport BEFORE INSERT ON OutboxMessages FOR EACH ROW
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'forced'
            """);
        var error = await Assert.ThrowsAsync<MySqlException>(() => LegacyImport.CopyAsync(folder.Path, target));
        Assert.Contains("forced", error.Message);
        Assert.False(await target.Assignments.AnyAsync());
        Assert.False(await target.AssignmentRevisions.AnyAsync());
        Assert.False(await target.AssignmentAuditLogs.AnyAsync());
        Assert.False(await target.OutboxMessages.AnyAsync());
    }

    [Fact]
    public async Task Unresolved_legacy_inbox_blocks_cutover()
    {
        using var folder = new TemporaryBackup("20261222212756_ExternalAssignmentReferences", true);
        using var database = new TestDatabase();
        await using var target = database.CreateContext();
        await Assert.ThrowsAsync<InvalidDataException>(() => LegacyImport.CopyAsync(folder.Path, target));
        Assert.Empty(await target.Database.GetAppliedMigrationsAsync());
    }

    private sealed class TemporaryBackup : IDisposable
    {
        public readonly Guid EventId = Guid.NewGuid();
        public readonly string Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), $"{Guid.NewGuid():N}.db");

        public TemporaryBackup(string migration, bool pending = false)
        {
            using var source = new SqliteConnection("Data Source=:memory:");
            source.Open();
            using var command = source.CreateCommand();
            command.CommandText = """
                CREATE TABLE __EFMigrationsHistory(MigrationId TEXT);
                INSERT INTO __EFMigrationsHistory VALUES (@version);
                CREATE TABLE Assignments(Id,ParticipationId,AssessorId,StartedAt,EndedAt,AssignedBy,EndedBy,EndReason);
                INSERT INTO Assignments VALUES (@a,@pid,@old,@start,@change,'user','editor','changed'),
                    (@b,@pid,@new,@change,NULL,'editor',NULL,NULL);
                CREATE TABLE AssignmentRevisions(ParticipationId,Revision);
                INSERT INTO AssignmentRevisions VALUES (@pid,2);
                CREATE TABLE AssignmentAuditLogs(Id,AssignmentId,Action,PerformedBy,PerformedAt,Reason,SourceEventId);
                INSERT INTO AssignmentAuditLogs VALUES (@log1,@a,'Created','user',@start,NULL,NULL),
                    (@log2,@b,'Replaced','editor',@change,'changed',@event);
                CREATE TABLE OutboxMessages(EventId,ParticipationId,Revision,EventType,Payload,CreatedAt,PublishedAt,RetryCount,LastError);
                INSERT INTO OutboxMessages VALUES (@e1,@pid,1,'AssignmentStateChanged','{}',@start,@change,0,NULL),
                    (@e2,@pid,2,'AssignmentStateChanged','{"text": "café"}',@change,NULL,3,'timeout');
                """;
            if (migration.EndsWith("_ExternalAssignmentReferences"))
                command.CommandText += "CREATE TABLE SourceEvents(Outcome); INSERT INTO SourceEvents VALUES (@status);";
            command.Parameters.AddWithValue("@status", pending ? "Pending" : "Applied");
            command.Parameters.AddWithValue("@version", migration);
            command.Parameters.AddWithValue("@event", EventId);
            command.Parameters.AddWithValue("@start", "2026-04-04 10:00:00.1234567+02:00");
            command.Parameters.AddWithValue("@change", "2026-04-04 09:00:00.7654321+00:00");
            foreach (var key in "a b old new pid log1 log2 e1 e2".Split(' '))
                command.Parameters.AddWithValue("@" + key, Guid.NewGuid());
            command.ExecuteNonQuery();
            using var copy = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = Path, Pooling = false }.ToString());
            copy.Open();
            source.BackupDatabase(copy);
        }

        public void Dispose() => File.Delete(Path);
    }
}
