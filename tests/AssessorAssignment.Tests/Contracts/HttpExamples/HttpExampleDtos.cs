// Test-only wire types from the original POC-01 validation harness.
// These describe fixtures; they are not production endpoint DTOs.
namespace AssessorAssignment.Tests.Contracts.HttpExamples;

record DomainRef(Guid DomainId, string Name);
record AssessmentRef(Guid AssessmentId, string Code, string Name);
record StudentRef(Guid StudentId, string StudentNumber, string DisplayName);
record AssessorRef(Guid AssessorId, string EmployeeNumber, string DisplayName);
record DemoUser(Guid UserId, string DisplayName, DomainRef Domain);
enum ActorType { DemoUser, System }
record Actor(ActorType Type, Guid? UserId, string DisplayName);
record UsersResponse(DemoUser[] Items, int TotalCount);
enum HttpAssessmentType { Scheduled, Submission }
enum HttpSessionStatus { Scheduled, Cancelled, Completed }
enum SourceInformation { Complete, Incomplete }
enum Readiness { FullyAssigned, PartiallyAssigned, NotAssigned, NoParticipants, Unavailable }
enum AttentionReason { Missing, Unavailable, Invalid, Failed, Unconfirmed }
record Session(Guid SessionId, AssessmentRef Assessment, DomainRef Domain, HttpAssessmentType Type, HttpSessionStatus Status, DateTimeOffset? StartsAt, DateTimeOffset? Deadline, SourceInformation SourceInformation, int? EnrolledParticipantCount, int? ValidAssignmentCount, int? MissingAssignmentCount, Readiness Readiness, AttentionReason[]? AttentionReasons = null);
record SessionsResponse(Session[] Items, int TotalCount, DateTimeOffset AsOf, DateOnly? DemoReferenceDate = null);
record Assignment(Guid AssignmentId, Guid ParticipationId, AssessorRef Assessor, DateTimeOffset StartedAt, Actor AssignedBy, DateTimeOffset? EndedAt, Actor? EndedBy, string? EndReason);
enum HttpEnrollmentStatus { Enrolled, Withdrawn }
enum AssignmentValidity { Valid, Invalid, NotAssigned, Unavailable }
enum AvailableAction { Assign, Replace, Correct, Terminate, RetryTransfer }
record Participation(Guid ParticipationId, Guid StudentId, StudentRef? Student, Guid SessionId, HttpEnrollmentStatus EnrollmentStatus, bool IsResit, Assignment? ActiveAssignment, long Revision, AssignmentValidity AssignmentValidity, AvailableAction[] AvailableActions, Transfer Transfer);
record ParticipationsResponse(Session Session, Participation[] Items, int TotalCount, DateTimeOffset AsOf, DateOnly? DemoReferenceDate = null);
enum CandidatePurpose { Assign, Replace, Correct }
record CandidatesResponse(Guid ParticipationId, CandidatePurpose Purpose, long CurrentRevision, Guid? ActiveAssignmentId, AssessorRef[] Items, int TotalCount, string? UnavailableReason);
record DetailsResponse(Session Session, Participation Participation, DateTimeOffset AsOf);
record QualifiedAssessment(Guid AssessmentId, string Code, string Name);
record AssessorOverview(Guid AssessorId, string EmployeeNumber, string DisplayName, bool IsCertified, QualifiedAssessment[] QualifiedAssessments, int ActiveAssignmentCount);
record AssessorsResponse(AssessorOverview[] Items, int TotalCount, DateTimeOffset AsOf);
record DashboardResponse(DomainRef Domain, DateTimeOffset AsOf, SourceInformation SourceInformation, int? SessionCount, int? ActiveAssignmentCount, int? ValidAssignmentCount, int? MissingAssignmentCount, int? AttentionSessionCount, Session[] UpcomingSessions, DateOnly? DemoReferenceDate = null);
record CreateAssignmentItem(Guid ParticipationId, Guid AssessorId, long ExpectedRevision);
record CreateAssignmentsRequest(CreateAssignmentItem[] Items);
enum ChangeKind { Replace, Correct }
record ReplaceAssignmentItem(Guid ParticipationId, Guid ReplacementAssessorId, Guid ExpectedActiveAssignmentId, long ExpectedRevision, ChangeKind Kind, string Reason);
record ReplaceAssignmentsRequest(ReplaceAssignmentItem[] Items);
record TerminateAssignmentItem(Guid ParticipationId, Guid ExpectedActiveAssignmentId, long ExpectedRevision, string Reason);
record TerminateAssignmentsRequest(TerminateAssignmentItem[] Items);
enum RowStatus { Processed, Unchanged, Skipped, Failed }
record ResultSummary(int TotalSubmitted, int ProcessedCount, int UnchangedCount, int SkippedCount, int FailedCount);
record RowResult(int RowIndex, Guid ParticipationId, StudentRef? Student, RowStatus Status, string? ErrorCode, string Message, Guid? AssignmentId, long? CurrentRevision, Transfer? Transfer);
record CommandResult(Guid RequestId, ResultSummary Summary, RowResult[] Results);
enum TransferStatus { NotApplicable, PendingPublication, AwaitingFeedback, Confirmed, Failed, Unconfirmed }
record Transfer(Guid ParticipationId, long Revision, Guid? EventId, TransferStatus Status, DateTimeOffset? LastUpdatedAt, DateTimeOffset? FeedbackReceivedAt, string? ErrorCode, string? ErrorMessage, bool RetryAllowed);
record RetryTransferRequest(long ExpectedRevision, Guid OriginalEventId);
record ErrorDetail(string Path, string Code, string Message);
record HttpError(string Code, string Message, Guid TraceId, ErrorDetail[] Details);
record ErrorResponse(HttpError Error);
enum AuditAction { Created, Corrected, Replaced, Terminated }
record AuditEntry(Guid AuditId, Guid AssignmentId, AuditAction Action, Actor Actor, DateTimeOffset OccurredAt, string? Reason, Guid? SourceEventId);
record HistoryResponse(Guid ParticipationId, StudentRef? Student, long Revision, Assignment[] Assignments, AuditEntry[] Audit);
