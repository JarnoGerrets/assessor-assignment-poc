using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Infrastructure;

public sealed class QueryTests : IAsyncLifetime
{
    private readonly TestDatabase _database = new();

    private readonly Guid _domainId = Guid.NewGuid();
    private readonly Guid _assessmentId = Guid.NewGuid();
    private readonly Guid _sessionId = Guid.NewGuid();
    private readonly Guid _participationId = Guid.NewGuid();
    private readonly Guid _studentId = Guid.NewGuid();
    private readonly Guid _assessorId = Guid.NewGuid();

    public async Task InitializeAsync()
    {
        await using var context = _database.CreateContext();

        await context.Database.MigrateAsync();

        context.EducationalDomains.Add(new EducationalDomain
        {
            DomainId = _domainId,
            Name = "Technology"
        });

        context.Assessments.Add(new Assessment
        {
            AssessmentId = _assessmentId,
            DomainId = _domainId,
            Code = "ICT-001",
            Name = "Software Engineering"
        });

        context.AssessmentSessions.Add(new AssessmentSession
        {
            SessionId = _sessionId,
            AssessmentId = _assessmentId,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled,
            StartsAt = DateTimeOffset.UtcNow.AddDays(1)
        });

        context.Students.Add(new Student
        {
            StudentId = _studentId,
            StudentNumber = "S001",
            FirstName = "Test",
            LastName = "Student"
        });

        context.Participations.Add(new Participation
        {
            ParticipationId = _participationId,
            StudentId = _studentId,
            SessionId = _sessionId,
            Status = EnrollmentStatus.Enrolled,
            IsResit = false
        });

        context.Assessors.Add(new Assessor
        {
            AssessorId = _assessorId,
            EmployeeNumber = "E001",
            FirstName = "Test",
            LastName = "Assessor",
            IsCertified = true
        });

        context.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = _assessorId,
            AssessmentId = _assessmentId,
            IsQualified = true
        });

        await context.SaveChangesAsync();
    }

    public Task DisposeAsync()
    {
        _database.Dispose();

        return Task.CompletedTask;
    }

    [Fact]
    public async Task GetSessions_ValidDomain_ReturnsCorrectCounts()
    {
        await using var context = _database.CreateContext();
        var queries = new SessionQueries(context);

        var sessions = await queries.GetSessionsAsync(_domainId, CancellationToken.None);

        var session = Assert.Single(sessions);

        Assert.Equal(_sessionId, session.SessionId);
        Assert.Equal(1, session.EnrolledParticipantCount);
        Assert.Equal(0, session.ValidAssignmentCount);
        Assert.False(session.HasIncompleteAssignments);
    }

    [Fact]
    public async Task SaveParticipation_WithoutExistingStudent_ThrowsForeignKeyViolation()
    {
        await using var context = _database.CreateContext();

        context.Participations.Add(new Participation
        {
            ParticipationId = Guid.NewGuid(),
            StudentId = Guid.NewGuid(),
            SessionId = _sessionId,
            Status = EnrollmentStatus.Enrolled
        });

        var exception = await Assert.ThrowsAsync<DbUpdateException>(
            () => context.SaveChangesAsync());

        var sqliteException = Assert.IsType<SqliteException>(exception.InnerException);

        Assert.Equal(787, sqliteException.SqliteExtendedErrorCode);
    }

    [Fact]
    public async Task GetSessions_OtherDomain_ReturnsEmpty()
    {
        await using var context = _database.CreateContext();
        var queries = new SessionQueries(context);

        var sessions = await queries.GetSessionsAsync(Guid.NewGuid(), CancellationToken.None);

        Assert.Empty(sessions);
    }

    [Fact]
    public async Task GetParticipations_WithoutAssignment_ReturnsStudent()
    {
        await using var context = _database.CreateContext();
        var queries = new ParticipationQueries(context);

        var participations = await queries.GetParticipationsAsync(_domainId, _sessionId, CancellationToken.None);

        var participation = Assert.Single(participations);

        Assert.Equal(_studentId, participation.StudentId);
        Assert.Equal("S001", participation.StudentNumber);
        Assert.Null(participation.AssignmentId);
        Assert.True(participation.HasEligibleCandidate);
        Assert.Equal(0L, participation.Revision);
    }

    [Fact]
    public async Task GetParticipations_OtherDomain_ReturnsEmpty()
    {
        await using var context = _database.CreateContext();
        var queries = new ParticipationQueries(context);

        var participations = await queries.GetParticipationsAsync(Guid.NewGuid(), _sessionId, CancellationToken.None);

        Assert.Empty(participations);
    }

    [Fact]
    public async Task GetCandidates_QualifiedAssessor_ReturnsCandidate()
    {
        await using var context = _database.CreateContext();
        var queries = new CandidateQueries(context);

        var participation = await queries.GetContextAsync(_domainId, _participationId, CancellationToken.None);

        Assert.NotNull(participation);

        var candidates = await queries.GetCandidatesAsync(participation, CancellationToken.None);

        var candidate = Assert.Single(candidates);

        Assert.Equal(_assessorId, candidate.AssessorId);
        Assert.Equal("Test Assessor", candidate.DisplayName);
    }

    [Fact]
    public async Task GetCandidates_UncertifiedAssessor_ReturnsEmpty()
    {
        await using var context = _database.CreateContext();

        var assessor = await context.Assessors.SingleAsync();
        assessor.IsCertified = false;

        await context.SaveChangesAsync();

        var queries = new CandidateQueries(context);
        var participation = await queries.GetContextAsync(_domainId, _participationId, CancellationToken.None);

        Assert.NotNull(participation);

        var candidates = await queries.GetCandidatesAsync(participation, CancellationToken.None);

        Assert.Empty(candidates);
    }

    [Fact]
    public async Task GetCandidates_UnqualifiedAssessor_ReturnsEmpty()
    {
        await using var context = _database.CreateContext();

        var qualification = await context.AssessorQualifications.SingleAsync();
        qualification.IsQualified = false;

        await context.SaveChangesAsync();

        var queries = new CandidateQueries(context);
        var participation = await queries.GetContextAsync(_domainId, _participationId, CancellationToken.None);

        Assert.NotNull(participation);

        var candidates = await queries.GetCandidatesAsync(participation, CancellationToken.None);

        Assert.Empty(candidates);
    }

    [Fact]
    public async Task GetCandidateContext_OtherDomain_ReturnsNull()
    {
        await using var context = _database.CreateContext();
        var queries = new CandidateQueries(context);

        var participation = await queries.GetContextAsync(Guid.NewGuid(), _participationId, CancellationToken.None);

        Assert.Null(participation);
    }

    [Fact]
    public async Task GetCandidates_QualifiedForDifferentAssessment_ReturnsEmpty()
    {
        await using var context = _database.CreateContext();

        var otherAssessment = new Assessment
        {
            AssessmentId = Guid.NewGuid(),
            DomainId = _domainId,
            Code = "ICT-002",
            Name = "Database Engineering"
        };

        var qualification = await context.AssessorQualifications.SingleAsync();

        context.AssessorQualifications.Remove(qualification);
        context.Assessments.Add(otherAssessment);

        context.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = _assessorId,
            AssessmentId = otherAssessment.AssessmentId,
            IsQualified = true
        });

        await context.SaveChangesAsync();

        var queries = new CandidateQueries(context);

        var participation = await queries.GetContextAsync(_domainId, _participationId, CancellationToken.None);

        Assert.NotNull(participation);

        var candidates = await queries.GetCandidatesAsync(participation, CancellationToken.None);

        Assert.Empty(candidates);
    }
}