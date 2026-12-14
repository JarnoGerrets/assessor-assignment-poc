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
        Assert.Equal(Identifiers.Create("student-001"), Identifiers.Create("student-001"));
        Assert.NotEqual(Identifiers.Create("student-001"), Identifiers.Create("student-002"));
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
    }

    [Fact]
    public void Qualifications_AreUniquePerAssessorAndAssessment() =>
        Assert.Equal(QualificationData.All.Count, QualificationData.All.Select(x => (x.AssessorId, x.AssessmentId)).Distinct().Count());

    [Fact]
    public void Assessments_ReferenceExistingDomains()
    {
        var domains = DomainData.All.Select(x => x.DomainId).ToHashSet();
        Assert.All(AssessmentData.All, x => Assert.Contains(x.DomainId, domains));
    }

    [Fact]
    public void Sessions_ReferenceExistingAssessments()
    {
        var assessments = AssessmentData.All.Select(x => x.AssessmentId).ToHashSet();
        Assert.All(AssessmentSessionData.All, x => Assert.Contains(x.AssessmentId, assessments));
    }

    [Fact]
    public void Participations_ReferenceExistingStudentsAndSessions()
    {
        var students = StudentData.All.Select(x => x.StudentId).ToHashSet();
        var sessions = AssessmentSessionData.All.Select(x => x.SessionId).ToHashSet();
        Assert.All(ParticipationData.All, x =>
        {
            Assert.Contains(x.StudentId, students);
            Assert.Contains(x.SessionId, sessions);
        });
    }

    [Fact]
    public void Participations_ContainNoDuplicateEnrollments() =>
        Assert.Equal(ParticipationData.All.Count, ParticipationData.All.Select(x => (x.StudentId, x.SessionId)).Distinct().Count());

    [Fact]
    public void Qualifications_ReferenceExistingAssessorsAndAssessments()
    {
        var assessors = AssessorData.All.Select(x => x.AssessorId).ToHashSet();
        var assessments = AssessmentData.All.Select(x => x.AssessmentId).ToHashSet();
        Assert.All(QualificationData.All, x =>
        {
            Assert.Contains(x.AssessorId, assessors);
            Assert.Contains(x.AssessmentId, assessments);
        });
    }

    [Fact]
    public void Dataset_ContainsCrossDomainParticipation()
    {
        var sessions = AssessmentSessionData.All.ToDictionary(x => x.SessionId);
        var assessments = AssessmentData.All.ToDictionary(x => x.AssessmentId);
        var enrolled = ParticipationData.All.Where(x => x.Status == EnrollmentStatus.Enrolled);
        Assert.Contains(enrolled.GroupBy(x => x.StudentId), group =>
            group.Select(x => assessments[sessions[x.SessionId].AssessmentId].DomainId).Distinct().Count() > 1);
    }

    [Fact]
    public void Dataset_ContainsWithdrawnAndEnrolledStudents()
    {
        Assert.Equal(570, ParticipationData.All.Count(x => x.Status == EnrollmentStatus.Enrolled));
        Assert.Equal(30, ParticipationData.All.Count(x => x.Status == EnrollmentStatus.Withdrawn));
    }

    [Fact]
    public void Dataset_ContainsMixedSessions()
    {
        var enrolled = ParticipationData.All.Where(x => x.Status == EnrollmentStatus.Enrolled);
        Assert.Equal(45, enrolled.Count(x => x.IsResit));
        Assert.Contains(enrolled.GroupBy(x => x.SessionId), group => group.Any(x => x.IsResit) && group.Any(x => !x.IsResit));
    }

    [Fact]
    public void Resits_HaveAnEarlierEnrolledParticipationForSameAssessment()
    {
        var sessions = AssessmentSessionData.All.ToDictionary(x => x.SessionId);
        foreach (var resit in ParticipationData.All.Where(x => x.IsResit))
        {
            var session = sessions[resit.SessionId];
            var time = session.StartsAt ?? session.Deadline;
            Assert.NotNull(time);
            Assert.Contains(ParticipationData.All, x =>
                x.StudentId == resit.StudentId && !x.IsResit && x.Status == EnrollmentStatus.Enrolled
                && sessions[x.SessionId].AssessmentId == session.AssessmentId
                && (sessions[x.SessionId].StartsAt ?? sessions[x.SessionId].Deadline) < time);
        }
    }

    [Fact]
    public void Dataset_ContainsCompletedAndScheduledSessions()
    {
        Assert.Single(AssessmentSessionData.All.Where(x => x.Status == AssessmentSessionStatus.Completed));
        Assert.Contains(AssessmentSessionData.All, x => x.Status == AssessmentSessionStatus.Scheduled);
    }

    [Fact]
    public void Dataset_ContainsEligibleAndIneligibleAssessors()
    {
        var assessors = AssessorData.All.ToDictionary(x => x.AssessorId);
        var eligible = QualificationData.All.Count(x => x.IsQualified && assessors[x.AssessorId].IsCertified);
        Assert.Equal(40, eligible);
        Assert.Equal(35, QualificationData.All.Count - eligible);
        Assert.Contains(QualificationData.All, x => x.IsQualified && !assessors[x.AssessorId].IsCertified);
        Assert.Contains(QualificationData.All, x => !x.IsQualified && assessors[x.AssessorId].IsCertified);
    }

    private static void AssertUnique(IEnumerable<Guid> identifiers)
    {
        var values = identifiers.ToArray();
        Assert.Equal(values.Length, values.Distinct().Count());
        Assert.DoesNotContain(Guid.Empty, values);
    }
}
