using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries.Models;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed class CandidateQueries(AssignmentDbContext context, IStudentSource students, IAssessorSource assessors)
{
    public async Task<CandidateContext> GetContextAsync(Guid domainId, Guid participationId, CancellationToken token)
    {
        var facts = await students.GetParticipationAsync(domainId, participationId, token);
        await using var snapshot = await context.Database.BeginTransactionAsync(token);
        var result = await GetLocalContextAsync(facts, token);
        await snapshot.CommitAsync(token);
        return result;
    }

    internal async Task<CandidateContext> GetLocalContextAsync(ParticipationFacts facts, CancellationToken token) =>
        (await GetLocalContextsAsync([facts], token)).Single();

    // Only called inside a local snapshot or the writer's per-row transaction.
    private async Task<CandidateContext[]> GetLocalContextsAsync(ParticipationFacts[] rows, CancellationToken token)
    {
        var ids = rows.Select(r => r.ParticipationId).ToArray();
        var active = await context.Assignments
            .Where(a => ids.Contains(a.ParticipationId) && a.EndedAt == null)
            .Select(a => new { a.ParticipationId, a.Id, a.AssessorId })
            .ToDictionaryAsync(a => a.ParticipationId, token);
        var revisions = await context.AssignmentRevisions.AsNoTracking()
            .Where(r => ids.Contains(r.ParticipationId))
            .ToDictionaryAsync(r => r.ParticipationId, r => r.Revision, token);

        return rows.Select(row =>
        {
            var assignment = active.GetValueOrDefault(row.ParticipationId);
            return new CandidateContext(row, assignment?.Id, assignment?.AssessorId,
                revisions.GetValueOrDefault(row.ParticipationId));
        }).ToArray();
    }

    public async Task<(CandidateContext Context, IEnumerable<CandidateOverview> Candidates)[]> GetSessionCandidatesAsync(
        Guid domainId, Guid sessionId, CancellationToken token)
    {
        var rows = await students.GetParticipantsAsync(domainId, sessionId, token);
        if (rows.Length == 0)
            return [];

        var first = rows[0];
        AssignmentValidator.EnsureConsistentSession(rows, first.AssessmentId, first.SessionStatus);

        var eligible = await GetEligibleAsync(first, token);
        await using var snapshot = await context.Database.BeginTransactionAsync(token);
        var contexts = await GetLocalContextsAsync(rows, token);
        await snapshot.CommitAsync(token);
        return contexts.Select(row => (row, ExcludeCurrentAssessor(eligible, row))).ToArray();
    }

    public async Task<List<CandidateOverview>> GetCandidatesAsync(CandidateContext current, CancellationToken token)
    {
        var eligible = await GetEligibleAsync(current.Participation, token);
        return ExcludeCurrentAssessor(eligible, current).ToList();
    }

    private static IEnumerable<CandidateOverview> ExcludeCurrentAssessor(
        IEnumerable<CandidateOverview> eligible, CandidateContext current) =>
        eligible.Where(candidate => candidate.AssessorId != current.CurrentAssessorId);

    private async Task<List<CandidateOverview>> GetEligibleAsync(ParticipationFacts facts, CancellationToken token)
    {
        var candidates = await assessors.GetCandidatesAsync(facts.DomainId, facts.AssessmentId, token);
        return candidates
            .Where(IsEligible)
            .Select(c => new CandidateOverview
            {
                AssessorId = c.Assessor.AssessorId,
                EmployeeNumber = c.Assessor.EmployeeNumber,
                DisplayName = $"{c.Assessor.FirstName} {c.Assessor.LastName}".Trim()
            })
            .OrderBy(x => x.DisplayName, StringComparer.Ordinal)
            .ThenBy(x => x.AssessorId)
            .ToList();
    }

    internal static bool IsEligible(CandidateFacts candidate) =>
        AssignmentEligibilityService.ValidateAssessor(candidate.Assessor.IsCertified, candidate.IsQualified)
            == AssignmentEligibilityResult.Eligible;

    internal async Task<Dictionary<QualificationKey, QualificationFacts>> GetEligibilityAsync(
        Guid domainId, IEnumerable<QualificationKey> pairs, CancellationToken token)
    {
        var keys = pairs.Distinct().ToArray();
        if (keys.Length == 0)
            return [];

        var reply = await assessors.LookupQualificationsAsync(domainId, keys, token);
        return reply.Items.ToDictionary(q => q.Key);
    }
}
