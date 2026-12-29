using System.Text.Json;
using AssessorAssignment.Api;
using AssessorAssignment.Api.Hosting;
using AssessorAssignment.Api.Sources;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.ServiceBus;
using Microsoft.AspNetCore.Http;
using MySqlConnector;

const string errorPrefix = "Deployment configuration error: ";
var service = "deployment";
try
{
    var configuration = JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, string?>>>(
        await Console.In.ReadToEndAsync()) ?? throw new JsonException();
    var api = ReadSettings("api");
    var services = new ServiceCollection();
    HostingConfiguration.ConfigureForwarding(services, api);
    if (ReadBoolean(api, "Demo:ExampleOnly", false))
        throw new InvalidOperationException("Set Demo:ExampleOnly to false for a full deployment.");
    ReadBoolean(api, "Demo:TechnologyColleagues", false);
    HostingConfiguration.ReadFeedbackTimeout(api);
    _ = new DemoCalendar(api);
    services.AddSourceClients(api);

    var runtime = ReadDatabase(api, "DefaultConnection");
    var migration = ReadDatabase(ReadSettings("migrate"), "MigrationConnection");
    if (!string.Equals(runtime.Server, migration.Server, StringComparison.OrdinalIgnoreCase) ||
        runtime.Port != migration.Port || runtime.Database != migration.Database || runtime.UserID == migration.UserID)
        throw new InvalidOperationException("Configure distinct migration and runtime users for the same MariaDB host, port and database.");

    foreach (var (component, topic) in new (string, string?)[]
    {
        ("api", null), ("student-publisher", "student-events"),
        ("assessor-publisher", "assessor-events"), ("assessment-consumer", null)
    })
    {
        var settings = ReadSettings(component);
        ValidateBindings(settings);
        await using var client = ServiceBusConnection.Required(settings, topic).CreateClient();
    }

    Console.WriteLine("Deployment application configuration validated.");
    return 0;

    IConfiguration ReadSettings(string component)
    {
        service = component;
        var settings = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase);
        foreach (var (key, value) in configuration[component])
        {
            if (value is not null)
                settings[key.Replace("__", ":", StringComparison.Ordinal)] = value;
        }
        return new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
    }

    MySqlConnectionStringBuilder ReadDatabase(IConfiguration settings, string name)
    {
        foreach (var key in new[] { "ASPNETCORE_ENVIRONMENT", "DOTNET_ENVIRONMENT" })
        {
            if (string.Equals(settings[key], "Development", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException($"Configure a non-Development {key}.");
        }

        var requireTls = ReadBoolean(settings, "Database:RequireTls", true);
        if (args is ["--registry-release"] && !requireTls)
            throw new InvalidOperationException("Set Database:RequireTls to true for registry deployments.");
        var keyName = $"ConnectionStrings:{name}";
        var connection = AssignmentDatabase.ValidateConnectionString(settings[keyName], keyName, requireTls);
        var database = new MySqlConnectionStringBuilder(connection);
        if (database.Port is < 1 or > 65535)
            throw new InvalidOperationException($"Configure a valid port in {keyName}.");
        if (string.IsNullOrWhiteSpace(database.Password))
            throw new InvalidOperationException($"Configure a password in {keyName}.");
        return database;
    }
}
catch (InvalidOperationException error)
{
    Console.Error.WriteLine($"{errorPrefix}{service}: {error.Message}");
}
catch (Exception error) when (error is JsonException or KeyNotFoundException or ArgumentException)
{
    Console.Error.WriteLine($"{errorPrefix}{service}: Malformed configuration.");
}
return 1;

static bool ReadBoolean(IConfiguration settings, string key, bool fallback)
{
    var value = settings[key];
    if (value is null) return fallback;
    if (bool.TryParse(value, out var result)) return result;
    throw new InvalidOperationException($"{key} must be true or false.");
}

static void ValidateBindings(IConfiguration settings)
{
    var urls = settings["URLS"] ?? settings["DOTNET_URLS"] ?? settings["ASPNETCORE_URLS"];
    if (string.IsNullOrWhiteSpace(urls)) return;
    foreach (var url in urls.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
    {
        try
        {
            var address = BindingAddress.Parse(url);
            if (address.Scheme is ("http" or "https") && address.Port is >= 0 and <= 65535 &&
                string.IsNullOrEmpty(address.PathBase))
                continue;
        }
        catch (Exception error) when (error is FormatException or ArgumentException)
        {
            // Report the setting rather than the supplied binding.
        }
        throw new InvalidOperationException("Configure valid HTTP(S) listener addresses in ASPNETCORE_URLS.");
    }
}
