---
title: "Codici di errore"
description: "La struttura del corpo dell'errore, i codici stabili e cosa fare per ciascuno."
i18n_source_hash: e2f577a43708
i18n_provenance: machine
i18n_output_hash: a00659db23bf
i18n_hash_version: 2
---

# Codici di errore {#error-codes}

Ogni risposta di errore JSON ha la stessa struttura:

```json
{
  "error": "Job not found",
  "code": "NOT_FOUND",
  "requestId": "req-42"
}
```

| Campo | Sempre presente | Significato |
|-------|----------------|---------|
| `error` | Sì | Un messaggio leggibile. Può essere mostrato agli utenti. Non lo analizzi (parsing). |
| `code` | Sì | Un codice stabile, leggibile da una macchina. Basi la logica di diramazione su questo. |
| `requestId` | Sì | L'ID che il server assegna a questa richiesta. Lo citi quando segnala un problema: corrisponde al log del server. |
| `details` | A volte | Ulteriore contesto per alcuni errori 4xx, ad esempio il messaggio di validazione. |

I messaggi possono cambiare da una versione all'altra. I codici no, quindi scriva la logica del client sulla base di `code`.

## Codici derivati dallo stato HTTP {#status-codes}

Quando una route non imposta un proprio codice, il server ne ricava uno dallo stato:

