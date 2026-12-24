using AssessorAssignment.Api.Responses;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Api.Mappers;

public static class AssessorMapper
{
    public static AssessorOverviewResponse ToResponse(AssessorOverview assessor)
    {
        return new AssessorOverviewResponse
        {
            AssessorId = assessor.AssessorId,
            EmployeeNumber = assessor.EmployeeNumber,
            DisplayName = assessor.DisplayName,
            IsCertified = assessor.IsCertified,
            ActiveAssignmentCount = assessor.ActiveAssignmentCount,
            QualifiedAssessments = assessor.QualifiedAssessments
                .Select(a => new AssessmentRef(a.AssessmentId, a.Code, a.Name))
                .ToArray()
        };
    }
}