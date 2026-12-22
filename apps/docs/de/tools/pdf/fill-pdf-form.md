---
description: "Füllen Sie die Formularfelder einer PDF aus und reduzieren Sie das Ergebnis."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: af552b006ef5
i18n_hash_version: 2
---

# PDF-Formular ausfüllen {#fill-pdf-form}

Geben Sie Werte in die AcroForm-Felder einer PDF ein, und brennen Sie sie standardmäßig in die Seite ein, damit der Download kein bearbeitbares Formular mehr ist.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Akzeptiert Multipart-Formulardaten mit einer PDF-Datei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| fields | object | Nein | `{}` | Feldname zu Wert. Die Schlüssel sind die AcroForm-Feldnamen des Formulars, jeweils bis zu 500 Zeichen lang, und die Zuordnung enthält höchstens 200 Einträge. |
| flatten | boolean | Nein | `true` | Brennt die gefüllten Widgets in den Seiteninhalt ein. Auf `false` setzen, um das Formular bearbeitbar zu halten. |

### Feldtypen {#field-values}

| Feldtyp | Wert |
|------------|-------|
| Text und mehrzeiliger Text | Zeichenkette, bis zu 20.000 Zeichen |
| Kontrollkästchen | Boolescher Wert (`true` aktiviert es) |
| Optionsfeldgruppe | Zeichenkette mit dem Namen der gewählten Option, etwa `"Yes"` |
| Kombinationsfeld | Zeichenkette mit dem Namen der gewählten Option |
| Listenfeld | Zeichenkette oder ein Array von Zeichenketten für eine Mehrfachauswahlliste (bis zu 100 Werte, jeweils bis zu 2.000 Zeichen) |

Die Namen stammen aus der PDF selbst. Ein Name, den mehrere Widgets teilen, behandelt die ganze Gruppe: Eine Optionsfeldgruppe übernimmt die Option, deren aktiven Zustand Sie angeben, und ein auf mehreren Seiten wiederholtes Feld wird auf jeder Seite ausgefüllt. Ein Feld, das das Dokument als schreibgeschützt kennzeichnet, bleibt unverändert und wird in `readOnly` aufgeführt. Ein angeforderter Name, für den das Dokument kein Widget hat, wird in `unmatched` aufgeführt. Signaturfelder lassen sich nicht ausfüllen, daher wird ein angeforderter Signaturname ignoriert und als nicht zugeordnet gemeldet.

Die Web-App liest dieselben Namen, wenn Sie eine PDF hochladen: Sie zeigt jedes Feld, lässt schreibgeschützte Felder deaktiviert, überspringt Signaturen und sendet die bearbeitbaren Werte als `fields`.

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Hinweise {#notes}

- Akzeptiertes Eingabeformat: `.pdf`.
- Dies ist ein schnelles (synchrones) Tool, das das Ergebnis direkt zurückgibt.
- `flatten` ist standardmäßig `true`. Eingebrannte Werte bleiben als statischer Text sichtbar, und die Ausgabe enthält keine interaktiven Felder. Mit `flatten: false` bleiben die Werte in einem PDF-Reader bearbeitbar.
- `filled` zählt die Feldnamen, die die Anfrage gesetzt hat. `unmatched` und `readOnly` listen angeforderte Namen auf, die nicht geschrieben wurden.
- XFA-Formulare sind ein anderes Format und können hier nicht ausgefüllt werden; die Anfrage schlägt mit `XFA_FORM_UNSUPPORTED` fehl.
- Eine PDF ohne ausfüllbare Felder, einschließlich eines Scans ohne Textebene, schlägt mit `NO_FORM_FIELDS` fehl.
- Das Ausfüllen erfordert PyMuPDF. Wenn es nicht installiert ist, schlägt die Anfrage mit `ENGINE_UNAVAILABLE` (503) fehl.
