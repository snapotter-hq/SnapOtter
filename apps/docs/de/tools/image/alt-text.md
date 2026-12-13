---
description: "Erzeuge mit einem lokalen BLIP-Modell einen Alt-Text aus einem Satz für ein Bild."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 893550f83141
i18n_hash_version: 2
---

# KI-Alt-Text {#ai-alt-text}

Beschreibe ein Bild in einem Satz, den du in ein `alt`-Attribut einfügen kannst. Der Text entsteht auf deinem Server mit einem lokalen Salesforce-BLIP-Modell, das Bild verlässt dein Netzwerk nicht.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Nimmt Multipart-Formulardaten mit einem Bild und einem optionalen `settings`-JSON-String an.

## Parameter {#parameters}

| Einstellung | Werte | Standard | Wirkung |
|-------------|-------|----------|---------|
| `length` | `short`, `medium`, `detailed` | `short` | Begrenzt den Text auf etwa 80, 140 oder 220 Zeichen. |
| `style` | `neutral`, `descriptive` | `neutral` | Neutral beschreibt knapp. Ausführlich fragt nach einer reicheren Szene. |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Was du zurückbekommst {#what-you-get-back}

Das Ergebnis ist eine `.txt`-Datei mit dem Text. Das Job-Ergebnis enthält außerdem `caption`, `length`, `style` und `truncated`.

## Hinweise {#notes}

- Texte werden von einem Modell erzeugt. Prüfe und bearbeite sie, bevor du sie veröffentlichst.
- Erfordert das Feature-Bundle `blip-image-captioning`. Ohne es antwortet die Route mit `409 FEATURE_NOT_INSTALLED`.
- Die erste Anfrage lädt das Modell und kann länger dauern.
- Animierte Bilder werden anhand ihres ersten Frames beschrieben.
