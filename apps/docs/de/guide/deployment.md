---
description: "SnapOtter in der Produktion mit Docker bereitstellen. Hardwareanforderungen, GPU-Einrichtung und Reverse-Proxy-Konfigurationen für Nginx, Traefik und Cloudflare."
i18n_source_hash: 5242552da36d
i18n_provenance: human
i18n_output_hash: 6e9531b77a31
i18n_hash_version: 2
---

# Bereitstellung {#deployment}

SnapOtter wird als Docker-Compose-Stack mit 3 Containern bereitgestellt: dem SnapOtter-App-Image, PostgreSQL 17 und Redis 8. Das App-Image unterstützt **linux/amd64** (mit NVIDIA CUDA zur KI-Beschleunigung) und **linux/arm64** (CPU) und läuft damit nativ auf Intel/AMD-Servern, Apple-Silicon-Macs und ARM-Geräten wie dem Raspberry Pi 4/5. Eine Intel/AMD-iGPU-Beschleunigung über VA-API, Quick Sync oder OpenCL wird für KI-Inferenz derzeit nicht unterstützt.

Unter [Docker-Image](./docker-tags) finden Sie die GPU-Einrichtung, Docker-Compose-Beispiele und das Festlegen von Versionen.

## Schnellstart (CPU) {#quick-start-cpu}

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

Die App ist anschließend unter `http://localhost:1349` erreichbar.

