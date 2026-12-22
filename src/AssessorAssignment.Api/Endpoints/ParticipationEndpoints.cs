using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Errors;
using AssessorAssignment.Api.Filters;
using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Contracts.Enums;
using AssessorAssignment.Domain.Enums;
using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Queries;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Api.Endpoints;

public static class ParticipationEndpoints
{
    public static IEndpointRouteBuilder MapParticipationEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/sessions/{sessionId}/participations", GetParticipationsAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<DatabaseSnapshotFilter>();

        endpoints.MapGet("/api/participations/{participationId}/candidates", GetCandidatesAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<DatabaseSnapshotFilter>();

        endpoints.MapGet("/api/participations/{participationId}", GetDetailsAsync)
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<DatabaseSnapshotFilter>();

        return endpoints;
    }

    private static async Task<IResult> GetDetailsAsync(string participationId, HttpContext context,
        SessionQueries sessionQueries, ParticipationQueries participationQueries, CancellationToken cancellationToken)
    {
        if (!Guid.TryParseExact(participationId, "D", out var id) || id == Guid.Empty || context.Request.Query.Count > 0)
            return ApiErrors.InvalidRequest();

        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        var domainId = user.Domain.DomainId;
        var asOf = DateTimeOffset.UtcNow;
        var sessionId = await participationQueries.GetSessionIdAsync(domainId, id, cancellationToken);

        if (sessionId is null)
            return ApiErrors.ResourceNotFound();

        var sessions = await sessionQueries.GetSessionsAsync(domainId, cancellationToken);
        var session = sessions.SingleOrDefault(x => x.SessionId == sessionId.Value);

        if (session is null)
            return ApiErrors.ResourceNotFound();

        var rows = await participationQueries.GetParticipationsAsync(domainId, sessionId.Value, cancellationToken, id);
        var participation = rows.SingleOrDefault();

        if (participation is null)
            return ApiErrors.ResourceNotFound();

        var transfers = await participationQueries.GetTransfersAsync(domainId, sessionId.Value, cancellationToken, id);
        var message = transfers.OrderByDescending(x => x.CreatedAt).FirstOrDefault();
        var actions = ParticipationMapper.GetAvailableActions(participation, session.Status);
        var transfer = ParticipationMapper.MapTransfer(participation, message);
        var item = ParticipationMapper.Map(participation, actions, transfer);

        return Results.Ok(new DetailsResponse(SessionResponse.From(session), item, asOf));
    }

    private static async Task<IResult> GetParticipationsAsync(string sessionId, HttpContext context, SessionQueries sessionQueries, ParticipationQueries participationQueries, CancellationToken cancellationToken)
    {
        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        var domainId = user.Domain.DomainId;
        var filters = context.Request.Query;

        if (!Guid.TryParseExact(sessionId, "D", out var parsedSessionId) || parsedSessionId == Guid.Empty)
            return ApiErrors.InvalidRequest();

        if (!AreFiltersValid(filters))
            return ApiErrors.InvalidRequest();

        var asOf = DateTimeOffset.UtcNow;

        var sessions = await sessionQueries.GetSessionsAsync(domainId, cancellationToken);

        var session = sessions.FirstOrDefault(x => x.SessionId == parsedSessionId);

        if (session is null)
            return ApiErrors.ResourceNotFound();

        var participations = await participationQueries.GetParticipationsAsync(domainId, parsedSessionId, cancellationToken);

        var transfers = await participationQueries.GetTransfersAsync(domainId, parsedSessionId, cancellationToken);

        var transferLookup = transfers
            .GroupBy(x => x.ParticipationId)
            .ToDictionary(x => x.Key, x => x.OrderByDescending(m => m.CreatedAt).First());

        var items = participations.Select(participation =>
        {
            transferLookup.TryGetValue(participation.ParticipationId, out var message);

            var actions = ParticipationMapper.GetAvailableActions(participation, session.Status);
            var transfer = ParticipationMapper.MapTransfer(participation, message);

            return ParticipationMapper.Map(participation, actions, transfer);
        });

        var filteredItems = ApplyFilters(items, filters).ToList();

        var response = new ParticipationsResponse(
            SessionResponse.From(session),
            filteredItems,
            filteredItems.Count,
            asOf);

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

    private static async Task<IResult> GetCandidatesAsync(string participationId, HttpContext context, CandidateQueries queries, AssignmentEligibilityService eligibilityService, CancellationToken cancellationToken)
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

        if (participation is null)
            return ApiErrors.ResourceNotFound();

        var unavailableReason = GetUnavailableReason(participation, purpose, eligibilityService);

        var items = new List<AssessorRef>();

        if (unavailableReason is null)
        {
            var candidates = await queries.GetCandidatesAsync(participation, cancellationToken);

            items = candidates
                .Select(x => new AssessorRef(x.AssessorId, x.EmployeeNumber, x.DisplayName))
                .ToList();
        }

        return Results.Ok(new CandidatesResponse
        {
            ParticipationId = participation.ParticipationId,
            Purpose = purpose,
            CurrentRevision = participation.Revision,
            ActiveAssignmentId = participation.ActiveAssignmentId,
            Items = items,
            UnavailableReason = unavailableReason
        });
    }

    private static string? GetUnavailableReason(CandidateContext participation, string purpose, AssignmentEligibilityService eligibilityService)
    {
        if (purpose == "assign" && participation.ActiveAssignmentId.HasValue)
            return "assignmentAlreadyExists";

        if (purpose != "assign" && !participation.ActiveAssignmentId.HasValue)
            return "noActiveAssignment";

        if (!participation.StudentExists || !Enum.IsDefined(participation.EnrollmentStatus))
            return "missingSourceData";

        var sessionStatus = participation.SessionStatus switch
        {
            AssessmentSessionStatus.Scheduled => SessionStatus.Scheduled,
            AssessmentSessionStatus.Completed => SessionStatus.Completed,
            AssessmentSessionStatus.Cancelled => SessionStatus.Cancelled,
            _ => SessionStatus.Unknown
        };

        var result = eligibilityService.ValidateParticipation(
            participation.EnrollmentStatus == EnrollmentStatus.Enrolled, sessionStatus);

        return result switch
        {
            AssignmentEligibilityResult.Eligible => null,
            AssignmentEligibilityResult.NotEnrolled => "participationNotEnrolled",
            AssignmentEligibilityResult.SessionCancelled => "sessionCancelled",
            AssignmentEligibilityResult.SessionCompleted => "sessionCompleted",
            _ => "missingSourceData"
        };
    }
}