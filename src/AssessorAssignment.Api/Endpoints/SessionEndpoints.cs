using AssessorAssignment.Api.Filters;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Errors;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Infrastructure.Queries;

namespace AssessorAssignment.Api.Endpoints;

public static class SessionEndpoints
{
    public static IEndpointRouteBuilder MapSessionEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/sessions", GetSessionsAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<SourceFailureFilter>();

        return endpoints;
    }

    private static async Task<IResult> GetSessionsAsync(HttpContext context, SessionQueries queries, CancellationToken cancellationToken)
    {
        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        var filters = context.Request.Query;

        if (!AreFiltersValid(filters))
            return ApiErrors.InvalidRequest();

        var asOf = DateTimeOffset.UtcNow;

        var sessions = await queries.GetSessionsAsync(user.Domain.DomainId, cancellationToken);

        var items = ApplyFilters(sessions.Select(SessionResponse.From), filters)
            .OrderBy(x => (x.StartsAt ?? x.Deadline) == null)
            .ThenBy(x => x.StartsAt ?? x.Deadline)
            .ThenBy(x => x.SessionId)
            .ToList();

        return Results.Ok(new SessionsResponse(items, items.Count, asOf));
    }

    private static IEnumerable<SessionResponse> ApplyFilters(IEnumerable<SessionResponse> sessions, IQueryCollection filters)
    {
        var search = filters["q"].ToString().Trim();

        if (!string.IsNullOrWhiteSpace(search))
        {
            sessions = sessions.Where(x =>
                x.Assessment.Code.Contains(search, StringComparison.OrdinalIgnoreCase) ||
                x.Assessment.Name.Contains(search, StringComparison.OrdinalIgnoreCase));
        }

        if (filters.TryGetValue("readiness", out var readiness))
            sessions = sessions.Where(x => x.Readiness == readiness.ToString());

        if (filters.TryGetValue("type", out var type))
            sessions = sessions.Where(x => x.Type == type.ToString());

        if (filters.TryGetValue("status", out var status))
            sessions = sessions.Where(x => x.Status == status.ToString());

        return sessions;
    }

    private static bool AreFiltersValid(IQueryCollection filters)
    {
        foreach (var filter in filters)
        {
            if (filter.Value.Count != 1)
                return false;

            var value = filter.Value.ToString();

            var valid = filter.Key switch
            {
                "q" => true,
                "readiness" => value is "fullyAssigned" or "partiallyAssigned" or "notAssigned" or "noParticipants" or "unavailable",
                "type" => value is "scheduled" or "submission",
                "status" => value is "scheduled" or "cancelled" or "completed",
                _ => false
            };

            if (!valid)
                return false;
        }

        return true;
    }
}
