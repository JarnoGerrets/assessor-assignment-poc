# Repository-audit POC-44

De basis is `da9bbbd35079fe1bfd060822c11ea267089e650a`. De merge-commits van #100 tot en met #106 zijn voorouders van deze revisie. De drie oorspronkelijke CI-jobs slaagden. [Opdracht en acceptatiecriteria](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/107) · [CI op de basisrevisie](https://github.com/JarnoGerrets/assessor-assignment-poc/actions/runs/52597876105)

## Inventarisatie en besluit

De inventarisatie begon met alle 580 Git-blobs, inclusief verborgen bestanden. De controle combineerde pad- en symboolverwijzingen, project- en pakketgrafen, JSON-manifesten, build- en testuitvoer, documentatielinks, blob-ID’s en beeldvergelijking. Bij de beoordeling telden ook SDK-conventies, DI-resolutie, minimale endpoints, SignalR-methoden op naam, EF-modelconfiguratie en migraties, serialisatie, dynamische browserimports, CSS-klassen uit templates, Compose en workflow-aanroepen. Historische instructies en meetrapporten zijn tegen hun eigen fase beoordeeld.

| Onderdeel en oorspronkelijke functie | Actueel gebruik en afhankelijkheden | Classificatie, risico en validatie |
| --- | --- | --- |
| `docs/.gitkeep`, `infrastructure/.gitkeep` hielden lege mappen in Git | Beide mappen bevatten inmiddels gevolgde inhoud. Herstel, CI, setup en documentatie verwijzen naar de inhoud. | **Verwijderen**, laag risico. Git-paden en drie Compose-configuraties gecontroleerd. |
| `.gitignore` schermt ontwikkeloutput af | Patrooncontrole voor `.env`, `.artifacts`, `bin`, `obj`, testresultaten, Node en Python. SQLite-back-ups kunnen ook de extensie `.sqlite` of `.sqlite3` en een sidecar krijgen. | **Behouden** en gericht aanvullen. `git check-ignore` gecontroleerd op lokale output en op zichtbaarheid van `.env.example`, lockfile, fixtures en `wwwroot`. |
| `Persistence\\Migration\\` als IDE-map in het infrastructuurproject | De werkelijke EF-migraties, designers en snapshot staan onder `Persistence/Migrations`. De lege SDK-map draagt geen bestanden bij aan compilatie. | **Verwijderen**, laag risico. Release-build en migratie via geïsoleerde databases. |
| `mocks/AssessmentConsumer/appsettings.Development.json` stelde logniveaus voor Development in | Bevatte dezelfde waarden als `appsettings.json`, dat de host in beide omgevingen laadt. Omgevingsvariabelen en CLI-argumenten blijven de configuratie overschrijven. | **Samenvoegen** onder de bestaande basisconfiguratie. Release-build, consumer-tests en live publicatie, verwerking en feedback. |
| `DatasetIntegrityTests.Dataset_ContainsCompletedAndScheduledSessions` borgt datasetsamenstelling | De xUnit-analyzer rapporteerde xUnit2031 voor de gefilterde `Assert.Single`. | **Behouden** met de predicate-overload. Dezelfde selectie moet precies één resultaat opleveren. Nulmeting één waarschuwing, opgeschoonde Release-build nul. |
| Doorvoerexports in `moments.js` en `results.js` | `assignment-status.js` bepaalt beide sets labels. De doorvoer werd alleen gebruikt door `assign.js` en twee tests. | **Verwijderen** en de drie afnemers rechtstreeks laten importeren. Zelfde labels, assertions en rendering. Node en Chromium op 1366 × 768, 1536 × 864 en 1920 × 1080. |
| `transfer-retry-not-allowed-request.json` was de requestbody bij HTTP 409 | Exact gelijk aan `transfer-retry-request.json`. De scenario's gebruiken dezelfde body met een verschillende verwachte respons. Preview, voorbeeldadapter en getypeerde tests lezen het scenariomanifest. | **Samenvoegen** door beide scenario’s aan de gedeelde body te koppelen. Alle 57 exchanges en beide responsefixtures blijven te valideren. |
| `poc20-before-s05-1920.png` documenteerde S05 vóór POC-20 | Binaire en visuele kopie van `poc18-after-s05-1920.png`. Hetzelfde beeld is na POC-18 en vóór POC-20 als bewijs gebruikt. | **Samenvoegen** door beide contexten naar het POC-18-bestand te laten verwijzen. Interne link bijgewerkt en op beide verwijderde duplicaatnamen gezocht in GitHub-beschrijvingen en reacties. |
| `AssessorAssignment.Domain.csproj` en `AssessorAssignment.Contracts.csproj` | Exact dezelfde projecttekst, afzonderlijke assembly-identiteiten en inhoud. Domein gebruikt door writers en mappers. Contracten gebruikt door bronnen, Service Bus, de consumer en fixtures. | **Behouden**. Samenvoegen zou assembly- en projectgrenzen wijzigen. |
| Bronopslag, oude importketen, SQLite-runtime en `AssignmentWriteGate` | De actieve API leest HTTP-bronfeiten. Listeners lezen de huidige bronstand na gerichte events. MariaDB bewaart assignments, revisies, audit, outbox en feedback. Oude opslag en gate komen terug in faseverslagen. De huidige vertraagde-events-, outbox- en concurrency-afhandeling wordt aangeroepen. | **Behouden** voor actieve keten en beschreven architectuurgeschiedenis. Historische verwijzingen hebben bewijskracht. |
| API- en contracttypes, service-registraties, OpenAPI, demo-instellingen en `.http` | Endpoints bepalen routes en responsevelden. Configuratie wordt gebonden op sleutel. De .NET-host activeert workers en SignalR. OpenAPI wordt in Development aangeboden. Het `.http`-bestand is handmatige endpointdocumentatie. | **Behouden**. Afnemers, headers en JSON-velden zijn onderdeel van de bestaande contracten. |
| `tools/SqliteImport`, `backup_sqlite.py`, EF-designpakket, migraties, `LegacyImportTests` | Back-up leest de oude bron read-only. Importer controleert en kopieert naar een leeg MariaDB-opslagschema. Tests dekken import en rollback. SQLite komt mee in de testgrafiek en de importer. De applicatiegrafiek gebruikt MariaDB. | **Behouden**. Verwijdering zou bestaande import en herstel of EF-ontwerptools raken. Back-up en leescontrole op een nieuw bestand uitgevoerd. |
| Eigen JavaScript, vijf CSS-bestanden, twee frontendafbeeldingen en SignalR-distributie | Imports en dynamische templates lopen vanaf `index.html`. Statusklassen, detailsdialoog, filters, lege schermen, foutweergave en aanwezigheid zijn toestandafhankelijk. `#toewijzingen` ondersteunt bestaande deeplinks. De distributie en licentie worden lokaal geleverd. | **Behouden**. CSS-verwijzingen nagegaan in eigen JS, HTML en browserproeven. Alle schermen S01–S08 blijven op dezelfde stijlen en routes werken. |
| `tools/validate_phase2.py`, `preview_frontend.py`, `check_http_examples.py`, PowerShell-contractvalidatie en browsertesthulpmiddelen | CI voert de HTTP-keten met restart uit. Andere Python-scripts importeren de helpers uit `validate_phase2.py`. Preview levert statische middelen en fixtures. De Python-runner start vier browsermodules en negatieve controles. Live tests importeren aanvullende scenario’s op aanvraag. | **Behouden**. Hernoemen levert weinig op tegenover wijzigingen in CI, Python-imports en bestaande demo- en fase-instructies. |
| `setup.ps1`, `global.json`, solution, Compose, SQL-grants en launch profiles | De setup gebruikt de stabiele SDK en start MariaDB, broker en testdatabase. Alle tien projecten hebben een runtime-, test- of importfunctie. Compose en lancering leveren vaste ontwikkelprofielen. | **Behouden**. Voor een tweede lokale setup moeten de vaste brokerpoorten en containernamen worden omgeleid. Zie de geïsoleerde validatie hieronder. |
| `docs/examples`, faseverslagen, `phase-5-measurements.csv`, demo’s en afbeeldingen | Runtimevoorbeeldadapter, preview en validators gebruiken de voorbeelddata. Fase 2–5, contractvoorbeelden, diagrammen en demo-opnamen tonen eerdere keuzes, prestaties en scherm- of fouttoestanden. | **Behouden**. Alle PNG’s hebben een vindbare referentie. Van 39 kandidaatparen met dezelfde afmetingen zijn de kleine pixelverschillen of het exact gelijke beeld visueel bekeken. Vrijwel gelijke paren tonen andere context, toestand, viewportresultaat of fase. |
| Oude targetbranches in `ci.yml`, `coverlet.collector` en vaste namen in de dev-Compose | Branchfilters houden CI voor oudere PR-doelen beschikbaar. Coverlet levert een optionele testcollector. Gebruikers kunnen op de ontwikkelnamen en -poorten rekenen. | **Nadere beoordeling nodig** bij #109. Verwijdering kan bestaande PR-checks, lokale coverage of lokale instructies raken. |

