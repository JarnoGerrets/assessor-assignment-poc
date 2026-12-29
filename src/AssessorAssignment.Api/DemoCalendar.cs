using System.Globalization;

namespace AssessorAssignment.Api;

public sealed class DemoCalendar
{
    public DemoCalendar(IConfiguration configuration)
    {
        var value = configuration["Demo:ReferenceDate"];
        if (value is null) return;

        if (!DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
            throw new InvalidOperationException("Demo:ReferenceDate must be a valid date in yyyy-MM-dd format.");

        ReferenceDate = date;
        var zone = TimeZoneInfo.FindSystemTimeZoneById("Europe/Amsterdam");
        ReferenceInstant = TimeZoneInfo.ConvertTimeToUtc(date.ToDateTime(TimeOnly.MinValue), zone);
    }

    public DateOnly? ReferenceDate { get; }
    public DateTimeOffset? ReferenceInstant { get; }
}
