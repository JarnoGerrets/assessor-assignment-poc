using AssessorAssignment.Api;
using Microsoft.Extensions.Configuration;

namespace AssessorAssignment.Tests.Api;

public sealed class DemoCalendarTests
{
    [Theory]
    [InlineData("2026-12-14", "2026-12-13T23:00:00Z")]
    [InlineData("2027-07-14", "2027-07-13T22:00:00Z")]
    public void Uses_the_start_of_the_local_calendar_day(string date, string instant)
    {
        var configuration = new ConfigurationBuilder().AddCommandLine([$"--Demo:ReferenceDate={date}"]).Build();
        var calendar = new DemoCalendar(configuration);
        Assert.Equal(DateOnly.ParseExact(date, "yyyy-MM-dd"), calendar.ReferenceDate);
        Assert.Equal(DateTimeOffset.Parse(instant), calendar.ReferenceInstant);
    }

    [Theory]
    [InlineData("")]
    [InlineData("2027-02-29")]
    [InlineData("2026-12-4")]
    [InlineData("14-12-2026")]
    [InlineData("2026-12-14T00:00:00")]
    public void Rejects_invalid_configuration(string date)
    {
        var configuration = new ConfigurationBuilder().AddCommandLine([$"--Demo:ReferenceDate={date}"]).Build();
        Assert.Contains("Demo:ReferenceDate must be a valid date in yyyy-MM-dd format",
            Assert.Throws<InvalidOperationException>(() => new DemoCalendar(configuration)).Message);
    }
}
