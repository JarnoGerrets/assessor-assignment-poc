using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Models;
using AssessorAssignment.Domain.Services;

namespace AssessorAssignment.Tests.Domain
{
    public class AssignmentEligibilityServiceTests
    {
        private readonly AssignmentEligibilityService _service = new();

        private static AssignmentEligibilityContext CreateValidContext()
        {
            return new AssignmentEligibilityContext
            {
                IsEnrolled = true,
                SessionStatus = SessionStatus.Scheduled,
                IsCertified = true,
                IsQualifiedForAssessment = true,
                HasActiveAssignment = false
            };
        }

        [Fact]
        public void Validate_ValidContext_ReturnsEligible()
        {
            var context = CreateValidContext();

            var result = _service.Validate(context);

            Assert.Equal(AssignmentEligibilityResult.Eligible, result);
        }

        [Fact]
        public void Validate_NullContext_ReturnsMissingData()
        {
            var result = _service.Validate(null);

            Assert.Equal(AssignmentEligibilityResult.MissingData, result);
        }

        [Fact]
        public void Validate_StudentNotEnrolled_ReturnsNotEnrolled()
        {
            var context = CreateValidContext() with { IsEnrolled = false };

            var result = _service.Validate(context);

            Assert.Equal(AssignmentEligibilityResult.NotEnrolled, result);
        }

        [Theory]
        [InlineData(SessionStatus.Unknown, AssignmentEligibilityResult.MissingData)]
        [InlineData(SessionStatus.Cancelled, AssignmentEligibilityResult.SessionCancelled)]
        [InlineData(SessionStatus.Completed, AssignmentEligibilityResult.SessionCompleted)]
        public void Validate_InvalidSessionStatus_ReturnsExpectedResult(SessionStatus status, AssignmentEligibilityResult expected)
        {
            var context = CreateValidContext() with { SessionStatus = status };

            var result = _service.Validate(context);

            Assert.Equal(expected, result);
        }

        [Fact]
        public void Validate_CompletedSessionAllowed_ReturnsEligible()
        {
            var context = CreateValidContext() with { SessionStatus = SessionStatus.Completed };

            var result = _service.Validate(context, allowCompletedSessions: true);

            Assert.Equal(AssignmentEligibilityResult.Eligible, result);
        }

        [Fact]
        public void Validate_AssessorNotCertified_ReturnsAssessorNotCertified()
        {
            var context = CreateValidContext() with { IsCertified = false };

            var result = _service.Validate(context);

            Assert.Equal(AssignmentEligibilityResult.AssessorNotCertified, result);
        }

        [Fact]
        public void Validate_AssessorNotQualified_ReturnsAssessorNotQualified()
        {
            var context = CreateValidContext() with { IsQualifiedForAssessment = false };

            var result = _service.Validate(context);

            Assert.Equal(AssignmentEligibilityResult.AssessorNotQualified, result);
        }

        [Fact]
        public void Validate_ActiveAssignmentExists_ReturnsAlreadyAssigned()
        {
            var context = CreateValidContext() with { HasActiveAssignment = true };

            var result = _service.Validate(context);

            Assert.Equal(AssignmentEligibilityResult.AlreadyAssigned, result);
        }

        [Fact]
        public void Validate_CancelledSessionWithCompletedSessionsAllowed_ReturnsSessionCancelled()
        {
            var context = CreateValidContext() with { SessionStatus = SessionStatus.Cancelled };

            var result = _service.Validate(context, allowCompletedSessions: true);

            Assert.Equal(AssignmentEligibilityResult.SessionCancelled, result);
        }
    }
}
