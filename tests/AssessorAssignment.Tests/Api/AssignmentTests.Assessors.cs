using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Enums;
using System.Net;
using System.Net.Http.Json;

namespace AssessorAssignment.Tests.Api;

public sealed partial class AssignmentTests
{
    private async Task<AssessorsResponse> GetAssessorsAsync(string query = "")
    {
        using var response = await _client.GetAsync($"/api/assessors{query}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        return Assert.IsType<AssessorsResponse>(
            await response.Content.ReadFromJsonAsync<AssessorsResponse>());
    }

    [Fact]
    public async Task GetAssessors_ReturnsCertifiedAndQualifiedAssessor()
    {
        Seed();

        var result = await GetAssessorsAsync();

        Assert.Equal(1, result.TotalCount);

        var assessor = Assert.Single(result.Items);

        Assert.Equal(_assessorId, assessor.AssessorId);
        Assert.Equal("A001", assessor.EmployeeNumber);
        Assert.Equal("Test Assessor", assessor.DisplayName);
        Assert.True(assessor.IsCertified);
        Assert.Equal(0, assessor.ActiveAssignmentCount);

        var assessment = Assert.Single(assessor.QualifiedAssessments);

        Assert.Equal(_assessmentId, assessment.AssessmentId);
        Assert.Equal("ICT-001", assessment.Code);
        Assert.Equal("Software Engineering", assessment.Name);
    }

    [Fact]
    public async Task GetAssessors_ExcludesUncertifiedAssessor()
    {
        Seed();

        _api.Sources.Assessors.Single().IsCertified = false;

        var result = await GetAssessorsAsync();

        Assert.Empty(result.Items);
        Assert.Equal(0, result.TotalCount);
    }

    [Fact]
    public async Task GetAssessors_ExcludesUnqualifiedAssessor()
    {
        Seed();

        _api.Sources.AssessorQualifications.Single().IsQualified = false;

        var result = await GetAssessorsAsync();

        Assert.Empty(result.Items);
        Assert.Equal(0, result.TotalCount);
    }

    [Fact]
    public async Task GetAssessors_GroupsMultipleAssessmentsPerAssessor()
    {
        Seed();

        AddQualifiedAssessment(_technology.Domain.DomainId, "ICT-002", "Databases");

        var result = await GetAssessorsAsync();

        var assessor = Assert.Single(result.Items);

        Assert.Equal(2, assessor.QualifiedAssessments.Count);

        Assert.Contains(assessor.QualifiedAssessments, a => a.Code == "ICT-001");
        Assert.Contains(assessor.QualifiedAssessments, a => a.Code == "ICT-002");
    }

    [Fact]
    public async Task GetAssessors_ExcludesDuplicateAssessmentCodes()
    {
        Seed();

        AddQualifiedAssessment(_technology.Domain.DomainId, "ICT-001", "Software Engineering");

        var result = await GetAssessorsAsync();

        var assessor = Assert.Single(result.Items);

        Assert.Single(assessor.QualifiedAssessments);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task GetAssessors_SharedCodeDoesNotBroadenCandidateOrWriteEligibility(bool reverse)
    {
        Seed();
        var sources = _api.Sources;
        var alex = sources.Assessors.Single();
        alex.FirstName = "Alex";
        alex.LastName = "";
        var basId = Guid.NewGuid();
        var cleoId = Guid.NewGuid();
        sources.Assessors.AddRange([
            new() { AssessorId = basId, EmployeeNumber = "A002", FirstName = "Bas", LastName = "", IsCertified = true },
            new() { AssessorId = cleoId, EmployeeNumber = "A003", FirstName = "Cleo", LastName = "", IsCertified = true }
        ]);

        // Keep A as Alex's representative even when the source returns B first.
        var assessmentB = AddQualifiedAssessment(_technology.Domain.DomainId, "ict-001", "Software Engineering",
            assessmentId: Guid.Parse("ffffffff-ffff-ffff-ffff-ffffffffffff"));
        var assessmentC = AddQualifiedAssessment(_technology.Domain.DomainId, "ICT-002", "Software Engineering",
            assessorId: cleoId);
        sources.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = basId, AssessmentId = assessmentB, IsQualified = true
        });
        if (reverse)
        {
            sources.Assessments.Reverse();
            sources.Assessors.Reverse();
            sources.AssessorQualifications.Reverse();
        }

