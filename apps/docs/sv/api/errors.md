---
title: "Felkoder"
description: "Felsvarets form, de stabila koderna och vad du ska göra åt var och en."
i18n_source_hash: e2f577a43708
i18n_provenance: machine
i18n_output_hash: c40c2a651b17
i18n_hash_version: 2
---

# Felkoder {#error-codes}

Varje JSON-felsvar har samma form:

```json
{
  "error": "Job not found",
  "code": "NOT_FOUND",
  "requestId": "req-42"
}
```

| Fält | Alltid med | Betydelse |
|-------|----------------|---------|
| `error` | Ja | Ett läsbart meddelande. Säkert att visa för användare. Tolka det inte maskinellt. |
| `code` | Ja | En stabil, maskinläsbar kod. Grena på denna. |
| `requestId` | Ja | Serverns ID för denna begäran. Ange det när du rapporterar ett problem, eftersom det motsvarar serverloggen. |
| `details` | Ibland | Mer sammanhang för vissa 4xx-fel, till exempel valideringsmeddelandet. |

Meddelanden kan ändras mellan utgåvor. Koderna ändras inte, så skriv klientlogiken mot `code`.

## Koder från HTTP-statusen {#status-codes}

När en route inte anger någon egen kod härleder servern en från statusen:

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

Alla andra 4xx-fel faller tillbaka på `BAD_REQUEST`, och alla andra 5xx-fel på `INTERNAL_ERROR`.

En route kan ange en mer specifik kod, och då innehåller svaret den koden i stället. Till exempel returnerar ett verktyg som inte kan köras eftersom dess AI-paket saknas en funktionsspecifik kod. Dessa koder beskrivs tillsammans med den funktion som utlöser dem.

## Autentisering och åtkomst {#auth-codes}

| `code` | Status | Vad du ska göra |
|--------|--------|------------|
| `AUTH_REQUIRED` | 401 | Skicka `Authorization: Bearer <token>` med en sessionstoken eller en API-nyckel (`si_...`). |
| `FORBIDDEN` | 403 | Autentiseringsuppgiften är giltig men saknar behörigheten. Be en administratör om behörigheten. |
| `MUST_CHANGE_PASSWORD` | 403 | Kontot måste byta lösenord innan det kan anropa andra slutpunkter. Anropa `POST /api/auth/change-password` med sessionstoken och försök sedan igen. |
| `USER_DISABLED` | 403 | Kontot är inaktiverat. En administratör måste aktivera det igen. |
| `LOGIN_THROTTLED` | 429 | För många misslyckade inloggningsförsök. Vänta innan du försöker igen. |
| `VALIDATION_ERROR` | 400 | Begärans innehåll eller parametrar klarade inte valideringen. `details` anger problemet. |

Administratörskontot vid första körningen är `admin` med lösenordet `admin`, om inte `DEFAULT_USERNAME` eller `DEFAULT_PASSWORD` har ändrat det. Om `SKIP_MUST_CHANGE_PASSWORD` inte är satt får det kontot `MUST_CHANGE_PASSWORD` vid varje anrop tills lösenordet har bytts.

## Jobb {#job-codes}

