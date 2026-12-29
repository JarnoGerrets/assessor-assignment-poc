using System.Text.Json.Serialization;
using AssessorAssignment.Api.Access;
using AssessorAssignment.Infrastructure.Queries.Models;

namespace AssessorAssignment.Api.Responses;

public sealed record DashboardResponse(DomainRef Domain, DateTimeOffset AsOf, string SourceInformation,
    int? SessionCount, int? ActiveAssignmentCount, int? ValidAssignmentCount, int? MissingAssignmentCount,
    int? AttentionSessionCount, SessionResponse[] UpcomingSessions)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateOnly? DemoReferenceDate { get; init; }

    internal static DashboardResponse From(DomainRef domain, DateTimeOffset asOf, DashboardSession[] rows, DemoCalendar calendar)
    {
        var complete = rows.All(r => r.Session.SourceInformation == "complete");
        var referenceInstant = calendar.ReferenceInstant ?? asOf;
        var upcoming = rows.Select(r => r.Session)
            .Where(s => s.Status == "scheduled" && s.SourceInformation == "complete"
                && (s.StartsAt ?? s.Deadline) > referenceInstant)
            .OrderBy(s => s.StartsAt ?? s.Deadline).ThenBy(s => s.SessionId).Take(3).ToArray();
        return new(domain, asOf, complete ? "complete" : "incomplete", rows.Length,
            rows.Sum(r => r.Active), complete ? rows.Sum(r => r.Session.ValidAssignmentCount) : null,
            rows.All(r => r.Workload.HasValue) ? rows.Sum(r => r.Workload) : null,
            rows.Count(r => r.Reasons.Length > 0), upcoming) { DemoReferenceDate = calendar.ReferenceDate };
    }
}

// One projection for the dashboard and its drill-downs. Only the attention list exposes reasons.
internal sealed record DashboardSession(SessionResponse Session, int Active, int? Workload, string[] Reasons)
{
    public static DashboardSession From(SessionOverview row)
    {
        var session = SessionResponse.From(row);
        // Session progress covers every status. Only a scheduled gap can make workload unknown.
        var workload = session.Status == "scheduled" ? session.MissingAssignmentCount : 0;
        List<string> reasons = [];
        if (workload > 0) reasons.Add("missing");
        if (session.SourceInformation == "incomplete") reasons.Add("unavailable");
        if (row.HasInvalidAssignment) reasons.Add("invalid");
        if (row.HasFailedTransfer) reasons.Add("failed");
        if (row.HasUnconfirmedTransfer) reasons.Add("unconfirmed");
        return new(session, row.ActiveAssignmentCount, workload, reasons.ToArray());
    }

    public bool Matches(string selection) => selection switch
    {
        "active" => Active > 0,
        "missing" => Workload > 0,
        "attention" => Reasons.Length > 0,
        _ => true
    };
}
