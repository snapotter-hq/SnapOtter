---
description: "Rita pilar, former, textbubblor, markeringar och oskärpa på en bild."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: c5d91cd241cf
i18n_hash_version: 2
---

# Kommentera bild {#annotate}

Markera upp en bild med pilar, rektanglar, cirklar, linjer, text, frihandsstreck, markeringar och oskärpeområden. Verktyget öppnas direkt på en rityta med en röd pil som standard, så att en skärmdump kan förses med anteckningar på några sekunder.

## Använda ritytan {#using-the-canvas}

Ladda upp en bild, välj ett verktyg och dra på bilden för att rita. Ritytan återanvänder bildredigerarens ritscen, så objekten förblir redigerbara tills du tillämpar dem.

| Verktyg | Kortkommando | Vad det ritar |
|------|----------|---------------|
| Pil | `A` | En pil från där du trycker ned till där du släpper |
| Rektangel | `R` | En rektangel |
| Cirkel | `O` eller `E` | En ellips. Håll ned Shift för en perfekt cirkel |
| Linje | `L` | En rak linje. Håll ned Shift för att snäppa den rak |
| Text | `T` | Klicka och skriv sedan |
| Rita | `D` | Ett frihandsstreck |
| Markera | `H` | Ett halvgenomskinligt märkpennsstreck |
| Oskärpa | `B` | Ett oskarpt område, för att dölja känsliga uppgifter |
| Välj | `V` | Markerar, flyttar och ändrar storlek på placerade objekt |

Ångra är `Ctrl+Z` (`Cmd+Z` på macOS) och gör om är `Ctrl+Shift+Z` eller `Ctrl+Y`. `Delete` eller `Backspace` tar bort de markerade objekten. Kortkommandon ignoreras medan du skriver i ett textfält.

### Panelkontroller {#panel-controls}

- **Färg:** en rad med färgrutor plus en egen färgväljare. Standard är röd (`#EF4444`).
- **Formfyllning:** `Outline`, `Tint` eller `Solid`, för rektanglar och cirklar.
- **Linjebredd:** linjens tjocklek. Standard är 4 px.
- **Teckenstorlek:** för verktyget Text.
- **Oskärpestolek** och **Oskärpestyrka:** för verktyget Oskärpa.
- **Ångra**, **Gör om**, **Ta bort markerad**, **Rensa allt** och **Anpassa till vy**.
- **Utdataformat:** `Same as original`, PNG, JPEG, WebP, AVIF eller TIFF, med ett reglage för **Kvalitet** för de förlustbehäftade formaten.

**Tillämpa anteckningar** förblir inaktiverat tills du har ritat minst en anteckning.

### Efter att du har tillämpat {#after-you-apply}

Servern renderar anteckningarna på originalbilden i full upplösning, och resultatet öppnas i en jämförelse före och efter. Klicka på **Justera inställningar** för att återvända till ritytan med objekten kvar på plats, ändra dem och tillämpa igen. När du lämnar verktyget töms ritytan.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Tar emot multipart-formulärdata med en bildfil `file` och ett JSON-fält `settings`. Du kan skicka ytterligare en del `file`: en transparent PNG som läggs över bilden (se [Överläggsläge](#overlay-mode)).

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| annotations | array | Nej | `[]` | Upp till 200 anteckningsobjekt, ritade i ordning (se nedan) |
| format | string | Nej | `"auto"` | `auto` behåller indataformatet. Annars `png`, `jpeg`, `jpg`, `webp`, `avif` eller `tiff` |
| quality | number | Nej | `95` | Utdatakvalitet för förlustbehäftade format (1 till 100) |

### Anteckningsobjekt {#annotation-items}

Koordinater och storlekar anges i pixlar för källbilden.

| Fält | Typ | Standard | Beskrivning |
|-------|------|---------|-------------|
| type | string | - | Obligatoriskt. `arrow`, `rect`, `ellipse`, `line`, `text` eller `blur` |
| x, y | number | `0` | Övre vänstra hörnet (startpunkt för `arrow` och `line`; textens ursprung för `text`). 0 till 50000 |
| width, height | number | `100` | Storlek på formen eller oskärpeområdet. 1 till 50000 |
| x2, y2 | number | - | Slutpunkt för `arrow` och `line`. Om den utelämnas är slutpunkten `x + width`, `y` |
| points | number[] | - | Platt lista med koordinater. För `arrow` och `line` åsidosätter de fyra första värdena (`x1, y1, x2, y2`) de andra positionsfälten. Upp till 2000 värden |
| text | string | - | Text för ett `text`-objekt, upp till 1000 tecken |
| color | string | `"#EF4444"` | Färg för linje, pil eller text i hex-format (`#RRGGBB`) |
| fill | string | - | Fyllnadsfärg för `rect` och `ellipse`. Om den utelämnas har formen bara kontur. För pilar färgar den bara pilspetsen |
| strokeWidth | number | `4` | Linjetjocklek (1 till 100) |
| fontSize | number | `28` | Textstorlek i pixlar (8 till 300) |
| opacity | number | `1` | Från `0.05` till `1` |
| blurSigma | number | `12` | Oskärpestyrka för `blur`-objekt (1 till 100) |

## Exempelbegäran {#example-request}

En pil, ett inramat område och en bildtext:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Gör ett område oskarpt, till exempel en e-postadress:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Överläggsläge {#overlay-mode}

Skicka en andra `file`-del med en transparent PNG för att lägga ditt eget ritlager över bilden. Överlägget sträcks till bildens storlek, så det bör ha samma bildförhållande som bilden. Så skickar webbritytan in sin teckning. Du kan kombinera det med `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Anmärkningar {#notes}

- Objekten ritas i den angivna ordningen: oskärpeområden tillämpas först på originalpixlarna och de andra objekten ritas ovanpå. En oskärpa mjukar aldrig upp en pil eller text som placerats över den.
- Animerade GIF-, WebP- och APNG-indata behåller alla bildrutor, och varje bildruta får samma anteckningar.
- Text använder serverns standardteckensnitt utan serifer och bryts vid bildens högra kant. Text som skulle bli för stor avvisas med 400. Använd en mindre teckenstorlek eller kortare text.
- Oskärpa är destruktiv i utdatafilen: de täckta pixlarna kan inte återskapas från resultatet.
- Med `format` satt till `auto` motsvarar utdata indataformatet. HEIC-, RAW-, PSD- och SVG-indata avkodas före bearbetning.
