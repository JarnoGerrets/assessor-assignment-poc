using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Sources;

namespace AssessorAssignment.Infrastructure.Assignments;

internal sealed record PreparedAssignment(AssignmentCommand Command, ParticipationFacts Facts,
    string? SourceError, Guid? SourceEventId = null);

internal sealed class AssignmentPreparation(IStudentSource students, CandidateQueries candidates)
{
    internal async Task<Dictionary<Guid, PreparedAssignment>> PrepareAsync(
        IReadOnlyList<AssignmentCommand> commands, CancellationToken token)
    {
        var domainId = commands[0].DomainId;
        if (commands.Any(c => c.DomainId != domainId))
            throw new ArgumentException("All commands must belong to the same user domain.", nameof(commands));

        var firstCommands = commands.DistinctBy(c => c.ParticipationId).ToArray();
        var ids = firstCommands.Select(c => c.ParticipationId).ToArray();
        var reply = await students.LookupParticipationsAsync(domainId, ids, token);
        EnsureSingleSession(reply.Items);

        // Only the first command for each visible participation determines which assessor to check.
        var visible = (from command in firstCommands
                       join facts in reply.Items on command.ParticipationId equals facts.ParticipationId
                       select new { Command = command, Facts = facts, Key = Target(command, facts.AssessmentId) })
                      .ToArray();
        var keys = visible.Select(row => row.Key).OfType<QualificationKey>();
        var qualifications = await candidates.GetEligibilityAsync(domainId, keys, token);

        return visible.ToDictionary(row => row.Command.ParticipationId, row =>
        {
            var candidate = row.Key is null ? null : qualifications.GetValueOrDefault(row.Key);
            var error = AssignmentValidator.ValidateSource(row.Facts, candidate, row.Command is TerminateAssignmentCommand);
            return new PreparedAssignment(row.Command, row.Facts, error);
        });
    }

    internal static void EnsureSingleSession(ParticipationFacts[] rows)
    {
        if (rows.Length == 0) return;

        var first = rows[0];
        if (rows.Any(row => row.SessionId != first.SessionId))
            throw new MultipleSessionsException();

        AssignmentValidator.EnsureConsistentSession(rows, first.AssessmentId, first.SessionStatus);
    }

    private static QualificationKey? Target(AssignmentCommand command, Guid assessmentId) => command switch
    {
        CreateAssignmentCommand create => new QualificationKey(create.AssessorId, assessmentId),
        ReplaceAssignmentCommand replace => new QualificationKey(replace.ReplacementAssessorId, assessmentId),
        TerminateAssignmentCommand => null,
        _ => throw new ArgumentOutOfRangeException(nameof(command))
    };
}
