using AssessorAssignment.Infrastructure.Assignments.Models;

namespace AssessorAssignment.Infrastructure.Assignments;

public sealed class AssignmentBatchHandler(AssignmentWriter writer)
{
    public async Task<IReadOnlyList<AssignmentWriteResult>> ExecuteAsync(IReadOnlyList<AssignmentCommand> commands, CancellationToken cancellationToken)
    {
        var results = new List<AssignmentWriteResult>(commands.Count);
        var processed = new Dictionary<Guid, AssignmentWriteResult>();

        foreach (var command in commands)
        {
            cancellationToken.ThrowIfCancellationRequested();

            if (processed.TryGetValue(command.ParticipationId, out var existing))
            {
                results.Add(existing with
                {
                    Status = "skipped",
                    ErrorCode = "duplicateParticipation"
                });

                continue;
            }

            var result = await writer.WriteAsync(command, cancellationToken);

            processed.Add(command.ParticipationId, result);
            results.Add(result);
        }

        return results;
    }
}