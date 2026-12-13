using AssessmentConsumer.Models;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Outgoing;

namespace AssessmentConsumer.Services;

public sealed class ConsumerState
{
    private readonly object _lock = new();

    private readonly Dictionary<Guid, AssignmentStateChanged>
        _assignments = new();

    private readonly Queue<ActivityEntry> _activity = new();

    private ProcessingMode _mode = ProcessingMode.Normal;

    private int _received;
    private int _processed;
    private int _failed;
    private int _ignored;

    public ProcessingMode Mode
    {
        get
        {
            lock (_lock)
                return _mode;
        }
    }

    public void SetMode(ProcessingMode mode)
    {
        lock (_lock)
            _mode = mode;
    }

    public (bool Success, bool SendFeedback, string? ErrorCode)
        Process(EventEnvelope<AssignmentStateChanged> envelope)
    {
        lock (_lock)
        {
            _received++;

            var data = envelope.Data;
            var mode = _mode;

            if (_assignments.TryGetValue(
                    data.ParticipationId, out var current)
                && current.Revision >= data.Revision)
            {
                _ignored++;

                AddActivity(envelope, "Ignored",
                    "Duplicate or outdated assignment state.");

                return (true, mode != ProcessingMode.Silent, null);
            }

            if (mode == ProcessingMode.Failure)
            {
                _failed++;

                AddActivity(envelope, "Failed",
                    "Simulated processing failure.");

                return (false, true, "SIMULATED_FAILURE");
            }

            _assignments[data.ParticipationId] = data;
            _processed++;

            AddActivity(
                envelope,
                mode == ProcessingMode.Silent
                    ? "Unconfirmed"
                    : "Processed",
                mode == ProcessingMode.Silent
                    ? "Assignment processed without feedback."
                    : "Assignment state successfully updated.");

            return (true, mode != ProcessingMode.Silent, null);
        }
    }

    public object GetSnapshot()
    {
        lock (_lock)
        {
            return new
            {
                Mode = _mode.ToString(),
                Received = _received,
                Processed = _processed,
                Failed = _failed,
                Ignored = _ignored,
                ActiveAssignments = _assignments.Values.Count(
                    x => x.ActiveAssignmentId.HasValue),
                Assignments = _assignments.Values.ToArray(),
                Activity = _activity.Reverse().ToArray()
            };
        }
    }

    private void AddActivity(
        EventEnvelope<AssignmentStateChanged> envelope,
        string status,
        string message)
    {
        _activity.Enqueue(new ActivityEntry(
            DateTimeOffset.UtcNow,
            envelope.EventId,
            envelope.Data.ParticipationId,
            envelope.Data.Revision,
            status,
            message
        ));

        while (_activity.Count > 100)
            _activity.Dequeue();
    }
}
