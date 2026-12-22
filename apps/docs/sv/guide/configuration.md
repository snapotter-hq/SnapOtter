---
description: "Alla miljövariabler i SnapOtter med standardvärden. Konfigurera autentisering, lagring, AI-modeller, analys med mera."
i18n_source_hash: f3ba5485485e
i18n_provenance: human
i18n_output_hash: 00a7fcc94f04
i18n_hash_version: 2
---

# Konfiguration {#configuration}

All konfiguration görs med miljövariabler. Varje variabel har ett rimligt standardvärde, så SnapOtter fungerar direkt utan att någon av dem sätts.

## Miljövariabler {#environment-variables}

### Server {#server}

| Variabel | Standard | Beskrivning |
|---|---|---|
| `PORT` | `1349` | Porten som servern lyssnar på. |
| `HOST` | `0.0.0.0` | IP-adressen som servern lyssnar på. I ett bridge-nätverk (standard för `docker run` och Compose) behåller du `0.0.0.0` (eller `::`), annars slutar publicerade portar att fungera. Vid en native-installation eller en container i värdens nätverk håller `127.0.0.1` API:t borta från nätverket; placera en omvänd proxy framför för fjärråtkomst. [Inbäddat läge](#embedded-mode) fungerar bara med `0.0.0.0`, `::` eller `127.0.0.1`, eftersom dess startkontroll anropar `127.0.0.1`. Med någon annan adress, `::1` inräknad, räknas containern aldrig som startad, och en senare krasch stoppar den i stället för att starta om servern. Allt som inte är en IP-adress, `localhost` inräknat, stoppar servern vid uppstart. |
| `BASE_PATH` | (tom) | Publik distributionssökväg, t.ex. `/snapotter`. Tom eller `/` serverar på domänens rot. Tillämpas vid körning; ingen ombyggnad av avbilden krävs. |
| `RATE_LIMIT_PER_MIN` | `1000` | Högsta antal förfrågningar per minut och IP. Ange 0 för att inaktivera hastighetsbegränsning. |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | Högsta antal förfrågningar per minut och IP till slutpunkterna för hantering av API-nycklar (lista, skapa, återkalla). Nycklar som används för verktygsanrop påverkas inte. Ange `0` för ingen gräns. |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | Högsta antal batchförfrågningar per minut och IP till `/api/v1/tools/{section}/{toolId}/batch`. En batch innehåller många filer och har därför en egen gräns. Ange `0` för ingen gräns. |
| `CORS_ORIGIN` | (tom) | Kommaseparerade tillåtna ursprung för CORS, eller tom för endast samma ursprung. |
| `LOG_LEVEL` | `info` | Loggningsnivå. En av: `fatal`, `error`, `warn`, `info`, `debug`, `trace`. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Vilka peers som får ange klientens IP via `X-Forwarded-For`. Standardvärdet litar bara på en peer i ett privat nätverk, så en omvänd proxy i ett Docker-nätverk eller ett LAN är betrodd medan en falsk rubrik från en publik klient inte är det. Ange `true` endast när en proxy som du kontrollerar står framför på en publik adress. |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | Ange `off` för att starta en ny instans med ”Anonymous Product Analytics” avstängt, så att den inte skickar något från första starten. Den fyller bara i inställningen så länge ingen har valt ett värde. När inställningen väl har sparats, av en administratör eller av denna variabel, gör en ändring av variabeln ingenting; en administratör kan fortfarande slå på analysen under Settings > System > Privacy. |

### Autentisering {#authentication}

De booleska värdena nedan accepterar bara `true` och `false`, utom `AUTH_ENABLED`, som även accepterar `optional`, `sso`. Allt annat, `1` eller `yes` eller `on`, misslyckas vid valideringen och servern avslutas innan den börjar lyssna.

| Variabel | Standard | Beskrivning |
|---|---|---|
| `AUTH_ENABLED` | `true` | Kräv inloggning. Ange `false` för att köra helt utan konton. Besökaren körs då som den konfigurerade anonyma rollen, admin som standard, så begränsa standardvärdet till ett betrott nätverk. Ange `optional` för att hålla appen öppen utan inloggning medan en inloggningspost i den övre raden fortfarande låter en administratör logga in och ut. Kombinera med en begränsad `ANONYMOUS_ROLE`, till exempel user, så att anonyma besökare inte kan ändra instansens inställningar.  Sätt till `sso` för att stänga av lokal lösenordsinloggning och skicka inloggningssidan direkt till den konfigurerade OIDC- eller SAML-leverantören; det kräver att `OIDC_ENABLED` eller `SAML_ENABLED` är true, och den tidsbegränsade nödvariabeln nedan är enda vägen tillbaka om leverantören slutar fungera. |
| `SSO_BREAK_GLASS_UNTIL` | (tomt) | Återställningsfönster för `AUTH_ENABLED=sso`. Sätt det till en framtida ISO 8601-tidsstämpel med tidszon, till exempel `2026-12-31T18:00:00Z`, så att administratörskonton kan logga in med ett lokalt lösenord fram till dess på `/login?local=1`. Konton utan administratörsroll förblir blockerade. Fönstret löper ut av sig självt, kräver omstart för att ändras och loggar en varning vid start och vid varje användning, så det kan inte bli en tyst permanent kringgång. Lämna det tomt när leverantören fungerar. |
| `ANONYMOUS_ROLE` | `admin` | Roll som den syntetiska anonyma användaren får medan autentiseringen är avstängd. Standardvärdet `admin` behåller full åtkomst för varje förfrågan, det tidigare beteendet. En begränsad roll som `user` kan köra verktyg, men kan inte ändra instansens inställningar eller hantera användare. En no-login-instans är en delad användare, så det delade filbiblioteket, sparade pipelines, scheman, API-nycklar, jobbhistorik och jobbavbrutande hålls tillbaka. Inställningar förblir en delad rad. Den som behöver sparade pipelines, scheman, API-nycklar, jobbhistorik eller jobbavbrutande bör aktivera autentisering. Rollen måste finnas och behålla `tools:use` och `files:own`, annars kan besökare inte köra något. |
| `DEFAULT_USERNAME` | `admin` | Användarnamn för det första administratörskontot. Används bara vid första körningen. |
| `DEFAULT_PASSWORD` | `admin` | Lösenord för det första administratörskontot. Ändra det efter första inloggningen. |
| `MAX_USERS` | `0` (obegränsat) | Högsta antal registrerade användarkonton. Ange 0 för obegränsat. |
| `SESSION_DURATION_HOURS` | `168` | Inloggningssessionens livslängd i timmar (standard är 7 dagar). |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | Ange `true` för att hoppa över den tvingade uppmaningen om lösenordsbyte vid första inloggningen. |
| `LOGIN_ATTEMPT_LIMIT` | `30` | Högsta antal inloggningsförfrågningar per minut och IP. Ytterligare försök får `429` tills minuten är slut. Upprepade misslyckanden för ett användarnamn når oftast `LOGIN_THROTTLE_MAX_FAILURES` först. En administratör kan åsidosätta det under Settings > System. Ange `0` för ingen gräns. Ett källbygge startar på 10. |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | Antal misslyckade lösenordsinloggningar ett användarnamn får ha inom `LOGIN_THROTTLE_WINDOW_S` innan fler försök för det får `429`, oavsett vilken IP de kommer från. De släpps igenom igen när de äldsta misslyckandena lämnar fönstret. Ange 0 för att stänga av begränsningen. |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | Längden på det fönstret, i sekunder. Måste vara minst 1; servern vägrar starta med 0. |

### Lagring {#storage}

| Variabel | Standard | Beskrivning |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` eller `s3`. S3 och MinIO kräver en licens med funktionen s3_storage samt variablerna `S3_*` nedan. |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | Anslutningssträng till PostgreSQL, och anslutningen som alla förfrågningar betjänas på. Från och med 2.3.0, ange även `DATABASE_MIGRATION_URL` så blir detta rollen med lägst behörighet vid körning, med DML på appens tabeller och inget annat. Compose-stacken pekar den mot sin tjänst `postgres`; lämna den osatt så startar PostgreSQL i containern; `REDIS_URL` bestämmer Redis separat. För att ansluta över en unix-socket, ange socketkatalogen i `host`, som i `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`, och montera den katalogen i containern. |
| `DATABASE_MIGRATION_URL` | (tom) | Privilegierad anslutning, används bara under uppstart för att köra migreringar och ge behörigheter till körningsrollen, och stängs sedan före den första förfrågan. Lämnas den tom kör SnapOtter med en enda roll, där `DATABASE_URL` gör båda jobben. Se [Roller med lägst behörighet](/sv/guide/database#least-privilege-roles). |
| `REDIS_URL` | `redis://localhost:6379` | Anslutningssträng till Redis (används för BullMQ-jobbköer). Compose pekar den mot sin tjänst `redis`. För en unix-socket, använd `unix:///run/redis/redis.sock?db=5` (lägg till `&password=...` om Redis behöver ett) och montera socketen i containern. |
| `WORKSPACE_PATH` | `./tmp/workspace` | Katalog för temporära filer under bearbetning. Rensas automatiskt. Avbilden sätter `/tmp/workspace`. |
| `FILES_STORAGE_PATH` | `./data/files` | Katalog för permanenta användarfiler (uppladdade bilder, sparade resultat). Avbilden sätter `/data/files`. |
| `MAX_STORAGE_PER_USER_MB` | `5000` | Tak i megabyte för vad varje användare behåller i filbiblioteket. En sparning som skulle passera det nekas, med använd mängd och gräns angivna. En kvot som satts på användaren har företräde. Ange 0 för obegränsat. |

### S3-objektlagring {#s3-object-storage}

Läses bara när `STORAGE_MODE=s3`. Saknas någon av de tre obligatoriska misslyckas starten med namnet på variabeln du utelämnade.

| Variabel | Standard | Beskrivning |
|---|---|---|
| `S3_BUCKET` | (tom) | Bucket som innehåller uppladdningar och utdata. Obligatorisk. |
| `S3_ACCESS_KEY_ID` | (tom) | Åtkomstnyckel. Obligatorisk. I containern kan du i stället montera den via `S3_ACCESS_KEY_ID_FILE`. |
| `S3_SECRET_ACCESS_KEY` | (tom) | Hemlig nyckel. Obligatorisk. Samma filkonvention: `S3_SECRET_ACCESS_KEY_FILE`. |
| `S3_REGION` | `us-east-1` | Bucketens region. |
| `S3_ENDPOINT` | (tom) | Anpassad slutpunkt för MinIO, R2, Backblaze och andra S3-kompatibla lager. Tom betyder AWS. |
| `S3_FORCE_PATH_STYLE` | `false` | Ange `true` för MinIO och allt annat som vill ha `endpoint/bucket/key` i stället för virtual-host-adressering. |
| `S3_PREFIX` | (tom) | Nyckelprefix, så att en bucket kan rymma flera instanser. |

### Kryptering i vila {#encryption-at-rest}

| Variabel | Standard | Beskrivning |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | (tom) | 64 hexadecimala tecken (32 byte). Krypterar känsliga inställningar som lagras i databasen. Allt som inte är 64 hexadecimala tecken avvisas vid start. |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | (tom) | Nyckeln du byter bort från, i samma format. Ange båda under en rotation så att befintliga rader fortfarande kan dekrypteras, och ta sedan bort denna. |

### Inbäddat läge {#embedded-mode}

Kör avbilden utan `DATABASE_URL` och utan `REDIS_URL` så startar den sin egen PostgreSQL 17 och Redis inuti containern, bundna till loopback, med all data på volymen `/data`. Varje tjänst följer sin egen variabel: peka `DATABASE_URL` mot en hanterad PostgreSQL och lämna `REDIS_URL` osatt för att bara behålla Redis i containern, eller tvärtom. Det är formen som en plattform med SMB-volymer behöver, som Azure Container Apps, där PostgreSQL inte kan lägga sin datakatalog men Redis inte har den begränsningen; starten vägrar en datakatalog på SMB/CIFS med ett fel som namnger `DATABASE_URL`. Detta återställer upplevelsen av ett enda kommando, `docker run`, för snabbstart, hemmalabb och uppgraderingar från 1.x. Det är en bekvämlighetsväg, inte en produktionsdistribution: kör i produktion den tre containrar stora Compose-stacken med separata PostgreSQL och Redis. Inbäddat läge kräver att containern körs som root och är inkompatibelt med körmiljöer med godtyckligt UID (OpenShift, Kubernetes `runAsNonRoot`); använd Compose där.

| Variabel | Standard | Beskrivning |
|---|---|---|
| `EMBEDDED` | `auto` | Startar databasen i containern vars URL inte är satt: utan båda körs båda, och med en satt stannar den andra tjänsten här. Ange `0` för att inaktivera det (appen avslutas då direkt om ingen extern `DATABASE_URL`/`REDIS_URL` är satt, i stället för att tyst starta en databas i containern). |
| `REDIS_MAXMEMORY` | `512mb` | Minnestak för den inbäddade Redis (endast inbäddat läge). Sänk det på minnesbegränsade värdar som en Raspberry Pi. |
| `EMBEDDED_PG_PORT` | `5432` | Loopback-port för den inbäddade PostgreSQL (endast inbäddat läge). Ändra den bara när containern delar ett nätverk där 5432 är upptagen, till exempel `--network host`. Den måste skilja sig från `EMBEDDED_REDIS_PORT` och vara över 1023, eftersom PostgreSQL körs som en oprivilegierad användare som inte kan binda en privilegierad port i värdens nätverk. |
| `EMBEDDED_REDIS_PORT` | `6379` | Samma sak, för den inbäddade Redis, som också körs som en oprivilegierad användare. |
| `EMBEDDED_DB_PASSWORDS` | (tom) | Ange `1` för att vid nästa uppstart generera slumpmässiga lösenord för den inbäddade PostgreSQL:s roller och för Redis, sparade i `/data/.embedded-db-secrets`. TCP-inloggningar kräver dem sedan. På en volym som först skapades av 2.3.0 eller senare kan PostgreSQL:s superuser inte logga in över TCP alls; på en äldre volym är databasägaren superuser, och det är dess lösenord som skyddar den. Använd det när andra program delar containerns nätverk, till exempel med `--network host`. Det förblir påslaget för den volymen: lösenorden används vid varje uppstart även om du tar bort variabeln, och att radera `/data/.embedded-db-secrets` ger dig bara nya lösenord, eller en uppstart som misslyckas om variabeln inte är satt. Om containern inte startar för att en av de filerna är skadad, radera den filen med `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` och starta containern igen; nästa uppstart skapar en ny. Variabeln tar `1`, `0` eller tomt, och alla andra värden stoppar uppstarten. |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | Sekunder som uppstarten väntar på att den inbäddade Redis svarar på `PING` innan den ger upp. Vid tidsgräns stoppas containern och loggar orsaken i stället för att hänga sig. Hela sekunder från 1 till 999999; det finns inget obegränsat värde, eftersom att vänta för evigt är just det fel som gränsen finns för att förhindra. Höj den bara om en långsam värd överskrider den. |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | Samma sak, för den inbäddade PostgreSQL. Klockan startar efter att `initdb` vid första uppstarten är klar, så den täcker serverstart och kraschåterställning snarare än den första skapandet av databasen. |

Uppgradering från 1.x: lägg din gamla `snapotter.db` på `/data/snapotter.db` i volymen så importerar inbäddat läge den till den inbäddade PostgreSQL vid första uppstarten. Importen körs en gång; senare uppstarter hoppar över den.

Notering om telemetri: inbäddat läge ärver avbildens standardinställning för analys som all annan konfiguration. Den publicerade avbilden levereras med analys påslagen; för att inaktivera den bygger du med `--build-arg SNAPOTTER_ANALYTICS=off`, anger `SNAPOTTER_ANALYTICS_DEFAULT=off` före första uppstarten eller använder administratörens avanmälan i appen.

### Bearbetningsgränser {#processing-limits}

| Variabel | Standard | Beskrivning |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0` (obegränsat) | Största filstorlek per uppladdning i megabyte. Ange 0 för obegränsat. Den publicerade avbilden levereras med `0`; ett källbygge startar på 100. |
| `MAX_BATCH_SIZE` | `0` (obegränsat) | Högsta antal filer i en enskild batchförfrågan. Ange 0 för obegränsat. Den publicerade avbilden levereras med `0`; ett källbygge startar på 100. |
| `MAX_URLS_PER_REQUEST` | `50` | Högsta antal URL:er som en URL-importbegäran (`/api/v1/fetch-urls`) får hämta. En begäran över det får ett `400` som anger gränsen. Ange 0 för obegränsat. |
| `AUDIT_LOG_MAX_LIMIT` | `100` | Den största sidan som `GET /api/v1/audit-log` accepterar. En begäran över den får ett `400` som namnger gränsen. Höj den för en bulkexport, eller sätt den till 0 för ingen gräns. |
| `CONCURRENT_JOBS` | `0` (auto) | Antal batchjobb som körs parallellt. Ange 0 för att automatiskt detektera utifrån tillgängliga CPU-kärnor. |
| `MAX_MEGAPIXELS` | `0` (ingen appgräns) | Högsta tillåtna bildupplösning i megapixlar. Ange 0 för att ta bort SnapOtters egen gräns. Bildavkodaren nekar ändå allt över cirka 268 MP (16383 x 16383 pixlar), så ett värde över 268 ger ingen ytterligare effekt. |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | Största bild, i pixlar, som bild-OCR accepterar. En större uppladdning får en `400` innan jobbet köas, och felet anger gränsen och bildens mått. Ange 0 för att ta bort OCR-specifika gränsen; bildavkodaren nekar ändå allt över cirka 268 MP. |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Största bild eller mask, i pixlar, som Object Eraser accepterar för inpainting. En större uppladdning får en `400` med `IMAGE_TOO_LARGE` innan jobbet köas, och ett köat jobb över gränsen nekas av workern. Ange 0 för att ta bort inpainting-specifika gränsen; bildavkodaren nekar ändå allt över cirka 268 MP. |
| `MAX_OCR_PDF_PAGES` | `50` | Högsta antal sidor som en PDF-OCR-förfrågan får välja. Ett större urval får en `400` som anger gränsen. Ange 0 för ingen sidgräns; taket för utdatabyte och jobbets tidsgräns gäller fortfarande. |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Högsta antal sidor som PDF-redigeraren öppnar eller sparar. Ett större dokument får en `413`. Ange 0 för ingen sidgräns. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Högsta antal redigeringsobjekt (textrutor, kommentarer, maskeringar och så vidare) som en sparning i PDF-redigeraren får innehålla. Ange 0 för ingen gräns. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Största fil, i MB, som du kan lägga till i en PDF-redigerarsession: en bild, en PDF att infoga eller en bilaga. Certifikat för signering är alltid begränsade till 100 KB. Ange 0 för ingen gräns. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Största redigeringsdokument, i MB, som en sparning i PDF-redigeraren får skicka. Ett större får en `413`. Minst 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Högsta antal PDF-redigerarsessioner som en användare kan ha öppna samtidigt. Att öppna ytterligare en ger en `429` tills en stängs eller löper ut. Med autentisering avstängd gäller taket alla tillsammans. Ange 0 för ingen gräns. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Högsta antal filer (bilder, PDF:er, bilagor, certifikat) som en PDF-redigerarsession kan hålla. Ange 0 för ingen gräns. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | Hur länge en overksam PDF-redigerarsession behåller sin uppladdade kopia och tillagda filer. Varje åtgärd i redigeraren förlänger tiden. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Kolonseparerade kataloger där PDF-redigeraren söker efter sina Noto-typsnitt. Ett typsnitt som inte är installerat ersätts av det närmaste standardtypsnittet och redigeraren varnar för det. |
| `MAX_CPU_UPSCALE_MP` | `4` | Största indata, i megapixlar, som AI-uppskalning tar emot på en värd utan GPU. Den uppskalade utdatan begränsas också till 16 gånger detta värde (64 MP som standard), så en hög skalfaktor sänker indatagränsen ytterligare. En större bild förminskas för att passa före uppskalning; om resultatet då inte skulle bli större än originalet nekas förfrågan i stället. Lanczos hoppar över indatagränsen men inte utdatataket. Ange 0 för ingen gräns, vilket kräver mycket RAM: RealESRGAN bygger alltid en 4x-buffert internt. |
| `MAX_WORKSPACE_SIZE_GB` | `0` (obegränsat) | Tak i GB för den sammanlagda storleken på uppladdningar och lagrade resultat i arbetsytan. När det passerats får uppladdningar och verktygsförfrågningar 503 tills filerna löper ut efter `FILE_MAX_AGE_HOURS`. Ange 0 för obegränsat; lokal lagring nekar fortfarande skrivningar med 503 när disken har mindre än 0,5 GB ledigt. Den publicerade avbilden levereras med `0`; ett källbygge startar på 10. |
| `MAX_WORKER_THREADS` | `0` (auto) | Högsta antal arbetstrådar för bildbearbetning. Ange 0 för att automatiskt detektera utifrån tillgängliga CPU-kärnor. |
| `PROCESSING_TIMEOUT_S` | `0` (ingen gräns) | Tidsgräns för varje anrop till den Python-sidecar som kör AI-verktygen, i sekunder. Ange 0 för ingen gräns. Den begränsar inte bild-, PDF- eller mediejobb; det gör `JOB_TIMEOUT_FAST_S` och `JOB_TIMEOUT_LONG_S`. |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Sekunder som AI:ns Python-sidecar och körmiljön för exakt OCR är inaktiva innan de avslutas och frigör sitt minne (cirka 1,3 GB och 0,7 GB när de är uppvärmda). Python-processen för dokumentverktyg använder samma fönster. Var och en startar igen vid nästa förfrågan, så det första anropet efter en avslutning vid inaktivitet får betala kostnaden för att starta biblioteken, några sekunder. Ange 0 för att hålla dem igång. Standardvärdet matchar `AI_SESSION_IDLE_TIMEOUT`, så att inlästa modeller inte släpps tidigare än den inställningen anger. Om du höjer `AI_SESSION_IDLE_TIMEOUT`, höj även detta värde så att de matchar. |
| `AI_SESSION_IDLE_TIMEOUT` | `0` (auto) | Antal sekunder en inläst AI-modell ligger kvar i sidecarens cache efter sista användningen. Auto är 600. Läses av Python-sidecaren, som också släpper alla cachade modeller när den avslutas efter `AI_SIDECAR_IDLE_TIMEOUT`. |
| `AI_SESSION_CACHE_BYTES` | `0` (auto) | Minnesbudget för cachade AI-modeller, i byte. Auto är 40 % av GPU-minnet, och ingen cachning alls på en värd med enbart CPU. Ange det på en CPU-värd för att cacha modeller i RAM; ange 1 för att stänga av cachning på en GPU-värd. Läses av Python-sidecaren. |
| `MAX_AI_JOBS_PER_USER` | `5` | Antal AI-jobb för en enskild fil som en användare får ha köade eller pågående samtidigt. Fler får `429` tills ett är klart. AI-poolen kör ett jobb i taget, så detta hindrar en användare från att hålla den upptagen. AI-körningar i batch och pipeline räknas inte. Ange 0 för obegränsat. |
| `JOB_TIMEOUT_FAST_S` | `120` | Tidsfrist för ett jobb i de snabba poolerna (bild- och dokumentverktyg), i sekunder. Ett jobb som pågår längre misslyckas med ett tidsgränsfel. Ange 0 för ingen gräns. |
| `JOB_TIMEOUT_LONG_S` | `7200` | Tidsfrist för ett jobb i de långa poolerna (AI- och medieverktyg, plus alla verktyg som är markerade som långvariga), i sekunder. Ange 0 för ingen gräns. PDF-OCR i lägena Balanced och Best förlänger sin egen tidsfrist efter sidantal (2 och 5 minuter per sida), upp till 6 timmar, så en stor PDF kräver inte att detta höjs. |
| `SYNC_WAIT_MS` | `8000` | Hur länge en verktygsförfrågan väntar på sitt jobb innan API:t slutar vänta och returnerar `202` med ett jobb-id att följa via SSE, i millisekunder. Det stoppar inte jobbet. Ange 0 för att vänta på jobbet hur länge det än tar. |
| `MAX_PIPELINE_STEPS` | `20` | Högsta antal steg i en pipeline. Ange 0 för ingen gräns. |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | Största utdata ett pipelinesteg får begära, som bredd gånger höjd i pixlar (standard är 8192 x 8192). Ett steg vars inställningar begär mer nekas innan pipelinen körs. Ange 0 för ingen gräns. |
| `MAX_CANVAS_PIXELS` | `0` (ingen gräns) | Största dukstorlek i pixlar för utdatabilder. Ange 0 för ingen gräns. |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Största utdata som Resize-verktyget får skapa, som bredd gånger höjd i pixlar (standard är 8192 x 8192). Större utdata får ett `400` som namnger gränsen. Ange 0 för ingen pixelgräns; taket på 16383 per sida gäller fortfarande, så 0 når som mest cirka 268 MP. En pipelinekörning kontrollerar också `MAX_PIPELINE_STEP_PIXELS`, så höj båda när ett steg begär mer. |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | Största bredd gånger höjd, i pixlar, som den innehållsmedvetna storleksändringen accepterar som indata eller utdata (25 MP som standard). En större indata eller mål får ett `400` som anger den konfigurerade gränsen. Seam carving är mycket dyrare än en vanlig storleksändring, så detta värde ligger under `MAX_RESIZE_OUTPUT_PIXELS`. Sätt till 0 för ingen pixelgräns; taket på 16383 per sida och 2x-förstoringsgränsen gäller fortfarande. |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | Sekunder som läggs till tidsgränsen för den innehållsmedvetna storleksändringen per källmegapixel, med ett golv på 120 s. Tidsgränsmeddelandet anger bildens megapixlar, den resulterande budgeten och den här inställningen. Sätt till 0 för ingen tidsgräns per bild; tidsfristen för långa jobb (`JOB_TIMEOUT_LONG_S`) gäller fortfarande. |
| `MAX_SVG_SIZE_MB` | `50` | Största SVG som accepteras före sanering, i megabyte. `0` beter sig annorlunda här än i raderna omkring. Det tar bort storleksgränsen före tolkning helt i stället för att höja den, så låt denna vara satt. |
| `MAX_LOGO_SIZE_KB` | `2048` | Största vattenstämpelbild som Watermark Image accepterar, i kilobyte. En större fil får ett `400` som anger storleken och gränsen. Sätt till 0 för ingen gräns. |
| `MAX_SPLIT_GRID` | `100` | Största antal kolumner eller rader som Image Split accepterar per axel. Ett större rutnät får ett `400` som anger gränsen. En begäran är fortfarande begränsad till 400 brickor oavsett detta värde. Sätt till 0 för ingen axelgräns. |
| `MAX_PDF_PAGES` | `0` (obegränsat) | Högsta antal PDF-sidor för konvertering från PDF till bild. Ange 0 för obegränsat. |
| `MAX_VIDEO_DURATION_S` | `0` (obegränsat) | Längsta video som videoverktygen tar emot, i sekunder. Längre filer nekas före bearbetning, med längden och gränsen i felet. Ange 0 för obegränsat. |
| `MAX_AUDIO_DURATION_S` | `0` (obegränsat) | Samma, för ljudverktygen. |
| `STEM_MAX_DURATION_S` | `1200` | Längsta spår som Stem Separation accepterar, i sekunder (20 minuter som standard). Demucs håller hela spåret i minnet flera gånger om, så minnesanvändningen växer med längden. Ett längre spår får ett `400` som anger gränsen. Sätt 0 för obegränsat, och se till att containern har minne för det. |
| `MAX_VIDEO_BITRATE_KBPS` | `0` (obegränsat) | Högsta totala bitrate som videoverktygen tar emot, i kilobit per sekund. Ange 0 för obegränsat. |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | Längsta klipp som Baklänges video tar emot, i sekunder. Omvändningsfiltret buffrar hela klippet innan det skriver bildrutor, så en lång uppladdning tar minne långt utöver sin storlek. Ett längre klipp får en `400` som anger klippets längd och den konfigurerade gränsen. Ange 0 för ingen gräns specifik för omvändning; `MAX_VIDEO_DURATION_S` och jobbets tidsgräns gäller fortfarande. |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Längsta klipp som Uppskala video tar emot, i sekunder. Varje bildruta går genom AI-uppskalaren, så kostnaden växer med klippets längd. Ett längre klipp får en `400` som anger dess längd och gränsen. Ange 0 för ingen gräns; `MAX_VIDEO_DURATION_S` och jobbets tidsgräns gäller fortfarande. |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Flest bildrutor som Uppskala video tar emot i ett klipp, räknat efter avkodning. Bildrutorna ligger på disk som PNG-filer medan jobbet körs. Ange 0 för ingen gräns. |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Största utdatabildruta som Uppskala video skapar, som bredd gånger höjd (standardvärdet motsvarar cirka 4K). En skala som skulle överskrida den får en `400`. Ange 0 för ingen gräns. |
| `PREVIEW_TIMEOUT_S` | `300` | Tidsgräns för att koda ett förhandsvisningsklipp i webbläsaren av en video- eller ljudfil, i sekunder. Dokumentförhandsvisningar använder `LIBREOFFICE_TIMEOUT_S` i stället. Ange 0 för ingen gräns. |
| `LIBREOFFICE_TIMEOUT_S` | `120` | Tidsgräns för en LibreOffice-konvertering (Word, Excel och PowerPoint till PDF, dokumentkonverterarna och dokumentförhandsvisningar), i sekunder. Ange `0` för ingen gräns. |
| `GS_TIMEOUT_S` | `120` | Tidsgräns för en Ghostscript-körning vid PDF-konvertering i Grayscale PDF, PDF/A Convert och Compress PDF, i sekunder. Ange `0` för ingen gräns. Även jobbets tidsgräns gäller (`JOB_TIMEOUT_FAST_S` för Grayscale PDF och PDF/A Convert). |
| `GIF_BG_MAX_FRAMES` | `150` | Högsta antal bildrutor som Ta bort GIF-bakgrund tar emot i en animation. Längre animationer får ett `400` som anger antalet bildrutor. Ange 0 för ingen gräns för bildrutor; en separat pixelbudget gäller fortfarande. |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0` (av) | Tak för adressutrymme, i megabyte, för var och en av dessa hjälpprocesser: ffmpeg, ffprobe, Ghostscript, qpdf, LibreOffice, pandoc och pdfcpu i media- och dokumentmotorerna, samt, för bilder, exiftool, avkodare och kodare för HEIF, JPEG XL och JPEG 2000, RAW-avkodaren och ffmpeg-reservavkodaren. ImageMagick begränsas inte, eftersom det har egna minnesgränser, och inte heller AI-sidecaren. En process som passerar taket avslutas i stället för att driva hela containern in i out-of-memory-mekanismen. Det begränsar virtuellt minne, inte residentminne, så sätt det med god marginal över vad en process verkligen använder. JPEG XL-kodaren behöver mest: en bild på 24 MP krävde cirka 1,8 GB och misslyckades vid 1 GB, och fler trådar eller CPU:er ändrar inte det särskilt mycket. Medan taket är satt hålls HEIF-kodaren till två arbetstrådar, vilket pressar ned en kodning av 24 MP till cirka 0,8 GB till priset av en långsammare kodning. Börja på `2048` och sänk det först efter att du har testat dina största filer. Ange 0 för att stänga av det och förlita dig på containerns minnesgräns. |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | Det största fältet `settings` som en verktygsförfrågan får innehålla, i kilobyte, räknat i UTF-8-byte. Förfrågningar över gränsen får `400`. Ange 0 för ingen gräns. Verkliga verktygsinställningar är mycket mindre än 64 KB, så höj detta bara om en klient skickar ovanligt stora inställningar. |
| `MAX_SUBTITLE_SIZE_MB` | `1` | Största undertextfil (`.srt`, `.vtt`, `.ass`) som Bränn in undertexter och Bädda in undertexter tar emot, i megabyte. Större filer får ett `400` som anger filstorleken och gränsen. Ange 0 för ingen gräns. En undertextfil till en långfilm är oftast långt under 1 MB. |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | Största indata som YAML till JSON, JSON till YAML och XML till CSV tar emot, i megabyte. Större filer får ett `400` som anger den konfigurerade gränsen. Ange 0 för ingen konverteringsspecifik gräns; den gemensamma uppladdningsgränsen (`MAX_UPLOAD_SIZE_MB`) gäller fortfarande. |
| `MAX_CHART_DATA_POINTS` | `100` | Högsta antal datapunkter som Chart Maker ritar från en CSV- eller JSON-indata. Större indata får ett `400` som anger den konfigurerade gränsen. Ange 0 för ingen gräns; SVG:n växer med antalet punkter, så höj bara så långt servern kan skapa PNG:n. |
| `MAX_METADATA_TAG_LENGTH` | `10000` | Längsta värde som Redigera metadata skriver i en enskild tagg (artist, beskrivning, nyckelord och så vidare), i tecken. Längre värden får ett `400` som anger taggen och gränsen. Ange 0 för ingen gräns. Höj det om du lagrar långa bildtexter eller beskrivningar. Ett taggvärde måste också rymmas inom `MAX_SETTINGS_PAYLOAD_KB` och operativsystemets gräns per argument (128 KB på Linux). |

### AI-verktyg {#ai-tools}

Dessa läses av Python-sidecaren. Ställ in dem i containermiljön (eller i `.env` för de publicerade Compose-filerna) och starta om.

| Variabel | Standard | Beskrivning |
|---|---|---|
| `SNAPOTTER_GPU` | (tom) | Sätt till `0`, `false` eller `no` för att hålla alla AI-verktyg på CPU:n även när en GPU finns. Alla andra värden, eller ett tomt fält, låter SnapOtter använda den GPU som upptäcks. Använd det när en liten GPU får slut på minne mitt i ett jobb, eller när ett drivrutinsproblem gör att GPU-körningar misslyckas. Det spelar troligast roll för inbyggda installationer och LXC-installationer, som nu använder GPU:n när pip-hjulet för cuDNN finns. CPU-körningar går långsammare, och `MAX_CPU_UPSCALE_MP` gäller för uppskalning. |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | Mapp med Stable Diffusion 1.5-modellen för inpainting (diffusers-layout) som Objektraderare använder i läget för hög kvalitet. Funktionspaketet `inpaint-hq` lägger den här, så ändra den bara om du förvarar modellen någon annanstans. `MODELS_PATH` sätts av SnapOtter till `ai/models` under datakatalogen. |
| `SD15_INPAINT_STEPS` | `28` | Brusreduceringssteg per radering. Fler steg kan ge mer detaljer och tar proportionellt längre tid. |
| `SD15_INPAINT_STRENGTH` | `0.95` | Hur långt modellen får måla om det maskerade området, från 0 till 1. Lägre värden behåller fler av de ursprungliga pixlarna (området fylls först i från sin omgivning och finjusteras sedan lätt). Högre värden låter modellen måla om friare, och `1` ignorerar omgivningen och målar från brus, vilket oftare hittar på ett nytt objekt. |
| `SD15_INPAINT_GUIDANCE` | `7.0` | Hur starkt modellen följer prompterna. Högre värden följer dem mer bokstavligt; mycket höga värden kan se hårda ut. |
| `SD15_INPAINT_PROMPT` | (tom) | Text som beskriver vad som ska målas in i det raderade området. Tomt fungerar bäst för borttagning, eftersom modellen då fortsätter omgivningen. |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | Text som beskriver vad som ska hållas utanför det raderade området. Standardvärdet styr bort från att måla ett nytt objekt i luckan. |
| `SD15_INPAINT_SEED` | `0` | Slumpfrö. Ett fast frö raderar samma bild och mask på samma sätt varje gång. Ändra det för att få ett annat resultat. |
| `AI_PRELOAD_BUNDLES` | (tom) | Installerar dessa AI-funktionspaket vid start, utan admininloggning. Ange `all` eller en kommaseparerad lista med id:n från [pakettabellen](/sv/api/ai#feature-bundles). Ett okänt id stoppar starten, och ett paket som redan är installerat hoppas över vid nästa start. För en engångsinstallation på en körande server kör du `snapotter-features preload --bundles all` i containern. |

### Fjärr-AI-worker {#remote-ai-worker}

En liten server, till exempel en NAS eller en mini-PC, kan lämna över AI-inferens till en separat maskin med GPU. Den maskinen kör SnapOtter-avbildningen som AI-worker: den tillhandahåller AI-verktygen över HTTP och håller inlästa modeller i minnet mellan förfrågningar. Den kör inget webbgränssnitt, ingen Postgres och ingen Redis. Filer lämnar din SnapOtter-server bara medan ett jobb pågår och raderas på workern innan resultatet skickas tillbaka. Dokumentverktyg körs alltid på själva SnapOtter-servern. Noggrann OCR körs också på workern när den har en egen noggrann OCR-körmiljö installerad för samma SnapOtter-version.

Ställ in dessa på SnapOtter-servern som skickar jobb till workern:

| Variabel | Standard | Beskrivning |
|---|---|---|
| `AI_REMOTE_URL` | (tom) | Adress till AI-workern, till exempel `http://gpu-box.lan:13590`. Tomt kör alla AI-verktyg på den här servern. Endast http- och https-URL:er utan inloggningsuppgifter, frågesträng eller fragment accepteras. AI-verktyg vars paket är installerade på workern visas som installerade här, så paketen behöver inte även finnas på den här servern. |
| `AI_REMOTE_TOKEN` | (tom) | Delad hemlighet som skickas till workern med varje förfrågan. Krävs när `AI_REMOTE_URL` pekar på något annat än loopback-adressen. Använd samma värde som på workern, till exempel från `openssl rand -hex 32`. Accepteras även som `AI_REMOTE_TOKEN_FILE` för Docker- och Kubernetes-hemligheter. |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | Hur länge, i millisekunder, det väntas på att workern tar emot en anslutning innan den ges upp för det jobbet. Standardvärdet ger tid åt en worker som väcks från viloläge via Wake-on-LAN. |
| `AI_REMOTE_FALLBACK` | `local` | Vad som händer när workern inte svarar i tid. `local` kör jobbet på den här servern om dess paket är installerat här. `none` låter jobbet misslyckas med ett 503-fel. Med båda inställningarna misslyckas ett jobb vars paket bara är installerat på workern så länge workern inte går att nå. |

Ställ in dessa på workern:

| Variabel | Standard | Beskrivning |
|---|---|---|
| `SNAPOTTER_ROLE` | (tom) | Sätt till `ai-worker` för att starta containern som AI-worker i stället för SnapOtter-appen. Workern hoppar över databasinställningen, tillämpar fortfarande `PUID` och `PGID`, förbereder AI-miljön och startar sedan workerservern. Alla andra värden stoppar containern med ett fel. |
| `AI_REMOTE_TOKEN` | (tom) | Samma delade hemlighet som på SnapOtter-servern. Workern vägrar starta utan den, eftersom den lyssnar på alla nätverksgränssnitt. |
| `AI_REMOTE_PORT` | `13590` | Port som workern lyssnar på. |
| `AI_REMOTE_HOST` | `0.0.0.0` | Adress som workern lyssnar på inne i containern. Sätt `127.0.0.1` för att bara ta emot anslutningar från samma maskin, vilket också tar bort kravet på token. |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | Största förfrågan i byte som workern tar emot, indatafiler inräknade. Större förfrågningar får ett 413-fel. |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | Accurate OCR-förfrågningar som får vänta bakom den som körs på workern. Över detta svarar workern `503` innan uppladdningen lagras och servern faller tillbaka till sin egen runtime när `AI_REMOTE_FALLBACK` tillåter det. Ange 0 för ingen kögräns. |
| `AI_PRELOAD_BUNDLES` | (tom) | Installerar dessa AI-funktionspaket på workern innan den tar emot förfrågningar, utan databas eller administratörsinloggning. Ange `all` eller en kommaseparerad lista med id:n från [pakettabellen](/sv/api/ai#feature-bundles). Paket som redan är installerade hoppas över. Workern hoppar över `ocr`, eftersom den noggranna OCR-körmiljön har ett eget installationsprogram som den här inställningen inte kör. |

För att starta en worker på en maskin med NVIDIA-GPU laddar du ned `docker/docker-compose-ai-worker.yml` från den version du kör, lägger `AI_REMOTE_TOKEN` och `AI_PRELOAD_BUNDLES` i en `.env`-fil bredvid och startar den med `docker compose -f docker-compose-ai-worker.yml up -d`. Ställ sedan in `AI_REMOTE_URL` och samma `AI_REMOTE_TOKEN` på din SnapOtter-server och starta om den. Workern svarar på `GET /livez` utan token, och det är vad dess hälsokontroll använder.

**Noggrann OCR på en worker.** Workerns `AI_PRELOAD_BUNDLES` hoppar över `ocr`, eftersom det noggranna paketet har ett eget signerat installationsprogram. Installera det en gång med SnapOtter-avbildningen från samma utgåva som workern, på workerns datavolym, medan workern är stoppad:

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

Den tillfälliga containern kör den vanliga appen med sina inbyggda databaser medan installationsprogrammet arbetar, och paketet ligger kvar på den delade datavolymen. Starta workern igen när installationen är klar; `/v1/capabilities` rapporterar då `ocrRuntime.available: true`. Körmiljön är knuten till SnapOtter-versionen, så upprepa det här steget efter att du uppgraderat workern.

Workern talar okrypterad HTTP. Håll den på ett betrott nätverk eller VPN, eller sätt en omvänd proxy med TLS framför den, och publicera aldrig dess port på internet.

**Wake-on-LAN.** En worker som sover mellan jobben kan väckas av den första förfrågan. Aktivera Wake-on-LAN i workerns firmware och operativsystem, och låt din router eller ett litet hjälpverktyg skicka magic packet när trafik till workerns adress kommer in. SnapOtter väntar upp till `AI_REMOTE_CONNECT_TIMEOUT_MS` på att workern svarar. Höj värdet om din maskin tar längre tid att vakna, och låt `AI_REMOTE_FALLBACK` stå kvar på `local` om jobb ska fortsätta köras medan workern sover eller är avstängd.

### Motorer {#engines}

SnapOtter slår upp varje bearbetningsprogram på `$PATH` inuti containern, så dessa förblir tomma om du inte monterar ett eget bygge.

| Variabel | Standard | Beskrivning |
|---|---|---|
| `FFMPEG_PATH` | (tom) | Sökväg till binären `ffmpeg` bakom video- och ljudverktygen. |
| `FFPROBE_PATH` | (tom) | Sökväg till `ffprobe`, som läser mediefiler innan de bearbetas. Peka den mot samma bygge som `FFMPEG_PATH`. |
| `QPDF_PATH` | (tom) | Sökväg till `qpdf`, som används av PDF-verktygen och för att kontrollera uppladdade PDF-filer. |
| `SOFFICE_PATH` | (tom) | Sökväg till LibreOffice `soffice`, som används för konvertering av kontorsdokument. |
| `PDFCPU_PATH` | (tom) | Sökväg till `pdfcpu`, som används av vissa PDF-verktyg. |
| `GS_PATH` | (tom) | Sökväg till Ghostscripts `gs`, som används av PDF-verktygen och PDF-OCR. |
| `PANDOC_PATH` | (tom) | Sökväg till `pandoc`, som används vid dokumentkonverteringar. |
| `TESSERACT_PATH` | (tom) | Sökväg till `tesseract`, som används av OCR-verktygen och PDF-OCR. |
| `CAIRE_PATH` | (tom) | Sökväg till `caire`, som används vid innehållsmedveten storleksändring. |
| `SNAPOTTER_FONT_FILE` | (tom) | Typsnittsfil för text som ritas på video (bränn in undertexter, vattenstämpla video). Tom använder det första typsnitt som avbilden hittar. |
| `SNAPOTTER_FONT_FAMILY` | (tom) | Familjenamn för `SNAPOTTER_FONT_FILE`. Tom betyder `Sans`. |
| `SNAPOTTER_HW_ACCEL` | (tom) | Familj för hårdvarukodare för video, `nvenc` eller `vaapi`. Tom kodar i mjukvara. |

`SNAPOTTER_HW_ACCEL` kräver en ffmpeg byggd med den kodarfamiljen, och ffmpeg i avbilden har ingen av dem. Med avbildens egen binär faller inställningen tillbaka på mjukvarukodning och säger det i startloggen. För att använda den, montera ditt eget ffmpeg-bygge, peka `FFMPEG_PATH` och `FFPROBE_PATH` mot det och ge containern GPU-enheten. För `nvenc`, ange även `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`: avbilden ber bara om `compute,utility`, och utan `video` monterar NVIDIA-körmiljön inte kodningsbiblioteket, så kodaren listas men varje kodning misslyckas. En sökvägsöverskrivning som inte finns eller inte är körbar nämns också i startloggen, och varje jobb som behöver den binären misslyckas tills du rättar sökvägen eller tar bort inställningen.

De publicerade Compose-filerna skickar vidare alla dessa från `.env`, så det räcker att sätta dem där.

### Rensning {#cleanup}

| Variabel | Standard | Beskrivning |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | Hur länge osparade bearbetningsresultat (råa uppladdningar och verktygsutdata) behålls innan de raderas automatiskt. Filer som du uttryckligen sparar i filbiblioteket påverkas inte och finns kvar tills du raderar dem. |
| `CLEANUP_INTERVAL_MINUTES` | `60` | Hur ofta rensningsjobbet körs. |
| `JOBS_RETENTION_DAYS` | `30` | Antal dagar en avslutad jobbpost (slutförd, misslyckad eller avbruten) behålls innan gallringen, som körs var 6:e timme, raderar den. En administratör kan åsidosätta det under Settings > System. Användare och team under juridisk spärr behåller sina. Ange 0 för att behålla dem för alltid. |
| `AUDIT_RETENTION_DAYS` | `0` (för alltid) | Antal dagar granskningsloggposter behålls. Samma regler för åsidosättning och juridisk spärr. Inget raderas medan manipuleringsskyddad granskningsloggning är på. Ange 0 för att behålla dem för alltid. |

### Enterprise-licens {#enterprise-license}

| Variabel | Standard | Beskrivning |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | (tom) | Licensnyckel som låser upp enterprise-funktionerna, till exempel SAML, SCIM och S3-lagring. Läses vid start, så starta om efter att du ändrat den. En ogiltig eller utgången nyckel loggar en varning och servern körs utan dem. I containern kan du i stället montera den via `SNAPOTTER_LICENSE_KEY_FILE` (se [Docker secrets](/sv/guide/security#docker-secrets)). |

### Utseende {#appearance}

| Variabel | Standard | Beskrivning |
|---|---|---|
| `DEFAULT_THEME` | `light` | Standardtema för nya sessioner. `light`, `dark` eller `system`. |
| `DEFAULT_LOCALE` | `en` | Standardspråk för gränssnittet. |
| `DEFAULT_TOOL_VIEW` | `sidebar` | Standardlayout för verktyg. `sidebar` eller `fullscreen`. |
| `DISABLED_TOOLS` | (tom) | Kommaseparerade verktygs-ID:n som döljs vid första starten, till exempel `resize,crop,convert`. Anger värdet för Inställningar > Verktyg endast vid första starten, så en senare ändring av en administratör gäller; tomt inaktiverar inget. Okända ID:n ignoreras med en varning vid start. Att inaktivera ett basverktyg inaktiverar även dess konverterings- och komprimeringsförval. |
| `DISABLE_AI_TOOLS` | `false` | Sätt till `true` för att dölja alla AI-verktyg från rutnätet och sökningen, neka deras API-väg och hoppa över dem i pipelines och batchkörningar. Läses vid start, så starta om efter ändring. Inställningar > AI-funktioner slutar erbjuda installationer medan den är på; en administratör kan inte åsidosätta den under Inställningar > Verktyg. |

### Docker-behörigheter {#docker-permissions}

| Variabel | Standard | Beskrivning |
|---|---|---|
| `PUID` | `999` | Kör containerprocessen som detta UID. Ange så att det matchar din värdanvändare för bind-monteringar (`id -u`). Kräver ett skrivbart rotfilsystem; se [säkerhetsguiden](/sv/guide/security#why-read-only-is-not-set). Om ID:t inte kan tillämpas stoppas containern med ett fel i stället för att starta som 999. |
| `PGID` | `999` | Kör containerprocessen som detta GID. Ange så att det matchar din värdgrupp för bind-monteringar (`id -g`). Kräver ett skrivbart rotfilsystem; se [säkerhetsguiden](/sv/guide/security#why-read-only-is-not-set). Om ID:t inte kan tillämpas stoppas containern med ett fel i stället för att starta som 999. |

## Docker-exempel {#docker-example}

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

## Volymer {#volumes}

Docker Compose-stacken använder fyra volymer:

- `/data` (app) - AI-modeller, Python-venv och användarfiler. Montera denna för att behålla uppladdade filer och installerade AI-paket mellan omstarter.
- `/tmp/workspace` (app) - Temporär lagring för filer som bearbetas. Denna kan vara efemär, men en montering hindrar containerns skrivbara lager från att fyllas.
- `SnapOtter-pgdata` (postgres) - Datakatalog för PostgreSQL. Den innehåller all relationsdata (användare, inställningar, pipelines, jobb, granskningslogg). Säkerhetskopiera via `pg_dump` eller volymögonblicksbild.
- `SnapOtter-redisdata` (redis) - Redis append-only-fil för hållbara jobbköer.
