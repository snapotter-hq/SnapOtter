---
description: "Voeg tekstvakken, rechthoeken en lijnen toe op elke plek in een PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 225814f67ce3
i18n_hash_version: 2
---

# PDF annoteren {#annotate-pdf}

Voeg nieuwe tekst, rechthoeken en lijnen toe aan de pagina's van een PDF. Klik in de app op **Add text and shapes**, kies een gereedschap en sleep op de pagina. Selecteer een item om de tekst, het lettertype, de grootte, de kleur, de vulling of de lijndikte te wijzigen.

Deze tool voegt alleen nieuwe inhoud toe. Het bewerken van tekst die al in de PDF staat, wordt niet ondersteund. Gebruik [Redact PDF](/nl/tools/pdf/redact-pdf) om bestaande tekst te verwijderen.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Accepteert multipart-formuliergegevens met een PDF-bestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|---------|-----------|--------------|
| items | object[] | Ja | - | 1-200 items om te tekenen. Elk heeft een `kind` van `text`, `rect` of `line`, plus de onderstaande plaatsingsvelden |

Elk item bevat een plaatsing, met dezelfde paginafracties als [Sign PDF](/nl/tools/pdf/sign-pdf):

| Veld | Type | Beschrijving |
|------|------|--------------|
| page | integer | Nulgebaseerde PDF-pagina-index |
| x, y | number | Linkerbovenhoek als fracties van de pagina zoals weergegeven (paginarotatie en crop box toegepast) |
| w, h | number | Breedte en hoogte als fracties van de pagina |

Tekstitems (`kind: "text"`):

| Veld | Type | Standaard | Beschrijving |
|------|------|-----------|--------------|
| text | string | - | Maximaal 2000 tekens. Alleen Latijnse letters, cijfers en gangbare leestekens |
| fontSize | number | `12` | Grootte in punten, 4-144. Tekst die buiten het vak zou vallen, wordt verkleind tot hij past |
| font | string | `"helv"` | `helv` (schreefloos), `tiro` (met schreven) of `cour` (monospace) |
| bold | boolean | `false` | Gebruik het vetgedrukte lettertype |
| color | string | `"#000000"` | Hex-kleur |

Rechthoekitems (`kind: "rect"`): `color` (omtrek, standaard `#000000`), `fill` (hex-kleur of `null`, standaard `null`) en `strokeWidth` (punten, 0-24, standaard `2`).

Lijnitems (`kind: "line"`): `color`, `strokeWidth` (punten, 0.25-24, standaard `2`) en `flip`. Een lijn loopt van de linkerbovenhoek van het vak naar de rechteronderhoek; met `flip: true` loopt hij van linksonder naar rechtsboven.

## Voorbeeldverzoek {#example-request}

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

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Opmerkingen {#notes}

- Geaccepteerd invoerformaat: `.pdf`.
- Dit is een snelle (synchrone) tool die het resultaat direct teruggeeft.
- Items worden in de pagina-inhoud geschreven, dus ze kunnen daarna niet meer worden bewerkt in een PDF-viewer.
- Tekst gebruikt de standaard PDF-lettertypen, dus er is niets afhankelijk van lettertypen die op de server zijn geïnstalleerd. Tekens buiten het Latijnse bereik worden met een 400 geweigerd.
- Geroteerde pagina's en pagina's met een verschoven crop box worden ondersteund: plaatsingen zijn fracties van de pagina zoals een viewer die toont.
