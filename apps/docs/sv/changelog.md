---
description: "Versionsanteckningar och versionshistorik för SnapOtter. Se vad som är nytt, förbättrat och åtgärdat i varje version."
i18n_source_hash: 7569f8b732cc
i18n_provenance: machine
i18n_output_hash: fcaf8943bd2a
i18n_hash_version: 2
---

# Ändringslogg {#changelog}

## Ej released {#unreleased}

### Ändrat {#unreleased-changed}

- **Saknade AI-paket returnerar nu `409`.** Svarskroppen är oförändrad: `code: "FEATURE_NOT_INSTALLED"` med `feature`, `featureName` och `estimatedSize`. Klienter som förgrenar sig på `code` behöver inte ändras; installera paketet och försök igen. (#4354)
- **Enterprise-licensvägran har en egen felkod.** Ett 403 från en enterprise-licenskontroll bär nu `code: "ENTERPRISE_REQUIRED"` i stället för `FORBIDDEN`, så en klient kan skilja det från en saknad behörighet utan att tolka meddelandet. Statusen är fortfarande 403, så klienter som bara kontrollerar statusen behöver inte ändras. (#5557)

## v2.4.0 {#v2-4-0}

Uppgradera om fler än en person använder din instans. 2.4.0 stänger en säkerhetsavisering med hög allvarlighetsgrad: resultat från batchar, pipelines och PDF-till-bild kunde laddas ner av alla som kände till jobb-id:t.

De flesta nya verktygen kom från er feedback: Optimize SVG, PDF to Markdown, Convert Font, Convert Subtitles, storleksändring av PDF-sidor för fraktetiketter i 4x6, sammanslagning av textfiler, Base64, Convert Case samt kalkylatorer för bildförhållande och proportioner. Konvertering till AVIF behåller nu animering, och det finns en ny video-till-AVIF. Crop PDF kan beskära en sida till ett område.

GPU-värdar blev snabbare. Inbyggda installationer och LXC-installationer som bara hade cuDNN från pip körde ONNX-modeller på processorn utan att säga till, och det är åtgärdat. NVIDIA-GPU:er under WSL2 upptäcks. AI-sidokarret startar nu vid första användning och avslutas när det är inaktivt, vilket ger tillbaka cirka 2 GB RAM på en tyst server.

Nya installationer tvingar inte längre på lösenordskomplexitetsregler. Befintliga installationer behåller sina.

> [!IMPORTANT]
> GHSA-jh4x-x7c5-v6vh påverkar 2.3.0 och tidigare. Om andra personer använder din instans, eller den nås utanför ditt nätverk, uppgradera.

### Säkerhet {#v2-4-0-security}

- **Resultat från batchar, pipelines och PDF-till-bild kunde laddas ner under ett klientvalt jobb-id (GHSA-jh4x-x7c5-v6vh, hög).** Dessa rutter använde `clientJobId` som webbläsaren skickade som lagringsnyckel, och nedladdningsrutten kräver ingen inloggning, så den som gissade eller fick tag i en annan användares batch-id kunde hämta den användarens resultat. Servern väljer nu id:t själv, och nedladdningsrutten avvisar interna nyttolastfiler. Drabbade: 2.3.0 och tidigare. (#4476)
- **Sessionstoken lagras som SHA-256-hash.** Sessionstabellen innehöll tidigare den råa token, så den som kunde läsa databasen, en dump eller en volymögonblicksbild kunde återanvända alla aktiva sessioner. Befintliga sessioner hashas om under uppgraderingen, så ingen loggas ut. (#4986)
- **Databasfrågeparametrar når inte längre Sentry (integritetsfix).** I 2.3.0 kunde en misslyckad databasfråga lägga sina parametrar i rubriken på en kraschrapport, inklusive sessions-id:n som fungerar som bearer-uppgifter. Kraschrapporter behåller nu bara SQL-texten, och en förlorad databasanslutning rapporteras som ett avbrott, inte en bugg. (#4676)
- **Förfrågningar autentiseras innan deras brödtext läses.** Anonyma förfrågningar avvisas före parsning, inloggnings- och MFA-brödtexter begränsas till 16 KiB, och SCIM- och jobbavbrytningsbrödtexter har egna små gränser. (#4633, #4562, #4650, #4635)
- **Mindre fixar**: företagswebhookarnas grind verkställs, och GDPR-exportens statusrutt avvisar den anonyma användaren. (#4459, #5398)
- **Patchade beroenden**: imagen kör Node 22.23.4 för CVE-2026-111497 (#4464), och OpenTelemetry-paketen i AI-venv:n flyttas till 1.45.2 för CVE-2026-126360 (#4654). tar, ws och minimatch uppdaterades till patchade versioner. (#5413)

### Nya funktioner {#v2-4-0-new-features}

- **Optimize SVG**: förminskar SVG med svgo och behåller det som SVG. Compress och Optimize for Web rastrerar SVG, så det fanns inget sätt att göra detta tidigare. (#5076, #5299)
- **PDF to Markdown**, för alla som flyttar dokument till en wiki, en statisk site eller en LLM-pipeline. (#5075)
- **Convert Font** mellan TTF, OTF, WOFF och WOFF2, med ett-klicks-förval som OTF till TTF och TTF till WOFF2. (#5079, #5175)
- **Convert Subtitles** mellan SRT, WebVTT och ASS, plus SRT-till-VTT-förval och ett val av utdataformat i Extract Subtitles. (#5073, #5171)
- **Storleksändra PDF-sidor**: anpassar varje sida till en målstorlek, byggt för att göra om en Letter- eller A4-fraktetikett till en termisk 4x6-etikett. (#5078)
- **Crop PDF till ett område eller marginaler per sida**, så du kan beskära en sida till etiketten i ett hörn. (#5144, #5307)
- **Slå ihop textfiler**: sammanfogar text-, Markdown-, CSV- och loggfiler i den ordning du anger. (#5070)
- **Textverktyg**: Base64-kodning och avkodning, Convert Case, en kalkylator för bildförhållande och en för proportioner (regel om tre). (#4996, #5025, #5068, #5067)
- **Animerad AVIF**: att konvertera en GIF eller WebP till AVIF behåller varje bildruta, och video-till-AVIF är nytt. (#5033)
- **Bilder till animerad GIF eller WebP**: Images to Video kan nu bygga en animering i stället för bara en MP4. (#5062)
- **Varje ljudformatpar har sin egen konverterare**, så sökningar som "opus to mp3" eller "mp3 to ogg" hittar ett verktyg. (#5066)
- **Text Overlay radbryter långa bildtexter**, tar en anpassad position och låter dig dra textrutan över förhandsvisningen. (#5044, #5285, #5333)
- **Trim Video och Trim Audio accepterar tidskoder** som `1:30` eller `1:02:03.5`, och har ett läge som klipper från båda ändarna samtidigt. (#4977)
- **Ta bort all metadata från en PDF**: Info-fält, XMP på sidor och bilder och valfritt inbäddade bilagor. (#4998, #5224, #5318)
- **Smart Crops trimläge har en marginalkontroll.** (#4971)
- **Ett vågrätt rutnät vid uträtning** i Rotate-verktyget. (#4962)
- **Sony-`.hif`-foton accepteras** som HEIF. (#5023)
- **Avbryt en AI-bundleinstallation**, i kö eller pågående, och även Accurate OCR-installationen. Efter en installation visar SnapOtter vilka verktyg den låste upp. (#4990, #5238, #5050)
- **Stora foton vid CPU-uppskalning förminskas för att passa** i stället för att avvisas, och verktyget varnar före körningen. (#5041, #5140)
- **pdf-to-text erbjuder OCR efteråt** när vissa sidor saknade läsbar text. (#5169)
- **Ett Getting Started-block på startsidan** för nya installationer, och inloggningsskärmen vid första körningen visar standardinloggningen `admin` / `admin`. (#4976, #4852)
- **API för jobbstatus**: `GET /api/v1/jobs/:jobId` returnerar status, förlopp, resultat och fel. Varje JSON-fel bär nu en stabil `code` och ett `requestId`, och varje 202-svar har en `Location`-header. API-referensen är översatt till alla 21 språk. (#4398, #4390)
- **Portar och lösenord för den inbyggda databasen**: allt-i-ett-imagen kan flytta sina Postgres- och Redis-portar och generera lösenord per installation, för `--network host`-uppsättningar. (#4581)
- **`HOST`** anger adressen som API:t lyssnar på, så en inbyggd installation kan binda till `127.0.0.1`. (#4574)

### Förbättringar {#v2-4-0-improvements}

- **ONNX-verktyg använder GPU:n vid inbyggda installationer och LXC.** När cuDNN bara kom från pip-hjul föll onnxruntime tillbaka till CPU:n utan att säga det, så bakgrundsborttagning och de andra ONNX-verktygen gick långsamt och laddade om sin modell vid varje förfrågan. Ett bakgrundsborttagningsanrop på ett RTX 4070 gick från 14,8 s till 0,9 s. Om ett litet GPU nu får slut på minne mitt i ett jobb, sätt `SNAPOTTER_GPU=0` för att hålla AI-verktygen på CPU:n. (#5375, #4924, #5377, #5378, #5388)
- **NVIDIA-GPU:er under WSL2 upptäcks**, liksom containrar som bara får en annan GPU än den första. Därför stiger andelen instanser som rapporterar en GPU i vår anonyma analys med den här utgåvan. Det är en mätfix, inte tillväxt. (#4572, #4449)
- **AI-verktyg slutar hålla minne när de är inaktiva.** Python-sidokarret och Accurate OCR-runtime:n använde cirka 2 GB från start. De startar nu vid den första AI-förfrågan och avslutas efter 10 minuters inaktivitet (`AI_SIDECAR_IDLE_TIMEOUT`). (#4802, #4814)
- **Ansiktsverktyg körs på x86-64-CPU:er utan AVX.** MediaPipe är fäst vid en utgåva som inte behöver AVX, och bundlearna byggdes om. SnapOtter kan nu också avvisa en bundle i förväg när en CPU inte kan köra den, i stället för efter en nedladdning på flera GB. (#4772, #4722, #4680)
- **Högkvalitativ Erase Object slutar hitta på objekt.** Den fyller det maskerade området från omgivningen först och förfinar det sedan vid styrka 0,95, så klart vatten växer inte längre en vattenskoter. Dess `SD15_INPAINT_*`-inställningar når nu faktiskt modellen. (#5374, #5000, #5388)
- **Erase Object-fyllningar är skarpare** och smälter in i sömmen. (#4905, #5016, #4643)
- **Bakgrundsborttagning på GPU**: Ultra trappar ner till General i stället för att misslyckas när minnet tar slut, och HR-mattning överskrider inte längre ett litet GPU:s VRAM. (#4761, #4754)
- **Transcribe Audio och Auto Subtitles försöker igen på CPU:n när GPU:n får slut på minne**, till exempel på ett kort som delas med en annan app, i stället för att misslyckas med jobbet. (#5421)
- **Modellnedladdningar respekterar `HF_ENDPOINT`**, för värdar som behöver en Hugging Face-spegel. (#4967, #5243)
- **Office-konverteringar behåller sin layout**: imagen levereras med Carlito och Caladea, metriskt kompatibla ersättare för Calibri och Cambria, och aliaserar Aptos till Carlito. (#4880, #4927)
- **Resize använder Fit inside som standard**, så en bredd och höjd utanför förhållandet ger letterboxning i stället för att skära av kanter. Fit inside fyller med transparens i format som stöder det. Förval beskär fortfarande. (#4866, #4868)
- **Automatisk bildförbättring har blivit bättre**: den tillämpar exponering och kontrast, lyfter motljusmotiv, korrigerar färgstick i båda riktningarna och lämnar neutralt grå foton i fred. (#4873, #4992, #5130, #5251)
- **Flersidiga TIFF-filer behåller varje sida** genom storleksändring, delning, rotation, OCR, smart beskärning och de andra TIFF-utdataverktygen. (#4851, #4865, #4883, #4931, #5105, #5108)
- **Ljud behåller sin bitdjup**: WAV-utdata och ljudfilterverktygen behåller 24-bitarskällor på 24 bitar. (#5147, #5173)
- **SVG-indata renderas i den storlek du begär**, inklusive SVG:er i pt, procent och endast viewBox, och SVG-rendering körs i en separat process med tidsgräns. (#4949, #5086, #5212, #5286, #5349, #5350)
- **Ta bort en enskild fil från ett verktyg med flera filer** och ordna om sidor i Bilder till PDF. Att ladda ner flera biblioteksfiler ger nu en ZIP; Safari sparade tidigare bara den sista. (#4876, #4891)
- **Inställningar > Verktyg döljer förval vars basverktyg är avstängt**, och avstängda verktyg förblir avstängda för sina förval. (#4630, #4638, #4465)
- **Adminhälsan rapporterar försenade jobb och uppladdningar som fortfarande kommer in**, och inaktiva instanser slutar vakna varje eller varannan sekund för jobb som inte gör något. (#4797, #4803)
- **Fel säger vad som hände** för saknade motorer, kraschade avkodare, minnesgränser, oläsliga PDF-teckensnitt, för många pixlar och för stora renderingar. Verktygsindatafel bär en kod som gränssnittet översätter. (#4725, #4697, #4735, #4728, #4893, #4898, #5152)
- **Inloggningssidan tabbar från användarnamn till lösenord**, och genererade lösenord är lättare att använda och behålla. (#5389, #5088)

### Buggfixar {#v2-4-0-bug-fixes}

- **Stabilize Video kraschade eller skrev korrupta bildrutor**, oftast vid WebM-indata, på grund av en buffertbugg i libvidstab. Bildrutorna kopieras nu innan de når den. (#4717, #4371)
- **Vissa ljudfiler kunde inte transkriberas** på grund av ett avkodarfel. Uppladdningar konverteras nu först till 16 kHz WAV. När det inte finns tal eller text att hitta säger Transcribe Audio, Auto Subtitles och OCR det i stället för att lämna tillbaka en tom fil. (#5106, #5132)
- **Auto Subtitles på en video utan ljudspår misslyckades som ett serverfel.** Det svarar nu 400 och säger att videon saknar ljud. (#5422)
- **Accurate PDF OCR tog timeout på långa dokument.** Dess tidsgräns skalas nu med sidantalet. (#4674, #4730)
- **Transparenta SVG:er blev helsvarta JPEG:er.** (#4844)
- **TGA-filer avkodades upp och ner**, och EXIF-roterade förhandsvisningar visades i sidled. (#4862, #5163)
- **Compress Video skalförstorade små källor** till målupplösningen. (#4520)
- **Trim Videos snabbläge returnerade klipp längre än det begärda intervallet**, och fönster under 0,1 s avvisas nu med ett tydligt meddelande. (#5032, #5229)
- **Vattenstämplar högre än basbilden misslyckades.** (#4858, #5021)
- **csv-excel kunde göra slut på minnet** vid en stor CSV eller XLSX. Båda riktningarna streamar nu. (#4848, #4860, #4897)
- **json-xml skrev ogiltig XML** för arrayer på toppnivå och nycklar som inte är giltiga XML-namn, och felaktig XML konverterades till delvis utdata. (#4864, #4993, #4928)
- **Rödögonborttagning och brusreducering ignorerade utdataformatet.** (#4933, #4881, #4845)
- **Collage tappade tyst extra bilder.** Det avvisar nu för få och varnar om extra. (#4918)
- **Bulk Rename accepterade filer som inte var bilder.** (#4925)
- **Skannade PDF:er i pdf-to-word** gav tomma dokument. De avvisas nu med ett OCR-erbjudande, och PDF:er med oläsliga teckensnitt misstas inte längre för skanningar. (#4875, #5151, #5002)
- **Batchar över 2 GiB kunde inte läsa sina indata.** (#4682)
- **PDF-verktyg fungerade inte i äldre webbläsare.** (#4686)
- **Pipelines accepterade steg som inte kunde läsa föregående stegs utdata**, och förloppet hoppade från 0 till 100. (#4958, #4944, #4544)
- **Redigerarens kortkommandon gjorde inget över fjärrskrivbord** och i andra verktyg som skickar tangenter utan fysisk tangentkod. (#4915)
- **Streckkodgeneratorn misslyckades med autentisering på.** (#5116)
- **Undertextfiler i UTF-16 avvisades** som ogiltiga. (#5091)
- **En tom numerisk variabel som `PORT=` betydde 0**, vilket band en slumpmässig port eller hävde en gräns. Tom betyder nu oinställd. (#4588)
- **`LOGIN_ATTEMPT_LIMIT=0` och `API_KEYS_RATE_LIMIT_PER_MIN=0` blockerade varje förfrågan**, och `LIBREOFFICE_TIMEOUT_S=0` betydde 120 sekunder. Alla tre behandlar nu 0 som ingen gräns. (#5226)
- **Imagen vägrade uppladdningar när arbetsytan passerade 10 GB.** Den publicerade imagen levereras nu utan arbetsytegräns, som sina andra gränser. (#4867)
- **Timeout-meddelanden för icke-AI-verktyg pratade om GPU:er och modellnedladdningar.** (#4538)
- **Docker-hälsokontrollen ignorerade `PORT`**, så en container på en annan port rapporterades som ohälsosam. (#4533)
- **Postgres över en Unix-socket** kom aldrig förbi startväntan. (#4973, #5198)
- **Ansiktsverktyg misslyckades på ett skrivskyddat rotfilsystem.** (#4711)
- **Att ta bort en roll flyttade dess medlemmar till användarrollen utan att säga det.** Svaret och granskningsloggen listar nu vilka som flyttades. (#5005)

### Uppgraderingsanteckningar {#v2-4-0-upgrade-notes}

Migreringar körs själva vid start. Två är nya:

- **0013 hashar om sessionstoken** på plats, så ingen loggas ut. Om du sedan rullar tillbaka till 2.3.0 måste alla logga in igen.
- **0014 behåller dina lösenordsregler.** Nya installationer accepterar vilket icke-tomt lösenord som helst tills en administratör slår på reglerna under Inställningar > Säkerhet. En installation som redan har användare behåller de gamla standardvärdena (8 tecken, versal, gemen, siffra), och regler som en administratör sparat lämnas orörda. (#5089)

Andra ändringar:

- **Anonym användningsanalys är fortfarande på som standard**, utan fråga vid första start. En administratör kan stänga av den för hela instansen under Inställningar > System > Integritet, och det stoppar allt som skickas till PostHog och Sentry. Medan den är på skickar SnapOtter vilka verktyg och pipelines som körs, hur länge de tar, om de lyckas, felkoder och filantal, plus instansens anonyma id, version, CPU-arkitektur, operativsystem, installationstyp och om den har en GPU. Den skickar aldrig dina filer, deras namn eller sökvägar, deras innehåll, OCR- eller extraherad text, bildmetadata eller kontots identitet. För att starta en ny instans med analysen avstängd, sätt `SNAPOTTER_ANALYTICS_DEFAULT=off` före dess första start. Om servern inte kan läsa inställningen vid start behandlar den nu analysen som avstängd. Detaljerna finns i [telemetriguiden](https://docs.snapotter.com/guide/telemetry). (#5386, #4574)
- **`HOST` måste vara en IP-adress.** tcsh sätter `HOST` till maskinnamnet, så en inbyggd installation som startas från tcsh stannar vid start med ett meddelande. Ta bort variabeln, eller sätt `0.0.0.0` eller `127.0.0.1`.
- **`PUID` och `PGID` stoppar containern om de inte kan tillämpas**, till exempel på en skrivskyddad rot, i stället för att tyst ge `/data` till uid 999. (#4894)
- **Fler verktygsrutter körs på jobbkön.** html-to-image, passfotots genereringssteg och vectorize svarar fortfarande 200 när de blir klara inom det synkrona fönstret, och 202 med ett jobb-id när de inte gör det. Content-aware resize svarar nu alltid 202. Dess avslutade förloppsbildruta bär samma fält som den gamla 200-brödtexten, och indata den inte kan ta emot (över 25 MP, eller mer än 2x förstoring) misslyckas på strömmen med 400 i stället för 422. Skript som bara hanterar 200 bör följa jobbet. Verktygssidorna för [content-aware resize](https://docs.snapotter.com/tools/image/content-aware-resize), [vectorize](https://docs.snapotter.com/tools/image/vectorize), [passfoto](https://docs.snapotter.com/tools/image/passport-photo) och [HTML to image](https://docs.snapotter.com/tools/image/html-to-image) visar svaren. (#5035, #5118, #5019, #5060)
- **API-sökvägarna `compress-image-to-{20,50,100,200,500}kb` är föråldrade.** De fungerar fortfarande. Använd `compress` med `{"mode":"targetSize","targetSizeKb":N}`. (#4475)
- **Nya valfria variabler**: `HOST`, `SNAPOTTER_ANALYTICS_DEFAULT`, `AI_SIDECAR_IDLE_TIMEOUT` (600, `0` håller sidokarret igång), `EMBEDDED_PG_PORT`, `EMBEDDED_REDIS_PORT`, `EMBEDDED_DB_PASSWORDS`, `MAX_SETTINGS_PAYLOAD_KB` (64), `MAX_SUBTITLE_SIZE_MB` (1) och `MAX_METADATA_TAG_LENGTH` (10000). `SNAPOTTER_GPU` och inställningarna `SD15_INPAINT_*` finns nu dokumenterade i [konfigurationsguiden](https://docs.snapotter.com/guide/configuration).

### Tack {#v2-4-0-acknowledgements}

De flesta nya verktyg i den här utgåvan började som en förfrågan från någon som använder SnapOtter.

Kod och bidrag:

- **@theeaashish** ❤️: Fick redigerarens kortkommandon att fungera över fjärrskrivbord och andra verktyg som skickar tangenter utan fysisk tangentkod, och fick Resize att fylla med transparens i format som stöder det. (#4915, #4868, #5289)
- **@mayuriphad** ❤️: Fick undertextverktygen att acceptera UTF-16-filer och gav json-xml ett tydligt 400 för ett icke-skalärt `#text`-värde. (#5091, #5090)
- **@SuranaSanyam** ❤️: Skrev om offline-feedbackmeddelandet på alla 21 språk så att det inte längre beror på analysinställningen, och skärpte testramen utan autentisering. (#4584, #4780, #4455, #4278)
- **@RClaudiuM** ❤️: Fick tomma numeriska variabler som `PORT=` att falla tillbaka på sina standardvärden i stället för att bli 0. (#4588, #4499)
- **@CloudCorpRecords** ❤️: Slutade låta timeout-meddelanden för icke-AI-jobb prata om GPU:er och modellnedladdningar, och namngav inställningen som gäller. (#4538)
- **@dltsum** ❤️: Fick SCIM- och jobbavbrytningsrutterna att kontrollera autentisering innan de läser förfrågans brödtext. (#4635)
- **@hetbhalani** ❤️: Fixade att streckkodgeneratorn tappade sin autentiseringsheader. (#5116)
- **@OpenLucasKaka** ❤️: Fick de 20 översatta telemetriguiderna i linje med den engelska sidan igen. (#4636)
- **zgy** ❤️: Fick Docker-hälsokontrollen och Compose-exemplen att följa `PORT`. (#4533)
- **@mvanhorn** ❤️: Döpte om e2e-skriptet för externa bilder så att det inte kan förväxlas med Docker-testbanan. (#4281)
- **@albanobattistella** ❤️: Italienska översättningsfixar. (#5250)

Buggrapporter:

- **@mahfuz-rahman007** ❤️: Påpekade att imagen levererades med Node 22.23.1, påverkat av CVE-2026-111497, vilket ledde till uppdateringen till Node 22.23.4. (#4254, #4464)

Funktionsförfrågningar och feedback:

- **@gravelfreeman** ❤️: Bad om kalkylatorn för bildförhållande, Convert Case, proportionskalkylatorn och Base64, så att hen kunde sluta klistra in text på tredjepartssajter. Alla fyra levererades. (#762, #763, #764, #880)
- **@pxlnic** ❤️: Bad att Text Overlay skulle radbryta lång text och låta rutan röra sig fritt, vilket blev radbrytning av bildtexter och den dragbara textrutan. (#749, #5044, #5285)
- **@Morethanevil** ❤️: Bad om Unix-socketanslutningar till Postgres, som nu fungerar genom startväntan. (#460, #4973)
- **@OpenLucasKaka** ❤️: Upptäckte att repots hemlighetsvakt flaggade miljöreferenser som slutar med komma eller semikolon. Fixen landade via en maintainer-PR. (#4591, #4596)

Tack också till alla som bad om saker via feedback i appen och vars namn vi inte har: PDF to Markdown (#1096), ljudkonverterarna (#1099), sammanslagning av textfiler (#1101), tidskoder i Trim Video (#728), uträtningsrutnätet (#732), Sony-`.hif`-stöd (#4825), bilder till GIF (#4826), animerad AVIF (#4827), Convert Subtitles (#4828), Optimize SVG (#4829), Convert Font (#4830), fraktetiketter i 4x6 (#4831) och borttagning av PDF-metadata (#4837).

[Full diff på GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v2.3.0...v2.4.0)

---

## v2.3.0 {#v2-3-0}

SnapOtter har just passerat en miljon avbildshämtningar över Docker Hub och GHCR, och 3 000 stjärnor på GitHub. Det är många egenhostade servrar, så den här versionen är vårt tack till alla som kör dem.

Uppgradera snart. 2.3.0 stänger sex säkerhetsrådgivningar, varav en med hög allvarlighetsgrad. Detaljer finns i avsnittet Säkerhet nedan.

Utöver rättningarna finns nya verktyg: en sidredigerare i PDF Multi-Tool, förinställningar för komprimering till en viss storlek med ett klick för bilder och PDF-filer, samt dra-och-släpp-ordning av sidor i Organisera PDF. OCR läser nu arabiska, och pdf-to-text erbjuder OCR när den stöter på en skannad PDF. SnapOtter kan köras under en undersökväg som `/snapotter` bakom en omvänd proxy. Appen behöver inte längre en Postgres-superuser för att köra. Administratörer som blir utelåsta kan återhämta sig från kommandoraden. Resten är ungefär 1 400 rättningar, de flesta för problem som ni rapporterat.

> [!IMPORTANT]
> Alla sex rådgivningar nedan påverkar 2.2.0, och vissa når tillbaka till 2.0.0. Om du delar en instans med andra användare eller exponerar den utanför ditt eget nätverk, uppgradera.

### Säkerhet {#v2-3-0-security}

- **SVG-uppladdningar kunde hoppa över sanering (GHSA-9c7h-xjrp-8gh3, hög).** En SVG som bildavkodaren avvisade lagrades och serverades som den var i stället för att saneras. Påverkade: 2.2.0 och tidigare. Rapporterad av @xaferima. (#1211)
- **Förloppsströmmen för jobb kontrollerade inte vem som frågade (GHSA-ff22-w6x2-fm98, medel).** Den kräver nu inloggning och jobbägarskap. Påverkade: 2.0.0 till och med 2.2.0. (#1750)
- **Nedladdningslänkar för resultat serverade även den ursprungliga uppladdningen (GHSA-jgv3-2jc6-f628, medel).** Påverkade: 2.2.0 och tidigare. Rapporterad av @emirhancatkin. (#3623)
- **Passfoto och bakgrundseffekter litade på ett jobb-ID från klienten (GHSA-3c8g-8v4x-qq9j, medel).** Påverkade: 2.2.0 och tidigare. Rapporterad av @shaoyuuuuu. (#3623)
- **URL-import, uppladdning och förhandsvisning hoppade över kontroller av roll- och API-nyckelbehörighet (GHSA-8xxr-g2w8-7f9r, medel).** Påverkade: 2.2.0 och tidigare. Rapporterad av @nguyenvantiennani. (#3780, #707)
- **SSO-tvång avslöjade användarnamnet för nödinloggning (GHSA-q6fg-vvw9-cr8r, låg).** En nekad lokal inloggning får nu samma 401 som alla andra misslyckade inloggningar. Påverkade: 2.0.0 till och med 2.2.0. (#2148)
- **Postgres körs inte längre som superuser.** Appen ansluter nu med en roll som bara kan läsa och skriva data. Migreringar använder en separat, valfri anslutning. Se Uppgraderingsanteckningar. (#918)
- **Åtgärdade beroenden**: golvversionerna för överskrivning av dompurify och handlebars höjdes till de rättade versionerna. (#4247)

### Nya funktioner {#v2-3-0-new-features}

- **PDF Multi-Tool**: en sidredigerare som ordnar om, duplicerar, roterar och raderar sidor, och hämtar in sidor från andra PDF-filer. Servern sätter ihop den färdiga filen. (#1338)
- **Komprimera till målstorlek med ett klick**: fem förinställningar för bilder (20, 50, 100, 200, 500 KB) och fem för PDF (100, 200, 500 KB, 1 MB, 2 MB). (#1250, #1377)
- **Kör SnapOtter under en undersökväg**: ange `BASE_PATH=/snapotter` så serverar samma avbild därifrån. Resultatlänkar, cookies, SSO-omdirigeringar och API-dokumentationen följer med. (#1252, #1324)
- **Arabisk OCR**: välj arabiska uttryckligen, eller låt autoläget detektera det. Fungerar för OCR av bilder och PDF. (#4130, #4183)
- **pdf-to-text erbjuder OCR** när en PDF, eller en hel batch, saknar textlager, i stället för att returnera en tom fil. (#4142, #4198)
- **Dra-och-släpp-ordning av sidor i Organisera PDF**, med mus och touch. (#1249, #2601)
- **Ordna om filer före en körning med flera filer**: sammanfoga, stitch, collage och de andra verktygen med flera filer behåller den ordning du angett. (#756, #757)
- **Avbryt batch- och pipelinekörningar**, och arbetet stoppas faktiskt på servern. (#807)
- **Återställningskommandon för `snapotter-admin`**: `reset-password`, `create-admin`, `unlock-user` och MFA-återställning, för administratörer som är utelåsta från webbgränssnittet. (#4016)
- **MFA-registrering vid inloggning**: när MFA krävs ställer användare som saknar det in det på stället i stället för att blockeras.
- **Kamerainfångning och en installerbar app**: ta ett foto direkt in i ett verktyg på mobil, och installera SnapOtter som en PWA. (#773)
- **Transparent utfyllnad i redigerarens dialogruta Dukstorlek.** (#4111)
- **Uppdateringsnotiser för administratörer**: när en nyare SnapOtter finns ser administratörer en notis som kan stängas, med en länk till versionsanteckningarna. Kontrollen går via den befintliga analysanslutningen, så den är av när analys är av.

### Förbättringar {#v2-3-0-improvements}

- **Bakgrundsborttagning är snabbare vid upprepade körningar**: modellen förblir laddad mellan förfrågningar i stället för att laddas om varje gång. (#4144)
- **Batchuppladdningar använder mycket mindre minne**: varje fil går till scratch-disk och bearbetas en i taget i stället för att ligga i RAM. (#2687)
- **Installation av AI-paket misslyckas rent och rullas tillbaka** i stället för att lämna en halvinstallerad venv. Installationer av bakgrundsborttagning på Proxmox LXC fungerar igen, och värdar med lite minne får rimliga CPU-gränser innan ett jobb startar. (#2628, #2597, #2526, #2546)
- **GPU-detektering är mer tillförlitlig**: CUDA detekteras via drivrutinen, kort i RTX 50-serien faller tillbaka på CPU i stället för att misslyckas, och hårdvarukodare för video testkörs före användning. (#4225, #4075, #3980, #3983)
- **`MAX_WORKER_THREADS` fungerar nu**. Den tolkades men tillämpades aldrig. (#3249)
- **Långa verktyg får den långa tidsgränsen**: pdf-to-word, compress-pdf, convert-document och innehållsmedveten storleksändring får inte längre för tidig tidsgräns på stora filer. (#3276)
- **Komprimera PDF behåller skanningar läsbara**, och säger till när en målstorlek inte kan nås i stället för att skapa en oläslig fil. (#4112)
- **Misslyckade inloggningar begränsas per användarnamn**: fler än tio på femton minuter ger en 429 med `Retry-After`. (#827)
- **Fel säger vad som gick fel**: saknade binärer, lagringsfel, avslut på grund av minnesbrist och uppladdningsgränser får nu specifika meddelanden i stället för ett nakent 500 eller 422.
- **Granskningsloggen täcker körningar av verktyg, batch och pipeline**, och händelser för användare, roller, team och GDPR registrerar vem som gjorde vad mot vem. (#3991, #3984)
- **All-in-one-containern stannar vid en dålig första uppstart** i stället för att starta om för evigt, och den inbäddade Postgres och Redis har tidsgränser för start. (#3008, #1130)
- **Datum och pluralformer följer ditt språk**, och de sista hårdkodade engelska strängarna är översatta.
- **Finslipning av mobil och redigerare**: reglage, Signera PDF och beskärningslayouter på telefoner, touch-dragning, snabbare pixelpenslar samt Nivåer och Kurvor i ångra och autosparning.

### Buggrättningar {#v2-3-0-bug-fixes}

- **Justera färger kombinerade inställningar fel**: temperatur, mättnad, nyans, kontrast och sepia åsidosatte varandra i stället för att läggas ihop. (#3153, #3120, #3469)
- **Pixelera pixelerade inte**, och PNG-utdata fick tyst sin palett reducerad i bildverktygen. (#709, #716)
- **Animerade GIF och WebP förlorade bildrutor** i flera verktyg, och GIF-paletter och transparens blev fel. (#1184, #1225, #3407, #2573)
- **Roterade uppladdningar förlorade kvalitet**: autoorientering tappade förlustfri kodning, transparens och 16-bitars djup. Animerad WebP roterar nu varje bildruta. (#2384, #2529)
- **TIFF med transparens, AV1 HEIF-filer och flera RAW-format** misslyckades eller tappade alfa. (#2609, #2572, #1120)
- **Storleksändring av redigerarens duk skalade bilden** i stället för att lägga till utrymme runt den. (#2081)
- **Utdatafilnamn blev förvanskade**: `.jpeg` och `.tif` blev något annat, och punktfiler eller namn som upprepar sin filändelse gick sönder. (#3495, #3382)
- **Automatisk sparning i biblioteket ignorerade lagringskvoten**, och lagringsräknare kunde bli negativa. (#2389, #2585)
- **Jobb som fastnade efter en omstart** avgörs nu vid start i stället för att visa "bearbetar" för evigt. (#3219, #3193)
- **OIDC-inloggning gav varje ny användare namnet "admin"**, och inloggningar i iOS Safari slutade på en felsida efter att ha lyckats. (#862, #4021)
- **Inaktiverade lösenordsregler tillämpades ändå** när användare skapades. (#1028)
- **Skadade PDF-filer hängde i 30 sekunder** innan de misslyckades. (#920)
- **Diskkontrollen för AI-paket bad om cirka 18 GB** för att installera ett enda paket. (#1248)
- **Komprimera video misslyckades på skärminspelningar med variabel bildfrekvens.** (#2427)
- **Batchborttagning av bakgrund förlorade färdiga resultat** när webbläsaren försökte om förfrågan. (#2015)
- **Nummerfält i inställningar kunde inte tömmas** under skrivning. (#1449)
- **Att stänga av analys lämnade köade händelser att skickas** ungefär 30 sekunder senare. De släpps nu när du väljer bort. (#4270)

### Uppgraderingsanteckningar {#v2-3-0-upgrade-notes}

Migreringar körs av sig själva vid start. Du behöver inte köra någon SQL.

- **Databasroller.** Den kanoniska Compose-filen ger nu appen en roll som bara kan läsa och skriva data (`DATABASE_URL`) och en separat privilegierad anslutning (`DATABASE_MIGRATION_URL`) som bara används vid uppstart för migreringar och behörigheter. En befintlig Compose-fil fortsätter fungera som förut: lämna `DATABASE_MIGRATION_URL` osatt så kör SnapOtter med en roll. För en distribution som inte är lokal, ange `POSTGRES_APP_PASSWORD` tillsammans med `POSTGRES_PASSWORD`.
- **Strängare startkontroller.** Dessa misslyckades tidigare senare, eller tyst. Nu stoppar de containern med ett meddelande som namnger variabeln: en ogiltig `DEFAULT_LOCALE` (använd en kod som stöds, som `de`, inte `de_DE`), felformaterad `SAML_IDP_SSO_URL`, `SAML_CALLBACK_URL` eller `OIDC_ISSUER_URL` när SSO är på, en ogiltig lista i `TRUST_PROXY`, en felaktig `BASE_PATH` och en `LOG_DIR` som inte går att skriva till.
- **`TRUST_PROXY` tar inte längre ett antal hopp.** Ett tal som `TRUST_PROXY=2` stoppar nu containern vid start i stället för att tyst inte lita på någon proxy. Ange proxyadresserna eller namngivna intervall (standard är `loopback,linklocal,uniquelocal`), `false` när ingen proxy står framför SnapOtter, eller `true` endast när en proxy som du kontrollerar står framför på en publik adress. (#998)
- **`MAX_WORKER_THREADS` får nu effekt.** Om du satte den och inte såg någon förändring förut ser du den nu.
- **Statuskoder i API:et.** Fel i motor och lagring returnerar 503 `ENGINE_UNAVAILABLE` (batchslutpunkter returnerade förut 422). Uppladdningar över gränsen returnerar 413 (var 400). Felformaterad `clientJobId` returnerar 400 och en återanvänd 409 (var 500). Att spela upp din egen pipelinebatch igen returnerar 202. `mode=targetSize` utan `targetSizeKb` returnerar 400. En nekad lokal inloggning under SSO-tvång returnerar 401 i stället för 403 `SSO_ENFORCED`. Begränsade inloggningar returnerar 429 `LOGIN_THROTTLED`. Resultatet från remove-background innehåller inte längre `originalUrl`.
- **Nya valfria variabler**: `BASE_PATH`, `DATABASE_MIGRATION_URL`, `GDPR_EXPORT_TIMEOUT_MS` (15 minuter som standard, `0` inaktiverar), `EMBEDDED_REDIS_TIMEOUT_S` (180) och `EMBEDDED_POSTGRES_TIMEOUT_S` (600).
- **Compose-filer levereras med versionen.** `docker-compose.yml` och `docker-compose-gpu.yml` är bifogade till den här versionen, så du kan ladda ner dem direkt från versionssidan.

### Tack {#v2-3-0-acknowledgements}

En miljon hämtningar betyder många människor som rapporterar buggar, skickar rättningar och berättar vad som saknades. Den här versionen är mestadels deras arbete.

Kod och bidrag:

- **@zakka258** ❤️: Byggde sidredigeraren i PDF Multi-Tool och distribution under undersökväg, två av de största funktionerna i den här versionen, inklusive testerna för autentisering och SSO under en undersökväg. (#1338, #1252, #1324, #1295)
- **@akshat-lakhera** ❤️: Byggde förinställningarna för komprimering av bilder till målstorlek med ett klick, rättade samtidighet och rensning för förhandsvisningar, och hindrade blockerad webbläsarlagring från att få inloggningssnurran att hänga. (#1250, #1368, #2359)
- **@ChrisCreatesNet** ❤️: Lade till ordning av sidor med dra och släpp i Organisera PDF, vilket de först hade bett om i Discussions. (#1249, #965)
- **@drakeo338** ❤️: Tio rättningar genom hela stacken, bland annat att autoorientering behåller format och kvalitet, att SCIM-grupper skapas i en transaktion, AI-installationer under cgroup v2 och att 5xx-fel inte längre maskeras som 422. (#1229, #2014, #1638, #1667)
- **@SuranaSanyam** ❤️: Lade till transparent dukutfyllnad i redigeraren, rättade föråldrade utlåtanden om målstorlek i Komprimera PDF och tillät partiella teamuppdateringar. (#4111, #4112, #1906, #2366, #2367)
- **@thejdubb02** ❤️: Stoppade egenhostade instanser från att skicka värmekartedata, validerade `TRUST_PROXY` vid start i stället för att krascha, och rättade hanteringen av SCIM-gruppnamn och tidsgräns för qpdf. (#1051, #1052, #1053, #993, #994)
- **@88subarno88** ❤️: Gjorde flera 500-fel till riktiga 400- och 409-svar för felformaterade jobb-ID:n och multipart-importer, och rättade tömning av nummerfält i Inställningar. (#1486, #1556, #1603, #1449)
- **@harshoutoftokens** ❤️: Fick streckkodsläsning att fungera offline genom att bunta dess avkodare, rättade att mediaförhandsvisningar visade indata och förbättrade formatsökningen. (#1401, #1512, #1388)
- **@darklabs9** ❤️: Rapporterade och rättade att Komprimera video misslyckades på skärminspelningar med variabel bildfrekvens. (#2426, #2427)
- **@dvd233** ❤️: Exponerade alla RAW-format för kameror som avkodaren stöder, och fick favikonverktyg att dyka upp vid sökning efter ICO. (#1120, #1121)
- **@bercedev** ❤️: Rättade filnamn vars stam upprepar filändelsen, och fick AI att rapportera enheten den faktiskt körs på. (#3382, #3613)
- **@pamod-madubashana** ❤️: Översatte den sista rubriken för MFA som bara fanns på engelska och kopplade in oanvända förloppssträngar. (#1228, #1227)
- **@mvanhorn** ❤️: Rättade dubbel tilldelning av användarnamn vid SAML-inloggning. (#2640)
- **@peremunoz** ❤️: Hindrade streckkodsgenerering från att dölja lagrings- och minnesfel som "Invalid text". (#4057)
- **@mayuriphad** ❤️: Rättade en krasch vid en felformaterad lagrad autentiseringsrubrik för larm. (#3080)
- **@DevShoaib78** ❤️: Rättade stängningen av det polygonala lassot i redigeraren. (#1207)
- **@dltsum** ❤️: Flyttade förloppsvisningar till den delade meddelandekatalogen. (#1262)
- **@albanobattistella** ❤️: Översättningsrättningar. (#1024)
- **@shoaibyazdani** ❤️: Återskapade de visuella baslinjerna för macOS. (#2475)

Säkerhetsrapporter:

- **@xaferima** ❤️: Hittade att SVG-filer som avkodaren avvisade hoppade över sanering, och gick igenom konsekvenserna tillsammans med oss. (GHSA-9c7h-xjrp-8gh3, #1211)
- **@emirhancatkin** ❤️: Hittade att resultatlänkar även serverade den ursprungliga uppladdningen. (GHSA-jgv3-2jc6-f628, #3623)
- **@shaoyuuuuu** ❤️: Hittade att passfoto och bakgrundseffekter litade på ett jobb-ID från klienten. (GHSA-3c8g-8v4x-qq9j, #3623)
- **@nguyenvantiennani** ❤️: Hittade att URL-import hoppade över behörighetskontroller. (GHSA-8xxr-g2w8-7f9r, #3780)
- **tonghuaroot** ❤️: Rapporterade IPv6-förbigångar av SSRF-adresskontrollerna, med fungerande proof of concept. Rättningarna levererades i 2.0.0, och det här tacket är försenat. (#287)

Buggrapporter:

- **@kabo** ❤️: Exemplet `docker-compose.yml` fungerade inte. (#1027)
- **@xromen** ❤️: Skadade PDF-filer som hängde tills qpdf nådde sin tidsgräns på 30 sekunder. (#920)
- **@snmabaur** ❤️: OIDC-inloggning som satte varje profilnamn till "admin". (#862)
- **@CodecNomad** ❤️: Verktyget Oskärpa som duplicerade bilden. (#829)
- **@ohora0923** ❤️ och **@Alexis-VS-CSharp** ❤️: Pixelera fungerade inte. (#678, #775)
- **@mptpro** ❤️: AI-nedladdningen för bakgrundsborttagning som misslyckades. (#714)
- **@dominic427** ❤️: Storleksändring av redigerarens duk skalade bilden i stället för att utöka den. (#2016)
- **@CodeByToast** ❤️: Nummerfält i Inställningar som inte gick att tömma. (#1186)
- **@gioxx** ❤️: Diskkontrollen för AI-paket som krävde cirka 18 GB för ett paket. (#1248)
- **@rekcodocker** ❤️ och **@madmike970** ❤️: Installationer av AI-paket som misslyckades på Proxmox LXC, med containerdetaljerna som hjälpte till att fastställa orsaken. (#1030, #352)
- **@wxf26054** ❤️: Inaktiverade lösenordsregler som ändå tillämpades när användare skapades. (#1028)
- **@ersil** ❤️: iOS Safari som anropade OIDC-återanropet två gånger och hamnade på en felsida efter en lyckad inloggning. (#4021)
- **@casi-3** ❤️: Batchborttagning av bakgrund som förlorade färdiga resultat när webbläsaren spelade upp förfrågan igen, med en exakt diagnos. (#2015)
- **@killervette42** ❤️: GPU-felet för Blackwell på unRaid, vilket ledde till reservläget på CPU för RTX 50-serien. (#120, #4075)

Funktionsönskemål och återkoppling:

- **@photoevents** ❤️: Mätte att bakgrundsborttagning ägnade cirka 11 sekunder åt att ladda modellen och 1 sekund åt inferens, föreslog cachning av sessioner och delade vad de lärt sig av att köra sin egen cache. Det blev sessionscachen i den här versionen. (#768, #776, #4144)
- **@benbou8231** ❤️: Påpekade att importerade filer hamnar i omvänd ordning i verktyg med flera filer, vilket ledde till ändrad ordning före en körning. (#729, #756)
- **@cf3901646** ❤️: Spårade ett brusigt produktionsfel till Postgres felklass 58 och föreslog rättningen. Vi kunde inte slå ihop deras PR utan ett signerat CLA, så vi skrev samma rättning själva. (#4210, #4253)
- **@chiliec** ❤️: Upptäckte att en misslyckad autoorientering sväljdes tyst och att installationsförloppet ignorerade översättningskatalogen. Båda förslagen levererades via PR:er från underhållarna. (#1266, #1416, #1258, #1262)
- **@wahajahmed010** ❤️: Föreslog single-flight för import av enterprise-modulen, rättningen för att samtidiga SCIM-förfrågningar var oeniga om licensen. (#1267, #1283)
- **@chenzeyan54-commits** ❤️: Påpekade att konfigurationsguiden aldrig nämnde överskrivningarna av motorbinärer eller `SNAPOTTER_HW_ACCEL`, som nu är dokumenterade. (#1312, #1696)
- **@aron-intframe** ❤️: Reproducerade en lucka i felhanteringen av exiftool på en ny klon och fann att kapplöpningen om temporär sökväg var värre än ärendet beskrev. (#3458)

Tack också till de i communityn som rapporterade dessa via Discord och e-post och vars namn vi inte antecknade.

[Fullständig diff på GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v2.2.0...v2.3.0)

---

## v2.2.0 {#v2-2-0}

Det mesta i 2.2 är härdning. En icke-administratör med en delegerad roll `users:manage` kunde ta över en instans, och varje verktygsslutpunkt visade sig sakna sin behörighetskontroll. Uppgradera om du kör fler än en användare.

Resten är den långa svansen av egenhosting: nedladdningar som startade och aldrig blev klara, förinställningar som gick sönder när du lade till en andra fil, containrar som kraschloopade medan Postgres fortfarande startade. Två nya verktyg tillkom också. Dokumentationen och webbplatsen är nu översatta till 21 språk, och gränssnittet klarar äntligen WCAG AA-kontrast.

> [!IMPORTANT]
> Om du gav `users:manage` till en icke-administratör via en anpassad roll kunde den rollen ta över administratörskonton i 2.0.0 till och med 2.1.0. Detaljer under Säkerhet.

### Säkerhet {#v2-2-0-security}

- **Behörighetseskalering via en delegerad roll `users:manage` (GHSA-9xgh-95qh-2x7h).** En icke-administratör som hade `users:manage` via en anpassad roll kunde återställa lösenordet för, eller radera, ett konto med högre behörighet, inklusive en inbyggd administratör, och ta över instansen. Lösenordsåterställning och radering av konton verifierar nu anroparens befogenhet över målet, så en delegerad roll kan inte nå över sin egen nivå. Påverkade: 2.0.0 till och med 2.1.0. Rapporterad av 李春来 (Chunlai Li). (#616)
- **Varje verktygsslutpunkt är nu spärrad.** Verktygsåtkomst upprätthölls route för route, så alla 45 handskrivna routes måste komma ihåg samma anrop och ingen av dem gjorde det. En roll utan `tools:use` kunde fortfarande köra image-to-pdf, erase-object, upscale, sign-pdf och resten. Kontrollen finns nu i en enda preHandler som utgår från den matchade routen, så den täcker underlänkar och alla routes som läggs till senare. (#646)
- **Hastighetsbegränsningen kunde kringgås på Docker-installationer.** Avbilden levererades med `TRUST_PROXY=true`, så klientens IP kom från en förfrågningsrubrik och en förfalskad `X-Forwarded-For` gick förbi inloggningsbegränsaren. Standardvärdet är nu en förtroendelista för privata nätverk. (#649)
- **Skrivningar av inställningar kontrolleras per inställning**, inte en gång vid dörren, och konfigurationsimport är nu transaktionell så att en nekad nyckel inte kan lämna en halv konfiguration tillämpad. (#618)
- **Filnamn i biblioteket kan inte lämna sin lagringsrot.** Ett konstruerat lagrat namn, som en skadlig 1.x SQLite-import kopierar ordagrant, kunde läsa eller radera filer utanför filkatalogen. Nåbart först efter att en operatör importerar en SQLite-databas från 1.x som angripare tillhandahållit, vilket är den enda vägen som låter ett lagrat namn väljas. Rapporterad av @Alpastx. (GHSA-55w2-8cqf-w969, #600)
- **Avbrytande av jobb kontrollerar ägarskap**, så en autentiserad användare inte längre kan avbryta en annan användares jobb med dess ID. Rapporterad av @Alpastx. (GHSA-wqxf-gj2p-689x, #599)
- **En ny granskning av hela 2.0-trädet fångade det som ännu var öppet**: en fångad SAML-assertion kunde spelas upp igen, en MFA-utmaning överlevde hur många felaktiga koder som helst, API-nyckelsökningen per förfrågan var en fullständig tabellskanning, `MAX_WORKSPACE_SIZE_GB` var död konfiguration, och SVG-saneraren släppte igenom href:ar med `javascript:` utan citattecken. (#620)
- **Nio publicerade CVE:er rättade**: fast-uri, svgo, sharp och tar transitivt (#619), samt Pillow 12.3.0 (#517). RAW-avkodning på arm64 bygger nu LibRaw 0.22.2 från källkod i stället för att länka en orättad systemkopia. (#649)

### Nya funktioner {#v2-2-0-new-features}

- **Rundad beskärning**: masker med rundade kvadrater och squircle i iOS-stil, med en kontroll för hörnradie. Byggd för favicons och appikoner. (#602)
- **Ta bort GIF-bakgrund**: ta bort bakgrunden från en animerad GIF, WebP eller APNG bildruta för bildruta och få tillbaka en transparent animation. (#502)
- **Lasso och högkvalitetsläge i Objektradering**: dra en frihandsögla i stället för att måla varje pixel, och installera valfritt ett paket för diffusionsinpainting för renare fyllning av stora ytor. (#503, #566)
- **Spara som ny, eller skriv över.** Att redigera en biblioteksfil ersatte förut tyst originalet. Nu väljer du per redigering, och standard behåller det. (#564, #577)
- **Förinställningar för bildförhållande i Ändra storlek.** Välj 1:1, 4:3 eller 16:9 så förblir de två måtten låsta, utan uppskalning. (#530)
- **OCR i två nivåer**: en snabb nivå är inbyggd i avbilden och körs offline utan nedladdning, och en mer exakt körmiljö installeras vid behov. (#519)
- **Skriv var som helst för att söka.** Börja skriva på översikten eller startsidan så hamnar det i sökrutan. (#644)
- **Dokumentation och webbplats på 21 språk**: dokumentationssajten, målsidorna och API-referensen är nu översatta, och ansluter till appens gränssnitt. En ny guide för distribution med låga resurser täcker Raspberry Pi och maskiner med 2 GB. (#548)
- **Tydligare verktygsnamn**: 18 tvetydiga namn kvalificerar sig nu själva, så "Komprimera" blev "Komprimera bild". Verktygs-ID:n och routes är oförändrade, så inget bokmärkt går sönder. (#520)

### Förbättringar {#v2-2-0-improvements}

- **WCAG AA-kontrast i hela gränssnittet**: paletten justerades så att livfull orange stannar på fyllningar medan text och etiketter använder tillgängliga färgtoken, och alla 57 fokusindikatorer klarar nu kravet 3:1 för icke-text. (#567, #574)
- **Uppskalning och bakgrundsborttagning ser inte längre frusna ut**: förloppsindikatorn rör sig under inferens i stället för att parkera på 30 %, och båda verktygen varnar nu för att en värd med enbart CPU är mycket långsammare. (#605, #608)
- **Meddelanden om tidsgräns namnger den verkliga orsaken** och tar hänsyn till värdar med enbart CPU i stället för att skylla på uppladdningen. (#596)
- **SnapOtter väntar på Postgres och Redis vid start** i stället för att kraschloopa, i både Compose och all-in-one-avbilden. En installation på Proxmox LXC startade om 76 gånger innan detta. (#537, #595)
- **Nedladdningar överlever en omvänd proxy**: SnapOtter ber nginx och kompatibla proxyer att inte buffra filsvar, vilket är den vanliga orsaken till att en egenhostad nedladdning startar och aldrig blir klar. (#604, #607)
- **Komprimera PDF landar nära målstorleken**, och säger ärligt till när ett mål är utom räckhåll. (#522)
- **Verktygskontroller på mobil förblir nåbara** nu när appens skal anpassas till den dynamiska visningsytan. (#559)
- **Konvertera ljud har en inställning för samplingsfrekvens.** (#561)
- **Administratörer kan lätta på den minsta lösenordslängden**, ner till 1 för en betrodd LAN-instans. (#543)
- **MFA är självbetjäning**, policyutelåsningen är stängd, och inloggningar via OIDC eller SAML får en riktig MFA-utmaning i stället för en hård blockering. (#531, #536)
- **Ett nakent `Error: Error` namnger nu sin orsak.** Kodningsfel i Sharp, avslut i AI-sidovagnen, utdata från dokumentsidovagnen som inte är JSON och fel vid bakgrundsborttagning kom förut alla med orsaken bortskrubbad. (#532, #534, #535, #538, #612)
- **Hjälpdialogen är översatt.** Dess genvägsetiketter och kom-igång-text var hårdkodad engelska medan färdiga översättningar låg oanvända i alla 21 språkfiler. (#647)

### Buggrättningar {#v2-2-0-bug-fixes}

- **HEIC-filer från iPhone avvisades** som oläsbara innan de nådde avkodaren som hanterar dem. (#631)
- **Konverteringsförinställningar misslyckades på en andra fil**: jpg-to-pdf och dess syskon image-to-pdf, samt pdf-to-png, pdf-to-jpg och pdf-to-tiff, returnerade alla `Tool not found` när du laddade upp två filer. (#633, #643)
- **PDF-konverteringsförinställningar förlorade sin nedladdningsknapp.** (#629)
- **En obegränsad bearbetningstidsgräns respekterades inte**, och avstannade förloppsströmmar återhämtar sig nu i stället för att lämna gränssnittet väntande. (#638)
- **Nedladdningar hängde sig i stället för att misslyckas** när en lagrad fil visade sig vara kortare än sin registrerade längd. (#617)
- **PDF-sidverktyg misslyckades på korta och krypterade filer**: Ta bort sidor hade som standard ett sidintervall som inget dokument under sex sidor har, och lösenordsskyddade PDF-filer misslyckade kryptiskt inuti arbetaren. (#594)
- **PDF till text returnerade tyst en tom fil** för skannade PDF-filer. Den pekar dig nu mot OCR och serverar text som UTF-8. (#603)
- **PDF till Word tappade färgade textblock** och delade upp dem över sidan. (#500)
- **Objektradering lämnade spökrester** och suddade små objekt i bilder med hög upplösning. (#501)
- **Stabilisera video skrev ospelbar utdata** utan faststart. (#593)
- **Reparationer i bildredigeraren**: rotera, vänd, ändra storlek, nivåer, kurvor, filter och låsning av lager. (#597)
- **Signera PDF visade en tom duk** i stället för att rapportera varför en PDF inte kunde laddas. (#545)
- **Filbiblioteket registrerade dimensionerna 0x0** och hoppade över förhandsvisningar för uppladdningar av HEIC, RAW och PSD. (#636, #637)
- **Att installera mer än ett AI-paket** lämnade den delade virtualenv med flera versioner och förstörde tyst tre verktyg. (#649)
- **Konvertering till JXL med kvalitet 1 till 4 gav ett 500**, och en saknad ffmpeg rapporterades till dig som en skadad uppladdning. (#649)
- **Ett tillfälligt Postgres-avbrott strandsatte färdiga jobb**, så att utdata låg kvar på disk utan någon rad som pekade på den. En avstämmare tar nu över det arbetet i stället för att släppa det. (#649)
- **En Redis-slutpunkt som bytte adress låste varje konsument** medan hälsokontroller fortfarande svarade 200. (#649)
- **Rättningar för webbplats och dokumentation**: lokaliserade länkar tappar inte längre fragment av typen `#` eller gemenar `zh-CN`, dokumentationens navigering håller sig inom visningsytan på surfplattor, och ingen av sajterna anropar GitHub API från din webbläsare längre. (#516, #562, #570, #560)

### Uppgraderingsanteckningar {#v2-2-0-upgrade-notes}

Inget att migrera, men två levererade standardvärden ändrades:

- **`TRUST_PROXY` har nu som standard `loopback,linklocal,uniquelocal`** i stället för att lita på varje peer. Docker bridge- och Compose-nätverk ligger inom det intervallet, så de flesta konfigurationer behöver ingen ändring. Om din omvända proxy når SnapOtter från en publik adress, ange `TRUST_PROXY` uttryckligen, annars tillskriver hastighetsbegränsning och granskningsloggar varje förfrågan till proxyn.
- **`MAX_AI_JOBS_PER_USER` har som standard 5** pågående AI-jobb för en fil per användare. AI-körningar av batch och pipeline förblir obegränsade.

Nya valfria inställningar: `DB_STARTUP_TIMEOUT_MS`, `SUBPROCESS_MEMORY_LIMIT_MB` (av som standard) och `GIF_BG_MAX_FRAMES`.

### Tack {#v2-2-0-acknowledgements}

En god del av den här versionen började som någon annans buggrapport.

Kod och bidrag:

- **@mvanhorn** ❤️: Skrev om tidsgränsfelet för remove-background till ett meddelande som säger vad man ska göra åt det, i stället för en naken tidsgräns. (#518, #494)
- **@EuanTop** ❤️: Återställde nedladdningsåtgärden på sidor för PDF-konverteringsförinställningar genom att låta den synkrona routen returnera standardkontraktet för verktygsresultat. (#629, #623)
- **@harshjainnn** ❤️: Diagnostiserade nedladdningen som startar och aldrig blir klar, och föreslog riktningen med socketåterställning som rättningen byggdes på. (#617, #590)

Säkerhetsrapporter:

- **李春来 (Chunlai Li)** ❤️ ([@laijunyue](https://github.com/laijunyue)): Rapporterade privat behörighetseskaleringen via en delegerad roll `users:manage`, med en fullständig analys från källa till sänka och en fungerande exploateringskedja. (GHSA-9xgh-95qh-2x7h, #616)
- **@Alpastx** ❤️ (Alpesh Bhagwatkar): Rapporterade en autentiserad IDOR vid avbrytande av jobb, och en sökvägsgenomgång i lagrade filnamn i biblioteket som nås efter en skadlig SQLite-import från 1.x, med ett fungerande proof of concept för varje. (#599, #600)

Buggrapporter:

- **@riz467** ❤️: Riktiga HEIC-filer från iPhone som avvisades vid validering, med grundorsaken utredd i rapporten. (#622)
- **@coupej** ❤️: PDF-förinställningssidor som hängde för evigt, och jpg-to-pdf som misslyckades så snart en andra fil lades till. Två skilda buggar, korrekt åtskilda. (#623, #627)
- **@linuxuser1** ❤️: `PROCESSING_TIMEOUT_S=0` dokumenterad som obegränsad men begränsad till fem minuter. (#630)
- **@bezibaerchen** ❤️: Konvertera ljud dolde inställningen för samplingsfrekvens som dess egen beskrivning utlovade. (#558)
- **@hell-toupee** ❤️: Paketet för exakt OCR som misslyckades att installeras med ett `libpaddle`-fel. (#505)
- **@Michael1260** ❤️ och **@And-CSH** ❤️: Bekräftade det OCR-installationsfelet oberoende av varandra och fastslog att manuell uppackning fungerar medan installationsprogrammet i appen inte gör det, vilket pekade ut buggen i installationsprogrammet. (#505)
- **@TomErnst1972** ❤️: Att aktivera policyn som kräver MFA låste ute en administratör från sin egen instans. (#515)
- **@thokich** ❤️: Objektradering som gav suddiga, oanvändbara fyllningar, vilket drev både omskrivningen av HD-inpainting och det valfria högkvalitetspaketet. (#141)
- **@Hennie-git** ❤️: En installation på Proxmox LXC som startade om 76 gånger mot en Postgres som ännu inte tog emot anslutningar. (community-scripts/ProxmoxVE#15796)
- **MickLesk** ❤️ (Proxmox VE community-scripts): Gjorde triage av den rapporten i realtid och tog fram diagnosen som starträttningen byggdes på. (#537)

Funktionsönskemål och återkoppling:

- **@LECOQQ** ❤️: Bad om lättare lösenordskomplexitet på en installation för hemmaserver. (#136)
- **@killervette42** ❤️: Bad om en Unraid Community App, nu publicerad i Unraid CA-butiken. (#96)
- **@alienatedsec** ❤️: Påpekade att rättningen där GPU faller tillbaka på CPU var begravd i ett stängt ärende och omöjlig att hitta, vilket är anledningen till att den nu finns i distributionsdokumentationen. (#490, #587)
- **@neilp316** ❤️: Bekräftade GPU-felet för Blackwell på ett RTX 5060 och kartlade en fungerande uppgraderingsväg till CUDA 12.8. (#120)
- **@Roiki11** ❤️: Argumenterade för delad lagring med sökvägsreferenser framför filöverföring över HTTP för AI-beräkning utanför maskinen. (#189)

Tack också till de i communityn som rapporterade dessa via Discord och e-post och vars namn vi inte antecknade: önskemålet om squircle-beskärning (#602), nedladdningen av image-to-PDF som startade och aldrig blev klar (#604, #607), verktyget Radera sidor som fastnade (#594), arabisk text som saknades i pdf-to-text (#603) och diagnosen bakom ONNX GPU-reservläget (#490).

[Fullständig diff på GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v2.1.0...v2.2.0)

---

## v2.0.0 {#v2-0-0}

SnapOtter 2.0 gör bildverktygslådan till en komplett svit för filhantering: över 200 verktyg i fem modaliteter (Bild, Video, Ljud, PDF och Filer), ombyggd på Postgres 17 och en Redis-baserad jobbkö, med ett kommando, `docker run`. Detta är en större version; läs Brytande ändringar före uppgradering från 1.x.

### Nya funktioner {#new-features}

- **Fyra nya verktygsmodaliteter**: Video, Ljud, PDF och Filer ansluter till Bild, vilket tar katalogen till över 200 verktyg.
- **Hållbara bakgrundsjobb**: En Redis-baserad kö (BullMQ) kör varje verktyg som ett spårat jobb med förlopp i realtid via SSE.
- **All-in-one-läge med en container**: Ett `docker run` startar en komplett instans med inbäddad Postgres och Redis.
- **AI-paket vid behov**: Bakgrundsborttagning, OCR, transkribering, uppskalning, ansiktsdetektering och förbättring, objektradering, färgläggning och fotorestaurering installeras från gränssnittet. GPU-acceleration detekteras per ramverk.
- **Signera PDF**: Rita, skriv eller ladda upp en signatur och placera den på en PDF i webbläsaren.
- **Automate**: En visuell pipelinebyggare som kedjar verktyg, med nio färdiga mallar.
- **83 konverteringsförinställningar med ett klick**: Dedikerade konverterare som JPG-till-PNG och MP4-till-GIF med suddig sökning.
- **Lagerbaserad bildredigerare**: En redigerare med Konva på `/editor` med penslar, former, justeringar, filter och kurvor.
- **Filbibliotek**: Spara vilket resultat som helst och återanvänd det som indata till ett annat verktyg.
- Fästa verktyg, zoom och panorering i duken, 21 språk och enterprise-funktioner (OIDC/SSO, SAML, SCIM, S3-lagring, behörigheter per verktyg, granskningsexport, distribuerad spårning).

### Förbättringar {#improvements}

- Avbryt en pågående process. (#137)
- RAW-avkodning i full upplösning via LibRaw, inklusive DNG. (#289)
- Distributioner utan root och med främmande UID (TrueNAS, Unraid, OpenShift, PUID/PGID). (#230, #127)
- Exakt detektering av AI-installation och ett härdat installationsflöde. (#214, #352)
- Härdning av integritet: ingen automatisk utgående trafik till tredje part, plus ett valfritt strikt offline-läge.
- Alltid tillgänglig återkopplingsknapp, även med analys av.

### Buggrättningar {#bug-fixes}

- `RATE_LIMIT_PER_MIN=0` inaktiverar hastighetsbegränsning för verktygsroutes igen. (#271)
- Reparerade sökvägar till AI-virtualenv i Docker-avbilden. (#390)
- Kompatibilitet med sharp 0.35.2+. (#362)
- Rättningar av layout i bildredigeraren: linjaler, fyllningsbeteende, sidopanel och dukstorlek. (#258, #259)
- Slutförde den italienska översättningen. (#231, #206, #425)
- Normalisering av ljud och loudnorm bevarar källans samplingsfrekvens.
- Härdning mot SSRF: numerisk IPv6 CIDR-matchning och en utökad förskanning av URL. (#287)
- Genererade PDF-filer stämplas med SnapOtter som Producer.
- mediapipe installeras på Python 3.13 och Debian 13.

### Brytande ändringar {#breaking-changes}

2.0 ersätter den inbäddade SQLite-databasen med Postgres 17 och lägger till Redis 8 för jobbkön. Dina 1.x-data migreras automatiskt vid första uppstarten, men containerstacken ändrades, så säkerhetskopiera först hela din volym `/data` (1.x kör SQLite i WAL-läge, så den committade datan finns oftast i `snapotter.db-wal`). Välj sedan avbilden med en container (inbäddad Postgres och Redis, endast root) eller Compose-stacken (appen plus Postgres 17 och Redis 8). Se [migreringsguiden](https://github.com/snapotter-hq/SnapOtter/blob/main/MIGRATING.md) och [uppgraderingsguiden](/sv/guide/upgrading).

### Uppgradera {#upgrade}

```bash
docker pull snapotter/snapotter:2.0.0
```

Eller med Docker Compose:

```bash
docker compose pull && docker compose up -d
```

[Fullständig diff på GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v1.17.2...v2.0.0)

---

## v1.17.2 {#v1-17-2}

Nytt verktyg HTML till bild, tillgänglighet enligt WCAG 2.2 AA, säkerhetshärdning från penetrationstester och 5 kritiska Docker-rättningar.

### Nya funktioner {#new-features-1}

- **HTML till bild**: Ta skärmbilder av URL:er eller rå HTML som PNG/JPEG/WebP. Helsidesbilder, anpassade visningsytor, mörkt läge.
- **Docker-konventionen _FILE för hemligheter**: Montera känsliga miljövariabler som filer i stället för klartext. (#205)
- **Enterprise-licensiering och S3-lagring**: Valfri kommersiell licensnyckel och S3-kompatibel objektlagring.
- **Förbättringar i formredigeraren**: Transparens för fyllning/linje, RGBA-färgväljare, streckade linjestilar.
- **Färdigbyggda versionsarkiv**: Ladda ner tarballs från GitHub Releases för installationer utan Docker (Proxmox, bare metal, LXC). (#202)

### Förbättringar {#improvements-1}

- **Tillgänglighet enligt WCAG 2.2 AA**: Hoppa över navigering, fokusfångst, aria-live-regioner, stöd för reducerad rörelse, korrekta kontrastförhållanden. (#209)
- **Anpassning för mobil**: Responsiva inställningar, automatisk återanslutning av SSE vid byte av flik på mobil. (#203, #204)
- **Kvalitet vid bakgrundsborttagning**: Kantutjämning, färgrening, val av utdataformat.
- **Italiensk översättning**: ~145 nya strängar av @albanobattistella. (#206)
- **API-dokumentation per verktyg**: 53 dokumentationssidor med parametrar, exempel och svarsformat.
- **Nedladdning av AI-modeller**: Logik för nya försök med exponentiell backoff för HuggingFace. (#201)

### Buggrättningar {#bug-fixes-1}

- Nya Docker-containrar var helt oanvändbara (hastighetsbegränsningen blockerade alla förfrågningar).
- AI-verktyg för ansiktsdetektering (blur-faces, red-eye-removal, enhance-faces, passport-photo) misslyckades på alla plattformar.
- HEIC-filer var trasiga på ARM (libheif-symbolen stämde inte).
- AI-paketen upscale och restore-photo misslyckades att installeras på ARM.
- OCR använde fel CUDA-version i GPU-containrar.
- Förbigång av SSRF-skyddet via hexadecimala IPv4-mappade IPv6-adresser. (Tack till: @tonghuaroot)
- Avkodning av HEIC från iPhone med extra bilder. (#183, #199)
- Real-ESRGAN CUDA OOM på GPU:er med 8 GB. (#200)
- 6 Sentry-fel i produktion och 7 QA-buggar. (#208)

### Säkerhet {#security}

- 10 fynd från penetrationstest åtgärdade (XFF-förbigång, krascher vid felformaterad JSON, obegränsade pipelines, XSS i granskningsloggen, TRACE-metoden med mera). (#207)
- SSRF-förbigång via hexadecimal IPv6 blockerad. (Tack till: @tonghuaroot)
- Basavbilder i Dockerfile fastlåsta med digest.

### Uppgradera {#upgrade-1}

```bash
docker pull snapotter/snapotter:1.17.2
```

Eller med Docker Compose:

```bash
docker compose pull && docker compose up -d
```

[Fullständig diff på GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v1.17.1...v1.17.2)

---

## v1.17.1 {#v1-17-1}

Livedemo, målsidor per verktyg och en rad finslipningar.

### Nya funktioner {#new-features-2}

- **Livedemo** - [demo.snapotter.com](https://demo.snapotter.com) låter folk prova SnapOtter utan att installera något.
- **Verktygsindex** - Bläddra bland alla över 50 verktyg på `/tools` med sökning och kategorifilter.
- **Över 50 SEO-målsidor** - Varje verktyg har nu en egen målsida med vanliga frågor, användningsfall och jämförelsetabeller.
- **Förhandsvisning av bakgrund** - Reglaget före och efter visar en rutig bakgrund bakom transparenta bilder.
- **Generator för starka lösenord** - Knapp med ett klick i formuläret Lägg till medlemmar.

### Buggrättningar {#bug-fixes-2}

- Infoverktyget för HEIC/HEIF misslyckas inte längre (avkodning i förväg tillagd).
- Installation av AI-modellpaket visar bättre felmeddelanden och respekterar resursgränser.
- Miniatyrer i biblioteket laddas korrekt (autentiseringsrubriker saknades).
- Rullgardinsmenyer klipps inte längre i tabellerna Personer och Team i inställningarna.
- Procentsatsen för storleksjämförelse är dold i verktyg som inte komprimerar.
- Dubbel länk till integritetspolicyn borttagen.
- Italiensk översättning tillagd för inställningarna för AI-funktioner.
- Omdöpta Lucide-ikoner uppdaterade (Wand2, Columns).

### Infrastruktur {#infrastructure}

- OpenSSF Scorecard härdad från 4,3 till ~7,0.
- CI-tester parallelliserade i 4 shards med nedskalade testunderlag.
- 41 beroendeuppdateringar.

### Uppgradera {#upgrade-2}

```bash
docker pull snapotter/snapotter:1.17.1
```

Eller med Docker Compose:

```bash
docker compose pull && docker compose up -d
```

[Fullständig diff på GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v1.17.0...v1.17.1)

---

## v1.17.0 {#v1-17-0}

Fem nya verktyg, en komplett bildredigerare, SSO-inloggning, 20 språk. Borde förmodligen ha varit tre separata versioner, men här är vi.

### Nya funktioner {#new-features-3}

- **Bildredigerare** - Lager, penslar, former, justeringar, filter, kurvor, kortkommandon. Körs i din webbläsare, bearbetar på din hårdvara.
- **OIDC / SSO-autentisering** - Logga in med Google, GitHub, Okta eller valfri OpenID Connect-leverantör. Ange några miljövariabler så använder ditt team sina befintliga konton.
- **Memegenerator** - 100 inbyggda mallar med textrendering via opentype.js. Eller ladda upp din egen bild.
- **Beautify** - Släpp in en skärmbild, få ut en polerad bild. Enhetsramar (macOS, Windows, webbläsare), skuggor, gradienter, förinställningar för sociala medier.
- **Simulering av färgblindhet** - Förhandsgranska hur bilder ser ut med protanopi, deuteranopi, tritanopi och andra färgseendeavvikelser.
- **Rättning av PNG-transparens** - Detekterar falskt transparenta PNG-filer och rättar dem med BiRefNet HR-matting. Valfri borttagning av vattenstämpel via LaMa-inpainting.
- **AI-utvidgning av duk** - Utöka bildens gränser med AI-fyllning. Tre kvalitetsnivåer (snabb, balanserad, kvalitet) beroende på hur mycket GPU-tid du vill byta mot.
- **20 språk** - Arabiska, kinesiska (förenklad/traditionell), tjeckiska, nederländska, franska, tyska, hindi, indonesiska, italienska, japanska, koreanska, polska, portugisiska, ryska, spanska, thai, turkiska, ukrainska, vietnamesiska. RTL fungerar för arabiska.
- **URL-import** - Klistra in URL:er i släppzonen eller massimportera från en lista. Hämtning på serversidan med SSRF-skydd.
- **Radering över flera filer** - Rita raderingsmasker över flera bilder och bearbeta alla med ett klick. Penseldrag finns kvar per bild.
- **Import/export av pipelines** - Spara verktygskedjor som JSON och dela dem med andra.
- **17 nya RAW-format för kameror** via exiftool, plus indata för QOI, JP2, EPS, DDS, CUR, DPX, FITS, PPM/PGM/PBM, SVGZ och APNG. Nya utdatakodekar för BMP, ICO, JP2, QOI. Export till AVIF, TIFF, GIF, JXL och PSD återvunnen från en förlorad gren.

### Förbättringar {#improvements-2}

- **Bildförbättring** - Ersatte den gamla pipelinen med CLAHE + normalisering + gamma. Ny omkopplare Deep Enhance använder AI-modellen för mer aggressiva resultat.
- **Återställ foto** - Detektering av repor omskriven med 8-vinkels Otsu-filtrering. LaMa-inpainting körs nu i originalupplösning.
- **Exotiska format överallt** - OCR, image-to-PDF, favicongenerator, komposition, stitch och vektorisering avkodar nu alla HEIC, RAW och PSD.
- **Komprimera** - Toleransen för målstorlek skärptes från 5 % till 1 %. Målstorlek är standardläget. Lade till stegknappar och väljare för enheten KB/MB.
- **Sentry-uppstädning** - 644 händelser som inte gick att åtgärda filtrerades bort. Riktiga fel hanteras nu korrekt.
- **GPU-detektering** - Bättre diagnostik för containrar där CUDA finns men nvidia-smi saknas.
- **Läge utan autentisering** - Anonym användare läggs in i databasen med administratörsroll. API-nycklar, pipelines och användarfiler går inte längre sönder på FK-begränsningar.
- **Över 2 705 nya tester** över enhets-, integrations- och E2E-tester.

### Buggrättningar {#bug-fixes-3}

- Uppskalning på CPU får inte längre tidsgräns på NAS-lådor och lågeffekthårdvara.
- Logotyp i QR-kod får inte längre förhandsvisningen att försvinna permanent.
- Överflöd vid beskärning rättat för höga porträttbilder.
- TIFF-filer med alfa tvingar nu korrekt PNG-utdata i stället för att ge korruption.
- Avkodning av HDR/EXR konverterar till 8 bitar före CLAHE, vilket rättar avkodningsfel.
- Indatabuffertar för ansiktslandmärken konverteras till PNG före Python-sidovagnen, vilket rättar krascher.
- Hitta dubbletter hanterar batchar med blandade format och nätverksfel.
- Förhandsvisningen i Beautify uppdateras i realtid.
- Förloppsindikatorer för stitch och vektorisering.
- SVGZ hanteras av SVG-till-raster.
- Filnamn med icke-ASCII-tecken rättade via procentkodad rubrik X-File-Results.

### Uppgradera {#upgrade-3}

```bash
docker pull snapotter/snapotter:1.17.0
```

Eller med Docker Compose:

```bash
docker compose pull && docker compose up -d
```

[Fullständig diff på GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v1.16.0...v1.17.0)

---

## v1.14.0 {#v1-14-0}

Enhetlig Docker-avbild med automatisk GPU-detektering. En avbild hanterar både CPU- och GPU-arbetslaster. Förenklade compose till en enda fil med loggrotation. Förhandsnedladdning av modeller omfattar nu verifiering och ett rökprov.

---

## v1.13.0 {#v1-13-0}

Rollbaserad åtkomstkontroll (RBAC). 14 detaljerade behörigheter, tre inbyggda roller (admin, editor, user), stöd för anpassade roller. Behörighetskontroller på alla API-routes. Flikar i gränssnittet filtreras efter användarens behörigheter.

---

## v1.12.0 {#v1-12-0}

Verktyget PDF till bild. Konvertera PDF-sidor till PNG, JPEG, WebP eller TIFF med anpassad DPI. Enhetlig Docker-avbild med automatisk GPU-detektering.

---

## v1.11.0 {#v1-11-0}

Automatiskt genererad llms.txt via vitepress-plugin-llms för AI-vänlig dokumentation.

---

## v1.10.0 {#v1-10-0}

Innehållsmedveten storleksändring (seam carving) med ansiktsskydd. Ändra storlek på bilder samtidigt som viktigt innehåll bevaras.

---

## v1.9.0 {#v1-9-0}

Verktyget Stitch / Kombinera. Foga samman bilder sida vid sida, staplade lodrätt eller i ett anpassat rutnät.

---

## v1.8.0 {#v1-8-0}

Verktyget Redigera metadata. Visa och redigera EXIF-, IPTC- och XMP-metadata med ett detaljerat gränssnitt för att ta bort eller behålla.

---

## Äldre versioner {#older-releases}

För den fullständiga ändringsloggen på commit-nivå, inklusive patchversioner, se [GitHub Releases](https://github.com/snapotter-hq/snapotter/releases).
