namespace AssessorAssignment.Contracts.Sources;

public enum SessionType { Scheduled, Submission }
public enum SessionState { Scheduled, Cancelled, Completed }
public enum EnrollmentState { Enrolled, Withdrawn }

public sealed record DomainFacts(Guid DomainId, string Name);
public sealed record AssessmentFacts(Guid AssessmentId, string Code, string Name);

public sealed record SessionFacts(
    Guid SessionId, DomainFacts Domain, AssessmentFacts Assessment,
    SessionType Type, SessionState Status, DateTimeOffset? StartsAt, DateTimeOffset? Deadline,
    Guid[] EnrolledParticipationIds);

public sealed record StudentProfile(string StudentNumber, string FirstName, string LastName);

public sealed record ParticipationFacts(
    Guid DomainId, Guid ParticipationId, Guid StudentId, StudentProfile? Student,
    Guid SessionId, Guid AssessmentId, SessionState SessionStatus,
    EnrollmentState EnrollmentStatus, bool IsResit);

public sealed record EnrollmentFacts(Guid DomainId, Guid ParticipationId, EnrollmentState EnrollmentStatus);
