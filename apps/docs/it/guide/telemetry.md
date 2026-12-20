---
description: "Quali dati di utilizzo anonimi raccoglie SnapOtter, quando vengono inviati, come funziona la scelta della prima configurazione su desktop e come un amministratore disattiva le analisi di prodotto per l'intera istanza."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: 174314f413bd
i18n_hash_version: 2
---

# Cosa raccoglie SnapOtter {#what-snapotter-collects}

Anonymous Product Analytics è attivo per impostazione predefinita su ogni istanza. Un'installazione server non mostra alcuna richiesta al primo avvio: un amministratore può disattivarlo per l'intera istanza in Settings > System > Privacy, e questo interrompe tutto il traffico di analisi e segnalazioni di arresti anomali verso PostHog e Sentry. L'app desktop chiede durante la prima configurazione con una casella già selezionata **Condividi report anonimi di utilizzo e arresti anomali**. Lasciala selezionata o deselezionala prima di avviare la configurazione; deselezionarla avvia il runtime con `SNAPOTTER_ANALYTICS_DEFAULT=off`, quindi le analisi partono disattivate e non viene inviato nulla a PostHog o Sentry finché non le riattivi nelle Impostazioni.

Quando le analisi sono attive, SnapOtter invia a PostHog quali strumenti e pipeline vengono eseguiti, quanto durano, se vanno a buon fine, i codici di errore e il numero di file, insieme all'ID anonimo dell'istanza, alla sua versione, all'architettura della CPU, al sistema operativo, al tipo di installazione e alla presenza o meno di una GPU. Le segnalazioni di arresto anomalo vanno a Sentry senza nomi di file, percorsi, indirizzi e-mail e valori tra virgolette. Non invia mai i tuoi file, i loro nomi o percorsi, il loro contenuto, l'output dell'OCR o il testo estratto, i metadati delle immagini o l'identità del tuo account. PostHog e Sentry sono gli unici destinatari di analisi e segnalazioni di arresto anomalo, e con le analisi disattivate il server non invia nulla a nessuno dei due. Le richieste fuori dalle analisi restano separate: il controllo aggiornamenti del desktop descritto sotto, il runtime e gli aggiornamenti che scegli di scaricare, i modelli e i bundle AI opzionali scaricati da Hugging Face e i siti pubblici SnapOtter presentati nell'elenco degli eventi.

## Eventi che inviamo (se attivo) {#events-we-send-when-enabled}