Er zijn vijf bestanden verwijderd. Twee daarvan zijn duplicaten waarvan de functie onder bestaande paden blijft bestaan. Er zijn geen bestanden verplaatst of hernoemd en geen historische bestanden gearchiveerd. Geen van de directe pakketreferenties bleek aantoonbaar overbodig.

## Dependencies en nulmeting

Directe dependencies per project, met de opgeloste versie op de basis. De revisies gebruikten dezelfde pakketgrafiek. Zie ook de Compose-afbeeldingen in `infrastructure/` en de apart gepinde Chromium-image in de CI-workflow.

| Project | Directe externe dependencies |
| --- | --- |
| API | Microsoft.AspNetCore.OpenApi 10.0.16, Microsoft.EntityFrameworkCore.Design 10.0.16, gebundelde SignalR-browserclient 10.0.0 |
| Infrastructure | Azure.Messaging.ServiceBus 7.21.0, Microsoft.Extensions.Hosting.Abstractions 10.0.16, Microting.EntityFrameworkCore.MySql 10.0.16 |
| Domain, Contracts, SimulationData | Geen |
| StudentPublisher en AssessorPublisher, per project | Azure.Messaging.ServiceBus 7.21.0, Microsoft.AspNetCore.OpenApi 10.0.16 |
| AssessmentConsumer | Azure.Messaging.ServiceBus 7.21.0 |
| SqliteImport | Microsoft.Data.Sqlite 10.0.16 |
| .NET-tests | Microsoft.AspNetCore.TestHost 10.0.16, Microsoft.NET.Test.Sdk 17.14.1, xunit 2.9.3, xunit.runner.visualstudio 3.1.4, coverlet.collector 6.0.4 |
| Tools | Playwright Core 1.58.2 in het npm-lockbestand, Azure.Messaging.ServiceBus 7.21.0 in de file-based SDK-probe |

