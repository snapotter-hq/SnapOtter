---
description: "Referens för AI-motorn med alla lokala ML-verktyg. Bakgrundsborttagning, uppskalning, OCR, ansiktsdetektering, fotorestaurering och mer."
i18n_source_hash: f061640f805e
i18n_provenance: machine
i18n_output_hash: da6c2a0b7335
i18n_hash_version: 2
---

# Referens för AI-motorn {#ai-engine-reference}

`@snapotter/ai`-paketet koordinerar inbyggda verktyg och Python-körtider för lokala ML-operationer. De flesta ML-verktyg använder en ihållande Python sidecar för snabba varma starter. OCR är avsiktligt separat: `fast` anropar den ursprungliga binära Tesseract, medan `balanced` och `best` använder en dedikerad beständig JSONL dispatcher fästad till den aktiva oföränderliga RapidOCR-generationen under `/data/ai/v3`. Varje begäran innehåller en generation lease. Under en uppgradering kör SnapOtter en smoke test på kandidaten före aktivering, växlar atomärt till den nya dispatcher och dränerar sedan den gamla generationen före garbage collection.

NVIDIA CUDA upptäcks automatiskt och används av körtider som stöder det. OCR använder CPU på varje värd, inklusive system med NVIDIA GPU:er, och undviker CUDA och drivrutinskoppling för detta verktyg.

Acceleration via Intel/AMD-iGPU genom VA-API, Quick Sync eller OpenCL stöds inte för AI-inferens idag. Att mappa `/dev/dri` in i en container accelererar inte dessa Python-sidecar-verktyg om inte en CUDA-kapabel NVIDIA-GPU finns tillgänglig.

21 Python-sidecar-AI-verktyg över fyra modaliteter (bild, ljud, video, dokument), plus 2 verktyg med valfria AI-funktioner. Alla modeller körs lokalt - ingen internetuppkoppling krävs efter den första nedladdningen av modellerna.

## Arkitektur {#architecture}

```
Node.js Tool Route
      |
      v
 @snapotter/ai bridge.ts
      | (stdin/stdout JSON + stderr progress events)
      v
 +-- Native Tesseract + Ghostscript (fast image/PDF OCR)
 |
 +-- Isolated OCR runtime (persistent JSONL dispatcher)
 |     `-- RapidOCR + ONNX Runtime CPU + pinned PP-OCR models
 |
 `-- Python dispatcher (persistent process, "ai" profile)
      |
      |-- remove_bg.py        (rembg / BiRefNet)
      |-- upscale.py          (RealESRGAN)
      |-- inpaint.py          (LaMa ONNX)
      |-- outpaint.py         (LaMa canvas expansion)
      |-- detect_faces.py     (MediaPipe)
      |-- face_landmarks.py   (MediaPipe landmarks)
      |-- enhance_faces.py    (GFPGAN / CodeFormer)
      |-- colorize.py         (DDColor)
      |-- alt_text.py         (BLIP image captioning)
      |-- noise_removal.py    (SCUNet / tiered denoising)
      |-- red_eye_removal.py  (landmark + color analysis)
      |-- restore.py          (scratch repair + enhancement + denoising)
      |-- transcribe.py       (faster-whisper speech-to-text)
      |-- stem_separation.py  (Demucs music stem separation)
      +-- install_feature.py  (on-demand bundle installer)
```

En separat "docs"-dispatcherprofil ersätter AI-tillåtelselistan med skript för dokumentbearbetning (`doc_pagecount`, `doc_health`, `doc_flatten`, `doc_redact`, `doc_text`, `doc_to_word`, `doc_metadata`, `doc_html_pdf`) och hoppar över tunga ML-importer.

**Tidsgränser:** 300 s som standard; OCR och BiRefNet-bakgrundsborttagning får 600 s.

## Funktionspaket {#feature-bundles}

AI-modeller paketeras efter delad beroendestack, inte ett arkiv per verktyg. Ett funktionspaket kan aktivera flera verktyg när de använder samma modellfamilj, Python-wheels eller inbyggda bibliotek. Detta håller den utgivna Docker-avbildningen mindre och undviker att lagra dubbletter av samma modeller för bakgrundsmattning, ansiktsdetektering, OCR, restaurering och tal.

Docker-avbildningen levereras med applikationen plus den gemensamma körtidsmiljön. Stora modellarkiv laddas ned vid behov till den beständiga volymen `/data/ai` och återanvänds sedan av alla verktyg som behöver dem. Om ett paket redan är installerat eftersom ett annat verktyg behövde det, laddas det paketet inte ned igen när ett nytt beroende verktyg aktiveras.

