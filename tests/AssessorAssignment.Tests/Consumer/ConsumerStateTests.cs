using AssessmentConsumer.Models;
using AssessmentConsumer.Services;
using AssessorAssignment.Contracts.Common;
using AssessorAssignment.Contracts.Outgoing;
using System.Text.Json;

namespace AssessorAssignment.Tests.Consumer;

public sealed class ConsumerStateTests
{
    private readonly ConsumerState _consumer = new();

    private readonly Guid _participationId = Guid.NewGuid();
    private readonly Guid _studentId = Guid.NewGuid();
    private readonly Guid _sessionId = Guid.NewGuid();
    private readonly Guid _assignmentId = Guid.NewGuid();
    private readonly Guid _assessorId = Guid.NewGuid();

    [Fact]
    public void Normal_ProcessesAssignmentAndReturnsFeedback()
    {
        _consumer.SetMode(ProcessingMode.Normal);

        var result = _consumer.Process(CreateEvent(1));

        Assert.True(result.Success);
        Assert.True(result.SendFeedback);
        Assert.Null(result.ErrorCode);

        var snapshot = GetSnapshot();

        Assert.Equal(1, snapshot.Received);
        Assert.Equal(1, snapshot.Processed);
        Assert.Equal(1, snapshot.ActiveAssignments);
        Assert.Equal(0, snapshot.Failed);

        var assignment = Assert.Single(snapshot.Assignments);

        Assert.Equal(_assignmentId, assignment.ActiveAssignmentId);
        Assert.Equal(_assessorId, assignment.AssessorId);
        Assert.Equal(1, assignment.Revision);
    }

    [Fact]
    public void Failure_RejectsAssignmentAndReturnsErrorFeedback()
    {
        _consumer.SetMode(ProcessingMode.Failure);

        var result = _consumer.Process(CreateEvent(1));

        Assert.False(result.Success);
        Assert.True(result.SendFeedback);
        Assert.Equal("SIMULATED_FAILURE", result.ErrorCode);

        var snapshot = GetSnapshot();

        Assert.Equal(1, snapshot.Received);
        Assert.Equal(1, snapshot.Failed);
        Assert.Equal(0, snapshot.Processed);
        Assert.Equal(0, snapshot.ActiveAssignments);
        Assert.Empty(snapshot.Assignments);
    }

    [Fact]
    public void Silent_ProcessesAssignmentWithoutFeedback()
    {
        _consumer.SetMode(ProcessingMode.Silent);

        var result = _consumer.Process(CreateEvent(1));

        Assert.True(result.Success);
        Assert.False(result.SendFeedback);
        Assert.Null(result.ErrorCode);

        var snapshot = GetSnapshot();

        Assert.Equal(1, snapshot.Received);
        Assert.Equal(1, snapshot.Processed);
        Assert.Equal(1, snapshot.ActiveAssignments);
        Assert.Equal(0, snapshot.Failed);
    }

    [Fact]
    public void DuplicateAndOlderRevisions_DoNotOverwriteLatestState()
    {
        var first = CreateEvent(1);
        var second = CreateEvent(2, false);

        _consumer.Process(first);
        _consumer.Process(second);
        _consumer.Process(first);
        _consumer.Process(second);

        var snapshot = GetSnapshot();

        Assert.Equal(4, snapshot.Received);
        Assert.Equal(2, snapshot.Processed);
        Assert.Equal(2, snapshot.Ignored);
        Assert.Equal(0, snapshot.Failed);
        Assert.Equal(0, snapshot.ActiveAssignments);

        var assignment = Assert.Single(snapshot.Assignments);

        Assert.Equal(_participationId, assignment.ParticipationId);
        Assert.Equal(2, assignment.Revision);
        Assert.Null(assignment.ActiveAssignmentId);
        Assert.Null(assignment.AssessorId);
        Assert.False(assignment.AssignmentRequirementMet);
    }

    [Fact]
    public void TerminatedAssignment_IsNoLongerActive()
    {
        _consumer.Process(CreateEvent(1));

        Assert.Equal(1, GetSnapshot().ActiveAssignments);

        var result = _consumer.Process(CreateEvent(2, false));

        Assert.True(result.Success);
        Assert.True(result.SendFeedback);

        var snapshot = GetSnapshot();

        Assert.Equal(0, snapshot.ActiveAssignments);

        var assignment = Assert.Single(snapshot.Assignments);

        Assert.Equal(2, assignment.Revision);
        Assert.Null(assignment.ActiveAssignmentId);
    }

    [Fact]
    public void FailedAssignment_CanBeProcessedAfterRetry()
    {
        var message = CreateEvent(1);

        _consumer.SetMode(ProcessingMode.Failure);

        var failed = _consumer.Process(message);

        Assert.False(failed.Success);

        _consumer.SetMode(ProcessingMode.Normal);

        var retry = _consumer.Process(message);

        Assert.True(retry.Success);
        Assert.True(retry.SendFeedback);

        var snapshot = GetSnapshot();

        Assert.Equal(2, snapshot.Received);
        Assert.Equal(1, snapshot.Failed);
        Assert.Equal(1, snapshot.Processed);
        Assert.Equal(0, snapshot.Ignored);
        Assert.Equal(1, snapshot.ActiveAssignments);
    }

    private EventEnvelope<AssignmentStateChanged> CreateEvent(long revision, bool active = true)
    {
        var data = new AssignmentStateChanged(
            _participationId, _studentId, _sessionId,
            active ? _assignmentId : null,
            active ? _assessorId : null,
            active, revision);

        return new EventEnvelope<AssignmentStateChanged>(
            Guid.NewGuid(), nameof(AssignmentStateChanged), 1,
            DateTimeOffset.UtcNow, "test-source", data);
    }

    private ConsumerSnapshot GetSnapshot()
    {
        var snapshot = JsonSerializer.SerializeToElement(_consumer.GetSnapshot());

        return Assert.IsType<ConsumerSnapshot>(snapshot.Deserialize<ConsumerSnapshot>());
    }

    private sealed record ConsumerSnapshot
    {
        public int Received { get; init; }
        public int Processed { get; init; }
        public int Failed { get; init; }
        public int Ignored { get; init; }
        public int ActiveAssignments { get; init; }
        public required AssignmentStateChanged[] Assignments { get; init; }
    }
}