Gebruik `git ls-tree -r -l -z <revisie>`. Tel records met type `blob` en sommeer de `objectsize` per pad, ook wanneer twee paden dezelfde blob delen. Groepeer hoofdmappen op het segment vóór de eerste slash. Exacte duplicaten groeperen op object-ID. Voor visuele vergelijking zijn RGB-versies op 96 × 54 vergeleken binnen gelijke oorspronkelijke afmetingen en zijn paren met gemiddeld minder dan 1 kanaalniveau verschil visueel nagekeken. Gebruik `dotnet list AssessorAssignment.sln package --include-transitive` voor de pakketten. De PR-beschrijving vergelijkt de exacte basis- en PR-revisies, inclusief dit rapport.

| Hoofdmap | Bestanden voor | Ongecomprimeerde bytes voor |
| --- | ---: | ---: |
| Root | 6 | 69.625 |
| .github | 1 | 3.838 |
| docs | 270 | 22.997.460 |
| infrastructure | 8 | 11.409 |
| mocks | 29 | 45.439 |
| src | 180 | 611.660 |
| tests | 55 | 454.664 |
| tools | 31 | 490.558 |
| **Totaal** | **580** | **24.684.653** |

Basisindeling per type omvat 200 C#-bestanden, 55 JavaScript-bestanden (`.js` en `.mjs`), 5 CSS-bestanden, 9 Python-bestanden, 3 PowerShell-bestanden, 29 documentatiebestanden (`.md`, `.mmd`, `.csv`), 177 PNG’s en 31 project- of configuratiebestanden. Die laatste groep omvat solution, project-, JSON-, XML-, YAML-, props-, targets- en example-bestanden, plus de Git-configbestanden, met uitzondering van JSON-fixtures in `docs/examples/`. Voor backend telt `src/` en `mocks/` zonder `wwwroot/`, voor frontend telt `wwwroot/`, en voor tests telt `tests/`. Scripts zijn `.mjs`, `.py`, `.ps1` of `.sh` buiten die twee laatste mappen.

