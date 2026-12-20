---
description: "Welke anonieme gebruiksgegevens SnapOtter verzamelt, wanneer ze worden verstuurd, hoe de keuze bij de eerste start van de desktop-app werkt en hoe een beheerder de productanalyse voor de hele instantie uitschakelt."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: 0b8558c1b326
i18n_hash_version: 2
---

# Wat SnapOtter verzamelt {#what-snapotter-collects}

Anonymous Product Analytics staat standaard aan op elke instantie. Een serverinstallatie toont geen melding bij de eerste start: een beheerder kan het voor de hele instantie uitschakelen onder Settings > System > Privacy, en dat stopt al het analyse- en crashrapportverkeer naar PostHog en Sentry. De desktop-app vraagt tijdens de eerste installatie met een vooraf aangevinkt vakje **Anonieme gebruiks- en crashrapporten delen**. Laat het aangevinkt of vink het uit voordat je de installatie start; uitvinken start de runtime met `SNAPOTTER_ANALYTICS_DEFAULT=off`, zodat de analyse uit begint en er niets naar PostHog of Sentry gaat tot je het weer inschakelt in Instellingen.

Als analyse aan staat, stuurt SnapOtter naar PostHog welke tools en pipelines draaien, hoe lang ze duren, of ze slagen, foutcodes en aantallen bestanden, samen met de anonieme id van de instantie, de versie, de CPU-architectuur, het besturingssysteem, het installatietype en of er een GPU is. Crashrapporten gaan naar Sentry, waarbij bestandsnamen, paden, e-mailadressen en waarden tussen aanhalingstekens zijn verwijderd. Er worden nooit je bestanden verstuurd, ook niet hun namen of paden, hun inhoud, OCR-uitvoer of uitgelezen tekst, afbeeldingsmetadata of je accountidentiteit. PostHog en Sentry zijn de enige bestemmingen voor analyse en crashrapporten, en met analyse uit stuurt de server naar geen van beide iets. Verzoeken buiten de analyse blijven gescheiden: de hieronder beschreven updatecontrole van de desktop-app, de runtime en updates die je kiest te downloaden, optionele AI-modellen en -bundels van Hugging Face, en de openbare SnapOtter-websites in de gebeurtenissenlijst.

## Gebeurtenissen die we versturen (indien ingeschakeld) {#events-we-send-when-enabled}

