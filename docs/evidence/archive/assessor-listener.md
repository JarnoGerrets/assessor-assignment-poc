# Assessor listener

> Historical record. See the [evidence index](../README.md) for scope and reverification. [Baseline copy](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/assessor-listener.md).

AssessorListener consumes assessor-events on assignment-service. AssessorMessageHandler validates AssessorUpserted and AssessorQualificationUpserted. Certification affects the assessor across assessments. Qualification targets one assessor and assessment pair. The current HTTP flags decide eligibility. An absent pair alone is inconclusive.

See [shared settlement, recovery, migration and revalidation](phase-3.md), [targeted mutations](demo/mutations.md) and [isolated validation](https://github.com/JarnoGerrets/assessor-assignment-poc/blob/20fb6d2369aa18de3f083f29d12e77a2ec39fac5/docs/service-bus-setup.md). The [issue 20 results](assessor-listener-integration.md) describe the retired importer only.