De flesta AI-verktyg kräver ett eller flera funktionspaket innan de kan köras. Administratörsgränssnittet installerar dessa med hjälp av `POST /api/v1/admin/tools/:toolId/features/install`, vilket löser hela paketlistan, hoppar över paket som redan är installerade och köar endast de saknade nedladdningarna. Till exempel, aktivering av Passfoto på en ny instans köer `background-removal` och `face-detection`; aktivera det efter att bakgrundsborttagning redan är installerat köer endast `face-detection`. OCR är undantaget eftersom `fast` inte behöver något pack; installera dess valfria exakta körtid genom UI eller `POST /api/v1/admin/features/ocr/install`.

| Paket | Storlek | Minsta CPU-minne | Delad beroendegrupp | Verktyg som använder det |
|--------|------|------------------|-------------------------|-------------------|
| `background-removal` | 4-5 GB | 4 GB RAM (~2,5 GB ledigt) | rembg / BiRefNet bakgrundsmattning | remove-background, passport-photo, transparency-fixer, background-replace, blur-background |
| `face-detection` | 30-60 MB | 2 GB RAM (~0,5 GB ledigt) | MediaPipe ansiktsdetektering och landmärken | blur-faces, red-eye-removal, smart-crop |
| `object-eraser-colorize` | 1-2 GB | 4 GB RAM (~2 GB ledigt) | LaMa inpainting/outpainting och DDColor | erase-object, colorize, ai-canvas-expand |
| `inpaint-hq` | 5-7 GB | 8 GB RAM (~6 GB ledigt) | högkvalitativ inpainting med Stable Diffusion 1.5 | erase-object (`qualityMode: "hq"`) |
| `upscale-enhance` | 5-6 GB | 4 GB RAM (~2,5 GB ledigt) | RealESRGAN, GFPGAN / CodeFormer, brusreducering | upscale, enhance-faces, noise-removal |
| `blip-image-captioning` | 2-3 GB | 4 GB RAM (~3 GB ledigt) | Salesforce BLIP image captioning | alt-text |
| `photo-restoration` | 4-5 GB | 4 GB RAM (~3 GB ledigt) | pipeline för reparation av repor och restaurering | restore-photo |
| `ocr` | ~208-234 MiB nedladdning / ~409-488 MiB installerad | 4 GiB konfigurerat effektivt minne (`fast` körs på 2 GB) | Tillval RapidOCR 3.9.1, ONNX Runtime 1.20.1 och stiftade PP-OCR-modeller | ocr, ocr-pdf (endast `balanced` och `best`) |
| `transcription` | 800-900 MB | 4 GB RAM (~2 GB ledigt) | faster-whisper tal-till-text-modeller | transcribe-audio, auto-subtitles |
| `stem-separation` | 2-3 GB | 4 GB RAM (~4 GB ledigt) | Demucs htdemucs and htdemucs_ft music stem separation | stem-separation |

Verktyg med beroenden över flera paket:

| Verktyg | Nödvändiga paket | Varför |
|------|------------------|-----|
| `passport-photo` | `background-removal`, `face-detection` | Tar bort bakgrunden och använder sedan ansiktslandmärken för att beskära bilden enligt reglerna för pass- och ID-foton. |
| `enhance-faces` | `upscale-enhance`, `face-detection` | Detekterar ansikten innan GFPGAN- eller CodeFormer-förbättring körs på de valda ansiktsregionerna. |

Ett verktyg är endast tillgängligt när alla dess nödvändiga paket är installerade. Två paket är valfria i stället för obligatoriska: OCR:s inbyggda `fast`-nivå förblir tillgänglig utan OCR-paketet, och `erase-object` körs på LaMa-modellen i `object-eraser-colorize` oavsett om `inpaint-hq` är installerat; det valfria `inpaint-hq`-paketet uppgraderar det bara till det diffusion-baserade läget för hög kvalitet. Delinstallationer är giltiga och hanteras inkrementellt: installerade paket återanvänds, saknade paket visas som nedladdningar och installationer i kö körs en i taget så att den delade Python-miljön inte ändras samtidigt.

### Ladda ned via en spegel {#downloading-through-a-mirror}

