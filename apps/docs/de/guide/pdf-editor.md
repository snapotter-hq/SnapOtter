---
description: "Bearbeiten Sie eine PDF im Browser. Text ändern, Inhalte hinzufügen, kommentieren, Formulare ausfüllen und erstellen, signieren, schwärzen, Seiten neu anordnen und Versionen vergleichen, alles auf Ihrem eigenen Server verarbeitet."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: c7b9ac5de1e8
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

Der PDF Editor öffnet eine PDF in einem vollständigen Bearbeitungsbereich unter `/pdf-editor`. Sie können den bereits auf einer Seite vorhandenen Text ändern, Text und Bilder hinzufügen, das Dokument markieren, Formulare ausfüllen oder erstellen, es signieren, dauerhaft schwärzen und seine Seiten neu anordnen. Wie jedes SnapOtter-Werkzeug wird die Datei auf Ihrem Server verarbeitet. Der Browser zeichnet die Seiten und sammelt Ihre Bearbeitungen, und der Server erzeugt die PDF, die Sie herunterladen.

Die HTTP-Schnittstelle finden Sie unter [PDF Editor in der REST-API-Referenz](/de/api/rest#pdf-editor).

## PDF öffnen {#open}

Jeder dieser Wege startet eine Bearbeitungssitzung:

- **Obere Navigation**: Wählen Sie **PDF Editor** (auf dem Smartphone in der unteren Leiste), legen Sie dann eine PDF auf der Seite ab, wählen Sie eine von Ihrem Gerät oder nutzen Sie **Aus Bibliothek öffnen**, wenn die Dateibibliothek aktiviert ist.
- **Tools**: Öffnen Sie das Werkzeug **PDF Editor** und wählen Sie **PDF-Editor öffnen**.
- **Dateien**: Wählen Sie eine PDF in der Bibliothek und dann **Im PDF Editor öffnen**. **In Bibliothek speichern** fügt dann eine neue Version dieser Datei hinzu statt einer separaten Kopie, und die frühere Version bleibt in ihrem Verlauf.
- **Ein Werkzeugergebnis**: Wenn ein PDF-Werkzeug mit einer einzelnen PDF fertig ist (Zusammenführen, Komprimieren, OCR und so weiter), wählen Sie **Im PDF Editor bearbeiten**, um mit dem Ergebnis weiterzuarbeiten. Enthält der Editor bereits ungespeicherte Bearbeitungen, fragt er vor dem Ersetzen nach.

Eine passwortgeschützte PDF fragt nach ihrem Passwort und versucht es erneut, wenn es falsch war. Der Editor lädt die Datei einmal hoch und hält für die Sitzung eine Arbeitskopie auf dem Server, sodass eine große PDF nicht bei jedem Speichern erneut gesendet wird.

## Ansehen und navigieren {#view}

- Seiten scrollen durchgehend und werden erst gerendert, wenn sie in den sichtbaren Bereich kommen, daher bleiben lange Dokumente schlank.
- Zoomen Sie mit der Symbolleiste, per Pinch-Geste auf einem Touchscreen oder mit der Tastatur. Seitenbreite, ganze Seite und Originalgröße finden Sie im Zoom-Menü. **Ansicht drehen** dreht die Anzeige, ohne die Datei zu ändern.
- Die Statusleiste zeigt Seitenzahl und Zoom. Geben Sie dort eine Zahl ein, um zu einer Seite zu springen.
- Wählen Sie Text direkt auf der Seite aus und kopieren Sie ihn. **Suche** (Strg/Cmd+F) listet jeden Treffer mit Optionen für Groß-/Kleinschreibung und ganze Wörter auf und hebt sie auf der Seite hervor.
- Das Seitenpanel hat Tabs für **Seiten** (Miniaturansichten), **Lesezeichen**, **Suche**, **Kommentare**, **Anhänge**, **Ebenen**, **Signaturen** und **Schwärzungen**. Ebenen schaltet optionale Inhalte um (nur Ansicht).
- **Drucken** im Speichermenü druckt den serverseitig gerenderten aktuellen Stand, einschließlich der Bearbeitungen.

## Vorhandenen Text bearbeiten {#edit-text}

Wählen Sie **Text bearbeiten** und klicken Sie auf eine Textzeile. Tippen Sie darüber, und drücken Sie dann die Eingabetaste zum Übernehmen oder Esc zum Abbrechen. Das Eigenschaftenpanel ändert Schriftart, Größe, Farbe, Fett und Kursiv des bearbeiteten Abschnitts.

Die Bearbeitung arbeitet abschnittsweise, mit einem Textlauf in einer Schriftart und Größe. Absätze werden nicht neu umbrochen: Ist Ihr neuer Text länger als das Original, läuft er weiter, und der Editor warnt, dass er sich mit dem Folgenden überschneidet. Löschen Sie für längere Umschreibungen den Abschnitt und fügen Sie stattdessen ein Textfeld hinzu.

Beim Speichern entfernt der Server die ursprünglichen Glyphen und schreibt den neuen Text:

- Er verwendet die eingebettete Schriftart der PDF weiter, wenn diese jedes eingegebene Zeichen enthält.
- Andernfalls wählt er die nächstliegende Schriftart aus dem mitgelieferten Noto-Satz (Sans, Serif, Mono) und zeigt am Abschnitt einen Hinweis auf **Schriftart-Ersatz** an.
- Abschnitte aus einer OCR-Textebene übermalen außerdem die darunterliegenden gescannten Wörter.

**Suchen und Ersetzen** (Strg/Cmd+H oder auf dem Mac Cmd+Option+F) führt dieselbe Bearbeitung im gesamten Dokument aus. Ein Treffer, der über unterschiedlich formatierten Text hinweg läuft, wird übersprungen, und die Hinweise beim Speichern nennen die Anzahl.

## Inhalte hinzufügen {#add-content}

| Werkzeug | Was es hinzufügt |
|---|---|
| **Text hinzufügen** | Ein Textfeld mit Schriftart, Größe, Farbe, Fett, Kursiv, Unterstreichung, Ausrichtung, Zeilenhöhe, Hintergrund, Rahmen, Drehung und Deckkraft. Rechts-nach-links- und CJK-Text werden korrekt gesetzt. |
| **Bild hinzufügen** | PNG, JPEG, WebP oder SVG (gerastert). Verschieben, Größe ändern, drehen, zuschneiden und Deckkraft festlegen. |
| **Whiteout** | Ein gefülltes Feld über dem Inhalt. Es verdeckt, was darunter auf der Seite liegt, entfernt es aber **nicht**. Verwenden Sie für alles Sensible die [Schwärzung](#redact). |
| **Link** | Ein anklickbarer Bereich, der auf eine Webadresse (`http`, `https`, `mailto`) oder eine andere Seite zeigt. Vorhandene Links lassen sich bearbeiten oder löschen. |
| **Seiten zuschneiden** | Legt eine Zuschneidebox für eine Seite, alle Seiten oder einen Bereich fest. Nichts wird gelöscht: Inhalt außerhalb des Zuschnitts bleibt in der Datei. |

Textfelder lassen sich als Seiteninhalt oder als FreeText-Anmerkung speichern, die in anderen PDF-Readern bearbeitbar bleibt.

## Kommentieren und anmerken {#annotate}

Jede Markierung ist eine native PDF-Anmerkung, daher zeigen sie auch andere Reader an.

- **Hervorheben, unterstreichen, durchstreichen, Wellenlinie**: Wählen Sie Text aus und dann das Werkzeug (oder wählen Sie zuerst das Werkzeug und dann den Text).
- **Haftnotiz**, **Freihand** (Voreinstellungen für Stift und Textmarker, ein Radierer für Striche), **Formen** (Rechteck, Ellipse, Linie, Pfeil, Polylinie, Polygon, Wolke) und **Stempel** (Voreinstellungen wie Genehmigt, Entwurf und Vertraulich, eigener Text oder ein Bild).
- **Messen**: Legen Sie einen Maßstab anhand einer bekannten Strecke fest und messen Sie dann Strecke, Umfang und Fläche. Das Ergebnis wird als Messanmerkung mit Beschriftung gespeichert.
- **Kommentarpanel**: listet jede Anmerkung mit Autor, Datum, Status und Antworten auf und springt dorthin. Antworten und Statusänderungen (akzeptiert, abgelehnt, abgeschlossen, abgebrochen) werden in der Datei gespeichert.
- In der PDF bereits vorhandene Anmerkungen sind auswählbar. Verschieben, skalieren, umgestalten, bearbeiten oder löschen Sie sie wie neue.

## Formulare ausfüllen und erstellen {#forms}

Eine PDF mit Formularfeldern zeigt ein Banner an und hebt die Felder hervor. Klicken Sie auf ein Feld, um es auszufüllen: Text (einzeilig, mehrzeilig, Kammfeld), Kontrollkästchen, Optionsfelder, Dropdowns und Listenfelder. Werte werden unter dem Feldnamen mit den echten Exportwerten der Datei gespeichert.

Das **Formular**-Werkzeug erstellt, bearbeitet und löscht Felder: Text, Kontrollkästchen, Optionsgruppe, Dropdown, Listenfeld, Signaturplatzhalter und Schaltfläche. Jedes hat einen Namen, einen Tooltip, Kennzeichen für Pflichtfeld und Schreibschutz, einen Standardwert, Optionen (angezeigte Beschriftung und gespeicherter Wert) und Schrifteinstellungen. Das Löschen einer Schaltfläche einer Optionsgruppe entfernt nur diese Schaltfläche. Ein neues Feld, das einen vorhandenen Namen wiederverwendet, teilt dessen Wert, und der Editor warnt Sie.

Feldskripte und Berechnungen werden nicht ausgeführt (siehe [Einschränkungen](#limits)).

## Signieren {#sign}

Es gibt zwei Arten von Signaturen, und sie sind verschiedene Dinge.

**Visuelle Signatur.** Zeichnen, tippen oder laden Sie eine Signatur, Initialen oder das heutige Datum hoch und klicken Sie dann auf die Seite, um sie zu platzieren. Es ist ein Bild auf der Seite, keine kryptografische Signatur. Gespeicherte Signaturen bleiben nur in diesem Browser. Ein Klick auf ein leeres Signaturfeld öffnet dafür das Signaturfeld zum Zeichnen.

**Zertifikatssignatur.** Wählen Sie **Mit Zertifikat signieren**, laden Sie eine `.p12`- oder `.pfx`-Datei (bis 100 KB) und ihr Passwort hoch und legen Sie dann fest, wohin sie kommt: in ein vorhandenes leeres Signaturfeld, in ein neues Feld, das Sie aufziehen, oder unsichtbar. Grund, Ort und Kontakt sind optional. Die Signatur wird als letzter Schritt des Speicherns hinzugefügt, damit zuvor alles andere im Dokument final ist. Das Zertifikat und sein Passwort werden für dieses eine Speichern verwendet, nie gespeichert und nie in einen Wiederherstellungsentwurf geschrieben.

Das Panel **Signaturen** listet die bereits in einer PDF enthaltenen Signaturen auf: Unterzeichner, Signaturzeitpunkt, ob der Inhalt unverändert ist, ob sich nach dem Signieren etwas geändert hat und ob die Signatur das gesamte Dokument abdeckt. Es liest die eigenen Daten der Datei. Es prüft nicht, ob das Zertifikat zu einer vertrauenswürdigen Stelle führt, und stellt nie eine Netzwerkanfrage (keine Sperr- oder Zeitstempelabfragen).

Das Speichern einer PDF, die bereits eine digitale Signatur trägt, schreibt die Datei neu und macht diese Signatur ungültig. Der Editor bittet Sie vorher um Bestätigung.

## Schwärzen {#redact}

Die Schwärzung entfernt Inhalt beim Speichern dauerhaft. Markieren Sie, was entfernt werden soll, prüfen Sie die Liste im Panel **Schwärzungen** und speichern Sie dann. Sobald Markierungen vorhanden sind, fragt der Editor einmal nach Bestätigung.

Sie können markieren durch:

- **Einen Bereich aufziehen.** Alles, was das Feld berührt, wird entfernt.
- **Text auswählen.** Nur die ausgewählten Zeichen werden entfernt, sodass benachbarte Zeilen bei engem Zeilenabstand erhalten bleiben.
- **Alle Treffer schwärzen** in der Suche. Der Server durchsucht die Datei beim Speichern erneut und findet unter Umständen einige Treffer mehr oder weniger, als die Zahl im Editor zeigte.

Was eine Schwärzung entfernt:

- Text, Bildpixel und Vektorgrafiken unter jeder Markierung. Das Feld wird mit der gewählten Farbe gefüllt, optional mit Überlagerungstext.
- Anmerkungen, Formularfelder und Links, die eine Markierung berühren.
- Bei Suchschwärzungen jedes Vorkommen des Begriffs in Kommentaren, Link-Adressen, Formularwerten, Lesezeichen, Anhängen sowie den Eigenschaften und XMP-Metadaten des Dokuments.

Was sie nicht tut:

- Sie löscht keine Metadaten, die Sie in einer Suche nicht genannt haben. Aktivieren Sie **Auch Dokument-Metadaten entfernen**, um Titel, Autor, Betreff und Schlüsselwörter der gespeicherten Datei zu löschen.
- Sie verändert nicht das Original auf Ihrem Gerät oder in Ihrer Bibliothek. Speichern Sie eine Kopie und bewahren Sie das Original sicher auf.
- Eine Textbearbeitung innerhalb eines geschwärzten Bereichs wird verworfen, und die Hinweise beim Speichern nennen das.

Verwenden Sie [Whiteout](#add-content) nur für rein optische Abdeckungen. Text unter einem Whiteout-Feld ist weiterhin in der Datei.

## Seiten {#pages}

Das Panel **Seiten** arbeitet mit Miniaturansichten: Ziehen zum Neuanordnen, mehrere auswählen (Klick, Umschalt oder Strg/Cmd, langes Drücken auf Touch), drehen, löschen, duplizieren, eine leere Seite einfügen (gleiche Größe, A4, Letter oder benutzerdefiniert), Seiten aus einer anderen PDF oder einem Bild einfügen, eine Seite ersetzen oder die Auswahl in eine neue PDF extrahieren. Das Löschen einer Seite entfernt im selben Rückgängig-Schritt auch ihre Bearbeitungen.

## Dokumenteinstellungen {#document}

- **Lesezeichen**: von der aktuellen Seite aus hinzufügen, umbenennen, per Ziehen neu anordnen und verschachteln, löschen.
- **Seitenbeschriftungen** (römische Ziffern, Präfixe und so weiter) und **Metadaten** (Titel, Autor, Betreff, Schlüsselwörter).
- **Anhänge**: eingebettete Dateien ansehen und herunterladen, Dateien hinzufügen, entfernen.

## Kopfzeile, Fußzeile, Bates-Nummern und Wasserzeichen {#page-marks}

Jedes hat einen Dialog mit Live-Vorschau und Seitenbereich.

- **Kopf- und Fußzeile** mit Text links, mittig und rechts. Die Platzhalter `{page}`, `{pages}`, `{date}` und `{title}` setzen Seitenzahl, Seitenanzahl, Speicherdatum und Dokumenttitel ein. Optional wird die erste Seite übersprungen.
- **Bates-Nummerierung** mit Präfix, Suffix, Startnummer, Ziffernanzahl und einer von sechs Positionen an Ecken oder Rändern.
- **Wasserzeichen** aus Text oder Bild: Deckkraft, Drehung, zentriert oder gekachelt, über oder unter dem Seiteninhalt.

Diese werden als Seiteninhalt in die gespeicherte Datei gezeichnet. Es sind keine entfernbaren Anmerkungen.

## Speichern und exportieren {#export}

**Speichern** lädt die bearbeitete PDF herunter. Das Menü daneben bietet **In Bibliothek speichern**, **Herunterladen** und **Drucken**. Das Speichern in der Bibliothek aus einer Datei, die Sie unter Dateien geöffnet haben, fügt dieser Datei eine neue Version hinzu.

Exportoptionen, die beim Speichern angewendet werden:

- Anmerkungen und Formularfelder in den Seiteninhalt **verflachen**.
- **Metadaten entfernen**.
- **Linearisieren** für schnelle Anzeige im Web.
- **Passwortschutz**: Öffnungspasswort, Besitzerpasswort und Berechtigungen (Drucken, Kopieren, Ändern, Kommentieren, Formulare ausfüllen).
- Verwenden Sie für PDF/A den [PDF/A-Konverter](/de/tools/pdf/pdfa-convert) auf dem Ergebnis.

Hinweise zum letzten Speichern (ein Schriftart-Ersatz, ein übersprungener Treffer, eine Signatur, die nicht mehr gültig ist) werden über die Warnungsanzahl in der Statusleiste aufgelistet.

## Gescannte PDFs: bearbeitbar machen {#ocr}

Ist eine PDF ein Scan, bietet der Editor **Bearbeitbar machen** an. Wählen Sie die OCR-Sprache, und er erkennt den Text und lädt das Ergebnis als neues Basisdokument neu. Dabei wird Ihr Rückgängig-Verlauf zurückgesetzt, und der Editor warnt Sie vor dem Start. Danach lassen sich die erkannten Wörter wie jeder andere Text bearbeiten. OCR benötigt die OCR-Engine auf Ihrem Server, dieselbe, die das Werkzeug [OCR PDF](/de/tools/pdf/ocr-pdf) verwendet.

## Vergleichen {#compare}

Wählen Sie in der oberen Leiste **Mit anderer PDF vergleichen** und dann eine zweite PDF von Ihrem Gerät. Sie bleibt in Ihrem Browser und wird nie hochgeladen, und eine passwortgeschützte fragt nach ihrem Passwort. Das geöffnete Dokument wird so verglichen, wie es geöffnet wurde, ohne Ihre ungespeicherten Bearbeitungen. Beide Dokumente scrollen und zoomen seitenweise nebeneinander gemeinsam. **Unterschiede** legt ein Pixel-Diff in Rot darüber, und die Liste **Änderungen** zeigt die Textänderungen auf Wortebene und springt zu jeder einzelnen. Weichen die Seitenzahlen ab, zählen Seiten ohne Gegenstück als geändert.

## Entwürfe und Wiederherstellung {#drafts}

Ihre Arbeit wird etwa eineinhalb Sekunden nach jeder Änderung in der IndexedDB des Browsers gespeichert: die Originaldatei, die Bearbeitungen und die hinzugefügten Bilder. Wenn der Tab geschlossen wird, der Browser abstürzt oder die Serversitzung abläuft, bietet die Startseite des PDF Editors die Wiederherstellung an, und der Editor startet die Sitzung selbstständig aus dem gespeicherten Original neu.

- Entwürfe liegen nur in diesem Browser, einer pro Datei, und die Startseite listet die fünf neuesten.
- Ein Dokument mit mehr als 150 MB aus Original plus hinzugefügten Dateien erhält keinen Entwurf.
- Zertifikate und Zertifikatspasswörter werden nie in einen Entwurf geschrieben.
- Schließen Sie ohne Speichern, wird der Entwurf gelöscht.
- Sitzungen auf dem Server werden gelöscht, wenn Sie den Tab schließen, und laufen nach [`PDF_EDITOR_SESSION_TTL_HOURS`](/de/guide/configuration#processing-limits) Inaktivität ab.

Rückgängig und Wiederholen decken jede Aktion ab, und der Verlauf übersteht das Speichern.

## Mobil {#mobile}

Auf dem Smartphone liegen dieselben Funktionen hinter einer unteren Leiste, die Sheets für Werkzeuge, Seiten, Panels und Eigenschaften öffnet. Zoomen Sie per Pinch und verschieben Sie mit zwei Fingern. Ein Finger zeichnet, wenn ein Zeichenwerkzeug aktiv ist, und scrollt andernfalls. Die Touch-Auswahl hat größere Griffe, und langes Drücken auf ein Objekt öffnet sein Menü (kopieren, duplizieren, löschen, kommentieren, Reihenfolge).

## Tastenkürzel {#shortcuts}

Strg ist auf dem Mac Cmd. Tastenkürzel werden ignoriert, solange Sie in ein Feld tippen oder ein Dialog offen ist.

| Tastenkürzel | Aktion |
|---|---|
| Strg+Z | Rückgängig |
| Strg+Umschalt+Z oder Strg+Y | Wiederholen |
| Strg+F | Dokument durchsuchen |
| Strg+H (auf dem Mac Cmd+Option+F) | Suchen und Ersetzen |
| Bild ab, Bild auf | Nächste, vorherige Seite |
| Pos1, Ende | Erste, letzte Seite |
| `+` oder `=`, `-` | Vergrößern, verkleinern |
| `0` | Ganze Seite |
| Strg+Alt+1 | Originalgröße |
| Strg+Alt+2 | Seitenbreite |
| Tab, Umschalt+Tab | Nächstes, vorheriges Objekt auf der Seite auswählen (Auswahlwerkzeug) |
| Eingabe | Das ausgewählte Objekt bearbeiten, etwa ein Textfeld |
| Pfeiltasten | Auswahl um 1 Punkt verschieben (10 mit Umschalt) |
| Entf oder Rücktaste | Auswahl löschen |
| Strg+C, Strg+X, Strg+V | Kopieren, ausschneiden, einfügen. Das Einfügen eines Bildes aus der System-Zwischenablage fügt es als Bild hinzu |
| Strg+D | Auswahl duplizieren |
| Strg+A | Alle Objekte auf der Seite auswählen (Auswahlwerkzeug) |
| Esc | Auswahl aufheben, ein Menü schließen oder abbrechen, was Sie zeichnen |
| Eingabe (beim Zeichnen einer Form oder Messung) | Die Figur abschließen |
| Rücktaste (beim Zeichnen) | Den letzten Punkt entfernen |
| Eingabe, Entf, Esc (Formular-Werkzeug) | Das gewählte Feld bearbeiten, löschen oder abwählen |
| Umschalt beim Ziehen | Proportionen beibehalten oder Drehung auf 15 Grad einrasten |
| Strg beim Ziehen | Einrasten ausschalten |
| Alt beim Ziehen (Auswahlwerkzeug) | Statt Text auszuwählen einen Auswahlrahmen erzwingen |

## Limits und nicht unterstützte Funktionen {#limits}

- **Die Textbearbeitung arbeitet auf Abschnittsebene.** Es gibt keinen Absatzumbruch. Lange Änderungen bedeuten ein neues Textfeld.
- **Formular-JavaScript wird nicht ausgeführt.** Berechnete Felder, Validierung und Aktionen bleiben in der Datei, werden aber nicht ausgeführt. Eingegebene Werte werden unverändert gespeichert.
- **XFA-Formulare lassen sich nicht ausfüllen.** Der Editor zeigt die AcroForm-Felder des Dokuments, wenn es welche hat, und weist darauf hin, wenn nur XFA vorhanden ist.
- **Das Vertrauen in Signaturen wird nicht geprüft.** Das Signaturen-Panel meldet nur Integrität und Änderungen, ohne Prüfung von Zertifikatskette, Sperrung oder Zeitstempel und ohne Netzwerkzugriff.
- **Einige Dokumentfunktionen überstehen das Speichern nicht.** JavaScript auf Dokumentebene, ein `/OpenAction`, PDF-Portfolios und Anhangsdaten werden verworfen. Benannte Ziele werden als explizite Seitenziele geschrieben. Lesezeichen, Seitenbeschriftungen, Metadaten, XMP, optionale Inhalte, Anzeigeeinstellungen und eingebettete Dateien werden übernommen.
- **Getaggte PDFs.** Strukturtags passen nach der Bearbeitung eventuell nicht mehr zu den Seiten, und die Hinweise beim Speichern nennen das. Barrierefreiheits-Nachbesserung ist nicht Teil des Umfangs.
- **Eingefügter Text verwendet mitgelieferte Schriftarten.** Text, den Sie hinzufügen oder neu tippen, kann nur die ursprüngliche eingebettete Schriftart (bei vorhandenen Abschnitten) oder die Schriftarten des Servers verwenden: Noto Sans, Serif, Mono und Sans CJK sowie Arabisch, Hebräisch, Devanagari, Bengalisch und Thai und die Standardschriften Helvetica, Times und Courier. Eine nicht installierte Schriftart fällt mit einem Hinweis auf die nächstliegende zurück.
- **Limits** für Seiten, Objekte, Größe hinzugefügter Dateien und offene Sitzungen legt Ihr Administrator fest. Seiten sind standardmäßig auf 2.000 begrenzt.
- Zusammenarbeit in Echtzeit wird nicht unterstützt.

## Hinweise zum Self-Hosting {#self-hosting}

- **Schriftarten.** Das Image enthält den vom Editor verwendeten Noto-Schriftsatz, installiert unter `/usr/share/fonts`. Wenn Sie ein eigenes Image bauen, installieren Sie Noto Sans, Noto Serif, Noto Sans Mono, die CJK-Familien und die oben genannten Schriftsystem-Schriften oder verweisen Sie mit `PDF_EDITOR_FONT_DIRS` auf die Verzeichnisse, die sie enthalten. Fehlende Schriftarten fallen mit einer Warnung auf Standardschriften zurück, sie lassen das Speichern nicht scheitern.
- **Signieren.** Zertifikatssignaturen und Signaturprüfung laufen in der Python-Umgebung des Servers, die im Image enthalten ist.
- **OCR.** Bearbeitbar machen nutzt dieselbe OCR-Engine wie die OCR-Werkzeuge.
- **Limits und Sitzungen.** Die Variablen `PDF_EDITOR_*` in der [Konfiguration](/de/guide/configuration#processing-limits) legen Limits für Seiten, Objekte, hinzugefügte Dateien und Bearbeitungsdokument fest, wie viele Sitzungen ein Benutzer offen halten darf, wie lange eine inaktive Sitzung besteht und wo nach Schriftarten gesucht wird.
- **Berechtigungen.** Der Editor unterliegt denselben Werkzeug-Zugriffsregeln wie die anderen PDF-Werkzeuge, daher kann eine Rolle ohne Zugriff auf das Werkzeug PDF Editor nicht öffnen oder speichern.
- **Speicher.** Sitzungen und ihre hinzugefügten Dateien liegen in Ihrem konfigurierten Objektspeicher und werden vom Aufräumlauf entfernt, sobald sie ablaufen.
