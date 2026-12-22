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
        endpoints.MapPost("/api/assignments", CreateAsync)
            .AddEndpointFilter<DemoUserFilter>();

        return endpoints;
    }

    private static async Task<IResult> CreateAsync(HttpContext context, AssignmentWriter writer, ParticipationQueries queries, CancellationToken cancellationToken)
    {
        var user = (DemoUser)context.Items[typeof(DemoUser)]!;

        if (!TryGetRequestId(context.Request, out var requestId))
            return ApiErrors.BadRequest("invalidRequest", "A valid Idempotency-Key is required.");

        var request = await ReadRequestAsync(context.Request, cancellationToken);

        if (request is null || !IsValid(request))
            return ApiErrors.BadRequest("invalidRequest", "Invalid assignment request.");

        var participationIds = request.Items
            .Select(x => x.ParticipationId)
            .Distinct()
            .ToArray();

        var students = await queries.GetStudentsAsync(user.Domain.DomainId, participationIds, cancellationToken);

        var results = new List<RowResult>();
        var processed = new Dictionary<Guid, AssignmentWriteResult>();

        for (var index = 0; index < request.Items.Count; index++)
        {
            var item = request.Items[index];

            students.TryGetValue(item.ParticipationId, out var student);

            var studentRef = AssignmentMapper.MapStudent(student);

            if (processed.TryGetValue(item.ParticipationId, out var existing))
            {
                var duplicate = existing with
                {
                    Status = "skipped",
                    ErrorCode = "duplicateParticipation"
                };

                results.Add(AssignmentMapper.MapRow(index, duplicate, studentRef));
                continue;
            }

            var command = AssignmentMapper.MapCommand(item, user);

            var result = await writer.CreateAsync(command, cancellationToken);

            processed.Add(item.ParticipationId, result);

            results.Add(AssignmentMapper.MapRow(index, result, studentRef));
        }

        return Results.Ok(AssignmentMapper.MapResult(requestId, results));
    }

    private static bool TryGetRequestId(HttpRequest request, out Guid requestId)
    {
        requestId = Guid.Empty;

        return request.Headers.TryGetValue("Idempotency-Key", out var value)
            && value.Count == 1
            && Guid.TryParseExact(value[0], "D", out requestId)
            && requestId != Guid.Empty;
    }

    private static async Task<CreateAssignmentsRequest?> ReadRequestAsync(HttpRequest request, CancellationToken cancellationToken)
    {
        if (!request.HasJsonContentType())
            return null;

        try
        {
            return await request.ReadFromJsonAsync<CreateAssignmentsRequest>(RequestOptions, cancellationToken);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static bool IsValid(CreateAssignmentsRequest request)
    {
        return request.Items is { Count: > 0 }
            && request.Items.All(item =>
                item is not null &&
                item.ParticipationId != Guid.Empty &&
                item.AssessorId != Guid.Empty &&
                item.ExpectedRevision >= 0);
    }
}