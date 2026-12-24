using AssessorAssignment.Contracts.Sources;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries.Models;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Infrastructure.Queries;

public sealed class AssessorQueries(AssignmentDbContext context, IStudentSource students, IAssessorSource assessors)
{
    public async Task<List<AssessorOverview>> GetAssessorsAsync(Guid domainId, CancellationToken token)
    {
        var profiles = await assessors.GetAssessorsAsync(domainId, token);

        var certified = profiles
            .Where(a => a.IsCertified)
            .ToArray();

        if (certified.Length == 0)
            return [];

        var assessorIds = certified.Select(a => a.AssessorId).ToArray();

        var assessments = await students.GetAssessmentsAsync(domainId, token);
        var links = await assessors.LookupAssessmentLinksAsync(domainId, assessorIds, token);

        var qualifications = GetQualifiedAssessments(assessments, links.Items);
        var counts = await GetActiveAssignmentCountsAsync(domainId, assessorIds, token);

        return certified
            .Where(a => qualifications.ContainsKey(a.AssessorId))
            .Select(a => new AssessorOverview
            {
                AssessorId = a.AssessorId,
                EmployeeNumber = a.EmployeeNumber,
                DisplayName = $"{a.FirstName} {a.LastName}".Trim(),
                IsCertified = a.IsCertified,
                QualifiedAssessments = qualifications[a.AssessorId],
                ActiveAssignmentCount = counts.GetValueOrDefault(a.AssessorId)
            })
            .OrderBy(a => a.DisplayName, StringComparer.OrdinalIgnoreCase)
            .ThenBy(a => a.AssessorId)
            .ToList();
    }

    private static Dictionary<Guid, AssessmentFacts[]> GetQualifiedAssessments(AssessmentFacts[] assessments, IEnumerable<AssessmentLinks> links)
    {
        var available = assessments.ToDictionary(a => a.AssessmentId);
        var result = new Dictionary<Guid, AssessmentFacts[]>();

        foreach (var link in links)
        {
            var qualified = link.AssessmentIds
                .Where(available.ContainsKey)
                .Select(id => available[id])
                .OrderBy(a => a.Code, StringComparer.OrdinalIgnoreCase)
                .ThenBy(a => a.AssessmentId)
                .DistinctBy(a => a.Code, StringComparer.OrdinalIgnoreCase)
                .ToArray();

            if (qualified.Length > 0)
                result.Add(link.AssessorId, qualified);
        }

        return result;
    }

    private async Task<Dictionary<Guid, int>> GetActiveAssignmentCountsAsync(Guid domainId, Guid[] assessorIds, CancellationToken token)
    {
        var active = await context.Assignments
            .Where(a => a.EndedAt == null && assessorIds.Contains(a.AssessorId))
            .Select(a => new { a.AssessorId, a.ParticipationId })
            .ToListAsync(token);

        if (active.Count == 0)
            return [];

        var participationIds = active
            .Select(a => a.ParticipationId)
            .Distinct()
            .ToArray();

        var enrollments = await students.LookupEnrollmentsAsync(domainId, participationIds, token);

        var scopedIds = enrollments.Items
            .Select(e => e.ParticipationId)
            .ToHashSet();

        return active
            .Where(a => scopedIds.Contains(a.ParticipationId))
            .GroupBy(a => a.AssessorId)
            .ToDictionary(g => g.Key, g => g.Count());
    }
}