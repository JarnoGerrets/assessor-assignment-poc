using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Persistence;

public static class TransferQueries
{
    // Match AssignmentWriter's lock order. No consistent read before locking the revision.
    public static async Task<(long Revision, OutboxMessage? Message)> LockTransferAsync(
        this AssignmentDbContext db, Guid id, CancellationToken token)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Transfer locks require a transaction.");

        var revisions = await db.AssignmentRevisions.FromSqlInterpolated(
            $"SELECT * FROM AssignmentRevisions WHERE ParticipationId = {id} FOR UPDATE")
            .AsNoTracking().ToListAsync(token);
        var revision = revisions.SingleOrDefault()?.Revision ?? 0;
        if (revision == 0) return (0, null);

        var messages = await db.OutboxMessages.FromSqlInterpolated($"""
            SELECT * FROM OutboxMessages WHERE ParticipationId = {id} AND Revision = {revision}
            ORDER BY CreatedAt DESC LIMIT 1 FOR UPDATE
            """).ToListAsync(token);
        return (revision, messages.SingleOrDefault());
    }
}
