using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Errors;
using AssessorAssignment.Api.Filters;
using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Api.Endpoints;

public static class ParticipationEndpoints
{
    public static IEndpointRouteBuilder MapParticipationEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/participations/{participationId}", GetDetailsAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<SourceFailureFilter>();

        endpoints.MapGet("/api/sessions/{sessionId}/participations", GetParticipationsAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<SourceFailureFilter>();

        endpoints.MapGet("/api/participations/{participationId}/candidates", GetCandidatesAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<SourceFailureFilter>();

        endpoints.MapGet("/api/sessions/{sessionId}/candidates", GetSessionCandidatesAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<SourceFailureFilter>();

        return endpoints;
    }

    private static async Task<IResult> GetDetailsAsync(string participationId, HttpContext context, ParticipationQueries queries, TransferMapper transfers, CancellationToken cancellationToken)
    {
        if (!Guid.TryParseExact(participationId, "D", out var id) || id == Guid.Empty || context.Request.Query.Count > 0)
            return ApiErrors.InvalidRequest();

        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        var asOf = DateTimeOffset.UtcNow;
        var roster = await queries.GetRosterForParticipationAsync(user.Domain.DomainId, id, cancellationToken);
        var row = roster.Items.SingleOrDefault(x => x.ParticipationId == id);

        if (row is null)
            return ApiErrors.ResourceNotFound();

        var message = roster.Transfers.Where(x => x.ParticipationId == id).MaxBy(x => x.CreatedAt);
        var actions = ParticipationMapper.GetAvailableActions(row, roster.Session.Status);
        var transfer = transfers.Map(id, row.Revision, message, asOf);
        var details = ParticipationMapper.Map(row, actions, transfer);

        return Results.Ok(new DetailsResponse(SessionResponse.From(roster.Session), details, asOf));
    }

    private static async Task<IResult> GetParticipationsAsync(string sessionId, HttpContext context,
        ParticipationQueries participationQueries, TransferMapper transfers, DemoCalendar calendar, CancellationToken cancellationToken)
    {
        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        var domainId = user.Domain.DomainId;
        var filters = context.Request.Query;

        if (!Guid.TryParseExact(sessionId, "D", out var parsedSessionId) || parsedSessionId == Guid.Empty)
            return ApiErrors.InvalidRequest();

        if (!AreFiltersValid(filters))
            return ApiErrors.InvalidRequest();

        var asOf = DateTimeOffset.UtcNow;

        var roster = await participationQueries.GetParticipationsAsync(domainId, parsedSessionId, cancellationToken);
        var session = roster.Session;
        var transferLookup = roster.Transfers
            .GroupBy(x => x.ParticipationId)
            .ToDictionary(x => x.Key, x => x.OrderByDescending(m => m.CreatedAt).First());

        var items = roster.Items.Select(participation =>
        {
            transferLookup.TryGetValue(participation.ParticipationId, out var message);

            var actions = ParticipationMapper.GetAvailableActions(participation, session.Status);
            var transfer = transfers.Map(participation.ParticipationId, participation.Revision, message, asOf);

            return ParticipationMapper.Map(participation, actions, transfer);
        });

        var filteredItems = ApplyFilters(items, filters).ToList();

        var response = new ParticipationsResponse(
            SessionResponse.From(session),
            filteredItems,
            filteredItems.Count,
            asOf) { DemoReferenceDate = calendar.ReferenceDate };

        return Results.Ok(response);
    }

    private static IEnumerable<ParticipationResponse> ApplyFilters(IEnumerable<ParticipationResponse> items, IQueryCollection filters)
    {
        var search = filters["q"].ToString().Trim();

        if (!string.IsNullOrWhiteSpace(search))
        {
            items = items.Where(x =>
                x.Student?.StudentNumber.Contains(search, StringComparison.OrdinalIgnoreCase) == true ||
                x.Student?.DisplayName.Contains(search, StringComparison.OrdinalIgnoreCase) == true ||
                x.ActiveAssignment?.Assessor.DisplayName.Contains(search, StringComparison.OrdinalIgnoreCase) == true);
        }

        items = filters["assignmentFilter"].ToString() switch
        {
            "assigned" => items.Where(x => x.ActiveAssignment is not null),
            "notAssigned" => items.Where(x => x.ActiveAssignment is null && x.EnrollmentStatus == "enrolled"),
            "withdrawn" => items.Where(x => x.EnrollmentStatus == "withdrawn"),
            _ => items
        };

        if (Guid.TryParse(filters["assessorId"].ToString(), out var assessorId))
            items = items.Where(x => x.ActiveAssignment?.Assessor.AssessorId == assessorId);

        return items;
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
                "assignmentFilter" => value is "assigned" or "notAssigned" or "withdrawn",
                "assessorId" => Guid.TryParseExact(value, "D", out var id) && id != Guid.Empty,
                _ => false
            };

            if (!valid)
                return false;
        }

        return true;
    }

