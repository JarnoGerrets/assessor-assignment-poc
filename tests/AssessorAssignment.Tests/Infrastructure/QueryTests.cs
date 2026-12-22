using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Sources;
using AssessorAssignment.Tests.Api;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Infrastructure;

public sealed class QueryTests : IAsyncLifetime
{
    private readonly TestDatabase _database = new();
    private readonly TestSources _sources = new();
    private AssignmentDbContext _context = null!;
    private HttpClient _http = null!;
    private SessionQueries _sessions = null!;
    private CandidateQueries _candidates = null!;
    private ParticipationQueries _participations = null!;
    private readonly Guid _otherDomain = Guid.NewGuid();

    private readonly Guid _domainId = Guid.NewGuid();
    private readonly Guid _assessmentId = Guid.NewGuid();
    private readonly Guid _sessionId = Guid.NewGuid();
    private readonly Guid _participationId = Guid.NewGuid();
    private readonly Guid _studentId = Guid.NewGuid();
    private readonly Guid _assessorId = Guid.NewGuid();

    public async Task InitializeAsync()
    {
        _context = _database.CreateContext();
        await _context.Database.MigrateAsync();
        _http = _sources.CreateClient(_context);
        var students = new StudentSourceClient(_http);
        var assessors = new AssessorSourceClient(_http);
        _candidates = new CandidateQueries(_context, students, assessors);
        _sessions = new SessionQueries(_context, students, _candidates);
        _participations = new ParticipationQueries(_context, students, assessors);

        _sources.EducationalDomains.Add(new EducationalDomain { DomainId = _otherDomain, Name = "Business" });

        _sources.EducationalDomains.Add(new EducationalDomain
        {
            DomainId = _domainId,
            Name = "Technology"
        });

        _sources.Assessments.Add(new Assessment
        {
            AssessmentId = _assessmentId,
            DomainId = _domainId,
            Code = "ICT-001",
            Name = "Software Engineering"
        });

        _sources.AssessmentSessions.Add(new AssessmentSession
        {
            SessionId = _sessionId,
            AssessmentId = _assessmentId,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled,
            StartsAt = DateTimeOffset.UtcNow.AddDays(1)
        });

        _sources.Students.Add(new Student
        {
            StudentId = _studentId,
            StudentNumber = "S001",
            FirstName = "Test",
            LastName = "Student"
        });

        _sources.Participations.Add(new Participation
        {
            ParticipationId = _participationId,
            StudentId = _studentId,
            SessionId = _sessionId,
            Status = EnrollmentStatus.Enrolled,
            IsResit = false
        });

        _sources.Assessors.Add(new Assessor
        {
            AssessorId = _assessorId,
            EmployeeNumber = "E001",
            FirstName = "Test",
            LastName = "Assessor",
            IsCertified = true
        });

        _sources.AssessorQualifications.Add(new AssessorQualification
        {
            AssessorId = _assessorId,
            AssessmentId = _assessmentId,
            IsQualified = true
        });
    }

    public async Task DisposeAsync()
    {
        _http.Dispose();
        await _context.DisposeAsync();
        _database.Dispose();
    }

    [Fact]
    public async Task GetSessions_ValidDomain_ReturnsCorrectCounts()
    {
        var sessions = await _sessions.GetSessionsAsync(_domainId, CancellationToken.None);

        var session = Assert.Single(sessions);

        Assert.Equal(_sessionId, session.SessionId);
        Assert.Equal(1, session.EnrolledParticipantCount);
        Assert.Equal(0, session.ValidAssignmentCount);
        Assert.False(session.HasIncompleteAssignments);
    }

