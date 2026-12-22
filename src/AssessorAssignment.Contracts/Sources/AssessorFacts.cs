namespace AssessorAssignment.Contracts.Sources;

public sealed record AssessorFacts(
    Guid DomainId, Guid AssessorId, string EmployeeNumber, string FirstName, string LastName, bool IsCertified);

public sealed record QualificationKey(Guid AssessorId, Guid AssessmentId);

// null means no relationship for this assessment. An explicit negative is false.
public sealed record QualificationFacts(Guid DomainId, QualificationKey Key, bool IsCertified, bool? IsQualified);

public sealed record CandidateFacts(AssessorFacts Assessor, Guid AssessmentId, bool? IsQualified);