Der obige Stack verbindet sich als Datenbankbesitzer. Ab SnapOtter 2.3.0 können Sie Anfragen mit einer Rolle bedienen, die nur Zeilen lesen und schreiben darf; siehe [Rollen mit minimalen Rechten](./database#least-privilege-roles).

> **Docker-Hub-Ratenlimits?** Ersetzen Sie `snapotter/snapotter:latest` durch `ghcr.io/snapotter-hq/snapotter:latest`, um stattdessen aus der GitHub Container Registry zu laden. Beide Registries erhalten bei jedem Release dasselbe Image.

## Schnellstart (NVIDIA CUDA) {#quick-start-nvidia-cuda}

Für die NVIDIA-CUDA-Beschleunigung der unterstützten KI-Tools (Hintergrundentfernung, Hochskalierung, Gesichtsverbesserung):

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

### GPU-Beschleunigung prüfen {#verify-gpu-acceleration}

Prüfen Sie die CUDA-Erkennung in den Logs:

```bash
docker logs SnapOtter 2>&1 | head -20
# Look for: [gpu] CUDA available via torch
```

Wenn KI-Tools auf der CPU laufen, obwohl `--gpus all` und das NVIDIA Container Toolkit korrekt eingerichtet sind, installieren Sie das betroffene Bundle (zum Beispiel Hintergrundentfernung) unter **Einstellungen → KI-Funktionen** neu. Das Installationsprogramm stellt den GPU-Build von ONNX Runtime wieder her, den ein CPU-only-Build, der von einem anderen Bundle (etwa Transkription) mitgebracht wurde, in der gemeinsamen KI-Umgebung sonst überdecken kann. Wenn die Neuinstallation über die Oberfläche bei einem älteren Image die GPU nicht wiederherstellt, finden Sie die manuelle Reparatur in [Issue #490](https://github.com/snapotter-hq/SnapOtter/issues/490).

## Proxmox LXC {#proxmox-lxc}

Das Proxmox-LXC-Installationsprogramm wird im Projekt [community-scripts](https://community-scripts.org) gepflegt, nicht in diesem Repository. Es verwendet nicht die Standardwerte `admin` / `admin` aus den Docker-Beispielen. Die Installation erzeugt ein zufälliges Passwort mit 20 Zeichen für den Benutzer `admin` und speichert es im Container. Öffnen Sie eine Shell im Container und führen Sie aus:

```bash
cat ~/snapotter.creds
```

Derselbe Wert steht in `DEFAULT_PASSWORD` in `/opt/snapotter_data/.env`. Diese Variable legt das Konto nur beim ersten Start an. Wenn Sie das Passwort inzwischen in der App geändert haben, stimmt die Datei daher nicht mehr damit überein.

## Verwaltetes PostgreSQL mit Redis im Container {#managed-postgres-embedded-redis}

Manche Plattformen können das eingebettete PostgreSQL nicht hosten: Sein Datenverzeichnis braucht ein lokales POSIX-Dateisystem, und ein SMB- oder NFS-Volume schlägt fehl oder beschädigt es. Azure Container Apps ist eine davon. Betreiben Sie dort den einzelnen Container mit `DATABASE_URL` auf ein verwaltetes PostgreSQL und ohne `REDIS_URL`: Dann laufen nur Redis und die App, `initdb` entfällt, und `/data/postgres` wird nie geschrieben.

## Hardwareanforderungen {#hardware-requirements}

Diese Zahlen stammen aus Benchmarks auf einer Reihe von Systemen, von einer modernen amd64-Workstation mit NVIDIA RTX 4070 bis hinunter zu einem Raspberry Pi. Auf jedem wurde der gesamte Tool-Katalog ausgeführt, und die Docker-Ressourcenlimits wurden variiert, um die tatsächliche Untergrenze zu finden.

Sie betreiben SnapOtter am unteren Ende dieser Stufen (ein Pi, ein alter Laptop, ein VPS mit 2 GB)? [Ressourcenschonende Setups](/de/guide/low-resource) macht aus diesen Zahlen eine konkrete Anleitung mit abgestimmten Limits.

### Kurzübersicht {#quick-reference}

| Stufe | Einsatzzweck | CPU | RAM | GPU | Speicher |
|------|----------|-----|-----|-----|---------|
| Minimum | Tools ohne KI (Bild, Dateien, leichtes PDF) plus integrierte schnelle OCR und Gesichtserkennung; ein Benutzer; kleine Batches | 2 Kerne | 2 GB | Keine | ~7 GB |
| Empfohlen | Alle fünf Modalitäten inkl. Video, PDF und Standard-KI-Bundles auf der CPU; Batches; einige Benutzer | 4 Kerne | 4 GB (8 GB für HQ-Inpainting) | Keine | ~30 GB |
| Voll | Alles mit voller Geschwindigkeit inkl. GPU-KI; große Batches; viele Benutzer | 6-8 Kerne | 8 GB | NVIDIA mit 8 GB+ VRAM (12 GB komfortabel) | ~35 GB |

**Architektur: nur 64 Bit** (`linux/amd64` oder `linux/arm64`). SnapOtter läuft nativ auf Intel/AMD-Servern, Apple-Silicon-Macs und 64-Bit-ARM-Boards, darunter der **Raspberry Pi 4 und 5** (4-8 GB). Es läuft **nicht** auf 32-Bit-ARM (`armv7`/`armhf`), da dafür kein Image gebaut wird, und auch nicht auf Boards der 512-MB-Klasse wie dem Pi Zero, die unter der Speichergrenze liegen (siehe unten).

Seit 2.4.0 läuft das `linux/arm64`-Image wie `linux/amd64` auf Ubuntu 24.04 mit Python 3.12. Wenn Sie auf arm64 KI-Funktionen installiert hatten, installieren Sie sie nach dem Upgrade unter **Einstellungen → KI-Funktionen** neu. Die App weist Sie darauf hin, wenn eine Funktion das braucht.

### Minimum (Bild-, Datei- und leichte PDF-Tools; keine KI) {#minimum-image-files-and-light-pdf-tools-no-ai}

| Ressource | Anforderung |
|---|---|
| CPU | 2 Kerne |
| RAM | 2 GB |
| Festplatte | ~5,5 GB (Image) + Datenvolume |
| GPU | Nicht erforderlich |

Alle 222 Katalog-Tools ohne KI laufen auf bescheidener Hardware: Bild (Größe ändern, zuschneiden, konvertieren, komprimieren, anpassen, Wasserzeichen), Video (kürzen, stummschalten, remuxen), Audio (konvertieren, normalisieren, kürzen), PDF (zusammenführen, teilen, komprimieren, drehen, schützen), Dateikonvertierungen und dedizierte Konvertierungsvorgaben. Die meisten Vorgänge sind selbst bei einer großen Datei in deutlich unter einer Sekunde erledigt: Ein 2,7-MB-Bild wird in ~0,05 s skaliert und in ~2 s nach WebP neu kodiert.

Die Speichergrenze ist real und stammt aus einem Durchlauf mit Docker-Ressourcenlimits: **512 MB können den Stack nicht starten** (schon eine einzelne Bildskalierung wird beendet), **1 GB** bewältigt Einzeldatei-Vorgänge, aber ein Batch mit mehreren Dateien läuft aus dem Speicher, und **2 GB / 2 Kerne** ist die kleinste Konfiguration, die Batches ohne KI komfortabel bewältigt. Die integrierte schnelle OCR und das Bundle `face-detection` passen ebenfalls in 2 GB, während die größeren KI-Bundles (Whisper, LaMa/DDColor, rembg, RealESRGAN, Fotorestaurierung und SD1.5-HQ-Inpainting) 4 bis 8 GB RAM benötigen und sofort abgelehnt werden, wenn der freie Speicher unter der Grenze des jeweiligen Bundles liegt.

```yaml
deploy:
  resources:
    limits:
      cpus: '2'
      memory: 2G
```

**Die eine CPU-intensive Ausnahme ist das Neukodieren von Videos.** Stream-Copy-Vorgänge (Kürzen, Stummschalten, Container-Remux) sind augenblicklich, aber das Transkodieren in einen anderen Codec ist CPU-gebunden. Ein 1080p-Clip von 45 Sekunden, der nach VP9 (WebM) neu kodiert wird, braucht auf einer schnellen modernen CPU etwa **~40 s**, auf Apple Silicon ~45 s, auf einem älteren mobilen 4-Kern-Prozessor ~80 s und auf einem älteren 4-Kern-Server **~130 s**. Wenn Ihre Arbeitslast videolastig ist, priorisieren Sie CPU-Kerne und Taktrate oder erhöhen Sie das `cpus:`-Limit des Containers. Das mitgelieferte Compose begrenzt die App standardmäßig auf 4 Kerne (8 beim GPU-Compose).

### Empfohlen (KI-Tools auf der CPU) {#recommended-ai-tools-on-cpu}

| Ressource | Anforderung |
|---|---|
| CPU | 4 Kerne |
| RAM | 4 GB |
| Festplatte | 3 GB (Image) + etwa 20 GB (alle optionalen KI-Pakete) + Arbeitsbereich |
| GPU | Nicht erforderlich (CPU-Fallback) |

**Das Installieren und Ausführen der größeren KI-Bundles ist der Grund für die Empfehlung von 4 GB RAM.** Ohne installierte optionale Pakete benötigt die App im Leerlauf etwa 360 MB. Ältere Python-Tools teilen sich einen Sidecar, während die genaue OCR einen eigenen, langlebigen Dispatcher verwendet, der an die aktive unveränderliche Generation gebunden ist. Vor der Aktivierung führt das Installationsprogramm einen Smoke-Test am Kandidaten aus. Danach wechselt es atomar zum neuen Dispatcher und leert den vorherigen Dispatcher vor der Garbage Collection. Jedes offizielle Artefakt der genauen OCR muss seine Worst-Case-Release-Suite innerhalb einer 4-GiB-cgroup bestehen, während die Hostempfehlung von 4 GB Spielraum für die Node.js-Anwendung, Postgres, Redis, Warteschlangen und parallele Arbeit lässt.

Die meisten KI-Tools sind auf der CPU gut nutzbar; einige wünschen sich wirklich eine GPU. Gemessen auf einer modernen 4-Kern-CPU:

| KI-Tool | CPU-Zeit | Auf der CPU nutzbar? |
|---|---|---|
| Gesichtserkennung (blur-faces, smart-crop, red-eye), noise-removal | unter 1 s | Ja |
| OCR, Transkription, Untertitel | 1-3 s | Ja |
| Kolorieren, Gesichtsverbesserung | ~10 s | Ja |
| Hintergrund entfernen / ersetzen / weichzeichnen | ~29 s | Ja (Sie müssen warten) |
| KI-Hochskalierung (RealESRGAN) | ~33 s bei kleinen Bildern; Minuten bei großen | Bedingt, GPU dringend empfohlen |
| Fotorestaurierung (vollständige Pipeline) | mehrere Minuten | Nein, benötigt eine GPU oder eine schnelle CPU mit vielen Kernen |

SnapOtter packt diese Modell-Downloads bewusst nicht in das Docker-Image. KI-Bundles werden erst geladen, wenn ein Administrator das zugehörige Tool aktiviert, im persistenten Volume `/data/ai` gespeichert und von jedem Tool gemeinsam genutzt, das vom selben Modell-Stack abhängt. So bleibt das fertige Container-Image klein, und eine vollständige KI-Installation kann trotzdem die größeren Speicherwerte unten erreichen.

Manche Tools hängen von mehr als einem gemeinsamen Bundle ab. Passbild benötigt zum Beispiel sowohl `background-removal` als auch `face-detection`; wenn `background-removal` bereits installiert ist, lädt das Aktivieren von Passbild nur das fehlende Bundle `face-detection` herunter. Dieselbe Wiederverwendung gilt für alle KI-Tools.

Speicherbedarf der optionalen KI-Pakete und CPU-Speichergrenzen (SnapOtter prüft den verfügbaren Speicher, bevor es an den Python-Sidecar übergibt, und lehnt Läufe unterhalb der Freispeichergrenze des Bundles sofort ab):

| Bundle | Downloadgröße | CPU-Speichergrenze |
|---|---|---|
| Gesichtserkennung | 30-60 MB | 2 GB Host-RAM (~0,5 GB frei) |
| Transkription | 800-900 MB | 4 GB Host-RAM (~2 GB frei) |
| Objektradierer + Kolorieren | 1-2 GB | 4 GB Host-RAM (~2 GB frei) |
| Genaue OCR (`balanced`/`best`) | ~208-234 MiB Download / ~409-488 MiB installiert | 4 GiB konfigurierter effektiver Speicher (`fast` läuft mit 2 GB) |
| Hintergrundentfernung | 4-5 GB | 4 GB Host-RAM (~2,5 GB frei) |
| Hochskalierung + Gesichtsverbesserung + Rauschentfernung | 5-6 GB | 4 GB Host-RAM (~2,5 GB frei) |
| Fotorestaurierung | 4-5 GB | 4 GB Host-RAM (~3 GB frei) |
| AI Alt Text (`blip-image-captioning`) | 2-3 GB | 4 GB host RAM (~3 GB free) |
| Stem separation (`stem-separation`) | 2-3 GB | 4 GB host RAM (~4 GB free) |
| Hochwertiges Inpainting (`inpaint-hq`) | 5-7 GB | 8 GB Host-RAM (~6 GB frei) |
| **Alle Bundles** | **~30 GB installiert** | **4 GB (8 GB mit `inpaint-hq`)** |

Die schnelle OCR ist über Tesseract in das Image integriert, benötigt etwa 25 MiB zusätzlich und erfordert weder das optionale OCR-Paket noch dessen 4-GiB-Speicheranforderung. Die schnelle OCR unterstützt `auto`, `en`, `de`, `es`, `fr`, `zh` und `ja`, aber nicht Koreanisch (`ko`) oder Arabisch (`ar`). Beide verwenden `balanced` oder `best` und erfordern daher das genaue Paket. Das genaue Paket ist in den offiziellen Linux-Containern für amd64 und arm64 verfügbar und führt ONNX Runtime auf der CPU aus. NVIDIA-Hosts nutzen dieselbe CPU-OCR-Laufzeit, daher hängt die OCR weder von der CUDA-Version noch von der GPU-Architektur ab. Die genaue Laufzeit benötigt mindestens 4 GiB effektiven Speicher: das konfigurierte cgroup-Limit des Containers, sonst den Hostspeicher. SnapOtter weist Systeme unterhalb dieses signierten Kompatibilitätsminimums ab, bevor das Paket heruntergeladen wird. Die Installation des genauen Pakets wird außerdem auf Bare-Metal- und vorgebauten Archiven abgelehnt, bei denen libc und Python-ABI nicht garantiert werden können. Auf diesen nicht unterstützten Hosts geben Koreanisch- und Arabisch-OCR einen expliziten Inkompatibilitätsfehler zurück und weichen nie stillschweigend auf die schnelle OCR aus. Eine explizite Anfrage an die schnelle OCR für Koreanisch gibt `FEATURE_INCOMPATIBLE` mit dem Grund `fast-korean-unsupported` zurück, bevor der Job in die Warteschlange gestellt wird.

Replikate, die dasselbe `DATA_DIR` teilen, müssen dieselbe CPU-Architektur verwenden; legen Sie Multi-Replikat-Bereitstellungen per Node-Affinität fest. Gemischte amd64/arm64-Replikate benötigen getrennte Datenvolumes und unabhängige SnapOtter-Bereitstellungen.

Die genaue Laufzeit hält eine aktive Generation und leert ihren Download-Cache nach der Aktivierung. Für dieses Release benötigt eine Erstinstallation vorübergehend etwa 620-720 MiB für das Archiv plus Staging, und ein Upgrade kann bis zu etwa 1,2 GiB erreichen, solange die alte Generation aktiv bleibt. Das Installationsprogramm berechnet den genauen Bedarf aus dem signierten Index und den aktuellen Generationen, bevor es herunterlädt oder entpackt, und bricht früh ab, wenn das Datenvolume zu klein ist.

```yaml
deploy:
  resources:
    limits:
      cpus: '4'
      memory: 4G
```

### Voll (KI-Tools auf NVIDIA CUDA) {#full-ai-tools-on-nvidia-cuda}

| Ressource | Anforderung |
|---|---|
| CPU | 6-8 Kerne (Videovorbereitung und Parallelität laufen auch bei GPU-KI auf der CPU) |
| RAM | 8 GB |
| GPU | NVIDIA mit 8+ GB VRAM (12 GB empfohlen) |
| Festplatte | ~35 GB insgesamt |

Eine NVIDIA-GPU (CUDA) beschleunigt die rechenintensiven KI-Modelle erheblich. Gemessen auf einer RTX 4070 im Vergleich zu einer modernen CPU:

| KI-Tool | Beschleunigung mit GPU | Hinweise |
|---|---|---|
| KI-Hochskalierung (RealESRGAN 2×) | **~47×** | Der größte Gewinn: unter einer Sekunde statt ~33 s (Minuten bei großen Bildern) |
| Gesichtsverbesserung (CodeFormer) | **~12×** | ~0,9 s statt ~11 s |
| Transkription (Whisper) | ~4,5× | |
| Hintergrund entfernen / ersetzen / weichzeichnen | ~4× | ~7 s auf der GPU statt ~29 s auf der CPU |
| Kolorieren | ~1,8× | |
| OCR, Gesichtserkennung, red-eye, noise-removal | ~1× | Auf der CPU bereits schnell, eine GPU hilft nicht |
| Fotorestaurierung | keine | Selbst auf einer GPU CPU-gebunden (0 % GPU-Auslastung); eine schnelle CPU zählt hier mehr als eine GPU |

Eine GPU lohnt sich für **Hochskalierung, Gesichtsverbesserung, Transkription und Hintergrundentfernung**. Gesichtserkennung, OCR und red-eye sind CPU-gebunden und bereits schnell, daher bringt eine GPU dort nichts.

Der maximale VRAM-Verbrauch erreicht bei der Hochskalierung mit Gesichtsverbesserung 7,5 GB. Eine NVIDIA-GPU mit 6 GB funktioniert für die meisten KI-Tools einzeln, scheitert aber bei der Hochskalierung. Mit 8-12 GB VRAM läuft alles.

Eine Intel/AMD-iGPU-Beschleunigung über VA-API, Quick Sync oder OpenCL wird für KI-Inferenz derzeit nicht unterstützt. Das Einbinden von `/dev/dri` in den Container aktiviert keine KI-GPU-Beschleunigung; SnapOtter führt KI-Tools auf der CPU aus, sofern NVIDIA CUDA nicht verfügbar ist.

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

### Gleichzeitige Benutzer {#concurrent-users}

Parallele Anfragen zur Bildgrößenänderung gegen den standardmäßig auf 4 Kerne begrenzten App-Container:

| Gleichzeitige Anfragen | Durchschnittliche Antwortzeit | Fehler |
|---|---|---|
| 1 | 0,4 s | 0 |
| 5 | 1,2 s | 0 |
| 10 | 2,1 s | 0 |

Die Antwortzeit steigt bei wachsender Auslastung des Worker-Pools unterlinear und ohne Fehler. Wenn Sie das `cpus:`-Limit des App-Containers erhöhen (oder einen Host mit mehr Kernen verwenden), hebt das die Obergrenze an. Beachten Sie, dass aufwendige Jobs (Videotranskodierung, KI auf der CPU) einen Worker für ihre gesamte Dauer belegen. Dimensionieren Sie die CPU daher nach der erwarteten Zahl gleichzeitiger aufwendiger Jobs, nicht nur nach der Anzahl der Anfragen.

### Unterstützte Bildformate {#supported-image-formats}

SnapOtter unterstützt **über 55 Eingabeformate** und **14 Ausgabeformate**, darunter RAW-Dateien von über 20 Kameramarken, professionelle Formate (PSD, EPS, OpenEXR, HDR), moderne Codecs (JPEG XL, AVIF, HEIC, QOI) sowie wissenschaftliche und Gaming-Formate (FITS, DDS).

Die [vollständige Formatliste](/de/guide/supported-formats) enthält Details zu jedem unterstützten Format, dem verwendeten Decoder und den verfügbaren Qualitätsreglern.

### Bekannte Einschränkungen {#known-limitations}

- **Inhaltsbewusstes Skalieren** stürzt bei großen Bildern (>5 MP) wegen einer Einschränkung im caire-Binary ab. Bei kleineren Bildern funktioniert es einwandfrei.
- **HEIF-Dekodierung** dauert 13-23 Sekunden. HEIC (Apples Variante) ist mit 0,3-0,9 Sekunden deutlich schneller.
- **Hochskalierung** ohne GPU verkleinert eine Eingabe, die über der CPU-Obergrenze liegt (standardmäßig 4 MP, bei hohen Skalierungsfaktoren weniger), vor dem Hochskalieren und läuft deutlich langsamer als auf einer GPU. [`MAX_CPU_UPSCALE_MP`](/de/guide/configuration#processing-limits) hebt diese Obergrenze an oder entfernt sie, wenn der Host dafür genug RAM hat.
- Die Gesichtsverbesserung mit **CodeFormer** ist deutlich langsamer als GFPGAN (53 s gegenüber 2 s auf der GPU). GFPGAN wird für die meisten Anwendungsfälle empfohlen.

### KI-Bundle-Installationen mit mehreren Replikaten {#ai-bundle-installs-with-several-replicas}

Ändern Sie KI-Bundles nur, wenn genau ein Replikat läuft. Das Installieren eines Bundles, der Offline-Import eines Bundles oder das Zurücksetzen der KI-Umgebung schreibt die gemeinsame Python-Umgebung in `/data/ai/venv` neu. Eine Installation wartet auf KI-Aufträge des eigenen Replikats, und jede dieser Aktionen startet danach den Sidecar dieses Replikats neu, doch keine davon sieht KI-Aufträge auf den anderen Replikaten. Deren Sidecars halten torch und ONNX Runtime weiter aus diesem Verzeichnis geladen, während es neu geschrieben wird, und können mitten im Auftrag abstürzen. Skalieren Sie das Deployment auf ein Replikat herunter (oder stoppen Sie die anderen), nehmen Sie die Änderung vor und skalieren Sie dann wieder hoch.

### KI-Bundles nach einem Image-Upgrade {#ai-bundles-after-an-image-upgrade}

KI-Bundles liegen in der Python-Umgebung unter `/data/ai/venv`, die der Container beim ersten Start aus dem Image befüllt. Ändert ein Update die Python-Basispakete des Images, passt der Stempel `/opt/venv/.venv-version` (ein Hash aus Interpreterversion und `pip freeze`) nicht mehr zur Kopie auf dem Volume. Beim nächsten Start baut SnapOtter `/data/ai/venv` aus dem Image neu auf und setzt `/data/ai/installed.json` zurück, sodass installierte Bundles nicht mehr funktionieren, bis Sie sie unter **Einstellungen → KI-Funktionen** neu installieren. Waren Bundles installiert, gibt das Container-Log `WARNING: Installed AI feature bundles were reset after base venv upgrade. They will be reinstalled automatically on startup.` aus; das ist bei solchen Releases zu erwarten und kein Fehler. Modelle unter `/data/ai/models` bleiben erhalten, und nur ein Update, das den Stempel verschiebt, löst das aus, sodass die meisten Upgrades Ihre Bundles unangetastet lassen.

## Volumes {#volumes}

| Mount / Volume | Zweck | Erforderlich? |
|---|---|---|
| `/data` (app) | KI-Modelle, Python-venv, Benutzerdateien | **Ja**, ohne es gehen Dateien verloren |
| `/tmp/workspace` (app) | Temporäre Verarbeitungsdateien und Auftragsausgaben (werden automatisch bereinigt). Nicht unter `/data` gespeichert, daher gehen Ergebnisse beim Ersetzen des Containers verloren, wenn dieses Verzeichnis nicht eingebunden ist | Empfohlen |
| `SnapOtter-pgdata` (postgres) | PostgreSQL-Datenverzeichnis (Benutzer, Einstellungen, Pipelines, Jobs) | **Ja**, ohne es gehen Daten verloren |
| `SnapOtter-redisdata` (redis) | Redis-Append-only-Datei für dauerhafte Job-Warteschlangen | Empfohlen |

Wenn Sie den KI-Status separat persistent speichern, statt ganz `/data` einzubinden, binden Sie `/data/ai` als Ganzes ein, statt `/data/ai/venv` und seine Geschwisterverzeichnisse einzeln einzubinden.

### Auftragsausgaben mit `docker run` behalten {#keeping-job-output}

Auftragsergebnisse liegen unter `/tmp/workspace`. Das ist Dateisystem des Containers, solange Sie es nicht einbinden. Mit nur `-v SnapOtter-data:/data` bleiben Ihre Benutzer, Einstellungen und Dateien erhalten, doch die Ergebnisse früherer Aufträge sind weg, sobald der Container ersetzt wird, und ihre Download-Links liefern 404. Um sie zu behalten, binden Sie zusätzlich den Workspace ein:

```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data -v SnapOtter-workspace:/tmp/workspace snapotter/snapotter:latest
```

Die Compose-Stacks binden `SnapOtter-workspace` bereits ein.

### Bind-Mounts und benannte Volumes {#bind-mounts-vs-named-volumes}

**Benannte Volumes** (empfohlen): Docker verwaltet die Berechtigungen automatisch:
```yaml
volumes:
  - SnapOtter-data:/data
```

**Bind-Mounts**: Sie verwalten die Berechtigungen selbst. Setzen Sie [`PUID`](/de/guide/configuration#env-puid)/[`PGID`](/de/guide/configuration#env-pgid) passend zu Ihrem Host-Benutzer:
```yaml
volumes:
  - ./SnapOtter-data:/data
environment:
  - PUID=1000    # Your host UID (run: id -u)
  - PGID=1000    # Your host GID (run: id -g)
```

### Speicherberechtigungen {#storage-permissions}

SnapOtter schreibt zur Laufzeit an zwei Orte: `/data` (Benutzerdateien, Logs, KI-Modelle und die Python-venv) und `/tmp/workspace` (temporärer Verarbeitungsbereich). Beide müssen für den Benutzer beschreibbar sein, unter dem der Container läuft. Ist eines davon nicht beschreibbar, **bricht der Container beim Start sofort ab** und gibt eine Meldung aus, die das Verzeichnis, die laufende UID/GID und die Abhilfe nennt, statt "gesund" zu starten und dann beim ersten Upload mit einem kryptischen Fehler zu scheitern. Das Log-Verzeichnis (`LOG_DIR`, `/data/logs` im Image) wird in jedem Speichermodus auf dieselbe Weise geprüft, da Logs lokal bleiben, auch wenn Dateien in S3 liegen.

Wie Berechtigungen behandelt werden, hängt davon ab, wie der Container gestartet wird:

**Standard (startet als root, wechselt zu `snapotter`)**: Der Entrypoint startet als root, korrigiert den Besitz der eingebundenen Volumes und wechselt dann zum unprivilegierten Benutzer `snapotter` über `gosu`. Benannte Volumes funktionieren ohne Konfiguration. Setzen Sie bei Bind-Mounts `PUID`/`PGID` auf Ihren Host-Benutzer (siehe oben), damit die geschriebenen Dateien Ihnen gehören.

**Kubernetes / OpenShift (ohne root über `runAsUser`)**: Wird der Container direkt als Nicht-root-Benutzer gestartet, kann er die Volumes nicht selbst per chown ändern, daher muss der Orchestrator sie beschreibbar machen. Setzen Sie `fsGroup`:

```yaml
securityContext:
  runAsUser: 999
  runAsGroup: 999
  fsGroup: 999        # makes mounted volumes writable by the pod
```

Die beschreibbaren Verzeichnisse des Images gehören der Gruppe mit GID 0 und sind gruppenbeschreibbar. Ein Pod, der mit einer **beliebigen UID** plus der zusätzlichen root-Gruppe läuft (OpenShift-Standard), kann daher ohne `chown` schreiben.

**TrueNAS Scale (und andere Setups mit "fremder UID")**: TrueNAS führt Apps als Nicht-root-Benutzer aus (oft `568:568`) und bindet Host-Datasets ein, die einem anderen Benutzer gehören. Weder der Entrypoint noch `fsGroup` macht sie daher allein beschreibbar. Wählen Sie eine Möglichkeit:

- **App als root ausführen** (empfohlen): Lassen Sie den Benutzer der App ungesetzt oder setzen Sie ihn auf `0`, und lassen Sie den Standard-Entrypoint die Berechtigungen korrigieren und zu `snapotter` wechseln.
- **Als UID `999` ausführen**: Setzen Sie Benutzer/Gruppe der App auf `999:999` (der in SnapOtter integrierte Benutzer `snapotter`), damit sie zum Besitz im Image passt.
- **`chown` des Host-Datasets** auf die UID, unter der der Container läuft, in der TrueNAS-Shell:

  ```bash
  # Use the UID from the startup error (or run `id` inside the container)
  chown -R 568:568 /mnt/<pool>/<dataset>
  ```

Der Startfehler nennt die genaue zu verwendende UID. Am schnellsten starten Sie die App daher einmal, lesen die Meldung und führen dann `chown` aus (oder passen den Benutzer an).

### Podman und SELinux {#podman-selinux}

Diese Schritte wurden mit rootless Podman 6.1 und podman-compose 1.6 unter Fedora 45 mit aktiv erzwungenem SELinux getestet.

Die Compose-Dateien in dieser Dokumentation laufen unverändert mit `podman compose up -d` (oder `podman-compose up -d`). Geben Sie das Image mit seiner Registry an, `docker.io/snapotter/snapotter:latest`, damit Podman keinen Kurznamen auflösen muss.

**Benannte Volumes** brauchen keine Änderungen. Podman versieht sie selbst mit dem SELinux-Label.

**Bind-Mounts** benötigen `:Z` an jedem Eintrag. Ohne diese Option verhindert SELinux, dass der Container in das Verzeichnis schreibt, und er startet in einer Schleife neu und protokolliert `mkdir: cannot create directory '/data/ai': Permission denied`. `:Z` versieht das Verzeichnis nur für diesen Container mit einem neuen Label. Verwenden Sie stattdessen das kleingeschriebene `:z`, wenn ein anderer Container dasselbe Verzeichnis mitbenutzen muss. Zeigen Sie mit beiden Optionen nur auf ein Verzeichnis, das eigens für SnapOtter angelegt wurde, niemals auf Ihr Home-Verzeichnis oder einen Systempfad, weil Podman dessen SELinux-Label ändert.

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

**Dateibesitz.** Rootless Podman bildet die Benutzer des Containers auf Ihren Bereich untergeordneter IDs ab. Dateien, die SnapOtter in einen Bind-Mount schreibt, gehören auf dem Host deshalb einer hohen Nummer wie `525286` und nicht Ihnen. Das Setzen von `PUID`/`PGID` allein ändert daran nichts. Über dieselbe Abbildung können Sie sie trotzdem auflisten oder entfernen:

```bash
podman unshare ls -l data
podman unshare rm -rf data
```

Damit die Dateien Ihrem eigenen Benutzer gehören, bilden Sie Ihre UID im Container ab, lassen den Entrypoint weiterhin als root starten, damit er die Volumes einrichten kann, und übergeben Ihre IDs:

```yaml
    userns_mode: keep-id
    user: "0:0"
    environment:
      - PUID=1000    # your UID (run: id -u)
      - PGID=1000    # your GID (run: id -g)
```

Wenn Ihre UID nicht 1000 ist, Ihre GID aber schon, wird `PGID` noch nicht angewendet ([#5392](https://github.com/snapotter-hq/SnapOtter/issues/5392)).

## Umgebungsvariablen {#environment-variables}

| Variable | Standard | Beschreibung |
|---|---|---|
| [`AUTH_ENABLED`](/de/guide/configuration#env-auth-enabled) | `true` | Anmeldepflicht aktivieren/deaktivieren |
| [`DEFAULT_USERNAME`](/de/guide/configuration#env-default-username) | `admin` | Anfänglicher Administratorbenutzername |
| [`DEFAULT_PASSWORD`](/de/guide/configuration#env-default-password) | `admin` | Anfängliches Administratorpasswort (Änderung bei der ersten Anmeldung erzwungen) |
| [`MAX_UPLOAD_SIZE_MB`](/de/guide/configuration#env-max-upload-size-mb) | `0` (unbegrenzt) | Upload-Limit pro Datei in MB. Das Image liefert `0` mit; ein Build aus dem Quellcode beginnt bei 100 |
| [`MAX_BATCH_SIZE`](/de/guide/configuration#env-max-batch-size) | `0` (unbegrenzt) | Maximale Dateizahl pro Batch-Anfrage. Das Image liefert `0` mit; ein Build aus dem Quellcode beginnt bei 100 |
| [`RATE_LIMIT_PER_MIN`](/de/guide/configuration#env-rate-limit-per-min) | `1000` | API-Anfragen pro Minute und IP (0 setzen zum Deaktivieren) |
| [`MAX_USERS`](/de/guide/configuration#env-max-users) | `0` (unbegrenzt) | Maximale Zahl an Benutzerkonten |
| [`TRUST_PROXY`](/de/guide/configuration#env-trust-proxy) | `loopback,linklocal,uniquelocal` | Welche Peers die Client-IP über `X-Forwarded-For` setzen dürfen. Standardmäßig nur private Netzwerke |
| `PUID` | `999` | Als diese UID ausführen (für Bind-Mount-Berechtigungen). Benötigt ein beschreibbares Root-Dateisystem; siehe den [Sicherheitsleitfaden](/de/guide/security#why-read-only-is-not-set) |
| `PGID` | `999` | Als diese GID ausführen (für Bind-Mount-Berechtigungen). Benötigt ein beschreibbares Root-Dateisystem; siehe den [Sicherheitsleitfaden](/de/guide/security#why-read-only-is-not-set) |
| [`LOG_LEVEL`](/de/guide/configuration#env-log-level) | `info` | Log-Detailgrad: fatal, error, warn, info, debug, trace |
| [`CONCURRENT_JOBS`](/de/guide/configuration#env-concurrent-jobs) | `0` (automatisch) | Maximale Zahl paralleler KI-Verarbeitungsjobs |
| [`SESSION_DURATION_HOURS`](/de/guide/configuration#env-session-duration-hours) | `168` | Lebensdauer der Anmeldesitzung (7 Tage) |
| [`CORS_ORIGIN`](/de/guide/configuration#env-cors-origin) | (leer) | Kommagetrennte erlaubte Origins, oder leer für Same-Origin |

### Ausgehender Proxy und private CA {#outbound-proxy-and-private-ca}

Der offizielle Container aktiviert die Umgebungs-Proxy-Unterstützung von Node. Wenn SnapOtter das OCR-Laufzeit-Repository oder andere HTTPS-Dienste über einen Unternehmens-Proxy erreichen muss, setzen Sie `HTTPS_PROXY` (und bei Bedarf `HTTP_PROXY`). Setzen Sie `NO_PROXY` auf eine kommagetrennte Liste von Hosts, die direkt erreicht werden müssen, etwa Postgres, Redis und interner Objektspeicher.

Wenn der Proxy oder ein interner Dienst von einer privaten Zertifizierungsstelle signiert ist, binden Sie das CA-Zertifikat schreibgeschützt ein und verweisen Sie mit `NODE_EXTRA_CA_CERTS` darauf. Die Datei muss beim Start des Node-Prozesses existieren:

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

Halten Sie die Proxy-Zugangsdaten außerhalb der Compose-Datei (zum Beispiel in einer geschützten `.env`-Datei oder einem Secret). Deaktivieren Sie die TLS-Prüfung nicht: Der signierte OCR-Index authentifiziert die Release-Metadaten, während die normale TLS-Validierung weiterhin den Transport und jede andere ausgehende Anfrage schützt.

Wenn huggingface.co selbst blockiert oder gedrosselt wird und nicht etwa einen Proxy erfordert, richten Sie KI-Downloads mit `HF_ENDPOINT` auf einen Hugging-Face-Mirror (zum Beispiel `HF_ENDPOINT: https://hf-mirror.com`). Siehe [Download über einen Mirror](/de/api/ai#downloading-through-a-mirror).

## Health-Check {#health-check}

Der Container enthält einen integrierten Health-Check:

```bash
# Check container health status
docker inspect --format='{{.State.Health.Status}}' SnapOtter

# Manual health check
curl http://localhost:1349/api/v1/health
# {"status":"healthy","version":"x.y.z"}
```

## Reverse-Proxy {#reverse-proxy}

`TRUST_PROXY` ist standardmäßig `loopback,linklocal,uniquelocal`, daher vertraut SnapOtter `X-Forwarded-For` nur von einem Peer in einem privaten Netzwerk. Ein Reverse-Proxy auf demselben Host, in einem Docker-Netzwerk oder in Ihrem LAN wird sofort als vertrauenswürdig behandelt. Ratenbegrenzung, der Brute-Force-Schutz bei der Anmeldung, das Audit-Log und die Enterprise-IP-Allowlist sehen damit ohne Konfiguration die echte Client-IP.

Setzen Sie `TRUST_PROXY=true` nur, wenn der vorgeschaltete Proxy SnapOtter von einer **öffentlichen** Adresse aus erreicht, zum Beispiel ein Cloud-Load-Balancer in einem anderen Netzwerk. Bei einer direkt erreichbaren Instanz macht dieser Wert `request.ip` für Angreifer kontrollierbar, weil ein Aufrufer, der den Header wechselt, bei jeder Anfrage einen neuen Ratenlimit-Bucket erhält.

Zwei Dinge, bevor Sie Client-IPs messen. Docker Desktop unter macOS und Windows stellt einen veröffentlichten Port über einen Userland-Proxy bereit, der jede Quelladresse auf das VM-Gateway `192.168.65.1` umschreibt, sodass kein Wert von `TRUST_PROXY` dort den echten Client wiederherstellt; setzen Sie für alles, was ans Internet angebunden ist, auf Linux. Und auf jeder Plattform wird der Zugriff auf einen veröffentlichten Port über `localhost` als Bridge-Gateway beobachtet und nicht als Ihr Client, sodass ein localhost-Test nichts darüber aussagt, wie ein echter Client zugeordnet wird. Die vollständige Tabelle der Werte von `TRUST_PROXY` und der Hinweis zu Docker Desktop stehen in [SECURITY.md](https://github.com/snapotter-hq/SnapOtter/blob/main/SECURITY.md#client-ip-resolution-trust_proxy).

Für jeden der folgenden Proxys gilt: Erlauben Sie große Anfragekörper (Uploads) und puffern Sie keine Antworten. Ein Proxy, der Antworten puffert, unterbricht den SSE-Fortschritt und lässt, noch auffälliger, den Download einer großen Datei "starten, aber nie enden", weil der Proxy die gesamte Datei zurückhält, bevor er sie weitergibt. SnapOtter sendet bei Downloads `X-Accel-Buffering: no`, damit nginx sie streamt, selbst wenn das Puffern anderswo aktiviert bleibt, aber bei anderen Proxys als nginx muss das Antwortpuffern ausdrücklich deaktiviert werden (in jeder Konfiguration unten gezeigt). Bleibt ein Download auf halbem Weg stehen, ist ein puffernder Proxy davor als Erstes zu prüfen.

Ein Hinweis zu HSTS: Die API sendet `Strict-Transport-Security` selbst bei jeder Antwort, daher braucht ein Proxy, der Antwort-Header durchreicht (alle Konfigurationen unten tun das), keine eigene HSTS-Einrichtung. Nur wenn Ihr Proxy so konfiguriert ist, dass er Upstream-Antwort-Header entfernt oder überschreibt, müssen Sie den Header erhalten oder am Edge erneut hinzufügen.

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

### Bereitstellung unter einem Unterpfad {#subpath}

Um `https://example.com/snapotter` bereitzustellen, setzen Sie [`BASE_PATH=/snapotter`](/de/guide/configuration#env-base-path) in der
Umgebung des SnapOtter-Containers und starten Sie ihn neu. Die offiziellen CPU- und GPU-Compose-
Dateien akzeptieren `BASE_PATH` auch aus Ihrer Shell oder Ihrer Compose-Datei `.env`. Dasselbe
Image funktioniert unter jedem Pfad; ein Neubau des Frontends ist nicht nötig.

`BASE_PATH` akzeptiert durch Schrägstriche getrennte Segmente, die Buchstaben, Ziffern, `_` oder
`-` enthalten, auch verschachtelte Pfade wie `/apps/snapotter`. Ein abschließender Schrägstrich ist
optional. Lassen Sie den Wert leer (Standard) oder setzen Sie `/` für eine Bereitstellung im Stammpfad.

Verwenden Sie in Ihrem bestehenden Nginx-HTTPS-Serverblock Folgendes:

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

Dieses Beispiel behält das Präfix bei. Proxys, die `/snapotter` vor dem
Weiterleiten entfernen, werden ebenfalls unterstützt. Interne Health-Checks können weiterhin
`/api/v1/health` verwenden. Setzen Sie für OIDC oder SAML außerdem
[`EXTERNAL_URL=https://example.com/snapotter`](/de/guide/oidc#env-external-url) und aktualisieren Sie die Callback-URLs des Identitätsanbieters so, dass sie `/snapotter/api/auth/oidc/callback` bzw.
`/snapotter/api/auth/saml/callback` enthalten.

API-Skripte funktionieren unverändert weiter: URLs in API-Antworten, etwa das `downloadUrl` eines Tools,
beginnen mit `/api/`, egal welchen Wert `BASE_PATH` hat. Hängen Sie sie an die Basis-URL Ihrer
Instanz an (`https://example.com/snapotter` + `/api/v1/download/...`),
statt sie gegen den Domain-Stamm aufzulösen.

Öffnen Sie die Oberfläche über die URL mit Präfix (`https://example.com/snapotter`). Ein
Browser, der ohne das Präfix ankommt, wird automatisch dorthin weitergeleitet; nur API-
Anfragen dürfen ohne Präfix bei der App eintreffen. Wenn die Logs
`Requests arrive under /snapotter/ but BASE_PATH is empty` melden, leitet Ihr Proxy
ein Präfix weiter, das `BASE_PATH` nicht deklariert: Setzen Sie `BASE_PATH` darauf
oder entfernen Sie das Präfix am Proxy.

### Nginx Proxy Manager {#nginx-proxy-manager}

1. Fügen Sie einen neuen Proxy Host hinzu
2. Setzen Sie Domain Name auf Ihre Domain
3. Setzen Sie Scheme auf `http`, Forward Hostname auf `SnapOtter` (oder Ihre Container-IP) und Forward Port auf `1349`
4. Aktivieren Sie die WebSocket-Unterstützung
5. Fügen Sie unter Advanced hinzu: `client_max_body_size 500M;` und `proxy_buffering off;`

Der Header `Strict-Transport-Security` der API wird von NPM unverändert durchgereicht; der HSTS-Schalter auf dem SSL-Tab ist zusätzlich optional.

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

Traefik leitet Upstream-Antwort-Header unverändert weiter, daher erreicht der Header `Strict-Transport-Security` der API die Browser ohne `headers`-Middleware. Wenn Sie bereits eine betreiben, die Antwort-Header umschreibt, stellen Sie sicher, dass sie diesen Header unangetastet lässt.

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

`flush_interval -1` deaktiviert das Antwortpuffern, was für SSE-Fortschrittsereignisse (Batch-Verarbeitung, KI-Tools, Funktionsinstallationen) erforderlich ist und dafür, dass große Datei-Downloads durchgestreamt werden, statt zu stocken. Die verlängerten Timeouts erlauben es, große Datei-Uploads abzuschließen, ohne dass Caddy die Verbindung vorzeitig schließt. Caddy reicht außerdem den Header `Strict-Transport-Security` der API unberührt durch, daher ist für HSTS keine `header`-Direktive nötig.

### Cloudflare Tunnels {#cloudflare-tunnels}

```bash
cloudflared tunnel --url http://localhost:1349
```

Hinweis: Cloudflare hat in kostenlosen Tarifen ein Upload-Limit von 100 MB. Setzen Sie `MAX_UPLOAD_SIZE_MB=100` entsprechend.

Der Tunnel leitet die Antwort-Header der API weiter, `Strict-Transport-Security` eingeschlossen, daher ist keine HSTS-Konfiguration im Dashboard erforderlich (die HSTS-Einstellung am Cloudflare-Edge ist zusätzlich optional).

## Fehlerbehebung {#troubleshooting}

### "Postgres not reachable: EAI_AGAIN" direkt nach einem fehlgeschlagenen ersten Start {#eai-again-after-failed-first-start}

Wenn das allererste `docker compose up -d` auf halbem Weg scheitert (meist, weil ein Port bereits belegt ist), kann ein einfacher erneuter Versuch mit `up -d` den App-Container starten, ohne ihn an das Compose-Netzwerk anzuhängen. Die App stürzt dann in einer Schleife ab mit:

```
Postgres not reachable: EAI_AGAIN
```

während `docker ps` Postgres als gesund anzeigt. Der Fehler ist echt, verweist aber auf den falschen Container: Ohne das Netzwerk lässt sich der Hostname `postgres` per DNS gar nicht auflösen, und die Neustartrichtlinie wiederholt denselben Fehler endlos.

Beheben Sie, was den ersten Start gestört hat (meist: den Port freigeben), und erzwingen Sie dann die Neuerstellung des App-Containers, damit er sich wieder an das Netzwerk anhängt:

```bash
docker compose up -d --force-recreate SnapOtter
```

### Windows: von anderen Geräten erreichbar, nicht vom PC selbst {#windows-wsl2-loopback}

Wenn Docker innerhalb von WSL2 läuft (das übliche Windows-Setup), kann der Stack von jedem anderen Rechner in Ihrem Netzwerk erreichbar sein, während `http://localhost:1349` auf dem Windows-Host selbst in ein Timeout läuft, auch bei aktiviertem Mirrored-Networking-Modus von WSL. Der Port erscheint nie in `netstat` unter Windows, und an den Containern ist nichts defekt.

Öffnen Sie die App von einem anderen Gerät aus oder aus der Distribution heraus über deren eigene Adresse (`hostname -I` in der WSL-Shell). Falls die Localhost-Weiterleitung bei Ihrer WSL-Version zufällig funktioniert, betrachten Sie das als Zugabe und verlassen Sie sich nicht darauf.

## CI/CD {#ci-cd}

Das GitHub-Repository hat drei Workflows:

- **ci.yml**: Läuft automatisch bei jedem Push und PR. Führt Lint, Typprüfung, Tests und Build aus und validiert das Docker-Image (ohne es zu pushen).
- **release.yml**: Wird manuell über `workflow_dispatch` ausgelöst. Führt semantic-release aus, um ein Versions-Tag und ein GitHub-Release zu erstellen, baut dann ein Multi-Arch-Docker-Image (amd64 + arm64) und pusht es zu Docker Hub (`snapotter/snapotter`) und zur GitHub Container Registry (`ghcr.io/snapotter-hq/snapotter`).
- **deploy-docs.yml**: Baut diese Dokumentationsseite und stellt sie bei einem Push auf `main` in Cloudflare Pages bereit.

Um ein Release zu erstellen, gehen Sie in der GitHub-Oberfläche zu **Actions > Release > Run workflow** oder führen Sie aus:

```bash
gh workflow run release.yml
```

Semantic-release bestimmt die Version aus der Commit-Historie. Das Docker-Tag `latest` zeigt immer auf das neueste Release.

## Analytics {#analytics}

SnapOtter enthält anonyme Produktanalysen (Nutzungsmuster der Tools, Fehlerberichte), um Fehler zu finden und Funktionen zu verbessern. Sie ist standardmäßig aktiviert, und ein Administrator kann sie in den Einstellungen ausschalten. Ihre Dateien, Dateinamen und personenbezogenen Daten sind nie Teil davon. SnapOtter funktioniert bei deaktivierten Analysen normal.

### Analytics deaktivieren {#disabling-analytics}

Das Abschalten zur Laufzeit ist ein Administratorschalter mit einem Klick. Öffnen Sie Einstellungen > System > Datenschutz und schalten Sie Anonyme Produktanalysen aus. Es wirkt sofort für die gesamte Instanz, ein Neubau ist nicht nötig.

Wenn Sie eine neue Instanz mit bereits ausgeschalteten Analytics starten möchten, setzen Sie [`SNAPOTTER_ANALYTICS_DEFAULT=off`](/de/guide/configuration#env-snapotter-analytics-default) beim App-Dienst vor dem ersten Start. Das legt nur den Startwert fest, ein Administrator kann Analytics später also wieder einschalten.

Für ein Image, das nie Analysen senden kann, setzen Sie das feste Abschalten zur Build-Zeit, indem Sie das Repository klonen und neu bauen:

```bash
git clone https://github.com/snapotter-hq/SnapOtter.git
cd SnapOtter
docker compose -f docker/docker-compose.yml build --build-arg SNAPOTTER_ANALYTICS=off
docker compose -f docker/docker-compose.yml up -d
```

Oder fügen Sie das Build-Argument Ihrem bestehenden `docker-compose.yml` hinzu:

```yaml
services:
  snapotter:
    build:
      context: .
      dockerfile: docker/Dockerfile
      args:
        SNAPOTTER_ANALYTICS: "off"
```
