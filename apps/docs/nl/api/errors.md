---
title: "Foutcodes"
description: "De structuur van de foutbody, de stabiele codes en wat u bij elke code kunt doen."
i18n_source_hash: e2f577a43708
i18n_provenance: machine
i18n_output_hash: 15ba803b2033
i18n_hash_version: 2
---

# Foutcodes {#error-codes}

Elk JSON-foutantwoord heeft dezelfde structuur:

```json
{
  "error": "Job not found",
  "code": "NOT_FOUND",
  "requestId": "req-42"
}
```

| Veld | Altijd aanwezig | Betekenis |
|-------|----------------|---------|
| `error` | Ja | Een leesbaar bericht. Veilig om aan gebruikers te tonen. Parseer het niet. |
| `code` | Ja | Een stabiele, machineleesbare code. Vertak hierop. |
| `requestId` | Ja | De ID van de server voor dit verzoek. Vermeld die wanneer u een probleem meldt; hij komt overeen met het serverlogboek. |
| `details` | Soms | Meer context bij sommige 4xx-fouten, zoals het validatiebericht. |

Berichten kunnen tussen releases veranderen. Codes niet, dus schrijf clientlogica op basis van `code`.

## Codes op basis van de HTTP-status {#status-codes}

Wanneer een route geen eigen code instelt, leidt de server er een af uit de status:

| HTTP-status | `code` |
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

Elke andere 4xx valt terug op `BAD_REQUEST` en elke andere 5xx op `INTERNAL_ERROR`.

Een route kan een specifiekere code instellen, en dan bevat het antwoord die code. Een tool die niet kan draaien omdat de AI-bundel ontbreekt, geeft bijvoorbeeld een functiespecifieke code terug. Die codes worden beschreven bij de functie die ze geeft.

## Authenticatie en toegang {#auth-codes}

| `code` | Status | Wat te doen |
|--------|--------|------------|
| `AUTH_REQUIRED` | 401 | Stuur `Authorization: Bearer <token>` mee met een sessietoken of een API-sleutel (`si_...`). |
| `FORBIDDEN` | 403 | De inloggegevens zijn geldig, maar de machtiging ontbreekt. Vraag een beheerder om de machtiging. |
| `MUST_CHANGE_PASSWORD` | 403 | Het account moet zijn wachtwoord wijzigen voordat het andere endpoints kan aanroepen. Roep `POST /api/auth/change-password` aan met het sessietoken en probeer het daarna opnieuw. |
| `USER_DISABLED` | 403 | Het account is uitgeschakeld. Een beheerder moet het opnieuw inschakelen. |
| `LOGIN_THROTTLED` | 429 | Te veel mislukte inlogpogingen. Wacht voordat u het opnieuw probeert. |
| `VALIDATION_ERROR` | 400 | De body of parameters van het verzoek hebben de validatie niet doorstaan. `details` benoemt het probleem. |

Het beheerdersaccount van de eerste start is `admin` met het wachtwoord `admin`, tenzij `DEFAULT_USERNAME` of `DEFAULT_PASSWORD` dit heeft gewijzigd. Tenzij `SKIP_MUST_CHANGE_PASSWORD` is ingesteld, krijgt dat account bij elke aanroep `MUST_CHANGE_PASSWORD` totdat het wachtwoord is gewijzigd.

## Taken {#job-codes}

