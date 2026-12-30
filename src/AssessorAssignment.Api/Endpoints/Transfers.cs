using System.Text.Json;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Api.Errors;
using AssessorAssignment.Api.Filters;
using AssessorAssignment.Api.Mappers;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;

namespace AssessorAssignment.Api.Endpoints;

public static class Transfers
{
    private sealed record RetryRequest
    {
        public required long ExpectedRevision { get; init; }
        public required Guid OriginalEventId { get; init; }
    }

    public static void MapTransfers(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/participations/{participationId}/transfer")
            .AddEndpointFilter<DemoUserFilter>()
            .AddEndpointFilter<SourceFailureFilter>();
        group.MapGet("", GetAsync);
        group.MapPost("/retry", RetryAsync);
    }

    private static async Task<IResult> GetAsync(string participationId, HttpContext context,
        IStudentSource students, AssignmentDbContext db, TransferMapper transfers, TimeProvider clock, CancellationToken token)
    {
        if (!Guid.TryParseExact(participationId, "D", out var id) || id == Guid.Empty || context.Request.Query.Count > 0)
            return ApiErrors.InvalidRequest();

        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        await students.GetParticipationAsync(user.Domain.DomainId, id, token);
        var current = await (from revision in db.AssignmentRevisions
                             where revision.ParticipationId == id
                             join message in db.OutboxMessages
                                 on new { revision.ParticipationId, revision.Revision }
                                 equals new { message.ParticipationId, message.Revision } into messages
                             from message in messages.DefaultIfEmpty()
                             orderby message.CreatedAt descending
                             select new { revision.Revision, Message = message })
            .AsNoTracking().FirstOrDefaultAsync(token);
        return Results.Ok(transfers.Map(id, current?.Revision ?? 0, current?.Message, clock.GetUtcNow()));
    }

    private static async Task<IResult> RetryAsync(string participationId, HttpContext context,
        IStudentSource students, AssignmentDbContext db, TransferMapper transfers, ScreenChanges changes,
        OutboxSignal outbox, TimeProvider clock, CancellationToken token)
    {
        if (!Guid.TryParseExact(participationId, "D", out var id) || id == Guid.Empty || context.Request.Query.Count > 0
            || !AssignmentEndpoints.TryGetRequestId(context.Request, out _)
            || !context.Request.HasJsonContentType())
            return ApiErrors.InvalidRequest();

        RetryRequest? request;
        try { request = await context.Request.ReadFromJsonAsync<RetryRequest>(AssignmentEndpoints.RequestOptions, token); }
        catch (JsonException) { return ApiErrors.InvalidRequest(); }
        if (request is null || request.ExpectedRevision < 0 || request.OriginalEventId == Guid.Empty)
            return ApiErrors.InvalidRequest();

        var user = (DemoUser)context.Items[typeof(DemoUser)]!;
        var facts = await students.GetParticipationAsync(user.Domain.DomainId, id, token);
        await using var tx = await db.Database.BeginTransactionAsync(token);
        var (revision, message) = await db.LockTransferAsync(id, token);
        var now = clock.GetUtcNow();
        if (revision != request.ExpectedRevision)
            return ApiErrors.Conflict("revisionConflict", "The participation has changed. Refresh and try again.");
        if (message is null || message.EventId != request.OriginalEventId
            || !transfers.Map(id, revision, message, now).RetryAllowed)
            return ApiErrors.Conflict("transferRetryNotAllowed", "The current transfer cannot be retried.");

        message.RetriedAt = now;
        message.PublishedAt = null;
        message.LastError = null;
        message.PublicationFailedAt = null;
        message.NextAttemptAt = null;
        message.FeedbackReceivedAt = null;
        message.FeedbackError = null;
        await db.SaveChangesAsync(token);
        await tx.CommitAsync(token);

        changes.Publish(new ScreenChange.Assignment(facts.DomainId, facts.SessionId));
        outbox.Notify();
        context.Response.Headers["Idempotency-Key"] = context.Request.Headers["Idempotency-Key"];
        return Results.Ok(transfers.Map(id, revision, message, now));
    }
}