- instance_started: eenmaal per start, de app-versie, CPU-architectuur, het besturingssysteem, de implementatiemodus (`embedded`, `external`, `native`, `desktop`) en of er een GPU is. Op desktop worden ook hostgegevens van de app-shell verstuurd: hostbesturingssysteem (`host_os`), installatieformaat (`install_format`: `exe-nsis`, `dmg`, `appimage`, `deb`), runtime-backend (`runtime_backend`: `wsl2`, `vz-vfkit`, `bwrap`), RAM in hele GB (`host_ram_gb`) en aantal CPU's (`host_cpus`), en vrije schijfruimte (`host_free_disk_gb`) als ondergrens van een bereik (0, 10, 25, 50, 100, 250, 500, 1000 of 2000 GB).
- auth_login en auth_login_failed: of een aanmelding met wachtwoord of OIDC slaagde of mislukte, plus een vaste faalreden bij wachtwoordfouten (nooit een gebruikersnaam of e-mailadres).
- tool_used: tool-id, status, duur, categorie, of het een AI-tool is, een foutcode bij een mislukking en de stapnaam voor een tool die één fase apart meldt (de analysestap van Passport Photo).
- pipeline_executed: aantal stappen, tool-id's, batch-flag, aantal bestanden, duur, status.
- ai_bundle_action: bundle-id, actie (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), duur en bij een mislukte installatie een foutcategorie uit een vaste lijst (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`). Uitvoer van het installatieprogramma, paden en foutmeldingen worden nooit verzonden.
- feedback_submitted en onboarding_survey_submitted: verzonden feedback en antwoorden van de eerste installatie-enquête, met bron, enquête-id en promptvariant. Naam, e-mail en bedrijf worden alleen verzonden als je het vakje voor contacttoestemming aanvinkt.
- Frontend-gebruik: welke tool-pagina's geopend worden (`tool_opened`), toegevoegde bestanden (`file_added`, alleen aantallen), gestarte tool (`tool_started`), downloads (`result_downloaded`), opslagacties (`result_saved`), zoekopdrachten (`search`, alleen aantal resultaten), verwerkte batches (`batch_processed`), AI-bundelprompts en -aanvragen (`ai_bundle_prompted`, `ai_bundle_requested`), door de foutgrens gevangen React-crashes (`tool_client_error`), editor geopend, editor-tool gebruikt, exportstatus en faalreden van de editor (`editor_opened`, `editor_tool_used`, `editor_exported`), pipeline geopend, stap toegevoegd, opgeslagen en sjabloon gekozen (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), kliks op starttaken (`starter_job_clicked`) en toolsuggesties, bestanden neerzetten (`home_file_dropped`) en toolsuggesties (`home_tool_suggestion_clicked`) op de startpagina, automatiseringsprompt getoond en geaccepteerd, en sponsor-kliks.
- Feedbackprompts: wanneer een prompt wordt getoond of gesloten (`feedback_prompt_shown`, `feedback_prompt_dismissed`), met bron, enquête-id, variant en sluitwijze (`close`, `dont_ask_again`, `snooze`).
- Verminderde runs: `tool_run_degraded` wanneer het synchrone antwoord van een run mislukt nadat de upload is afgerond en de browser terugvalt op asynchrone streaming, met tool-id, batch-flag, trigger (`socket`, `timeout` of `http-<status>` zoals `http-502`) en of er al voortgang was gezien.
- Paginaweergaven: `$pageview`, `$pageleave` en `$web_vitals` bij routewijzigingen. Query strings, fragments, campagneparameters en ad-click-id's worden voor het verzenden verwijderd.
- Openbare SnapOtter-websites: snapotter.com, docs.snapotter.com en demo.snapotter.com zijn onze eigen marketing- en documentatiesites, los van je instantie. De landings- en documentatiesites gebruiken PostHog voor paginaweergaven, kliks, gemaskeerde sessie-replays, heatmaps, dode kliks en web vitals, met een first-party cookie en zonder toestemmingsbanner; alle drie gebruiken ook cookieloze Cloudflare Web Analytics. De landingspagina registreert `landing_cta_clicked` met op welke knop is geklikt, waar die staat, de link en de paginataal.
- Crashrapporten: fouttype, een opgeschoonde foutmelding (bestandsnamen, paden, e-mailadressen en waarden tussen aanhalingstekens verwijderd), een bronstack met basisbestandsnamen en, voor AI-tools, een Python-traceback met alleen basisbestandsnamen.

## Wat we nooit verzamelen {#what-we-never-collect}

- Bestandsnamen of paden
- Bestandsinhoud
- OCR-uitvoertekst
- Afbeeldingsmetadata (EXIF)
- Uit documenten gehaalde tekst
- Je accountidentiteit

PostHog ziet het IP-adres waarvan elk verzoek afkomstig is, zoals elke server. Browseranalyse loopt via de eigen `/ingest`-proxy van je instantie, dus PostHog ziet het adres van de instantie en niet dat van de eindgebruiker; servergebeurtenissen sturen in plaats daarvan een tijdelijke aanduiding mee. Ons PostHog-project gooit het adres dat het ziet weg in plaats van het op te slaan.

## Updatemeldingen {#update-notices}

Zolang analyse aan staat, vraagt de server om de paar uur aan PostHog welke SnapOtter-release de nieuwste is, met de anonieme id van de instantie en de versie. Als er een nieuwere release is, zien beheerders een melding met een link naar de release-opmerkingen. Sluit je de melding, dan blijft ze verborgen tot de volgende release. Er wordt niets voor je geïnstalleerd of gedownload, en met analyse uit vraagt de server nooit iets.

De desktop-app werkt anders. Ze vraagt nooit aan PostHog. In plaats daarvan controleert ze een minuut na de start en daarna eenmaal per dag bij `dl.snapotter.com` of er een nieuwere versie is, met een gewone aanvraag zonder identificatie. Die controle heeft een eigen schakelaar, **Check for Updates Automatically** in het SnapOtter-menu, die standaard aan staat en los staat van de analyseschakelaar. Zet je hem uit, dan controleert SnapOtter alleen wanneer je **Check for Updates…** kiest. Er wordt niets gedownload of geïnstalleerd voordat je dat zegt.

## Uitschakelen {#turning-it-off}

Beheerders: Settings > System > Privacy, zet "Anonymous Product Analytics" uit. Het stopt direct, voor de hele instantie, en er wordt niets meer naar PostHog of Sentry verstuurd. In de desktop-app doet het uitvinken van het vakje **Anonieme gebruiks- en crashrapporten delen** tijdens de eerste installatie hetzelfde voordat de runtime start. Om een image te bouwen die nooit iets kan versturen, stel je het build-argument `SNAPOTTER_ANALYTICS=off` in. `SNAPOTTER_TELEMETRY=off` in de omgeving van de server doet hetzelfde tijdens runtime, zonder opnieuw te bouwen. Analyse uitschakelen stopt niet de hierboven beschreven updatecontrole van de desktop-app of downloads die je zelf start, zoals updates en optionele AI-modellen of -bundels van Hugging Face.

Om een nieuwe instantie te starten met analyse al uitgeschakeld, voeg je `SNAPOTTER_ANALYTICS_DEFAULT=off` toe aan de omgeving van de server vóór de eerste opstart. Zet het bij Docker Compose onder `environment:` van de app-service, omdat het alleen instellen in `.env` de container niet bereikt.
