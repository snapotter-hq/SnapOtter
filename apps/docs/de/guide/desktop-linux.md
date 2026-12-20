---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 218464be3391
i18n_hash_version: 2
---
# SnapOtter für Linux {#snapotter-for-linux}

Die Desktop-App von SnapOtter führt dieselben Werkzeuge aus wie das Docker-Image, direkt auf Ihrem eigenen Computer und ohne Docker. Sie ist für 64-Bit-Linux-Systeme mit Intel- und AMD-Prozessoren gebaut und auf Ubuntu 24.04 getestet.

## Installation {#install}

Es gibt drei Wege zur Installation, und es ist jeweils dieselbe App. Das `.deb` und das AppImage stammen von der [Download-Seite](https://snapotter.com/download), die direkten Links lauten `https://dl.snapotter.com/latest/snapotter_amd64.deb` und `https://dl.snapotter.com/latest/SnapOtter.AppImage`. In den Beispielen unten stehen Versionsnummern; verwenden Sie den Namen der Datei, die Sie gespeichert haben.

- **`.deb` (empfohlen)** für Ubuntu, Debian und verwandte Distributionen:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt-Repository**, wenn `apt upgrade` SnapOtter aktuell halten soll. Das ist optional: Die Installation des `.deb` fügt es nicht hinzu. Unter Ubuntu 24.04, Debian 12 und neuer:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  Der Schlüssel bürgt nur für dieses Repository, denn `Signed-By` bindet ihn an genau diese eine Quelle. Um das Repository nicht mehr zu verwenden, löschen Sie `/etc/apt/sources.list.d/snapotter.sources` und `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** für andere Distributionen. Machen Sie es ausführbar und starten Sie es:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Meldet es `No suitable fusermount binary found`, installieren Sie FUSE 3 (`sudo apt install fuse3` unter Ubuntu). Oder starten Sie es mit `--appimage-extract-and-run`, das bei jedem Start etwa 270 MB nach `/tmp` entpackt.

## Erster Start {#first-run}

Beim ersten Start lädt SnapOtter seine Laufzeitumgebung herunter (etwa 2,5 GB), prüft Signatur und Prüfsumme und entpackt sie auf etwa 7,5 GB. Halten Sie rund 15 GB freien Speicherplatz bereit. Spätere Starts dauern wenige Sekunden und brauchen kein Netzwerk.

Die App prüft auf neue Versionen. Das lässt sich im SnapOtter-Menü ausschalten (siehe [Updates](#updates)).

Der Einrichtungsbildschirm enthält das Kontrollkästchen **Share anonymous usage and crash reports**. Es sendet keine Dateinamen, Dateiinhalte oder persönlichen Angaben, und Sie können es später in den Einstellungen ändern.

### Die einmalige Berechtigung (AppImage unter Ubuntu 24.04 und neuer) {#sandbox-permission}

SnapOtter verarbeitet Ihre Dateien in einer Sandbox (`bwrap`, aus dem Projekt bubblewrap). Ubuntu 24.04 und neuer schränken die Art von Sandbox ein, die dafür nötig ist, deshalb muss etwas sie freigeben.

- Das `.deb` bringt eine eigene Kopie von `bwrap` unter `/usr/lib/snapotter/bwrap` und ein AppArmor-Profil unter `/usr/share/snapotter/snapotter-bwrap.apparmor` mit. Auf Systemen, die die Sandbox einschränken (Ubuntu 24.04 und später), kopiert das Paket das Profil nach `/etc/apparmor.d/snapotter-bwrap` und lädt es für Sie.
- Das AppImage kann nicht selbst systemweit Dateien installieren, deshalb fragt es einmal nach. Klicken Sie auf **Add the permission** und geben Sie Ihr Passwort ein. Aus einem Terminal geht dasselbe mit:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Dabei legt `pkexec` eine Kopie von `bwrap` unter `/usr/local/lib/snapotter/bwrap` ab und installiert, wenn das AppArmor des Systems das Profil unterstützt, dieses unter `/etc/apparmor.d/snapotter-bwrap-local`. Das Profil nennt genau diese eine Datei, deshalb bleibt `/usr/bin/bwrap` so eingeschränkt wie zuvor.

Auf Distributionen, die die Sandbox nicht einschränken, ist keiner der beiden Schritte nötig.

## Dateien öffnen {#open-files}

SnapOtter erscheint im Menü **Open With** Ihres Dateimanagers für die Dateitypen, die seine Werkzeuge akzeptieren. Wenn Sie eine unterstützte Datei auf diese Weise öffnen oder sie auf der Befehlszeile mit `snapotter <file>` oder `./SnapOtter-<version>.AppImage <file>` übergeben, wird das laufende Fenster in den Vordergrund geholt und die Datei in einem passenden Werkzeug geladen. Wenn Sie eine Datei auf das SnapOtter-Fenster ziehen, wird sie in den Upload-Bereich des geöffneten Werkzeugs abgelegt.

## Download prüfen {#verify}

Jede Version enthält neben den Installationsdateien eine Datei `SHA256SUMS`, und das `.deb` sowie das AppImage haben minisign-Signaturen. Verwenden Sie die versionierten Links von der [Download-Seite](https://snapotter.com/download), denn die Prüfsummendatei führt versionierte Dateinamen auf (`snapotter_<version>_amd64.deb`, nicht den Alias `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Um die Prüfsummendatei selbst zu prüfen, installieren Sie [minisign](https://jedisct1.github.io/minisign/) und führen Sie aus:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

Der öffentliche Schlüssel ist die zweite Zeile des Base64-dekodierten Werts `current` in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) im Repository. Die App prüft mit demselben Schlüssel ihre Laufzeitumgebung und ihre Updates. Das `.deb` oder AppImage können Sie auf dieselbe Weise direkt verifizieren, mit `<file>.minisig`.

## Updates {#updates}

SnapOtter fragt eine Minute nach dem Start und danach einmal am Tag bei `dl.snapotter.com` nach einer neuen Version. Die Anfrage enthält keine Kennung und ist von der Analyse getrennt: Schalten Sie sie mit **Check for Updates Automatically** im SnapOtter-Menü aus und nutzen Sie **Check for Updates…**, wann immer Sie möchten. Gibt es eine neue Version, fragt SnapOtter nach, bevor etwas heruntergeladen wird. Das AppImage aktualisiert sich selbst: SnapOtter prüft die Signatur des Downloads, ersetzt die AppImage-Datei und startet neu, wobei es vorher noch einmal fragt, falls noch etwas läuft. Eine Installation über das `.deb` kann sich ohne Root-Rechte nicht selbst ersetzen, deshalb weist SnapOtter Sie auf die neue Version hin und öffnet stattdessen die Download-Seite.

## Wo was liegt {#where-things-live}

| Was | Wo |
|---|---|
| Laufzeitumgebung, Ihre Dateien, Einstellungen | `~/.local/share/snapotter/` (Ihre Dateien und die Datenbank liegen im Ordner `data/`) |
| Protokolle | `~/.local/share/snapotter/logs/` |
| Dateien, die Sie aus der App herunterladen | Ihr Ordner „Downloads" |

Ist `XDG_DATA_HOME` gesetzt, ist stattdessen der Ordner `$XDG_DATA_HOME/snapotter/` maßgeblich.

## Wenig Speicherplatz {#low-disk}

SnapOtter behält den freien Speicherplatz dort im Blick, wo Ihre Daten liegen. Unter 5 GB erscheint eine Warnung. Unter 2 GB hält es die Laufzeitumgebung an, bevor Schreibvorgänge fehlschlagen, und startet sie wieder, sobald Sie Platz geschaffen und **Try again** gewählt haben.

## GPU {#gpu}

Die GPU-Nutzung ist standardmäßig aktiviert. Ist ein NVIDIA-Treiber installiert, übergibt SnapOtter die GPU automatisch an seine KI-Werkzeuge, ohne Treiber laufen sie auf der CPU. Um die CPU zu erzwingen, beenden Sie SnapOtter, setzen Sie `"gpu": "off"` in `~/.local/share/snapotter/shell.json` und starten Sie es erneut.

## Was die Sandbox schützt und was nicht {#sandbox-limits}

- Nur das eigene Fenster von SnapOtter kann die App nutzen. Sie lauscht ausschließlich auf `127.0.0.1`, weist Anfragen von Webseiten in Ihrem Browser ab und erhält bei jedem Start einen neuen Sitzungsschlüssel.
- Die Laufzeitumgebung ist innerhalb der Sandbox schreibgeschützt, sodass eine bösartige Datei die Programme nicht verändern kann, die später weitere Dateien öffnen.
- Sie schützt nicht vor anderen Programmen, die Sie unter Ihrem eigenen Benutzerkonto ausführen. Diese können Ihre Dateien ohnehin lesen. Sie können auch den Sitzungsschlüssel der laufenden App (aus `/proc/<pid>/environ`) und die Datenbankpasswörter in `~/.local/share/snapotter/data/.embedded-db-secrets` lesen.
- Die Prozesse der Sandbox behalten die Gruppenzugehörigkeiten Ihres Benutzers. Das spielt nur für die schreibgeschützten Ansichten von `/sys` und `resolv.conf` eine Rolle, die die Sandbox mit dem Host teilt.

## Fehlerbehebung {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): Führen Sie `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` aus oder installieren Sie das Paket neu.
- **"The permission couldn't be added"** (AppImage): Versuchen Sie es erneut und prüfen Sie, ob ein polkit-Authentifizierungsagent läuft. Ohne ihn kann `pkexec` nicht nach Ihrem Passwort fragen.
- **"Port 1349 is in use"**: Schließen Sie das Programm, das ihn belegt, und klicken Sie auf **Try again**, oder klicken Sie auf **Use a different port**. Ein neuer Port setzt Einstellungen zurück, die das Fenster speichert, etwa Design, Sprache, gespeicherte Signaturen und die automatische Speicherung des Editors.
- **Alles andere**: Die Fehlerkarte bietet **Copy diagnostics**, das Ihren Benutzernamen und Ihren Home-Ordner auslässt, und **Repair runtime**, das die Laufzeitumgebung erneut herunterlädt und Ihre Dateien behält.

## Deinstallation {#uninstall}

Um die Laufzeitumgebung, Ihre Dateien und Einstellungen direkt in der App zu löschen, wählen Sie **SnapOtter-Daten entfernen…** im SnapOtter-Menü. Es fragt nach einer Bestätigung, beendet SnapOtter, entfernt seine Daten und Fensterdaten und öffnet wieder den Einrichtungsbildschirm.

Wenn Sie die App über einen der unten genannten Wege entfernen, bleiben Ihre Dateien in `~/.local/share/snapotter/` erhalten. Löschen Sie diesen Ordner, wenn Sie sie nicht behalten möchten.

- **`.deb`:** Das Paket heißt `snapotter` (die heruntergeladene Datei ist `snapotter_<version>_amd64.deb`). Führen Sie aus:

  ```bash
  sudo apt remove snapotter
  ```

  Das entfernt die App, ihre Kopie von `bwrap` und ihr AppArmor-Profil.
- **AppImage:** Starten Sie es einmal mit `--remove-sandbox-helper`. Es fragt nach Ihrem Passwort und löscht dann `/usr/local/lib/snapotter/bwrap` und `/etc/apparmor.d/snapotter-bwrap-local`. Löschen Sie danach die AppImage-Datei. Löschen Sie die Datei zuerst, bleiben beide zurück, weil sie sonst nichts entfernt.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
