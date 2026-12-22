---
description: "Tutte le variabili d'ambiente di SnapOtter con i valori predefiniti. Configuri autenticazione, storage, modelli AI, analytics e altro."
i18n_source_hash: f3ba5485485e
i18n_provenance: human
i18n_output_hash: 529ca2c57783
i18n_hash_version: 2
---

# Configurazione {#configuration}

Tutta la configurazione avviene tramite variabili d'ambiente. Ogni variabile ha un valore predefinito sensato, quindi SnapOtter funziona subito senza impostarne alcuna.

## Variabili d'ambiente {#environment-variables}

### Server {#server}

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `PORT` | `1349` | Porta su cui il server è in ascolto. |
| `HOST` | `0.0.0.0` | Indirizzo IP su cui il server è in ascolto. Su una rete bridge (il valore predefinito per `docker run` e Compose) mantenga `0.0.0.0` (o `::`), altrimenti le porte pubblicate smettono di funzionare. In un'installazione nativa o con un container sulla rete host, `127.0.0.1` tiene l'API fuori dalla rete; per l'accesso remoto, anteponga un reverse proxy. La [modalità embedded](#embedded-mode) funziona solo con `0.0.0.0`, `::` o `127.0.0.1`, perché il suo controllo di avvio chiama `127.0.0.1`. Con qualsiasi altro indirizzo, `::1` compreso, il container non risulta mai avviato, e un crash successivo lo ferma invece di riavviare il server. Qualsiasi valore che non sia un indirizzo IP, `localhost` compreso, arresta il server all'avvio. |
| `BASE_PATH` | (vuoto) | Percorso pubblico di deployment, ad es. `/snapotter`. Se vuoto o `/`, il servizio risponde alla radice del dominio. Applicato a runtime; non è necessario ricostruire l'immagine. |
| `RATE_LIMIT_PER_MIN` | `1000` | Numero massimo di richieste al minuto per IP. Imposti 0 per disattivare il rate limiting. |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | Numero massimo di richieste al minuto per IP agli endpoint di gestione delle chiavi API (elenco, creazione, revoca). Le chiavi in uso per le chiamate agli strumenti non sono interessate. Imposti `0` per nessun limite. |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | Numero massimo di richieste batch al minuto per IP a `/api/v1/tools/{section}/{toolId}/batch`. Un batch contiene molti file, quindi ha un proprio limite. Imposti `0` per nessun limite. |
| `CORS_ORIGIN` | (vuoto) | Origini consentite per CORS, separate da virgole, oppure vuoto per consentire solo la stessa origine. |
| `LOG_LEVEL` | `info` | Livello di dettaglio dei log. Uno tra: `fatal`, `error`, `warn`, `info`, `debug`, `trace`. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Quali peer possono impostare l'IP del client tramite `X-Forwarded-For`. Il valore predefinito si fida solo di un peer su rete privata, quindi un reverse proxy su una rete Docker o su una LAN è considerato attendibile, mentre l'header falsificato di un client pubblico no. Imposti `true` solo quando un proxy sotto il Suo controllo si trova davanti a un indirizzo pubblico. |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | Imposta `off` per avviare una nuova istanza con "Analisi di prodotto anonime" disattivata, così non invia nulla fin dal primo avvio. La variabile fornisce il valore dell'impostazione solo finché nessuno ne ha scelto uno. Una volta salvata l'impostazione, da un amministratore o da questa variabile, modificare la variabile non ha alcun effetto; un amministratore può comunque attivare le analytics in Impostazioni > Sistema > Privacy. |

### Autenticazione {#authentication}

I booleani qui sotto accettano solo `true` e `false`, tranne `AUTH_ENABLED`, che accetta anche `optional`, `sso`. Qualsiasi altro valore, `1` o `yes` o `on`, non supera la validazione e il server termina prima di mettersi in ascolto.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `AUTH_ENABLED` | `true` | Richiede un login. Imposta `false` per funzionare senza alcun account. Il visitatore viene quindi eseguito con il ruolo anonimo configurato, admin per impostazione predefinita, quindi limita quel valore a una rete attendibile. Imposta `optional` per tenere l'app aperta senza login mentre una voce di accesso nella barra superiore consente comunque a un amministratore di entrare e uscire. Abbinalo a un `ANONYMOUS_ROLE` limitato, come user, così i visitatori anonimi non possono modificare le impostazioni dell'istanza.  Imposta `sso` per disattivare l'accesso locale con password e inviare la pagina di accesso direttamente al provider OIDC o SAML configurato; richiede che `OIDC_ENABLED` o `SAML_ENABLED` sia true, e la variabile di accesso di emergenza a tempo limitato qui sotto è l'unico modo per rientrare se il provider si guasta. |
| `SSO_BREAK_GLASS_UNTIL` | (vuoto) | Finestra di recupero per `AUTH_ENABLED=sso`. Impostala su un timestamp ISO 8601 futuro con fuso orario, ad esempio `2026-12-31T18:00:00Z`, per consentire agli account amministratore di accedere con una password locale fino a quel momento su `/login?local=1`. Gli account non amministratore restano bloccati. La finestra scade da sola, richiede un riavvio per essere modificata e registra un avviso all'avvio e a ogni utilizzo, quindi non può diventare un bypass permanente silenzioso. Lasciala vuota quando il provider funziona. |
| `ANONYMOUS_ROLE` | `admin` | Ruolo assegnato all'utente anonimo sintetico mentre l'autenticazione è disattivata. Il valore predefinito `admin` mantiene l'accesso completo a ogni richiesta, il comportamento storico. Un ruolo limitato come `user` può eseguire i tool, ma non può modificare le impostazioni dell'istanza né gestire utenti. Un'istanza senza login è un unico utente condiviso, quindi la libreria di file condivisa, le pipeline salvate, le pianificazioni, le chiavi API, la cronologia dei job e l'annullamento dei job vengono trattenuti. Le preferenze restano una riga condivisa. Chi ha bisogno di pipeline salvate, pianificazioni, chiavi API, cronologia dei job o annullamento dei job dovrebbe abilitare l'autenticazione. Il ruolo deve esistere e mantenere `tools:use` e `files:own`, altrimenti i visitatori non possono eseguire nulla. |
| `DEFAULT_USERNAME` | `admin` | Nome utente dell'account amministratore iniziale. Usato solo al primo avvio. |
| `DEFAULT_PASSWORD` | `admin` | Password dell'account amministratore iniziale. La cambi dopo il primo accesso. |
| `MAX_USERS` | `0` (illimitato) | Numero massimo di account utente registrati. Imposti 0 per nessun limite. |
| `SESSION_DURATION_HOURS` | `168` | Durata della sessione di login in ore (il valore predefinito è 7 giorni). |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | Imposti `true` per saltare la richiesta obbligatoria di cambio password al primo accesso. |
| `LOGIN_ATTEMPT_LIMIT` | `30` | Numero massimo di richieste di login al minuto per IP. I tentativi successivi ricevono un `429` fino alla fine del minuto. Gli errori ripetuti per un singolo nome utente di solito raggiungono prima `LOGIN_THROTTLE_MAX_FAILURES`. Un amministratore può sostituirlo in Impostazioni > Sistema. Imposti `0` per nessun limite. Una build da sorgente parte da 10. |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | Numero di login con password falliti che un singolo nome utente può avere entro `LOGIN_THROTTLE_WINDOW_S` prima che i tentativi successivi ricevano un `429`, da qualunque IP provengano. Vengono riammessi man mano che i fallimenti più vecchi escono dalla finestra. Imposti 0 per disattivare la limitazione. |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | Durata di quella finestra, in secondi. Deve essere almeno 1; il server si rifiuta di avviarsi con 0. |

