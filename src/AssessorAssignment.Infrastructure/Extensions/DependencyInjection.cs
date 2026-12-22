using AssessorAssignment.Domain.Services;
using AssessorAssignment.Infrastructure.Assignments;
using AssessorAssignment.Infrastructure.Persistence;
using AssessorAssignment.Infrastructure.Queries;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AssessorAssignment.Infrastructure.Extensions;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, string connectionString)
    {
        services.AddDbContext<AssignmentDbContext>(options =>
            options.UseSqlite(connectionString));

        services.AddScoped<SessionQueries>();
        services.AddScoped<ParticipationQueries>();
        services.AddScoped<CandidateQueries>();

        services.AddScoped<AssignmentEligibilityService>();
        services.AddScoped<AssignmentValidator>();
        services.AddSingleton<AssignmentWriteGate>();
        services.AddScoped<AssignmentWriter>();

        return services;
    }

    public static async Task InitializeDatabaseAsync(this IServiceProvider services)
    {
        await using var scope = services.CreateAsyncScope();

        var context = scope.ServiceProvider.GetRequiredService<AssignmentDbContext>();

        await context.Database.MigrateAsync();
    }
}
