using System.Text.Json;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Incoming;
using AssessorAssignment.Contracts.Outgoing;
using AssessorAssignment.Infrastructure.Persistence.Entities;
using Microsoft.Extensions.Logging;

namespace AssessorAssignment.Infrastructure.Assignments;

// Internal routing keys only. Never pass incoming payloads to network clients.
public abstract record ScreenChange
{
    public sealed record Assignment(Guid DomainId, Guid SessionId) : ScreenChange;
    public sealed record Domain(Guid DomainId) : ScreenChange;
    public sealed record Session(Guid SessionId) : ScreenChange;
    public sealed record Participation(Guid ParticipationId) : ScreenChange;
    public sealed record Student(Guid StudentId) : ScreenChange;
    public sealed record Assessment(Guid DomainId, Guid AssessmentId) : ScreenChange;
    public sealed record Incumbent(Guid DomainId, Guid SessionId, bool Enrolled) : ScreenChange;
    public sealed record Overflow : ScreenChange;
    public sealed record Assessor(Guid AssessorId) : ScreenChange;
    public sealed record Qualification(Guid AssessorId, Guid AssessmentId) : ScreenChange;

    public static ScreenChange FromTransfer(OutboxMessage message)
    {
        try
        {
            var data = EventJson.Deserialize<AssignmentStateChanged>(message.Payload).Data;
            if (data?.ParticipationId == message.ParticipationId && data.SessionId != Guid.Empty)
                return new Session(data.SessionId);
        }
        catch (JsonException) { }
        // A legacy payload without a usable session must not block settlement or later timeouts.
        return new Participation(message.ParticipationId);
    }

    public static ScreenChange FromSource(object data) => data switch
    {
        DomainUpserted d => new Domain(d.DomainId),
        AssessmentUpserted a => new Assessment(a.DomainId, a.AssessmentId),
        AssessmentSessionUpserted s => new Session(s.SessionId),
        ParticipationUpserted p => new Participation(p.ParticipationId),
        StudentUpserted s => new Student(s.StudentId),
        AssessorUpserted a => new Assessor(a.AssessorId),
        AssessorQualificationUpserted q => new Qualification(q.AssessorId, q.AssessmentId),
        _ => throw new ArgumentOutOfRangeException(nameof(data))
    };
}

public interface IScreenChangeQueue
{
    void Enqueue(ScreenChange change);
}

// Delivery is advisory. Neither a disconnected browser nor a failed queue owns a commit or settlement.
public sealed class ScreenChanges(IScreenChangeQueue queue, ILogger<ScreenChanges> logger)
{
    public void Publish(ScreenChange change)
    {
        try { queue.Enqueue(change); }
        catch (Exception ex) { logger.LogWarning("Screen update skipped: {Failure}", ex.GetType().Name); }
    }

    public sealed class Batch(ScreenChanges? changes) : IDisposable
    {
        private readonly HashSet<ScreenChange.Assignment> committed = [];

        public void Record(Guid domainId, Guid sessionId) => committed.Add(new(domainId, sessionId));

        public void Dispose()
        {
            foreach (var change in committed) changes?.Publish(change);
        }
    }
}