Ett jobb som misslyckas rapporterar orsaken på själva jobbet, inte i HTTP-felet. Läs `error.code` och `error.message` från `GET /api/v1/jobs/{jobId}`. Se [Förloppsspårning](/sv/api/rest#progress-tracking).

Ett misslyckat jobb behåller `error.code` och `error.httpStatus` när workern skapade felet: ett verktygsindatafel (400), en indata som försvunnit (`INPUT_MISSING`, 410), en bearbetningstimeout (`PROCESSING_TIMEOUT`, 422), ett avvisat sparat filnamn (`INVALID_STORED_NAME`, 400) eller ett serverfel (5xx). Rutten som väntar på jobbet svarar också med den statusen och koden. Andra fel innehåller bara meddelandet, och rutten svarar `422 Processing failed`.

::: info Uppgraderingsnotis
Före den här ändringen behöll en worker som misslyckades med ett 4xx-fel bara meddelandet, så `INPUT_MISSING`, `PROCESSING_TIMEOUT` och `INVALID_STORED_NAME` kom alla tillbaka som `422 Processing failed` utan `code`. Förgrena på `code`, inte på statusen: den angivna statusen förs nu vidare, och koden med den.
:::

| `code` | Betydelse | Vad du ska göra |
|--------|--------|------------|
| `CANCELED` | Jobbet avbröts av en användare. Det är inte en HTTP-status. Förloppshändelser innehåller `phase: failed` med denna kod. | Behandla det som ett avbrott från användaren. Försök inte igen automatiskt. |
| `INPUT_MISSING` | Indata togs bort innan jobbet kördes. | Ladda upp filen igen. |
| `ENGINE_UNAVAILABLE` | En nödvändig motor kunde inte starta på servern. | Försök igen efter att en administratör har reparerat installationen. |
| `JOB_STALLED` | Returneras inte till klienter, utan märker serverns felrapport. Arbetaren förlorade jobbets lås fler gånger än kön tillåter, oftast eftersom servern startades om eller fick slut på minne eller CPU. Jobbet misslyckas med ett meddelande om att det avbröts. | Försök igen. Om det fortsätter, ge servern mer minne eller sänk `CONCURRENT_JOBS`. |

## Autentisering och MFA {#mfa-codes}

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `MFA_ENROLLMENT_REQUIRED` | 403 | MFA-policyn kräver registrering, och den här instansen kan inte registrera användaren (ingen företagslicens). Licensierade instanser returnerar 200 med `requiresMfaEnrollment: true` och guidar i stället användaren genom registreringen. | Försök inte igen. En administratör måste ändra policyn eller använda CLI-verktyget för offline-återställning. |
| `MFA_POLICY_UNAVAILABLE` | 503 | Servern kunde inte läsa MFA-policyn under inloggningen. | Försök logga in igen om en stund. |
| `INVALID_CODE` | 401 | TOTP-koden eller återställningskoden är fel. | Be användaren om en ny kod och försök igen. Upprepade fel slutar i `MFA_ATTEMPTS_EXHAUSTED`. |
| `MFA_ATTEMPTS_EXHAUSTED` | 401 | För många felaktiga koder. Utmaningen förkastas. | Starta inloggningen på nytt för att få en ny utmaning. |
| `MFA_EXPIRED` | 401 | MFA-utmaningen eller registreringsutmaningen har gått ut eller stämmer inte. | Starta inloggningen på nytt. |
| `MFA_NOT_CONFIGURED` | 401 | Kontot har ingen TOTP-hemlighet, så en kod kan inte kontrolleras. | Registrera MFA innan du loggar in med en kod. |
| `MFA_ALREADY_ENABLED` | 409 | MFA är redan aktivt på kontot. | Registrera inte igen. |
| `NO_PHOTOS_FOUND` | 400 | Inga separata foton hittades på sidan. | Sänk bakgrundströskeln eller minsta fotostorlek och försök igen. |
| `NO_PENDING_ENROLLMENT` | 400 | En bekräftelse av registrering kom in utan någon väntande registrering. | Anropa registreringsslutpunkten först. |
| `MFA_NOT_ENABLED` | 400 | Åtgärden kräver att MFA är på, och det är av för den här användaren. | Hoppa över åtgärden eller aktivera MFA först. |
| `MFA_DECRYPTION_FAILED` | 500 | Den lagrade TOTP-hemligheten kan inte dekrypteras. | Åtgärd av driftansvarig. Det betyder oftast att krypteringsnyckeln har ändrats. Kontrollera `DATA_ENCRYPTION_KEY` och `DATA_ENCRYPTION_KEY_PREVIOUS`. |
| `DECRYPTION_FAILED` | 500 | Ett lagrat värde (en inställning, en autentiseringshuvud för webhook eller en TOTP-hemlighet) kan inte dekrypteras. | Åtgärd av driftansvarig, som ovan. Försök inte igen. |
| `IDLE_TIMEOUT` | 401 | Sessionen gick ut efter en period av inaktivitet. | Logga in igen. |
| `INVALID_PASSWORD` | 401 | Det nuvarande lösenordet är fel vid ett lösenordsbyte. | Be användaren om det nuvarande lösenordet. |
| `PASSWORD_CHANGED` | 409 | Lösenordet ändrades i en annan session, eller så återställde en administratör det, medan den här begäran pågick. | Logga in igen. |
| `OIDC_NO_PASSWORD` | 400 | Ett lösenordsbyte eller en återställning begärdes för ett konto som skapats via SSO. | Hänvisa användaren till identitetsleverantören. |

## OIDC {#oidc-codes}

OIDC-fel under inloggning returnerar ingen JSON-kropp. Inloggningsrouten omdirigerar till inloggningssidan med en generell orsak, och granskningsloggen registrerar koden. Utloggningsrouten avslutar fortfarande den lokala sessionen när identitetsleverantören inte kan nås.

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `OIDC_ISSUER_SCHEME_MISMATCH` | Ingen (omdirigering) | Utfärdarens URL är `http`, men `EXTERNAL_URL` är `https`, så klienten vägrar upptäckt. | Administratör: servera utfärdaren över `https`, eller kör instansen över `http`. |
| `OIDC_DISCOVERY_TIMEOUT` | Ingen (omdirigering) | Upptäckten av utfärdaren fick timeout. | Kontrollera att servern når utfärdaren och försök sedan igen. |
| `OIDC_DISCOVERY_FAILED` | Ingen (omdirigering) | Upptäckten misslyckades av ett annat skäl. | Kontrollera utfärdarens URL och serverns utgående åtkomst. |
| `OIDC_END_SESSION_INVALID` | Ingen (utloggningen fortsätter) | Identitetsleverantörens `end_session_endpoint` är inte en giltig URL. Den lokala sessionen rensas ändå. | Administratör: rätta leverantörens metadata. |
| `OIDC_END_SESSION_SCHEME` | Ingen (utloggningen fortsätter) | `end_session_endpoint` använder ett schema som servern inte tillåter. Den lokala sessionen rensas ändå. | Administratör: rätta leverantörens metadata. |

## SAML {#saml-codes}

SAML-fel anger ingen `code`. En misslyckad assertion omdirigerar till inloggningssidan med `saml_auth_failed`, och granskningshändelsen `SAML_LOGIN_FAILED` registrerar orsaken.

## SCIM {#scim-codes}

SCIM-rutter svarar med RFC 7644-felkuvertet (`schemas`, `detail`, `status` och ibland `scimType`). De flesta fel sätter ingen `code`; en licensvägran lägger till `ENTERPRISE_REQUIRED`. Förgrena på HTTP-statusen och, när den finns, på `code`.

## Team, roller och användare {#team-role-codes}

Dubbletter av team- eller rollnamn returnerar den generella `CONFLICT`, och ett team eller en roll som saknas returnerar `NOT_FOUND`.

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `ESCALATION_DENIED` | 403 | Anroparens roll tillåter inte ändringen. Målet står över anroparens behörighet, rollen är inbyggd eller begäran beviljar behörigheter som anroparen inte har. | Försök inte igen. Fråga en användare med mer behörighet. |
| `UNKNOWN_ROLE` | 400 | Roll-ID:t matchar ingen befintlig roll. | Rätta roll-ID:t. Lista rollerna för att hitta det. |
| `UNKNOWN_TEAM` | 400 | Team-ID:t matchar inget befintligt team. | Rätta team-ID:t. |
| `SELF_DEMOTE` | 400 | En administratör försökte ta bort sin egen administratörsroll. | Låt en annan administratör göra ändringen. |
| `SELF_DELETE` | 400 | En administratör försökte radera sitt eget konto. | Låt en annan administratör radera det. |
| `LAST_ADMIN` | 400 på användarrouter, 409 på GDPR-rensningsrouter | Ändringen skulle lämna ingen administratör kvar, eller rensa ett team som innehåller alla administratörer. | Gör först en annan användare till administratör. |
| `USER_LIMIT_REACHED` | 403 | Instansen har nått sin gräns `MAX_USERS`. | Ta bort en användare eller höj `MAX_USERS`. |

## Schemalagda pipelines {#schedule-codes}

Rutterna under `/api/v1/schedules` använder dessa koder. Mappsökvägar är relativa till operatörens `WATCH_FOLDERS_ROOT`.

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `WATCH_FOLDERS_DISABLED` | 409 | Servern saknar `WATCH_FOLDERS_ROOT`, så scheman kan inte skapas, redigeras eller köras. Listning och paus fungerar fortfarande. | Be en administratör ange `WATCH_FOLDERS_ROOT` och starta om. |
| `INVALID_CRON` | 400 | Cron-uttrycket har inte fem giltiga fält, eller anger ett datum som aldrig inträffar. | Använd `minute hour day-of-month month day-of-week`, till exempel `0 2 * * *`. |
| `INVALID_TIMEZONE` | 400 | Tidszonen är inte ett IANA-namn. | Använd ett namn som `Europe/Berlin`, eller `UTC`. |
| `INVALID_WATCH_FOLDER` | 400 | En mapp är tom, absolut, dold, innehåller `..` eller är inte en katalog. | Skicka en enkel relativ sökväg som `incoming`. |
| `WATCH_FOLDERS_OVERLAP` | 400 | Indata- och utdatamappen är samma, eller så ligger den ena inuti den andra. | Välj två separata mappar. |
| `WATCH_FOLDER_ESCAPE` | 400 | En mapp pekar utanför `WATCH_FOLDERS_ROOT`. | Håll mapparna inom roten. |
| `WATCH_FOLDER_SYMLINK` | 400 | En mapp, eller `.processed`, är en symbolisk länk. | Använd en riktig katalog. |
| `WATCH_FOLDER_NOT_FOUND` | 400 | En mapp finns inte och kunde inte skapas. | Kontrollera sökvägen och behörigheterna på roten. |
| `WATCH_FOLDERS_UNAVAILABLE` | 503 | `WATCH_FOLDERS_ROOT` kan inte skapas, finns inte eller är inte en katalog. | Be en administratör åtgärda rotens sökväg och behörigheter. |
| `SCHEDULE_RUNNING` | 409 | En körning av detta schema pågår redan. | Vänta tills den är klar och kör sedan igen. |
| `LIMIT_REACHED` | 400 | Användaren har redan maximalt antal scheman. | Ta bort ett som du inte längre använder. |

## Funktioner och AI-paket {#feature-codes}

Verktyg, batchkörningar och pipelines som behöver ett valfritt AI-paket använder dessa koder.

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `FEATURE_NOT_INSTALLED` | 409, eller 400 från Smart Crops ansiktsläge | Verktyget, eller ett steg i en pipeline eller batch, behöver ett paket som inte är installerat. Svaret innehåller `feature` (paketets ID) och `featureName`. | Installera paketet i Inställningar och försök sedan igen. |
| `FEATURE_CPU_UNSUPPORTED` | 409 | En installation eller offline-import nekades eftersom paketets x86-64-bibliotek kräver AVX och den här serverns CPU saknar det. Inget laddades ned eller installerades. Svaret innehåller `feature` (paketets ID) och `reason` (`cpu-no-avx`). `GET /api/v1/features` rapporterar samma paket med `compatibility: "incompatible"` och `compatibilityReason: "cpu-no-avx"`. | Kör SnapOtter på en CPU med AVX, eller på arm64. Andra paket kan fortfarande installeras. |
| `FEATURE_INSTALL_BUSY` | 409 | Ett avbrott nekades eftersom installationsprogrammet skriver till den delade AI-miljön, och att stoppa det där skulle förstöra varje installerat AI-verktyg. | Vänta tills installationen är klar och avinstallera sedan paketet om du inte vill ha det. |
| `install-lock-perms` | 503 | AI-installationens låsfil på datavolymen ägs av en annan användare och är åtkomlig för alla, så installationsprogrammet tar inte låset. | En administratör rättar ägandet av datavolymen så att `PUID` och `PGID` matchar appanvändaren, eller tar bort `<data>/ai/install.flock`, och försöker sedan igen. |
| `FEATURE_INCOMPATIBLE` | 501, eller 400 när Fast OCR får ett språk den inte kan läsa | Den installerade funktionen kan inte hantera den begärda kvaliteten eller det begärda språket. | Ändra inställningen eller installera ett paket som stöder den. |
| `ENGINE_UNAVAILABLE` | 503 | En nödvändig motor kunde inte starta, eller en OCR-körmiljö togs bort efter att begäran validerats. | Försök igen efter att en administratör har reparerat eller installerat om funktionen. |
| `BROWSER_NOT_AVAILABLE` | 503 | Chromium är inte installerat, så HTML till bild kan inte köras. | Be en administratör installera webbläsaren. |
| `BROWSER_CRASHED` | 503 | Webbläsaren för skärmbilder kraschade under renderingen. | Försök begäran igen. |

## Verktyg {#tool-codes}

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `INPUT_MISSING` | 410 | Den uppladdade indatan togs bort innan jobbet kördes. | Ladda upp filen igen och skicka jobbet. |
| `ANALYSIS_EXPIRED` | 410 | Analysen av passfotot gick ut före genereringen. | Analysera fotot igen och generera sedan. |
| `BACKGROUND_REMOVAL_EXPIRED` | 410 | Resultatet av bakgrundsborttagningen gick ut före uppföljningssteget. | Ta bort bakgrunden igen. |
| `NOT_ANIMATED` | 400 | Remove GIF Background fick en stillbild. | Använd Remove Background för stillbilder. |
| `TOO_MANY_FRAMES` | 400 | Animeringen har fler bildrutor än servern tillåter (`GIF_BG_MAX_FRAMES`). | Skicka en kortare animering, eller be en administratör höja gränsen. |
| `TOO_MANY_PIXELS` | 400 | Animeringens canvas gånger antalet bildrutor överskrider serverns gräns: 268 402 689 pixlar (16383 x 16383) för Remove GIF Background, eller GIF-arbetsbelastningsgränsen för andra animerade verktyg. | Skicka färre bildrutor eller en mindre animering. |
| `MULTI_FRAME_UNSUPPORTED` | 400 | Ett AI-bildverktyg fick en TIFF med flera sidor eller en animerad GIF eller WebP, och utdataformatet skulle behålla varje bildruta. Dessa verktyg kör sin modell på en bild i taget. | Dela upp filen i separata bilder. Om verktyget har en inställning för utdataformat bearbetar ett stillbildsformat som PNG bara den första bildrutan. |
| `IMAGE_TOO_LARGE` | 400 | Bilden har fler pixlar än avkodaren accepterar. | Skicka en mindre bild. |
| `SVG_TOO_COMPLEX` | 400 | SVG-filen blev inte färdigrastrerad inom `JOB_TIMEOUT_FAST_S`. Filter på former som `<use>` upprepar är den vanliga orsaken, eftersom varje kopia ritar om filtret. | Förenkla filtren eller de upprepade formerna, eller be en administratör höja gränsen. |
| `RESULT_TOO_LARGE` | 400 | Inställningarna skulle ge en bild som är större än kodaren eller pixelgränsen tillåter. | Använd en mindre bild eller inställningar som ger ett mindre resultat. |
| `DPI_UNSUPPORTED_FORMAT` | 400 | Ange bild-DPI fick en WebP-, GIF-, AVIF- eller JXL-fil, och dessa behållare kan inte lagra utskriftsupplösning. | Konvertera bilden till PNG, JPEG eller TIFF först och ange sedan DPI. |
| `PROCESSING_TIMEOUT` | 422 | Content-aware resize överskred motorns tidsgräns för den här bilden. | Prova en mindre bild eller en större målstorlek. |
| `DOCUMENT_UNREADABLE` | 400 | LibreOffice eller pandoc kunde inte öppna dokumentet. Det kan vara skadat, lösenordsskyddat eller inte ha det format som filändelsen anger. | Kontrollera att filen öppnas i ett kontorsprogram och skicka den sedan igen. |
| `PDF_DAMAGED` | 400 | PDF-motorn hittade trasig dokumentstruktur. | Kör filen genom Repair PDF och försök sedan igen. |
| `PDF_PASSWORD_PROTECTED` | 400 | PDF-filen är krypterad och det här verktyget kan inte öppna den. | Lås upp den med Unlock PDF först. |
| `PASSWORD_REQUIRED` | 400 | Office-filen är krypterad och inget lösenord angavs. | Ange lösenordet som öppnar filen och försök igen. |
| `NOT_OFFICE_PACKAGE` | 400 | Filen är inte ett giltigt .xlsx-, .docx- eller .pptx-paket, eller så är posterna skadade. | Kontrollera att filen öppnas i en Office-app, behåll originaltillägget och ladda upp den igen. |
| `OFFICE_PACKAGE_TOO_LARGE` | 400 | Office-paketet överskrider gränsen på 512 MB uppackat. | Skicka en mindre fil, eller ta bort inbäddade medier och försök igen. |
| `ENCRYPTION_UNSUPPORTED` | 400 | Det här Office-filens krypteringsschema stöds inte. | Spara om den som modern .xlsx, .docx eller .pptx i en Office-app och försök igen. |
| `NO_AUDIO_TRACK` | 400 | Filen har ingen ljudström som ett ljudverktyg kan använda. | Skicka en fil som har ljud. |
| `MEDIA_UNDECODABLE` | 400 | ffmpeg kunde inte läsa ljudet eller videon: den hittade inga paket, inga kodekparametrar, ingen `moov`-atom eller data som den inte kan tolka. | Kontrollera att filen spelas upp i en mediespelare, eller exportera den på nytt, och försök sedan igen. |
| `UPSCALE_VIDEO_GPU_REQUIRED` | 400 | Uppskala video kräver en GPU, och den här servern har ingen tillgänglig för AI-sidecaren. | Kör SnapOtter på en värd med NVIDIA-GPU, eller använd verktyget Bilduppskalning på enskilda bildrutor. |
| `UPSCALE_VIDEO_LIMIT` | 400 | Klippet överskrider `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` eller `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`. Meddelandet anger vilken. | Korta ned klippet, välj 2x eller be en administratör höja gränsen. |
| `VIDEO_FRAMES_UNREADABLE` | 400 | Uppskala video kunde inte läsa videons bildfrekvens eller avkoda någon bildruta. | Exportera klippet igen och försök på nytt. |
| `SOURCE_FPS_UNKNOWN` | 400 | Källans bildfrekvens kunde inte läsas, så en multiplikator kunde inte beräknas. | Välj en målbildfrekvens i stället för en multiplikator, eller exportera om klippet med en läsbar bildfrekvens. |
| `AUDIO_DURATION_UNKNOWN` | 400 | Ljudets längd kunde inte läsas, så en målfilstorlek kan inte planeras. | Använd bitrateläget i stället, eller exportera om filen och försök igen. |
| `AUDIO_TARGET_FORMAT_UNSUPPORTED` | 400 | En målstorlek begärdes för ett utformat vars filstorlek inte följer bitraten: Vorbis är VBR här, och FLAC och WAV är förlustfria. | Välj MP3- eller M4A-utdata, eller byt till bitrateläget. |
| `AUDIO_TARGET_UNREACHABLE` | 400 | Målet är mindre än vad ljudet kan nå vid den lägsta bitraten som stöds. | Välj ett större mål, eller klipp först. |
| `ENCODED_TEXT_INVALID` | 400 | Base64 Encode / Decode fick indata som inte är Base64. Blanksteg ignoreras och både standardalfabetet och det URL-säkra alfabetet accepteras. | Kontrollera texten efter överflödiga tecken eller ett avklippt slut. |
| `DECODED_DATA_NOT_TEXT` | 400 | Base64-datan är giltig men avkodas till binärdata, inte UTF-8-text. | Avkoda den med ett verktyg som sparar en fil i stället för att visa text. |
| `PAGE_OUT_OF_RANGE` | 400 | Sidintervallet anger en sida som PDF-filen inte har. | Kontrollera sidantalet och skicka ett intervall inom det. |
| `INVALID_PAGE_RANGE` | 400 | Sidintervallet har ogiltig syntax. | Använd sidnummer som `1-3,5`. |
| `CANNOT_REMOVE_ALL_PAGES` | 400 | Remove Pages ombads ta bort alla sidor. | Behåll minst en sida. |
| `NESTING_TOO_DEEP` | 400 | JSON- eller XML-data är nästlad mer än 100 nivåer djupt. | Platta ut dokumentet och konvertera det sedan. |
| `IMAGE_UNDECODABLE` | 400 | Bilden kan inte avkodas, eller dess dimensioner kan inte läsas. Filen kan vara skadad eller använda en kodning som avkodaren inte stöder. | Exportera bilden på nytt från ett annat program, eller konvertera den till PNG eller JPEG först. |
| `INVALID_SETTINGS` | 400 | En inställning ligger utanför intervallet eller passar inte den här filen: ett utsnitt utanför bilden, en storleksändring till noll, en GIF-bildruta som animeringen inte har, en passfotospecifikation som inte finns. Texten i `error` anger inställningen. | Rätta inställningen som anges i `error` och försök sedan igen. |
| `CHART_DATA_INVALID` | 400 | Chart Maker kunde inte läsa diagramdata från filen: CSV- eller JSON-data kan inte tolkas, saknar numerisk kolumn, har fler rader än serverns gräns för datapunkter eller har ett negativt värde. Texten i `error` anger vilket. | Skicka CSV eller JSON med rader inom gränsen, var och en med en etikett och ett tal som är noll eller större. |
| `NO_FACE_DETECTED` | 400 | Passport Photo hittade inget ansikte i bilden. | Skicka ett tydligt foto framifrån med bra belysning. |
| `TARGET_SIZE_UNREACHABLE` | 400 | Komprimering, eller ett passfotos storleksgräns, kan inte få filen under den begärda storleken, inte ens efter att ha skalat ned den. | Be om en större målstorlek eller beskär bilden först. |
| `TOO_MANY_PAGES` | 400 | OCR ombads behandla fler sidor än den hanterar i ett jobb. | Välj färre sidor med sidintervallet. |
| `OCR_OUTPUT_TOO_LARGE` | 500 | OCR på en TIFF med flera sidor läste mer än 1 000 000 byte text över sidorna, vilket är mer än ett resultat kan lagra. | Dela upp TIFF-filen i mindre filer och kör OCR på var och en. |
| `OCR_QUEUE_FAILED` | 503 | Servern kunde inte lägga OCR-jobbet i kön, oftast för att Redis eller kötjänsten inte går att nå. | Försök igen om en stund. Om det fortsätter, kontrollera att Redis körs och går att nå. |
| `METADATA_DAMAGED` | 400 | Edit Metadata fann att bildens befintliga EXIF-data är skadade, så den kan inte skriva om dem på ett säkert sätt. | Ta bort metadata med Remove Image Metadata först och redigera sedan. |
| `REMOTE_RESOURCES_DISABLED` | 400 | HTML eller Markdown till PDF hittade en referens till en bild, formatmall eller typsnitt på nätverket, vilket servern inte hämtar. | Bädda in resursen i filen (till exempel som en `data:`-URI) och försök sedan igen. |

## PDF-redigerare {#pdf-editor-codes}

De här kommer från edit-pdf-rutterna under `/api/v1/tools/pdf/edit-pdf`.

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `SESSION_NOT_FOUND` | 404 | Redigeringssessionen finns inte, har löpt ut eller tillhör en annan användare. | Öppna PDF-filen igen för att starta en ny session. |
| `SESSION_LIMIT` | 429 | Du har redan det högsta antalet öppna redigerarsessioner. | Stäng en session med `DELETE /session/:id` och försök sedan igen. |
| `NO_SOURCE` | 400 | En sparning utan session innehöll ingen PDF-fil. | Skicka PDF-filen som `file`-delen, eller ange en `sessionId`. |
| `INVALID_RANGE` | 400 | Sidintervallet `from` och `to` i en inspektionsförfrågan är inte giltigt. Fältet `details` anger varför. | Skicka ett intervall inom dokumentet, högst 20 sidor åt gången. |
| `INVALID_OPS` | 400 | Redigeringsdokumentet saknas eller stämmer inte med schemat. Fältet `details` anger problemet. | Skicka ett redigeringsdokument som följer schemat. |
| `OPS_TOO_LARGE` | 413 | Redigeringsdokumentet överskrider storleksgränsen (`PDF_EDITOR_MAX_OPS_MB`). | Skicka färre redigeringar, eller be en administratör höja gränsen. |
| `OPS_MISSING` | 400 | Det lagrade redigeringsdokumentet för den här sparningen togs bort innan jobbet kördes. | Gör redigeringarna igen och spara. |
| `TOO_MANY_OBJECTS` | 400 | Redigeringen innehåller fler objekt än servern tillåter. | Dela upp arbetet på flera sparningar, eller be en administratör höja gränsen. |
| `ASSET_KIND_REQUIRED` | 400 | En tillgångsuppladdning skickade sin fil före fältet `kind`. | Skicka `kind` före filen. |
| `INVALID_ASSET_KIND` | 400 | `kind` är inte en av de godkända tillgångstyperna. | Använd en typ som anges i texten i `error`. |
| `INVALID_ASSET` | 400 | Den uppladdade tillgången är tom, är inte en giltig PNG- eller JPEG-bild, eller är ett certifikat som inte är en `.p12`- eller `.pfx`-fil. | Ladda upp en giltig fil av rätt typ. |
| `ASSET_TOO_LARGE` | 413 | En certifikatfil är större än 100 KB. | Ladda upp en mindre `.p12`- eller `.pfx`-fil. |
| `TOO_MANY_ASSETS` | 413 | Sessionen innehåller redan det högsta antalet uppladdade filer. | Starta en ny session, eller ta bort tillgångar du inte längre behöver. |
| `ASSET_MISSING` | 400 | Redigeringarna använder en uppladdad fil som inte finns i den här sessionen, eller en som togs bort innan jobbet kördes. | Ladda upp filen igen och spara sedan. |
| `ASSET_NOT_FOUND` | 404 | Den infogade PDF-fil du bad om att få inspektera finns inte i den här sessionen. | Ladda upp den igen med `POST /session/:id/assets` och försök sedan igen. |

## Filer {#file-codes}

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `STORAGE_QUOTA_EXCEEDED` | 413 | Att spara i Filer eller återställa en borttagen fil skulle överskrida användarens lagringskvot. | Radera filer, eller be en administratör om mer utrymme. |
| `INVALID_STORED_NAME` | 400 | Servern avvisade ett lagrat filnamn. | Ladda upp filen igen. |

## Fjärrkällor {#remote-source-codes}

Rutterna under `/api/v1/remote-sources` bläddrar i en Nextcloud-, WebDAV- eller S3-lagring som en administratör har ställt in och hämtar en fil därifrån. En fil över `MAX_UPLOAD_SIZE_MB` ger `PAYLOAD_TOO_LARGE` med status 413. Att bläddra i en S3-källa på en instans utan licensfunktionen `s3_storage` ger `ENTERPRISE_REQUIRED`.

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `INVALID_REMOTE_PATH` | 400 | Sökvägen är inte en vanlig relativ sökväg under källan, till exempel för att den innehåller `..`, ett omvänt snedstreck eller ett kontrolltecken, eller pekar på en fil där en mapp förväntades. Sidnumreringens markör kan också vara felformad. | Skicka en sökväg från ett bläddringssvar, utan att ändra den. |
| `REMOTE_NOT_FOUND` | 404 | Källan är inte konfigurerad på den här instansen, eller så finns inte mappen eller filen där. | Lista källorna igen och bläddra sedan fram till filen på nytt. |
| `REMOTE_UPSTREAM_ERROR` | 502 | Fjärrlagringen nekade begäran, avvisade de konfigurerade inloggningsuppgifterna, omdirigerade utanför den konfigurerade mappen eller skickade en lista som servern inte kan läsa. | Försök igen. Om det fortsätter att misslyckas kontrollerar en administratör källans URL och inloggningsuppgifterna i servermiljön. |
| `REMOTE_UPSTREAM_TIMEOUT` | 504 | Fjärrlagringen svarade inte i tid. | Försök igen efter en kort stund. |

## Lagring {#storage-codes}

En verktygs- eller uppladdningsrutt svarar 503 när servern inte kan lagra uppladdningen eller resultatet. `code` anger lagringstillståndet. Ett 503 kan också bära `ENGINE_UNAVAILABLE`, som listas under [Funktioner och AI-paket](#feature-codes).

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `workspace-cap` | 503 | Lagrade uppladdningar och resultat har nått `MAX_WORKSPACE_SIZE_GB`. De räknas mot gränsen tills de löper ut efter `FILE_MAX_AGE_HOURS`, så att avsluta ett jobb ger inte tillbaka utrymmet. | Radera lagrade filer, eller be en administratör att höja `MAX_WORKSPACE_SIZE_GB`. Värdet `0` tar bort gränsen. |
| `disk-free-floor` | 503 | Serverns disk har mindre ledigt utrymme än sin undre gräns, så den avvisar nya skrivningar innan den försöker. | Frigör utrymme på serverns lagringsvolym och försök igen. |
| `storage-full` | 503 | Den lokala skrivningen misslyckades eftersom lagringen rapporterade att den är full: `ENOSPC` eller `EDQUOT`. | Frigör utrymme på serverns lagringsvolym och försök igen. |
| `storage-not-writable` | 503 | Den lokala skrivningen misslyckades eftersom lagringen är skrivskyddad eller servern inte får skriva där: `EROFS`, `EACCES` eller `EPERM`. | Be en administratör att åtgärda volymens montering eller behörigheter och försök igen. |
| `storage-write-failed` | 503 | En annan lokal skrivning misslyckades, till exempel på grund av en tidsgräns eller ett fel som inte är något av villkoren ovan. | Försök igen. Om det fortsätter misslyckas kontrollerar en administratör lagringsvolymen. |
| `storage-unavailable` | 503 | Lagringstjänsten går inte att nå. Det lokala filsystemet returnerade ett I/O-fel, eller S3-slutpunkten svarade inte. | Försök igen efter en kort stund. Om det fortsätter misslyckas kontrollerar en administratör S3-slutpunkten och inloggningsuppgifterna. |

## Pipelines och batch {#pipeline-codes}

Pipeline- och batchbegäranden returnerar funktionskoderna ovan för varje steg som behöver ett paket. Ett jobb-ID som redan används returnerar `CONFLICT` med status 409. Skicka ett nytt jobb-ID.

En batch som blir klar men inte hittar en av sina bearbetade filer vid paketeringen får finalize-jobbet att misslyckas, och ingen ZIP skapas.

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `batch-output-missing` | 500 | En bearbetad fil försvann innan batchen kunde paketeras, oftast för att den raderades medan batchen fortfarande kördes. | Kör batchen igen. |

## Inställningar {#settings-codes}

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `UNKNOWN_SETTING` | 400 | Nyckeln är inte en känd inställning. | Kontrollera nyckelnamnet. |
| `READONLY_SETTING` | 400 | Inställningen kan inte ändras via API:t. | Ändra den via miljön eller administratörsgränssnittet. |
| `DEPENDENCY_VALIDATION_FAILED` | 400 | Det nya värdet står i konflikt med andra inställningar. Svaret anger inställningen i `setting` och listar problemen i `validationErrors`. | Rätta de listade inställningarna och försök sedan igen. |
| `SETTING_DECRYPTION_FAILED` | 500 | En lagrad inställning kan inte dekrypteras. | Åtgärd av driftansvarig, som för `DECRYPTION_FAILED`. |

För `VALIDATION_ERROR` på en inställning innehåller `details` schemaproblemen.

## Enterprise {#enterprise-codes}

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `FEATURE_NOT_LICENSED` | 403 | Inställningen eller policyn kräver en företagslicens, till exempel SSO-tvång eller MFA-policyn. | Använd en licensierad instans, eller låt inställningen vara avstängd. |
| `ENTERPRISE_REQUIRED` | 403 | Slutpunkten kräver en enterprise-licensfunktion som den här instansen inte är licensierad för. Meddelandet i `error` anger vilken. | Aktivera funktionen på en licensierad instans, eller använd en slutpunkt som din licens täcker. |
| `IP_NOT_ALLOWED` | 403 | Begärans IP-adress finns inte i tillåtelselistan. | Anslut från ett tillåtet nätverk. |
| `INVALID_CIDR` | 400 | En post i tillåtelselistan är inte en giltig CIDR. Meddelandet listar de felaktiga posterna. | Rätta posterna och spara igen. |
| `SELF_LOCKOUT` | 400 | Att spara tillåtelselistan skulle blockera anroparens aktuella IP. | Lägg först till din aktuella IP i listan. |

GDPR-rensningsrouter returnerar ett vanligt `CONFLICT` med status 409 när en användare eller ett team står under legal hold.

## Skrivbordsappen {#desktop-codes}

Bara skrivbordsappens körmiljö ger de här koderna. Den serverar sitt eget fönster, så alla andra klienter får en av dem för allt utom hälsokontrollerna.

| `code` | Status | Betydelse | Vad du ska göra |
|--------|--------|---------|------------|
| `DESKTOP_HOST_REJECTED` | 403 | Rubriken `Host` är inte fönstrets eget ursprung, alltså `127.0.0.1` eller `localhost` på appens port. En DNS-rebinding-sida får den här koden. | Använd appens fönster. |
| `DESKTOP_TOKEN_REQUIRED` | 401 | Begäran har ingen sessionscookie för den här starten. Varje start har en ny token, så en cookie från en tidigare start misslyckas också. | Använd appens fönster, som loggar in på nytt vid varje start. |
| `DESKTOP_TOKEN_INVALID` | 403 | Fönstrets inloggningslänk hade en felaktig eller saknad token. | Starta om appen. |

## Koder som klienter inte tar emot {#internal-codes}

Dessa koder finns i serverns källkod för loggar, telemetri eller Fastifys egna fel. En klient får dem inte i en svarskropp eller jobbrad, så skriv ingen klientlogik mot dem.

| `code` | Vart den går |
|--------|---------------|
| `ALERT_DECRYPTION_FAILED` | Rapporteras till felspårning av larmutvärderaren. Autentiseringshuvudet för en larmwebhook kan inte dekrypteras. |
| `SIEM_DECRYPTION_FAILED` | Rapporteras till felspårning av SIEM-vidarebefordran. SIEM-autentiseringshuvudet kan inte dekrypteras. |
| `WEBHOOK_DECRYPTION_FAILED` | Rapporteras till felspårning. Begäran som drabbades av samma fel svarar med `DECRYPTION_FAILED`. |
| `STAGED_DISCARD_FAILED` | Rapporteras till felspårning när en mellanlagrad uppladdning inte kan tas bort. |
| `RETENTION_DEADLINE_BACKFILLED` | Rapporteras till felspårning av lagringens TTL-svep när det fyller i en färdig jobbs saknade tidsfrist för teamets lagring. Jobbets filer följer då teamets lagring. |
| `USERNAME_RACE_EXHAUSTED` | Utlöses när SSO-autoskapande förlorar kapplöpningen om användarnamnet vid varje nytt försök. Inloggningssidan visar ett fel i stället. |
| `ERR_OUT_OF_RANGE` | Kastas av objektlagringsläsaren för ett ogiltigt byteintervall. |
| `ETIMEDOUT` | Sätts på timeoutfelet för en GDPR-export. Exporten misslyckas och kan begäras igen. |
| `FST_REQ_FILE_TOO_LARGE` | Fastifys kod för en uppladdning över gränsen. Klienter får en 413 med `PAYLOAD_TOO_LARGE`, eller routens egna 413-meddelande. |
| `TARGET_SIZE_EXCEEDED` | Kastas när en komprimering till målstorlek missar sitt mål. Felet har ingen status eller kod, så klienter får ett generellt fel. |
| `OCR_CACHE_PERMISSIONS` | Rapporteras till felspårning som ett driftfel när AI-datavolymen lämnar OCR-körmiljöns cache skrivbar för alla. Installationsjobbet misslyckas med ett meddelande som nämner lagringsproblemet. |
| `OCR_RUNTIME_UNREACHABLE` | Rapporteras till felspårning som ett driftfel när servern aldrig nådde huggingface.co för att ladda ned OCR-körmiljön. Installationsjobbet misslyckas med ett meddelande om nätverksåtkomst, `HTTPS_PROXY`, `HF_ENDPOINT` och offline-import. |
