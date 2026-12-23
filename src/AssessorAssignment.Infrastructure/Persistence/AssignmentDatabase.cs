using Microsoft.EntityFrameworkCore;
using MySqlConnector;

namespace AssessorAssignment.Infrastructure.Persistence;

public static class AssignmentDatabase
{
    public static DbContextOptionsBuilder UseAssignmentDatabase(
        this DbContextOptionsBuilder options, string connectionString)
    {
        var settings = new MySqlConnectionStringBuilder(connectionString) { GuidFormat = MySqlGuidFormat.Char36 };
        return options.UseMySql(settings.ConnectionString, new MariaDbServerVersion(new Version(11, 4, 10)));
    }
}