### Storage {#storage}

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` oppure `s3`. S3 e MinIO richiedono una licenza con la funzione s3_storage e le variabili `S3_*` riportate più avanti. |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | Stringa di connessione a PostgreSQL e connessione su cui viene servita ogni richiesta. Dalla versione 2.3.0 in poi, impostando anche `DATABASE_MIGRATION_URL` diventa il ruolo di runtime a privilegi minimi, con DML sulle tabelle dell'app e nient'altro. Lo stack Compose la punta al proprio servizio `postgres`; la lasci non impostata per avviare il PostgreSQL del container; `REDIS_URL` decide Redis separatamente. Per connettersi tramite un socket unix, indichi la directory del socket in `host`, come in `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`, e monti quella directory nel container. |
| `DATABASE_MIGRATION_URL` | (vuoto) | Connessione privilegiata, usata solo durante l'avvio per eseguire le migrazioni e concedere i privilegi al ruolo di runtime, poi chiusa prima della prima richiesta. Se la lascia vuota, SnapOtter funziona con un solo ruolo, e `DATABASE_URL` svolge entrambi i compiti. Vedere [Ruoli a privilegi minimi](/it/guide/database#least-privilege-roles). |
| `REDIS_URL` | `redis://localhost:6379` | Stringa di connessione a Redis (usata per le code di job BullMQ). Compose la punta al proprio servizio `redis`. Per un socket unix, usi `unix:///run/redis/redis.sock?db=5` (aggiunga `&password=...` se Redis ne richiede una) e monti il socket nel container. |
| `WORKSPACE_PATH` | `./tmp/workspace` | Directory per i file temporanei durante l'elaborazione. Ripulita automaticamente. L'immagine imposta `/tmp/workspace`. |
| `FILES_STORAGE_PATH` | `./data/files` | Directory per i file utente persistenti (immagini caricate, risultati salvati). L'immagine imposta `/data/files`. |
| `MAX_STORAGE_PER_USER_MB` | `5000` | Limite in megabyte per ciò che ogni utente conserva nella libreria File. Un salvataggio che lo supererebbe viene rifiutato indicando lo spazio usato e il limite. Una quota impostata sull'utente lo sostituisce. Imposti 0 per nessun limite. |

### Storage a oggetti S3 {#s3-object-storage}

Letto solo quando `STORAGE_MODE=s3`. Se manca una delle tre variabili obbligatorie, l'avvio non riesce e indica il nome della variabile omessa.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `S3_BUCKET` | (vuoto) | Bucket che contiene upload e output. Obbligatorio. |
| `S3_ACCESS_KEY_ID` | (vuoto) | Chiave di accesso. Obbligatoria. Nel container può invece montarla come file, tramite `S3_ACCESS_KEY_ID_FILE`. |
| `S3_SECRET_ACCESS_KEY` | (vuoto) | Chiave segreta. Obbligatoria. Stessa convenzione dei file: `S3_SECRET_ACCESS_KEY_FILE`. |
| `S3_REGION` | `us-east-1` | Regione del bucket. |
| `S3_ENDPOINT` | (vuoto) | Endpoint personalizzato per MinIO, R2, Backblaze e altri storage compatibili con S3. Se vuoto, si usa AWS. |
| `S3_FORCE_PATH_STYLE` | `false` | Imposti `true` per MinIO e per tutto ciò che richiede `endpoint/bucket/key` invece dell'indirizzamento virtual-host. |
| `S3_PREFIX` | (vuoto) | Prefisso delle chiavi, così un solo bucket può ospitare più istanze. |

### Cifratura a riposo {#encryption-at-rest}

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | (vuoto) | 64 caratteri esadecimali (32 byte). Cifra le impostazioni sensibili salvate nel database. Qualsiasi valore che non sia di 64 caratteri esadecimali viene rifiutato all'avvio. |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | (vuoto) | La chiave che sta sostituendo, nello stesso formato. Imposti entrambe durante una rotazione, così le righe esistenti si decifrano ancora, poi rimuova questa. |

### Modalità embedded {#embedded-mode}

