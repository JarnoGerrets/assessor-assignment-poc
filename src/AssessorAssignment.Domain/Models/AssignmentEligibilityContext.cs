using AssessorAssignment.Domain.Enums;

namespace AssessorAssignment.Domain.Models
{
    public sealed record AssignmentEligibilityContext
    {
        public required bool IsEnrolled { get; init; }
        public required SessionStatus SessionStatus { get; init; }
        public required bool IsCertified { get; init; }
        public required bool IsQualifiedForAssessment { get; init; }
        public required bool HasActiveAssignment { get; init; }
    }
}