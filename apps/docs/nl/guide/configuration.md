---
description: "Alle SnapOtter-omgevingsvariabelen met standaardwaarden. Configureer authenticatie, opslag, AI-modellen, analytics en meer."
i18n_source_hash: f3ba5485485e
i18n_provenance: human
i18n_output_hash: 579aed0e70ba
i18n_hash_version: 2
---

# Configuratie {#configuration}

Alle configuratie verloopt via omgevingsvariabelen. Elke variabele heeft een zinvolle standaardwaarde, dus SnapOtter werkt direct zonder dat u er een instelt.

## Omgevingsvariabelen {#environment-variables}

### Server {#server}

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `PORT` | `1349` | Poort waarop de server luistert. |
| `HOST` | `0.0.0.0` | IP-adres waarop de server luistert. Houd op een bridge-netwerk (de standaard voor `docker run` en Compose) `0.0.0.0` (of `::`) aan, anders werken gepubliceerde poorten niet meer. Bij een native installatie of een container op het hostnetwerk houdt `127.0.0.1` de API van het netwerk af; zet er een reverse proxy voor voor toegang op afstand. De [embedded-modus](#embedded-mode) werkt alleen met `0.0.0.0`, `::` of `127.0.0.1`, omdat de opstartcontrole ervan `127.0.0.1` aanroept. Met elk ander adres, `::1` inbegrepen, geldt de container nooit als gestart, en een latere crash stopt hem in plaats van de server opnieuw te starten. Alles wat geen IP-adres is, `localhost` inbegrepen, stopt de server bij het opstarten. |
| `BASE_PATH` | (leeg) | Openbaar implementatiepad, bijvoorbeeld `/snapotter`. Leeg of `/` serveert op de hoofdmap van het domein. Wordt tijdens runtime toegepast; er is geen nieuwe image-build nodig. |
| `RATE_LIMIT_PER_MIN` | `1000` | Maximaal aantal verzoeken per minuut per IP. Stel in op 0 om rate limiting uit te schakelen. |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | Maximaal aantal verzoeken per minuut per IP naar de beheerendpoints voor API-sleutels (weergeven, aanmaken, intrekken). Sleutels die voor toolaanroepen worden gebruikt, worden niet beïnvloed. Stel in op `0` voor geen limiet. |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | Maximaal aantal batchverzoeken per minuut per IP naar `/api/v1/tools/{section}/{toolId}/batch`. Een batch bevat veel bestanden en heeft daarom een eigen limiet. Stel in op `0` voor geen limiet. |
| `CORS_ORIGIN` | (leeg) | Kommagescheiden toegestane origins voor CORS, of leeg voor alleen dezelfde origin. |
| `LOG_LEVEL` | `info` | Uitgebreidheid van de logging. Een van: `fatal`, `error`, `warn`, `info`, `debug`, `trace`. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Welke peers het client-IP mogen instellen via `X-Forwarded-For`. De standaardinstelling vertrouwt alleen een peer in een privénetwerk, zodat een reverse proxy op een Docker-netwerk of LAN wordt vertrouwd en een vervalste header van een publieke client niet. Stel `true` alleen in als er een proxy onder uw beheer op een openbaar adres voor staat. |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | Stel `off` in om een nieuwe instantie te starten met "Anonymous Product Analytics" uitgeschakeld, zodat die vanaf de eerste start niets verstuurt. Het vult de instelling alleen in zolang niemand er een waarde voor heeft gekozen. Zodra de instelling is opgeslagen, door een beheerder of door deze variabele, heeft het wijzigen van de variabele geen effect; een beheerder kan analytics nog steeds inschakelen onder Settings > System > Privacy. |

### Authenticatie {#authentication}

De booleans hieronder accepteren alleen `true` en `false`, behalve `AUTH_ENABLED`, dat ook `optional`, `sso` accepteert. Al het andere, `1` of `yes` of `on`, mislukt bij de validatie en de server stopt voordat hij gaat luisteren.

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `AUTH_ENABLED` | `true` | Vereis een login. Stel in op `false` om zonder accounts te draaien. De bezoeker draait dan als de geconfigureerde anonieme rol, standaard admin, dus beperk die standaard tot een vertrouwd netwerk. Stel in op `optional` om de app zonder login open te houden terwijl een login-item in de bovenbalk een beheerder nog laat in- en uitloggen. Combineer het met een beperkte `ANONYMOUS_ROLE`, zoals user, zodat anonieme bezoekers geen instantie-instellingen kunnen wijzigen.  Zet op `sso` om lokale wachtwoordaanmelding uit te schakelen en de aanmeldpagina direct naar de geconfigureerde OIDC- of SAML-provider te sturen; hiervoor moet `OIDC_ENABLED` of `SAML_ENABLED` true zijn, en de tijdelijke noodtoegangsvariabele hieronder is de enige weg terug als de provider uitvalt. |
| `SSO_BREAK_GLASS_UNTIL` | (leeg) | Herstelvenster voor `AUTH_ENABLED=sso`. Zet het op een toekomstige ISO 8601-tijdstempel met tijdzone, zoals `2026-12-31T18:00:00Z`, zodat beheerdersaccounts tot dat moment met een lokaal wachtwoord kunnen aanmelden op `/login?local=1`. Accounts zonder beheerdersrol blijven geblokkeerd. Het venster verloopt vanzelf, vereist een herstart om te wijzigen en logt een waarschuwing bij het opstarten en bij elk gebruik, zodat het geen stille permanente omzeiling kan worden. Laat het leeg zodra de provider werkt. |
| `ANONYMOUS_ROLE` | `admin` | Rol die de synthetische anonieme gebruiker krijgt terwijl authenticatie uit staat. De standaard `admin` behoudt volledige toegang voor elk verzoek, het historische gedrag. Een beperkte rol zoals `user` kan tools uitvoeren, maar kan geen instantie-instellingen wijzigen of gebruikers beheren. Een no-login-instantie is één gedeelde gebruiker, dus de gedeelde bestandsbibliotheek, opgeslagen pipelines, planningen, API-sleutels, taakgeschiedenis en taakannulering worden achtergehouden. Voorkeuren blijven één gedeelde rij. Wie opgeslagen pipelines, planningen, API-sleutels, taakgeschiedenis of taakannulering nodig heeft, moet authenticatie inschakelen. De rol moet bestaan en `tools:use` en `files:own` behouden, anders kunnen bezoekers niets uitvoeren. |
| `DEFAULT_USERNAME` | `admin` | Gebruikersnaam voor het eerste beheerdersaccount. Wordt alleen bij de eerste start gebruikt. |
| `DEFAULT_PASSWORD` | `admin` | Wachtwoord voor het eerste beheerdersaccount. Wijzig dit na de eerste login. |
| `MAX_USERS` | `0` (onbeperkt) | Maximaal aantal geregistreerde gebruikersaccounts. Stel in op 0 voor onbeperkt. |
| `SESSION_DURATION_HOURS` | `168` | Levensduur van een loginsessie in uren (standaard 7 dagen). |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | Stel in op `true` om de verplichte wachtwoordwijziging bij de eerste login over te slaan. |
| `LOGIN_ATTEMPT_LIMIT` | `30` | Maximaal aantal loginverzoeken per minuut per IP. Verdere pogingen krijgen een `429` tot de minuut voorbij is. Herhaalde mislukkingen voor één gebruikersnaam bereiken meestal eerst `LOGIN_THROTTLE_MAX_FAILURES`. Een beheerder kan dit overschrijven onder Settings > System. Stel in op `0` voor geen limiet. Een build vanuit de broncode begint op 10. |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | Aantal mislukte wachtwoordlogins dat één gebruikersnaam mag hebben binnen `LOGIN_THROTTLE_WINDOW_S` voordat verdere pogingen voor die naam een `429` krijgen, vanaf welk IP ook. Ze worden weer doorgelaten naarmate de oudste mislukkingen uit het venster verdwijnen. Stel in op 0 om de beperking uit te schakelen. |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | Lengte van dat venster, in seconden. Moet minimaal 1 zijn; de server weigert te starten bij 0. |

### Opslag {#storage}

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` of `s3`. S3 en MinIO vereisen een licentie met de functie s3_storage plus de onderstaande `S3_*`-variabelen. |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | PostgreSQL-verbindingsreeks, en de verbinding waarop elk verzoek wordt afgehandeld. Vanaf 2.3.0 geldt: stel ook `DATABASE_MIGRATION_URL` in en dit wordt de runtimerol met minimale rechten, die alleen DML heeft op de tabellen van de app en niets anders. De Compose-stack wijst het naar de service `postgres`; laat het ongedefinieerd zodat PostgreSQL in de container start; `REDIS_URL` bepaalt Redis apart. Om via een unix-socket te verbinden, noemt u de socketmap in `host`, zoals in `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`, en mount u die map in de container. |
| `DATABASE_MIGRATION_URL` | (leeg) | Bevoorrechte verbinding, alleen tijdens het opstarten gebruikt om migraties uit te voeren en de runtimerol rechten te geven, en gesloten vóór het eerste verzoek. Laat u dit leeg, dan draait SnapOtter met één rol, waarbij `DATABASE_URL` beide taken uitvoert. Zie [Rollen met minimale rechten](/nl/guide/database#least-privilege-roles). |
| `REDIS_URL` | `redis://localhost:6379` | Redis-verbindingsreeks (gebruikt voor BullMQ-jobwachtrijen). Compose wijst dit naar de service `redis`. Gebruik voor een unix-socket `unix:///run/redis/redis.sock?db=5` (voeg `&password=...` toe als Redis er een nodig heeft) en mount de socket in de container. |
| `WORKSPACE_PATH` | `./tmp/workspace` | Map voor tijdelijke bestanden tijdens de verwerking. Wordt automatisch opgeruimd. De image stelt `/tmp/workspace` in. |
| `FILES_STORAGE_PATH` | `./data/files` | Map voor permanente gebruikersbestanden (geüploade afbeeldingen, opgeslagen resultaten). De image stelt `/data/files` in. |
| `MAX_STORAGE_PER_USER_MB` | `5000` | Limiet in megabytes op wat elke gebruiker in de bestandenbibliotheek bewaart. Een opslagactie die de limiet zou overschrijden, wordt geweigerd met het gebruikte aantal en de limiet. Een quotum dat op de gebruiker is ingesteld, heeft voorrang. Stel in op 0 voor onbeperkt. |

### S3-objectopslag {#s3-object-storage}

Wordt alleen gelezen wanneer `STORAGE_MODE=s3`. Ontbreekt een van de drie verplichte variabelen, dan mislukt het opstarten met de naam van de variabele die u hebt weggelaten.

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `S3_BUCKET` | (leeg) | Bucket met uploads en uitvoer. Verplicht. |
| `S3_ACCESS_KEY_ID` | (leeg) | Toegangssleutel. Verplicht. In de container kunt u deze in plaats daarvan mounten via `S3_ACCESS_KEY_ID_FILE`. |
| `S3_SECRET_ACCESS_KEY` | (leeg) | Geheime sleutel. Verplicht. Zelfde bestandsconventie: `S3_SECRET_ACCESS_KEY_FILE`. |
| `S3_REGION` | `us-east-1` | Regio van de bucket. |
| `S3_ENDPOINT` | (leeg) | Aangepast eindpunt voor MinIO, R2, Backblaze en andere S3-compatibele opslag. Leeg betekent AWS. |
| `S3_FORCE_PATH_STYLE` | `false` | Stel in op `true` voor MinIO en al het andere dat `endpoint/bucket/key` wil in plaats van virtual-host-adressering. |
| `S3_PREFIX` | (leeg) | Sleutelvoorvoegsel, zodat één bucket meerdere instanties kan bevatten. |

### Versleuteling in rust {#encryption-at-rest}

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | (leeg) | 64 hexadecimale tekens (32 bytes). Versleutelt gevoelige instellingen die in de database zijn opgeslagen. Alles wat geen 64 hexadecimale tekens is, wordt bij het opstarten geweigerd. |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | (leeg) | De sleutel waarvan u afstapt, in hetzelfde formaat. Stel beide in tijdens een rotatie zodat bestaande rijen nog kunnen worden ontsleuteld, en verwijder deze daarna. |

### Embedded-modus {#embedded-mode}

Start u de image zonder `DATABASE_URL` en zonder `REDIS_URL`, dan start hij binnen de container zijn eigen PostgreSQL 17 en Redis, gebonden aan loopback, met alle gegevens op het volume `/data`. Elke service volgt zijn eigen variabele: wijs `DATABASE_URL` naar een beheerde PostgreSQL en laat `REDIS_URL` ongedefinieerd om alleen Redis in de container te houden, of andersom. Dat is de vorm die een platform met SMB-volumes nodig heeft, zoals Azure Container Apps, waar PostgreSQL zijn datamap niet kwijt kan maar Redis die beperking niet heeft; de boot weigert een datamap op SMB/CIFS met een fout die `DATABASE_URL` noemt. Dit herstelt de ervaring met één enkel `docker run`-commando voor snel starten, homelab en upgrades vanaf 1.x. Het is een gemaksroute, geen productie-implementatie: draai voor productie de Compose-stack met drie containers en aparte PostgreSQL en Redis. De embedded-modus vereist dat de container als root draait en is niet compatibel met runtimes met willekeurige UID (OpenShift, Kubernetes `runAsNonRoot`); gebruik daar Compose.

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `EMBEDDED` | `auto` | Start de database in de container waarvan de URL niet is ingesteld: zonder beide draaien beide, met één ingesteld blijft de andere service hier. Stel in op `0` om uit te schakelen (de app stopt dan direct als er geen externe `DATABASE_URL`/`REDIS_URL` is ingesteld, in plaats van stilzwijgend een database in de container te starten). |
| `REDIS_MAXMEMORY` | `512mb` | Geheugenlimiet voor de embedded Redis (alleen embedded-modus). Verlaag deze op hosts met weinig geheugen, zoals een Raspberry Pi. |
| `EMBEDDED_PG_PORT` | `5432` | Loopbackpoort voor de embedded PostgreSQL (alleen embedded-modus). Wijzig deze alleen als de container een netwerk deelt waarop 5432 al bezet is, zoals bij `--network host`. De poort moet verschillen van `EMBEDDED_REDIS_PORT` en boven 1023 liggen, omdat PostgreSQL draait als onbevoorrechte gebruiker die op het hostnetwerk geen bevoorrechte poort kan binden. |
| `EMBEDDED_REDIS_PORT` | `6379` | Hetzelfde, voor de embedded Redis, die ook als onbevoorrechte gebruiker draait. |
| `EMBEDDED_DB_PASSWORDS` | (leeg) | Stel in op `1` om bij de volgende start willekeurige wachtwoorden te genereren voor de rollen van de embedded PostgreSQL en voor Redis, bewaard in `/data/.embedded-db-secrets`. TCP-logins hebben ze daarna nodig. Op een volume dat voor het eerst door 2.3.0 of later is aangemaakt, kan de PostgreSQL-superuser helemaal niet via TCP inloggen; op een ouder volume is de database-eigenaar de superuser, en is het wachtwoord daarvan wat hem beschermt. Gebruik dit telkens wanneer andere programma's het netwerk van de container delen, zoals bij `--network host`. Het blijft aan voor dat volume: de wachtwoorden worden bij elke start gebruikt, ook als u deze variabele verwijdert, en het verwijderen van `/data/.embedded-db-secrets` levert u alleen nieuwe op, of een start die mislukt als de variabele niet is ingesteld. Als de container niet start omdat een van die bestanden beschadigd is, verwijdert u dat bestand met `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` en start u de container opnieuw; de volgende start maakt een nieuw bestand aan. De variabele accepteert `1`, `0` of leeg, en elke andere waarde stopt het opstarten. |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | Aantal seconden dat het opstarten wacht tot de embedded Redis antwoordt op `PING` voordat het opgeeft. Bij een time-out stopt de container en logt hij waarom, in plaats van te blijven hangen. Hele seconden van 1 tot 999999; er is geen onbeperkte waarde, omdat eindeloos wachten juist de storing is die deze grens moet voorkomen. Verhoog dit alleen als een trage host de grens bereikt. |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | Hetzelfde, voor de embedded PostgreSQL. De klok start nadat `initdb` bij de eerste start klaar is, dus hij dekt het starten van de server en het herstel na een crash, niet het aanmaken van de database zelf. |

Upgraden vanaf 1.x: plaats uw oude `snapotter.db` op `/data/snapotter.db` in het volume en de embedded-modus importeert het bij de eerste start in de embedded PostgreSQL. De import wordt één keer uitgevoerd; latere starts slaan hem over.

Opmerking over telemetrie: de embedded-modus erft de analytics-standaard van de image, net als elke andere configuratie. De gepubliceerde image wordt geleverd met analytics ingeschakeld; bouw met `--build-arg SNAPOTTER_ANALYTICS=off`, stel `SNAPOTTER_ANALYTICS_DEFAULT=off` in vóór de eerste start, of gebruik de opt-out voor beheerders in de app om het uit te schakelen.

### Verwerkingslimieten {#processing-limits}

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0` (onbeperkt) | Maximale bestandsgrootte per upload in megabytes. Stel in op 0 voor onbeperkt. De gepubliceerde image levert `0`; een build vanuit de broncode begint op 100. |
| `MAX_BATCH_SIZE` | `0` (onbeperkt) | Maximaal aantal bestanden in één batchverzoek. Stel in op 0 voor onbeperkt. De gepubliceerde image levert `0`; een build vanuit de broncode begint op 100. |
| `MAX_URLS_PER_REQUEST` | `50` | Maximaal aantal URL's dat één URL-importverzoek (`/api/v1/fetch-urls`) mag ophalen. Een verzoek erboven krijgt een `400` die de limiet noemt. Stel in op 0 voor onbeperkt. |
| `AUDIT_LOG_MAX_LIMIT` | `100` | De grootste pagina die `GET /api/v1/audit-log` accepteert. Een verzoek daarboven krijgt een `400` die de limiet noemt. Verhoog hem voor een buldexport, of zet hem op 0 voor geen limiet. |
| `CONCURRENT_JOBS` | `0` (automatisch) | Aantal batchjobs dat parallel draait. Stel in op 0 om automatisch te bepalen op basis van de beschikbare CPU-kernen. |
| `MAX_MEGAPIXELS` | `0` (geen limiet van de app) | Maximaal toegestane afbeeldingsresolutie in megapixels. Stel in op 0 om de eigen limiet van SnapOtter te verwijderen. De afbeeldingsdecoder weigert nog steeds alles boven ongeveer 268 MP (16383 x 16383 pixels), dus een waarde boven 268 heeft geen extra effect. |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | Grootste afbeelding, in pixels, die beeld-OCR accepteert. Een grotere upload krijgt een `400` voordat de taak in de wachtrij komt, en de fout noemt de limiet en de afbeeldingsafmetingen. Stel in op 0 om de OCR-specifieke limiet te verwijderen; de afbeeldingsdecoder weigert nog steeds alles boven ongeveer 268 MP. |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Grootste afbeelding of masker, in pixels, die Object Eraser accepteert voor inpainting. Een grotere upload krijgt een `400` met `IMAGE_TOO_LARGE` voordat de taak in de wachtrij komt, en een taak boven de limiet wordt door de worker geweigerd. Stel in op 0 om de inpainting-specifieke limiet te verwijderen; de afbeeldingsdecoder weigert nog steeds alles boven ongeveer 268 MP. |
| `MAX_OCR_PDF_PAGES` | `50` | Maximaal aantal pagina's dat een PDF-OCR-aanvraag mag selecteren. Een grotere selectie krijgt een `400` die de limiet noemt. Stel in op 0 voor geen paginalimiet; de uitvoerbyte-limiet en de taakdeadline blijven gelden. |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Maximaal aantal pagina's dat de PDF-editor opent of opslaat. Een groter document krijgt een `413`. Stel in op 0 voor geen paginalimiet. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Maximaal aantal bewerkingsobjecten (tekstvakken, annotaties, redacties enzovoort) dat één opslagactie van de PDF-editor mag bevatten. Stel in op 0 voor geen limiet. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Grootste bestand, in MB, dat u aan een PDF-editorsessie kunt toevoegen: een afbeelding, een in te voegen pdf of een bijlage. Certificaten voor ondertekening zijn altijd beperkt tot 100 KB. Stel in op 0 voor geen limiet. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Grootste bewerkingsdocument, in MB, dat één opslagactie van de PDF-editor mag versturen. Een groter document krijgt een `413`. Minimaal 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Maximaal aantal PDF-editorsessies dat één gebruiker tegelijk open kan houden. Een volgende sessie krijgt een `429` totdat er een is gesloten of verlopen. Bij uitgeschakelde authenticatie geldt de limiet voor iedereen samen. Stel in op 0 voor geen limiet. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Maximaal aantal bestanden (afbeeldingen, pdf's, bijlagen, certificaten) dat één PDF-editorsessie kan bevatten. Stel in op 0 voor geen limiet. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | Hoe lang een inactieve PDF-editorsessie haar geüploade kopie en toegevoegde bestanden bewaart. Elke actie in de editor verlengt dit. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Door dubbele punten gescheiden mappen waarin de PDF-editor naar zijn Noto-lettertypen zoekt. Een lettertype dat niet is geïnstalleerd valt terug op het dichtstbijzijnde standaardlettertype en de editor waarschuwt daarover. |
| `MAX_CPU_UPSCALE_MP` | `4` | Grootste invoer, in megapixels, die AI-upscaling accepteert op een host zonder GPU. De opgeschaalde uitvoer is ook beperkt tot 16 keer deze waarde (standaard 64 MP), dus een hoge schaalfactor verlaagt de invoerlimiet nog verder. Een grotere afbeelding wordt vóór het upscalen verkleind tot die past; als het resultaat dan niet groter zou zijn dan het origineel, wordt het verzoek in plaats daarvan geweigerd. Lanczos slaat de invoerlimiet over, maar niet de uitvoerlimiet. Stel in op 0 voor geen limiet, wat veel RAM vraagt: RealESRGAN bouwt intern altijd een 4x-buffer op. |
| `MAX_WORKSPACE_SIZE_GB` | `0` (onbeperkt) | Limiet in GB op de gezamenlijke grootte van uploads en opgeslagen resultaten in de werkruimte. Zodra die is overschreden, krijgen uploads en toolverzoeken een 503 totdat bestanden verlopen na `FILE_MAX_AGE_HOURS`. Stel in op 0 voor onbeperkt; lokale opslag weigert schrijfacties nog steeds met een 503 zodra de schijf minder dan 0,5 GB vrij heeft. De gepubliceerde image levert `0`; een build vanuit de broncode begint op 10. |
| `MAX_WORKER_THREADS` | `0` (automatisch) | Maximaal aantal workerthreads voor beeldverwerking. Stel in op 0 om automatisch te bepalen op basis van de beschikbare CPU-kernen. |
| `PROCESSING_TIMEOUT_S` | `0` (geen limiet) | Time-out voor elke aanroep van de Python-sidecar die de AI-tools uitvoert, in seconden. Stel in op 0 voor geen limiet. Het begrenst geen afbeeldings-, PDF- of mediajobs; dat doen `JOB_TIMEOUT_FAST_S` en `JOB_TIMEOUT_LONG_S`. |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Aantal seconden dat de Python-AI-sidecar en de nauwkeurige OCR-runtime inactief blijven voordat ze afsluiten en hun geheugen vrijgeven (ongeveer 1,3 GB en 0,7 GB zodra ze warm zijn). Het Python-proces voor documenttools gebruikt hetzelfde venster. Elk start opnieuw bij het volgende verzoek, dus de eerste aanroep na een afsluiting wegens inactiviteit betaalt de opstartkosten van de bibliotheken, enkele seconden. Stel in op 0 om ze actief te houden. De standaard komt overeen met `AI_SESSION_IDLE_TIMEOUT`, zodat geladen modellen niet eerder worden verwijderd dan die instelling aangeeft. Verhoogt u `AI_SESSION_IDLE_TIMEOUT`, verhoog dit dan mee. |
| `AI_SESSION_IDLE_TIMEOUT` | `0` (automatisch) | Aantal seconden dat een geladen AI-model na het laatste gebruik in de cache van de sidecar blijft. Automatisch is 600. Gelezen door de Python-sidecar, die ook alle gecachete modellen weggooit wanneer hij afsluit na `AI_SIDECAR_IDLE_TIMEOUT`. |
| `AI_SESSION_CACHE_BYTES` | `0` (automatisch) | Geheugenbudget voor gecachete AI-modellen, in bytes. Automatisch is 40% van het GPU-geheugen, en helemaal geen caching op een host met alleen CPU. Stel het in op een CPU-host om modellen in RAM te cachen; stel het in op 1 om caching uit te schakelen op een GPU-host. Gelezen door de Python-sidecar. |
| `MAX_AI_JOBS_PER_USER` | `5` | Aantal AI-jobs voor één bestand dat een gebruiker tegelijk in de wachtrij of in uitvoering mag hebben. Meer jobs krijgen een `429` totdat er een klaar is. De AI-pool voert één job tegelijk uit, dus zo kan één gebruiker hem niet bezetten. AI-runs voor batches en pipelines tellen niet mee. Stel in op 0 voor onbeperkt. |
| `JOB_TIMEOUT_FAST_S` | `120` | Deadline voor één job op de snelle pools (afbeeldings- en documenttools), in seconden. Een job die langer duurt, mislukt met een time-outfout. Stel in op 0 voor geen limiet. |
| `JOB_TIMEOUT_LONG_S` | `7200` | Deadline voor één job op de lange pools (AI- en mediatools, plus elke tool die als langlopend is gemarkeerd), in seconden. Stel in op 0 voor geen limiet. Balanced en Best PDF-OCR verlengen hun eigen deadline op basis van het aantal pagina's (2 en 5 minuten per pagina), tot 6 uur, dus voor een grote PDF hoeft u dit niet te verhogen. |
| `SYNC_WAIT_MS` | `8000` | Hoe lang een toolverzoek op zijn job wacht voordat de API stopt met wachten en `202` teruggeeft met een job-id om via SSE te volgen, in milliseconden. Het stopt de job niet. Stel in op 0 om op de job te wachten, hoe lang die ook duurt. |
| `MAX_PIPELINE_STEPS` | `20` | Maximaal aantal stappen in een pipeline. Stel in op 0 voor geen limiet. |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | Grootste uitvoer die een pipelinestap mag vragen, als breedte maal hoogte in pixels (standaard 8192 x 8192). Een stap waarvan de instellingen meer vragen, wordt geweigerd voordat de pipeline draait. Stel in op 0 voor geen limiet. |
| `MAX_CANVAS_PIXELS` | `0` (geen limiet) | Maximale canvasgrootte in pixels voor uitvoerafbeeldingen. Stel in op 0 voor geen limiet. |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Grootste uitvoer die de Resize-tool mag produceren, als breedte maal hoogte in pixels (standaard 8192 x 8192). Een grotere uitvoer krijgt een `400` die de limiet noemt. Stel in op 0 voor geen pixellimiet; het plafond van 16383 per zijde geldt nog steeds, dus 0 komt uit op ongeveer 268 MP. Een pipelinerun controleert ook `MAX_PIPELINE_STEP_PIXELS`, dus verhoog beide wanneer een stap meer vraagt. |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | Maximale breedte maal hoogte, in pixels, die de inhoudsbewuste formaatwijziging als invoer of uitvoer accepteert (standaard 25 MP). Een grotere invoer of doel krijgt een `400` die de ingestelde limiet noemt. Seam carving is veel duurder dan een gewone formaatwijziging, daarom ligt deze waarde onder `MAX_RESIZE_OUTPUT_PIXELS`. Zet op 0 voor geen pixellimiet; het plafond van 16383 per zijde en de 2x-vergrotingslimiet blijven gelden. |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | Seconden die per bronmegapixel aan de time-out van de inhoudsbewuste formaatwijziging worden toegevoegd, met een ondergrens van 120 s. De time-outmelding noemt de megapixels van de afbeelding, het resulterende budget en deze instelling. Zet op 0 voor geen time-out per afbeelding; de deadline voor lange jobs (`JOB_TIMEOUT_LONG_S`) blijft gelden. |
| `MAX_SVG_SIZE_MB` | `50` | Grootste SVG die vóór het opschonen wordt geaccepteerd, in megabytes. `0` gedraagt zich hier anders dan in de rijen eromheen. Het verwijdert de groottelimiet vóór het parsen volledig in plaats van die te verhogen, dus laat deze ingesteld. |
| `MAX_LOGO_SIZE_KB` | `2048` | Grootste watermerkafbeelding die Watermark Image accepteert, in kilobytes. Een groter bestand krijgt een `400` die de grootte en de limiet noemt. Zet op 0 voor geen limiet. |
| `MAX_SPLIT_GRID` | `100` | Hoogste aantal kolommen of rijen dat Image Split per as accepteert. Een groter raster krijgt een `400` die de limiet noemt. Eén verzoek blijft hoe dan ook beperkt tot 400 tegels. Zet op 0 voor geen aslimiet. |
| `MAX_PDF_PAGES` | `0` (onbeperkt) | Maximaal aantal PDF-pagina's voor PDF-naar-afbeelding-conversie. Stel in op 0 voor onbeperkt. |
| `MAX_VIDEO_DURATION_S` | `0` (onbeperkt) | Langste video die de videotools accepteren, in seconden. Langere bestanden worden vóór verwerking geweigerd, met de duur en de limiet in de foutmelding. Stel in op 0 voor onbeperkt. |
| `MAX_AUDIO_DURATION_S` | `0` (onbeperkt) | Hetzelfde, voor de audiotools. |
| `STEM_MAX_DURATION_S` | `1200` | Langste nummer dat Stem Separation accepteert, in seconden (standaard 20 minuten). Demucs houdt het hele nummer meerdere keren in het geheugen, dus het geheugengebruik groeit met de lengte. Een langer nummer krijgt een `400` waarin de limiet staat. Zet op 0 voor onbeperkt en zorg dat de container daarvoor genoeg geheugen heeft. |
| `MAX_VIDEO_BITRATE_KBPS` | `0` (onbeperkt) | Hoogste totale bitrate die de videotools accepteren, in kilobits per seconde. Stel in op 0 voor onbeperkt. |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | Langste clip die Video omkeren accepteert, in seconden. Het omkeerfilter buffert de hele clip voordat het frames schrijft, dus een lange upload kost geheugen dat buiten verhouding staat tot de bestandsgrootte. Een langere clip krijgt een `400` die de cliplengte en de ingestelde limiet noemt. Stel in op 0 voor geen omkeerspecifieke limiet; `MAX_VIDEO_DURATION_S` en de jobdeadline blijven gelden. |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Langste clip die Video opschalen accepteert, in seconden. Elk frame gaat door de AI-opschaler, dus de kosten groeien met de cliplengte. Een langere clip krijgt een `400` die de lengte en de limiet noemt. Stel in op 0 voor geen limiet; `MAX_VIDEO_DURATION_S` en de jobdeadline blijven gelden. |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Maximaal aantal frames dat Video opschalen in één clip accepteert, geteld na het decoderen. De frames staan als PNG-bestanden op schijf zolang de job loopt. Stel in op 0 voor geen limiet. |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Grootste uitvoerframe dat Video opschalen produceert, als breedte maal hoogte (de standaardwaarde is ongeveer 4K). Een schaal die dit overschrijdt krijgt een `400`. Stel in op 0 voor geen limiet. |
| `PREVIEW_TIMEOUT_S` | `300` | Tijdslimiet voor het coderen van één voorbeeldclip in de browser van een video- of audiobestand, in seconden. Documentvoorbeelden gebruiken in plaats daarvan `LIBREOFFICE_TIMEOUT_S`. Stel in op 0 voor geen limiet. |
| `LIBREOFFICE_TIMEOUT_S` | `120` | Tijdslimiet voor één LibreOffice-conversie (Word, Excel en PowerPoint naar PDF, de documentconverters en documentvoorbeelden), in seconden. Stel in op `0` voor geen limiet. |
| `GS_TIMEOUT_S` | `120` | Tijdslimiet voor één Ghostscript-pass bij het converteren van PDF's in Grayscale PDF, PDF/A Convert en Compress PDF, in seconden. Stel in op `0` voor geen limiet. De tijdslimiet van de taak geldt ook (`JOB_TIMEOUT_FAST_S` voor Grayscale PDF en PDF/A Convert). |
| `GIF_BG_MAX_FRAMES` | `150` | Maximaal aantal frames dat Remove GIF Background accepteert in één animatie. Langere animaties krijgen een `400` met het aantal frames. Stel in op 0 voor geen framelimiet; een apart pixelbudget blijft gelden. |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0` (uit) | Limiet op de adresruimte, in megabytes, voor elk van deze hulpprocessen: ffmpeg, ffprobe, Ghostscript, qpdf, LibreOffice, pandoc en pdfcpu in de media- en documentengines, plus, voor afbeeldingen, exiftool, de HEIF-, JPEG XL- en JPEG 2000-decoders en -encoders, de RAW-decoder en de ffmpeg-terugvaldecoder. ImageMagick wordt niet beperkt, omdat het eigen geheugenlimieten heeft, en de AI-sidecar evenmin. Een proces dat de limiet overschrijdt, wordt beëindigd in plaats van de hele container naar de out-of-memory killer te duwen. Het beperkt virtueel geheugen, niet resident geheugen, dus stel het ruim boven wat een proces werkelijk gebruikt in. De JPEG XL-encoder heeft het meeste nodig: een afbeelding van 24 MP had ongeveer 1,8 GB nodig en mislukte bij 1 GB, en meer threads of CPU's veranderen daar weinig aan. Zolang de limiet is ingesteld, wordt de HEIF-encoder beperkt tot twee workerthreads, waardoor een encodering van 24 MP terugkomt op ongeveer 0,8 GB, ten koste van een tragere encodering. Begin bij `2048` en verlaag het pas nadat u uw grootste bestanden hebt getest. Stel in op 0 om het uit te schakelen en te vertrouwen op de geheugenlimiet van de container. |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | Grootste `settings`-veld dat een toolverzoek mag bevatten, in kilobytes, geteld in UTF-8-bytes. Verzoeken boven de limiet krijgen een `400`. Stel in op 0 voor geen limiet. Echte toolinstellingen zijn veel kleiner dan 64 KB, dus verhoog dit alleen als een client ongebruikelijk grote instellingen verstuurt. |
| `MAX_SUBTITLE_SIZE_MB` | `1` | Grootste ondertitelbestand (`.srt`, `.vtt`, `.ass`) dat Burn Subtitles en Embed Subtitles accepteren, in megabytes. Grotere bestanden krijgen een `400` met de bestandsgrootte en de limiet. Stel in op 0 voor geen limiet. Een ondertitelbestand voor een speelfilm is meestal ruim onder 1 MB. |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | Grootste invoer die YAML naar JSON, JSON naar YAML en XML naar CSV accepteren, in megabytes. Grotere bestanden krijgen een `400` met de ingestelde limiet. Stel in op 0 voor geen conversiespecifieke limiet; de gedeelde uploadlimiet (`MAX_UPLOAD_SIZE_MB`) blijft van toepassing. |
| `MAX_CHART_DATA_POINTS` | `100` | Maximaal aantal datapunten dat Chart Maker uit één CSV- of JSON-invoer tekent. Grotere invoer krijgt een `400` met de ingestelde limiet. Stel in op 0 voor geen limiet; de SVG groeit met het aantal punten, dus verhoog het alleen zover je server de PNG kan maken. |
| `MAX_METADATA_TAG_LENGTH` | `10000` | Langste waarde die Edit Metadata in één tag schrijft (artiest, beschrijving, trefwoorden enzovoort), in tekens. Langere waarden krijgen een `400` met de tag en de limiet. Stel in op 0 voor geen limiet. Verhoog dit als u lange bijschriften of beschrijvingen opslaat. Een tagwaarde moet ook passen binnen `MAX_SETTINGS_PAYLOAD_KB` en de limiet per argument van het besturingssysteem (128 KB op Linux). |

### AI-tools {#ai-tools}

Deze worden gelezen door de Python-sidecar. Stel ze in via de containeromgeving (of `.env` bij de gepubliceerde Compose-bestanden) en start opnieuw op.

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `SNAPOTTER_GPU` | (leeg) | Zet op `0`, `false` of `no` om elke AI-tool op de CPU te houden, ook als er een GPU aanwezig is. Elke andere waarde, of een leeg veld, laat SnapOtter de gedetecteerde GPU gebruiken. Gebruik dit wanneer een kleine GPU halverwege een taak zonder geheugen komt te zitten, of wanneer een stuurprogrammaprobleem GPU-runs laat mislukken. Het is vooral relevant bij native en LXC-installaties, die nu de GPU gebruiken wanneer het pip-cuDNN-wheel aanwezig is. CPU-runs zijn trager, en `MAX_CPU_UPSCALE_MP` geldt voor upscaling. |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | Map met het Stable Diffusion 1.5 inpainting-model (diffusers-indeling) dat Object verwijderen gebruikt in de modus voor hoge kwaliteit. De featurebundel `inpaint-hq` plaatst het hier, dus wijzig dit alleen als u het model elders bewaart. `MODELS_PATH` wordt door SnapOtter ingesteld op `ai/models` onder de datamap. |
| `SD15_INPAINT_STEPS` | `28` | Denoising-stappen per verwijdering. Meer stappen kunnen meer detail toevoegen en duren evenredig langer. |
| `SD15_INPAINT_STRENGTH` | `0.95` | Hoe ver het model het gemaskeerde gebied mag overschilderen, van 0 tot 1. Lagere waarden behouden meer van de oorspronkelijke pixels (het gebied wordt eerst opgevuld vanuit de omgeving en daarna licht verfijnd). Hogere waarden laten het model vrijer overschilderen, en `1` negeert de omgeving en schildert vanuit ruis, wat eerder een nieuw object verzint. |
| `SD15_INPAINT_GUIDANCE` | `7.0` | Hoe sterk het model de prompts volgt. Hogere waarden volgen ze letterlijker; zeer hoge waarden kunnen er hard uitzien. |
| `SD15_INPAINT_PROMPT` | (leeg) | Tekst die beschrijft wat in het verwijderde gebied moet worden geschilderd. Leeg werkt het best voor verwijderen, omdat het model dan de omgeving voortzet. |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | Tekst die beschrijft wat uit het verwijderde gebied moet blijven. De standaardwaarde zorgt ervoor dat er geen nieuw object in de opening wordt geschilderd. |
| `SD15_INPAINT_SEED` | `0` | Willekeurige seed. Met een vaste seed worden dezelfde afbeelding en hetzelfde masker elke keer op dezelfde manier verwijderd. Wijzig hem voor een ander resultaat. |
| `AI_PRELOAD_BUNDLES` | (leeg) | Installeert deze AI-featurebundels bij het opstarten, zonder beheerdersaanmelding. Stel `all` in, of een door komma's gescheiden lijst met id's uit de [bundeltabel](/nl/api/ai#feature-bundles). Een onbekende id stopt het opstarten, en een bundel die al is geïnstalleerd wordt bij de volgende start overgeslagen. Voor een eenmalige installatie op een draaiende server voert u `snapotter-features preload --bundles all` uit in de container. |

### Externe AI-worker {#remote-ai-worker}

Een kleine server, zoals een NAS of een mini-pc, kan AI-inferentie overdragen aan een aparte machine met een GPU. Die machine draait de SnapOtter-image als AI-worker: hij levert de AI-tools via HTTP en houdt geladen modellen tussen verzoeken in het geheugen. Er draait geen webinterface, Postgres of Redis op. Bestanden verlaten je SnapOtter-server alleen zolang een taak duurt en worden op de worker verwijderd voordat het resultaat wordt teruggestuurd. Documenttools draaien altijd op de SnapOtter-server zelf. Nauwkeurige OCR draait ook op de worker wanneer die een eigen nauwkeurige OCR-runtime heeft die voor dezelfde SnapOtter-versie is geïnstalleerd.

Stel deze in op de SnapOtter-server die taken naar de worker stuurt:

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `AI_REMOTE_URL` | (leeg) | Adres van de AI-worker, bijvoorbeeld `http://gpu-box.lan:13590`. Leeg voert elke AI-tool op deze server uit. Alleen http- en https-URL's zonder inloggegevens, querystring of fragment worden geaccepteerd. AI-tools waarvan de bundles op de worker zijn geïnstalleerd, tonen hier als geïnstalleerd, dus de bundles hoeven niet ook op deze server te staan. |
| `AI_REMOTE_TOKEN` | (leeg) | Gedeeld geheim dat bij elk verzoek naar de worker wordt meegestuurd. Verplicht wanneer `AI_REMOTE_URL` naar iets anders dan het loopback-adres wijst. Gebruik dezelfde waarde als op de worker, bijvoorbeeld uit `openssl rand -hex 32`. Wordt ook geaccepteerd als `AI_REMOTE_TOKEN_FILE` voor Docker- en Kubernetes-secrets. |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | Hoe lang, in milliseconden, er wordt gewacht tot de worker een verbinding accepteert voordat hij voor die taak wordt opgegeven. De standaard geeft een worker die via Wake-on-LAN uit de slaapstand ontwaakt genoeg tijd. |
| `AI_REMOTE_FALLBACK` | `local` | Wat er gebeurt als de worker niet op tijd antwoordt. `local` voert de taak op deze server uit als de bundle hier is geïnstalleerd. `none` laat de taak mislukken met een 503-fout. Bij beide instellingen mislukt een taak waarvan de bundle alleen op de worker is geïnstalleerd zolang de worker onbereikbaar is. |

Stel deze in op de worker:

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `SNAPOTTER_ROLE` | (leeg) | Zet op `ai-worker` om de container als AI-worker te starten in plaats van als SnapOtter-app. De worker slaat de database-instelling over, past `PUID` en `PGID` nog steeds toe, bereidt de AI-omgeving voor en start daarna de workerserver. Elke andere waarde stopt de container met een fout. |
| `AI_REMOTE_TOKEN` | (leeg) | Hetzelfde gedeelde geheim als op de SnapOtter-server. Zonder dit weigert de worker te starten, omdat hij op alle netwerkinterfaces luistert. |
| `AI_REMOTE_PORT` | `13590` | Poort waarop de worker luistert. |
| `AI_REMOTE_HOST` | `0.0.0.0` | Adres waarop de worker binnen de container luistert. Zet op `127.0.0.1` om alleen verbindingen van dezelfde machine te accepteren; dan vervalt ook de tokenplicht. |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | Grootste verzoek in bytes dat de worker accepteert, invoerbestanden inbegrepen. Grotere verzoeken krijgen een 413-fout. |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | Accurate OCR-verzoeken die mogen wachten achter het lopende verzoek op de worker. Daarboven antwoordt de worker met `503` voordat de upload wordt gestaged en valt de server terug op zijn eigen runtime als `AI_REMOTE_FALLBACK` dat toestaat. Stel in op 0 voor geen wachtrijlimiet. |
| `AI_PRELOAD_BUNDLES` | (leeg) | Installeert deze AI-featurebundles op de worker voordat hij verzoeken accepteert, zonder database of beheerdersaanmelding. Stel `all` in, of een door komma's gescheiden lijst met id's uit de [bundletabel](/nl/api/ai#feature-bundles). Bundles die al zijn geïnstalleerd, worden overgeslagen. De worker slaat `ocr` over, omdat de nauwkeurige OCR-runtime een eigen installatieprogramma heeft dat deze instelling niet uitvoert. |

Om een worker te starten op een machine met een NVIDIA-GPU, download je `docker/docker-compose-ai-worker.yml` uit de release die je draait, zet je `AI_REMOTE_TOKEN` en `AI_PRELOAD_BUNDLES` in een `.env`-bestand ernaast en start je hem met `docker compose -f docker-compose-ai-worker.yml up -d`. Stel daarna `AI_REMOTE_URL` en dezelfde `AI_REMOTE_TOKEN` in op je SnapOtter-server en herstart die. De worker beantwoordt `GET /livez` zonder token; daar gebruikt zijn healthcheck het voor.

**Nauwkeurige OCR op een worker.** De `AI_PRELOAD_BUNDLES` van de worker slaat `ocr` over, omdat het nauwkeurige pakket een eigen ondertekende installer heeft. Installeer het één keer met de SnapOtter-image van dezelfde release als de worker, op het datavolume van de worker, terwijl de worker gestopt is:

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

De tijdelijke container draait de normale app met ingebouwde databases terwijl de installer bezig is, en het pakket blijft op het gedeelde datavolume staan. Start de worker opnieuw nadat de installatie klaar is; `/v1/capabilities` meldt dan `ocrRuntime.available: true`. De runtime is gebonden aan de SnapOtter-versie, dus herhaal deze stap na een upgrade van de worker.

De worker spreekt onversleuteld HTTP. Houd hem op een vertrouwd netwerk of VPN, of zet er een reverse proxy met TLS voor, en publiceer zijn poort nooit op internet.

**Wake-on-LAN.** Een worker die tussen taken slaapt, kan door het eerste verzoek worden gewekt. Schakel Wake-on-LAN in in de firmware en het besturingssysteem van de worker, en laat je router of een klein hulpprogramma het magic packet sturen wanneer er verkeer voor het adres van de worker binnenkomt. SnapOtter wacht maximaal `AI_REMOTE_CONNECT_TIMEOUT_MS` op een antwoord van de worker. Verhoog dit als je machine langer nodig heeft om wakker te worden, en laat `AI_REMOTE_FALLBACK` op `local` staan als taken moeten blijven draaien terwijl de worker slaapt of uit staat.

### Engines {#engines}

SnapOtter zoekt elk verwerkingsprogramma op `$PATH` binnen de container, dus deze blijven leeg tenzij u een eigen build mount.

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `FFMPEG_PATH` | (leeg) | Pad naar het programma `ffmpeg` achter de video- en audiotools. |
| `FFPROBE_PATH` | (leeg) | Pad naar `ffprobe`, dat mediabestanden leest voordat ze worden verwerkt. Wijs het naar dezelfde build als `FFMPEG_PATH`. |
| `QPDF_PATH` | (leeg) | Pad naar `qpdf`, gebruikt door de PDF-tools en om geüploade PDF's te controleren. |
| `SOFFICE_PATH` | (leeg) | Pad naar `soffice` van LibreOffice, gebruikt voor conversies van kantoordocumenten. |
| `PDFCPU_PATH` | (leeg) | Pad naar `pdfcpu`, gebruikt door sommige PDF-tools. |
| `GS_PATH` | (leeg) | Pad naar `gs` van Ghostscript, gebruikt door de PDF-tools en PDF-OCR. |
| `PANDOC_PATH` | (leeg) | Pad naar `pandoc`, gebruikt door documentconversies. |
| `TESSERACT_PATH` | (leeg) | Pad naar `tesseract`, gebruikt door de OCR-tools en PDF-OCR. |
| `CAIRE_PATH` | (leeg) | Pad naar `caire`, gebruikt voor inhoudsbewust schalen. |
| `SNAPOTTER_FONT_FILE` | (leeg) | Lettertypebestand voor tekst die op video wordt getekend (ondertitels inbranden, videowatermerk). Leeg gebruikt het eerste lettertype dat de image vindt. |
| `SNAPOTTER_FONT_FAMILY` | (leeg) | Familienaam van `SNAPOTTER_FONT_FILE`. Leeg betekent `Sans`. |
| `SNAPOTTER_HW_ACCEL` | (leeg) | Familie van hardwarematige video-encoders, `nvenc` of `vaapi`. Leeg codeert in software. |

`SNAPOTTER_HW_ACCEL` vereist een ffmpeg die met die encoderfamilie is gebouwd, en de ffmpeg in de image heeft geen van beide. Met het eigen programma van de image valt de instelling terug op software-encodering en meldt dat in het opstartlog. Om het te gebruiken mount u uw eigen ffmpeg-build, wijst u `FFMPEG_PATH` en `FFPROBE_PATH` ernaar en geeft u de container het GPU-apparaat. Stel voor `nvenc` ook `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video` in: de image vraagt alleen om `compute,utility`, en zonder `video` mount de NVIDIA-runtime de encodeerbibliotheek niet, zodat de encoder wel wordt vermeld maar elke encodering mislukt. Een padoverschrijving die niet bestaat of niet uitvoerbaar is, wordt eveneens in het opstartlog genoemd, en elke job die dat programma nodig heeft mislukt totdat u het pad herstelt of de instelling verwijdert.

De gepubliceerde Compose-bestanden geven ze allemaal door vanuit `.env`, dus instellen daar volstaat.

### Opschonen {#cleanup}

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | Hoe lang niet-opgeslagen verwerkingsresultaten (ruwe uploads en toolresultaten) worden bewaard vóór automatische verwijdering. Bestanden die u expliciet in de bestandenbibliotheek opslaat, worden niet beïnvloed en blijven bestaan totdat u ze verwijdert. |
| `CLEANUP_INTERVAL_MINUTES` | `60` | Hoe vaak de opschoontaak draait. |
| `JOBS_RETENTION_DAYS` | `30` | Aantal dagen dat een afgerond jobrecord (voltooid, mislukt of geannuleerd) wordt bewaard voordat de bewaaropruiming, die elke 6 uur draait, het verwijdert. Een beheerder kan dit overschrijven onder Settings > System. Gebruikers en teams met een juridische bewaarplicht houden hun records. Stel in op 0 om ze voor altijd te bewaren. |
| `AUDIT_RETENTION_DAYS` | `0` (voor altijd) | Aantal dagen dat auditlogvermeldingen worden bewaard. Dezelfde regels voor overschrijven en juridische bewaarplicht. Er wordt niets verwijderd zolang manipulatiebestendige auditlogging aan staat. Stel in op 0 om ze voor altijd te bewaren. |

### Enterprise-licentie {#enterprise-license}

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | (leeg) | Licentiesleutel die de enterprise-functies ontgrendelt, zoals SAML, SCIM en S3-opslag. Gelezen bij het opstarten, dus herstart na het wijzigen. Een ongeldige of verlopen sleutel logt een waarschuwing en de server draait zonder die functies. In de container kunt u de sleutel in plaats daarvan mounten, via `SNAPOTTER_LICENSE_KEY_FILE` (zie [Docker secrets](/nl/guide/security#docker-secrets)). |

### Uiterlijk {#appearance}

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `DEFAULT_THEME` | `light` | Standaardthema voor nieuwe sessies. `light`, `dark` of `system`. |
| `DEFAULT_LOCALE` | `en` | Standaardtaal van de interface. |
| `DEFAULT_TOOL_VIEW` | `sidebar` | Standaardindeling van de tools. `sidebar` of `fullscreen`. |
| `DISABLED_TOOLS` | (leeg) | Door komma's gescheiden tool-ID's die bij de eerste start worden verborgen, bijvoorbeeld `resize,crop,convert`. Stelt de waarde van Instellingen > Tools alleen bij de eerste start in, dus een latere wijziging door een beheerder wint; leeg schakelt niets uit. Onbekende ID's worden genegeerd met een waarschuwing bij het opstarten. Een basistool uitschakelen schakelt ook de bijbehorende conversie- en compressievoorinstellingen uit. |
| `DISABLE_AI_TOOLS` | `false` | Stel in op `true` om elk AI-hulpmiddel uit het raster en de zoekfunctie te verbergen, de API-route te weigeren en het over te slaan in pipelines en batchuitvoeringen. Wordt bij het opstarten gelezen, dus herstart na wijziging. Instellingen > AI-functies biedt geen installaties meer aan terwijl dit actief is; een beheerder kan dit niet overschrijven via Instellingen > Tools. |

### Docker-rechten {#docker-permissions}

| Variabele | Standaard | Beschrijving |
|---|---|---|
| `PUID` | `999` | Draai het containerproces onder deze UID. Stel in op die van uw hostgebruiker voor bind mounts (`id -u`). Vereist een beschrijfbaar root-bestandssysteem; zie de [beveiligingsgids](/nl/guide/security#why-read-only-is-not-set). Als de ID niet kan worden toegepast, stopt de container met een foutmelding in plaats van als 999 te starten. |
| `PGID` | `999` | Draai het containerproces onder deze GID. Stel in op die van uw hostgroep voor bind mounts (`id -g`). Vereist een beschrijfbaar root-bestandssysteem; zie de [beveiligingsgids](/nl/guide/security#why-read-only-is-not-set). Als de ID niet kan worden toegepast, stopt de container met een foutmelding in plaats van als 999 te starten. |

## Docker-voorbeeld {#docker-example}

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=changeme
      - DATABASE_URL=postgres://snapotter:snapotter@postgres:5432/snapotter
      - REDIS_URL=redis://redis:6379
      - MAX_UPLOAD_SIZE_MB=200
      - CONCURRENT_JOBS=4
      - FILE_MAX_AGE_HOURS=12
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: snapotter
      POSTGRES_PASSWORD: snapotter     # Change this for non-local deployments
      POSTGRES_DB: snapotter
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U snapotter -d snapotter"]
      interval: 10s
      timeout: 5s
      retries: 12

  redis:
    image: redis:8-alpine
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

## Volumes {#volumes}

De Docker Compose-stack gebruikt vier volumes:

- `/data` (app) - AI-modellen, Python-venv en gebruikersbestanden. Mount dit om geüploade bestanden en geïnstalleerde AI-bundels te behouden na herstarts.
- `/tmp/workspace` (app) - Tijdelijke opslag voor bestanden die worden verwerkt. Dit mag vluchtig zijn, maar door het te mounten voorkomt u dat de beschrijfbare laag van de container volloopt.
- `SnapOtter-pgdata` (postgres) - PostgreSQL-gegevensmap. Hierin staan alle relationele gegevens (gebruikers, instellingen, pipelines, jobs, auditlog). Maak een back-up via `pg_dump` of een volume-snapshot.
- `SnapOtter-redisdata` (redis) - Append-only-bestand van Redis voor duurzame jobwachtrijen.