- instance_started: una volta per avvio, la versione dell'app, l'architettura della CPU, il sistema operativo, la modalità di distribuzione (`embedded`, `external`, `native` o `desktop`) e se è presente una GPU. Su desktop invia anche i dati della macchina riportati dalla shell dell'app: sistema operativo host (`host_os`), formato di installazione (`install_format`: `exe-nsis`, `dmg`, `appimage` o `deb`), backend del runtime (`runtime_backend`: `wsl2`, `vz-vfkit` o `bwrap`), RAM in GB interi (`host_ram_gb`) e numero di CPU (`host_cpus`), e spazio libero su disco (`host_free_disk_gb`) come limite inferiore di un intervallo (0, 10, 25, 50, 100, 250, 500, 1000 o 2000 GB).
- auth_login e auth_login_failed: se un accesso con password o OIDC è riuscito o fallito, più un motivo fisso per i fallimenti con password (mai un nome utente o un'email).
- tool_used: id dello strumento, stato, durata, categoria, se è uno strumento AI, un codice di errore in caso di fallimento e il nome del passaggio per uno strumento che segnala una fase a sé (il passaggio di analisi di Passport Photo).
- pipeline_executed: numero di passaggi, id degli strumenti, flag batch, numero di file, durata, stato.
- ai_bundle_action: id del bundle, azione (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), durata e, se l'installazione non riesce, una categoria di errore da un elenco fisso (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`). L'output del programma di installazione, i percorsi e i messaggi di errore non vengono mai inviati.
- feedback_submitted e onboarding_survey_submitted: feedback inviato e risposte del sondaggio della prima configurazione, con origine, id del sondaggio e variante del prompt. Nome, email e azienda vengono inviati solo se spunti la casella di consenso al contatto.
- Utilizzo del frontend: quali pagine degli strumenti vengono aperte (`tool_opened`), file aggiunti (`file_added`, solo conteggi), strumento avviato (`tool_started`), download (`result_downloaded`), salvataggi (`result_saved`), ricerca (`search`, solo numero di risultati), elaborazione batch (`batch_processed`), prompt e richieste di bundle AI (`ai_bundle_prompted`, `ai_bundle_requested`), crash React catturati dal confine di errore (`tool_client_error`), apertura dell'editor, strumento dell'editor usato, esito e motivo di fallimento dell'esportazione dall'editor (`editor_opened`, `editor_tool_used`, `editor_exported`), apertura della pipeline, passaggio aggiunto, salvato e modello scelto (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), clic su lavori iniziali (`starter_job_clicked`) e suggerimenti di strumenti, trascinamento di file (`home_file_dropped`) e suggerimenti di strumenti (`home_tool_suggestion_clicked`) nella pagina iniziale, prompt di automazione mostrato e accettato, e clic sugli sponsor.
- Prompt di feedback: quando un prompt viene mostrato o chiuso (`feedback_prompt_shown`, `feedback_prompt_dismissed`), con origine, id del sondaggio, variante e tipo di chiusura (`close`, `dont_ask_again`, `snooze`).
- Esecuzioni degradate: `tool_run_degraded` quando la risposta sincrona di un'esecuzione fallisce dopo il completamento del caricamento e il browser ripiega sullo streaming asincrono, con id dello strumento, flag batch, causa (`socket`, `timeout` o `http-<status>` come `http-502`) e se era già stato visto un avanzamento.
- Visualizzazioni di pagina: `$pageview`, `$pageleave` e `$web_vitals` al cambio di rotta. Query string, frammenti, parametri di campagna e id di clic pubblicitari vengono rimossi prima dell'invio.
- Siti pubblici SnapOtter: snapotter.com, docs.snapotter.com e demo.snapotter.com sono i nostri siti di marketing e documentazione, separati dalla tua istanza. I siti di presentazione e documentazione usano PostHog per visualizzazioni di pagina, clic, replay di sessione mascherati, heatmap, clic morti e web vitals, con un cookie di prima parte e senza banner di consenso; tutti e tre usano anche Cloudflare Web Analytics senza cookie. La pagina di presentazione registra `landing_cta_clicked` con il pulsante cliccato, la sua posizione, il link e la lingua della pagina.
- Segnalazioni di arresto anomalo: tipo di errore, un messaggio di errore oscurato (senza nomi di file, percorsi, email e valori tra virgolette), uno stack sorgente con i nomi base dei file e, per gli strumenti AI, un traceback Python con solo i nomi base dei file.

## Cosa non raccogliamo mai {#what-we-never-collect}

- Nomi o percorsi dei file
- Contenuto dei file
- Testo prodotto dall'OCR
- Metadati delle immagini (EXIF)
- Testo estratto dai documenti
- L'identità del tuo account

PostHog vede l'indirizzo IP da cui proviene ogni richiesta, come qualsiasi server. Le analisi del browser passano dal proxy `/ingest` della tua istanza, quindi PostHog vede l'indirizzo dell'istanza e non quello dell'utente finale; gli eventi del server inviano un segnaposto al suo posto. Il nostro progetto PostHog scarta l'indirizzo che vede invece di memorizzarlo.

## Avvisi di aggiornamento {#update-notices}

Finché le analisi sono attive, il server chiede a PostHog ogni poche ore qual è la versione più recente di SnapOtter, usando l'ID anonimo dell'istanza e la sua versione. Quando esiste una versione più recente, gli amministratori vedono un avviso con un link alle note di rilascio. Se lo chiudi, resta nascosto fino alla versione successiva. Non viene installato né scaricato nulla al tuo posto e, con le analisi disattivate, il server non chiede mai nulla.

L'app desktop funziona in modo diverso. Non interroga mai PostHog. Controlla invece `dl.snapotter.com` per una versione più recente un minuto dopo l'avvio e poi una volta al giorno, con una semplice richiesta che non porta alcun identificatore. Questo controllo ha un proprio interruttore, **Check for Updates Automatically** nel menu SnapOtter, attivo per impostazione predefinita e separato dall'interruttore dell'analisi. Se lo disattivi, SnapOtter controlla solo quando scegli **Check for Updates…**. Niente viene scaricato o installato finché non lo decidi tu.

## Come disattivarlo {#turning-it-off}

Amministratori: Settings > System > Privacy, disattiva "Anonymous Product Analytics". L'invio si interrompe subito, per l'intera istanza, e non viene più inviato nulla a PostHog o Sentry. Nell'app desktop, togliere la spunta dalla casella **Condividi report anonimi di utilizzo e arresti anomali** durante la prima configurazione fa lo stesso prima dell'avvio del runtime. Per creare un'immagine che non possa mai inviare dati, imposta l'argomento di build `SNAPOTTER_ANALYTICS=off`. `SNAPOTTER_TELEMETRY=off` nell'ambiente del server ha lo stesso effetto in fase di esecuzione, senza ricompilare. Disattivare le analisi non interrompe il controllo aggiornamenti desktop descritto sopra né i download che avvii tu, come aggiornamenti e modelli o bundle AI opzionali da Hugging Face.

Per avviare una nuova istanza con le analisi già disattivate, aggiungi `SNAPOTTER_ANALYTICS_DEFAULT=off` all'ambiente del server prima del primo avvio. Con Docker Compose, inseriscilo sotto `environment:` del servizio dell'app, perché impostarlo solo in `.env` non raggiunge il container.