    private static async Task<IResult> GetCandidatesAsync(string participationId, HttpContext context, CandidateQueries queries, AssignmentValidator validator, CancellationToken cancellationToken)
    {
        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        var filters = context.Request.Query;

        if (!Guid.TryParseExact(participationId, "D", out var parsedParticipationId) || parsedParticipationId == Guid.Empty)
            return ApiErrors.InvalidRequest();

        if (filters.Any(x => x.Key != "purpose" || x.Value.Count != 1))
            return ApiErrors.InvalidRequest();

        var purpose = filters.TryGetValue("purpose", out var value)
            ? value.ToString()
            : "assign";

        if (purpose is not ("assign" or "replace" or "correct"))
            return ApiErrors.InvalidRequest();

        var participation = await queries.GetContextAsync(user.Domain.DomainId, parsedParticipationId, cancellationToken);

        var unavailableReason = GetUnavailableReason(participation, purpose, validator);

        var candidates = unavailableReason is null
            ? await queries.GetCandidatesAsync(participation, cancellationToken)
            : [];

        return Results.Ok(MapCandidates(participation, purpose, unavailableReason, candidates));
    }

    private static async Task<IResult> GetSessionCandidatesAsync(string sessionId, HttpContext context,
        CandidateQueries queries, AssignmentValidator validator, CancellationToken token)
    {
        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        var filters = context.Request.Query;
        var purpose = filters["purpose"].ToString();
        if (!Guid.TryParseExact(sessionId, "D", out var id) || id == Guid.Empty ||
            filters.Count != 1 || purpose is not ("assign" or "replace" or "correct"))
            return ApiErrors.InvalidRequest();

        var (contexts, eligible) = await queries.GetSessionCandidatesAsync(user.Domain.DomainId, id, token);
        var items = contexts.Select(row => MapCandidates(row, purpose, GetUnavailableReason(row, purpose, validator),
            eligible.Where(c => c.AssessorId != row.CurrentAssessorId))).ToList();

        return Results.Ok(new { items, totalCount = items.Count });
    }

    private static CandidatesResponse MapCandidates(CandidateContext row, string purpose,
        string? reason, IEnumerable<CandidateOverview> candidates) => new()
    {
        ParticipationId = row.Participation.ParticipationId,
        Purpose = purpose,
        CurrentRevision = row.Revision,
        ActiveAssignmentId = row.ActiveAssignmentId,
        Items = reason is null
            ? candidates.Select(c => new AssessorRef(c.AssessorId, c.EmployeeNumber, c.DisplayName)).ToList()
            : [],
        UnavailableReason = reason
    };

    private static string? GetUnavailableReason(CandidateContext participation, string purpose, AssignmentValidator validator)
    {
        if (purpose == "assign" && participation.ActiveAssignmentId.HasValue)
            return "assignmentAlreadyExists";

        if (purpose != "assign" && !participation.ActiveAssignmentId.HasValue)
            return "noActiveAssignment";

        return validator.ValidateParticipation(participation.Participation);
    }
}
