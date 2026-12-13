namespace AssessorAssignment.Contracts.Outgoing;

public sealed record AssignmentStateChanged(
    Guid ParticipationId,
    Guid StudentId,
    Guid SessionId,
    Guid? ActiveAssignmentId,
    Guid? AssessorId,
    bool AssignmentRequirementMet,
    long Revision
);
