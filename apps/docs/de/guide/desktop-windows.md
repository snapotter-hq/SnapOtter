---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 8ac8e554edae
i18n_hash_version: 2
---
# SnapOtter für Windows {#snapotter-for-windows}

Die Desktop-App von SnapOtter führt dieselben Werkzeuge aus wie das Docker-Image, direkt auf Ihrem eigenen PC und ohne Docker. Sie betreibt SnapOtter in WSL 2, dem Windows-Subsystem für Linux, das zu Windows gehört, und nur das SnapOtter-Fenster kann mit ihm sprechen. Sie ist für 64-Bit-PCs mit Intel- und AMD-Prozessoren gebaut und auf Windows 10 22H2 (Build 19045) getestet.

## Voraussetzungen {#requirements}

- Windows 11 oder Windows 10 Version 2004 (Build 19041) oder neuer auf einem x64-PC. Windows on Arm wird noch nicht unterstützt.
- WSL 2. Ist es nicht installiert, bietet SnapOtter an, es für Sie zu installieren (siehe [Erster Start](#first-run)).
- Aktivierte Hardwarevirtualisierung (Intel VT-x oder AMD-V). Bei den meisten PCs ist sie schon eingeschaltet.
- Etwa 16 GB freier Speicherplatz für die erste Einrichtung: ein Download von 2,7 GB, die 8,4 GB, auf die er entpackt wird, und 5 GB Arbeitsraum.
- 8 GB RAM oder mehr. Texterkennung (OCR) und die KI-Werkzeuge brauchen WSL mit mindestens 4,5 GB.

## Installation {#install}

1. Laden Sie das Installationsprogramm von der [Download-Seite](https://snapotter.com/download) herunter (direkter Link: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) und öffnen Sie es. Es installiert nur für Ihren Benutzer und verlangt keine Administratorrechte.
2. Öffnen Sie SnapOtter über das Startmenü.

### SmartScreen {#smartscreen}

Das Installationsprogramm ist mit Azure Artifact Signing signiert. Windows SmartScreen baut Reputation pro Herausgeber und pro Datei auf, daher kann bei einer jungen Version noch "Windows protected your PC" oder "unrecognized app" erscheinen. Klicken Sie dann mit der rechten Maustaste auf das Installationsprogramm, öffnen Sie **Properties** und prüfen Sie auf der Registerkarte **Digital Signatures**, dass die Signatur gültig ist und der Unterzeichner CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. lautet. Wählen Sie dann **More info** und **Run anyway**. Um sicherzugehen, dass die Datei die von uns veröffentlichte ist, [verifizieren Sie den Download](#verify) zuerst.

### Download prüfen {#verify}

Jede Version enthält neben den Installationsdateien eine Datei `SHA256SUMS`. Die Download-Seite verlinkt das versionierte Installationsprogramm, dessen Name zur Prüfsummendatei passt. In PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Vergleichen Sie das Ergebnis mit der Zeile für diese Datei in `SHA256SUMS`. Die Prüfsummendatei ist außerdem mit [minisign](https://jedisct1.github.io/minisign/) signiert (`SHA256SUMS.minisig`); der öffentliche Schlüssel ist die zweite Zeile des Base64-dekodierten Werts `current` in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) im Repository.

## Erster Start {#first-run}

Beim ersten Start prüft SnapOtter Ihren PC, lädt dann seine Laufzeitumgebung herunter (etwa 2,7 GB), prüft Signatur und Prüfsumme und entpackt sie. Auf unserem Testlaptop (ein Intel Core i7-8550U mit 16 GB RAM) dauerte der gesamte erste Start in einem schnellen lokalen Netzwerk etwa 4 Minuten. Den größten Teil davon bestimmt Ihre Download-Geschwindigkeit.

Die App prüft auf neue Versionen. Das lässt sich im SnapOtter-Menü ausschalten (siehe [Updates](#updates)).

Der Einrichtungsbildschirm enthält das Kontrollkästchen **Share anonymous usage and crash reports**. Es sendet keine Dateinamen, Dateiinhalte oder persönlichen Angaben, und Sie können es später in den Einstellungen ändern.

Ist WSL noch nicht installiert, zeigt SnapOtter eine Karte **Install WSL**. Die Installation verlangt Administratorrechte und danach einen Neustart. Wählen Sie **Restart now** oder **Later**, um selbst neu zu starten. Nach der erneuten Anmeldung öffnet sich SnapOtter wieder und macht dort weiter, wo es aufgehört hat.

## Start und Beenden {#startup-and-shutdown}

Nach der Einrichtung ist SnapOtter auf dem Testlaptop nach etwa 30 Sekunden bereit. Das Schließen des Fensters hält alles in etwa 5 Sekunden sauber an.

## Dateien öffnen {#open-files}

SnapOtter erscheint im Menü **Open With** von Windows für die Dateitypen, die seine Werkzeuge akzeptieren. Wenn Sie eine unterstützte Datei auf diese Weise öffnen, wird das SnapOtter-Fenster in den Vordergrund geholt und die Datei in einem passenden Werkzeug geladen, auch wenn SnapOtter bereits läuft. Wenn Sie eine Datei auf das SnapOtter-Fenster ziehen, wird sie in den Upload-Bereich des geöffneten Werkzeugs abgelegt.

## Arbeitsspeicher und KI-Werkzeuge {#memory-and-ai}

WSL hat ein einziges Speicherlimit, das sich alle Ihre Linux-Distributionen und Docker Desktop teilen. Es wird in `%USERPROFILE%\.wslconfig` festgelegt und beträgt standardmäßig die Hälfte Ihres RAM. Hat WSL weniger als 4,5 GB, zeigt SnapOtter eine Karte, die besagt, dass OCR und die KI-Werkzeuge nicht laufen. Sie können:

- **Let WSL use more memory.** SnapOtter ändert `.wslconfig` nur, wenn Sie das Kästchen ankreuzen, mit dem Sie bestätigen, dass Sie wissen, dass WSL dabei neu gestartet wird. Dieser Neustart hält Ihre anderen Linux-Distributionen und Docker Desktop kurz an. SnapOtter legt vorher neben der Datei eine Sicherung ab (`.wslconfig.snapotter-<time>.bak`).
- **Continue without OCR and AI.** Alles andere funktioniert.

Um es selbst zu ändern, setzen Sie `memory=` unter `[wsl2]` in `%USERPROFILE%\.wslconfig` und führen Sie dann `wsl --shutdown` aus:

```ini
[wsl2]
memory=6GB
```

OCR funktionierte auf dem Testlaptop mit 16 GB, auf dem WSL 12 GB nutzen konnte.

## Was Sie in Windows sehen werden {#what-youll-see}

- Eine Linux-Distribution namens **SnapOtter** erscheint in der Profilliste von Windows Terminal und unter **Linux** im Datei-Explorer. Sie enthält die SnapOtter-Laufzeitumgebung und Ihre Dateien. Lassen Sie sie an Ort und Stelle: Wenn Sie sie entfernen, löschen Sie Ihre SnapOtter-Bibliothek.
- SnapOtter berührt immer nur seine eigene Distribution. Es startet, stoppt oder ändert Ihre anderen Distributionen nicht, abgesehen vom WSL-Neustart, dem Sie auf der Speicherkarte zustimmen.
- Die Distribution kann nicht auf Ihr Laufwerk C: zugreifen oder Windows-Programme starten. SnapOtter schaltet beides für sie ab.

## Speicherplatz {#disk-space}

Die SnapOtter-Distribution hält alles auf einer virtuellen Festplatte, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, die mit der Nutzung von SnapOtter wächst. SnapOtter markiert diese Festplatte als sparse, sodass Windows Platz zurückbekommt, wenn darin Dateien gelöscht werden. WSL erlaubt das nur, solange die Festplatte nicht in Gebrauch ist. Hält also eine andere Distribution oder Docker Desktop WSL am Laufen, geschieht es, sobald WSL das nächste Mal sonst untätig ist. WSL bezeichnet Sparse-Festplatten als experimentell.

## Updates {#updates}

SnapOtter fragt eine Minute nach dem Start und danach einmal am Tag bei `dl.snapotter.com` nach einer neuen Version. Die Anfrage enthält keine Kennung und ist von der Analyse getrennt: Schalten Sie sie mit **Check for Updates Automatically** im SnapOtter-Menü aus und nutzen Sie **Check for Updates…**, wann immer Sie möchten. Gibt es eine neue Version, fragt SnapOtter nach, bevor etwas heruntergeladen wird. Es prüft die Signatur des Downloads, führt das Installationsprogramm aus, und SnapOtter startet danach wieder. Läuft noch etwas, etwa ein Auftrag oder ein Upload, fragt es vorher noch einmal nach. Ihre Bibliothek bleibt in der SnapOtter-Distribution.

## Wenig Speicherplatz {#low-disk}

SnapOtter prüft den freien Platz auf dem Laufwerk, auf dem seine Daten liegen. Unter 5 GB erscheint eine Warnung. Unter 2 GB hält es die Laufzeitumgebung an, bevor Schreibvorgänge fehlschlagen, und startet sie wieder, sobald Sie Platz geschaffen und **Try again** gewählt haben.

## Wo was liegt {#where-things-live}

| Was | Wo |
|---|---|
| Die App, Protokolle und Einstellungen | `%LOCALAPPDATA%\SnapOtter\` |
| Laufzeitumgebung und Ihre Dateien | die WSL-Festplatte in `%LOCALAPPDATA%\SnapOtter\wsl\` |
| Dateien, die Sie aus der App herunterladen | Ihr Ordner „Downloads" |

## Was geschützt ist und was nicht {#security-limits}

- Nur das eigene Fenster von SnapOtter kann die App nutzen. Sie lauscht ausschließlich auf `127.0.0.1`, weist Anfragen von Webseiten in Ihrem Browser ab und erhält bei jedem Start einen neuen Sitzungsschlüssel.
- Andere Windows-Benutzerkonten auf dem PC können sie ohne diesen Schlüssel nicht nutzen, und WSL-Distributionen gehören dem Benutzer, der sie angelegt hat.
- Sie schützt nicht vor anderen Programmen, die Sie unter Ihrem eigenen Benutzerkonto ausführen. Diese können Ihre Dateien ohnehin lesen und die SnapOtter-Distribution mit `wsl -d SnapOtter` öffnen, was ihnen die Laufzeitumgebung, Ihre Bibliothek, den Sitzungsschlüssel der laufenden App und die Datenbankpasswörter gibt.

## Fehlerbehebung {#troubleshooting}

- **"Windows protected your PC"** beim Öffnen des Installationsprogramms: siehe [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: SnapOtter braucht Windows 10 Version 2004 (Build 19041) oder neuer. Installieren Sie die neuesten Windows-Updates und öffnen Sie SnapOtter dann erneut.
- **"SnapOtter doesn't run on Windows on Arm yet"**: Die App braucht einen x64-PC. Sie können SnapOtter auf einem anderen Computer weiterhin mit [Docker](/de/guide/getting-started) betreiben.
- **"Turn on virtualization to run SnapOtter"**: Starten Sie in die Firmware-Einstellungen Ihres PCs neu (oft F2, F10, Entf oder Esc direkt nach dem Einschalten), aktivieren Sie Intel Virtualization Technology (VT-x), AMD-V oder SVM Mode und öffnen Sie SnapOtter dann erneut. Ist sie bereits aktiv, öffnen Sie "Turn Windows features on or off" und prüfen Sie Virtual Machine Platform.
- **"WSL still isn't ready"** nach dem Neustart: Öffnen Sie PowerShell als Administrator, führen Sie `wsl --install --no-distribution` aus, starten Sie neu, falls Windows dazu auffordert, und öffnen Sie SnapOtter dann erneut.
- **"WSL localhost forwarding is off"**: Ihre `%USERPROFILE%\.wslconfig` enthält `localhostForwarding=false`, sodass das Fenster SnapOtter in WSL nicht erreichen kann. Ändern Sie sie auf die Zeilen unten, führen Sie `wsl --shutdown` aus und wählen Sie dann **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: siehe [Arbeitsspeicher und KI-Werkzeuge](#memory-and-ai).
- **"Port 1349 is in use"**: Schließen Sie das Programm, das ihn belegt, und klicken Sie auf **Try again**, oder klicken Sie auf **Use a different port**. Ein neuer Port setzt Einstellungen zurück, die das Fenster speichert, etwa Design, Sprache, gespeicherte Signaturen und die automatische Speicherung des Editors.
- **Alles andere**: Die Fehlerkarte bietet **Copy diagnostics**, das Ihren Benutzernamen und Ihren Home-Ordner auslässt, und **Repair runtime**, das die Laufzeitumgebung erneut herunterlädt und Ihre Dateien behält.

## Deinstallation {#uninstall}

Um die Laufzeitumgebung, Dateien und Einstellungen zu entfernen, während die App installiert ist, wählen Sie **SnapOtter-Daten entfernen…** im SnapOtter-Menü. Es fragt nach einer Bestätigung, beendet SnapOtter, entfernt die SnapOtter-Distribution und ihre Festplatte und öffnet wieder den Einrichtungsbildschirm. Ihre anderen Distributionen bleiben unberührt.

Öffnen Sie **Settings > Apps**, wählen Sie **SnapOtter** und dann **Uninstall**. Das Deinstallationsprogramm fragt, ob die Anwendungsdaten gelöscht werden sollen:

- Lassen Sie das Kästchen leer, um Ihre Bibliothek zu behalten. Die SnapOtter-Distribution und ihre Festplatte bleiben erhalten, und eine Neuinstallation von SnapOtter übernimmt sie wieder.
- Kreuzen Sie es an, um alles zu entfernen, einschließlich der SnapOtter-Distribution und ihrer Festplatte. Ihre anderen Distributionen bleiben unberührt.
