---
description: "Welche anonymen Nutzungsdaten SnapOtter erfasst, wann sie gesendet werden, wie die Auswahl beim ersten Start der Desktop-App funktioniert und wie ein Administrator die instanzweiten Produktanalysen deaktiviert."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: 46f6ab77db25
i18n_hash_version: 2
---

# Was SnapOtter erfasst {#what-snapotter-collects}

Anonymous Product Analytics ist auf jeder Instanz standardmäßig aktiviert. Eine Server-Installation zeigt keine Abfrage beim ersten Start: Ein Administrator kann es für die gesamte Instanz unter Settings > System > Privacy deaktivieren, und damit stoppt jeglicher Analyse- und Absturzberichtsverkehr zu PostHog und Sentry. Die Desktop-App fragt während der Ersteinrichtung mit einem vorangekreuzten Kästchen **Anonyme Nutzungs- und Absturzberichte teilen**. Lassen Sie es angekreuzt oder entfernen Sie das Kreuz vor dem Start der Einrichtung; ohne Kreuz startet die Laufzeit mit `SNAPOTTER_ANALYTICS_DEFAULT=off`, sodass die Analyse deaktiviert beginnt und nichts an PostHog oder Sentry geht, bis Sie sie in den Einstellungen wieder einschalten.

Wenn die Analyse aktiviert ist, sendet SnapOtter an PostHog, welche Werkzeuge und Pipelines laufen, wie lange sie dauern, ob sie erfolgreich sind, Fehlercodes und Dateianzahlen, zusammen mit der anonymen ID der Instanz, ihrer Version, der CPU-Architektur, dem Betriebssystem, der Installationsart und der Angabe, ob eine GPU vorhanden ist. Absturzberichte gehen an Sentry, wobei Dateinamen, Pfade, E-Mail-Adressen und Werte in Anführungszeichen entfernt werden. Es sendet niemals Ihre Dateien, deren Namen oder Pfade, deren Inhalte, OCR-Ausgaben oder extrahierten Text, Bildmetadaten oder Ihre Kontoidentität. PostHog und Sentry sind die einzigen Ziele für Analyse und Absturzberichte, und bei deaktivierter Analyse sendet der Server an keines von beiden etwas. Anfragen außerhalb der Analyse bleiben getrennt: die unten beschriebene Update-Prüfung der Desktop-App, die Laufzeit und Updates, die Sie herunterladen möchten, optionale AI-Modelle und Bündel von Hugging Face sowie die öffentlichen SnapOtter-Websites aus der Ereignisliste.

## Ereignisse, die wir senden (wenn aktiviert) {#events-we-send-when-enabled}

