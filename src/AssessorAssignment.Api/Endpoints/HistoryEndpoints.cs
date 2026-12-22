using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Errors;
using AssessorAssignment.Api.Filters;
using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Infrastructure.Queries;

namespace AssessorAssignment.Api.Endpoints;

public static class HistoryEndpoints
{
    public static IEndpointRouteBuilder MapHistoryEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/participations/{participationId}/history", GetHistoryAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<DatabaseSnapshotFilter>();

        return endpoints;
    }

    private static async Task<IResult> GetHistoryAsync(string participationId, HttpContext context, HistoryQueries queries, CancellationToken cancellationToken)
    {
        var user = (DemoUser)context.Items[typeof(DemoUser)]!;

        if (!Guid.TryParseExact(participationId, "D", out var parsedParticipationId) || parsedParticipationId == Guid.Empty)
            return ApiErrors.InvalidRequest();

        if (context.Request.Query.Count > 0)
            return ApiErrors.InvalidRequest();

        var history = await queries.GetHistoryAsync(user.Domain.DomainId, parsedParticipationId, cancellationToken);

        if (history is null)
            return ApiErrors.ResourceNotFound();

        return Results.Ok(HistoryMapper.Map(history));
    }
}