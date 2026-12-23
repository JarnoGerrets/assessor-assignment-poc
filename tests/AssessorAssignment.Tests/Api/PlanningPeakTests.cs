using System.Diagnostics;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Assignments.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit.Abstractions;

namespace AssessorAssignment.Tests.Api;

public sealed class PlanningPeakTests(ITestOutputHelper output)
{
    internal static CreateAssignmentCommand[] Plan(TestSources source, int index, int size)
    {
        var user = DemoUserDirectory.GetAll()[index];
        var domain = user.Domain.DomainId;
        var assessment = Guid.NewGuid();
        var session = Guid.NewGuid();
        var assessor = Guid.NewGuid();
        source.EducationalDomains.Add(new() { DomainId = domain, Name = user.Domain.Name });
        source.Assessments.Add(new() { AssessmentId = assessment, DomainId = domain, Code = "A1", Name = "Exam" });
        source.AssessmentSessions.Add(new() { SessionId = session, AssessmentId = assessment,
            Type = AssessmentType.Scheduled, Status = AssessmentSessionStatus.Scheduled, StartsAt = DateTimeOffset.UtcNow.AddDays(1) });
        source.Assessors.Add(new() { AssessorId = assessor, EmployeeNumber = $"E{index}",
            FirstName = "Demo", LastName = "Examiner", IsCertified = true });
        source.AssessorQualifications.Add(new() { AssessorId = assessor, AssessmentId = assessment, IsQualified = true });
        return Enumerable.Range(1, size).Select(i =>
        {
            var student = Guid.NewGuid();
            var id = Guid.NewGuid();
            source.Students.Add(new() { StudentId = student, StudentNumber = $"S{index}-{i}", FirstName = "Demo", LastName = $"Student{i}" });
            source.Participations.Add(new() { ParticipationId = id, StudentId = student, SessionId = session, Status = EnrollmentStatus.Enrolled });
            return new CreateAssignmentCommand { DomainId = domain, UserId = user.UserId, ParticipationId = id,
                AssessorId = assessor, ExpectedRevision = 0 };
        }).ToArray();
    }

    [Fact]
    public async Task Independent_planning_requests()
    {
        await Measure([1]); // warm up
        for (int i = 0; i < int.Parse(Environment.GetEnvironmentVariable("PLANNING_RUNS") ?? "1"); i++)
        {
            await Measure([1]);
            await Measure([300]);
            await Measure([300, 1]);
            await Measure([300, 300]);
            await Measure([60, 60, 60, 60, 60]);
        }
    }

    private async Task Measure(int[] sizes)
    {
        await using var api = new TestApi();
        using var client = await api.StartAsync();
        var counter = api.Counter;
        var batches = sizes.Select((n, i) => Plan(api.Sources, i, n)).ToArray();
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var clock = new Stopwatch();
        double? business = null;
        api.Sources.Intercept = async (request, ct) =>
        {
            if (entered.TrySetResult()) await release.Task.WaitAsync(ct);
            if (sizes.Length > 1 && request.RequestUri!.AbsolutePath.Contains(batches[1][0].DomainId.ToString()))
                business ??= clock.Elapsed.TotalMilliseconds;
            return null;
        };
        async Task<double> Write(CreateAssignmentCommand[] batch)
        {
            await using var scope = api.Scope();
            var writer = scope.ServiceProvider.GetRequiredService<AssignmentWriter>();
            var rows = await writer.WriteAsync(batch, default);
            var end = clock.Elapsed.TotalMilliseconds;
            Assert.Equal(batch.Length, rows.Count);
            Assert.All(rows, x => Assert.Equal("processed", x.Result.Status));
            return end;
        }

        clock.Start();
        var first = Write(batches[0]);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var others = batches.Skip(1).Select(Write).ToArray();
        release.SetResult();
        var durations = await Task.WhenAll(others.Prepend(first));
        clock.Stop();
        output.WriteLine($"peak {string.Join("+", sizes)} total={clock.Elapsed.TotalMilliseconds:F2} wait={business:F2} ends={string.Join(",", durations.Select(t => t.ToString("F2")))} sources={api.Sources.Paths.Count} notifications={api.Notifications.Items.Count} retries={counter.Attempts - sizes.Sum()} deadlocks={counter.Deadlocks} timeouts={counter.Timeouts}");
        Assert.InRange(counter.Attempts, sizes.Sum(), 3 * sizes.Sum());
        Assert.Equal(2 * sizes.Length, api.Sources.Paths.Count);
        Assert.Equal(sizes.Length, api.Notifications.Items.Count);
        await using var db = api.CreateContext();
        var ids = batches.SelectMany(b => b.Select(c => c.ParticipationId)).Order().ToArray();
        var assignments = await db.Assignments.ToArrayAsync();
        Assert.Equal(ids, assignments.Where(a => a.IsActive).Select(a => a.ParticipationId).Order());
        Assert.Equal(ids.Length, assignments.Length);
        Assert.Equal(ids, (await db.AssignmentRevisions.ToArrayAsync()).Where(r => r.Revision == 1).Select(r => r.ParticipationId).Order());
        Assert.Equal(assignments.Select(a => a.Id).Order(), (await db.AssignmentAuditLogs.ToArrayAsync()).Select(a => a.AssignmentId).Order());
        var messages = await db.OutboxMessages.ToArrayAsync();
        Assert.Equal(ids.Length, messages.Length);
        Assert.Equal(ids, messages.Where(m => m.Revision == 1).Select(m => m.ParticipationId).Order());
    }
}
