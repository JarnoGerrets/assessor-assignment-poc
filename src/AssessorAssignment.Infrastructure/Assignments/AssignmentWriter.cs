using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Infrastructure.Assignments;

public sealed class AssignmentWriter(AssignmentDbContext context, IStudentSource students,
    CandidateQueries candidates, TimeProvider clock, ILogger<AssignmentWriter> logger,
    ScreenChanges? changes = null, OutboxSignal? outbox = null)
{
    private readonly AssignmentPreparation preparation = new(students, candidates);
    private readonly AssignmentRowTransaction transaction = new(context, candidates, clock, logger);

    public async Task<List<(AssignmentWriteResult Result, ParticipationFacts? Participation)>> WriteAsync(
        IReadOnlyList<AssignmentCommand> commands, CancellationToken token)
    {
        if (commands.Count == 0)
            return [];

        using var batch = new ScreenChanges.Batch(changes);
        var rows = await preparation.PrepareAsync(commands, token);
        var firstResults = new Dictionary<Guid, AssignmentWriteResult>();
        var results = new List<(AssignmentWriteResult, ParticipationFacts?)>(commands.Count);
        foreach (var command in commands)
        {
            token.ThrowIfCancellationRequested();
            var id = command.ParticipationId;
            var row = rows.GetValueOrDefault(id);
            if (firstResults.TryGetValue(id, out var previous))
            {
                results.Add((previous with { Status = "skipped", ErrorCode = "duplicateParticipation" }, row?.Facts));
                continue;
            }

            var result = row is null
                ? new AssignmentWriteResult { ParticipationId = id, Status = "failed", ErrorCode = "resourceNotFound" }
                : await transaction.ExecuteAsync(row, token);
            if (result.Status == "processed" && row is not null)
                batch.Record(row.Facts.DomainId, row.Facts.SessionId);
            firstResults.Add(id, result);
            results.Add((result, row?.Facts));
        }
        if (firstResults.Values.Any(r => r.Status == "processed")) outbox?.Notify();
        return results;
    }

    // Revalidate both the observed ID and revision under the row lock. Redelivery reads fresh facts.
    internal async Task EndFromSourceAsync(ParticipationFacts facts, Guid assignmentId, long revision,
        Guid eventId, string reason, CancellationToken token)
    {
        var command = new TerminateAssignmentCommand
        {
            DomainId = facts.DomainId,
            ParticipationId = facts.ParticipationId,
            UserId = Guid.Empty,
            ExpectedActiveAssignmentId = assignmentId,
            ExpectedRevision = revision,
            Reason = reason
        };

        var row = new PreparedAssignment(command, facts, SourceError: null, SourceEventId: eventId);
        await transaction.ExecuteAsync(row, token);
        outbox?.Notify();
        changes?.Publish(new ScreenChange.Assignment(facts.DomainId, facts.SessionId));
    }
}
