---
description: "Installieren Sie SnapOtter mit Docker in einem Befehl, melden Sie sich an und öffnen Sie Ihr erstes Werkzeug. Behandelt GPU-Beschleunigung, kleine Rechner, Docker Compose und den Build aus dem Quellcode."
i18n_source_hash: 41ee5df22e69
i18n_provenance: human
i18n_output_hash: 7dca2557ff11
i18n_hash_version: 2
i18n_stale: true
---

# Erste Schritte {#getting-started}

::: tip Vor der Installation ausprobieren
Erkunden Sie die vollständige Oberfläche unter [demo.snapotter.com](https://demo.snapotter.com), ganz ohne Registrierung oder Installation.
:::

## Schnellstart {#quick-start}

Führen Sie einen Befehl aus:


```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data snapotter/snapotter:latest
```

Öffnen Sie anschließend [http://localhost:1349](http://localhost:1349) und melden Sie sich mit `admin` / `admin` an. Bei der ersten Anmeldung werden Sie aufgefordert, Ihr Passwort zu ändern.

Öffnen Sie jetzt ein Werkzeug. Wählen Sie eines in der Seitenleiste aus oder gehen Sie direkt zu [Größe ändern](http://localhost:1349/image/resize), legen Sie ein Bild ab und laden Sie das Ergebnis herunter.

Das ist die gesamte Installation. Dieser einzelne Container führt alles aus, was er benötigt: Wenn [`DATABASE_URL`](/de/guide/configuration#env-database-url) nicht gesetzt ist, startet er sein eigenes PostgreSQL und Redis auf der Loopback-Schnittstelle (eingebetteter Modus) und hält alle Daten im Volume `SnapOtter-data`. Das ist der schnellste Weg, SnapOtter auszuprobieren oder im Homelab selbst zu hosten. Der eingebettete Modus läuft als root (Standard) und schaltet sich pro Dienst ab, sobald Sie `DATABASE_URL` oder `REDIS_URL` setzen; ein verwaltetes PostgreSQL kann also außerhalb liegen, während Redis hier bleibt. Für den Produktivbetrieb verwenden Sie den [Docker-Compose-Stack](#docker-compose), der PostgreSQL und Redis in eigenen Containern hält.

Auftragsergebnisse werden nicht im Daten-Volume gespeichert. Sie gehen verloren, wenn der Container ersetzt wird (zum Beispiel bei einem Image-Upgrade), und ihre Download-Links funktionieren dann nicht mehr. [Auftragsausgaben behalten](/de/guide/deployment#keeping-job-output) im Leitfaden zur Bereitstellung zeigt, wie Sie sie aufbewahren.

::: tip Betrieb mit 4 GB RAM oder weniger
Führen Sie auf einem Raspberry Pi, einem alten Notebook oder einem kleinen VPS jeweils nur einen Auftrag aus und begrenzen Sie den Thread-Pool für Bilder, indem Sie `-e CONCURRENT_JOBS=1 -e MAX_WORKER_THREADS=2` zum obigen Befehl hinzufügen, und verzichten Sie auf die schweren KI-Bundles. [Ressourcenschonende Setups](/de/guide/low-resource#tuning-knobs) nennt die weiteren sinnvollen Limits und was Sie von eingeschränkter Hardware erwarten können.
:::

::: tip Anonyme Produktanalysen
SnapOtter enthält standardmäßig anonyme Produktanalysen. Um sie auszuschalten, öffnen Sie **Einstellungen → System → Datenschutz** und schalten Sie **Anonyme Produktanalysen** aus. Das wirkt sofort für die gesamte Instanz.

Sie können auch die Umgebungsvariable `SNAPOTTER_TELEMETRY=0` (`false` und `off` funktionieren ebenfalls) setzen, um die gesamte Telemetrie der Instanz ohne Neubau zu deaktivieren.

Die Fehlerüberwachung erfolgt über [Sentry](https://sentry.io), das SnapOtter über sein Open-Source-Programm unterstützt.

Details dazu, was erfasst wird, finden Sie unter [Was SnapOtter erfasst](/de/guide/telemetry).
:::

## GPU-Beschleunigung {#gpu-acceleration}

Eine NVIDIA GPU beschleunigt die rechenintensiven KI-Werkzeuge deutlich: Hochskalierung (etwa 47-fach), Gesichtsverbesserung (etwa 12-fach), Transkription und Hintergrundentfernung (jeweils etwa 4-fach). OCR, Gesichtserkennung und Fotorestaurierung bleiben CPU-basiert, eine GPU hilft ihnen also nicht. Dasselbe Image deckt beides ab; fügen Sie `--gpus all` hinzu:


```bash
docker run -d --name SnapOtter -p 1349:1349 --gpus all -v SnapOtter-data:/data snapotter/snapotter:latest
```

Erfordert das [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) auf dem Host. Ohne CUDA fällt SnapOtter automatisch auf die CPU zurück. Eine Beschleunigung über Intel/AMD-iGPUs mittels VA-API, Quick Sync oder OpenCL wird für KI-Inferenz derzeit nicht unterstützt.

- [Hardwareanforderungen](/de/guide/deployment#full-ai-tools-on-nvidia-cuda) enthält alle GPU- und CPU-Messwerte, [Docker-Image-Benchmarks](/de/guide/docker-tags#benchmarks) die Werte für Warm- und Kaltstart.
- Wenn KI-Werkzeuge trotzdem auf der CPU laufen, siehe [GPU-Beschleunigung überprüfen](/de/guide/deployment#verify-gpu-acceleration).
- Für Compose verwenden Sie den [NVIDIA-CUDA-Schnellstart](/de/guide/deployment#quick-start-nvidia-cuda) im Leitfaden zur Bereitstellung.

## Weitere Installationswege {#other-ways-to-install}

### Einzelner Container mit Compose {#single-container-compose}

Derselbe Container im eingebetteten Modus wie im Schnellstart, als Compose-Datei geschrieben, damit er sich leichter nachverfolgen und ändern lässt. Speichern Sie sie als `docker-compose.yml` und führen Sie `docker compose up -d` aus:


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

Wie der Befehl `docker run` ist dies zum Ausprobieren von SnapOtter und für kleine Installationen gedacht. Jede Einstellung aus [Konfiguration](/de/guide/configuration) gehört unter `environment`.

Zu Podman mit SELinux siehe [Podman und SELinux](/de/guide/deployment#podman-selinux).

### Docker Compose (Produktion) {#docker-compose}

Verwenden Sie die Produktionsdatei, die mit jedem Release gepflegt und getestet wird, anstatt ein verkürztes Compose-Beispiel von dieser Seite zu kopieren:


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

Öffnen Sie [http://localhost:1349](http://localhost:1349) und melden Sie sich mit `admin` / `admin` an.

Die kanonische [`docker/docker-compose.yml`](https://github.com/snapotter-hq/SnapOtter/blob/v2.4.0/docker/docker-compose.yml) enthält alle vier Laufzeit-Volumes, Health-Checks, Ressourcenlimits, eine dauerhafte Redis-Konfiguration, fixierte Datenbank-/Cache-Images und die aktuelle Container-Härtung. Ändern Sie das Standard-Administratorpasswort unmittelbar nach der ersten Anmeldung. Für eine reproduzierbare Bereitstellung fixieren Sie das SnapOtter-Anwendungs-Image auf das von Ihnen geprüfte Release-Tag oder den Digest, anstatt `latest` zu folgen.

Alle Umgebungsvariablen finden Sie unter [Konfiguration](/de/guide/configuration), Hinweise zu Secrets, Netzwerkrichtlinien und Backups unter [Sicherheit und Härtung](/de/guide/security).

### GitHub Container Registry {#ghcr}

Docker Hub und GHCR veröffentlichen bei jedem Release dasselbe Image. Um von GHCR zu laden, tauschen Sie den Image-Namen aus:


```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data ghcr.io/snapotter-hq/snapotter:latest
```

### Aus dem Quellcode bauen {#build-from-source}

**Voraussetzungen:** Node.js 22.22+, pnpm 9+, Docker (für Postgres + Redis), Python 3.11+ (für KI-Funktionen), Git.


```bash
git clone https://github.com/snapotter-hq/SnapOtter.git
cd SnapOtter
docker compose -f docker-compose.dev.yml up -d   # start Postgres + Redis
pnpm install
pnpm dev
```

- Frontend: [http://localhost:1351](http://localhost:1351)
- Backend: [http://localhost:13490](http://localhost:13490)

## Was Sie tun können {#what-you-can-do}

### Dateiverarbeitung (200+ Werkzeuge) {#file-processing-200-tools}

| Modalität | Anzahl | Beispielwerkzeuge |
|----------|-------|---------------|
| **Bild** | 123 | Fotos extrahieren, Größe ändern, Zuschneiden, Komprimieren, Konvertieren, Hintergrund entfernen, Hochskalieren, OCR, Wasserzeichen, Collage, Kolorieren, GIF-Werkzeuge, Formatvorgaben, Bild kommentieren |
| **Video** | 64 | Kürzen, Zuschneiden, Komprimieren, Konvertieren, Zusammenführen, Audio extrahieren, Automatische Untertitel, Video zu GIF, Größe ändern, Stabilisieren, Formatvorgaben |
| **Audio** | 58 | Kürzen, Zusammenführen, Konvertieren, Normalisieren, Rauschreduzierung, Transkribieren, Tonhöhe ändern, Überblenden, Klingelton-Ersteller, Formatvorgaben |
| **PDF & Dokumente** | 41 | Zusammenführen, Teilen, Komprimieren, OCR, Wasserzeichen, Schwärzen, Drehen, Schützen, Reparieren |
| **Andere Dateien** | 35 | CSV zu JSON, JSON zu XML, CSVs zusammenführen, CSV teilen, ZIP erstellen, ZIP extrahieren, Diagramm-Ersteller, YAML/JSON, Schriftart konvertieren, Proportionsrechner, Base64, CSV / Excel zu SQL, Word zu PDF, Excel zu PDF, Formatvorgaben |

### Pipelines {#pipelines}

Verketten Sie Werkzeuge zu mehrstufigen Workflows und wenden Sie sie auf ein Bild oder einen ganzen Batch an:

1. Öffnen Sie **Pipelines** in der Seitenleiste.
2. Fügen Sie Schritte hinzu (beliebiges Werkzeug, beliebige Einstellungen).
3. Führen Sie sie für eine einzelne Datei aus, oder für einen ganzen Batch auf einmal.
4. Speichern Sie die Pipeline zur späteren Wiederverwendung.

Pipelines erlauben standardmäßig 20 Schritte. Setzen Sie [`MAX_PIPELINE_STEPS=0`](/de/guide/configuration#env-max-pipeline-steps), um das Limit aufzuheben.

### Dateibibliothek {#file-library}

Jede Datei, die Sie verarbeiten, kann in Ihrer **Dateien**-Bibliothek gespeichert werden. SnapOtter protokolliert den vollständigen Versionsverlauf, sodass Sie jeden Verarbeitungsschritt vom ursprünglichen Upload bis zum endgültigen Ergebnis nachvollziehen können.

Das Speichern erfolgt ausdrücklich: Ergebnisse, die Sie in der Bibliothek speichern, bleiben erhalten, bis Sie sie löschen, während Ergebnisse, die Sie verarbeiten und nicht speichern, nach 72 Stunden automatisch gelöscht werden (konfigurierbar über [`FILE_MAX_AGE_HOURS`](/de/guide/configuration#env-file-max-age-hours)).

### REST-API und API-Schlüssel {#rest-api-api-keys}

Jedes Werkzeug ist über HTTP erreichbar:


```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-api-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800,"height":600,"fit":"cover"}'
```

Erzeugen Sie API-Schlüssel unter **Einstellungen → API-Schlüssel**. Alle Endpunkte finden Sie in der [REST-API-Referenz](/de/api/rest), die interaktive Referenz unter [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

### Mehrere Benutzer und Teams {#multi-user-teams}

Aktivieren Sie mehrere Benutzer mit rollenbasierter Zugriffskontrolle:

- **Admin**: Vollzugriff, verwaltet Benutzer, Teams, Einstellungen sowie alle Dateien/Pipelines/API-Schlüssel
- **Benutzer**: nutzt Werkzeuge, verwaltet eigene Dateien/Pipelines/API-Schlüssel

Erstellen Sie Teams unter **Einstellungen → Teams**, um Benutzer zu gruppieren.

Setzen Sie [`AUTH_ENABLED=true`](/de/guide/configuration#env-auth-enabled) (oder `false` für den Einzelbenutzer- bzw. Eigengebrauch ohne Anmeldung).

### Sprachen {#languages}

Die Oberfläche ist in 21 Sprachen verfügbar, einschließlich Unterstützung für Rechts-nach-links bei Arabisch. Jeder Benutzer wählt eine Sprache in den Einstellungen, über den Globus-Selektor in der Fußzeile oder auf der Anmeldeseite. Administratoren legen den instanzweiten Standard unter Einstellungen → System fest. Der Übersetzungsleitfaden listet alle unterstützten Sprachen auf.

### Plattformen {#platforms}

Das App-Image läuft nativ auf x86-64 und arm64: Intel- und AMD-Server, Apple-Silicon-Macs und 64-Bit-ARM-Hosts. 32-Bit-ARM (armv7) wird nicht unterstützt. Prüfen Sie die Hardwareanforderungen im Bereitstellungsleitfaden, bevor Sie eine Maschine auswählen.

## Vom Smartphone aus nutzen {#use-it-from-your-phone}

SnapOtter funktioniert in mobilen Browsern, und Sie können es als App installieren. Öffnen Sie Ihre Instanz auf dem Smartphone und gehen Sie dann so vor:

- **iPhone / iPad (Safari):** Tippen Sie auf Teilen und dann auf **Zum Home-Bildschirm**.
- **Android (Chrome):** Öffnen Sie das Browsermenü und tippen Sie auf **App installieren**.

Die installierte App öffnet sich in einem eigenen Fenster, direkt auf Ihrer Instanz.

Ein Haken: Browser bieten die Installationsaufforderung nur über HTTPS an. Eine einfache HTTP-Adresse in Ihrem LAN funktioniert in einem Browser-Tab weiterhin einwandfrei; für die richtige Installation stellen Sie die Instanz hinter einen Reverse-Proxy mit Zertifikat (siehe die [Bereitstellungsanleitung](/de/guide/deployment)).

Auf Smartphones und Tablets zeigen Bildwerkzeuge neben der Upload-Schaltfläche eine Schaltfläche **Foto aufnehmen**. Fotografieren Sie einen Beleg oder ein Whiteboard, und es landet direkt im Werkzeug.
