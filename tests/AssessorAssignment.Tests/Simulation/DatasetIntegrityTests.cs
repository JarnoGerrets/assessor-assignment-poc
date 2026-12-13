using AssessorAssignment.Contracts.Enums;
using SimulationData;
using Xunit;

namespace AssessorAssignment.Tests.Simulation;

public class DatasetIntegrityTests
{
    [Fact]
    public void Dataset_ContainsExpectedQuantities()
    {
        Assert.Equal(5, DomainData.All.Count);
        Assert.Equal(250, StudentData.All.Count);
        Assert.Equal(25, AssessorData.All.Count);
        Assert.Equal(15, AssessmentData.All.Count);
        Assert.Equal(30, AssessmentSessionData.All.Count);
        Assert.Equal(600, ParticipationData.All.Count);
        Assert.Equal(75, QualificationData.All.Count);
    }

    [Fact]
    public void Identifiers_AreDeterministic()
    {
        Assert.Equal(
            Identifiers.Create("student-001"),
            Identifiers.Create("student-001")
        );

        Assert.NotEqual(
            Identifiers.Create("student-001"),
            Identifiers.Create("student-002")
        );
    }

    [Fact]
    public void AllEntityIdentifiers_AreUnique()
    {
        AssertUnique(DomainData.All.Select(x => x.DomainId));
        AssertUnique(StudentData.All.Select(x => x.StudentId));
        AssertUnique(AssessorData.All.Select(x => x.AssessorId));
        AssertUnique(AssessmentData.All.Select(x => x.AssessmentId));
        AssertUnique(AssessmentSessionData.All.Select(x => x.SessionId));
        AssertUnique(ParticipationData.All.Select(x => x.ParticipationId));
        AssertUnique(QualificationData.All.Select(x => x.QualificationId));
    }

    [Fact]
    public void Students_ReferenceExistingDomains()
    {
        var domains = DomainData.All
            .Select(x => x.DomainId)
            .ToHashSet();

        Assert.All(StudentData.All,
            student => Assert.Contains(student.DomainId, domains));
    }

    [Fact]
    public void Assessments_ReferenceExistingDomains()
    {
        var domains = DomainData.All
            .Select(x => x.DomainId)
            .ToHashSet();

        Assert.All(AssessmentData.All,
            assessment => Assert.Contains(assessment.DomainId, domains));
    }

    [Fact]
    public void Sessions_ReferenceExistingAssessments()
    {
        var assessments = AssessmentData.All
            .Select(x => x.AssessmentId)
            .ToHashSet();

        Assert.All(AssessmentSessionData.All,
            session => Assert.Contains(session.AssessmentId, assessments));
    }

    [Fact]
    public void Participations_ReferenceExistingStudentsAndSessions()
    {
        var students = StudentData.All
            .Select(x => x.StudentId)
            .ToHashSet();

        var sessions = AssessmentSessionData.All
            .Select(x => x.SessionId)
            .ToHashSet();

        Assert.All(ParticipationData.All, participation =>
        {
            Assert.Contains(participation.StudentId, students);
            Assert.Contains(participation.SessionId, sessions);
        });
    }

    [Fact]
    public void Participations_ContainNoDuplicateEnrollments()
    {
        var uniqueEnrollments = ParticipationData.All
            .Select(x => (x.StudentId, x.SessionId))
            .Distinct()
            .Count();

        Assert.Equal(
            ParticipationData.All.Count,
            uniqueEnrollments
        );
    }

    [Fact]
    public void Qualifications_ReferenceExistingAssessorsAndAssessments()
    {
        var assessors = AssessorData.All
            .Select(x => x.AssessorId)
            .ToHashSet();

        var assessments = AssessmentData.All
            .Select(x => x.AssessmentId)
            .ToHashSet();

        Assert.All(QualificationData.All, qualification =>
        {
            Assert.Contains(qualification.AssessorId, assessors);
            Assert.Contains(qualification.AssessmentId, assessments);
        });
    }

    [Fact]
    public void Students_ParticipateWithinTheirOwnDomain()
    {
        foreach (var participation in ParticipationData.All)
        {
            var student = StudentData.All.Single(
                x => x.StudentId == participation.StudentId);

            var session = AssessmentSessionData.All.Single(
                x => x.SessionId == participation.SessionId);

            var assessment = AssessmentData.All.Single(
                x => x.AssessmentId == session.AssessmentId);

            Assert.Equal(student.DomainId, assessment.DomainId);
        }
    }

    [Fact]
    public void Dataset_ContainsWithdrawnAndEnrolledStudents()
    {
        Assert.Equal(570, ParticipationData.All.Count(
            x => x.Status == EnrollmentStatus.Enrolled));

        Assert.Equal(30, ParticipationData.All.Count(
            x => x.Status == EnrollmentStatus.Withdrawn));
    }

    [Fact]
    public void Dataset_ContainsRegularSessionsAndResits()
    {
        Assert.Equal(15, AssessmentSessionData.All.Count(
            x => !x.IsResit));

        Assert.Equal(15, AssessmentSessionData.All.Count(
            x => x.IsResit));
    }

    [Fact]
    public void Dataset_ContainsEligibleAndIneligibleAssessors()
    {
        var referenceDate = new DateTimeOffset(
            2026, 12, 13, 0, 0, 0, TimeSpan.Zero);

        var eligible = QualificationData.All.Count(qualification =>
        {
            var assessor = AssessorData.All.Single(
                x => x.AssessorId == qualification.AssessorId);

            return assessor.IsCertified
                && qualification.IsActive
                && qualification.ValidFrom <= referenceDate
                && (qualification.ValidUntil is null
                    || qualification.ValidUntil > referenceDate);
        });

        Assert.Equal(40, eligible);
        Assert.Equal(35, QualificationData.All.Count - eligible);
    }

    private static void AssertUnique(IEnumerable<Guid> identifiers)
    {
        var values = identifiers.ToArray();

        Assert.Equal(values.Length, values.Distinct().Count());
        Assert.DoesNotContain(Guid.Empty, values);
    }
}
