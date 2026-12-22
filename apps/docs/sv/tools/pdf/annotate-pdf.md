---
description: "Lägg till textrutor, rektanglar och linjer var som helst på en PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 1b5a902209a4
i18n_hash_version: 2
---

# Kommentera PDF {#annotate-pdf}

Lägg till ny text, rektanglar och linjer på sidorna i en PDF. Klicka på **Lägg till text och former** i appen, välj ett verktyg och dra på sidan. Markera ett objekt för att ändra dess text, typsnitt, storlek, färg, fyllning eller linjebredd.

Det här verktyget lägger bara till nytt innehåll. Det går inte att redigera text som redan finns i PDF-filen. Använd [Redact PDF](/sv/tools/pdf/redact-pdf) för att ta bort befintlig text.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Tar emot multipart-formulärdata med en PDF-fil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| items | object[] | Ja | - | 1-200 objekt att rita. Varje objekt har en `kind` som är `text`, `rect` eller `line`, plus placeringsfälten nedan |

Varje objekt har en placering som använder samma sidandelar som [Sign PDF](/sv/tools/pdf/sign-pdf):

| Fält | Typ | Beskrivning |
|-------|------|-------------|
| page | integer | Nollbaserat PDF-sidindex |
| x, y | number | Övre vänstra hörnet som andelar av sidan som den visas (med sidrotation och beskärningsruta tillämpade) |
| w, h | number | Bredd och höjd som andelar av sidan |

Textobjekt (`kind: "text"`):

| Fält | Typ | Standard | Beskrivning |
|-------|------|---------|-------------|
| text | string | - | Upp till 2000 tecken. Endast latinska bokstäver, siffror och vanliga skiljetecken |
| fontSize | number | `12` | Storlek i punkter, 4-144. Text som skulle överskrida sin ruta krymps tills den ryms |
| font | string | `"helv"` | `helv` (sans-serif), `tiro` (serif) eller `cour` (monospace) |
| bold | boolean | `false` | Använd den feta stilen |
| color | string | `"#000000"` | Hexfärg |

Rektangelobjekt (`kind: "rect"`): `color` (kontur, standard `#000000`), `fill` (hexfärg eller `null`, standard `null`) och `strokeWidth` (punkter, 0-24, standard `2`).

Linjeobjekt (`kind: "line"`): `color`, `strokeWidth` (punkter, 0.25-24, standard `2`) och `flip`. En linje går från rutans övre vänstra hörn till det nedre högra; `flip: true` låter den gå från nedre vänstra till övre högra hörnet.

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Anteckningar {#notes}

- Godkänt indataformat: `.pdf`.
- Detta är ett snabbt (synkront) verktyg som returnerar resultatet direkt.
- Objekten skrivs in i sidinnehållet, så de kan inte redigeras efteråt i en PDF-läsare.
- Texten använder standardtypsnitten i PDF, så ingenting beror på typsnitt som är installerade på servern. Tecken utanför det latinska intervallet avvisas med 400.
- Roterade sidor och sidor med förskjuten beskärningsruta hanteras: placeringar är andelar av sidan som en läsare visar den.