Een taak die mislukt, meldt de reden op de taak zelf, niet in de HTTP-fout. Lees `error.code` en `error.message` uit `GET /api/v1/jobs/{jobId}`. Zie [Voortgang volgen](/nl/api/rest#progress-tracking).

Een mislukte taak bewaart `error.code` en `error.httpStatus` wanneer de worker de fout heeft veroorzaakt: een invoerfout van de tool (400), een verdwenen invoer (`INPUT_MISSING`, 410), een verwerkingstime-out (`PROCESSING_TIMEOUT`, 422), een geweigerde opgeslagen bestandsnaam (`INVALID_STORED_NAME`, 400) of een serverfout (5xx). De route die op de taak wacht, antwoordt ook met die status en code. Andere fouten bevatten alleen het bericht, en de route antwoordt met `422 Processing failed`.

::: info Upgradenota
Vóór deze wijziging bewaarde een worker die op een 4xx-fout mislukte alleen het bericht, waardoor `INPUT_MISSING`, `PROCESSING_TIMEOUT` en `INVALID_STORED_NAME` allemaal terugkwamen als `422 Processing failed` zonder `code`. Vertak op `code`, niet op de status: de vastgelegde status wordt nu doorgegeven, en de code daarmee.
:::

| `code` | Betekenis | Wat te doen |
|--------|--------|------------|
| `CANCELED` | De taak is door een gebruiker geannuleerd. Dit is geen HTTP-status. Voortgangsgebeurtenissen bevatten `phase: failed` met deze code. | Behandel het als een annulering door de gebruiker. Probeer het niet automatisch opnieuw. |
| `INPUT_MISSING` | De invoer is verwijderd voordat de taak werd uitgevoerd. | Upload het bestand opnieuw. |
| `ENGINE_UNAVAILABLE` | Een vereiste engine kon op de server niet starten. | Probeer het opnieuw nadat een beheerder de installatie heeft hersteld. |
| `JOB_STALLED` | Wordt niet aan clients teruggegeven; het labelt de foutmelding van de server. De worker verloor de vergrendeling van de taak vaker dan de wachtrij toestaat, meestal doordat de server opnieuw is gestart of zonder geheugen of CPU kwam te zitten. De taak mislukt met een bericht dat hij is onderbroken. | Probeer het opnieuw. Als het blijft gebeuren, geef de server dan meer geheugen of verlaag `CONCURRENT_JOBS`. |

## Authenticatie en MFA {#mfa-codes}

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `MFA_ENROLLMENT_REQUIRED` | 403 | Het MFA-beleid vereist inschrijving en deze instantie kan de gebruiker niet inschrijven (geen enterprise-licentie). Instanties met een licentie geven 200 terug met `requiresMfaEnrollment: true` en leiden de gebruiker in plaats daarvan door de inschrijving. | Probeer het niet opnieuw. Een beheerder moet het beleid wijzigen of de offline herstel-CLI gebruiken. |
| `MFA_POLICY_UNAVAILABLE` | 503 | De server kon het MFA-beleid tijdens het inloggen niet lezen. | Probeer het inloggen zo meteen opnieuw. |
| `INVALID_CODE` | 401 | De TOTP- of herstelcode is onjuist. | Vraag de gebruiker om een nieuwe code en probeer het opnieuw. Herhaalde mislukkingen eindigen in `MFA_ATTEMPTS_EXHAUSTED`. |
| `MFA_ATTEMPTS_EXHAUSTED` | 401 | Te veel onjuiste codes. De uitdaging wordt verworpen. | Begin het inloggen opnieuw om een nieuwe uitdaging te krijgen. |
| `MFA_EXPIRED` | 401 | De MFA- of inschrijvingsuitdaging is verlopen of komt niet overeen. | Begin het inloggen opnieuw. |
| `MFA_NOT_CONFIGURED` | 401 | Het account heeft geen TOTP-geheim, dus een code kan niet worden gecontroleerd. | Schrijf MFA in voordat u met een code inlogt. |
| `MFA_ALREADY_ENABLED` | 409 | MFA is al actief op het account. | Schrijf niet opnieuw in. |
| `NO_PHOTOS_FOUND` | 400 | Er zijn geen losse foto's op de pagina gedetecteerd. | Verlaag de achtergronddrempel of de minimale fotogrootte en probeer het opnieuw. |
| `NO_PENDING_ENROLLMENT` | 400 | Er kwam een inschrijvingsbevestiging binnen zonder lopende inschrijving. | Roep eerst het inschrijvings-endpoint aan. |
| `MFA_NOT_ENABLED` | 400 | De actie vereist dat MFA aan staat, en voor deze gebruiker staat het uit. | Sla de actie over, of schakel eerst MFA in. |
| `MFA_DECRYPTION_FAILED` | 500 | Het opgeslagen TOTP-geheim kan niet worden ontsleuteld. | Actie voor de beheerder. Meestal betekent dit dat de versleutelingssleutel is gewijzigd. Controleer `DATA_ENCRYPTION_KEY` en `DATA_ENCRYPTION_KEY_PREVIOUS`. |
| `DECRYPTION_FAILED` | 500 | Een opgeslagen waarde (een instelling, een auth-header van een webhook of een TOTP-geheim) kan niet worden ontsleuteld. | Actie voor de beheerder, zoals hierboven. Probeer het niet opnieuw. |
| `IDLE_TIMEOUT` | 401 | De sessie is verlopen na een periode van inactiviteit. | Log opnieuw in. |
| `INVALID_PASSWORD` | 401 | Het huidige wachtwoord is onjuist bij een wachtwoordwijziging. | Vraag de gebruiker om het huidige wachtwoord. |
| `PASSWORD_CHANGED` | 409 | Het wachtwoord is in een andere sessie gewijzigd, of een beheerder heeft het opnieuw ingesteld, terwijl dit verzoek liep. | Log opnieuw in. |
| `OIDC_NO_PASSWORD` | 400 | Er is een wachtwoordwijziging of reset aangevraagd voor een account dat via SSO is aangemaakt. | Verwijs de gebruiker naar de identiteitsprovider. |

## OIDC {#oidc-codes}

OIDC-fouten tijdens het inloggen geven geen JSON-body terug. De inlogroute stuurt door naar de inlogpagina met een algemene reden, en het auditlogboek legt de code vast. De uitlogroute beëindigt de lokale sessie nog steeds wanneer de identiteitsprovider niet bereikbaar is.

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `OIDC_ISSUER_SCHEME_MISMATCH` | Geen (doorverwijzing) | De issuer-URL is `http`, maar `EXTERNAL_URL` is `https`, dus de client weigert discovery. | Beheerder: bied de issuer aan via `https`, of draai de instantie via `http`. |
| `OIDC_DISCOVERY_TIMEOUT` | Geen (doorverwijzing) | Discovery van de issuer liep op een time-out. | Controleer of de server de issuer kan bereiken en probeer het opnieuw. |
| `OIDC_DISCOVERY_FAILED` | Geen (doorverwijzing) | Discovery is om een andere reden mislukt. | Controleer de issuer-URL en de uitgaande toegang van de server. |
| `OIDC_END_SESSION_INVALID` | Geen (uitloggen gaat door) | De `end_session_endpoint` van de identiteitsprovider is geen geldige URL. De lokale sessie wordt toch gewist. | Beheerder: corrigeer de metadata van de provider. |
| `OIDC_END_SESSION_SCHEME` | Geen (uitloggen gaat door) | De `end_session_endpoint` gebruikt een schema dat de server niet toestaat. De lokale sessie wordt toch gewist. | Beheerder: corrigeer de metadata van de provider. |

## SAML {#saml-codes}

SAML-fouten stellen geen `code` in. Een mislukte assertion stuurt door naar de inlogpagina met `saml_auth_failed`, en de auditgebeurtenis `SAML_LOGIN_FAILED` legt de reden vast.

## SCIM {#scim-codes}

SCIM-routes antwoorden met de RFC 7644-foutenvelop (`schemas`, `detail`, `status` en soms `scimType`). De meeste fouten zetten geen `code`; een licentieweigering voegt `ENTERPRISE_REQUIRED` toe. Vertak op de HTTP-status en, indien aanwezig, op `code`.

## Teams, rollen en gebruikers {#team-role-codes}

Dubbele team- of rolnamen geven de algemene `CONFLICT` terug, en een ontbrekend team of een ontbrekende rol geeft `NOT_FOUND` terug.

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `ESCALATION_DENIED` | 403 | De rol van de aanroeper staat de wijziging niet toe. Het doel staat boven de bevoegdheid van de aanroeper, de rol is ingebouwd, of het verzoek verleent machtigingen die de aanroeper niet heeft. | Probeer het niet opnieuw. Vraag een gebruiker met meer bevoegdheden. |
| `UNKNOWN_ROLE` | 400 | De rol-ID komt niet overeen met een bestaande rol. | Corrigeer de rol-ID. Toon de rollen om hem te vinden. |
| `UNKNOWN_TEAM` | 400 | De team-ID komt niet overeen met een bestaand team. | Corrigeer de team-ID. |
| `SELF_DEMOTE` | 400 | Een beheerder probeerde zijn eigen beheerdersrol te verwijderen. | Laat een andere beheerder de wijziging doorvoeren. |
| `SELF_DELETE` | 400 | Een beheerder probeerde zijn eigen account te verwijderen. | Laat een andere beheerder het verwijderen. |
| `LAST_ADMIN` | 400 op gebruikersroutes, 409 op GDPR-wisroutes | De wijziging zou geen beheerder overlaten, of een team wissen dat alle beheerders bevat. | Maak eerst een andere gebruiker beheerder. |
| `USER_LIMIT_REACHED` | 403 | De instantie zit op de limiet van `MAX_USERS`. | Verwijder een gebruiker, of verhoog `MAX_USERS`. |

## Geplande pipelines {#schedule-codes}

De routes onder `/api/v1/schedules` gebruiken deze codes. Mappaden zijn relatief ten opzichte van de `WATCH_FOLDERS_ROOT` van de beheerder.

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `WATCH_FOLDERS_DISABLED` | 409 | De server heeft geen `WATCH_FOLDERS_ROOT`, dus schema's kunnen niet worden aangemaakt, bewerkt of uitgevoerd. Weergeven en pauzeren werken nog wel. | Vraag een beheerder om `WATCH_FOLDERS_ROOT` in te stellen en opnieuw op te starten. |
| `INVALID_CRON` | 400 | De cron-expressie heeft geen vijf geldige velden of noemt een datum die nooit voorkomt. | Gebruik `minute hour day-of-month month day-of-week`, bijvoorbeeld `0 2 * * *`. |
| `INVALID_TIMEZONE` | 400 | De tijdzone is geen IANA-naam. | Gebruik een naam zoals `Europe/Berlin`, of `UTC`. |
| `INVALID_WATCH_FOLDER` | 400 | Een map is leeg, absoluut, verborgen, bevat `..` of is geen map. | Stuur een gewoon relatief pad zoals `incoming`. |
| `WATCH_FOLDERS_OVERLAP` | 400 | De invoer- en uitvoermap zijn dezelfde, of de ene staat in de andere. | Kies twee aparte mappen. |
| `WATCH_FOLDER_ESCAPE` | 400 | Een map verwijst naar een locatie buiten `WATCH_FOLDERS_ROOT`. | Houd de mappen binnen de root. |
| `WATCH_FOLDER_SYMLINK` | 400 | Een map, of `.processed`, is een symlink. | Gebruik een echte map. |
| `WATCH_FOLDER_NOT_FOUND` | 400 | Een map bestaat niet en kon niet worden aangemaakt. | Controleer het pad en de rechten op de root. |
| `WATCH_FOLDERS_UNAVAILABLE` | 503 | `WATCH_FOLDERS_ROOT` kan niet worden aangemaakt, bestaat niet of is geen map. | Vraag een beheerder om het pad en de rechten van de root te herstellen. |
| `SCHEDULE_RUNNING` | 409 | Er loopt al een uitvoering van dit schema. | Wacht tot die klaar is en voer het dan opnieuw uit. |
| `LIMIT_REACHED` | 400 | De gebruiker heeft al het maximale aantal schema's. | Verwijder er een die je niet meer gebruikt. |

## Functies en AI-bundels {#feature-codes}

Tools, batchruns en pipelines die een optionele AI-bundel nodig hebben, gebruiken deze codes.

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `FEATURE_NOT_INSTALLED` | 409, of 400 vanuit de gezichtsmodus van Smart Crop | De tool, of een stap van een pipeline of batch, heeft een bundel nodig die niet is geïnstalleerd. De body bevat `feature` (de bundel-ID) en `featureName`. | Installeer de bundel in Instellingen en probeer het opnieuw. |
| `FEATURE_CPU_UNSUPPORTED` | 409 | Een installatie of offline import is geweigerd omdat de x86-64-bibliotheken van de bundel AVX nodig hebben en de CPU van deze server dat niet heeft. Er is niets gedownload of geïnstalleerd. De body bevat `feature` (de bundel-ID) en `reason` (`cpu-no-avx`). `GET /api/v1/features` meldt dezelfde bundel met `compatibility: "incompatible"` en `compatibilityReason: "cpu-no-avx"`. | Draai SnapOtter op een CPU met AVX, of op arm64. Andere bundels worden nog steeds geïnstalleerd. |
| `FEATURE_INSTALL_BUSY` | 409 | Een annulering is geweigerd omdat het installatieprogramma de gedeelde AI-omgeving beschrijft en stoppen op dat moment elke geïnstalleerde AI-tool zou breken. | Wacht tot de installatie klaar is en verwijder de bundel daarna als je hem niet wilt. |
| `install-lock-perms` | 503 | Het vergrendelingsbestand van de AI-installatie op het datavolume is eigendom van een andere gebruiker en is voor iedereen toegankelijk, dus de installer neemt de vergrendeling niet over. | Een beheerder corrigeert het eigendom van het datavolume zodat `PUID` en `PGID` overeenkomen met de app-gebruiker, of verwijdert `<data>/ai/install.flock`, en probeert het daarna opnieuw. |
| `FEATURE_INCOMPATIBLE` | 501, of 400 wanneer Fast OCR een taal krijgt die hij niet kan lezen | De geïnstalleerde functie kan de gevraagde kwaliteit of taal niet aan. | Wijzig de instelling, of installeer een bundel die dit ondersteunt. |
| `ENGINE_UNAVAILABLE` | 503 | Een vereiste engine kon niet starten, of een OCR-runtime is verwijderd nadat het verzoek was gevalideerd. | Probeer het opnieuw nadat een beheerder de functie heeft hersteld of opnieuw geïnstalleerd. |
| `BROWSER_NOT_AVAILABLE` | 503 | Chromium is niet geïnstalleerd, dus HTML naar afbeelding kan niet draaien. | Vraag een beheerder de browser te installeren. |
| `BROWSER_CRASHED` | 503 | De screenshotbrowser is tijdens het renderen gecrasht. | Probeer het verzoek opnieuw. |

## Tools {#tool-codes}

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `INPUT_MISSING` | 410 | De geüploade invoer is verwijderd voordat de taak werd uitgevoerd. | Upload het bestand opnieuw en dien de taak in. |
| `ANALYSIS_EXPIRED` | 410 | De analyse van de pasfoto is verlopen vóór het genereren. | Analyseer de foto opnieuw en genereer daarna. |
| `BACKGROUND_REMOVAL_EXPIRED` | 410 | Het resultaat van de achtergrondverwijdering is verlopen vóór de vervolgstap. | Verwijder de achtergrond opnieuw. |
| `NOT_ANIMATED` | 400 | Remove GIF Background kreeg een stilstaande afbeelding. | Gebruik Remove Background voor stilstaande afbeeldingen. |
| `TOO_MANY_FRAMES` | 400 | De animatie heeft meer frames dan de server toestaat (`GIF_BG_MAX_FRAMES`). | Stuur een kortere animatie, of vraag een beheerder de limiet te verhogen. |
| `TOO_MANY_PIXELS` | 400 | Het canvas van de animatie maal het aantal frames overschrijdt de limiet van de server: 268.402.689 pixels (16383 x 16383) voor Remove GIF Background, of de GIF-werklastlimiet voor andere geanimeerde tools. | Stuur minder frames of een kleinere animatie. |
| `MULTI_FRAME_UNSUPPORTED` | 400 | Een AI-afbeeldingstool kreeg een TIFF met meerdere pagina's of een geanimeerde GIF of WebP, en het uitvoerformaat zou elk frame behouden. Deze tools draaien hun model op één afbeelding tegelijk. | Splits het bestand in aparte afbeeldingen. Heeft de tool een instelling voor het uitvoerformaat, dan verwerkt een stilstaand formaat zoals PNG alleen het eerste frame. |
| `IMAGE_TOO_LARGE` | 400 | De afbeelding heeft meer pixels dan de decoder accepteert. | Stuur een kleinere afbeelding. |
| `SVG_TOO_COMPLEX` | 400 | De SVG is niet binnen `JOB_TIMEOUT_FAST_S` klaar met rasteriseren. Filters op vormen die `<use>` herhaalt zijn de gebruikelijke oorzaak, omdat elke kopie het filter opnieuw tekent. | Vereenvoudig de filters of herhaalde vormen, of vraag een beheerder de limiet te verhogen. |
| `RESULT_TOO_LARGE` | 400 | De instellingen zouden een afbeelding opleveren die groter is dan de encoder- of pixellimiet toestaat. | Gebruik een kleinere afbeelding of instellingen die een kleiner resultaat geven. |
| `DPI_UNSUPPORTED_FORMAT` | 400 | Afbeeldings-DPI instellen ontving een WebP-, GIF-, AVIF- of JXL-bestand, en die containers kunnen geen afdrukresolutie opslaan. | Converteer de afbeelding eerst naar PNG, JPEG of TIFF en stel daarna de DPI in. |
| `PROCESSING_TIMEOUT` | 422 | Content-aware resize overschreed de tijdslimiet van de engine voor deze afbeelding. | Probeer een kleinere afbeelding of een groter doelformaat. |
| `DOCUMENT_UNREADABLE` | 400 | LibreOffice of pandoc kon het document niet openen. Het kan beschadigd zijn, met een wachtwoord beveiligd zijn, of niet het formaat hebben dat de extensie aangeeft. | Controleer of het bestand in een office-app opent en stuur het daarna opnieuw. |
| `PDF_DAMAGED` | 400 | De pdf-engine vond een kapotte documentstructuur. | Haal het bestand door Repair PDF en probeer het opnieuw. |
| `PDF_PASSWORD_PROTECTED` | 400 | De pdf is versleuteld en deze tool kan hem niet openen. | Ontgrendel hem eerst met Unlock PDF. |
| `PASSWORD_REQUIRED` | 400 | Het Office-bestand is versleuteld en er is geen wachtwoord opgegeven. | Voer het wachtwoord in waarmee het bestand opent en probeer het opnieuw. |
| `NOT_OFFICE_PACKAGE` | 400 | Het bestand is geen geldig .xlsx-, .docx- of .pptx-pakket, of de items zijn beschadigd. | Controleer of het bestand in een Office-app opent, houd de oorspronkelijke extensie en upload het opnieuw. |
| `OFFICE_PACKAGE_TOO_LARGE` | 400 | Het Office-pakket komt boven de limiet van 512 MB uitgepakt uit. | Stuur een kleiner bestand, of verwijder ingesloten media en probeer het opnieuw. |
| `ENCRYPTION_UNSUPPORTED` | 400 | Het versleutelingsschema van dit Office-bestand wordt niet ondersteund. | Sla het opnieuw op als modern .xlsx, .docx of .pptx in een Office-app en probeer het opnieuw. |
| `NO_AUDIO_TRACK` | 400 | Het bestand heeft geen audiostream die een audiotool kan gebruiken. | Stuur een bestand met audio. |
| `MEDIA_UNDECODABLE` | 400 | ffmpeg kon de audio of video niet lezen: er zijn geen pakketten, geen codecparameters, geen `moov`-atom of gegevens die het niet kan parseren. | Controleer of het bestand in een mediaspeler afspeelt, of exporteer het opnieuw, en probeer het daarna opnieuw. |
| `UPSCALE_VIDEO_GPU_REQUIRED` | 400 | Video opschalen heeft een GPU nodig en deze server heeft er geen beschikbaar voor de AI-sidecar. | Draai SnapOtter op een host met een NVIDIA-GPU of gebruik de tool Afbeelding opschalen op losse frames. |
| `UPSCALE_VIDEO_LIMIT` | 400 | De clip overschrijdt `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` of `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`. Het bericht noemt welke. | Kort de clip in, kies 2x of vraag een beheerder de limiet te verhogen. |
| `VIDEO_FRAMES_UNREADABLE` | 400 | Video opschalen kon de framerate van de video niet lezen of geen enkel frame decoderen. | Exporteer de clip opnieuw en probeer het nog eens. |
| `SOURCE_FPS_UNKNOWN` | 400 | De framerate van de bron kon niet worden gelezen, dus een vermenigvuldiger kon niet worden bepaald. | Kies een doelframerate in plaats van een vermenigvuldiger, of exporteer de clip opnieuw met een leesbare framerate. |
| `AUDIO_DURATION_UNKNOWN` | 400 | De duur van de audio kon niet worden gelezen, dus een doeldossiergrootte kan niet worden gepland. | Gebruik in plaats daarvan de bitratemodus, of exporteer het bestand opnieuw en probeer het nog eens. |
| `AUDIO_TARGET_FORMAT_UNSUPPORTED` | 400 | Er is een doelgrootte gevraagd voor een uitvoerformaat waarvan de bestandsgrootte niet zijn bitrate volgt: Vorbis is hier VBR, en FLAC en WAV zijn verliesloos. | Kies MP3- of M4A-uitvoer, of schakel over naar de bitratemodus. |
| `AUDIO_TARGET_UNREACHABLE` | 400 | Het doel is kleiner dan de audio kan bereiken bij de laagste ondersteunde bitrate. | Kies een groter doel, of knip de clip eerst bij. |
| `ENCODED_TEXT_INVALID` | 400 | Base64 Encode / Decode kreeg invoer die geen Base64 is. Witruimte wordt genegeerd en zowel het standaardalfabet als het URL-veilige alfabet wordt geaccepteerd. | Controleer de tekst op verdwaalde tekens of een afgekapt einde. |
| `DECODED_DATA_NOT_TEXT` | 400 | De Base64 is geldig, maar decodeert naar binaire gegevens en niet naar UTF-8-tekst. | Decodeer het met een tool die een bestand opslaat in plaats van tekst te tonen. |
| `PAGE_OUT_OF_RANGE` | 400 | Het paginabereik noemt een pagina die de pdf niet heeft. | Controleer het aantal pagina's en stuur een bereik binnen dat aantal. |
| `INVALID_PAGE_RANGE` | 400 | Het paginabereik heeft geen geldige syntaxis. | Gebruik paginanummers zoals `1-3,5`. |
| `CANNOT_REMOVE_ALL_PAGES` | 400 | Remove Pages kreeg het verzoek om alle pagina's te verwijderen. | Houd minstens één pagina over. |
| `NESTING_TOO_DEEP` | 400 | De JSON of XML is meer dan 100 niveaus diep genest. | Maak het document vlak en converteer het daarna. |
| `IMAGE_UNDECODABLE` | 400 | De afbeelding kan niet worden gedecodeerd, of de afmetingen kunnen niet worden gelezen. Het bestand kan beschadigd zijn of een codering gebruiken die de decoder niet ondersteunt. | Exporteer de afbeelding opnieuw vanuit een andere app, of converteer hem eerst naar PNG of JPEG. |
| `INVALID_SETTINGS` | 400 | Een instelling valt buiten het bereik of past niet bij dit bestand: een uitsnede buiten de afbeelding, een formaatwijziging naar nul, een GIF-frame dat de animatie niet heeft, een pasfotospecificatie die niet bestaat. De tekst van `error` benoemt de instelling. | Corrigeer de instelling die in `error` wordt genoemd en probeer het opnieuw. |
| `CHART_DATA_INVALID` | 400 | Chart Maker kon geen grafiekgegevens uit het bestand lezen: de CSV of JSON kan niet worden geparsed, heeft geen numerieke kolom, heeft meer rijen dan de datapuntlimiet van de server, of heeft een negatieve waarde. De tekst van `error` zegt welke. | Stuur CSV of JSON met rijen binnen de limiet, elk met een label en een getal van nul of hoger. |
| `NO_FACE_DETECTED` | 400 | Passport Photo vond geen gezicht in de afbeelding. | Stuur een duidelijke, frontale foto met goede belichting. |
| `TARGET_SIZE_UNREACHABLE` | 400 | Compressie, of de groottelimiet van een pasfoto, kan het bestand niet onder de gevraagde grootte krijgen, zelfs niet na verkleining. | Vraag een grotere doelgrootte, of snijd de afbeelding eerst bij. |
| `TOO_MANY_PAGES` | 400 | OCR kreeg het verzoek om meer pagina's te verwerken dan in één taak mogelijk is. | Selecteer minder pagina's met het paginabereik. |
| `OCR_OUTPUT_TOO_LARGE` | 500 | OCR op een TIFF met meerdere pagina's las meer dan 1.000.000 bytes tekst over de pagina's heen, wat meer is dan één resultaat kan opslaan. | Splits de TIFF in kleinere bestanden en voer OCR op elk uit. |
| `OCR_QUEUE_FAILED` | 503 | De server kon de OCR-taak niet in de wachtrij plaatsen, meestal omdat Redis of de wachtrijdienst onbereikbaar is. | Probeer het zo opnieuw. Blijft het misgaan, controleer dan of Redis draait en bereikbaar is. |
| `METADATA_DAMAGED` | 400 | Edit Metadata vond de bestaande EXIF-gegevens van de afbeelding beschadigd, dus ze kunnen niet veilig worden herschreven. | Verwijder de metadata eerst met Remove Image Metadata en bewerk daarna. |
| `REMOTE_RESOURCES_DISABLED` | 400 | HTML of Markdown naar pdf vond een verwijzing naar een afbeelding, stylesheet of lettertype op het netwerk, die de server niet ophaalt. | Sluit de bron in het bestand in (bijvoorbeeld als `data:`-URI) en probeer het opnieuw. |

## PDF-editor {#pdf-editor-codes}

Deze komen van de edit-pdf-routes onder `/api/v1/tools/pdf/edit-pdf`.

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|-----------|-------------|
| `SESSION_NOT_FOUND` | 404 | De bewerkingssessie bestaat niet, is verlopen of hoort bij een andere gebruiker. | Open de pdf opnieuw om een nieuwe sessie te starten. |
| `SESSION_LIMIT` | 429 | U hebt al het maximale aantal open editorsessies. | Sluit een sessie met `DELETE /session/:id` en probeer het opnieuw. |
| `NO_SOURCE` | 400 | Een opslagverzoek zonder sessie bevatte geen pdf-bestand. | Stuur de pdf als onderdeel `file`, of geef een `sessionId` mee. |
| `INVALID_RANGE` | 400 | Het paginabereik `from` en `to` van een inspectieverzoek is niet geldig. Het veld `details` geeft de reden. | Stuur een bereik binnen het document, maximaal 20 pagina's per keer. |
| `INVALID_OPS` | 400 | Het bewerkingsdocument ontbreekt of komt niet overeen met het schema. Het veld `details` noemt het probleem. | Stuur een bewerkingsdocument dat het schema volgt. |
| `OPS_TOO_LARGE` | 413 | Het bewerkingsdocument is groter dan de limiet (`PDF_EDITOR_MAX_OPS_MB`). | Stuur minder bewerkingen, of vraag een beheerder de limiet te verhogen. |
| `OPS_MISSING` | 400 | Het opgeslagen bewerkingsdocument voor deze opslagactie is verwijderd voordat de taak draaide. | Maak de bewerkingen opnieuw en sla op. |
| `TOO_MANY_OBJECTS` | 400 | De bewerking bevat meer objecten dan de server toestaat. | Verdeel het werk over meerdere opslagacties, of vraag een beheerder de limiet te verhogen. |
| `ASSET_KIND_REQUIRED` | 400 | Een asset-upload stuurde het bestand vóór het veld `kind`. | Stuur `kind` vóór het bestandsonderdeel. |
| `INVALID_ASSET_KIND` | 400 | `kind` is niet een van de geaccepteerde assettypen. | Gebruik een type dat in de `error`-tekst staat. |
| `INVALID_ASSET` | 400 | De geüploade asset is leeg, is geen geldige PNG- of JPEG-afbeelding, of is een certificaat dat geen `.p12`- of `.pfx`-bestand is. | Upload een geldig bestand van het juiste type. |
| `ASSET_TOO_LARGE` | 413 | Een certificaatbestand is groter dan 100 KB. | Upload een kleiner `.p12`- of `.pfx`-bestand. |
| `TOO_MANY_ASSETS` | 413 | De sessie bevat al het maximale aantal geüploade bestanden. | Start een nieuwe sessie, of verwijder assets die u niet meer nodig hebt. |
| `ASSET_MISSING` | 400 | De bewerkingen gebruiken een geüpload bestand dat niet in deze sessie staat, of dat is verwijderd voordat de taak draaide. | Upload het bestand opnieuw en sla daarna op. |
| `ASSET_NOT_FOUND` | 404 | De ingevoegde pdf die u wilde inspecteren staat niet in deze sessie. | Upload hem opnieuw met `POST /session/:id/assets` en probeer het opnieuw. |

## Bestanden {#file-codes}

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `STORAGE_QUOTA_EXCEEDED` | 413 | Opslaan in Bestanden of een verwijderd bestand herstellen zou het opslagquotum van de gebruiker overschrijden. | Verwijder bestanden, of vraag een beheerder om meer ruimte. |
| `INVALID_STORED_NAME` | 400 | De server heeft een opgeslagen bestandsnaam afgewezen. | Upload het bestand opnieuw. |

## Externe bronnen {#remote-source-codes}

De routes onder `/api/v1/remote-sources` bladeren door een Nextcloud-, WebDAV- of S3-opslag die een beheerder heeft ingesteld en halen daaruit een bestand op. Een bestand groter dan `MAX_UPLOAD_SIZE_MB` geeft `PAYLOAD_TOO_LARGE` met status 413. Bladeren door een S3-bron op een instantie zonder de licentiefunctie `s3_storage` geeft `ENTERPRISE_REQUIRED`.

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `INVALID_REMOTE_PATH` | 400 | Het pad is geen eenvoudig relatief pad onder de bron, bijvoorbeeld omdat het `..`, een backslash of een stuurteken bevat, of een bestand noemt waar een map werd verwacht. Ook de paginatiecursor kan onjuist zijn. | Stuur een pad uit een browse-antwoord, zonder het te wijzigen. |
| `REMOTE_NOT_FOUND` | 404 | De bron is op deze instantie niet ingesteld, of de map of het bestand bestaat er niet. | Vraag de bronnen opnieuw op en blader dan opnieuw naar het bestand. |
| `REMOTE_UPSTREAM_ERROR` | 502 | De externe opslag weigerde het verzoek, wees de ingestelde inloggegevens af, verwees door buiten de ingestelde map of stuurde een lijst die de server niet kan lezen. | Probeer het opnieuw. Blijft het mislukken, dan controleert een beheerder de bron-URL en de inloggegevens in de serveromgeving. |
| `REMOTE_UPSTREAM_TIMEOUT` | 504 | De externe opslag antwoordde niet op tijd. | Probeer het na korte tijd opnieuw. |

## Opslag {#storage-codes}

Een tool- of uploadroute antwoordt 503 wanneer de server de upload of het resultaat niet kan opslaan. `code` noemt de opslagconditie. Een 503 kan ook `ENGINE_UNAVAILABLE` bevatten, vermeld onder [Functies en AI-bundels](#feature-codes).

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `workspace-cap` | 503 | Opgeslagen uploads en resultaten hebben `MAX_WORKSPACE_SIZE_GB` bereikt. Ze tellen mee voor de limiet tot ze na `FILE_MAX_AGE_HOURS` verlopen, dus een job afronden geeft de ruimte niet terug. | Verwijder opgeslagen bestanden, of vraag een beheerder om `MAX_WORKSPACE_SIZE_GB` te verhogen. De waarde `0` heft de limiet op. |
| `disk-free-floor` | 503 | De schijf van de server heeft minder vrije ruimte dan de ondergrens, dus weigert hij nieuwe schrijfacties voordat hij ze probeert. | Maak ruimte vrij op het opslagvolume van de server en probeer het opnieuw. |
| `storage-full` | 503 | De lokale schrijfactie mislukte omdat de opslag meldde dat deze vol is: `ENOSPC` of `EDQUOT`. | Maak ruimte vrij op het opslagvolume van de server en probeer het opnieuw. |
| `storage-not-writable` | 503 | De lokale schrijfactie mislukte omdat de opslag alleen-lezen is of de server er niet mag schrijven: `EROFS`, `EACCES` of `EPERM`. | Vraag een beheerder om de mount of de rechten van het volume te herstellen en probeer het opnieuw. |
| `storage-write-failed` | 503 | Een andere lokale schrijfactie mislukte, bijvoorbeeld door een time-out of een fout die geen van de bovenstaande condities is. | Probeer het opnieuw. Als het blijft mislukken, controleert een beheerder het opslagvolume. |
| `storage-unavailable` | 503 | De opslagdienst is niet bereikbaar. Het lokale bestandssysteem gaf een I/O-fout, of het S3-eindpunt antwoordde niet. | Probeer het na een korte pauze opnieuw. Als het blijft mislukken, controleert een beheerder het S3-eindpunt en de inloggegevens. |

## Pipelines en batch {#pipeline-codes}

Pipeline- en batchverzoeken geven de bovenstaande functiecodes terug voor elke stap die een bundel nodig heeft. Een taak-ID die al in gebruik is, geeft `CONFLICT` terug met status 409. Stuur een nieuwe taak-ID.

Een batch die klaar is maar bij het verpakken een van zijn verwerkte bestanden niet vindt, laat de finalize-taak mislukken, en er wordt geen ZIP gemaakt.

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `batch-output-missing` | 500 | Een verwerkt bestand was verdwenen voordat de batch werd verpakt, meestal omdat het is verwijderd terwijl de batch nog liep. | Voer de batch opnieuw uit. |

## Instellingen {#settings-codes}

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `UNKNOWN_SETTING` | 400 | De sleutel is geen bekende instelling. | Controleer de sleutelnaam. |
| `READONLY_SETTING` | 400 | De instelling kan niet via de API worden gewijzigd. | Wijzig haar via de omgeving of de beheer-UI. |
| `DEPENDENCY_VALIDATION_FAILED` | 400 | De nieuwe waarde is in strijd met andere instellingen. De body noemt de instelling in `setting` en toont de problemen in `validationErrors`. | Corrigeer de genoemde instellingen en probeer het opnieuw. |
| `SETTING_DECRYPTION_FAILED` | 500 | Een opgeslagen instelling kan niet worden ontsleuteld. | Actie voor de beheerder, zoals bij `DECRYPTION_FAILED`. |

Bij `VALIDATION_ERROR` op een instelling bevat `details` de schemaproblemen.

## Enterprise {#enterprise-codes}

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `FEATURE_NOT_LICENSED` | 403 | De instelling of het beleid vereist een enterprise-licentie, zoals SSO-afdwinging of het MFA-beleid. | Gebruik een instantie met licentie, of laat de instelling uit. |
| `ENTERPRISE_REQUIRED` | 403 | Het eindpunt vereist een enterprise-licentiefunctie waarvoor deze instantie geen licentie heeft. Het bericht in `error` noemt welke. | Schakel de functie in op een gelicentieerde instantie, of gebruik een eindpunt dat je licentie dekt. |
| `IP_NOT_ALLOWED` | 403 | Het IP-adres van het verzoek staat niet in de toegestane lijst. | Maak verbinding vanuit een toegestaan netwerk. |
| `INVALID_CIDR` | 400 | Een item in de toegestane lijst is geen geldige CIDR. Het bericht toont de ongeldige items. | Corrigeer de items en sla opnieuw op. |
| `SELF_LOCKOUT` | 400 | Het opslaan van de toegestane lijst zou het huidige IP-adres van de aanroeper blokkeren. | Voeg eerst uw huidige IP-adres aan de lijst toe. |

GDPR-wisroutes geven een gewone `CONFLICT` terug met status 409 wanneer een gebruiker of team onder juridische bewaring valt.

## Desktop-app {#desktop-codes}

Alleen de runtime van de desktop-app geeft deze codes. Die bedient zijn eigen venster, dus elke andere client krijgt er een voor alles behalve de statuscontroles.

| `code` | Status | Betekenis | Wat te doen |
|--------|--------|---------|------------|
| `DESKTOP_HOST_REJECTED` | 403 | De `Host`-header is niet de eigen oorsprong van het venster, dus `127.0.0.1` of `localhost` op de poort van de app. Een DNS-rebinding-pagina krijgt deze code. | Gebruik het venster van de app. |
| `DESKTOP_TOKEN_REQUIRED` | 401 | De aanvraag heeft geen sessiecookie voor deze start. Elke start heeft een nieuw token, dus ook een cookie van een eerdere start mislukt. | Gebruik het venster van de app, dat bij elke start opnieuw inlogt. |
| `DESKTOP_TOKEN_INVALID` | 403 | De inloglink van het venster had een onjuist of ontbrekend token. | Start de app opnieuw. |

## Codes die clients niet ontvangen {#internal-codes}

Deze codes bestaan in de serverbron voor logs, telemetrie of de eigen fouten van Fastify. Een client krijgt ze niet in een responsebody of taakrij, dus schrijf er geen clientlogica op.

| `code` | Waar het naartoe gaat |
|--------|---------------|
| `ALERT_DECRYPTION_FAILED` | Gemeld aan foutopsporing door de alertevaluator. De auth-header van een alertwebhook kan niet worden ontsleuteld. |
| `SIEM_DECRYPTION_FAILED` | Gemeld aan foutopsporing door SIEM-doorsturing. De auth-header van de SIEM kan niet worden ontsleuteld. |
| `WEBHOOK_DECRYPTION_FAILED` | Gemeld aan foutopsporing. Het verzoek dat dezelfde fout tegenkwam, antwoordt met `DECRYPTION_FAILED`. |
| `STAGED_DISCARD_FAILED` | Gemeld aan foutopsporing wanneer een gestagede upload niet kan worden verwijderd. |
| `RETENTION_DEADLINE_BACKFILLED` | Gemeld aan foutopsporing door de TTL-opruiming van de opslag wanneer die de ontbrekende bewaartermijn van het team voor een voltooide taak aanvult. De bestanden van de taak volgen dan de bewaartermijn van het team. |
| `USERNAME_RACE_EXHAUSTED` | Opgeworpen wanneer SSO-automatisch-aanmaken bij elke nieuwe poging de race om de gebruikersnaam verliest. De inlogpagina toont in plaats daarvan een fout. |
| `ERR_OUT_OF_RANGE` | Opgeworpen door de lezer van objectopslag voor een ongeldig bytebereik. |
| `ETIMEDOUT` | Gezet op de time-outfout van een GDPR-export. De export mislukt en kan opnieuw worden aangevraagd. |
| `FST_REQ_FILE_TOO_LARGE` | De code van Fastify voor een upload boven de limiet. Clients krijgen een 413 met `PAYLOAD_TOO_LARGE`, of het eigen 413-bericht van de route. |
| `TARGET_SIZE_EXCEEDED` | Opgeworpen wanneer compressie op doelgrootte het doel mist. De fout heeft geen status of code, dus clients krijgen een algemene mislukking. |
| `OCR_CACHE_PERMISSIONS` | Gemeld aan foutopsporing als operationele fout wanneer het AI-gegevensvolume de OCR-runtimecache door iedereen beschrijfbaar achterlaat. De installatietaak mislukt met een bericht dat het opslagprobleem benoemt. |
| `OCR_RUNTIME_UNREACHABLE` | Gemeld aan foutopsporing als operationele fout wanneer de server huggingface.co nooit bereikte om de OCR-runtime te downloaden. De installatietaak mislukt met een bericht over netwerktoegang, `HTTPS_PROXY`, `HF_ENDPOINT` en offline import. |