| Stato HTTP | `code` |
|-------------|--------|
| 400 | `BAD_REQUEST` |
| 401 | `AUTH_REQUIRED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |
| 501 | `NOT_IMPLEMENTED` |
| 503 | `SERVICE_UNAVAILABLE` |
| 507 | `INSUFFICIENT_STORAGE` |

Qualsiasi altro 4xx ricade su `BAD_REQUEST` e qualsiasi altro 5xx su `INTERNAL_ERROR`.

Una route può impostare un codice più specifico, e in tal caso la risposta riporta quel codice. Ad esempio, uno strumento che non può essere eseguito perché manca il suo bundle AI restituisce un codice specifico della funzionalità. Questi codici sono descritti insieme alla funzionalità che li genera.

## Autenticazione e accesso {#auth-codes}

| `code` | Stato | Cosa fare |
|--------|--------|------------|
| `AUTH_REQUIRED` | 401 | Invii `Authorization: Bearer <token>` con un token di sessione o una chiave API (`si_...`). |
| `FORBIDDEN` | 403 | Le credenziali sono valide ma mancano del permesso richiesto. Chieda il permesso a un amministratore. |
| `MUST_CHANGE_PASSWORD` | 403 | L'account deve cambiare la password prima di poter chiamare altri endpoint. Chiami `POST /api/auth/change-password` con il token di sessione, quindi riprovi. |
| `USER_DISABLED` | 403 | L'account è disabilitato. Un amministratore deve riabilitarlo. |
| `LOGIN_THROTTLED` | 429 | Troppi tentativi di accesso falliti. Attenda prima di riprovare. |
| `VALIDATION_ERROR` | 400 | Il corpo o i parametri della richiesta non hanno superato la validazione. `details` indica il problema. |

L'account amministratore del primo avvio è `admin` con la password `admin`, a meno che `DEFAULT_USERNAME` o `DEFAULT_PASSWORD` non l'abbiano modificata. Se `SKIP_MUST_CHANGE_PASSWORD` non è impostato, questo account riceve `MUST_CHANGE_PASSWORD` a ogni chiamata finché la password non viene cambiata.

## Job {#job-codes}

Un job che fallisce riporta il motivo nel job stesso, non nell'errore HTTP. Legga `error.code` e `error.message` da `GET /api/v1/jobs/{jobId}`. Vedere [Monitoraggio dell'avanzamento](/it/api/rest#progress-tracking).

Un job fallito conserva `error.code` e `error.httpStatus` quando il worker ha prodotto il guasto: un errore di input dello strumento (400), un input scomparso (`INPUT_MISSING`, 410), un timeout di elaborazione (`PROCESSING_TIMEOUT`, 422), un nome di file salvato rifiutato (`INVALID_STORED_NAME`, 400) o un guasto del server (5xx). Anche la rotta che attende il job risponde con quello stato e quel codice. Gli altri fallimenti riportano solo il messaggio, e la rotta risponde `422 Processing failed`.

::: info Nota di aggiornamento
Prima di questa modifica, un worker che falliva con un errore 4xx conservava solo il messaggio, quindi `INPUT_MISSING`, `PROCESSING_TIMEOUT` e `INVALID_STORED_NAME` tornavano tutti come `422 Processing failed` senza `code`. Diramate su `code`, non sullo stato: ora lo stato definito viene trasmesso, insieme al codice.
:::

| `code` | Significato | Cosa fare |
|--------|---------|------------|
| `CANCELED` | Il job è stato annullato da un utente. Non è uno stato HTTP. Gli eventi di avanzamento riportano `phase: failed` con questo codice. | Lo tratti come un annullamento dell'utente. Non lo riprovi automaticamente. |
| `INPUT_MISSING` | L'input è stato rimosso prima dell'esecuzione del job. | Carichi di nuovo il file. |
| `ENGINE_UNAVAILABLE` | Un motore necessario non è riuscito ad avviarsi sul server. | Riprovi dopo che un amministratore ha riparato l'installazione. |
| `JOB_STALLED` | Non viene restituito ai client: etichetta il report di errore del server. Il worker ha perso il lock del job più volte di quante la coda consenta, di solito perché il server si è riavviato o ha esaurito memoria o CPU. Il job fallisce con un messaggio che indica che è stato interrotto. | Riprovi. Se continua a succedere, assegni più memoria al server o riduca `CONCURRENT_JOBS`. |

## Autenticazione e MFA {#mfa-codes}

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `MFA_ENROLLMENT_REQUIRED` | 403 | Il criterio MFA richiede la registrazione, e questa istanza non può registrare l'utente (nessuna licenza enterprise). Le istanze con licenza restituiscono 200 con `requiresMfaEnrollment: true` e guidano invece l'utente nella registrazione. | Non riprovi. Un amministratore deve modificare il criterio o usare la CLI di ripristino offline. |
| `MFA_POLICY_UNAVAILABLE` | 503 | Il server non ha potuto leggere il criterio MFA durante l'accesso. | Riprovi l'accesso a breve. |
| `INVALID_CODE` | 401 | Il codice TOTP o di ripristino è errato. | Chieda all'utente un nuovo codice e riprovi. Gli errori ripetuti terminano con `MFA_ATTEMPTS_EXHAUSTED`. |
| `MFA_ATTEMPTS_EXHAUSTED` | 401 | Troppi codici errati. La sfida viene scartata. | Avvii di nuovo l'accesso per ottenere una nuova sfida. |
| `MFA_EXPIRED` | 401 | La sfida MFA o di registrazione è scaduta oppure non corrisponde. | Avvii di nuovo l'accesso. |
| `MFA_NOT_CONFIGURED` | 401 | L'account non ha un segreto TOTP, quindi non è possibile verificare un codice. | Registri l'MFA prima di accedere con un codice. |
| `MFA_ALREADY_ENABLED` | 409 | L'MFA è già attiva sull'account. | Non effettui di nuovo la registrazione. |
| `NO_PHOTOS_FOUND` | 400 | Nessuna foto separata rilevata nella pagina. | Riduci la soglia dello sfondo o la dimensione minima della foto e riprova. |
| `NO_PENDING_ENROLLMENT` | 400 | È arrivata una conferma di registrazione senza alcuna registrazione in sospeso. | Chiami prima l'endpoint di registrazione. |
| `MFA_NOT_ENABLED` | 400 | L'azione richiede che l'MFA sia attiva, e per questo utente è disattivata. | Salti l'azione, oppure attivi prima l'MFA. |
| `MFA_DECRYPTION_FAILED` | 500 | Il segreto TOTP memorizzato non può essere decifrato. | Intervento dell'operatore. Di solito significa che la chiave di crittografia è cambiata. Controlli `DATA_ENCRYPTION_KEY` e `DATA_ENCRYPTION_KEY_PREVIOUS`. |
| `DECRYPTION_FAILED` | 500 | Un valore memorizzato (un'impostazione, un header di autenticazione di un webhook o un segreto TOTP) non può essere decifrato. | Intervento dell'operatore, come sopra. Non riprovi. |
| `IDLE_TIMEOUT` | 401 | La sessione è scaduta dopo un periodo di inattività. | Acceda di nuovo. |
| `INVALID_PASSWORD` | 401 | La password attuale è errata durante un cambio password. | Chieda all'utente la password attuale. |
| `PASSWORD_CHANGED` | 409 | La password è stata cambiata in un'altra sessione, oppure un amministratore l'ha reimpostata, mentre questa richiesta era in esecuzione. | Acceda di nuovo. |
| `OIDC_NO_PASSWORD` | 400 | È stato richiesto un cambio o una reimpostazione della password per un account creato tramite SSO. | Indirizzi l'utente al provider di identità. |

## OIDC {#oidc-codes}

Gli errori OIDC durante l'accesso non restituiscono un corpo JSON. La route di login reindirizza alla pagina di accesso con un motivo generico, e il log di audit registra il codice. La route di logout termina comunque la sessione locale quando il provider di identità non è raggiungibile.

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `OIDC_ISSUER_SCHEME_MISMATCH` | Nessuno (reindirizzamento) | L'URL dell'issuer è `http`, ma `EXTERNAL_URL` è `https`, quindi il client rifiuta la discovery. | Amministratore: esponga l'issuer tramite `https`, oppure esegua l'istanza tramite `http`. |
| `OIDC_DISCOVERY_TIMEOUT` | Nessuno (reindirizzamento) | La discovery dell'issuer è andata in timeout. | Verifichi che il server possa raggiungere l'issuer, quindi riprovi. |
| `OIDC_DISCOVERY_FAILED` | Nessuno (reindirizzamento) | La discovery è fallita per un altro motivo. | Controlli l'URL dell'issuer e l'accesso in uscita del server. |
| `OIDC_END_SESSION_INVALID` | Nessuno (il logout prosegue) | `end_session_endpoint` del provider di identità non è un URL valido. La sessione locale viene comunque cancellata. | Amministratore: corregga i metadati del provider. |
| `OIDC_END_SESSION_SCHEME` | Nessuno (il logout prosegue) | `end_session_endpoint` usa uno schema che il server non consente. La sessione locale viene comunque cancellata. | Amministratore: corregga i metadati del provider. |

## SAML {#saml-codes}

Gli errori SAML non impostano un `code`. Un'asserzione fallita reindirizza alla pagina di accesso con `saml_auth_failed`, e l'evento di audit `SAML_LOGIN_FAILED` registra il motivo.

## SCIM {#scim-codes}

Le route SCIM rispondono con l'involucro di errore RFC 7644 (`schemas`, `detail`, `status` e talvolta `scimType`). La maggior parte degli errori non imposta `code`; un rifiuto di licenza aggiunge `ENTERPRISE_REQUIRED`. Dirama sullo stato HTTP e, quando presente, su `code`.

## Team, ruoli e utenti {#team-role-codes}

I nomi duplicati di team o ruoli restituiscono il generico `CONFLICT`, e un team o un ruolo mancante restituisce `NOT_FOUND`.

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `ESCALATION_DENIED` | 403 | Il ruolo del chiamante non consente la modifica. Il bersaglio ha un'autorità superiore a quella del chiamante, il ruolo è integrato, oppure la richiesta concede permessi che il chiamante non possiede. | Non riprovi. Si rivolga a un utente con più autorità. |
| `UNKNOWN_ROLE` | 400 | L'ID del ruolo non corrisponde a un ruolo esistente. | Corregga l'ID del ruolo. Elenchi i ruoli per trovarlo. |
| `UNKNOWN_TEAM` | 400 | L'ID del team non corrisponde a un team esistente. | Corregga l'ID del team. |
| `SELF_DEMOTE` | 400 | Un amministratore ha tentato di rimuovere il proprio ruolo di amministratore. | Faccia effettuare la modifica a un altro amministratore. |
| `SELF_DELETE` | 400 | Un amministratore ha tentato di eliminare il proprio account. | Lo faccia eliminare a un altro amministratore. |
| `LAST_ADMIN` | 400 sulle route utente, 409 sulle route di eliminazione GDPR | La modifica non lascerebbe alcun amministratore, oppure eliminerebbe un team che contiene tutti gli amministratori. | Nomini prima amministratore un altro utente. |
| `USER_LIMIT_REACHED` | 403 | L'istanza ha raggiunto il limite `MAX_USERS`. | Rimuova un utente, oppure aumenti `MAX_USERS`. |

## Pipeline pianificate {#schedule-codes}

Le route `/api/v1/schedules` usano questi codici. I percorsi delle cartelle sono relativi al `WATCH_FOLDERS_ROOT` dell'operatore.

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `WATCH_FOLDERS_DISABLED` | 409 | Il server non ha `WATCH_FOLDERS_ROOT`, quindi le pianificazioni non possono essere create, modificate o eseguite. Elenco e pausa continuano a funzionare. | Chiedi a un amministratore di impostare `WATCH_FOLDERS_ROOT` e di riavviare. |
| `INVALID_CRON` | 400 | L'espressione cron non ha cinque campi validi oppure indica una data che non esiste mai. | Usa `minute hour day-of-month month day-of-week`, per esempio `0 2 * * *`. |
| `INVALID_TIMEZONE` | 400 | Il fuso orario non è un nome IANA. | Usa un nome come `Europe/Berlin` oppure `UTC`. |
| `INVALID_WATCH_FOLDER` | 400 | Una cartella è vuota, assoluta, nascosta, contiene `..` o non è una directory. | Invia un semplice percorso relativo come `incoming`. |
| `WATCH_FOLDERS_OVERLAP` | 400 | Le cartelle di input e di output sono la stessa, oppure una si trova dentro l'altra. | Scegli due cartelle separate. |
| `WATCH_FOLDER_ESCAPE` | 400 | Una cartella viene risolta fuori da `WATCH_FOLDERS_ROOT`. | Mantieni le cartelle dentro la radice. |
| `WATCH_FOLDER_SYMLINK` | 400 | Una cartella, o `.processed`, è un collegamento simbolico. | Usa una directory reale. |
| `WATCH_FOLDER_NOT_FOUND` | 400 | Una cartella non esiste e non è stato possibile crearla. | Controlla il percorso e i permessi sulla radice. |
| `WATCH_FOLDERS_UNAVAILABLE` | 503 | `WATCH_FOLDERS_ROOT` non può essere creato, non esiste o non è una directory. | Chiedi a un amministratore di correggere il percorso e i permessi della radice. |
| `SCHEDULE_RUNNING` | 409 | Un'esecuzione di questa pianificazione è già in corso. | Attendi che finisca, poi esegui di nuovo. |
| `LIMIT_REACHED` | 400 | L'utente ha già il numero massimo di pianificazioni. | Elimina quella che non usi più. |

## Funzionalità e bundle AI {#feature-codes}

Gli strumenti, le esecuzioni batch e le pipeline che richiedono un bundle AI opzionale usano questi codici.

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `FEATURE_NOT_INSTALLED` | 409, oppure 400 dalla modalità volto di Smart Crop | Lo strumento, o un passaggio di una pipeline o di un batch, richiede un bundle che non è installato. Il corpo include `feature` (l'ID del bundle) e `featureName`. | Installi il bundle in Impostazioni, quindi riprovi. |
| `FEATURE_CPU_UNSUPPORTED` | 409 | Un'installazione o un'importazione offline è stata rifiutata perché le librerie x86-64 del bundle richiedono AVX e la CPU di questo server non le supporta. Non è stato scaricato né installato nulla. Il corpo include `feature` (l'ID del bundle) e `reason` (`cpu-no-avx`). `GET /api/v1/features` riporta lo stesso bundle con `compatibility: "incompatible"` e `compatibilityReason: "cpu-no-avx"`. | Esegua SnapOtter su una CPU con AVX, oppure su arm64. Gli altri bundle si installano comunque. |
| `FEATURE_INSTALL_BUSY` | 409 | Un annullamento è stato rifiutato perché il programma di installazione sta scrivendo nell'ambiente AI condiviso, e interromperlo in quel punto comprometterebbe ogni strumento AI installato. | Attenda il termine dell'installazione, quindi disinstalli il bundle se non lo desidera. |
| `install-lock-perms` | 503 | Il file di lock dell'installazione IA sul volume dati appartiene a un altro utente ed è accessibile a tutti, quindi l'installer non acquisisce il lock. | Un amministratore corregge la proprietà del volume dati in modo che `PUID` e `PGID` corrispondano all'utente dell'app, oppure elimina `<data>/ai/install.flock`, poi riprova. |
| `FEATURE_INCOMPATIBLE` | 501, oppure 400 quando Fast OCR riceve una lingua che non può leggere | La funzionalità installata non supporta la qualità o la lingua richiesta. | Modifichi l'impostazione, oppure installi un bundle che la supporti. |
| `ENGINE_UNAVAILABLE` | 503 | Un motore necessario non è riuscito ad avviarsi, oppure un runtime OCR è stato rimosso dopo la validazione della richiesta. | Riprovi dopo che un amministratore ha riparato o reinstallato la funzionalità. |
| `BROWSER_NOT_AVAILABLE` | 503 | Chromium non è installato, quindi HTML to image non può essere eseguito. | Chieda a un amministratore di installare il browser. |
| `BROWSER_CRASHED` | 503 | Il browser degli screenshot è andato in crash durante il rendering. | Riprovi la richiesta. |

## Strumenti {#tool-codes}

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `INPUT_MISSING` | 410 | L'input caricato è stato rimosso prima dell'esecuzione del job. | Carichi di nuovo il file e invii il job. |
| `ANALYSIS_EXPIRED` | 410 | L'analisi della foto tessera è scaduta prima della generazione. | Analizzi di nuovo la foto, quindi generi. |
| `BACKGROUND_REMOVAL_EXPIRED` | 410 | Il risultato della rimozione dello sfondo è scaduto prima del passaggio successivo. | Rimuova di nuovo lo sfondo. |
| `NOT_ANIMATED` | 400 | Remove GIF Background ha ricevuto un'immagine statica. | Usi Remove Background per le immagini statiche. |
| `TOO_MANY_FRAMES` | 400 | L'animazione ha più fotogrammi di quanti il server ne consenta (`GIF_BG_MAX_FRAMES`). | Invii un'animazione più breve, oppure chieda a un amministratore di aumentare il limite. |
| `TOO_MANY_PIXELS` | 400 | Il canvas dell'animazione moltiplicato per il numero di fotogrammi supera il limite del server: 268,402,689 pixel (16383 x 16383) per Remove GIF Background, oppure il limite del carico di lavoro GIF per gli altri strumenti animati. | Invii meno fotogrammi o un'animazione più piccola. |
| `MULTI_FRAME_UNSUPPORTED` | 400 | Uno strumento di immagini AI ha ricevuto un TIFF multipagina o una GIF o WebP animata, e il formato di output manterrebbe ogni fotogramma. Questi strumenti eseguono il loro modello su una sola immagine alla volta. | Divida il file in immagini separate. Dove lo strumento ha un'impostazione del formato di output, un formato statico come PNG elabora solo il primo fotogramma. |
| `IMAGE_TOO_LARGE` | 400 | L'immagine ha più pixel di quanti il decoder ne accetti. | Invii un'immagine più piccola. |
| `SVG_TOO_COMPLEX` | 400 | La rasterizzazione dell'SVG non è terminata entro `JOB_TIMEOUT_FAST_S`. La causa più comune sono i filtri sulle forme che `<use>` ripete, perché ogni copia ridisegna il filtro. | Semplifichi i filtri o le forme ripetute, oppure chieda a un amministratore di aumentare il limite. |
| `RESULT_TOO_LARGE` | 400 | Le impostazioni produrrebbero un'immagine più grande di quanto consentano l'encoder o il limite di pixel. | Usi un'immagine più piccola o impostazioni che producano un risultato più piccolo. |
| `DPI_UNSUPPORTED_FORMAT` | 400 | Imposta DPI immagine ha ricevuto un file WebP, GIF, AVIF o JXL, e questi contenitori non possono memorizzare una risoluzione di stampa. | Converti prima l'immagine in PNG, JPEG o TIFF, poi imposta la DPI. |
| `PROCESSING_TIMEOUT` | 422 | Content-aware resize ha superato il limite di tempo del motore per questa immagine. | Provate con un'immagine più piccola o una dimensione di destinazione maggiore. |
| `DOCUMENT_UNREADABLE` | 400 | LibreOffice o pandoc non è riuscito ad aprire il documento. Potrebbe essere danneggiato, protetto da password o non essere nel formato indicato dalla sua estensione. | Verifichi che il file si apra in un'applicazione office, quindi lo invii di nuovo. |
| `PDF_DAMAGED` | 400 | Il motore PDF ha trovato una struttura del documento danneggiata. | Passi il file in Repair PDF, quindi riprovi. |
| `PDF_PASSWORD_PROTECTED` | 400 | Il PDF è cifrato e questo strumento non può aprirlo. | Lo sblocchi prima con Unlock PDF. |
| `PASSWORD_REQUIRED` | 400 | Il file Office è crittografato e non è stata fornita una password. | Inserisci la password usata per aprire il file, poi riprova. |
| `NOT_OFFICE_PACKAGE` | 400 | Il file non è un pacchetto .xlsx, .docx o .pptx valido, oppure le sue voci sono danneggiate. | Verifica che il file si apra in un'app Office, mantieni l'estensione originale e caricalo di nuovo. |
| `OFFICE_PACKAGE_TOO_LARGE` | 400 | Il pacchetto Office supera il limite di 512 MB non compressi. | Invia un file più piccolo, oppure rimuovi i contenuti multimediali incorporati e riprova. |
| `ENCRYPTION_UNSUPPORTED` | 400 | Lo schema di crittografia di questo file Office non è supportato. | Salvalo di nuovo come .xlsx, .docx o .pptx moderno in un'app Office, poi riprova. |
| `NO_AUDIO_TRACK` | 400 | Il file non ha un flusso audio che uno strumento audio possa usare. | Invii un file che contenga audio. |
| `MEDIA_UNDECODABLE` | 400 | ffmpeg non è riuscito a leggere l'audio o il video: non ha trovato pacchetti, parametri del codec, l'atom `moov`, oppure ha trovato dati che non riesce ad analizzare. | Verifichi che il file venga riprodotto in un lettore multimediale, oppure lo riesporti, quindi riprovi. |
| `UPSCALE_VIDEO_GPU_REQUIRED` | 400 | Ingrandisci video richiede una GPU e questo server non ne ha nessuna disponibile per il sidecar IA. | Esegui SnapOtter su un host con GPU NVIDIA oppure usa lo strumento Ingrandimento immagine sui singoli fotogrammi. |
| `UPSCALE_VIDEO_LIMIT` | 400 | La clip supera `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` o `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`. Il messaggio indica quale. | Accorcia la clip, scegli 2x oppure chiedi a un amministratore di alzare il limite. |
| `VIDEO_FRAMES_UNREADABLE` | 400 | Ingrandisci video non è riuscito a leggere la frequenza del video né a decodificare alcun fotogramma. | Riesporta la clip e riprova. |
| `SOURCE_FPS_UNKNOWN` | 400 | Non è stato possibile leggere la frequenza di origine, quindi non è stato possibile risolvere un moltiplicatore. | Scegli una frequenza obiettivo invece di un moltiplicatore, oppure riesporta la clip con una frequenza leggibile. |
| `AUDIO_DURATION_UNKNOWN` | 400 | Non è stato possibile leggere la durata dell'audio, quindi non si può pianificare una dimensione file obiettivo. | Usa invece la modalità bitrate, oppure riesporta il file e riprova. |
| `AUDIO_TARGET_FORMAT_UNSUPPORTED` | 400 | È stata richiesta una dimensione obiettivo per un formato di output la cui dimensione file non segue il bitrate: qui Vorbis è VBR, mentre FLAC e WAV sono lossless. | Scegli un output MP3 o M4A, oppure passa alla modalità bitrate. |
| `AUDIO_TARGET_UNREACHABLE` | 400 | L'obiettivo è più piccolo di quanto l'audio possa raggiungere al bitrate più basso supportato. | Scegli un obiettivo più grande, oppure ritaglia prima la clip. |
| `ENCODED_TEXT_INVALID` | 400 | Base64 Encode / Decode ha ricevuto un input che non è Base64. Gli spazi vengono ignorati e sono accettati sia l'alfabeto standard sia quello URL-safe. | Controlli che nel testo non ci siano caratteri estranei o una fine troncata. |
| `DECODED_DATA_NOT_TEXT` | 400 | Il Base64 è valido ma si decodifica in dati binari, non in testo UTF-8. | Lo decodifichi con uno strumento che salva un file invece di mostrare il testo. |
| `PAGE_OUT_OF_RANGE` | 400 | L'intervallo di pagine indica una pagina che il PDF non ha. | Controlli il numero di pagine e invii un intervallo al suo interno. |
| `INVALID_PAGE_RANGE` | 400 | L'intervallo di pagine non ha una sintassi valida. | Usi numeri di pagina come `1-3,5`. |
| `CANNOT_REMOVE_ALL_PAGES` | 400 | A Remove Pages è stato chiesto di rimuovere tutte le pagine. | Mantenga almeno una pagina. |
| `NESTING_TOO_DEEP` | 400 | Il JSON o l'XML è annidato per più di 100 livelli. | Appiattisca il documento, quindi lo converta. |
| `IMAGE_UNDECODABLE` | 400 | L'immagine non può essere decodificata, oppure non è possibile leggerne le dimensioni. Il file potrebbe essere danneggiato o usare una codifica che il decoder non supporta. | Riesporti l'immagine da un'altra applicazione, oppure la converta prima in PNG o JPEG. |
| `INVALID_SETTINGS` | 400 | Un'impostazione è fuori intervallo o non è adatta a questo file: un ritaglio fuori dall'immagine, un ridimensionamento a zero, un fotogramma GIF che l'animazione non ha, una specifica di foto tessera che non esiste. Il testo di `error` indica l'impostazione. | Corregga l'impostazione indicata in `error`, quindi riprovi. |
| `CHART_DATA_INVALID` | 400 | Chart Maker non è riuscito a leggere i dati del grafico dal file: il CSV o il JSON non viene analizzato, non ha colonne numeriche, ha più righe del limite di punti dati del server oppure contiene un valore negativo. Il testo di `error` indica quale. | Invii un CSV o un JSON con un numero di righe entro il limite, ciascuna con un'etichetta e un numero maggiore o uguale a zero. |
| `NO_FACE_DETECTED` | 400 | Passport Photo non ha trovato alcun volto nell'immagine. | Invii una foto nitida, frontale e ben illuminata. |
| `TARGET_SIZE_UNREACHABLE` | 400 | La compressione, o il limite di dimensione di una foto tessera, non riesce a portare il file sotto la dimensione richiesta, nemmeno riducendone la scala. | Richieda una dimensione di destinazione maggiore, oppure ritagli prima l'immagine. |
| `TOO_MANY_PAGES` | 400 | All'OCR sono state richieste più pagine di quante ne elabori in un solo job. | Selezioni meno pagine con l'intervallo di pagine. |
| `OCR_OUTPUT_TOO_LARGE` | 500 | L'OCR su un TIFF multipagina ha letto più di 1.000.000 di byte di testo tra le sue pagine, più di quanto un singolo risultato possa memorizzare. | Divida il TIFF in file più piccoli ed esegua l'OCR su ciascuno. |
| `OCR_QUEUE_FAILED` | 503 | Il server non è riuscito ad aggiungere il lavoro OCR alla sua coda, di solito perché Redis o il servizio di coda non è raggiungibile. | Riprova tra poco. Se il problema persiste, verifica che Redis sia in esecuzione e raggiungibile. |
| `METADATA_DAMAGED` | 400 | Edit Metadata ha trovato danneggiati i dati EXIF esistenti dell'immagine, quindi non può riscriverli in sicurezza. | Rimuova prima i metadati con Remove Image Metadata, quindi li modifichi. |
| `REMOTE_RESOURCES_DISABLED` | 400 | La conversione da HTML o Markdown a PDF ha trovato un riferimento a un'immagine, un foglio di stile o un font in rete, che il server non recupera. | Incorpori la risorsa nel file (ad esempio come URI `data:`), quindi riprovi. |

## PDF Editor {#pdf-editor-codes}

Questi codici provengono dalle route edit-pdf sotto `/api/v1/tools/pdf/edit-pdf`.

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `SESSION_NOT_FOUND` | 404 | La sessione di modifica non esiste, è scaduta o appartiene a un altro utente. | Riapra il PDF per avviare una nuova sessione. |
| `SESSION_LIMIT` | 429 | Ha già raggiunto il numero massimo di sessioni dell'editor aperte. | Chiuda una sessione con `DELETE /session/:id`, quindi riprovi. |
| `NO_SOURCE` | 400 | Un salvataggio senza sessione non conteneva alcun file PDF. | Invii il PDF come parte `file`, oppure passi un `sessionId`. |
| `INVALID_RANGE` | 400 | L'intervallo di pagine `from` e `to` di una richiesta inspect non è valido. Il campo `details` ne indica il motivo. | Invii un intervallo interno al documento, al massimo 20 pagine alla volta. |
| `INVALID_OPS` | 400 | Il documento di modifica manca o non corrisponde allo schema. Il campo `details` indica il problema. | Invii un documento di modifica conforme allo schema. |
| `OPS_TOO_LARGE` | 413 | Il documento di modifica supera il limite di dimensione (`PDF_EDITOR_MAX_OPS_MB`). | Invii meno modifiche, oppure chieda a un amministratore di alzare il limite. |
| `OPS_MISSING` | 400 | Il documento di modifica salvato per questo salvataggio è stato rimosso prima dell'esecuzione del job. | Rifaccia le modifiche e salvi. |
| `TOO_MANY_OBJECTS` | 400 | La modifica contiene più oggetti di quanti il server ne consenta. | Divida il lavoro in più salvataggi, oppure chieda a un amministratore di alzare il limite. |
| `ASSET_KIND_REQUIRED` | 400 | Un caricamento di risorsa ha inviato il file prima del campo `kind`. | Invii `kind` prima della parte file. |
| `INVALID_ASSET_KIND` | 400 | `kind` non è uno dei tipi di risorsa accettati. | Usi un tipo indicato nel testo di `error`. |
| `INVALID_ASSET` | 400 | La risorsa caricata è vuota, non è un'immagine PNG o JPEG valida, oppure è un certificato che non è un file `.p12` o `.pfx`. | Carichi un file valido del tipo corretto. |
| `ASSET_TOO_LARGE` | 413 | Un file di certificato supera i 100 KB. | Carichi un file `.p12` o `.pfx` più piccolo. |
| `TOO_MANY_ASSETS` | 413 | La sessione contiene già il numero massimo di file caricati. | Avvii una nuova sessione, oppure rimuova le risorse che non servono più. |
| `ASSET_MISSING` | 400 | Le modifiche usano un file caricato che non è in questa sessione, oppure che è stato rimosso prima dell'esecuzione del job. | Carichi di nuovo il file, quindi salvi. |
| `ASSET_NOT_FOUND` | 404 | Il PDF inserito che ha chiesto di ispezionare non è in questa sessione. | Lo carichi di nuovo con `POST /session/:id/assets`, quindi riprovi. |

## File {#file-codes}

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `STORAGE_QUOTA_EXCEEDED` | 413 | Il salvataggio in File o il ripristino di un file eliminato supererebbe la quota di archiviazione dell'utente. | Elimini dei file, oppure chieda più spazio a un amministratore. |
| `INVALID_STORED_NAME` | 400 | Il server ha rifiutato il nome di un file memorizzato. | Carichi di nuovo il file. |

## Origini remote {#remote-source-codes}

Le route `/api/v1/remote-sources` sfogliano un archivio Nextcloud, WebDAV o S3 configurato da un amministratore e ne scaricano un file. Un file oltre `MAX_UPLOAD_SIZE_MB` restituisce `PAYLOAD_TOO_LARGE` con stato 413. Sfogliare un'origine S3 su un'istanza senza la funzione di licenza `s3_storage` restituisce `ENTERPRISE_REQUIRED`.

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `INVALID_REMOTE_PATH` | 400 | Il percorso non è un semplice percorso relativo sotto l'origine, ad esempio perché contiene `..`, una barra rovesciata o un carattere di controllo, oppure indica un file dove era attesa una cartella. Anche il cursore di paginazione può essere malformato. | Invia un percorso preso da una risposta di esplorazione, senza modificarlo. |
| `REMOTE_NOT_FOUND` | 404 | L'origine non è configurata su questa istanza, oppure la cartella o il file non esiste. | Elenca di nuovo le origini, poi sfoglia di nuovo fino al file. |
| `REMOTE_UPSTREAM_ERROR` | 502 | L'archivio remoto ha rifiutato la richiesta, respinto le credenziali configurate, reindirizzato fuori dalla cartella configurata o inviato un elenco che il server non riesce a leggere. | Riprova. Se continua a fallire, un amministratore controlla l'URL dell'origine e le credenziali nell'ambiente del server. |
| `REMOTE_UPSTREAM_TIMEOUT` | 504 | L'archivio remoto non ha risposto in tempo. | Riprova dopo una breve attesa. |

## Archiviazione {#storage-codes}

Una route di uno strumento o di caricamento risponde 503 quando il server non riesce a memorizzare il caricamento o il risultato. `code` indica la condizione di archiviazione. Una 503 può anche riportare `ENGINE_UNAVAILABLE`, elencato in [Funzionalità e bundle AI](#feature-codes).

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `workspace-cap` | 503 | I caricamenti e i risultati memorizzati hanno raggiunto `MAX_WORKSPACE_SIZE_GB`. Contano sul limite finché non scadono dopo `FILE_MAX_AGE_HOURS`, quindi concludere un job non restituisce lo spazio. | Elimini i file memorizzati, oppure chieda a un amministratore di aumentare `MAX_WORKSPACE_SIZE_GB`. Il valore `0` rimuove il limite. |
| `disk-free-floor` | 503 | Il disco del server ha meno spazio libero della sua soglia, quindi rifiuta le nuove scritture prima di tentarle. | Liberi spazio sul volume di archiviazione del server, poi riprovi. |
| `storage-full` | 503 | La scrittura locale non è riuscita perché l'archiviazione ha segnalato che è piena: `ENOSPC` o `EDQUOT`. | Liberi spazio sul volume di archiviazione del server, poi riprovi. |
| `storage-not-writable` | 503 | La scrittura locale non è riuscita perché l'archiviazione è di sola lettura o il server non può scrivervi: `EROFS`, `EACCES` o `EPERM`. | Chieda a un amministratore di correggere il mount o i permessi del volume, poi riprovi. |
| `storage-write-failed` | 503 | Un'altra scrittura locale non è riuscita, ad esempio per un timeout o per un errore che non rientra nelle condizioni sopra. | Riprovi. Se continua a fallire, un amministratore controlla il volume di archiviazione. |
| `storage-unavailable` | 503 | Il servizio di archiviazione non è raggiungibile. Il filesystem locale ha restituito un errore di I/O, oppure l'endpoint S3 non ha risposto. | Riprovi dopo una breve attesa. Se continua a fallire, un amministratore controlla l'endpoint e le credenziali S3. |

## Pipeline e batch {#pipeline-codes}

Le richieste di pipeline e batch restituiscono i codici delle funzionalità indicati sopra per ogni passaggio che richiede un bundle. Un ID di job già in uso restituisce `CONFLICT` con stato 409. Invii un nuovo ID di job.

Un batch che termina ma non trova uno dei suoi file elaborati al momento della creazione dell'archivio fa fallire il job di finalizzazione e non viene prodotto alcun ZIP.

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `batch-output-missing` | 500 | Un file elaborato è scomparso prima che il batch fosse confezionato, di solito perché è stato eliminato mentre il batch era ancora in esecuzione. | Esegui di nuovo il batch. |

## Impostazioni {#settings-codes}

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `UNKNOWN_SETTING` | 400 | La chiave non è un'impostazione nota. | Controlli il nome della chiave. |
| `READONLY_SETTING` | 400 | L'impostazione non può essere modificata tramite l'API. | La modifichi tramite l'ambiente o l'interfaccia di amministrazione. |
| `DEPENDENCY_VALIDATION_FAILED` | 400 | Il nuovo valore è in conflitto con altre impostazioni. Il corpo indica l'impostazione in `setting` ed elenca i problemi in `validationErrors`. | Corregga le impostazioni elencate, quindi riprovi. |
| `SETTING_DECRYPTION_FAILED` | 500 | Un'impostazione memorizzata non può essere decifrata. | Intervento dell'operatore, come per `DECRYPTION_FAILED`. |

Per `VALIDATION_ERROR` su un'impostazione, `details` contiene i problemi dello schema.

## Enterprise {#enterprise-codes}

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `FEATURE_NOT_LICENSED` | 403 | L'impostazione o il criterio richiede una licenza enterprise, ad esempio l'applicazione obbligatoria di SSO o il criterio MFA. | Usi un'istanza con licenza, oppure lasci l'impostazione disattivata. |
| `ENTERPRISE_REQUIRED` | 403 | L'endpoint richiede una funzione di licenza enterprise per cui questa istanza non è licenziata. Il messaggio in `error` indica quale. | Attiva la funzione su un'istanza con licenza oppure usa un endpoint coperto dalla tua licenza. |
| `IP_NOT_ALLOWED` | 403 | L'indirizzo IP della richiesta non è nella allowlist. | Si connetta da una rete consentita. |
| `INVALID_CIDR` | 400 | Una voce della allowlist non è un CIDR valido. Il messaggio elenca le voci errate. | Corregga le voci e salvi di nuovo. |
| `SELF_LOCKOUT` | 400 | Il salvataggio della allowlist bloccherebbe l'IP attuale del chiamante. | Aggiunga prima il suo IP attuale all'elenco. |

Le route di eliminazione GDPR restituiscono un semplice `CONFLICT` con stato 409 quando un utente o un team è sotto blocco legale.

## App desktop {#desktop-codes}

Solo il runtime dell'app desktop genera questi codici. Serve la propria finestra, quindi qualsiasi altro client ne riceve uno per tutto tranne che per i controlli di integrità.

| `code` | Stato | Significato | Cosa fare |
|--------|--------|---------|------------|
| `DESKTOP_HOST_REJECTED` | 403 | L'header `Host` non è l'origine della finestra stessa, cioè `127.0.0.1` o `localhost` sulla porta dell'app. Una pagina di DNS rebinding riceve questo codice. | Usa la finestra dell'app. |
| `DESKTOP_TOKEN_REQUIRED` | 401 | La richiesta non ha il cookie di sessione per questo avvio. Ogni avvio ha un token nuovo, quindi fallisce anche un cookie di un avvio precedente. | Usa la finestra dell'app, che effettua di nuovo l'accesso a ogni avvio. |
| `DESKTOP_TOKEN_INVALID` | 403 | Il link di accesso della finestra conteneva un token errato o mancante. | Riavvia l'app. |

## Codici che i client non ricevono {#internal-codes}

Questi codici esistono nel sorgente del server per log, telemetria o per gli errori propri di Fastify. Un client non li riceve in un corpo di risposta o in una riga di job, quindi non scriva logica del client basata su di essi.

| `code` | Dove finisce |
|--------|---------------|
| `ALERT_DECRYPTION_FAILED` | Segnalato al tracciamento degli errori dal valutatore degli alert. L'header di autenticazione di un webhook di alert non può essere decifrato. |
| `SIEM_DECRYPTION_FAILED` | Segnalato al tracciamento degli errori dall'inoltro SIEM. L'header di autenticazione del SIEM non può essere decifrato. |
| `WEBHOOK_DECRYPTION_FAILED` | Segnalato al tracciamento degli errori. La richiesta che ha incontrato lo stesso errore risponde con `DECRYPTION_FAILED`. |
| `STAGED_DISCARD_FAILED` | Segnalato al tracciamento degli errori quando un upload in staging non può essere rimosso. |
| `RETENTION_DEADLINE_BACKFILLED` | Segnalato al tracciamento degli errori dalla pulizia TTL dell'archiviazione quando compila la scadenza di conservazione del team mancante per un job concluso. I file del job seguono poi la conservazione del team. |
| `USERNAME_RACE_EXHAUSTED` | Generato quando la creazione automatica SSO perde la competizione sul nome utente a ogni tentativo. La pagina di accesso mostra invece un errore. |
| `ERR_OUT_OF_RANGE` | Generato dal lettore dell'object storage per un intervallo di byte non valido. |
| `ETIMEDOUT` | Impostato sull'errore di timeout di un'esportazione GDPR. L'esportazione fallisce e può essere richiesta di nuovo. |
| `FST_REQ_FILE_TOO_LARGE` | Il codice di Fastify per un upload oltre il limite. I client ricevono un 413 con `PAYLOAD_TOO_LARGE`, oppure il messaggio 413 proprio della route. |
| `TARGET_SIZE_EXCEEDED` | Generato quando una compressione con dimensione di destinazione non raggiunge l'obiettivo. L'errore non ha stato né codice, quindi i client ricevono un errore generico. |
| `OCR_CACHE_PERMISSIONS` | Segnalato al tracciamento degli errori come guasto operativo quando il volume dati AI lascia la cache del runtime OCR scrivibile da tutti. Il job di installazione fallisce con un messaggio che indica il problema di archiviazione. |
| `OCR_RUNTIME_UNREACHABLE` | Segnalato al tracciamento degli errori come guasto operativo quando il server non ha mai raggiunto huggingface.co per scaricare il runtime OCR. Il job di installazione fallisce con un messaggio sull'accesso alla rete, `HTTPS_PROXY`, `HF_ENDPOINT` e l'importazione offline. |