        var result = await GetAssessorsAsync();
        Assert.Equal(3, result.TotalCount);
        Assert.Equal(new[] { "Alex", "Bas", "Cleo" }, result.Items.Select(x => x.DisplayName));
        Assert.Equal(new[] { (_assessmentId, "ICT-001"), (assessmentB, "ict-001"), (assessmentC, "ICT-002") },
            result.Items.Select(x => Assert.Single(x.QualifiedAssessments)).Select(x => (x.AssessmentId, x.Code)));

        var candidates = await _client.GetFromJsonAsync<CandidatesResponse>(Candidates);
        Assert.NotNull(candidates);
        Assert.Equal(_assessorId, Assert.Single(candidates.Items).AssessorId);

        SetIdempotencyKey();
        using var response = await _client.PostAsJsonAsync("/api/assignments", new
        {
            items = new[] { new { participationId = _participationId, assessorId = basId, expectedRevision = 0L } }
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var rejected = Assert.IsType<CommandResult>(await response.Content.ReadFromJsonAsync<CommandResult>());
        Assert.Equal("assessorNotQualified", Assert.Single(rejected.Results).ErrorCode);
        await AssertNoAssignmentChangesAsync();
    }

    [Fact]
    public async Task GetAssessors_CountsOnlyActiveAssignments()
    {
        var assignmentId = await CreateActiveAssignmentAsync();

        var before = await GetAssessorsAsync();

        Assert.Equal(1, Assert.Single(before.Items).ActiveAssignmentCount);

        var termination = await TerminateAssignmentAsync(assignmentId);

        Assert.Equal("processed", Assert.Single(termination.Results).Status);

        var after = await GetAssessorsAsync();

        Assert.Equal(0, Assert.Single(after.Items).ActiveAssignmentCount);
    }

    [Fact]
    public async Task GetAssessors_CountsActiveAssignmentAfterQualificationExpires()
    {
        await CreateActiveAssignmentAsync();

        _api.Sources.AssessorQualifications.Single().IsQualified = false;

        AddQualifiedAssessment(_technology.Domain.DomainId, "ICT-002", "Databases");

        var result = await GetAssessorsAsync();

        var assessor = Assert.Single(result.Items);

        Assert.Equal(1, assessor.ActiveAssignmentCount);
        Assert.Equal("ICT-002", Assert.Single(assessor.QualifiedAssessments).Code);
    }

    [Theory]
    [InlineData("?q=A001", 1)]
    [InlineData("?q=a001", 1)]
    [InlineData("?q=test", 1)]
    [InlineData("?q=ASSESSOR", 1)]
    [InlineData("?q=%20test%20", 1)]
    [InlineData("?q=unknown", 0)]
    [InlineData("?q=", 1)]
    public async Task GetAssessors_FiltersByEmployeeNumberOrName(string query, int expectedCount)
    {
        Seed();

        var result = await GetAssessorsAsync(query);

        Assert.Equal(expectedCount, result.TotalCount);
        Assert.Equal(expectedCount, result.Items.Count);
    }

    [Theory]
    [InlineData("?unknown=value")]
    [InlineData("?q=test&q=other")]
    [InlineData("?domainId=123")]
    public async Task GetAssessors_InvalidFilters_ReturnsBadRequest(string query)
    {
        using var response = await _client.GetAsync($"/api/assessors{query}");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task GetAssessors_WithoutUserContext_ReturnsBadRequest()
    {
        _client.DefaultRequestHeaders.Remove("X-Demo-User-Id");

        using var response = await _client.GetAsync("/api/assessors");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    private Guid AddQualifiedAssessment(Guid domainId, string code, string name, Guid? assessorId = null, Guid? assessmentId = null)
    {
        var id = assessmentId ?? Guid.NewGuid();

        _api.Sources.Assessments.Add(new Assessment
        {
            AssessmentId = id,
            DomainId = domainId,
            Code = code,
            Name = name
        });

        _api.Sources.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = assessorId ?? _assessorId,
            AssessmentId = id,
            IsQualified = true
        });

        return id;
    }

    [Fact]
    public async Task GetAssessors_TerminationOnlyChangesCountWithinOwnDomain()
    {
        var technologyAssignmentId = await CreateActiveAssignmentAsync();

        var business = DemoUserDirectory.GetAll()
            .Single(x => x.Domain.Name == "Business");

        var businessParticipationId = SeedBusinessParticipation(business);

        SetAssessorOverviewUser(business);

        SetIdempotencyKey();

        var request = new
        {
            items = new[]
            {
            new
            {
                participationId = businessParticipationId,
                assessorId = _assessorId,
                expectedRevision = 0L
            }
        }
        };

        using var response = await _client.PostAsJsonAsync("/api/assignments", request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var created = Assert.IsType<CommandResult>(
            await response.Content.ReadFromJsonAsync<CommandResult>());

        Assert.Equal("processed", Assert.Single(created.Results).Status);

        var businessBefore = await GetAssessorsAsync();
        var businessAssessor = Assert.Single(businessBefore.Items);

        Assert.Equal(1, businessAssessor.ActiveAssignmentCount);
        Assert.Equal("BUS-001", Assert.Single(businessAssessor.QualifiedAssessments).Code);

        SetAssessorOverviewUser(_technology);

        var technologyBefore = await GetAssessorsAsync();
        var technologyAssessor = Assert.Single(technologyBefore.Items);

        Assert.Equal(1, technologyAssessor.ActiveAssignmentCount);
        Assert.Equal("ICT-001", Assert.Single(technologyAssessor.QualifiedAssessments).Code);

        var termination = await TerminateAssignmentAsync(technologyAssignmentId);

        Assert.Equal("processed", Assert.Single(termination.Results).Status);

        var technologyAfter = await GetAssessorsAsync();

        Assert.Equal(0, Assert.Single(technologyAfter.Items).ActiveAssignmentCount);

        SetAssessorOverviewUser(business);

        var businessAfter = await GetAssessorsAsync();

        Assert.Equal(1, Assert.Single(businessAfter.Items).ActiveAssignmentCount);
    }

    private Guid SeedBusinessParticipation(DemoUser business)
    {
        var sources = _api.Sources;

        sources.EducationalDomains.Add(new EducationalDomain
        {
            DomainId = business.Domain.DomainId,
            Name = business.Domain.Name
        });

        var assessmentId = AddQualifiedAssessment(business.Domain.DomainId, "BUS-001", "Business Management");

        var sessionId = Guid.NewGuid();
        var participationId = Guid.NewGuid();

        sources.AssessmentSessions.Add(new AssessmentSession
        {
            SessionId = sessionId,
            AssessmentId = assessmentId,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled,
            StartsAt = DateTimeOffset.UtcNow.AddDays(1)
        });

        sources.Participations.Add(new Participation
        {
            ParticipationId = participationId,
            StudentId = _studentId,
            SessionId = sessionId,
            Status = EnrollmentStatus.Enrolled
        });

        return participationId;
    }

    private void SetAssessorOverviewUser(DemoUser user)
    {
        _client.DefaultRequestHeaders.Remove("X-Demo-User-Id");
        _client.DefaultRequestHeaders.Add("X-Demo-User-Id", user.UserId.ToString());
    }
}
