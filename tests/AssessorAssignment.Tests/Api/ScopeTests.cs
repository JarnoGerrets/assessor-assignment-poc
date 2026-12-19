using AssessorAssignment.Api.Access;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Tests.Api;

public sealed class ScopeTests : IAsyncLifetime
{
    private readonly TestDatabase _database = new();

    private readonly DemoUser _technology = DemoUserDirectory.GetAll()
        .Single(user => user.Domain.Name == "Technology");

    private readonly DemoUser _business = DemoUserDirectory.GetAll()
        .Single(user => user.Domain.Name == "Business");

    private readonly Guid _technologySessionId = Guid.NewGuid();
    private readonly Guid _businessSessionId = Guid.NewGuid();
    private readonly Guid _studentId = Guid.NewGuid();

    public async Task InitializeAsync()
    {
        await using var context = _database.CreateContext();

        await context.Database.MigrateAsync();

        context.Students.Add(new Student
        {
            StudentId = _studentId,
            StudentNumber = "S100001",
            FirstName = "Test",
            LastName = "Student"
        });

        AddDomainData(context, _technology, _technologySessionId);
        AddDomainData(context, _business, _businessSessionId);

        await context.SaveChangesAsync();
    }

    public Task DisposeAsync()
    {
        _database.Dispose();

        return Task.CompletedTask;
    }

    [Fact]
    public async Task Sessions_ValidDomain_ReturnsOnlyOwnSessions()
    {
        await using var context = _database.CreateContext();

        var sessions = await DomainScope.Sessions(context, _technology.Domain.DomainId)
            .ToListAsync();

        var session = Assert.Single(sessions);

        Assert.Equal(_technologySessionId, session.SessionId);
    }

    [Fact]
    public async Task Sessions_OtherDomainSession_ReturnsNull()
    {
        await using var context = _database.CreateContext();

        var session = await DomainScope.Sessions(context, _technology.Domain.DomainId)
            .SingleOrDefaultAsync(session => session.SessionId == _businessSessionId);

        Assert.Null(session);
    }

    [Fact]
    public async Task Participations_SameStudentInMultipleDomains_ReturnsOnlyOwnParticipations()
    {
        await using var context = _database.CreateContext();

        var technologyParticipations = await DomainScope.Participations(context, _technology.Domain.DomainId)
            .ToListAsync();

        var businessParticipations = await DomainScope.Participations(context, _business.Domain.DomainId)
            .ToListAsync();

        var technologyParticipation = Assert.Single(technologyParticipations);
        var businessParticipation = Assert.Single(businessParticipations);

        Assert.Equal(_studentId, technologyParticipation.StudentId);
        Assert.Equal(_studentId, businessParticipation.StudentId);

        Assert.Equal(_technologySessionId, technologyParticipation.SessionId);
        Assert.Equal(_businessSessionId, businessParticipation.SessionId);

        Assert.NotEqual(technologyParticipation.ParticipationId, businessParticipation.ParticipationId);
    }

    private void AddDomainData(AssignmentDbContext context, DemoUser user, Guid sessionId)
    {
        var assessmentId = Guid.NewGuid();

        context.EducationalDomains.Add(new EducationalDomain
        {
            DomainId = user.Domain.DomainId,
            Name = user.Domain.Name
        });

        context.Assessments.Add(new Assessment
        {
            AssessmentId = assessmentId,
            DomainId = user.Domain.DomainId,
            Code = user.Domain.Name,
            Name = $"Test {user.Domain.Name}"
        });

        context.AssessmentSessions.Add(new AssessmentSession
        {
            SessionId = sessionId,
            AssessmentId = assessmentId,
            Type = AssessmentType.Scheduled,
            Status = AssessmentSessionStatus.Scheduled
        });

        context.Participations.Add(new Participation
        {
            ParticipationId = Guid.NewGuid(),
            StudentId = _studentId,
            SessionId = sessionId,
            Status = EnrollmentStatus.Enrolled,
            IsResit = false
        });
    }
}