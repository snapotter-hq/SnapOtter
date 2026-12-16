---
description: "Installa SnapOtter con Docker in un solo comando, accedi e apri il tuo primo strumento. Copre accelerazione GPU, macchine piccole, Docker Compose e compilazione dai sorgenti."
i18n_source_hash: 83904ca2a31e
i18n_provenance: human
i18n_output_hash: eb87373a1aa2
i18n_hash_version: 2
i18n_stale: true
---

# Per iniziare {#getting-started}

::: tip Prova prima di installare
Esplora l'interfaccia completa su [demo.snapotter.com](https://demo.snapotter.com), senza registrazione né installazione.
:::

## Avvio rapido {#quick-start}

Esegui un solo comando:


```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data snapotter/snapotter:latest
```

Poi apri [http://localhost:1349](http://localhost:1349) e accedi con `admin` / `admin`. Al primo accesso ti verrà chiesto di cambiare la password.

Ora apri uno strumento. Sceglilo dalla barra laterale, oppure vai direttamente a [Ridimensiona](http://localhost:1349/image/resize), trascina un'immagine e scarica il risultato.

Questa è l'intera installazione. Questo singolo container esegue tutto ciò che serve: se non è impostato [`DATABASE_URL`](/it/guide/configuration#env-database-url), avvia PostgreSQL e Redis in proprio sull'interfaccia di loopback (modalità incorporata) e conserva tutti i dati nel volume `SnapOtter-data`. È il modo più rapido per provare SnapOtter o per ospitarlo in un homelab. La modalità incorporata viene eseguita come root (impostazione predefinita) e si disattiva per singolo servizio non appena imposti `DATABASE_URL` o `REDIS_URL`, così un PostgreSQL gestito può restare fuori mentre Redis resta qui. Per la produzione, usa lo [stack Docker Compose](#docker-compose), che mantiene PostgreSQL e Redis in container separati.

I risultati dei job non vengono conservati nel volume dei dati, quindi scompaiono quando il container viene sostituito (per esempio con l'aggiornamento dell'immagine) e i relativi link di download smettono di funzionare. [Conservare l'output dei job](/it/guide/deployment#keeping-job-output) nella guida alla distribuzione spiega come mantenerli.

::: tip Esecuzione con 4 GB di RAM o meno
Su un Raspberry Pi, un vecchio portatile o un piccolo VPS, esegui un job alla volta e limita il pool di thread delle immagini aggiungendo `-e CONCURRENT_JOBS=1 -e MAX_WORKER_THREADS=2` al comando precedente, ed evita i bundle AI più pesanti. [Configurazioni a risorse limitate](/it/guide/low-resource#tuning-knobs) elenca gli altri limiti utili da impostare e cosa aspettarsi da un hardware ridotto.
:::

::: tip Analisi anonime di utilizzo del prodotto
SnapOtter include per impostazione predefinita analisi anonime di utilizzo del prodotto. Per disattivarle, apri **Impostazioni → Sistema → Privacy** e disattiva **Analisi anonime di utilizzo del prodotto**. Si interrompono subito per l'intera istanza.

Puoi anche impostare la variabile d'ambiente `SNAPOTTER_TELEMETRY=0` (funzionano anche `false` e `off`) per disattivare tutta la telemetria dell'istanza senza ricompilare.

Il monitoraggio degli errori è basato su [Sentry](https://sentry.io), che sponsorizza SnapOtter tramite il suo programma open source.

Per i dettagli su cosa viene raccolto, consulta [Cosa raccoglie SnapOtter](/it/guide/telemetry).
:::

## Accelerazione GPU {#gpu-acceleration}

Una GPU NVIDIA rende molto più veloci gli strumenti AI più pesanti: upscaling (circa 47 volte), miglioramento dei volti (circa 12 volte), trascrizione e rimozione dello sfondo (circa 4 volte ciascuno). OCR, rilevamento dei volti e restauro delle foto restano limitati dalla CPU, quindi una GPU non li aiuta. La stessa immagine copre entrambi i casi; aggiungi `--gpus all`:


```bash
docker run -d --name SnapOtter -p 1349:1349 --gpus all -v SnapOtter-data:/data snapotter/snapotter:latest
```

Serve il [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) sull'host. Senza CUDA, SnapOtter passa automaticamente alla CPU. L'accelerazione tramite iGPU Intel/AMD con VA-API, Quick Sync o OpenCL oggi non è supportata per l'inferenza AI.

- [Requisiti hardware](/it/guide/deployment#full-ai-tools-on-nvidia-cuda) riporta i tempi completi di GPU e CPU, e [Benchmark dell'immagine Docker](/it/guide/docker-tags#benchmarks) i valori a caldo e di avvio a freddo.
- Se gli strumenti AI continuano a usare la CPU, consulta [Verificare l'accelerazione GPU](/it/guide/deployment#verify-gpu-acceleration).
- Per Compose, usa l'[avvio rapido NVIDIA CUDA](/it/guide/deployment#quick-start-nvidia-cuda) nella guida alla distribuzione.

## Altri modi per installare {#other-ways-to-install}

### Container singolo con Compose {#single-container-compose}

Lo stesso container in modalità incorporata dell'avvio rapido, scritto come file Compose per tenerlo sotto controllo e modificarlo più facilmente. Salvalo come `docker-compose.yml` ed esegui `docker compose up -d`:


```yaml
services:
  snapotter:
    image: snapotter/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace  # keeps job results across upgrades
    environment:
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=admin  # you're asked to change it on first login
    restart: unless-stopped
    # mem_limit: 4g
    # cpus: 2

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
```

Come il comando `docker run`, è pensato per provare SnapOtter e per installazioni piccole. Ogni impostazione di [Configurazione](/it/guide/configuration) va sotto `environment`.

Su Podman con SELinux, consulta [Podman e SELinux](/it/guide/deployment#podman-selinux).

### Docker Compose (produzione) {#docker-compose}

Usa il file di produzione mantenuto e testato a ogni release, invece di copiare da questa pagina un esempio Compose abbreviato:


```bash
install -d -m 700 snapotter && cd snapotter
curl --proto '=https' --tlsv1.2 -fsSLo docker-compose.yml \
  https://raw.githubusercontent.com/snapotter-hq/SnapOtter/v2.4.0/docker/docker-compose.yml

# Keep generated service credentials out of shell history and world-readable files.
umask 077
POSTGRES_PASSWORD="$(openssl rand -hex 32)"
REDIS_PASSWORD="$(openssl rand -hex 32)"
printf 'POSTGRES_PASSWORD=%s\nREDIS_PASSWORD=%s\n' \
  "$POSTGRES_PASSWORD" "$REDIS_PASSWORD" > .env

docker compose -f docker-compose.yml pull
docker compose -f docker-compose.yml up -d --no-build
```

Apri [http://localhost:1349](http://localhost:1349) e accedi con `admin` / `admin`.

Il [`docker/docker-compose.yml`](https://github.com/snapotter-hq/SnapOtter/blob/v2.4.0/docker/docker-compose.yml) di riferimento include tutti e quattro i volumi di runtime, health check, limiti di risorse, configurazione Redis durevole, immagini di database/cache fissate e l'attuale hardening dei container. Cambia subito la password predefinita dell'amministratore dopo il primo accesso. Per una distribuzione riproducibile, fissa l'immagine dell'applicazione SnapOtter al tag o al digest della release che hai verificato, invece di seguire `latest`.

Consulta [Configurazione](/it/guide/configuration) per tutte le variabili d'ambiente e [Sicurezza e hardening](/it/guide/security) per segreti, criteri di rete e indicazioni sui backup.

### GitHub Container Registry {#ghcr}

Sia Docker Hub sia GHCR pubblicano la stessa immagine a ogni release. Per scaricare da GHCR, cambia il nome dell'immagine:


```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data ghcr.io/snapotter-hq/snapotter:latest
```

### Compilare dai sorgenti {#build-from-source}

**Prerequisiti:** Node.js 22.22+, pnpm 9+, Docker (per Postgres + Redis), Python 3.11+ (per le funzioni AI), Git.


```bash
git clone https://github.com/snapotter-hq/SnapOtter.git
cd SnapOtter
docker compose -f docker-compose.dev.yml up -d   # start Postgres + Redis
pnpm install
pnpm dev
```

- Frontend: [http://localhost:1351](http://localhost:1351)
- Backend: [http://localhost:13490](http://localhost:13490)

## Cosa puoi fare {#what-you-can-do}

### Elaborazione dei file (oltre 200 strumenti) {#file-processing-200-tools}

| Modalità | Numero | Strumenti di esempio |
|----------|-------|---------------|
| **Immagine** | 121 | Estrai foto, Ridimensiona, Ritaglia, Comprimi, Converti, Rimuovi sfondo, Upscale, OCR, Filigrana, Collage, Colorizza, Strumenti GIF, preset di formato, Annota immagine |
| **Video** | 64 | Taglia, Ritaglia, Comprimi, Converti, Unisci, Estrai audio, Sottotitoli automatici, Video in GIF, Ridimensiona, Stabilizza, preset di formato |
| **Audio** | 58 | Taglia, Unisci, Converti, Normalizza, Riduzione del rumore, Trascrivi, Cambio di tonalità, Dissolvenza, Creatore di suonerie, preset di formato |
| **PDF e documenti** | 41 | Unisci, Dividi, Comprimi, OCR, Filigrana, Oscura, Ruota, Proteggi, Ripara |
| **Altri file** | 35 | CSV in JSON, JSON in XML, Unisci CSV, Dividi CSV, Crea ZIP, Estrai ZIP, Creatore di grafici, YAML/JSON, Converti font, Calcolatore di proporzioni, Base64, CSV / Excel in SQL, Word in PDF, Excel in PDF, preset di formato |

### Pipeline {#pipelines}

Concatena gli strumenti in flussi di lavoro a più passaggi e applicali a una singola immagine o a un intero batch:

1. Apri **Pipeline** nella barra laterale.
2. Aggiungi i passaggi (qualsiasi strumento, qualsiasi impostazione).
3. Esegui su un singolo file o su un intero batch in una volta.
4. Salva la pipeline per riutilizzarla in seguito.

Le pipeline consentono 20 passaggi per impostazione predefinita. Imposta [`MAX_PIPELINE_STEPS=0`](/it/guide/configuration#env-max-pipeline-steps) per rendere il limite illimitato.

### Libreria dei file {#file-library}

Ogni file che elabori può essere salvato nella tua libreria **File**. SnapOtter tiene traccia della cronologia completa delle versioni, così puoi ripercorrere ogni passaggio di elaborazione dal caricamento originale all'output finale.

Il salvataggio è esplicito: i risultati salvati nella libreria vengono conservati finché non li elimini, mentre quelli elaborati e non salvati vengono cancellati automaticamente dopo 72 ore (configurabile tramite [`FILE_MAX_AGE_HOURS`](/it/guide/configuration#env-file-max-age-hours)).

### API REST e chiavi API {#rest-api-api-keys}

Ogni strumento è accessibile via HTTP:


```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-api-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800,"height":600,"fit":"cover"}'
```

Genera le chiavi API in **Impostazioni → Chiavi API**. Consulta il [riferimento dell'API REST](/it/api/rest) per tutti gli endpoint, oppure visita [http://localhost:1349/api/docs](http://localhost:1349/api/docs) per il riferimento interattivo.

### Multiutente e team {#multi-user-teams}

Abilita più utenti con controllo degli accessi basato sui ruoli:

- **Admin**: accesso completo, gestisce utenti, team, impostazioni, tutti i file, pipeline e chiavi API
- **Utente**: usa gli strumenti, gestisce i propri file, pipeline e chiavi API

Crea team in **Impostazioni → Team** per raggruppare gli utenti.

Imposta [`AUTH_ENABLED=true`](/it/guide/configuration#env-auth-enabled) (oppure `false` per uso singolo o personale senza accesso).

### Lingue {#languages}

L'interfaccia è disponibile in 21 lingue, incluso il supporto da destra a sinistra per l'arabo. Ogni utente sceglie una lingua nelle impostazioni, dal selettore del globo nel piè di pagina o dalla pagina di accesso. Gli amministratori impostano la lingua predefinita dell'istanza in Impostazioni → Sistema. La guida alla traduzione elenca tutte le lingue supportate.

### Piattaforme {#platforms}

L'immagine dell'applicazione viene eseguita nativamente su x86-64 e arm64: server Intel e AMD, Mac con Apple Silicon e host ARM a 64 bit. L'ARM a 32 bit (armv7) non è supportato. Controlla i requisiti hardware nella guida al deployment prima di scegliere una macchina.

## Usalo dal telefono {#use-it-from-your-phone}

SnapOtter funziona nei browser mobili e puoi installarlo come app. Apri la tua istanza sul telefono, poi:

- **iPhone / iPad (Safari):** tocca Condividi, poi **Aggiungi a Home**.
- **Android (Chrome):** apri il menu del browser e tocca **Installa app**.

L'app installata si apre in una finestra propria, direttamente sulla tua istanza.

Un'avvertenza: i browser propongono l'installazione solo tramite HTTPS. Un indirizzo HTTP semplice sulla tua LAN funziona comunque bene in una scheda del browser; per l'installazione vera e propria, metti l'istanza dietro un reverse proxy con un certificato (consulta la [guida alla distribuzione](/it/guide/deployment)).

Su telefoni e tablet, gli strumenti per le immagini mostrano un pulsante **Scatta foto** accanto al pulsante di caricamento. Fotografa una ricevuta o una lavagna e finisce direttamente nello strumento.
