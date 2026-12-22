using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Errors;
using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Api.Requests;
using AssessorAssignment.Api.Responses;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Assignments.Models;
using AssessorAssignment.Infrastructure.Queries;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace AssessorAssignment.Api.Endpoints;

public static class AssignmentEndpoints
{
    private static readonly JsonSerializerOptions RequestOptions = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        NumberHandling = JsonNumberHandling.Strict,
        PropertyNameCaseInsensitive = false,
        AllowDuplicateProperties = false
    };

    public static IEndpointRouteBuilder MapAssignmentEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapPost("/api/assignments", ExecuteAsync<CreateAssignmentItem>)
            .AddEndpointFilter<DemoUserFilter>();

        endpoints.MapPost("/api/assignments/replace", ExecuteAsync<ReplaceAssignmentItem>)
            .AddEndpointFilter<DemoUserFilter>();

        endpoints.MapPost("/api/assignments/terminate", ExecuteAsync<TerminateAssignmentItem>)
            .AddEndpointFilter<DemoUserFilter>();

        return endpoints;
    }

    private static async Task<IResult> ExecuteAsync<T>(HttpContext context, AssignmentBatchHandler batchHandler, ParticipationQueries queries, CancellationToken cancellationToken) where T : class
    {
        var user = (DemoUser)context.Items[typeof(DemoUser)]!;

        if (!TryGetRequestId(context.Request, out var requestId))
            return ApiErrors.BadRequest("invalidRequest", "A valid Idempotency-Key is required.");

        var (request, error) = await ReadRequestAsync<T>(context.Request, cancellationToken);

        if (error is not null)
            return error;

        if (request is null || request.Items is not { Count: > 0 })
            return ApiErrors.InvalidRequest();

        var commands = new List<AssignmentCommand>(request.Items.Count);

        foreach (var item in request.Items)
        {
            var command = MapValidCommand(item, user);

            if (command is null)
                return ApiErrors.InvalidRequest();

            commands.Add(command);
        }

        var participationIds = commands
            .Select(x => x.ParticipationId)
            .Distinct()
            .ToArray();

        var participants = await queries.GetBatchParticipantsAsync(user.Domain.DomainId, participationIds, cancellationToken);

        var multipleSessions = participants.Values
            .Select(x => x.SessionId)
            .Distinct()
            .Skip(1)
            .Any();

        if (multipleSessions)
            return ApiErrors.BadRequest("invalidRequest", "All participants must belong to the same assessment session.");

        var writeResults = await batchHandler.ExecuteAsync(commands, cancellationToken);

        var results = new List<RowResult>(writeResults.Count);

        for (var index = 0; index < writeResults.Count; index++)
        {
            var result = writeResults[index];

            participants.TryGetValue(result.ParticipationId, out var participant);

            var studentRef = AssignmentMapper.MapStudent(participant.Student);

            results.Add(AssignmentMapper.MapRow(index, result, studentRef));
        }

        return Results.Ok(AssignmentMapper.MapResult(requestId, results));
    }

    private static AssignmentCommand? MapValidCommand<T>(T item, DemoUser user)
    {
        return item switch
        {
            CreateAssignmentItem create when
                create.ParticipationId != Guid.Empty &&
                create.AssessorId != Guid.Empty &&
                create.ExpectedRevision >= 0
                => AssignmentMapper.MapCommand(create, user),

            ReplaceAssignmentItem replace when
                replace.ParticipationId != Guid.Empty &&
                replace.ReplacementAssessorId != Guid.Empty &&
                replace.ExpectedActiveAssignmentId != Guid.Empty &&
                replace.ExpectedRevision >= 0 &&
                replace.Kind is "replace" or "correct"
                => AssignmentMapper.MapCommand(replace, user),

            TerminateAssignmentItem terminate when
                terminate.ParticipationId != Guid.Empty &&
                terminate.ExpectedActiveAssignmentId != Guid.Empty &&
                terminate.ExpectedRevision >= 0
                => AssignmentMapper.MapCommand(terminate, user),

            _ => null
        };
    }

    private static bool TryGetRequestId(HttpRequest request, out Guid requestId)
    {
        requestId = Guid.Empty;

        return request.Headers.TryGetValue("Idempotency-Key", out var value)
            && value.Count == 1
            && Guid.TryParseExact(value[0], "D", out requestId)
            && requestId != Guid.Empty;
    }

    private static async Task<(AssignmentRequest<T>? Request, IResult? Error)> ReadRequestAsync<T>(HttpRequest request, CancellationToken cancellationToken)
    {
        if (!request.HasJsonContentType())
            return (null, ApiErrors.InvalidRequest());

        try
        {
            var root = await request.ReadFromJsonAsync<JsonElement>(RequestOptions, cancellationToken);

            if (typeof(T) == typeof(ReplaceAssignmentItem) || typeof(T) == typeof(TerminateAssignmentItem))
            {
                var missingReasonIndex = GetMissingReasonIndex(root);

                if (missingReasonIndex.HasValue)
                    return (null, ApiErrors.MissingTerminationReason(missingReasonIndex.Value));
            }

            var result = root.Deserialize<AssignmentRequest<T>>(RequestOptions);

            return (result, null);
        }
        catch (JsonException)
        {
            return (null, ApiErrors.InvalidRequest());
        }
    }

    private static int? GetMissingReasonIndex(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object ||
            !root.TryGetProperty("items", out var items) ||
            items.ValueKind != JsonValueKind.Array)
            return null;

        var index = 0;

        foreach (var item in items.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.Object && !item.TryGetProperty("reason", out _))
                return index;

            index++;
        }

        return null;
    }
}