---
description: "Distribuisci SnapOtter in produzione con Docker. Requisiti hardware, configurazione GPU e configurazioni reverse proxy per Nginx, Traefik e Cloudflare."
i18n_source_hash: 5242552da36d
i18n_provenance: human
i18n_output_hash: 9ccb38bcf611
i18n_hash_version: 2
---

# Distribuzione {#deployment}

SnapOtter si distribuisce come stack Docker Compose a 3 container: l'immagine dell'app SnapOtter, PostgreSQL 17 e Redis 8. L'immagine dell'app supporta **linux/amd64** (con NVIDIA CUDA per l'accelerazione AI) e **linux/arm64** (CPU), quindi gira in modo nativo su server Intel/AMD, Mac con Apple Silicon e dispositivi ARM come il Raspberry Pi 4/5. L'accelerazione tramite iGPU Intel/AMD con VA-API, Quick Sync o OpenCL oggi non è supportata per l'inferenza AI.

Consulta [Immagine Docker](./docker-tags) per la configurazione GPU, gli esempi di Docker Compose e il pinning delle versioni.

## Avvio rapido (CPU) {#quick-start-cpu}

```yaml
# docker-compose.yml - Copy this file and run: docker compose up -d
services:
  SnapOtter:
    image: snapotter/snapotter:latest    # or ghcr.io/snapotter-hq/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"                # Web UI + API
    volumes:
      - SnapOtter-data:/data           # AI models, user files (PERSISTENT)
      - SnapOtter-workspace:/tmp/workspace  # Temp processing files (can be tmpfs)
    environment:
      # --- Authentication ---
      - AUTH_ENABLED=true          # Set to false to disable login entirely
      - DEFAULT_USERNAME=admin     # First-run admin username
      - DEFAULT_PASSWORD=admin     # First-run admin password (you'll be forced to change it)

      # --- Database + Queue ---
      # Requests are served by a role that can only read and write rows. The
      # owner connects only during boot, to migrate and to grant. Set
      # POSTGRES_APP_PASSWORD and POSTGRES_PASSWORD for any non-local deployment.
      - DATABASE_URL=postgres://${POSTGRES_APP_USER:-snapotter_app}:${POSTGRES_APP_PASSWORD:-snapotter_app}@postgres:5432/${POSTGRES_DB:-snapotter}
      - DATABASE_MIGRATION_URL=postgres://${POSTGRES_USER:-snapotter}:${POSTGRES_PASSWORD:-snapotter}@postgres:5432/${POSTGRES_DB:-snapotter}
      - REDIS_URL=redis://redis:6379

      # --- Limits (set 0 for unlimited) ---
      # - MAX_UPLOAD_SIZE_MB=100   # Per-file upload limit in MB
      # - MAX_BATCH_SIZE=100       # Max files per batch request
      # - RATE_LIMIT_PER_MIN=1000  # API rate limit per IP, default shown (0 = disabled)
      # - MAX_USERS=0              # Max user accounts

      # --- Networking ---
      # - TRUST_PROXY=loopback,linklocal,uniquelocal  # Which peers may set the client IP via X-Forwarded-For (default shown)

      # --- Bind mount permissions ---
      # - PUID=1000                # Match your host user's UID (run: id -u)
      # - PGID=1000                # Match your host user's GID (run: id -g)

      # --- Engines (empty = the image's own binaries, see Configuration) ---
      - FFMPEG_PATH=${FFMPEG_PATH:-}
      - FFPROBE_PATH=${FFPROBE_PATH:-}
      - QPDF_PATH=${QPDF_PATH:-}
      - SOFFICE_PATH=${SOFFICE_PATH:-}
      - PDFCPU_PATH=${PDFCPU_PATH:-}
      - GS_PATH=${GS_PATH:-}
      - PANDOC_PATH=${PANDOC_PATH:-}
      - TESSERACT_PATH=${TESSERACT_PATH:-}
      - CAIRE_PATH=${CAIRE_PATH:-}
      - SNAPOTTER_FONT_FILE=${SNAPOTTER_FONT_FILE:-}
      - SNAPOTTER_FONT_FAMILY=${SNAPOTTER_FONT_FAMILY:-}
      - SNAPOTTER_HW_ACCEL=${SNAPOTTER_HW_ACCEL:-}  # nvenc|vaapi, needs your own ffmpeg build
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:$${PORT:-1349}/api/v1/health"]
      interval: 30s
      timeout: 5s
      start_period: 60s
      retries: 3
    shm_size: "2gb"            # Needed for Python ML shared memory
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"

  postgres:
    image: postgres:17-alpine
    container_name: SnapOtter-postgres
    environment:
      # These describe the owner. The app's own role (POSTGRES_APP_USER,
      # POSTGRES_APP_PASSWORD) is created by SnapOtter at boot, so Postgres is
      # not told about it here.
      POSTGRES_USER: ${POSTGRES_USER:-snapotter}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-snapotter}     # Change this for non-local deployments
      POSTGRES_DB: ${POSTGRES_DB:-snapotter}
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-snapotter} -d ${POSTGRES_DB:-snapotter}"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 15s

  redis:
    image: redis:8-alpine
    container_name: SnapOtter-redis
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 10s

volumes:
  SnapOtter-data:       # Named volume - Docker manages permissions automatically
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

```bash
docker compose up -d
```

L'app sarà quindi disponibile su `http://localhost:1349`.

Lo stack qui sopra si connette come proprietario del database. Da SnapOtter 2.3.0 puoi servire le richieste con un ruolo che legge e scrive soltanto righe; consulta [Ruoli a privilegi minimi](./database#least-privilege-roles).

> **Limiti di frequenza di Docker Hub?** Sostituisci `snapotter/snapotter:latest` con `ghcr.io/snapotter-hq/snapotter:latest` per scaricare invece da GitHub Container Registry. Entrambi i registri ricevono la stessa immagine a ogni release.

## Avvio rapido (NVIDIA CUDA) {#quick-start-nvidia-cuda}

Per l'accelerazione NVIDIA CUDA sugli strumenti AI supportati (rimozione dello sfondo, upscaling, miglioramento dei volti):

```yaml
# docker-compose-gpu.yml - Requires: NVIDIA GPU + nvidia-container-toolkit
# Install toolkit: https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=admin
      # Runtime role (rows only) and the boot-only owner connection. See the CPU
      # example above.
      - DATABASE_URL=postgres://${POSTGRES_APP_USER:-snapotter_app}:${POSTGRES_APP_PASSWORD:-snapotter_app}@postgres:5432/${POSTGRES_DB:-snapotter}
      - DATABASE_MIGRATION_URL=postgres://${POSTGRES_USER:-snapotter}:${POSTGRES_PASSWORD:-snapotter}@postgres:5432/${POSTGRES_DB:-snapotter}
      - REDIS_URL=redis://redis:6379
      # Engines (empty = the image's own binaries, see Configuration)
      - FFMPEG_PATH=${FFMPEG_PATH:-}
      - FFPROBE_PATH=${FFPROBE_PATH:-}
      - QPDF_PATH=${QPDF_PATH:-}
      - SOFFICE_PATH=${SOFFICE_PATH:-}
      - PDFCPU_PATH=${PDFCPU_PATH:-}
      - GS_PATH=${GS_PATH:-}
      - PANDOC_PATH=${PANDOC_PATH:-}
      - TESSERACT_PATH=${TESSERACT_PATH:-}
      - CAIRE_PATH=${CAIRE_PATH:-}
      - SNAPOTTER_FONT_FILE=${SNAPOTTER_FONT_FILE:-}
      - SNAPOTTER_FONT_FAMILY=${SNAPOTTER_FONT_FAMILY:-}
      - SNAPOTTER_HW_ACCEL=${SNAPOTTER_HW_ACCEL:-}  # nvenc|vaapi, needs your own ffmpeg build
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:$${PORT:-1349}/api/v1/health"]
      interval: 30s
      timeout: 5s
      start_period: 60s
      retries: 3
    shm_size: "2gb"                # Required for PyTorch CUDA shared memory
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all           # Or set to 1 for a specific GPU
              capabilities: [gpu]
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"

  postgres:
    image: postgres:17-alpine
    container_name: SnapOtter-postgres
    environment:
      # These describe the owner. The app's own role (POSTGRES_APP_USER,
      # POSTGRES_APP_PASSWORD) is created by SnapOtter at boot, so Postgres is
      # not told about it here.
      POSTGRES_USER: ${POSTGRES_USER:-snapotter}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-snapotter}     # Change this for non-local deployments
      POSTGRES_DB: ${POSTGRES_DB:-snapotter}
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-snapotter} -d ${POSTGRES_DB:-snapotter}"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 15s

  redis:
    image: redis:8-alpine
    container_name: SnapOtter-redis
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 10s

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

```bash
docker compose -f docker-compose-gpu.yml up -d
```

### Verificare l'accelerazione GPU {#verify-gpu-acceleration}

Controlla il rilevamento di CUDA nei log:

```bash
docker logs SnapOtter 2>&1 | head -20
# Look for: [gpu] CUDA available via torch
```

Se gli strumenti AI girano sulla CPU anche se `--gpus all` e il NVIDIA Container Toolkit sono configurati correttamente, reinstalla il bundle interessato (per esempio Rimozione dello sfondo) da **Impostazioni → Funzioni AI**. Il programma di installazione ripristina la build GPU di ONNX Runtime, che una build solo CPU introdotta da un altro bundle (come la trascrizione) può altrimenti oscurare nell'ambiente AI condiviso. Se la reinstallazione dall'interfaccia non ripristina la GPU su un'immagine meno recente, consulta la riparazione manuale in [issue #490](https://github.com/snapotter-hq/SnapOtter/issues/490).

## Proxmox LXC {#proxmox-lxc}

Il programma di installazione per Proxmox LXC è mantenuto nel progetto [community-scripts](https://community-scripts.org), non in questo repository. Non usa i valori predefiniti `admin` / `admin` degli esempi Docker. L'installazione genera una password casuale di 20 caratteri per l'utente `admin` e la salva dentro il container. Apri una shell nel container ed esegui:

```bash
cat ~/snapotter.creds
```

Lo stesso valore si trova in `DEFAULT_PASSWORD` in `/opt/snapotter_data/.env`. Quella variabile inizializza l'account solo al primo avvio, quindi se nel frattempo hai cambiato la password nell'app, il file non corrisponde più.

## PostgreSQL gestito con Redis nel container {#managed-postgres-embedded-redis}

Alcune piattaforme non possono ospitare il PostgreSQL incorporato: la sua directory dati richiede un filesystem POSIX locale, e un volume SMB o NFS fallisce o la corrompe. Azure Container Apps è una di queste. Lì esegua il container singolo con `DATABASE_URL` rivolto a un PostgreSQL gestito e lasci `REDIS_URL` non impostata: il container avvia solo Redis e l'app, salta `initdb` e non scrive mai `/data/postgres`.

## Requisiti hardware {#hardware-requirements}

Questi numeri derivano da benchmark su una gamma di sistemi, da una moderna workstation amd64 con NVIDIA RTX 4070 fino a un Raspberry Pi, eseguendo su ciascuno l'intero catalogo di strumenti e variando i limiti di risorse di Docker per trovare la soglia reale.

Lavori nella fascia bassa di questi livelli (un Pi, un vecchio portatile, un VPS da 2 GB)? [Configurazioni a risorse limitate](/it/guide/low-resource) trasforma questi numeri in una guida concreta con limiti ottimizzati.

### Riferimento rapido {#quick-reference}

| Livello | Caso d'uso | CPU | RAM | GPU | Archiviazione |
|------|----------|-----|-----|-----|---------|
| Minimo | Strumenti non AI (immagini, file, PDF leggeri) più OCR veloce e rilevamento dei volti integrati; utente singolo; piccoli batch | 2 core | 2 GB | Nessuna | ~7 GB |
| Consigliato | Tutte e cinque le modalità, inclusi video, PDF e bundle AI standard su CPU; batch; pochi utenti | 4 core | 4 GB (8 GB per l'inpainting HQ) | Nessuna | ~30 GB |
| Completo | Tutto a piena velocità, inclusa l'AI su GPU; batch di grandi dimensioni; molti utenti | 6-8 core | 8 GB | NVIDIA con 8 GB+ di VRAM (12 GB è comodo) | ~35 GB |

**Architettura: solo 64 bit** (`linux/amd64` o `linux/arm64`). SnapOtter gira in modo nativo su server Intel/AMD, Mac con Apple Silicon e schede ARM a 64 bit, incluso il **Raspberry Pi 4 e 5** (4-8 GB). **Non** gira su ARM a 32 bit (`armv7`/`armhf`; per queste non viene creata alcuna immagine), né su schede da 512 MB come il Pi Zero, che sono sotto la soglia di memoria (vedi sotto).

Dalla 2.4.0 l'immagine `linux/arm64` usa Ubuntu 24.04 con Python 3.12, come `linux/amd64`. Se su arm64 avevi installato funzioni AI, reinstallale da **Impostazioni → Funzioni AI** dopo l'aggiornamento. L'app ti avvisa quando una funzione ne ha bisogno.

### Minimo (strumenti per immagini, file e PDF leggeri; senza AI) {#minimum-image-files-and-light-pdf-tools-no-ai}

| Risorsa | Requisito |
|---|---|
| CPU | 2 core |
| RAM | 2 GB |
| Disco | ~5,5 GB (immagine) + volume dati |
| GPU | Non richiesta |

Tutti i 222 strumenti non AI del catalogo, cioè immagini (ridimensiona, ritaglia, converti, comprimi, regola, filigrana), video (taglia, silenzia, remux), audio (converti, normalizza, taglia), PDF (unisci, dividi, comprimi, ruota, proteggi), conversioni di file e preset di conversione dedicati, girano su hardware modesto. La maggior parte delle operazioni termina in ben meno di un secondo anche su un file grande: un'immagine da 2,7 MB viene ridimensionata in ~0,05 s e ricodificata in WebP in ~2 s.

La soglia di memoria è reale, come risulta da un test sui limiti di risorse di Docker: **512 MB non bastano per avviare lo stack** (anche un singolo ridimensionamento di immagine viene terminato), **1 GB** gestisce operazioni su un solo file ma un batch di più file esaurisce la memoria, e **2 GB / 2 core** è la configurazione più piccola che gestisce comodamente batch non AI. L'OCR veloce integrato e il bundle `face-detection` stanno anch'essi in 2 GB, mentre i bundle AI più grandi (Whisper, LaMa/DDColor, rembg, RealESRGAN, restauro delle foto e inpainting HQ SD1.5) richiedono da 4 a 8 GB di RAM e vengono rifiutati subito quando la memoria libera è sotto la soglia del singolo bundle.

```yaml
deploy:
  resources:
    limits:
      cpus: '2'
      memory: 2G
```

**L'unica eccezione pesante per la CPU è la ricodifica video.** Le operazioni con copia dello stream (taglio, silenziamento, remux del contenitore) sono immediate, ma la transcodifica verso un altro codec è limitata dalla CPU. Una clip 1080p di 45 secondi ricodificata in VP9 (WebM) richiede circa **~40 s** su una CPU moderna veloce, ~45 s su Apple Silicon, ~80 s su un portatile datato a 4 core e **~130 s** su un server datato a 4 core. Se il carico di lavoro è incentrato sui video, privilegia core e frequenza della CPU, oppure aumenta il limite `cpus:` del container. Il compose fornito limita l'app a 4 core per impostazione predefinita (8 nel compose GPU).

### Consigliato (strumenti AI su CPU) {#recommended-ai-tools-on-cpu}

| Risorsa | Requisito |
|---|---|
| CPU | 4 core |
| RAM | 4 GB |
| Disco | 3 GB (immagine) + circa 20 GB (tutti i pacchetti AI opzionali) + spazio di lavoro |
| GPU | Non richiesta (ripiego su CPU) |

**Installare ed eseguire i bundle AI più grandi è ciò che porta la raccomandazione a 4 GB di RAM.** Senza pacchetti opzionali installati l'app a riposo usa circa 360 MB. Gli strumenti Python legacy condividono un sidecar, mentre l'OCR accurato usa un dispatcher dedicato di lunga durata, vincolato alla generazione immutabile attiva. Prima dell'attivazione, il programma di installazione esegue uno smoke test sul candidato. Poi passa in modo atomico al nuovo dispatcher e svuota il dispatcher precedente prima della garbage collection. Ogni artefatto ufficiale di OCR accurato deve superare la sua suite di release nel caso peggiore all'interno di un cgroup da 4 GiB, mentre la raccomandazione di 4 GB per l'host lascia margine per l'applicazione Node.js, Postgres, Redis, le code e il lavoro concorrente.

La maggior parte degli strumenti AI è perfettamente utilizzabile su CPU; un paio hanno davvero bisogno di una GPU. Misurato su una CPU moderna a 4 core:

| Strumento AI | Tempo su CPU | Utilizzabile su CPU? |
|---|---|---|
| Rilevamento dei volti (blur-faces, smart-crop, red-eye), noise-removal | meno di 1 s | Sì |
| OCR, trascrizione, sottotitoli | 1-3 s | Sì |
| Colorizzazione, miglioramento dei volti | ~10 s | Sì |
| Rimozione / sostituzione / sfocatura dello sfondo | ~29 s | Sì (dovrai aspettare) |
| Upscale AI (RealESRGAN) | ~33 s per le piccole; minuti per le immagini grandi | Al limite, GPU fortemente consigliata |
| Restauro delle foto (pipeline completa) | diversi minuti | No, serve una GPU o una CPU many-core veloce |

SnapOtter non incorpora intenzionalmente questi download di modelli nell'immagine Docker. I bundle AI vengono scaricati solo quando un amministratore abilita lo strumento correlato, sono archiviati nel volume persistente `/data/ai` e condivisi da ogni strumento che dipende dallo stesso stack di modelli. Così l'immagine finale del container resta piccola e un'installazione AI completa può comunque raggiungere i valori di archiviazione più alti indicati sotto.

Alcuni strumenti dipendono da più di un bundle condiviso. Per esempio, Foto tessera richiede sia `background-removal` sia `face-detection`; se `background-removal` è già installato, abilitare Foto tessera scarica solo il bundle `face-detection` mancante. Lo stesso riutilizzo vale per tutti gli strumenti AI.

Archiviazione dei pacchetti AI opzionali e soglie di memoria CPU (SnapOtter controlla la memoria disponibile prima di inviare al sidecar Python e rifiuta subito le esecuzioni sotto la soglia di memoria libera del bundle):

| Bundle | Dimensione del download | Soglia di memoria CPU |
|---|---|---|
| Rilevamento dei volti | 30-60 MB | 2 GB di RAM host (~0,5 GB liberi) |
| Trascrizione | 800-900 MB | 4 GB di RAM host (~2 GB liberi) |
| Cancellazione oggetti + Colorizzazione | 1-2 GB | 4 GB di RAM host (~2 GB liberi) |
| OCR accurato (`balanced`/`best`) | ~208-234 MiB di download / ~409-488 MiB installati | 4 GiB di memoria effettiva configurata (`fast` gira con 2 GB) |
| Rimozione dello sfondo | 4-5 GB | 4 GB di RAM host (~2,5 GB liberi) |
| Upscale + Miglioramento dei volti + Rimozione del rumore | 5-6 GB | 4 GB di RAM host (~2,5 GB liberi) |
| Restauro delle foto | 4-5 GB | 4 GB di RAM host (~3 GB liberi) |
| AI Alt Text (`blip-image-captioning`) | 2-3 GB | 4 GB host RAM (~3 GB free) |
| Stem separation (`stem-separation`) | 2-3 GB | 4 GB host RAM (~4 GB free) |
| Inpainting ad alta qualità (`inpaint-hq`) | 5-7 GB | 8 GB di RAM host (~6 GB liberi) |
| **Tutti i bundle** | **~30 GB installati** | **4 GB (8 GB con `inpaint-hq`)** |

L'OCR veloce è integrato nell'immagine tramite Tesseract, aggiunge circa 25 MiB e non richiede il pacchetto OCR opzionale né i suoi 4 GiB di memoria. L'OCR veloce supporta `auto`, `en`, `de`, `es`, `fr`, `zh` e `ja`, ma non il coreano (`ko`) né l'arabo (`ar`). Entrambi usano `balanced` o `best` e richiedono quindi il pacchetto accurato. Il pacchetto accurato è disponibile nei container Linux ufficiali amd64 e arm64 e esegue ONNX Runtime su CPU. Gli host NVIDIA usano lo stesso runtime OCR su CPU, quindi l'OCR non dipende dalla versione di CUDA né dall'architettura della GPU. Il runtime accurato richiede almeno 4 GiB di memoria effettiva: il limite cgroup configurato del container, altrimenti la memoria dell'host. SnapOtter rifiuta i sistemi sotto quel minimo di compatibilità firmato prima di scaricare il pacchetto. L'installazione del pacchetto accurato viene rifiutata anche su archivi bare-metal/precompilati la cui libc e ABI Python non possono essere garantite. Su questi host non supportati, l'OCR per coreano e arabo restituisce un esplicito errore di incompatibilità e non ripiega mai in silenzio sull'OCR veloce. Una richiesta esplicita di OCR veloce per il coreano restituisce `FEATURE_INCOMPATIBLE` con il motivo `fast-korean-unsupported` prima che il job venga messo in coda.

Le repliche che condividono lo stesso `DATA_DIR` devono usare la stessa architettura CPU; fissa le distribuzioni con più repliche tramite node affinity. Repliche amd64/arm64 miste richiedono volumi dati separati e distribuzioni SnapOtter indipendenti.

Il runtime accurato mantiene una sola generazione attiva e svuota la cache di download dopo l'attivazione. Per questa release, una prima installazione richiede temporaneamente circa 620-720 MiB per l'archivio più la preparazione, e un aggiornamento può raggiungere un picco vicino a 1,2 GiB finché la vecchia generazione resta attiva. Il programma di installazione calcola il requisito esatto dall'indice firmato e dalle generazioni correnti prima di scaricare o estrarre, e fallisce subito se il volume dati è troppo piccolo.

```yaml
deploy:
  resources:
    limits:
      cpus: '4'
      memory: 4G
```

### Completo (strumenti AI su NVIDIA CUDA) {#full-ai-tools-on-nvidia-cuda}

| Risorsa | Requisito |
|---|---|
| CPU | 6-8 core (la preparazione video e la concorrenza girano su CPU anche con l'AI su GPU) |
| RAM | 8 GB |
| GPU | NVIDIA con 8+ GB di VRAM (consigliati 12 GB) |
| Disco | ~35 GB in totale |

Una GPU NVIDIA (CUDA) accelera enormemente i modelli AI più pesanti. Misurato su una RTX 4070 rispetto a una CPU moderna:

| Strumento AI | Accelerazione con GPU | Note |
|---|---|---|
| Upscale AI (RealESRGAN 2×) | **~47×** | Il vantaggio maggiore: meno di un secondo contro ~33 s (minuti sulle immagini grandi) |
| Miglioramento dei volti (CodeFormer) | **~12×** | ~0,9 s contro ~11 s |
| Trascrizione (Whisper) | ~4,5× | |
| Rimozione / sostituzione / sfocatura dello sfondo | ~4× | ~7 s su GPU contro ~29 s su CPU |
| Colorizzazione | ~1,8× | |
| OCR, rilevamento dei volti, red-eye, noise-removal | ~1× | Già veloci su CPU, una GPU non aiuta |
| Restauro delle foto | nessuna | Limitato dalla CPU anche su GPU (0% di utilizzo GPU); qui conta più una CPU veloce che una GPU |

Gli strumenti per cui vale la pena avere una GPU sono **upscale, miglioramento dei volti, trascrizione e rimozione dello sfondo**. Rilevamento dei volti, OCR e red-eye sono limitati dalla CPU e già veloci, quindi una GPU non aggiunge nulla.

Il picco di utilizzo della VRAM raggiunge 7,5 GB durante l'upscale con miglioramento dei volti. Una GPU NVIDIA da 6 GB funziona per la maggior parte degli strumenti AI singolarmente ma fallisce con l'upscale. Con 8-12 GB di VRAM si gestisce tutto.

L'accelerazione tramite iGPU Intel/AMD con VA-API, Quick Sync o OpenCL oggi non è supportata per l'inferenza AI. Mappare `/dev/dri` nel container non abilita l'accelerazione GPU per l'AI; SnapOtter eseguirà gli strumenti AI su CPU a meno che NVIDIA CUDA non sia disponibile.

```yaml
deploy:
  resources:
    limits:
      cpus: '4'
      memory: 8G
    reservations:
      devices:
        - driver: nvidia
          count: all
          capabilities: [gpu]
```

### Utenti concorrenti {#concurrent-users}

Richieste parallele di ridimensionamento immagine verso il container dell'app con il limite predefinito di 4 core:

| Richieste concorrenti | Tempo medio di risposta | Errori |
|---|---|---|
| 1 | 0,4s | 0 |
| 5 | 1,2s | 0 |
| 10 | 2,1s | 0 |

Il tempo di risposta peggiora in modo sublineare e senza errori man mano che il pool di worker si satura. Aumentare il limite `cpus:` del container dell'app (o usare un host con più core) alza il tetto. Tieni presente che i job pesanti (transcodifica video, AI su CPU) occupano un worker per tutta la loro durata, quindi dimensiona la CPU in base al numero previsto di job pesanti concorrenti, non solo al numero di richieste.

### Formati di immagine supportati {#supported-image-formats}

SnapOtter supporta **oltre 55 formati di input** e **14 formati di output**, inclusi file RAW di oltre 20 marchi di fotocamere, formati professionali (PSD, EPS, OpenEXR, HDR), codec moderni (JPEG XL, AVIF, HEIC, QOI) e formati scientifici e di gaming (FITS, DDS).

Consulta l'[elenco completo dei formati](/it/guide/supported-formats) per i dettagli su ogni formato supportato, il decoder usato e i controlli di qualità disponibili.

### Limitazioni note {#known-limitations}

- Il **ridimensionamento sensibile al contenuto** si blocca su immagini grandi (>5 MP) a causa di una limitazione del binario caire. Funziona bene con immagini più piccole.
- La **decodifica HEIF** richiede 13-23 secondi. HEIC (la variante di Apple) è molto più veloce, con 0,3-0,9 secondi.
- L'**upscale** senza GPU riduce un input che supera il limite della CPU (4 MP per impostazione predefinita, meno con fattori di scala alti) prima dell'upscaling, ed è molto più lento che su una GPU. [`MAX_CPU_UPSCALE_MP`](/it/guide/configuration#processing-limits) alza o rimuove quel limite se l'host ha la RAM sufficiente.
- Il miglioramento dei volti con **CodeFormer** è molto più lento di GFPGAN (53s contro 2s su GPU). GFPGAN è consigliato per la maggior parte dei casi d'uso.

### Installazione dei bundle AI con più repliche {#ai-bundle-installs-with-several-replicas}

Modifica i bundle AI con una sola replica in esecuzione. Installare un bundle, importarne uno offline o reimpostare l'ambiente AI riscrive l'ambiente Python condiviso in `/data/ai/venv`. Un'installazione attende i job AI della propria replica e ognuna di queste operazioni riavvia poi il sidecar di quella replica, ma nessuna può vedere i job AI delle altre repliche. I loro sidecar mantengono torch e ONNX Runtime caricati da quella directory mentre viene riscritta, e possono andare in crash a metà job. Riduci la distribuzione a una sola replica (o ferma le altre), esegui la modifica, poi riporta il numero di repliche al valore originale.

### Bundle AI dopo l'aggiornamento dell'immagine {#ai-bundles-after-an-image-upgrade}

I bundle AI risiedono nell'ambiente Python in `/data/ai/venv`, che il container popola dall'immagine al primo avvio. Quando un aggiornamento cambia i pacchetti Python di base dell'immagine, il timbro `/opt/venv/.venv-version` (un hash della versione dell'interprete e di `pip freeze`) non corrisponde più alla copia sul volume. Al successivo avvio SnapOtter ricostruisce `/data/ai/venv` dall'immagine e azzera `/data/ai/installed.json`, quindi i bundle installati smettono di funzionare finché non li reinstalli da **Impostazioni → Funzioni AI**. Se erano installati dei bundle, il log del container stampa `WARNING: Installed AI feature bundles were reset after base venv upgrade. They will be reinstalled automatically on startup.`, cosa attesa su quelle versioni e non un errore. I modelli in `/data/ai/models` vengono conservati, e solo un aggiornamento che sposta il timbro lo provoca, quindi la maggior parte degli aggiornamenti lascia i bundle al loro posto.

## Volumi {#volumes}

| Mount / Volume | Scopo | Obbligatorio? |
|---|---|---|
| `/data` (app) | Modelli AI, venv Python, file degli utenti | **Sì** - senza di esso si perdono i file |
| `/tmp/workspace` (app) | File temporanei di elaborazione e output dei job (puliti automaticamente). Non è archiviato sotto `/data`, quindi i risultati si perdono quando il container viene sostituito, a meno che non sia montato | Consigliato |
| `SnapOtter-pgdata` (postgres) | Directory dati di PostgreSQL (utenti, impostazioni, pipeline, job) | **Sì** - senza di esso si perdono i dati |
| `SnapOtter-redisdata` (redis) | File append-only di Redis per code di job durevoli | Consigliato |

Se rendi persistente lo stato IA separatamente invece di montare tutto `/data`, monta `/data/ai` nel suo complesso anziché montare `/data/ai/venv` e le directory sorelle singolarmente.

### Conservare l'output dei job con `docker run` {#keeping-job-output}

I risultati dei job risiedono sotto `/tmp/workspace`, che fa parte del filesystem del container a meno che non lo monti. Con solo `-v SnapOtter-data:/data`, utenti, impostazioni e file persistono, ma i risultati dei job precedenti vanno persi quando il container viene sostituito e i loro link di download restituiscono 404. Per conservarli, monta anche lo spazio di lavoro:

```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data -v SnapOtter-workspace:/tmp/workspace snapotter/snapotter:latest
```

Gli stack Compose montano già `SnapOtter-workspace`.

### Bind mount e volumi con nome {#bind-mounts-vs-named-volumes}

**Volumi con nome** (consigliati): Docker gestisce automaticamente i permessi:
```yaml
volumes:
  - SnapOtter-data:/data
```

**Bind mount**: i permessi li gestisci tu. Imposta [`PUID`](/it/guide/configuration#env-puid)/[`PGID`](/it/guide/configuration#env-pgid) in modo che corrispondano al tuo utente host:
```yaml
volumes:
  - ./SnapOtter-data:/data
environment:
  - PUID=1000    # Your host UID (run: id -u)
  - PGID=1000    # Your host GID (run: id -g)
```

### Permessi di archiviazione {#storage-permissions}

SnapOtter scrive in due posizioni durante l'esecuzione: `/data` (file degli utenti, log, modelli AI e venv Python) e `/tmp/workspace` (area temporanea di elaborazione). Entrambe devono essere scrivibili dall'utente con cui gira il container. In caso contrario, il container **fallisce subito all'avvio** con un messaggio che indica la directory, UID/GID in uso e come risolvere, invece di avviarsi come "healthy" e poi fallire al primo caricamento con un errore criptico. La directory dei log (`LOG_DIR`, `/data/logs` nell'immagine) viene controllata allo stesso modo, in ogni modalità di archiviazione, perché i log restano locali anche quando i file risiedono su S3.

La gestione dei permessi dipende da come viene avviato il container:

**Predefinito (parte come root, passa a `snapotter`)**: l'entrypoint parte come root, corregge la proprietà dei volumi montati, poi passa all'utente senza privilegi `snapotter` tramite `gosu`. I volumi con nome funzionano senza configurazione. Per i bind mount, imposta `PUID`/`PGID` sul tuo utente host (sopra) così i file che scrive appartengono a te.

**Kubernetes / OpenShift (non root tramite `runAsUser`)**: avviato direttamente come utente non root, il container non può eseguire chown dei volumi da solo, quindi l'orchestratore deve renderli scrivibili. Imposta `fsGroup`:

```yaml
securityContext:
  runAsUser: 999
  runAsGroup: 999
  fsGroup: 999        # makes mounted volumes writable by the pod
```

Le directory scrivibili dell'immagine appartengono al gruppo GID 0 e sono scrivibili dal gruppo, quindi un pod eseguito con un **UID arbitrario** più il gruppo supplementare root (l'impostazione predefinita di OpenShift) può scrivere senza `chown`.

**TrueNAS Scale (e altre configurazioni con "UID estraneo")**: TrueNAS esegue le app come utente non root (spesso `568:568`) e monta dataset host di proprietà di un utente diverso, quindi né l'entrypoint né `fsGroup` li rendono scrivibili da soli. Scegli una di queste opzioni:

- **Esegui l'app come root** (consigliato): lascia non impostato l'utente dell'app oppure impostalo su `0`, e lascia che l'entrypoint predefinito corregga i permessi e passi a `snapotter`.
- **Esegui come UID `999`**: imposta utente/gruppo dell'app su `999:999` (l'utente integrato `snapotter` di SnapOtter) in modo che corrisponda alla proprietà dell'immagine.
- **`chown` il dataset host** all'UID con cui gira il container, dalla shell di TrueNAS:

  ```bash
  # Use the UID from the startup error (or run `id` inside the container)
  chown -R 568:568 /mnt/<pool>/<dataset>
  ```

L'errore di avvio indica l'UID esatto da usare, quindi il percorso più rapido è avviare l'app una volta, leggere il messaggio, poi `chown` (o modificare l'utente) di conseguenza.

### Podman e SELinux {#podman-selinux}

Questi passaggi sono stati testati con Podman 6.1 rootless e podman-compose 1.6 su Fedora 45 con SELinux in modalità enforcing.

I file Compose di questa documentazione funzionano così come sono con `podman compose up -d` (o `podman-compose up -d`). Scrivi l'immagine con il suo registro, `docker.io/snapotter/snapotter:latest`, così Podman non deve risolvere un nome breve.

I **volumi con nome** non richiedono modifiche. Podman li etichetta da sé per SELinux.

I **bind mount** richiedono `:Z` su ciascuno. Senza, SELinux impedisce al container di scrivere nella directory, e questo si riavvia in un ciclo registrando `mkdir: cannot create directory '/data/ai': Permission denied`. `:Z` rietichetta la directory solo per questo container. Usa invece `:z` minuscolo se un altro container deve condividere la stessa directory. Punta l'uno o l'altro solo a una directory creata per SnapOtter, mai alla tua directory home o a un percorso di sistema, perché Podman ne cambia l'etichetta SELinux.

```yaml
services:
  snapotter:
    image: docker.io/snapotter/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"
    volumes:
      - ./data:/data:Z
      - ./workspace:/tmp/workspace:Z
    environment:
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=admin
    restart: unless-stopped
```

**Proprietà dei file.** Podman rootless mappa gli utenti del container nel tuo intervallo di ID subordinati, quindi i file che SnapOtter scrive in un bind mount compaiono sull'host con un proprietario dal numero alto come `525286`, non te. Impostare solo `PUID`/`PGID` non cambia la situazione. Puoi comunque elencarli o rimuoverli tramite la stessa mappatura:

```bash
podman unshare ls -l data
podman unshare rm -rf data
```

Per avere i file di proprietà del tuo utente, mappa il tuo UID nel container, lascia che l'entrypoint parta come root per poter configurare i volumi e passa i tuoi ID:

```yaml
    userns_mode: keep-id
    user: "0:0"
    environment:
      - PUID=1000    # your UID (run: id -u)
      - PGID=1000    # your GID (run: id -g)
```

Se il tuo UID non è 1000 ma il tuo GID sì, `PGID` non viene ancora applicato ([#5392](https://github.com/snapotter-hq/SnapOtter/issues/5392)).

## Variabili d'ambiente {#environment-variables}

| Variabile | Predefinito | Descrizione |
|---|---|---|
| [`AUTH_ENABLED`](/it/guide/configuration#env-auth-enabled) | `true` | Abilita/disabilita l'obbligo di accesso |
| [`DEFAULT_USERNAME`](/it/guide/configuration#env-default-username) | `admin` | Nome utente amministratore iniziale |
| [`DEFAULT_PASSWORD`](/it/guide/configuration#env-default-password) | `admin` | Password amministratore iniziale (cambio forzato al primo accesso) |
| [`MAX_UPLOAD_SIZE_MB`](/it/guide/configuration#env-max-upload-size-mb) | `0` (illimitato) | Limite di caricamento per file in MB. L'immagine fornisce `0`; una build dai sorgenti parte da 100 |
| [`MAX_BATCH_SIZE`](/it/guide/configuration#env-max-batch-size) | `0` (illimitato) | Numero massimo di file per richiesta batch. L'immagine fornisce `0`; una build dai sorgenti parte da 100 |
| [`RATE_LIMIT_PER_MIN`](/it/guide/configuration#env-rate-limit-per-min) | `1000` | Richieste API al minuto per IP (imposta 0 per disabilitare) |
| [`MAX_USERS`](/it/guide/configuration#env-max-users) | `0` (illimitato) | Numero massimo di account utente |
| [`TRUST_PROXY`](/it/guide/configuration#env-trust-proxy) | `loopback,linklocal,uniquelocal` | Quali peer possono impostare l'IP del client tramite `X-Forwarded-For`. Per impostazione predefinita solo reti private |
| `PUID` | `999` | Esegui con questo UID (per i permessi dei bind mount). Richiede un filesystem root scrivibile; consulta la [guida alla sicurezza](/it/guide/security#why-read-only-is-not-set) |
| `PGID` | `999` | Esegui con questo GID (per i permessi dei bind mount). Richiede un filesystem root scrivibile; consulta la [guida alla sicurezza](/it/guide/security#why-read-only-is-not-set) |
| [`LOG_LEVEL`](/it/guide/configuration#env-log-level) | `info` | Livello di dettaglio dei log: fatal, error, warn, info, debug, trace |
| [`CONCURRENT_JOBS`](/it/guide/configuration#env-concurrent-jobs) | `0` (auto) | Numero massimo di job AI elaborati in parallelo |
| [`SESSION_DURATION_HOURS`](/it/guide/configuration#env-session-duration-hours) | `168` | Durata della sessione di accesso (7 giorni) |
| [`CORS_ORIGIN`](/it/guide/configuration#env-cors-origin) | (vuoto) | Origini consentite separate da virgole, oppure vuoto per la stessa origine |

### Proxy in uscita e CA privata {#outbound-proxy-and-private-ca}

Il container ufficiale abilita il supporto di Node per il proxy da variabili d'ambiente. Se SnapOtter deve raggiungere il repository del runtime OCR o altri servizi HTTPS tramite un proxy aziendale, imposta `HTTPS_PROXY` (e `HTTP_PROXY` quando serve). Imposta `NO_PROXY` su un elenco, separato da virgole, di host da raggiungere direttamente, come Postgres, Redis e l'object storage interno.

Se il proxy o un servizio interno è firmato da un'autorità di certificazione privata, monta il certificato della CA in sola lettura e punta `NODE_EXTRA_CA_CERTS` a esso. Il file deve esistere quando parte il processo Node:

```yaml
services:
  app:
    environment:
      HTTPS_PROXY: http://proxy.example.internal:3128
      HTTP_PROXY: http://proxy.example.internal:3128
      NO_PROXY: postgres,redis,minio,localhost,127.0.0.1
      NODE_EXTRA_CA_CERTS: /etc/snapotter/custom-ca.pem
    volumes:
      - ./company-ca.pem:/etc/snapotter/custom-ca.pem:ro
```

Tieni le credenziali del proxy fuori dal file Compose (per esempio in un file `.env` protetto o in un secret). Non disabilitare la verifica TLS: l'indice OCR firmato autentica i metadati della release, mentre la normale validazione TLS continua a proteggere il trasporto e ogni altra richiesta in uscita.

Se huggingface.co stesso è bloccato o limitato, anziché richiedere un proxy, indirizza i download AI a un mirror di Hugging Face con `HF_ENDPOINT` (per esempio `HF_ENDPOINT: https://hf-mirror.com`). Consulta [Download tramite mirror](/it/api/ai#downloading-through-a-mirror).

## Health check {#health-check}

Il container include un health check integrato:

```bash
# Check container health status
docker inspect --format='{{.State.Health.Status}}' SnapOtter

# Manual health check
curl http://localhost:1349/api/v1/health
# {"status":"healthy","version":"x.y.z"}
```

## Reverse proxy {#reverse-proxy}

`TRUST_PROXY` ha come valore predefinito `loopback,linklocal,uniquelocal`, quindi SnapOtter crede a `X-Forwarded-For` solo da un peer su una rete privata. Un reverse proxy sullo stesso host, su una rete Docker o sulla tua LAN è considerato attendibile di default, il che significa che limitazione della frequenza, limitatore di forza bruta del login, registro di audit e allowlist IP enterprise vedono tutti l'IP reale del client senza alcuna configurazione.

Imposta `TRUST_PROXY=true` solo quando il proxy davanti raggiunge SnapOtter da un indirizzo **pubblico**, per esempio un bilanciatore di carico cloud su una rete diversa. Su un'istanza esposta direttamente, quel valore rende `request.ip` controllabile da un attaccante, perché chi ruota l'header ottiene un nuovo bucket di rate limit a ogni richiesta.

Due cose da sapere prima di misurare gli IP dei client. Docker Desktop su macOS e Windows serve una porta pubblicata tramite un proxy in userland che riscrive ogni indirizzo di origine con il gateway della VM `192.168.65.1`, quindi nessun valore di `TRUST_PROXY` recupera il vero client lì; distribuisci su Linux per qualsiasi cosa esposta a Internet. E su qualsiasi piattaforma, raggiungere una porta pubblicata tramite `localhost` viene osservato come il gateway del bridge e non come il tuo client, quindi un test su localhost non dice nulla su come viene attribuito un client reale. La tabella completa dei valori di `TRUST_PROXY` e l'avvertenza su Docker Desktop si trovano in [SECURITY.md](https://github.com/snapotter-hq/SnapOtter/blob/main/SECURITY.md#client-ip-resolution-trust_proxy).

Due cose contano per ogni proxy qui sotto: consentire corpi di richiesta grandi (caricamenti) e non mettere in buffer le risposte. Un proxy che mette in buffer le risposte interrompe l'avanzamento SSE e, in modo più evidente, fa sì che il download di un file grande "parta ma non finisca mai", perché il proxy trattiene l'intero file prima di passarlo. SnapOtter invia `X-Accel-Buffering: no` sui download così nginx li trasmette in streaming anche se il buffering resta attivo altrove, ma i proxy diversi da nginx richiedono di disabilitare esplicitamente il buffering delle risposte (mostrato in ogni configurazione qui sotto). Se un download si blocca a metà, un proxy con buffering davanti è la prima cosa da controllare.

Una nota su HSTS: l'API invia `Strict-Transport-Security` su ogni risposta, quindi un proxy che inoltra gli header di risposta (tutte le configurazioni qui sotto lo fanno) non richiede alcuna configurazione HSTS propria. Solo se il tuo proxy è configurato per rimuovere o sovrascrivere gli header di risposta upstream devi preservare l'header o riaggiungerlo al perimetro.

### Nginx {#nginx}

```nginx
server {
    # Plain HTTP shown for brevity. Terminate TLS in your own `listen 443 ssl`
    # server block; the Strict-Transport-Security header the API sends passes
    # through with every proxied response, so no add_header is needed there.
    listen 80;
    server_name images.example.com;

    # Match MAX_UPLOAD_SIZE_MB (0 = nginx default 1M, so set high for unlimited)
    client_max_body_size 500M;

    location / {
        proxy_pass http://localhost:1349;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Stream responses instead of buffering: needed for SSE progress
        # (batch, AI, feature installs) and for large file downloads.
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}
```

### Distribuzione sotto un sottopercorso {#subpath}

Per servire `https://example.com/snapotter`, imposta [`BASE_PATH=/snapotter`](/it/guide/configuration#env-base-path) nell'
ambiente del container SnapOtter e riavvialo. I file Compose ufficiali per CPU e GPU
accettano anche `BASE_PATH` dalla tua shell o dal file Compose `.env`. La stessa
immagine funziona a qualsiasi percorso; non serve ricompilare il frontend.

`BASE_PATH` accetta segmenti separati da barre contenenti lettere, cifre, `_` oppure
`-`, inclusi percorsi annidati come `/apps/snapotter`. Una barra finale è
facoltativa. Lascialo vuoto (il valore predefinito), oppure imposta `/`, per una distribuzione alla radice.

Nel tuo blocco server HTTPS di Nginx esistente, usa:

```nginx
location = /snapotter {
    return 308 /snapotter/$is_args$args;
}
location /snapotter/ {
    proxy_pass http://localhost:1349;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 500M;
    proxy_buffering off;
    proxy_read_timeout 300s;
}
```

Questo esempio conserva il prefisso. Sono supportati anche i proxy che rimuovono `/snapotter` prima di
inoltrare. Gli health check interni possono continuare a usare
`/api/v1/health`. Per OIDC o SAML, imposta anche
[`EXTERNAL_URL=https://example.com/snapotter`](/it/guide/oidc#env-external-url) e aggiorna gli URL di callback
del provider di identità in modo che includano rispettivamente `/snapotter/api/auth/oidc/callback` o
`/snapotter/api/auth/saml/callback`.

Gli script API continuano a funzionare senza modifiche: gli URL nelle risposte dell'API, come il
`downloadUrl` di uno strumento, iniziano con `/api/` qualunque sia `BASE_PATH`. Aggiungili
all'URL di base della tua istanza (`https://example.com/snapotter` + `/api/v1/download/...`)
invece di risolverli rispetto alla radice del dominio.

Apri l'interfaccia tramite l'URL con prefisso (`https://example.com/snapotter`). Un
browser che arriva senza il prefisso viene reindirizzato lì automaticamente; ci si aspetta che solo le richieste
API raggiungano l'app senza prefisso. Se i log riportano
`Requests arrive under /snapotter/ but BASE_PATH is empty`, il tuo proxy sta
inoltrando un prefisso che `BASE_PATH` non dichiara: impostalo in `BASE_PATH`,
oppure rimuovi il prefisso nel proxy.

### Nginx Proxy Manager {#nginx-proxy-manager}

1. Aggiungi un nuovo Proxy Host
2. Imposta Domain Name sul tuo dominio
3. Imposta Scheme su `http`, Forward Hostname su `SnapOtter` (o sull'IP del tuo container), Forward Port su `1349`
4. Abilita il supporto WebSocket
5. In Advanced, aggiungi: `client_max_body_size 500M;` e `proxy_buffering off;`

L'header `Strict-Transport-Security` dell'API passa invariato attraverso NPM; l'opzione HSTS nella scheda SSL è facoltativa in aggiunta.

### Traefik {#traefik}

```yaml
# Add these labels to the SnapOtter service in docker-compose.yml
labels:
  - "traefik.enable=true"
  - "traefik.http.routers.snapotter.rule=Host(`images.example.com`)"
  - "traefik.http.routers.snapotter.entrypoints=websecure"
  - "traefik.http.routers.snapotter.tls.certresolver=letsencrypt"
  - "traefik.http.services.snapotter.loadbalancer.server.port=1349"
  # Increase upload limit (default 2MB is too low)
  - "traefik.http.middlewares.snapotter-body.buffering.maxRequestBodyBytes=524288000"
  - "traefik.http.routers.snapotter.middlewares=snapotter-body"
```

Traefik inoltra invariati gli header di risposta upstream, quindi l'header `Strict-Transport-Security` dell'API raggiunge i browser senza un middleware `headers`. Se ne esegui già uno che riscrive gli header di risposta, assicurati che lasci intatto quell'header.

### Caddy {#caddy}

```txt
images.example.com {
    reverse_proxy localhost:1349 {
        flush_interval -1
        transport http {
            read_timeout 300s
            write_timeout 300s
        }
    }
}
```

`flush_interval -1` disabilita il buffering delle risposte, necessario per gli eventi di avanzamento SSE (elaborazione batch, strumenti AI, installazione di funzioni) e perché i download di file grandi vengano trasmessi in streaming invece di bloccarsi. I timeout estesi permettono di completare i caricamenti di file grandi senza che Caddy chiuda in anticipo la connessione. Caddy inoltra inoltre l'header `Strict-Transport-Security` dell'API senza modificarlo, quindi per HSTS non serve alcuna direttiva `header`.

### Cloudflare Tunnels {#cloudflare-tunnels}

```bash
cloudflared tunnel --url http://localhost:1349
```

Nota: Cloudflare ha un limite di caricamento di 100 MB sui piani gratuiti. Imposta `MAX_UPLOAD_SIZE_MB=100` di conseguenza.

Il tunnel inoltra gli header di risposta dell'API, compreso `Strict-Transport-Security`, quindi non serve alcuna configurazione HSTS nella dashboard (l'impostazione HSTS di Cloudflare sul proprio perimetro è facoltativa in aggiunta).

## Risoluzione dei problemi {#troubleshooting}

### "Postgres not reachable: EAI_AGAIN" subito dopo un primo avvio fallito {#eai-again-after-failed-first-start}

Se il primo `docker compose up -d` fallisce a metà (di solito perché una porta è già in uso), un semplice nuovo tentativo con `up -d` può avviare il container dell'app senza collegarlo alla rete compose. L'app entra allora in un ciclo di crash con:

```
Postgres not reachable: EAI_AGAIN
```

mentre `docker ps` mostra postgres in stato healthy. L'errore è reale ma punta al container sbagliato: senza la rete, il DNS per l'hostname `postgres` non può risolversi affatto, e la policy di riavvio ripropone all'infinito lo stesso errore.

Correggi ciò che ha interrotto il primo avvio (di solito: libera la porta), poi forza la ricreazione del container dell'app in modo che si ricolleghi alla rete:

```bash
docker compose up -d --force-recreate SnapOtter
```

### Windows: raggiungibile da altri dispositivi, non dal PC stesso {#windows-wsl2-loopback}

Con Docker in esecuzione dentro WSL2 (la configurazione Windows più comune), lo stack può essere raggiungibile da ogni altra macchina della rete mentre `http://localhost:1349` va in timeout sull'host Windows stesso, anche con la modalità di rete mirrored di WSL abilitata. La porta non compare mai in `netstat` di Windows, e i container non hanno alcun problema.

Apri l'app da un altro dispositivo, oppure da dentro la distro usando il suo indirizzo (`hostname -I` nella shell WSL). Se l'inoltro di localhost funziona nella tua versione di WSL, consideralo un extra su cui non fare affidamento.

## CI/CD {#ci-cd}

Il repository GitHub ha tre workflow:

- **ci.yml** - Parte automaticamente a ogni push e PR. Esegue lint, controllo dei tipi, test, build e convalida dell'immagine Docker (senza pubblicarla).
- **release.yml** - Avviato manualmente tramite `workflow_dispatch`. Esegue semantic-release per creare un tag di versione e una release GitHub, poi compila un'immagine Docker multi-architettura (amd64 + arm64) e la pubblica su Docker Hub (`snapotter/snapotter`) e GitHub Container Registry (`ghcr.io/snapotter-hq/snapotter`).
- **deploy-docs.yml** - Compila questo sito di documentazione e lo distribuisce su Cloudflare Pages a ogni push su `main`.

Per creare una release, vai su **Actions > Release > Run workflow** nell'interfaccia di GitHub, oppure esegui:

```bash
gh workflow run release.yml
```

Semantic-release determina la versione dalla cronologia dei commit. Il tag Docker `latest` punta sempre alla release più recente.

## Analisi {#analytics}

SnapOtter include analisi anonime di utilizzo del prodotto (schemi di utilizzo degli strumenti, report di errori) per aiutare a individuare bug e migliorare le funzioni. Sono attive per impostazione predefinita e un amministratore può disattivarle nelle Impostazioni. I tuoi file, i nomi dei file e i dati personali non ne fanno mai parte. SnapOtter funziona normalmente con le analisi disabilitate.

### Disattivare le analisi {#disabling-analytics}

La disattivazione a runtime è un interruttore con un clic per l'amministratore. Apri Impostazioni > Sistema > Privacy e disattiva Analisi anonime di utilizzo del prodotto. Si interrompono subito per l'intera istanza, senza bisogno di ricompilare.

Per avviare una nuova istanza con le analisi già disattivate, imposta [`SNAPOTTER_ANALYTICS_DEFAULT=off`](/it/guide/configuration#env-snapotter-analytics-default) sul servizio dell'app prima del suo primo avvio. Imposta solo il valore iniziale, quindi un amministratore può comunque riattivare le analisi in seguito.

Per un'immagine che non possa mai emettere analisi, imposta lo spegnimento definitivo in fase di build clonando il repository e ricompilando:

```bash
git clone https://github.com/snapotter-hq/SnapOtter.git
cd SnapOtter
docker compose -f docker/docker-compose.yml build --build-arg SNAPOTTER_ANALYTICS=off
docker compose -f docker/docker-compose.yml up -d
```

Oppure aggiungi l'argomento di build al tuo `docker-compose.yml` esistente:

```yaml
services:
  snapotter:
    build:
      context: .
      dockerfile: docker/Dockerfile
      args:
        SNAPOTTER_ANALYTICS: "off"
```
