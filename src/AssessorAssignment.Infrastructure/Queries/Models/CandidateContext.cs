using AssessorAssignment.Contracts.Sources;

namespace AssessorAssignment.Infrastructure.Queries.Models;

public sealed record CandidateContext(
    ParticipationFacts Participation, Guid? ActiveAssignmentId, Guid? CurrentAssessorId, long Revision);
