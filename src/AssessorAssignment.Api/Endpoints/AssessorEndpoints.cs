using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Errors;
using AssessorAssignment.Api.Filters;
using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Api.Endpoints;

public static class AssessorEndpoints
{
    public static IEndpointRouteBuilder MapAssessorEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/assessors", GetAssessorsAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<SourceFailureFilter>();

        return endpoints;
    }

    private static async Task<IResult> GetAssessorsAsync(HttpContext context, AssessorQueries queries,
        TimeProvider clock, CancellationToken cancellationToken)
    {
        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        var filters = context.Request.Query;

        if (filters.Any(f => f.Key != "q" || f.Value.Count != 1))
            return ApiErrors.InvalidRequest();

        var asOf = clock.GetUtcNow();
        var search = filters["q"].ToString().Trim();

        var assessors = await queries.GetAssessorsAsync(user.Domain.DomainId, cancellationToken);

        var items = ApplySearch(assessors, search)
            .Select(AssessorMapper.ToResponse)
            .ToList();

        return Results.Ok(new AssessorsResponse(items, items.Count, asOf));
    }

    private static IEnumerable<AssessorOverview> ApplySearch(IEnumerable<AssessorOverview> assessors, string search)
    {
        if (string.IsNullOrWhiteSpace(search))
            return assessors;

        return assessors.Where(a =>
            a.EmployeeNumber.Contains(search, StringComparison.OrdinalIgnoreCase) ||
            a.DisplayName.Contains(search, StringComparison.OrdinalIgnoreCase));
    }
}
