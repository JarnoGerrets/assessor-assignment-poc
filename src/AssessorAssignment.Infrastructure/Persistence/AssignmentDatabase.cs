using Microsoft.EntityFrameworkCore;
using MySqlConnector;

namespace AssessorAssignment.Infrastructure.Persistence;

public static class AssignmentDatabase
{
    public static string ValidateConnectionString(string? value, string key, bool requireTls)
    {
        if (string.IsNullOrWhiteSpace(value))
            throw new InvalidOperationException($"{key} is required.");

        MySqlConnectionStringBuilder settings;
        try
        {
            settings = new MySqlConnectionStringBuilder(value);
        }
        catch (Exception error) when (error is ArgumentException or FormatException or OverflowException)
        {
            throw new InvalidOperationException($"{key} is not a valid MariaDB connection string.");
        }

        if (string.IsNullOrWhiteSpace(settings.Server) || string.IsNullOrWhiteSpace(settings.Database)
            || string.IsNullOrWhiteSpace(settings.UserID))
            throw new InvalidOperationException($"{key} requires a server, database and user.");

        if (requireTls)
        {
            if (settings.ShouldSerialize("SSL Mode") && settings.SslMode != MySqlSslMode.VerifyFull)
                throw new InvalidOperationException($"{key} requires SslMode=VerifyFull.");
            if (settings.DeferCertificateValidation)
                throw new InvalidOperationException($"{key} requires DeferCertificateValidation=false.");
            settings.SslMode = MySqlSslMode.VerifyFull;
        }

        return settings.ConnectionString;
    }

    public static DbContextOptionsBuilder UseAssignmentDatabase(
        this DbContextOptionsBuilder options, string connectionString)
    {
        var settings = new MySqlConnectionStringBuilder(connectionString) { GuidFormat = MySqlGuidFormat.Char36 };
        return options.UseMySql(settings.ConnectionString, new MariaDbServerVersion(new Version(11, 4, 10)));
    }
}