De basis had 355 geslaagde .NET-tests (235 API, 34 Sources, 25 Domain, 22 Infrastructure, 15 Simulation, 13 Contracts, 6 Consumer, 5 Messaging) en 84 geslaagde Node-tests. Compiler en analyzers meldden samen één waarschuwing. JSON-validatie telde 65 bestanden en 57 exchanges. Alle vier Chromium-previewsets en de negatieve controles slaagden, evenals live HTTP met databaseherstart en de Service Bus-keten.

## Regressie en reproduceerbaarheid

De code- en fixturewijzigingen staan in `8057a8222a82b0d8813f74143bc7ef796ec6f426`. De PR beschrijft de uitkomsten van de volledige lokale run en de CI op de exacte PR-revisie. De lokale omgeving gebruikte Windows, .NET SDK 10.0.405, Python 3.13.9, Node 24.14.1, Chromium 145.0.7632.6 en Docker Compose 5.8.1.

| Controle | Commando en vastgesteld resultaat |
| --- | --- |
| Release | `dotnet restore`, daarna `dotnet build -c Release --no-restore -t:Rebuild -m:2`. Build geslaagd met nul fouten en nul waarschuwingen. |
| .NET en migratie | `dotnet test -c Release --no-build --logger "trx;LogFileName=poc44.trx"` tegen de test-Compose. De TRX-registratie bevestigt 355 geslaagde tests, inclusief 22 infrastructuurtests. |
| HTTP-contract | `./tools/Validate-HttpContract.ps1` controleert JSON met de Python-validator en draait de vier getypeerde tests. Alle vier geslaagd, 64 JSON-bestanden en 57 exchanges. |
| Frontend | `node --test tests/frontend/*.test.mjs`, 84 geslaagd. `npm ci --prefix tools --ignore-scripts --no-audit --no-fund` gevolgd door `python tools/run_browser_tests.py`, vier suites en alle negatieve controles geslaagd. Preview valideert Example mode. |
| Compose | `docker compose -p poc44-check -f <bestand> config --quiet` voor de drie Compose-bestanden met tijdelijke testvariabelen. Alle drie geslaagd. |
| Live HTTP | `python tools/validate_phase2.py --restart-test-database` tegen een eigen Compose-project en poort. Geslaagd met 29 van 29 geldige toewijzingen en consistente audit, revisies en outbox over de herstart. |
| Full integration | `python -u tools/validate_events.py` met een eigen broker, testdatabase en tijdelijke schema’s, volgens de [Service Bus-instructies](service-bus-setup.md). Op Windows herstelde `dotnet run --no-cache --file tools/BusProbe.cs -- check` een incidenteel ontbrekende assembly in de SDK-cache. |
| Setup | `./setup.ps1` vanuit een tweede, schone werkmap. Een tijdelijke Compose-override gaf de dev-broker en SQL Server unieke namen en poorten en stuurde de healthcheck naar de aparte broker. MariaDB draaide op vrije poorten met eigen volumes. De al lokaal vastgelegde licentieacceptatie was beschikbaar. |
| SQLite-back-up | `python tools/backup_sqlite.py <tijdelijke-bron.sqlite3> <tijdelijke-kopie.sqlite3>`. Kopie leesbaar, bronbytes gelijk, bestaande kopie beschermd tegen overschrijven. |
| Links en Git | Interne Markdown-doelen en ankers gecontroleerd tegen gevolgde paden, inclusief beide links naar de gedeelde bestanden. `git diff --check <basis>`, `git ls-files -ci --exclude-standard` en `git check-ignore -v --no-index <pad>`. |

## Aandachtspunten voor oplevering

- POC-45 (#108) kan actuele installatie- en demo-instructies centraliseren en faseverslagen met eigen revisie en meetcontext labelen. Voorbeelden met runtimegebruik horen herkenbaar bij de contracten. Eerdere aantallen en waarschuwingen in faseverslagen zijn tijdgebonden bewijs. [POC-45](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/108)
- POC-46 (#109) kan de eerste installatie op een eigen Windows-host nogmaals nalopen, inclusief licentieprompt en voorwaarde van vrije poorten. Beoordeel behoud van CI-targets voor historische branches en leg de uiteindelijke browser-, broker- en SDK-versies vast. Automatische checks vervangen de formele demonstratieacceptatie niet. [POC-46](https://github.com/JarnoGerrets/assessor-assignment-poc/issues/109)