Paketarkiv och den exakta OCR-körtiden laddas ned från huggingface.co. Där den värden är blockerad eller långsam anger du `HF_ENDPOINT` på appcontainern till en Hugging Face-spegel, till exempel `HF_ENDPOINT=https://hf-mirror.com`. Varje paketnedladdning och OCR-körtiden använder den, inklusive reservnedladdaren och länken för manuell nedladdning i ett installationsfel. Använd en `https`-URL utan inloggningsuppgifter; installationen av OCR-körtiden vägrar allt annat. Integriteten beror inte på spegeln: varje paketarkiv kontrolleras mot sin SHA-256 och OCR-körtidens index är signerat, så en spegel som serverar ändrade filer får installationen att misslyckas. Undantaget är `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1`: körtidsnedladdningar som fyller i en saknad modellvikt använder också `HF_ENDPOINT`, och dessa vikter är inte checksummeverifierade, så kombinera de två bara med en spegel du litar på. Om servern i stället når internet via en proxy, se [Utgående proxy och privat CA](/sv/guide/deployment#outbound-proxy-and-private-ca).

### Installera alla paket på en gång {#installing-every-bundle-at-once}

Under Inställningar > AI-funktioner finns knappen **Installera alla** som köar varje paket som värden kan köra. Den hoppar över allt som redan är installerat, hoppar över paket som rapporteras vara inkompatibla med värden och gör ett nytt försök med ett misslyckat paket innan den går vidare. För en vanlig instans är den knappen hela svaret, och inget av det nedan behövs.

Räkna med disken först. Tillsammans är paketen ungefär 24-30 GB installerade, och de hamnar i `/data/ai` på datavolymen i stället för i avbildningen, så de överlever `docker compose down` och att containern skapas om. Du installerar dem en gång per värd, inte en gång per uppgradering.

För oövervakad provisionering där ingen kommer att klicka på något, POST:a varje paket till installationsslutpunkten med en administratörs-API-nyckel. Servern köar dem, så skicka alla tio utan att vänta:

```bash
KEY=si_your_admin_key
for b in background-removal face-detection object-eraser-colorize inpaint-hq \
         upscale-enhance blip-image-captioning photo-restoration ocr transcription \
         stem-separation; do
  curl -sX POST -H "Authorization: Bearer $KEY" \
    http://localhost:1349/api/v1/admin/features/$b/install
done
```

Varje anrop returnerar `202` med ett `jobId` och en `queued`-flagga: `false` för den som startar direkt, `true` för resten. Ett paket som redan är installerat returnerar `409` och kan ignoreras, vilket gör loopen körbar igen. Polla `GET /api/v1/features` för förloppet; varje paket läses som `installed` när körningen är klar.

Två saker att förvänta sig. Paketet `ocr` kör en förkontroll av värdkompatibilitet och vägrar värdar under sitt signerade minimum, så det kan misslyckas medan de andra sju lyckas (se [Exakt OCR runtime installation](#accurate-ocr-runtime-installation)). Och `POST /api/v1/admin/features/reset` returnerar `409` medan en installation pågår, så en körning som är halvvägs måste bli klar eller containern måste startas om innan miljön kan rensas.

`AI_PRELOAD_BUNDLES` på appcontainern köar samma installationer vid start, och `snapotter-features preload --bundles all` kör dem en gång i en körande container, båda utan adminkyckel (se [AI-verktyg](/sv/guide/configuration#ai-tools)).

### Exakt OCR runtime installation {#accurate-ocr-runtime-installation}

Det exakta OCR-paketet är en plattformsspecifik körtid för den officiella Linux amd64- eller Linux arm64-behållaren. Båda byggena använder Python 3.12. Båda byggen kör RapidOCR genom ONNX Runtime:s `CPUExecutionProvider`, så samma paket fungerar på endast CPU- och NVIDIA Docker-värdar. Den exakta körtiden kräver minst 4 GiB effektivt minne: den konfigurerade behållarens cgroup-gräns, annars värdminne. Ett system under det signerade kompatibilitetsminimum avvisas före nedladdning. Detta krav gäller inte för inbyggd Fast OCR. Bare-metal-builds avvisas eftersom deras libc och Python ABI inte kan härledas säkert; Snabb OCR förblir tillgänglig när värden tillhandahåller Tesseract och Ghostscript. Fast stöder `auto`, `en`, `de`, `es`, `fr`, `zh` och `ja`, men inte koreanska (`ko`) eller arabiska (`ar`). Koreanska och arabiska kräver därför en exakt körtid som stöds och nivån `balanced` eller `best`; värdar som inte stöds får ett uttryckligt inkompatibilitetssvar i stället för en tyst Fast-reserv.

Den valfria artefakten är cirka 208-234 MiB komprimerad och 409-488 MiB extraherad, beroende på arkitektur. Det signerade indexet binder de exakta komprimerade och extraherade byteantalerna som upprätthålls av installationsprogrammet. Inbyggd Tesseract lägger till cirka 25 MiB till den officiella bilden och behöver inga filer i `/data/ai`.

Onlineinstallation hämtar ett signerat releaseindex och den exakta innehållsadresserade artefakten för den aktuella plattformen. SnapOtter verifierar Ed25519 indexsignatur, artefaktstorlek, SHA-256 sammanfattning, modellsammandrag, sökvägar, fillägen och iscensatta smoke test innan den nya generationen atomärt aktiveras. En misslyckad installation lämnar den tidigare friska generationen aktiv.

För installation med luftgap, ladda upp både releasens `ocr-runtime-index.json` och matchande OCR runtime-arkiv till `POST /api/v1/admin/features/import` med hjälp av flerdelade fält som heter `index` och `archive`. Offlineimport tillämpar samma signatur-, hash-, extraktions-, kompatibilitets- och röktestkontroller som onlineinstallation; ett arkiv utan dess betrodda signerade index avvisas.

---

## Bakgrundsborttagning {#background-removal}

**Verktygsrutt:** `remove-background`
**Modell:** rembg med BiRefNet (standard) eller U2-Net-varianter

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `model` | string | - | Modellvariant (valfri åsidosättning) |
| `backgroundType` | string | `"transparent"` | En av: `transparent`, `color`, `gradient`, `blur`, `image` |
| `backgroundColor` | string | - | Hexfärg för enfärgad bakgrund |
| `gradientColor1` | string | - | Första gradientfärgen |
| `gradientColor2` | string | - | Andra gradientfärgen |
| `gradientAngle` | number | - | Gradientvinkel i grader |
| `blurEnabled` | boolean | - | Aktivera oskärpeeffekt på bakgrunden |
| `blurIntensity` | number (0-100) | - | Oskärpans intensitet |
| `shadowEnabled` | boolean | - | Aktivera slagskugga på motivet |
| `shadowOpacity` | number (0-100) | - | Skuggans opacitet |
| `outputFormat` | string | - | Utdataformat: `png`, `webp` eller `avif` |
| `edgeRefine` | integer (0-3) | - | Nivå för kantförfining |
| `decontaminate` | boolean | - | Ta bort färgblödning från kanter |

## Bakgrundsutbyte {#background-replace}

**Verktygsrutt:** `background-replace`
**Modell:** rembg / BiRefNet (delas med remove-background)

Tar bort bakgrunden och ersätter den med en enfärgad färg eller gradient.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `backgroundType` | `"color"` \| `"gradient"` | `"color"` | Bakgrundsläge |
| `color` | string | `"#ffffff"` | Bakgrundens hexfärg (när `backgroundType` är `color`) |
| `gradientColor1` | string | - | Första gradientens hexfärg |
| `gradientColor2` | string | - | Andra gradientens hexfärg |
| `gradientAngle` | integer (0-360) | `180` | Gradientvinkel i grader |
| `feather` | integer (0-20) | `0` | Radie för kantutjämning |
| `format` | `"png"` \| `"webp"` | `"png"` | Utdataformat |

## Oskärp bakgrund {#blur-background}

**Verktygsrutt:** `blur-background`
**Modell:** rembg / BiRefNet (delas med remove-background)

Gör bakgrunden oskarp samtidigt som motivet hålls skarpt.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `intensity` | integer (1-100) | `50` | Oskärpans intensitet |
| `feather` | integer (0-20) | `0` | Radie för kantutjämning |
| `format` | `"png"` \| `"webp"` | `"png"` | Utdataformat |

## Bilduppskalning {#image-upscaling}

**Verktygsrutt:** `upscale`
**Modell:** RealESRGAN (med Lanczos-reserv när den inte är tillgänglig)

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `scale` | number | `2` | Uppskalningsfaktor |
| `model` | string | `"auto"` | Modellvariant |
| `faceEnhance` | boolean | `false` | Kör en GFPGAN-ansiktsförbättring |
| `denoise` | number | `0` | Styrka på brusreducering |
| `format` | string | `"auto"` | Åsidosättning av utdataformat |
| `quality` | number | `95` | Utdatakvalitet (1-100) |

## OCR / Textextraktion {#ocr-text-extraction}

**Verktygsrutt:** `ocr`
**Modeller:** Tesseract (`fast`); RapidOCR med PP-OCRv6 små modeller (`balanced`); PP-OCRv6 mellanmodeller med kalibrerad variantpoäng (`best`)

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `quality` | `"fast"` \| `"balanced"` \| `"best"` | Dynamisk | Bearbetningsnivå. Om quality utelämnas väljs den högsta tillgängliga nivån i denna ordning: `best`, `balanced`, `fast`. Koreanska och arabiska väljer aldrig `fast`; utan en exakt nivå returneras installations- eller kompatibilitetsfelet för den exakta körtiden |
| `language` | string | `"auto"` | Språk: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `ar`. Fast stöder inte `ko` eller `ar` |
| `enhance` | boolean | Tierberoende | Förbättra den lokala kontrasten. Fast applicerar det direkt; exakta nivåer behåller varianten endast när kalibrerad poängsättning förbättrar OCR. Aktiverat som standard för Best |
| `engine` | string | - | Utfasat kompatibilitetsalias. Mappar `tesseract` till `fast` och det äldre `paddleocr`-värdet till `balanced`; det laddar inte PaddlePaddle |

Returnerar extraherad text plus härkomstmetadata: motor, begärd och faktisk kvalitet, enhet, leverantör, försämringstillstånd, varningar och körtid/modellversioner för exakt OCR när tillämpligt. Explicita kvalitetsförfrågningar faller aldrig tillbaka till en annan nivå. Om `balanced` eller `best` är otillgängliga, returnerar API `FEATURE_NOT_INSTALLED` eller `FEATURE_INCOMPATIBLE` i stället för att köra `fast` tyst. Explicit Fast eller det äldre `tesseract` med koreanska eller arabiska returnerar `FEATURE_INCOMPATIBLE`, `compatibilityReason`: `fast-korean-unsupported` eller `fast-arabic-unsupported` och hänvisning till det exakta paketet innan ett jobb köas.

## PDF-OCR {#pdf-ocr}

**Verktygsrutt:** `ocr-pdf`
**Modeller:** Samma nivåsystem som bild-OCR

Extraherar text från inskannade PDF-dokument med AI-driven OCR, sida för sida.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `quality` | `"fast"` \| `"balanced"` \| `"best"` | Dynamisk | Bearbetningsnivå. Om quality utelämnas väljs den högsta tillgängliga nivån i denna ordning: `best`, `balanced`, `fast`. Koreanska och arabiska väljer aldrig `fast`; utan en exakt nivå returneras installations- eller kompatibilitetsfelet för den exakta körtiden |
| `language` | string | `"auto"` | Språk: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `ar`. Fast stöder inte `ko` eller `ar` |
| `pages` | string | `"all"` | Sidval: `"all"`, `"1-3"`, `"1,3,5"` |
| `enhance` | boolean | Tierberoende | Förbättra den lokala kontrasten. Fast applicerar det direkt; exakta nivåer behåller varianten endast när kalibrerad poängsättning förbättrar OCR. Aktiverat som standard för Best |
| `engine` | string | - | Utfasat kompatibilitetsalias. Mappar `tesseract` till `fast` och det äldre `paddleocr`-värdet till `balanced`; det laddar inte PaddlePaddle |

Samma regler om ingen nedgradering och koreansk och arabisk kompatibilitet gäller för PDF-OCR. PDF-sidor rastreras före igenkänning, och en begäran kan välja högst `MAX_OCR_PDF_PAGES` sidor (50 som standard; 0 betyder obegränsat).

## Oskärp ansikten / PII {#face-pii-blur}

**Verktygsrutt:** `blur-faces`
**Modell:** MediaPipe ansiktsdetektering

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `blurRadius` | number (1-100) | `30` | Radie för gaussisk oskärpa |
| `sensitivity` | number (0-1) | `0.5` | Konfidenströskel för detektering |

## Ansiktsförbättring {#face-enhancement}

**Verktygsrutt:** `enhance-faces`
**Modeller:** GFPGAN, CodeFormer

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `model` | `"auto"` \| `"gfpgan"` \| `"codeformer"` | `"auto"` | Förbättringsmodell |
| `strength` | number (0-1) | `0.8` | Styrka på förbättring |
| `sensitivity` | number (0-1) | `0.5` | Tröskel för ansiktsdetektering |
| `onlyCenterFace` | boolean | `false` | Förbättra endast det mest centrala ansiktet |

## AI-kolorering {#ai-colorization}

**Verktygsrutt:** `colorize`
**Modell:** DDColor (med OpenCV DNN-reserv)

Omvandlar svartvita eller gråskalefoton till fullständig färg.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `intensity` | number (0-1) | `1.0` | Styrka på färgmättnad |
| `model` | `"auto"` \| `"ddcolor"` \| `"opencv"` | `"auto"` | Modellvariant |

## Brusreducering {#noise-removal}

**Verktygsrutt:** `noise-removal`
**Modell:** SCUNet (nivåindelad pipeline för brusreducering)

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `tier` | `"quick"` \| `"balanced"` \| `"quality"` \| `"maximum"` | `"balanced"` | Bearbetningsnivå |
| `strength` | number (0-100) | `50` | Styrka på brusreducering |
| `detailPreservation` | number (0-100) | `50` | Hur mycket detaljer som ska bevaras; högre behåller mer textur |
| `colorNoise` | number (0-100) | `30` | Styrka på reducering av färgbrus |
| `format` | string | `"original"` | Utdataformat: `original`, `png`, `jpeg`, `webp`, `avif`, `jxl` |
| `quality` | number (1-100) | `90` | Kvalitet på utdatakodning |

## Borttagning av röda ögon {#red-eye-removal}

**Verktygsrutt:** `red-eye-removal`

Detekterar ansiktslandmärken, lokaliserar ögonregioner och korrigerar övermättnad i rödkanalen.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `sensitivity` | number (0-100) | `50` | Tröskel för detektering av röda pixlar |
| `strength` | number (0-100) | `70` | Styrka på korrigering |
| `format` | string | - | Åsidosättning av utdataformat (valfritt) |
| `quality` | number (1-100) | `90` | Utdatakvalitet |

## Fotorestaurering {#photo-restoration}

**Verktygsrutt:** `restore-photo`

Pipeline i flera steg för gamla eller skadade foton: detektering och reparation av repor/revor, ansiktsförbättring, brusreducering och valfri kolorering.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `scratchRemoval` | boolean | `true` | Detektera och reparera repor, revor |
| `faceEnhancement` | boolean | `true` | Kör en ansiktsförbättring |
| `fidelity` | number (0-1) | `0.7` | Styrka på ansiktsförbättring (högre = mer konservativ) |
| `denoise` | boolean | `true` | Kör en brusreducering |
| `denoiseStrength` | number (0-100) | `25` | Styrka på brusreducering |
| `colorize` | boolean | `false` | Kolorera efter restaurering |
| `colorizeStrength` | number (0-100) | `85` | Intensitet på kolorering |

## Passfoto {#passport-photo}

**Verktygsrutt:** `passport-photo`
**Modeller:** MediaPipe ansiktslandmärken + BiRefNet-bakgrundsborttagning

Arbetsflöde i två faser: analysera (detektera ansikte + ta bort bakgrund) och sedan generera (beskär, ändra storlek, lägg i rutmönster). Stöder 37+ länder över 6 regioner.

### Fas 1: Analysera {#phase-1-analyze}

`POST /api/v1/tools/image/passport-photo/analyze`

Tar emot en bildfil (multipart). Returnerar data om ansiktslandmärken, en base64-förhandsvisning och bilddimensioner.

### Fas 2: Generera {#phase-2-generate}

`POST /api/v1/tools/image/passport-photo/generate`

Tar emot en JSON-kropp med resultaten från Fas 1 plus genereringsinställningar:

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `jobId` | string | (obligatorisk) | Jobb-ID från Fas 1 |
| `filename` | string | (obligatorisk) | Ursprungligt filnamn från Fas 1 |
| `countryCode` | string | (obligatorisk) | ISO-landskod (t.ex. `US`, `GB`, `IN`) |
| `documentType` | string | `"passport"` | Dokumenttyp |
| `bgColor` | string | `"#FFFFFF"` | Bakgrundsfärg i hex |
| `printLayout` | string | `"none"` | Utskriftslayout: `none`, `4x6`, `a4`, `letter` |
| `maxFileSizeKb` | number | `0` | Maximal filstorlek i KB (0 = ingen gräns) |
| `dpi` | number (72-1200) | `300` | Utdata-DPI |
| `customWidthMm` | number | - | Anpassad bredd i mm (åsidosätter landsspecifikationen) |
| `customHeightMm` | number | - | Anpassad höjd i mm (åsidosätter landsspecifikationen) |
| `zoom` | number (0.5-3) | `1` | Zoomfaktor |
| `adjustX` | number | `0` | Justering av horisontellt läge |
| `adjustY` | number | `0` | Justering av vertikalt läge |
| `landmarks` | object | (obligatorisk) | Landmärken från Fas 1 |
| `imageWidth` | number | (obligatorisk) | Bildbredd från Fas 1 |
| `imageHeight` | number | (obligatorisk) | Bildhöjd från Fas 1 |
| `clientJobId` | string | (genereras) | Ditt eget jobb-ID för förloppsströmmen |

Generate körs som ett köat jobb: `200` med resultatet inom det synkrona väntefönstret, `202` med ett jobb-ID efter det. Se [Passfoto](/sv/tools/image/passport-photo#phase-2-generate) för detaljer.

## Objektborttagning (Inpainting) {#object-erasing-inpainting}

**Verktygsrutt:** `erase-object`
**Modell:** LaMa via ONNX Runtime

Masken skickas som en **andra fildel** (fältnamn `mask`), inte som base64. Vita pixlar i masken anger områden som ska raderas. Inställningarna `format` och `quality` skickas som formulärfält på toppnivå.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `file` | file | (obligatorisk) | Källbild (multipart) |
| `mask` | file | (obligatorisk) | Maskbild (multipart, fältnamn `mask`, vitt = radera) |
| `format` | string | `"auto"` | Utdataformat: `auto`, `png`, `jpg`, `jpeg`, `webp`, `tiff`, `gif`, `avif`, `heic`, `heif`, `jxl` |
| `quality` | integer (1-100) | `95` | Utdatakvalitet |

CUDA-accelererad när en NVIDIA-GPU finns tillgänglig.

## AI-canvasutökning {#ai-canvas-expand}

**Verktygsrutt:** `ai-canvas-expand`
**Modell:** LaMa-baserad outpainting

Utökar bildens canvas i valfri riktning och fyller nya områden med AI-genererat innehåll som matchar den befintliga bilden.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `extendTop` | integer | `0` | Antal pixlar att utöka upptill |
| `extendRight` | integer | `0` | Antal pixlar att utöka till höger |
| `extendBottom` | integer | `0` | Antal pixlar att utöka nedtill |
| `extendLeft` | integer | `0` | Antal pixlar att utöka till vänster |
| `tier` | `"fast"` \| `"balanced"` \| `"high"` | `"balanced"` | Kvalitetsnivå |
| `format` | string | `"auto"` | Utdataformat: `auto`, `png`, `jpg`, `jpeg`, `webp`, `tiff`, `gif`, `avif`, `heic`, `heif`, `jxl` |
| `quality` | integer (1-100) | `95` | Utdatakvalitet |

Minst en utökningsriktning måste vara större än 0.

## Smart beskärning {#smart-crop}

**Verktygsrutt:** `smart-crop`
**Modell:** MediaPipe ansiktsdetektering (endast ansiktsläge)

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `mode` | string | `"subject"` | Beskärningsstrategi: `subject`, `face`, `trim` |
| `strategy` | `"attention"` \| `"entropy"` | `"attention"` | Strategi för motivläge |
| `width` | integer | - | Utdatabredd |
| `height` | integer | - | Utdatahöjd |
| `padding` | integer (0-50) | `0` | Marginal i procent runt motivet |
| `facePreset` | string | `"head-shoulders"` | Förinställd inramning när `mode=face` |
| `sensitivity` | number (0-1) | `0.5` | Tröskel för ansiktsdetektering |
| `threshold` | integer (0-255) | `30` | Tröskel för bakgrundsdetektering (trimläge) |
| `padToSquare` | boolean | `false` | Fyll ut trimmat resultat till en kvadrat |
| `padColor` | string (`#rrggbb`) | `"#ffffff"` | Bakgrundsfärg för kvadratisk utfyllnad |
| `targetSize` | integer | - | Målstorlek för utfyllt utdata (pixlar) |
| `quality` | integer (1-100) | - | Utdatakvalitet |

Äldre `mode`-värden `attention` och `content` accepteras och mappas till `subject` respektive `trim`.

**Förinställningar för ansikte:**

| Förinställning | Bäst för |
|--------|---------|
| `closeup` | Porträttbilder |
| `head-shoulders` | Profilbilder |
| `upper-body` | LinkedIn / formellt |
| `half-body` | Hela överkroppen |

## Transkribera ljud {#transcribe-audio}

**Verktygsrutt:** `transcribe-audio`
**Modell:** faster-whisper

Omvandlar tal till text. Stöder utdataformaten oformaterad text, SRT och VTT.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `language` | string | `"auto"` | Språk: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| `model` | `"tiny"` \| `"base"` \| `"small"` \| `"medium"` | `"small"` | Whisper-modellstorlek: `tiny`, `base`, `small`, `medium`. Endast `small` ingår i transkriptionspaketet; övriga storlekar kräver en katalog på `<MODELS_PATH>/faster-whisper-<size>` eller `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1` och är långsammare på en CPU |
| `outputFormat` | `"txt"` \| `"srt"` \| `"vtt"` | `"txt"` | Utdataformat |

## Automatiska undertexter {#auto-subtitles}

**Verktygsrutt:** `auto-subtitles`
**Modell:** faster-whisper (extraherar ljud från video och transkriberar sedan)

Genererar undertextfiler från en videos ljudspår.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `language` | string | `"auto"` | Språk: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| `format` | `"srt"` \| `"vtt"` | `"srt"` | Utdataformat för undertext |

## PNG-transparensfixare {#png-transparency-fixer}

**Verktygsrutt:** `transparency-fixer`
**Modell:** BiRefNet HR-matting (2048x2048 upplösning)

Åtgärdar "falskt transparenta" PNG-filer där bakgrunden togs bort men lämnade kvar fransning, glorior eller halvtransparenta artefakter. Använder BiRefNets högupplösta mattningsmodell för att producera en ren alfakanal och tillämpar sedan konfigurerbar defringe-bearbetning för att ta bort färgkontaminering längs kanterna.

**Reservkedja vid minnesbrist:** Om BiRefNet HR-matting överskrider tillgängligt minne faller verktyget automatiskt tillbaka till `birefnet-general`, sedan till `u2net`.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `defringe` | number (0-100) | `30` | Styrka på kant-defringe för att ta bort färgkontaminering |
| `outputFormat` | `"png"` \| `"webp"` | `"png"` | Utdatabildens format |
| `removeWatermark` | boolean | `false` | Kör förbehandling för borttagning av vattenstämpel (medianfilter) |

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/transparency-fixer \
  -H "Authorization: Bearer <token>" \
  -F "file=@fake-transparent.png" \
  -F 'settings={"defringe":30,"outputFormat":"png"}'
```

---

## Verktyg med valfria AI-funktioner {#tools-with-optional-ai-capabilities}

Följande verktyg är inte Python-sidecar-verktyg men använder AI-funktioner när vissa alternativ är aktiverade.

### Bildförbättring {#image-enhancement}

**Verktygsrutt:** `image-enhancement`
**Motor:** Analysbaserad (Sharp-histogram och statistik)

Analyserar bilden och tillämpar automatiska korrigeringar för exponering, kontrast, vitbalans, mättnad, skärpa och brus. Stöder scenspecifika lägen.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `mode` | `"auto"` \| `"portrait"` \| `"landscape"` \| `"low-light"` \| `"food"` \| `"document"` | `"auto"` | Scenläge för att finjustera korrigeringar |
| `intensity` | number (0-100) | `50` | Total korrigeringsstyrka |
| `corrections.exposure` | boolean | `true` | Tillämpa exponeringskorrigering |
| `corrections.contrast` | boolean | `true` | Tillämpa kontrastkorrigering |
| `corrections.whiteBalance` | boolean | `true` | Tillämpa vitbalanskorrigering |
| `corrections.saturation` | boolean | `true` | Tillämpa mättnadskorrigering |
| `corrections.sharpness` | boolean | `true` | Tillämpa skärpekorrigering |
| `corrections.denoise` | boolean | `true` | Tillämpa brusreducering |
| `deepEnhance` | boolean | `false` | Aktivera AI-brusreducering via SCUNet (kräver paketet `upscale-enhance`) |

En ytterligare analysslutpunkt finns tillgänglig på `POST /api/v1/tools/image/image-enhancement/analyze` som returnerar de detekterade korrigeringarna utan att tillämpa dem.

### Innehållsmedveten storleksändring (Seam Carving) {#content-aware-resize-seam-carving}

**Verktygsrutt:** `content-aware-resize`
**Motor:** Go-binären `caire` (inte Python - ingen GPU-fördel)

Ändrar storlek på bilder intelligent genom att ta bort eller infoga lågenergisömmar och bevara viktigt innehåll. Varje sida kan växa till högst dubbla sin ursprungliga storlek.

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `width` | number | - | Målbredd |
| `height` | number | - | Målhöjd |
| `protectFaces` | boolean | `false` | Skydda detekterade ansiktsregioner (kräver paketet `face-detection`) |
| `blurRadius` | number (0-20) | `4` | Föroskärpa för energiberäkning |
| `sobelThreshold` | number (1-20) | `2` | Tröskel för kantkänslighet |
| `square` | boolean | `false` | Tvinga kvadratiskt utdata |
