using AssessorAssignment.Infrastructure.Extensions;
using AssessorAssignment.Infrastructure.Messaging;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace AssessorAssignment.Tests.Infrastructure;

public class ListenerTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Listener_refuses_uninitialised_or_outdated_database(bool initialMigrationOnly)
    {
        using var uninitialised = new TestDatabase();
        await using var db = uninitialised.CreateContext();
        if (initialMigrationOnly)
            await db.Database.ExecuteSqlRawAsync("""
                CREATE TABLE __EFMigrationsHistory (MigrationId varchar(150) PRIMARY KEY, ProductVersion varchar(32));
                INSERT INTO __EFMigrationsHistory VALUES ('20261222222500_RemoveSourceProjections', '10.0.16');
                """);
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddInfrastructure(db.Database.GetConnectionString()!);
        services.AddStudentMessaging("Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;");
        await using var provider = services.BuildServiceProvider();
        var listener = Assert.IsType<StudentListener>(provider.GetRequiredService<IHostedService>());
        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() => listener.StartAsync(default));
        Assert.Contains("Initialise", exception.Message);
    }

    [Fact]
    public void Listeners_require_explicit_settlement()
    {
        var options = SourceProcessorOptions.Create();
        Assert.False(options.AutoCompleteMessages);
        Assert.Equal(1, options.MaxConcurrentCalls);
        Assert.Equal(0, options.PrefetchCount);
    }
}