- instance_started: einmal pro Start, die App-Version, CPU-Architektur, das Betriebssystem, den Bereitstellungsmodus (`embedded`, `external`, `native` oder `desktop`) und ob eine GPU vorhanden ist. Auf dem Desktop sendet es außerdem vom App-Shell gemeldete Hostdaten: Host-Betriebssystem (`host_os`), Installationsformat (`install_format`: `exe-nsis`, `dmg`, `appimage` oder `deb`), Laufzeit-Backend (`runtime_backend`: `wsl2`, `vz-vfkit` oder `bwrap`), RAM in ganzen GB (`host_ram_gb`) und CPU-Anzahl (`host_cpus`) sowie freien Speicherplatz (`host_free_disk_gb`) als Untergrenze eines Bereichs (0, 10, 25, 50, 100, 250, 500, 1000 oder 2000 GB).
- auth_login und auth_login_failed: ob eine Anmeldung per Passwort oder OIDC erfolgreich war oder fehlgeschlagen ist, plus ein fester Fehlergrund bei Passwortfehlern (niemals Benutzername oder E-Mail-Adresse).
- tool_used: Werkzeug-ID, Status, Dauer, Kategorie, ob es ein AI-Werkzeug ist, ein Fehlercode bei Fehlschlag und der Schrittname bei einem Werkzeug, das eine Phase einzeln meldet (der Analyseschritt von Passport Photo).
- pipeline_executed: Schrittanzahl, Werkzeug-IDs, Batch-Flag, Dateianzahl, Dauer, Status.
- ai_bundle_action: Bündel-ID, Aktion (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), Dauer und bei einer fehlgeschlagenen Installation eine Fehlerkategorie aus einer festen Liste (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`). Installer-Ausgaben, Pfade und Fehlermeldungen werden nie gesendet.
- feedback_submitted und onboarding_survey_submitted: abgesendetes Feedback und Antworten der Einrichtungsbefragung, mit Quelle, Umfrage-ID und Prompt-Variante. Name, E-Mail und Firma werden nur gesendet, wenn Sie das Kontakt-Häkchen setzen.
- Frontend-Nutzung: welche Werkzeugseiten geöffnet werden (`tool_opened`), hinzugefügte Dateien (`file_added`, nur Anzahl), gestartetes Werkzeug (`tool_started`), Downloads (`result_downloaded`), Speicherungen (`result_saved`), Suche (`search`, nur Ergebnisanzahl), Batch verarbeitet (`batch_processed`), AI-Bündel-Hinweise und -Anfragen (`ai_bundle_prompted`, `ai_bundle_requested`), von der Fehlergrenze abgefangene React-Abstürze (`tool_client_error`), Editor geöffnet, Editor-Werkzeug verwendet, Exportstatus und Fehlergrund des Editors (`editor_opened`, `editor_tool_used`, `editor_exported`), Pipeline geöffnet, Schritt hinzugefügt, gespeichert und Vorlage gewählt (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), Klicks auf Start-Vorlagen (`starter_job_clicked`) und Werkzeugvorschläge, Datei-Ablegen (`home_file_dropped`) und Werkzeugvorschläge (`home_tool_suggestion_clicked`) auf der Startseite, Anzeige und Annahme des Automatisierungs-Hinweises sowie Sponsor-Klicks.
- Feedback-Hinweise: wenn ein Hinweis angezeigt oder geschlossen wird (`feedback_prompt_shown`, `feedback_prompt_dismissed`), mit Quelle, Umfrage-ID, Variante und Schließart (`close`, `dont_ask_again` oder `snooze`).
- Herabgestufte Läufe: `tool_run_degraded`, wenn die Sync-Antwort eines Laufs nach abgeschlossenem Upload ausfällt und der Browser auf asynchrones Streaming zurückfällt, mit Werkzeug-ID, Batch-Flag, Auslöser (`socket`, `timeout` oder `http-<status>` wie `http-502`) und ob zuvor bereits Fortschritt zu sehen war.
- Seitenaufrufe: `$pageview`, `$pageleave` und `$web_vitals` bei Routenwechseln. Query-Strings, Fragmente, Kampagnenparameter und Ad-Click-IDs werden vor dem Senden entfernt.
- Öffentliche SnapOtter-Websites: snapotter.com, docs.snapotter.com und demo.snapotter.com sind unsere eigenen Marketing- und Dokumentationsseiten, getrennt von Ihrer Instanz. Die Landing- und Dokumentationsseiten nutzen PostHog für Seitenaufrufe, Klicks, maskierte Sitzungsaufzeichnungen, Heatmaps, Dead Clicks und Web Vitals, mit einem First-Party-Cookie und ohne Zustimmungsbanner; alle drei nutzen außerdem das cookielose Cloudflare Web Analytics. Die Landingpage zeichnet `landing_cta_clicked` mit dem angeklickten Button, seiner Position, seinem Link und der Seitensprache auf.
- Absturzberichte: Fehlertyp, eine bereinigte Fehlermeldung (Dateinamen, Pfade, E-Mail-Adressen und Werte in Anführungszeichen entfernt), ein Quell-Stack mit Datei-Basisnamen und bei AI-Werkzeugen ein Python-Traceback nur mit Datei-Basisnamen.

## Was wir niemals erfassen {#what-we-never-collect}

- Dateinamen oder Pfade
- Dateiinhalte
- OCR-Ausgabetext
- Bildmetadaten (EXIF)
- Extrahierter Dokumenttext
- Ihre Kontoidentität

PostHog sieht wie jeder Server die IP-Adresse, von der eine Anfrage kommt. Browser-Analysen laufen über den eigenen `/ingest`-Proxy Ihrer Instanz, sodass PostHog die Adresse der Instanz sieht und nicht die der Endnutzerin oder des Endnutzers; Serverereignisse senden an ihrer Stelle einen Platzhalter. Unser PostHog-Projekt verwirft die gesehene Adresse, statt sie zu speichern.

## Update-Hinweise {#update-notices}

Solange die Analyse aktiviert ist, fragt der Server alle paar Stunden bei PostHog nach, welche SnapOtter-Version die neueste ist, und nutzt dafür die anonyme ID der Instanz und ihre Version. Gibt es eine neuere Version, sehen Administratoren einen Hinweis mit einem Link zu den Versionshinweisen. Wenn Sie ihn schließen, bleibt er bis zur nächsten Version ausgeblendet. Es wird nichts für Sie installiert oder heruntergeladen, und bei deaktivierter Analyse fragt der Server nie nach.

Die Desktop-App arbeitet anders. Sie fragt nie PostHog. Stattdessen prüft sie eine Minute nach dem Start und danach einmal am Tag bei `dl.snapotter.com`, ob eine neuere Version vorliegt, mit einer einfachen Anfrage ohne Kennung. Diese Prüfung hat einen eigenen Schalter, **Check for Updates Automatically** im SnapOtter-Menü, der standardmäßig aktiviert und vom Analytics-Schalter getrennt ist. Schalten Sie ihn aus, prüft SnapOtter nur noch, wenn Sie **Check for Updates…** wählen. Nichts wird heruntergeladen oder installiert, bevor Sie es sagen.

## Deaktivieren {#turning-it-off}

Admins: Settings > System > Privacy, schalten Sie "Anonymous Product Analytics" aus. Die Analyse stoppt sofort, instanzweit, und es wird nichts mehr an PostHog oder Sentry gesendet. In der Desktop-App erreicht das Entfernen des Kreuzes beim Kästchen **Anonyme Nutzungs- und Absturzberichte teilen** während der Ersteinrichtung dasselbe, bevor die Laufzeit startet. Um ein Image zu erstellen, das niemals senden kann, setzen Sie das Build-Argument `SNAPOTTER_ANALYTICS=off`. `SNAPOTTER_TELEMETRY=off` in der Umgebung des Servers bewirkt zur Laufzeit dasselbe, ohne Neubau. Das Ausschalten der Analyse stoppt nicht die oben beschriebene Update-Prüfung der Desktop-App und keine Downloads, die Sie selbst starten, etwa Updates sowie optionale AI-Modelle oder Bündel von Hugging Face.

Um eine neue Instanz mit bereits deaktivierter Analyse zu starten, fügen Sie `SNAPOTTER_ANALYTICS_DEFAULT=off` vor dem ersten Start zur Umgebung des Servers hinzu. Tragen Sie es bei Docker Compose unter `environment:` des App-Dienstes ein, denn ein Eintrag nur in `.env` erreicht den Container nicht.
