using System.Net.Http.Json;
using System.Text.Json;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    [Theory]
    [InlineData("assign")]
    [InlineData("replace")]
    [InlineData("correct")]
    public async Task CandidateParity_ReturnsMatchingResultsForEachParticipation(string purpose)
    {
        var firstAssignmentId = await CreateActiveAssignmentAsync();
        SeedReplacementAssessor();
        var secondId = AddParticipant(2);
        var openId = AddParticipant(3);
        var second = Assert.Single((await ExecuteBatchAsync("/api/assignments",
            new { participationId = secondId, assessorId = _replacementAssessorId, expectedRevision = 0L })).Results);
        Assert.Equal("processed", second.Status);
        Assert.NotNull(second.AssignmentId);

        // Supply matching names in reverse ID order to check the tie-breaker.
        var higherId = AddCandidateProfile(Guid.Parse("00000000-0000-0000-0000-000000000102"), "A004", "Alex", _assessmentId);
        var lowerId = AddCandidateProfile(Guid.Parse("00000000-0000-0000-0000-000000000101"), "A003", "Alex", _assessmentId);
        AddCandidateProfile(Guid.NewGuid(), "A005", "Uncertified", _assessmentId, certified: false);
        AddCandidateProfile(Guid.NewGuid(), "A006", "Unqualified", _assessmentId, qualified: false);
        // A qualification without a visible profile cannot supply a candidate.
        _api.Sources.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = Guid.NewGuid(), AssessmentId = _assessmentId, IsQualified = true
        });
        var otherAssessment = AddQualifiedAssessment(_technology.Domain.DomainId, "ICT-002", "Other assessment");
        AddCandidateProfile(Guid.NewGuid(), "A007", "Missing qualification", otherAssessment);
        var business = DemoUserDirectory.GetAll().Single(x => x.Domain.Name == "Business").Domain;
        _api.Sources.EducationalDomains.Add(new EducationalDomain { DomainId = business.DomainId, Name = business.Name });
        var businessAssessmentId = Guid.NewGuid();
        _api.Sources.Assessments.Add(new Assessment
        {
            AssessmentId = businessAssessmentId, DomainId = business.DomainId, Code = "BUS-001", Name = "Business"
        });
        AddCandidateProfile(Guid.NewGuid(), "A008", "Business", businessAssessmentId);

        var group = await _client.GetFromJsonAsync<JsonElement>($"/api/sessions/{_sessionId}/candidates?purpose={purpose}");
        Assert.Equal(3, group.GetProperty("totalCount").GetInt32());
        var rows = group.GetProperty("items").Deserialize<CandidatesResponse[]>(JsonSerializerOptions.Web)!;
        Assert.Equal(3, rows.Length);

        var firstAssessor = new AssessorRef(_assessorId, "A001", "Test Assessor");
        var secondAssessor = new AssessorRef(_replacementAssessorId, "A002", "Replacement Assessor");
        if (purpose == "assign")
        {
            await AssertCandidateParityAsync(rows, purpose, _participationId, firstAssignmentId, "assignmentAlreadyExists");
            await AssertCandidateParityAsync(rows, purpose, secondId, second.AssignmentId, "assignmentAlreadyExists");
            await AssertCandidateParityAsync(rows, purpose, openId, null, null, lowerId, higherId, secondAssessor, firstAssessor);
        }
        else
        {
            await AssertCandidateParityAsync(rows, purpose, _participationId, firstAssignmentId, null, lowerId, higherId, secondAssessor);
            await AssertCandidateParityAsync(rows, purpose, secondId, second.AssignmentId, null, lowerId, higherId, firstAssessor);
            await AssertCandidateParityAsync(rows, purpose, openId, null, "noActiveAssignment");
        }
    }

    private AssessorRef AddCandidateProfile(Guid assessorId, string employeeNumber, string firstName,
        Guid assessmentId, bool certified = true, bool qualified = true)
    {
        _api.Sources.Assessors.Add(new Assessor
        {
            AssessorId = assessorId, EmployeeNumber = employeeNumber, FirstName = firstName, LastName = "Assessor", IsCertified = certified
        });
        _api.Sources.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = assessorId, AssessmentId = assessmentId, IsQualified = qualified
        });
        return new AssessorRef(assessorId, employeeNumber, $"{firstName} Assessor");
    }

    private async Task AssertCandidateParityAsync(CandidatesResponse[] rows, string purpose, Guid participationId,
        Guid? assignmentId, string? reason, params AssessorRef[] candidates)
    {
        var groupRow = Assert.Single(rows, row => row.ParticipationId == participationId);
        var individual = await _client.GetFromJsonAsync<CandidatesResponse>($"/api/participations/{participationId}/candidates?purpose={purpose}");
        Assert.NotNull(individual);
        Assert.Equal(participationId, individual.ParticipationId);
        Assert.Equal(purpose, individual.Purpose);
        Assert.Equal(assignmentId, individual.ActiveAssignmentId);
        Assert.Equal(assignmentId.HasValue ? 1L : 0L, individual.CurrentRevision);
        Assert.Equal(reason, individual.UnavailableReason);
        Assert.Equal<AssessorRef>(candidates, individual.Items);
        Assert.Equal<AssessorRef>(individual.Items, groupRow.Items);
        Assert.Equivalent(individual, groupRow, strict: true);
    }
}
