# Assessor listener

AssessorListener consumes assessor-events on assignment-service. AssessorMessageHandler validates AssessorUpserted and AssessorQualificationUpserted. Certification affects the assessor across assessments. Qualification targets one assessor and assessment pair. The current HTTP flags decide eligibility. An absent pair alone is inconclusive.

See [shared settlement, recovery, migration and revalidation](phase-3.md), [targeted mutations](demo/mutations.md) and [isolated validation](service-bus-setup.md). The [issue 20 results](assessor-listener-integration.md) describe the retired importer only.
