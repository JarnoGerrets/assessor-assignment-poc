using System.Data.Common;
using AssessorAssignment.Infrastructure.Persistence;

namespace AssessorAssignment.Api.Hosting;

public static class DatabaseStartup
{
    public static string RuntimeConnection(IConfiguration configuration, IHostEnvironment environment) =>
        Connection(configuration, environment, "DefaultConnection");

    public static async Task<int> RunAsync(string[] args)
    {
        string connection;
        try
        {
            var builder = WebApplication.CreateBuilder(args[1..]);
            connection = Connection(builder.Configuration, builder.Environment, "MigrationConnection");
        }
        catch (InvalidOperationException error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }

        using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(3));
        try
        {
            var result = await AssignmentSchema.RunAsync(connection, args[0] == "migrate", deadline.Token);
            Console.WriteLine($"MariaDB migrations: {result.Applied} applied, {result.Pending} pending.");
            return 0;
        }
        catch (AssignmentSchemaException error)
        {
            Console.Error.WriteLine(error.Message);
        }
        catch (Exception error) when (error is DbException or InvalidOperationException or OperationCanceledException)
        {
            Console.Error.WriteLine("MariaDB migration command failed. Verify connectivity, TLS, grants and exclusive access. "
                + "Check the schema and migration history before retrying.");
        }
        return 1;
    }

    private static string Connection(IConfiguration configuration, IHostEnvironment environment, string name)
    {
        var tls = configuration["Database:RequireTls"];
        if (tls is not null && !bool.TryParse(tls, out _))
            throw new InvalidOperationException("Database:RequireTls must be true or false.");

        return AssignmentDatabase.ValidateConnectionString(configuration.GetConnectionString(name),
            $"ConnectionStrings:{name}", tls is null ? !environment.IsDevelopment() : bool.Parse(tls));
    }
}
