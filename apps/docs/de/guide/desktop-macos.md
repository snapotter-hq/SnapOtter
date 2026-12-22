---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: 5d6d97085c56
i18n_hash_version: 2
---
# SnapOtter für Mac {#snapotter-for-mac}

Die Desktop-App von SnapOtter führt dieselben Werkzeuge aus wie das Docker-Image, direkt auf Ihrem eigenen Mac und ohne Docker. Sie betreibt SnapOtter in einer kleinen virtuellen Linux-Maschine, die das Virtualization-Framework von Apple bereitstellt, und nur das SnapOtter-Fenster kann mit ihr sprechen. Sie ist für Apple Silicon (M1 oder neuer) gebaut und setzt macOS 14 oder neuer voraus. Getestet ist sie auf macOS 26. Intel-Macs werden nicht unterstützt.

## Installation {#install}

1. Laden Sie das Disk-Image von der [Download-Seite](https://snapotter.com/download) herunter (direkter Link: `https://dl.snapotter.com/latest/SnapOtter.dmg`), öffnen Sie es und ziehen Sie SnapOtter in den Ordner „Programme".
2. Öffnen Sie SnapOtter. Beim ersten Start lädt die App die Laufzeitumgebung herunter (etwa 0,9 GB), prüft Signatur und Prüfsumme und entpackt sie auf etwa 5,1 GB. Auf unseren Test-Macs dauerte das Entpacken nach dem Download 24 Sekunden auf einem M2 Max und 39 Sekunden auf einem M4 MacBook Air. Halten Sie etwa 11 GB freien Speicherplatz bereit.

Die App prüft auf neue Versionen. Das lässt sich im SnapOtter-Menü ausschalten (siehe [Updates](#updates)).

Der Einrichtungsbildschirm enthält das Kontrollkästchen **Share anonymous usage and crash reports**. Es sendet keine Dateinamen, Dateiinhalte oder persönlichen Angaben, und Sie können es später in den Einstellungen ändern.

### Gatekeeper {#gatekeeper}

Die App ist mit einer Apple-Developer-ID signiert und von Apple notariell beglaubigt, sodass sie sich wie jede andere Mac-App öffnen lässt. Die Signaturidentität lautet "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". Zur Prüfung führen Sie `codesign -dv --verbose=2 /Applications/SnapOtter.app` aus und lesen die Zeilen `Authority` und `TeamIdentifier`. macOS fragt möglicherweise einmal, ob Sie eine aus dem Internet geladene App öffnen möchten. Meldet es, die App könne nicht überprüft werden, ist der Download wahrscheinlich beschädigt oder verändert. Löschen Sie ihn, laden Sie ihn erneut herunter und [verifizieren Sie ihn](#verify).

### Download prüfen {#verify}

Jede Version enthält neben den Installationsdateien eine Datei `SHA256SUMS`. Verwenden Sie den versionierten Link von der Download-Seite, damit der Dateiname zur Prüfsummendatei passt:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Vergleichen Sie das Ergebnis mit der Zeile für diese Datei in `SHA256SUMS`. Die Prüfsummendatei ist außerdem mit [minisign](https://jedisct1.github.io/minisign/) signiert (`SHA256SUMS.minisig`); der öffentliche Schlüssel ist die zweite Zeile des Base64-dekodierten Werts `current` in [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) im Repository. Die Notarisierung ist Apples eigene Prüfung, daher hat das Disk-Image selbst keine minisign-Signatur.

## Start und Beenden {#startup-and-shutdown}

Nach der Einrichtung ist SnapOtter auf einem M2 Max bei einem Kaltstart nach etwa 6 bis 7 Sekunden bereit (11 Sekunden auf dem M4 Air) und nach etwa 5 bis 6 Sekunden (8 Sekunden auf dem Air), wenn es kürzlich gelaufen ist. Beenden mit Cmd+Q hält alles in etwa 3 Sekunden sauber an. Das Herunterfahren oder Neustarten Ihres Macs bewirkt dasselbe.

Fällt der Strom aus oder erzwingen Sie einen Neustart, können die Änderungen der letzten Sekunden verloren gehen. Dateien, die Sie vor einer Weile abgeschlossen haben, sind sicher.

## Dateien öffnen {#open-files}

SnapOtter erscheint im Menü **Open With** des Finders für die Dateitypen, die seine Werkzeuge akzeptieren. Wenn Sie eine unterstützte Datei auf diese Weise öffnen, mit `open -a SnapOtter.app <file>`, oder sie auf das SnapOtter-Symbol im Dock ziehen, wird das Fenster in den Vordergrund geholt und die Datei in einem passenden Werkzeug geladen. Wenn Sie eine Datei auf das SnapOtter-Fenster ziehen, wird stattdessen der Ablagebereich des Werkzeugs verwendet.

## Arbeitsspeicher und KI-Werkzeuge {#memory-and-ai}

SnapOtter gibt seiner virtuellen Maschine die Hälfte des Arbeitsspeichers Ihres Macs, mindestens 4,5 GB und höchstens 8 GB:

| Ihr Mac | VM von SnapOtter |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB oder mehr | 8 GB |

Speicher, den die VM belegt hat, bleibt bei ihr, bis Sie SnapOtter beenden. Beenden Sie SnapOtter auf einem Mac mit 8 GB, wenn Sie fertig sind.

KI-Werkzeuge laufen auf dem Prozessor Ihres Macs. Apple gibt virtuellen Maschinen keinen Zugriff auf die GPU, daher funktionieren sie, laufen aber langsamer als auf einer Grafikkarte. Die Texterkennung (OCR) in bester Qualität funktioniert bereits mit 4,5 GB und damit auf jedem unterstützten Mac.

## Speicherplatz {#disk-space}

Ihre Dateien und KI-Modelle liegen in einem einzigen Disk-Image, `~/Library/Application Support/SnapOtter/vm/data.img`. Der Finder zeigt es mit 256 GB an, es belegt aber nur den Platz, den SnapOtter tatsächlich beschrieben hat. Nutzen Sie „Informationen" und sehen Sie bei „auf dem Datenträger" nach. Nach dem ersten Start sind es etwa 430 MiB, und die Installation der OCR-Modelle bringt es auf etwa 860 MiB. Wenn Sie in SnapOtter Dateien löschen, gibt das Disk-Image den Platz an Ihren Mac zurück. Die Shell-Einstellungen von SnapOtter, etwa gespeicherte Ports und Update-Prüfungen, liegen in `~/Library/Application Support/SnapOtter/shell.json`, und gespeicherte Browserdaten (Signaturen, Vorlagen, die automatische Speicherung des Editors) liegen in `~/Library/WebKit/com.snapotter.desktop`.

SnapOtter prüft den freien Platz Ihres Macs, nicht den des Disk-Images, denn diese Zahl geht zur Neige. Unter 5 GB frei erscheint eine Warnung. Unter 2 GB hält es die VM an, bevor Schreibvorgänge fehlschlagen, und startet sie wieder, sobald Sie Platz geschaffen und **Try again** gewählt haben.

## Backups {#backups}

SnapOtter nimmt seinen Ordner `vm/` von Time Machine aus, deshalb wird Ihre gespeicherte Bibliothek nicht gesichert. Laden Sie alles herunter, was Sie behalten möchten, oder kopieren Sie es auf anderem Weg heraus.

## Netzwerk {#network}

Die virtuelle Maschine kann das Internet erreichen, was sie zum Herunterladen von KI-Modellen braucht. Nichts außerhalb Ihres Macs kann SnapOtter erreichen.

## Updates {#updates}

SnapOtter fragt eine Minute nach dem Start und danach einmal am Tag bei `dl.snapotter.com` nach einer neuen Version. Die Anfrage enthält keine Kennung und ist von der Analyse getrennt: Schalten Sie sie mit **Check for Updates Automatically** im SnapOtter-Menü aus und nutzen Sie **Check for Updates…**, wann immer Sie möchten. Gibt es eine neue Version, fragt SnapOtter nach, bevor etwas heruntergeladen wird. Es prüft die Signatur des Downloads, ersetzt die App und startet neu. Läuft noch etwas, etwa ein Auftrag oder ein Upload, fragt es vor dem Neustart noch einmal nach.

## Wo was liegt {#where-things-live}

| Was | Wo |
|---|---|
| Die App | `/Applications/SnapOtter.app` |
| Laufzeitumgebung, Ihre Dateien, Einstellungen | `~/Library/Application Support/SnapOtter/` (das Disk-Image liegt im Ordner `vm/`) |
| Protokolle | `~/Library/Application Support/SnapOtter/logs/` |

## Fehlerbehebung {#troubleshooting}

- **"SnapOtter can't be opened"** beim ersten Start: siehe [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: Schließen Sie das Programm, das ihn belegt, und klicken Sie auf **Try again**, oder klicken Sie auf **Use a different port**. Ein neuer Port setzt Einstellungen zurück, die das Fenster speichert, etwa Design, Sprache, gespeicherte Signaturen und die automatische Speicherung des Editors.
- **Alles andere**: Die Fehlerkarte bietet **Copy diagnostics**, das Ihren Benutzernamen und Ihren Home-Ordner auslässt, und **Repair runtime**, das die Laufzeitumgebung erneut herunterlädt und Ihre Dateien behält.

## Deinstallation {#uninstall}

1. Beenden Sie SnapOtter.
2. Ziehen Sie SnapOtter aus „Programme" in den Papierkorb.
3. Um auch Ihre Daten zu löschen, wählen Sie vor dem Verschieben der App in den Papierkorb **SnapOtter-Daten entfernen…** im SnapOtter-Menü, oder entfernen Sie `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` und `~/Library/Preferences/com.snapotter.desktop.plist` nach dem Beenden. Zieht man nur die App in den Papierkorb, bleiben sie erhalten.
