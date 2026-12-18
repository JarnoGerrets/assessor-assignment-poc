using AssessorAssignment.Domain.Models;

namespace AssessorAssignment.Tests.Domain
{
    public class AssignmentTests
    {
        private static readonly DateTimeOffset StartTime = new(2026, 12, 17, 10, 0, 0, TimeSpan.Zero);

        private static Assignment CreateAssignment()
        {
            return new Assignment(Guid.NewGuid(), Guid.NewGuid(), "TestUser", StartTime);
        }

        [Fact]
        public void Constructor_ValidInput_CreatesActiveAssignment()
        {
            var participationId = Guid.NewGuid();
            var assessorId = Guid.NewGuid();

            var assignment = new Assignment(participationId, assessorId, "TestUser", StartTime);

            Assert.NotEqual(Guid.Empty, assignment.Id);
            Assert.Equal(participationId, assignment.ParticipationId);
            Assert.Equal(assessorId, assignment.AssessorId);
            Assert.Equal("TestUser", assignment.AssignedBy);
            Assert.Equal(StartTime, assignment.StartedAt);
            Assert.True(assignment.IsActive);
            Assert.Null(assignment.EndedAt);
            Assert.Null(assignment.EndedBy);
            Assert.Null(assignment.EndReason);
        }

        [Fact]
        public void Constructor_EmptyParticipationId_ThrowsArgumentException()
        {
            Assert.Throws<ArgumentException>(() => new Assignment(Guid.Empty, Guid.NewGuid(), "TestUser", StartTime));
        }

        [Fact]
        public void Constructor_EmptyAssessorId_ThrowsArgumentException()
        {
            Assert.Throws<ArgumentException>(() => new Assignment(Guid.NewGuid(), Guid.Empty, "TestUser", StartTime));
        }

        [Theory]
        [InlineData("")]
        [InlineData("   ")]
        public void Constructor_InvalidAssignedBy_ThrowsArgumentException(string assignedBy)
        {
            Assert.Throws<ArgumentException>(() => new Assignment(Guid.NewGuid(), Guid.NewGuid(), assignedBy, StartTime));
        }

        [Fact]
        public void Terminate_ActiveAssignment_TerminatesSuccessfully()
        {
            var assignment = CreateAssignment();
            var endTime = StartTime.AddHours(1);

            assignment.Terminate("Assessor unavailable", "TestUser", endTime);

            Assert.False(assignment.IsActive);
            Assert.Equal(endTime, assignment.EndedAt);
            Assert.Equal("TestUser", assignment.EndedBy);
            Assert.Equal("Assessor unavailable", assignment.EndReason);
        }

        [Fact]
        public void Terminate_AlreadyTerminated_ThrowsInvalidOperationException()
        {
            var assignment = CreateAssignment();

            assignment.Terminate("Replacement", "TestUser", StartTime.AddHours(1));

            Assert.Throws<InvalidOperationException>(() => assignment.Terminate("Replacement", "TestUser", StartTime.AddHours(2)));
        }

        [Fact]
        public void Terminate_EndBeforeStart_ThrowsArgumentOutOfRangeException()
        {
            var assignment = CreateAssignment();

            Assert.Throws<ArgumentOutOfRangeException>(() => assignment.Terminate("Replacement", "TestUser", StartTime.AddHours(-1)));

            Assert.True(assignment.IsActive);
        }

        [Theory]
        [InlineData("", "TestUser")]
        [InlineData("   ", "TestUser")]
        [InlineData("Replacement", "")]
        [InlineData("Replacement", "   ")]
        public void Terminate_InvalidInput_ThrowsArgumentException(string reason, string endedBy)
        {
            var assignment = CreateAssignment();

            Assert.Throws<ArgumentException>(() => assignment.Terminate(reason, endedBy, StartTime.AddHours(1)));

            Assert.True(assignment.IsActive);
        }

        [Fact]
        public void NewAssignment_AfterTermination_PreservesPreviousAssignment()
        {
            var original = CreateAssignment();
            var replacementTime = StartTime.AddHours(1);

            original.Terminate("Replacement", "TestUser", replacementTime);

            var replacement = new Assignment(original.ParticipationId, Guid.NewGuid(), "TestUser", replacementTime);

            Assert.NotEqual(original.Id, replacement.Id);
            Assert.Equal(original.ParticipationId, replacement.ParticipationId);
            Assert.False(original.IsActive);
            Assert.True(replacement.IsActive);
            Assert.Equal(original.EndedAt, replacement.StartedAt);
        }

        [Fact]
        public void Terminate_OneParticipation_DoesNotAffectOtherParticipation()
        {
            var firstAttempt = CreateAssignment();
            var resit = CreateAssignment();

            firstAttempt.Terminate("Correction", "TestUser", StartTime.AddHours(1));

            Assert.NotEqual(firstAttempt.ParticipationId, resit.ParticipationId);
            Assert.False(firstAttempt.IsActive);
            Assert.True(resit.IsActive);
        }
    }
}
