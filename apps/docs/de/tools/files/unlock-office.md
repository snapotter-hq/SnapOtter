---
description: "Arbeitsblatt- und Arbeitsmappenschutz aus Office-Dateien entfernen oder eine Datei mit einem bekannten Passwort entschlüsseln."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 92505bca9436
i18n_hash_version: 2
---

# Office-Datei entsperren {#unlock-office}

Entfernen Sie den Arbeitsblatt- und Arbeitsmappenschutz aus einer Excel-Datei oder entschlüsseln Sie eine .xlsx-, .docx- oder .pptx-Datei mit dem bekannten Passwort.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Akzeptiert Multipart-Formulardaten mit einer Office-Datei und einem JSON-Feld `settings` .

## Parameters {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| password | string | No | - | Passwort zum Entschlüsseln einer verschlüsselten Datei (1-256 Zeichen) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notes {#notes}

- Arbeitsblatt- und Arbeitsmappenschutz ist keine Verschlüsselung. Lassen Sie das Passwort leer, um ihn ohne Passwort zu entfernen.
- Bei einer mit einem Öffnungskennwort verschlüsselten Datei geben Sie dieses Kennwort im Einstellungsfeld an.
- Nur die Schutzelemente werden entfernt. Zellwerte, Formeln, Formatvorlagen und Beziehungen bleiben unverändert.
- Ein falsches Passwort gibt einen 400-Fehler und keine Ausgabedatei zurück.
- Ältere .xls-, .doc- und .ppt-Dateien nutzen ein anderes Binärformat und werden nicht unterstützt.
