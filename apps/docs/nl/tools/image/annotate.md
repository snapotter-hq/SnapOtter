---
description: "Teken pijlen, vormen, tekstopmerkingen, markeringen en vervaagde gebieden op een afbeelding."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: b53bcfb5fea7
i18n_hash_version: 2
---

# Afbeelding annoteren {#annotate}

Voorzie een afbeelding van pijlen, rechthoeken, cirkels, lijnen, tekst, vrije streken, markeringen en vervaagde gebieden. De tool opent direct op een tekencanvas, met een rode pijl als standaard, zodat je een screenshot in een paar seconden kunt annoteren.

## Het canvas gebruiken {#using-the-canvas}

Upload een afbeelding, kies een gereedschap en sleep over de afbeelding om te tekenen. Het canvas hergebruikt het tekenvlak van de afbeeldingseditor, dus objecten blijven bewerkbaar totdat je ze toepast.

| Gereedschap | Sneltoets | Wat het tekent |
|------|----------|---------------|
| Pijl | `A` | Een pijl van het punt waar je indrukt tot waar je loslaat |
| Rechthoek | `R` | Een rechthoek |
| Cirkel | `O` of `E` | Een ellips. Houd Shift ingedrukt voor een perfecte cirkel |
| Lijn | `L` | Een rechte lijn. Houd Shift ingedrukt om hem recht te zetten |
| Tekst | `T` | Klik en typ |
| Tekenen | `D` | Een vrije streek |
| Markeren | `H` | Een doorschijnende markeerstift-streek |
| Vervagen | `B` | Een vervaagd gebied, om gevoelige details te verbergen |
| Selecteren | `V` | Selecteert, verplaatst en schaalt geplaatste objecten |

Ongedaan maken is `Ctrl+Z` (`Cmd+Z` op macOS) en opnieuw is `Ctrl+Shift+Z` of `Ctrl+Y`. `Delete` of `Backspace` verwijdert de geselecteerde objecten. Sneltoetsen worden genegeerd terwijl je in een tekstveld typt.

### Paneelbediening {#panel-controls}

- **Kleur:** een rij kleurstalen plus een kiezer voor een aangepaste kleur. De standaard is rood (`#EF4444`).
- **Vormvulling:** `Outline`, `Tint` of `Solid`, voor rechthoeken en cirkels.
- **Lijndikte:** de dikte van de lijn. De standaard is 4 px.
- **Tekengrootte:** voor het gereedschap Tekst.
- **Vervaaggrootte** en **Vervaagsterkte:** voor het gereedschap Vervagen.
- **Ongedaan maken**, **Opnieuw**, **Selectie verwijderen**, **Alles wissen** en **Passend maken**.
- **Uitvoerformaat:** `Same as original`, PNG, JPEG, WebP, AVIF of TIFF, met een schuifregelaar **Kwaliteit** voor formaten met kwaliteitsverlies.

**Annotaties toepassen** blijft uitgeschakeld totdat je minstens één annotatie hebt getekend.

### Na het toepassen {#after-you-apply}

De server rendert de annotaties op je originele afbeelding op volledige resolutie, en het resultaat opent in een voor-en-na-vergelijking. Klik op **Instellingen aanpassen** om terug te keren naar het canvas met je objecten nog op hun plek, pas ze aan en pas opnieuw toe. Als je de tool verlaat, wordt het canvas leeggemaakt.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Accepteert multipart-formuliergegevens met een afbeelding `file` en een JSON-veld `settings`. Je kunt nog één `file`-deel meesturen: een transparante PNG die over de afbeelding wordt gelegd (zie [Overlaymodus](#overlay-mode)).

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| annotations | array | Nee | `[]` | Tot 200 annotaties, in volgorde getekend (zie hieronder) |
| format | string | Nee | `"auto"` | `auto` behoudt het invoerformaat. Anders `png`, `jpeg`, `jpg`, `webp`, `avif` of `tiff` |
| quality | number | Nee | `95` | Uitvoerkwaliteit voor formaten met kwaliteitsverlies (1 tot 100) |

### Annotatie-items {#annotation-items}

Coördinaten en afmetingen zijn in pixels van de bronafbeelding.

| Veld | Type | Standaard | Beschrijving |
|-------|------|---------|-------------|
| type | string | - | Vereist. `arrow`, `rect`, `ellipse`, `line`, `text` of `blur` |
| x, y | number | `0` | Linkerbovenhoek (beginpunt voor `arrow` en `line`; tekstoorsprong voor `text`). 0 tot 50000 |
| width, height | number | `100` | Grootte van de vorm of het vervaagde gebied. 1 tot 50000 |
| x2, y2 | number | - | Eindpunt voor `arrow` en `line`. Als dit ontbreekt, is het einde `x + width`, `y` |
| points | number[] | - | Vlakke lijst met coördinaten. Voor `arrow` en `line` overschrijven de eerste vier waarden (`x1, y1, x2, y2`) de andere positievelden. Tot 2000 waarden |
| text | string | - | Tekst voor een `text`-item, tot 1000 tekens |
| color | string | `"#EF4444"` | Kleur van lijn, pijl of tekst in hexadecimaal formaat (`#RRGGBB`) |
| fill | string | - | Vulkleur voor `rect` en `ellipse`. Als dit ontbreekt, heeft de vorm alleen een omtrek. Bij pijlen kleurt het alleen de pijlpunt |
| strokeWidth | number | `4` | Lijndikte (1 tot 100) |
| fontSize | number | `28` | Tekstgrootte in pixels (8 tot 300) |
| opacity | number | `1` | Van `0.05` tot `1` |
| blurSigma | number | `12` | Vervaagsterkte voor `blur`-items (1 tot 100) |

## Voorbeeldverzoek {#example-request}

Een pijl, een omkaderd gebied en een bijschrift:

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

Een gebied vervagen, zoals een e-mailadres:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Overlaymodus {#overlay-mode}

Stuur een tweede `file`-deel met een transparante PNG om je eigen tekenlaag over de afbeelding te leggen. De overlay wordt uitgerekt tot de afbeeldingsgrootte en moet dus dezelfde beeldverhouding hebben. Zo verstuurt het webcanvas zijn tekening. Je kunt dit combineren met `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Opmerkingen {#notes}

- Items worden getekend in de opgegeven volgorde: eerst worden vervagingsgebieden op de originele pixels toegepast en daarna worden de andere items er bovenop getekend. Een vervaging maakt een pijl of tekst die erboven ligt nooit zachter.
- Geanimeerde GIF-, WebP- en APNG-invoer behoudt alle frames, en elk frame krijgt dezelfde annotaties.
- Tekst gebruikt het standaard schreefloze lettertype van de server en loopt door aan de rechterrand van de afbeelding. Tekst die te groot zou worden weergegeven, wordt geweigerd met een 400. Gebruik een kleinere tekengrootte of kortere tekst.
- Vervagen is destructief in het uitvoerbestand: de bedekte pixels zijn niet terug te halen uit het resultaat.
- Met `format` ingesteld op `auto` komt de uitvoer overeen met het invoerformaat. HEIC-, RAW-, PSD- en SVG-invoer wordt gedecodeerd vóór de verwerking.