    [Fact]
    public async Task SaveParticipation_WithoutExistingStudent_ThrowsForeignKeyViolation()
    {
        // This legacy import constraint must still reject a missing student with a valid session.
        _context.EducationalDomains.AddRange(_sources.EducationalDomains);
        _context.Assessments.AddRange(_sources.Assessments);
        _context.AssessmentSessions.AddRange(_sources.AssessmentSessions);
        await _context.SaveChangesAsync();
        _context.Participations.Add(new Participation
        {
            ParticipationId = Guid.NewGuid(),
            StudentId = Guid.NewGuid(),
            SessionId = _sessionId,
            Status = EnrollmentStatus.Enrolled
        });

        var exception = await Assert.ThrowsAsync<DbUpdateException>(
            () => _context.SaveChangesAsync());

        var sqliteException = Assert.IsType<SqliteException>(exception.InnerException);

        Assert.Equal(787, sqliteException.SqliteExtendedErrorCode);
    }

    [Fact]
    public async Task GetSessions_OtherDomain_ReturnsEmpty()
    {
        var sessions = await _sessions.GetSessionsAsync(_otherDomain, CancellationToken.None);

        Assert.Empty(sessions);
    }

    [Fact]
    public async Task GetParticipations_WithoutAssignment_ReturnsStudent()
    {
        var participations = await _participations.GetParticipationsAsync(_domainId, _sessionId, CancellationToken.None);

        var participation = Assert.Single(participations.Items);

        Assert.Equal(_studentId, participation.StudentId);
        Assert.Equal("S001", participation.StudentNumber);
        Assert.Null(participation.AssignmentId);
        Assert.True(participation.HasEligibleCandidate);
        Assert.Equal(0L, participation.Revision);
    }

    [Fact]
    public async Task GetParticipations_OtherDomain_ReturnsNotFound()
    {
        var error = await Assert.ThrowsAsync<SourceException>(() =>
            _participations.GetParticipationsAsync(_otherDomain, _sessionId, CancellationToken.None));

        Assert.Equal(SourceFailure.NotFound, error.Failure);
    }

    [Fact]
    public async Task GetCandidates_QualifiedAssessor_ReturnsCandidate()
    {
        var participation = await _candidates.GetContextAsync(_domainId, _participationId, CancellationToken.None);

        Assert.NotNull(participation);

        var candidates = await _candidates.GetCandidatesAsync(participation, CancellationToken.None);

        var candidate = Assert.Single(candidates);

        Assert.Equal(_assessorId, candidate.AssessorId);
        Assert.Equal("Test Assessor", candidate.DisplayName);
    }

    [Fact]
    public async Task GetCandidates_UncertifiedAssessor_ReturnsEmpty()
    {
        _sources.Assessors.Single().IsCertified = false;

        var participation = await _candidates.GetContextAsync(_domainId, _participationId, CancellationToken.None);

        Assert.NotNull(participation);

        var candidates = await _candidates.GetCandidatesAsync(participation, CancellationToken.None);

        Assert.Empty(candidates);
    }

    [Fact]
    public async Task GetCandidates_UnqualifiedAssessor_ReturnsEmpty()
    {
        _sources.AssessorQualifications.Single().IsQualified = false;

        var participation = await _candidates.GetContextAsync(_domainId, _participationId, CancellationToken.None);

        Assert.NotNull(participation);

        var candidates = await _candidates.GetCandidatesAsync(participation, CancellationToken.None);

        Assert.Empty(candidates);
    }

    [Fact]
    public async Task GetCandidateContext_OtherDomain_ReturnsNotFound()
    {
        var error = await Assert.ThrowsAsync<SourceException>(() =>
            _candidates.GetContextAsync(_otherDomain, _participationId, CancellationToken.None));

        Assert.Equal(SourceFailure.NotFound, error.Failure);
    }

    [Fact]
    public async Task GetCandidates_QualifiedForDifferentAssessment_ReturnsEmpty()
    {
        var otherAssessment = new Assessment
        {
            AssessmentId = Guid.NewGuid(),
            DomainId = _domainId,
            Code = "ICT-002",
            Name = "Database Engineering"
        };

        _sources.Assessments.Add(otherAssessment);
        _sources.AssessorQualifications.Single().AssessmentId = otherAssessment.AssessmentId;

        var participation = await _candidates.GetContextAsync(_domainId, _participationId, CancellationToken.None);

        Assert.NotNull(participation);

        var candidates = await _candidates.GetCandidatesAsync(participation, CancellationToken.None);

        Assert.Empty(candidates);
    }
}