Se avvia l'immagine senza `DATABASE_URL` e senza `REDIS_URL`, questa avvia al proprio interno PostgreSQL 17 e Redis, associati al loopback, con tutti i dati sul volume `/data`. Ogni servizio segue la propria variabile: punti `DATABASE_URL` a un PostgreSQL gestito e lasci `REDIS_URL` non impostata per tenere solo Redis nel container, o il contrario. È la forma necessaria a una piattaforma con volumi SMB, come Azure Container Apps, dove PostgreSQL non può collocare la propria directory dati ma Redis non ha questo limite; l'avvio rifiuta una directory dati su SMB/CIFS con un errore che nomina `DATABASE_URL`. Ripristina così l'esperienza a singolo comando `docker run` per l'avvio rapido, l'homelab e gli aggiornamenti dalla 1.x. È un percorso di comodità, non un deployment di produzione: in produzione, esegua lo stack Compose a 3 container con PostgreSQL e Redis separati. La modalità embedded richiede di eseguire il container come root ed è incompatibile con i runtime a UID arbitrario (OpenShift, Kubernetes `runAsNonRoot`); lì usi Compose.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `EMBEDDED` | `auto` | Avvia il database nel container il cui URL non è impostato: senza nessuno dei due partono entrambi, e con uno impostato l'altro servizio resta qui. Imposti `0` per disattivarla (l'app allora termina subito se non è impostato alcun `DATABASE_URL`/`REDIS_URL` esterno, invece di avviare silenziosamente un database interno al container). |
| `REDIS_MAXMEMORY` | `512mb` | Limite di memoria per il Redis embedded (solo in modalità embedded). Lo riduca sugli host con poca memoria, come un Raspberry Pi. |
| `EMBEDDED_PG_PORT` | `5432` | Porta di loopback per il PostgreSQL embedded (solo in modalità embedded). La modifichi solo quando il container condivide una rete in cui la porta 5432 è già occupata, come con `--network host`. Deve essere diversa da `EMBEDDED_REDIS_PORT` e superiore a 1023, perché PostgreSQL viene eseguito come utente non privilegiato, che non può associarsi a una porta privilegiata sulla rete host. |
| `EMBEDDED_REDIS_PORT` | `6379` | Lo stesso, per il Redis embedded, che viene anch'esso eseguito come utente non privilegiato. |
| `EMBEDDED_DB_PASSWORDS` | (vuoto) | Imposti `1` per generare al prossimo avvio password casuali per i ruoli del PostgreSQL embedded e per Redis, conservate in `/data/.embedded-db-secrets`. Da quel momento i login via TCP le richiedono. Su un volume creato per la prima volta dalla 2.3.0 o successive, il superuser di PostgreSQL non può accedere affatto via TCP; su un volume più vecchio il proprietario del database è il superuser, ed è la sua password a proteggerlo. La usi ogni volta che altri programmi condividono la rete del container, ad esempio con `--network host`. Resta attiva per quel volume: le password vengono usate a ogni avvio anche se rimuove questa variabile, ed eliminare `/data/.embedded-db-secrets` Le fa ottenere solo password nuove, oppure un avvio che fallisce se la variabile non è impostata. Se il container non si avvia perché uno di quei file è danneggiato, elimini quel file con `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` e avvii di nuovo il container; l'avvio successivo ne crea uno nuovo. La variabile accetta `1`, `0` o vuoto, e qualsiasi altro valore interrompe l'avvio. |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | Secondi di attesa dell'avvio perché il Redis embedded risponda a `PING` prima di rinunciare. Allo scadere il container si ferma e ne registra il motivo, invece di bloccarsi. Secondi interi da 1 a 999999; non esiste un valore illimitato, perché attendere all'infinito è proprio il guasto che questo limite serve a evitare. Lo aumenti solo se un host lento lo fa scattare. |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | Lo stesso, per il PostgreSQL embedded. Il conteggio parte dopo il termine di `initdb` al primo avvio, quindi copre l'avvio del server e il crash recovery, non la creazione iniziale del database. |

Aggiornamento dalla 1.x: collochi il Suo vecchio `snapotter.db` in `/data/snapotter.db` nel volume e la modalità embedded lo importa nel PostgreSQL embedded al primo avvio. L'importazione viene eseguita una sola volta; gli avvii successivi la saltano.

Nota sulla telemetria: la modalità embedded eredita l'impostazione predefinita di analytics dell'immagine, come qualsiasi altra configurazione. L'immagine pubblicata include le analytics attive; per disattivarle, compili con `--build-arg SNAPOTTER_ANALYTICS=off`, imposti `SNAPOTTER_ANALYTICS_DEFAULT=off` prima del primo avvio, oppure usi l'opt-out dell'amministratore nell'app.

### Limiti di elaborazione {#processing-limits}

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0` (illimitato) | Dimensione massima del file per upload in megabyte. Imposti 0 per nessun limite. L'immagine pubblicata include `0`; una build da sorgente parte da 100. |
| `MAX_BATCH_SIZE` | `0` (illimitato) | Numero massimo di file in una singola richiesta batch. Imposti 0 per nessun limite. L'immagine pubblicata include `0`; una build da sorgente parte da 100. |
| `MAX_URLS_PER_REQUEST` | `50` | Numero massimo di URL che una singola richiesta di importazione da URL (`/api/v1/fetch-urls`) può recuperare. Una richiesta che lo supera riceve un `400` che indica il limite. Imposti 0 per nessun limite. |
| `AUDIT_LOG_MAX_LIMIT` | `100` | La pagina più grande accettata da `GET /api/v1/audit-log`. Una richiesta che la supera riceve un `400` che nomina il limite. Aumentalo per un'esportazione massiva, oppure impostalo a 0 per nessun limite. |
| `CONCURRENT_JOBS` | `0` (auto) | Numero di job batch eseguiti in parallelo. Imposti 0 per il rilevamento automatico in base ai core CPU disponibili. |
| `MAX_MEGAPIXELS` | `0` (nessun limite dell'app) | Risoluzione massima consentita per le immagini, in megapixel. Imposti 0 per rimuovere il limite proprio di SnapOtter. Il decoder delle immagini rifiuta comunque qualsiasi immagine oltre circa 268 MP (16383 x 16383 pixel), quindi un valore superiore a 268 non ha alcun effetto aggiuntivo. |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | Immagine più grande, in pixel, accettata dall'OCR delle immagini. Un caricamento più grande riceve un `400` prima che il lavoro venga accodato, e l'errore indica il limite e le dimensioni dell'immagine. Imposti 0 per rimuovere il limite specifico dell'OCR; il decoder delle immagini rifiuta comunque qualsiasi immagine oltre circa 268 MP. |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Immagine o maschera più grande, in pixel, accettata da Object Eraser per l'inpainting. Un caricamento più grande riceve un `400` con `IMAGE_TOO_LARGE` prima che il lavoro venga accodato, e un lavoro in coda oltre il limite viene rifiutato dal worker. Imposta 0 per rimuovere il limite specifico dell'inpainting; il decoder delle immagini rifiuta comunque qualsiasi immagine oltre circa 268 MP. |
| `MAX_OCR_PDF_PAGES` | `50` | Numero massimo di pagine che una richiesta di OCR PDF può selezionare. Una selezione maggiore riceve un `400` che nomina il limite. Imposta a 0 per nessun limite di pagine; il tetto dei byte di output e la scadenza del lavoro si applicano comunque. |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Numero massimo di pagine che il PDF Editor apre o salva. Un documento più grande riceve un `413`. Imposti 0 per nessun limite di pagine. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Numero massimo di oggetti di modifica (caselle di testo, annotazioni, oscuramenti e così via) che un salvataggio del PDF Editor può contenere. Imposti 0 per nessun limite. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | File più grande, in MB, che può aggiungere a una sessione del PDF Editor: un'immagine, un PDF da inserire o un allegato. I certificati per la firma sono sempre limitati a 100 KB. Imposti 0 per nessun limite. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Documento di modifica più grande, in MB, che un salvataggio del PDF Editor può inviare. Uno più grande riceve un `413`. Almeno 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Numero massimo di sessioni del PDF Editor che un utente può tenere aperte contemporaneamente. Aprirne un'altra restituisce un `429` finché una non viene chiusa o scade. Con l'autenticazione disattivata, il limite vale per tutti insieme. Imposti 0 per nessun limite. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Numero massimo di file (immagini, PDF, allegati, certificati) che una sessione del PDF Editor può contenere. Imposti 0 per nessun limite. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | Per quanto tempo una sessione inattiva del PDF Editor conserva la copia caricata e i file aggiunti. Ogni azione nell'editor la prolunga. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Directory, separate da due punti, in cui il PDF Editor cerca i suoi font Noto. Un font non installato ripiega sul font standard più vicino e l'editor lo segnala con un avviso. |
| `MAX_CPU_UPSCALE_MP` | `4` | Input più grande, in megapixel, che l'upscaling AI accetta su un host senza GPU. L'output ingrandito è inoltre limitato a 16 volte questo valore (64 MP per impostazione predefinita), quindi un fattore di scala alto riduce ulteriormente il limite di input. Un'immagine più grande viene ridotta per rientrare prima dell'upscaling; se ciò lasciasse il risultato non più grande dell'originale, la richiesta viene invece rifiutata. Lanczos salta il limite di input ma non quello di output. Imposti 0 per nessun limite, che richiede molta RAM: RealESRGAN costruisce sempre internamente un buffer 4x. |
| `MAX_WORKSPACE_SIZE_GB` | `0` (illimitato) | Limite in GB sulla dimensione complessiva di upload e risultati memorizzati nel workspace. Una volta superato, upload e richieste agli strumenti ricevono un 503 finché i file non scadono dopo `FILE_MAX_AGE_HOURS`. Imposti 0 per nessun limite; l'archiviazione locale rifiuta comunque le scritture con un 503 quando il disco ha meno di 0,5 GB liberi. L'immagine pubblicata include `0`; una build da sorgente parte da 10. |
| `MAX_WORKER_THREADS` | `0` (auto) | Numero massimo di worker thread per l'elaborazione delle immagini. Imposti 0 per il rilevamento automatico in base ai core CPU disponibili. |
| `PROCESSING_TIMEOUT_S` | `0` (nessun limite) | Timeout per ogni chiamata al sidecar Python che esegue gli strumenti AI, in secondi. Imposti 0 per nessun limite. Non limita i job di immagini, PDF o media; questo è compito di `JOB_TIMEOUT_FAST_S` e `JOB_TIMEOUT_LONG_S`. |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Secondi di inattività del sidecar AI Python e del runtime OCR accurato prima che terminino e liberino la loro memoria (circa 1,3 GB e 0,7 GB una volta a regime). Il processo Python degli strumenti per documenti usa la stessa finestra. Ciascuno ripartirà alla richiesta successiva, quindi la prima chiamata dopo un'uscita per inattività paga il costo di avvio delle librerie, qualche secondo. Imposti 0 per mantenerli in esecuzione. Il valore predefinito corrisponde a `AI_SESSION_IDLE_TIMEOUT`, così i modelli caricati non vengono scaricati prima di quanto indichi quell'impostazione. Se aumenta `AI_SESSION_IDLE_TIMEOUT`, aumenti di conseguenza anche questo valore. |
| `AI_SESSION_IDLE_TIMEOUT` | `0` (auto) | Secondi per cui un modello AI caricato resta in cache nel sidecar dopo l'ultimo utilizzo. Auto è 600. Letto dal sidecar Python, che scarta anche tutti i modelli in cache quando termina dopo `AI_SIDECAR_IDLE_TIMEOUT`. |
| `AI_SESSION_CACHE_BYTES` | `0` (auto) | Budget di memoria per i modelli AI in cache, in byte. Auto è il 40% della memoria della GPU, e nessuna cache su un host solo CPU. Lo imposti su un host CPU per mettere in cache i modelli in RAM; lo imposti a 1 per disattivare la cache su un host GPU. Letto dal sidecar Python. |
| `MAX_AI_JOBS_PER_USER` | `5` | Job AI su singolo file che un utente può avere in coda o in esecuzione contemporaneamente. Quelli in più ricevono un `429` finché uno non termina. Il pool AI esegue un job alla volta, quindi questo impedisce a un utente di occuparlo. Le esecuzioni AI in batch e pipeline non contano. Imposti 0 per nessun limite. |
| `JOB_TIMEOUT_FAST_S` | `120` | Scadenza per un singolo job sui pool veloci (strumenti per immagini e documenti), in secondi. Un job che dura di più fallisce con un errore di timeout. Imposti 0 per nessun limite. |
| `JOB_TIMEOUT_LONG_S` | `7200` | Scadenza per un singolo job sui pool lunghi (strumenti AI e media, più qualsiasi strumento contrassegnato come di lunga durata), in secondi. Imposti 0 per nessun limite. L'OCR PDF Balanced e Best estende la propria scadenza in base al numero di pagine (2 e 5 minuti a pagina), fino a 6 ore, quindi per un PDF di grandi dimensioni non serve aumentare questo valore. |
| `SYNC_WAIT_MS` | `8000` | Per quanto tempo una richiesta a uno strumento attende il proprio job prima che l'API smetta di attendere e restituisca `202` con un ID del job da seguire tramite SSE, in millisecondi. Non interrompe il job. Imposti 0 per attendere il job per tutto il tempo necessario. |
| `MAX_PIPELINE_STEPS` | `20` | Numero massimo di passaggi in una pipeline. Imposti 0 per nessun limite. |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | Output più grande che un passaggio della pipeline può richiedere, come larghezza per altezza in pixel (il valore predefinito è 8192 x 8192). Un passaggio le cui impostazioni ne richiedono di più viene rifiutato prima dell'esecuzione della pipeline. Imposti 0 per nessun limite. |
| `MAX_CANVAS_PIXELS` | `0` (nessun limite) | Dimensione massima del canvas in pixel per le immagini in output. Imposti 0 per nessun limite. |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Output più grande che lo strumento Resize può produrre, come larghezza per altezza in pixel (il valore predefinito è 8192 x 8192). Un output più grande riceve un `400` che nomina il limite. Imposti 0 per nessun limite di pixel; il tetto di 16383 per lato vale ancora, quindi 0 arriva al massimo a circa 268 MP. Un'esecuzione della pipeline controlla anche `MAX_PIPELINE_STEP_PIXELS`, quindi alzi entrambi quando un passaggio ne richiede di più. |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | Larghezza per altezza massima, in pixel, accettata dal ridimensionamento consapevole del contenuto in ingresso o in uscita (25 MP per impostazione predefinita). Un ingresso o un obiettivo più grande riceve un `400` che indica il limite configurato. Il seam carving costa molto più di un ridimensionamento semplice, quindi questo valore è inferiore a `MAX_RESIZE_OUTPUT_PIXELS`. Imposta 0 per nessun limite di pixel; il tetto di 16383 per lato e il limite di ingrandimento di 2x restano validi. |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | Secondi aggiunti al timeout del ridimensionamento consapevole del contenuto per ogni megapixel di origine, con un minimo di 120 s. Il messaggio di timeout indica i megapixel dell'immagine, il budget risultante e questa impostazione. Imposta 0 per nessun timeout per immagine; la scadenza dei job lunghi (`JOB_TIMEOUT_LONG_S`) si applica comunque. |
| `MAX_SVG_SIZE_MB` | `50` | SVG più grande accettato prima della sanitizzazione, in megabyte. `0` qui si comporta diversamente dalle righe vicine: elimina del tutto il limite di dimensione prima del parsing invece di alzarlo, quindi lasci questa variabile impostata. |
| `MAX_LOGO_SIZE_KB` | `2048` | L'immagine di filigrana più grande accettata da Watermark Image, in kilobyte. Un file più grande riceve un `400` che ne indica la dimensione e il limite. Imposta 0 per nessun limite. |
| `MAX_SPLIT_GRID` | `100` | Numero massimo di colonne o righe accettato da Image Split su ciascun asse. Una griglia più grande riceve un `400` che indica il limite. Una richiesta resta comunque limitata a 400 riquadri qualunque sia questo valore. Imposta 0 per nessun limite per asse. |
| `MAX_PDF_PAGES` | `0` (illimitato) | Numero massimo di pagine PDF per la conversione da PDF a immagine. Imposti 0 per nessun limite. |
| `MAX_VIDEO_DURATION_S` | `0` (illimitato) | Video più lungo che gli strumenti video accettano, in secondi. I file più lunghi vengono rifiutati prima dell'elaborazione, con la durata e il limite nell'errore. Imposti 0 per nessun limite. |
| `MAX_AUDIO_DURATION_S` | `0` (illimitato) | Lo stesso, per gli strumenti audio. |
| `STEM_MAX_DURATION_S` | `1200` | Brano più lungo accettato dalla separazione degli stem, in secondi (20 minuti per impostazione predefinita). Demucs tiene l'intero brano in memoria più volte, quindi l'uso di memoria cresce con la durata. Un brano più lungo riceve un `400` che indica il limite. Imposta 0 per nessun limite e assicurati che il container abbia abbastanza memoria. |
| `MAX_VIDEO_BITRATE_KBPS` | `0` (illimitato) | Bitrate complessivo più alto che gli strumenti video accettano, in kilobit al secondo. Imposti 0 per nessun limite. |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | Clip più lungo che Inverti video accetta, in secondi. Il filtro di inversione memorizza l'intero clip prima di scrivere i fotogrammi, quindi un caricamento lungo consuma memoria molto superiore alla sua dimensione. Un clip più lungo riceve un `400` che indica la durata del clip e il limite configurato. Imposti 0 per nessun limite specifico dell'inversione; `MAX_VIDEO_DURATION_S` e la scadenza del job restano validi. |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Clip più lungo che Ingrandisci video accetta, in secondi. Ogni fotogramma passa per l’upscaler IA, quindi il costo cresce con la durata del clip. Un clip più lungo riceve un `400` che indica la sua durata e il limite. Con 0 non c’è limite; `MAX_VIDEO_DURATION_S` e la scadenza del job continuano ad applicarsi. |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Numero massimo di fotogrammi che Ingrandisci video accetta in un clip, contati dopo la decodifica. I fotogrammi restano su disco come file PNG mentre il job è in esecuzione. Con 0 non c’è limite. |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Fotogramma in uscita più grande che Ingrandisci video produce, come larghezza per altezza (il valore predefinito è circa 4K). Un fattore che lo superasse riceve un `400`. Con 0 non c’è limite. |
| `PREVIEW_TIMEOUT_S` | `300` | Limite di tempo per la codifica di una clip di anteprima nel browser di un file video o audio, in secondi. Le anteprime dei documenti usano invece `LIBREOFFICE_TIMEOUT_S`. Imposti 0 per nessun limite. |
| `LIBREOFFICE_TIMEOUT_S` | `120` | Limite di tempo per una conversione LibreOffice (Word, Excel e PowerPoint in PDF, i convertitori di documenti e le anteprime dei documenti), in secondi. Imposti `0` per nessun limite. |
| `GS_TIMEOUT_S` | `120` | Limite di tempo per una passata di Ghostscript durante la conversione di PDF in Grayscale PDF, PDF/A Convert e Compress PDF, in secondi. Imposti `0` per nessun limite. Si applica anche il limite del job (`JOB_TIMEOUT_FAST_S` per Grayscale PDF e PDF/A Convert). |
| `GIF_BG_MAX_FRAMES` | `150` | Numero massimo di frame che Remove GIF Background accetta in un'unica animazione. Le animazioni più lunghe ricevono un `400` che indica il numero di frame. Imposti 0 per nessun limite di frame; si applica comunque un budget di pixel separato. |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0` (disattivato) | Limite di spazio di indirizzamento, in megabyte, per ciascuno di questi processi ausiliari: ffmpeg, ffprobe, Ghostscript, qpdf, LibreOffice, pandoc e pdfcpu nei motori multimediale e documenti, più, per le immagini, exiftool, i decoder e gli encoder HEIF, JPEG XL e JPEG 2000, il decoder RAW e il decoder di ripiego ffmpeg. ImageMagick non ha limite, perché dispone di propri limiti di memoria, e nemmeno il sidecar AI. Un processo che supera il limite viene terminato invece di spingere l'intero container nell'out-of-memory killer. Limita la memoria virtuale, non quella residente, quindi lo imposti molto al di sopra di ciò che un processo usa realmente. L'encoder JPEG XL è il più esigente: un'immagine da 24 MP ha richiesto circa 1,8 GB ed è fallita con 1 GB, e più thread o CPU non cambiano molto la situazione. Finché il limite è impostato, l'encoder HEIF è limitato a due worker thread, il che porta una codifica da 24 MP a circa 0,8 GB al costo di una codifica più lenta. Parta da `2048` e lo riduca solo dopo aver provato i Suoi file più grandi. Imposti 0 per disattivarlo e affidarsi al limite di memoria del container. |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | Dimensione massima del campo `settings` che una richiesta a uno strumento può contenere, in kilobyte, calcolata in byte UTF-8. Le richieste oltre il limite ricevono un `400`. Imposti 0 per nessun limite. Le impostazioni reali degli strumenti sono molto più piccole di 64 KB, quindi aumenti questo valore solo se un client invia impostazioni insolitamente grandi. |
| `MAX_SUBTITLE_SIZE_MB` | `1` | File di sottotitoli più grande (`.srt`, `.vtt`, `.ass`) che Burn Subtitles ed Embed Subtitles accettano, in megabyte. I file più grandi ricevono un `400` che indica la dimensione del file e il limite. Imposti 0 per nessun limite. Un file di sottotitoli per un lungometraggio è di solito ben sotto 1 MB. |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | Input più grande accettato da YAML a JSON, JSON a YAML e Da XML a CSV, in megabyte. I file più grandi ricevono un `400` che indica il limite configurato. Imposti 0 per nessun limite specifico della conversione; il limite di caricamento condiviso (`MAX_UPLOAD_SIZE_MB`) si applica comunque. |
| `MAX_CHART_DATA_POINTS` | `100` | Numero massimo di punti dati che Chart Maker disegna da un input CSV o JSON. Un input più grande riceve un `400` che indica il limite configurato. Imposti 0 per nessun limite; l'SVG cresce con il numero di punti, quindi alzalo solo quanto il tuo server riesce a produrre il PNG. |
| `MAX_METADATA_TAG_LENGTH` | `10000` | Valore più lungo che Edit Metadata scrive in un singolo tag (artista, descrizione, parole chiave e così via), in caratteri. I valori più lunghi ricevono un `400` che indica il tag e il limite. Imposti 0 per nessun limite. Lo aumenti se conserva didascalie o descrizioni lunghe. Il valore di un tag deve inoltre rientrare in `MAX_SETTINGS_PAYLOAD_KB` e nel limite per argomento del sistema operativo (128 KB su Linux). |

### Strumenti IA {#ai-tools}

Vengono lette dal sidecar Python. Impostale nell'ambiente del container (o in `.env` per i file Compose pubblicati) e riavvia.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `SNAPOTTER_GPU` | (vuoto) | Impostala su `0`, `false` o `no` per tenere tutti gli strumenti IA sulla CPU anche quando è presente una GPU. Qualsiasi altro valore, o lasciarla vuota, permette a SnapOtter di usare la GPU rilevata. Usala quando una GPU piccola esaurisce la memoria a metà di un lavoro, o quando un problema del driver fa fallire le esecuzioni su GPU. Conta soprattutto nelle installazioni native e LXC, che ora usano la GPU quando è presente la wheel pip di cuDNN. Le esecuzioni su CPU sono più lente, e `MAX_CPU_UPSCALE_MP` si applica all'upscaling. |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | Cartella che contiene il modello di inpainting Stable Diffusion 1.5 (formato diffusers) usato da Cancella oggetti nella modalità ad alta qualità. Il bundle di funzionalità `inpaint-hq` lo colloca qui, quindi cambiala solo se tieni il modello altrove. `MODELS_PATH` è impostata da SnapOtter su `ai/models` nella directory dei dati. |
| `SD15_INPAINT_STEPS` | `28` | Passi di riduzione del rumore per cancellazione. Più passi possono aggiungere dettaglio e richiedono proporzionalmente più tempo. |
| `SD15_INPAINT_STRENGTH` | `0.95` | Quanto il modello può ridipingere l'area mascherata, da 0 a 1. Valori bassi mantengono più pixel originali (l'area viene prima riempita a partire dall'intorno, poi rifinita leggermente). Valori alti lasciano il modello ridipingere più liberamente, e `1` ignora l'intorno e dipinge dal rumore, con più probabilità di inventare un nuovo oggetto. |
| `SD15_INPAINT_GUIDANCE` | `7.0` | Con quanta forza il modello segue i prompt. Valori più alti li seguono più alla lettera; valori molto alti possono apparire duri. |
| `SD15_INPAINT_PROMPT` | (vuoto) | Testo che descrive cosa dipingere nell'area cancellata. Vuoto funziona meglio per la rimozione, perché il modello continua l'intorno. |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | Testo che descrive cosa tenere fuori dall'area cancellata. Il valore predefinito evita di dipingere un nuovo oggetto nel vuoto. |
| `SD15_INPAINT_SEED` | `0` | Seed casuale. Un seed fisso fa cancellare nello stesso modo la stessa immagine con la stessa maschera ogni volta. Cambialo per ottenere un risultato diverso. |
| `AI_PRELOAD_BUNDLES` | (vuoto) | Installa questi bundle di funzionalità IA all'avvio, senza accesso come amministratore. Imposta `all` o un elenco di id separati da virgole dalla [tabella dei bundle](/it/api/ai#feature-bundles). Un id sconosciuto blocca l'avvio, e un bundle già installato viene saltato all'avvio successivo. Per un'installazione una tantum su un server in esecuzione, esegui `snapotter-features preload --bundles all` nel contenitore. |

### Worker IA remoto {#remote-ai-worker}

Un piccolo server, come un NAS o un mini PC, può affidare l'inferenza IA a una macchina separata dotata di GPU. Quella macchina esegue l'immagine di SnapOtter come worker IA: serve gli strumenti IA via HTTP e mantiene in memoria i modelli caricati tra una richiesta e l'altra. Non esegue interfaccia web, Postgres né Redis. I file lasciano il tuo server SnapOtter solo per la durata di un job e vengono eliminati sul worker prima che il risultato venga restituito. Gli strumenti per i documenti vengono sempre eseguiti sul server SnapOtter stesso. L'OCR accurato viene eseguito anche sul worker quando questo ha un proprio runtime OCR accurato installato per la stessa versione di SnapOtter.

Imposta queste variabili sul server SnapOtter che invia i job al worker:

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `AI_REMOTE_URL` | (vuoto) | Indirizzo del worker IA, ad esempio `http://gpu-box.lan:13590`. Vuoto esegue ogni strumento IA su questo server. Sono accettati solo URL http e https senza credenziali, query string o frammento. Gli strumenti IA i cui bundle sono installati sul worker risultano installati qui, quindi non serve installare i bundle anche su questo server. |
| `AI_REMOTE_TOKEN` | (vuoto) | Segreto condiviso inviato al worker con ogni richiesta. Obbligatorio quando `AI_REMOTE_URL` punta a qualcosa di diverso dall'indirizzo di loopback. Usa lo stesso valore del worker, ad esempio generato con `openssl rand -hex 32`. Accettato anche come `AI_REMOTE_TOKEN_FILE` per i secret di Docker e Kubernetes. |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | Quanto attendere, in millisecondi, che il worker accetti una connessione prima di rinunciarvi per quel job. Il valore predefinito lascia il tempo a un worker che si risveglia dalla sospensione tramite Wake-on-LAN. |
| `AI_REMOTE_FALLBACK` | `local` | Cosa succede quando il worker non risponde in tempo. `local` esegue il job su questo server se il suo bundle vi è installato. `none` fa fallire il job con un errore 503. Con entrambe le impostazioni, un job il cui bundle è installato solo sul worker fallisce finché il worker non è raggiungibile. |

Imposta queste variabili sul worker:

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `SNAPOTTER_ROLE` | (vuoto) | Imposta `ai-worker` per avviare il container come worker IA invece che come applicazione SnapOtter. Il worker salta la configurazione del database, applica comunque `PUID` e `PGID`, prepara l'ambiente IA e poi avvia il server del worker. Qualsiasi altro valore arresta il container con un errore. |
| `AI_REMOTE_TOKEN` | (vuoto) | Lo stesso segreto condiviso del server SnapOtter. Il worker si rifiuta di avviarsi senza di esso, perché è in ascolto su tutte le interfacce di rete. |
| `AI_REMOTE_PORT` | `13590` | Porta su cui il worker è in ascolto. |
| `AI_REMOTE_HOST` | `0.0.0.0` | Indirizzo su cui il worker è in ascolto all'interno del container. Imposta `127.0.0.1` per accettare solo connessioni dalla stessa macchina, il che elimina anche l'obbligo del token. |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | Dimensione massima di una richiesta, in byte, accettata dal worker, file di input inclusi. Le richieste più grandi ricevono un errore 413. |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | Richieste Accurate OCR consentite in attesa dietro quella in esecuzione sul worker. Oltre questo limite il worker risponde `503` prima di preparare il caricamento e il server usa il proprio runtime quando `AI_REMOTE_FALLBACK` lo consente. Imposta 0 per nessun limite alla coda. |
| `AI_PRELOAD_BUNDLES` | (vuoto) | Installa questi bundle di funzionalità IA sul worker prima che accetti richieste, senza database né accesso amministratore. Imposta `all` o un elenco di ID separati da virgole dalla [tabella dei bundle](/it/api/ai#feature-bundles). I bundle già installati vengono saltati. Il worker salta `ocr`, perché il runtime OCR accurato ha un proprio programma di installazione, che questa impostazione non esegue. |

Per avviare un worker su una macchina con GPU NVIDIA, scarica `docker/docker-compose-ai-worker.yml` dalla release che usi, inserisci `AI_REMOTE_TOKEN` e `AI_PRELOAD_BUNDLES` in un file `.env` accanto ad esso e avvialo con `docker compose -f docker-compose-ai-worker.yml up -d`. Poi imposta `AI_REMOTE_URL` e lo stesso `AI_REMOTE_TOKEN` sul tuo server SnapOtter e riavvialo. Il worker risponde a `GET /livez` senza token, ed è ciò che usa il suo health check.

**OCR accurato su un worker.** L'`AI_PRELOAD_BUNDLES` del worker salta `ocr`, perché il pacchetto accurato ha il proprio programma di installazione firmato. Installalo una volta con l'immagine SnapOtter della stessa release del worker, sul volume dati del worker, con il worker arrestato:

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

Il contenitore usa e getta esegue l'app normale con i suoi database integrati mentre il programma di installazione lavora, e il pacchetto resta nel volume dati condiviso. Riavvia il worker al termine dell'installazione; `/v1/capabilities` riporta poi `ocrRuntime.available: true`. Il runtime è legato alla versione di SnapOtter, quindi ripeti questo passaggio dopo aver aggiornato il worker.

Il worker comunica in HTTP non cifrato. Tienilo su una rete fidata o una VPN, oppure mettigli davanti un reverse proxy con TLS, e non pubblicare mai la sua porta su Internet.

**Wake-on-LAN.** Un worker che va in sospensione tra un job e l'altro può essere risvegliato dalla prima richiesta. Abilita Wake-on-LAN nel firmware e nel sistema operativo del worker e fai inviare il magic packet dal router o da una piccola utility quando arriva traffico per l'indirizzo del worker. SnapOtter attende fino a `AI_REMOTE_CONNECT_TIMEOUT_MS` che il worker risponda. Aumentalo se la tua macchina impiega di più a risvegliarsi, e lascia `AI_REMOTE_FALLBACK` su `local` se i job devono continuare a girare mentre il worker è sospeso o spento.

### Motori {#engines}

SnapOtter cerca ogni binario di elaborazione in `$PATH` all'interno del container, quindi queste variabili restano vuote a meno che non monti una Sua build.

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `FFMPEG_PATH` | (vuoto) | Percorso del binario `ffmpeg` alla base degli strumenti video e audio. |
| `FFPROBE_PATH` | (vuoto) | Percorso di `ffprobe`, che legge i file multimediali prima dell'elaborazione. Lo punti alla stessa build di `FFMPEG_PATH`. |
| `QPDF_PATH` | (vuoto) | Percorso di `qpdf`, usato dagli strumenti PDF e per controllare i PDF caricati. |
| `SOFFICE_PATH` | (vuoto) | Percorso di `soffice` di LibreOffice, usato per le conversioni di documenti office. |
| `PDFCPU_PATH` | (vuoto) | Percorso di `pdfcpu`, usato da alcuni strumenti PDF. |
| `GS_PATH` | (vuoto) | Percorso di `gs` di Ghostscript, usato dagli strumenti PDF e dall'OCR dei PDF. |
| `PANDOC_PATH` | (vuoto) | Percorso di `pandoc`, usato dalle conversioni di documenti. |
| `TESSERACT_PATH` | (vuoto) | Percorso di `tesseract`, usato dagli strumenti OCR e dall'OCR dei PDF. |
| `CAIRE_PATH` | (vuoto) | Percorso di `caire`, usato dal ridimensionamento in base al contenuto. |
| `SNAPOTTER_FONT_FILE` | (vuoto) | File di font per il testo disegnato sul video (sottotitoli impressi, filigrana video). Se vuoto, si usa il primo font trovato dall'immagine. |
| `SNAPOTTER_FONT_FAMILY` | (vuoto) | Nome della famiglia di `SNAPOTTER_FONT_FILE`. Se vuoto, si usa `Sans`. |
| `SNAPOTTER_HW_ACCEL` | (vuoto) | Famiglia di encoder video hardware, `nvenc` oppure `vaapi`. Se vuoto, la codifica avviene via software. |

`SNAPOTTER_HW_ACCEL` richiede un ffmpeg compilato con quella famiglia di encoder, e l'ffmpeg incluso nell'immagine non ne ha nessuna. Con il binario dell'immagine l'impostazione ricade sulla codifica software e lo segnala nel log di avvio. Per usarla, monti una Sua build di ffmpeg, punti `FFMPEG_PATH` e `FFPROBE_PATH` a essa e assegni al container il dispositivo GPU. Per `nvenc` imposti anche `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`: l'immagine richiede solo `compute,utility`, e senza `video` il runtime NVIDIA non monta la libreria di codifica, quindi l'encoder risulta elencato ma ogni codifica fallisce. Anche un override di percorso inesistente o non eseguibile viene segnalato nel log di avvio, e ogni job che richiede quel binario fallisce finché non corregge il percorso o lo rimuove.

I file Compose pubblicati passano tutte queste variabili da `.env`, quindi è sufficiente impostarle lì.

### Pulizia {#cleanup}

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | Per quanto tempo i risultati di elaborazione non salvati (upload grezzi e output degli strumenti) vengono conservati prima dell'eliminazione automatica. I file che salva esplicitamente nella libreria File non sono interessati e restano finché non li elimina. |
| `CLEANUP_INTERVAL_MINUTES` | `60` | Frequenza di esecuzione del job di pulizia. |
| `JOBS_RETENTION_DAYS` | `30` | Giorni per cui un record di job terminato (completato, fallito o annullato) viene conservato prima che la pulizia di conservazione, eseguita ogni 6 ore, lo elimini. Un amministratore può sostituirlo in Impostazioni > Sistema. Utenti e team con blocco legale conservano i propri. Imposti 0 per conservarli per sempre. |
| `AUDIT_RETENTION_DAYS` | `0` (per sempre) | Giorni per cui le voci del registro di audit vengono conservate. Stesse regole di sostituzione e blocco legale. Non viene eliminato nulla finché è attivo il registro di audit a prova di manomissione. Imposti 0 per conservarle per sempre. |

### Licenza Enterprise {#enterprise-license}

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | (vuoto) | Chiave di licenza che sblocca le funzionalità enterprise, come SAML, SCIM e l'archiviazione S3. Letta all'avvio, quindi riavvii dopo averla modificata. Una chiave non valida o scaduta registra un avviso e il server funziona senza di esse. Nel container può invece montarla, tramite `SNAPOTTER_LICENSE_KEY_FILE` (vedere [Docker secrets](/it/guide/security#docker-secrets)). |

### Aspetto {#appearance}

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `DEFAULT_THEME` | `light` | Tema predefinito per le nuove sessioni. `light`, `dark` oppure `system`. |
| `DEFAULT_LOCALE` | `en` | Lingua predefinita dell'interfaccia. |
| `DEFAULT_TOOL_VIEW` | `sidebar` | Layout predefinito degli strumenti. `sidebar` oppure `fullscreen`. |
| `DISABLED_TOOLS` | (vuoto) | ID degli strumenti separati da virgole da nascondere al primo avvio, ad esempio `resize,crop,convert`. Imposta il valore di Impostazioni > Strumenti solo al primo avvio, quindi una modifica successiva dell'amministratore prevale; vuoto non disattiva nulla. Gli ID sconosciuti vengono ignorati con un avviso all'avvio. Disattivare uno strumento di base disattiva anche i relativi preset di conversione e compressione. |
| `DISABLE_AI_TOOLS` | `false` | Imposta su `true` per nascondere ogni strumento IA dalla griglia e dalla ricerca, rifiutarne la rotta API e saltarlo in pipeline ed esecuzioni batch. Viene letto all'avvio, quindi riavvia dopo averlo cambiato. Impostazioni > Funzionalità IA smette di offrire installazioni mentre è attivo; un amministratore non può sovrascriverlo da Impostazioni > Strumenti. |

### Permessi Docker {#docker-permissions}

| Variabile | Predefinito | Descrizione |
|---|---|---|
| `PUID` | `999` | Esegue il processo del container con questo UID. Lo faccia corrispondere al Suo utente host per i bind mount (`id -u`). Richiede un filesystem root scrivibile; vedere la [guida alla sicurezza](/it/guide/security#why-read-only-is-not-set). Se l'ID non può essere applicato, il container si ferma con un errore invece di avviarsi come 999. |
| `PGID` | `999` | Esegue il processo del container con questo GID. Lo faccia corrispondere al Suo gruppo host per i bind mount (`id -g`). Richiede un filesystem root scrivibile; vedere la [guida alla sicurezza](/it/guide/security#why-read-only-is-not-set). Se l'ID non può essere applicato, il container si ferma con un errore invece di avviarsi come 999. |

## Esempio Docker {#docker-example}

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

## Volumi {#volumes}

Lo stack Docker Compose usa quattro volumi:

- `/data` (app) - Modelli AI, venv Python e file utente. Lo monti per conservare i file caricati e i bundle AI installati tra un riavvio e l'altro.
- `/tmp/workspace` (app) - Storage temporaneo per i file in elaborazione. Può essere effimero, ma montarlo evita di riempire il livello scrivibile del container.
- `SnapOtter-pgdata` (postgres) - Directory dei dati di PostgreSQL. Contiene tutti i dati relazionali (utenti, impostazioni, pipeline, job, audit log). Ne faccia il backup tramite `pg_dump` o uno snapshot del volume.
- `SnapOtter-redisdata` (redis) - File append-only di Redis per code di job durevoli.
