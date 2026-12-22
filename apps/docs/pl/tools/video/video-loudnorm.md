---
description: "Normalizacja głośności audio wideo do celu strumieniowania -16 LUFS."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: a4111e0828a5
---

# Normalizuj audio wideo {#normalize-audio}

Normalizuj głośność audio wideo do -16 LUFS, celu dla strumieniowania i podcastów, za pomocą pomiaru głośności EBU R128.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Przyjmuje dane formularza multipart z plikiem wideo. To narzędzie nie ma konfigurowalnych ustawień.

## Parametry {#parameters}

To narzędzie nie ma parametrów. Stosuje normalizację głośności EBU R128 przy -16 LUFS do ścieżki audio.

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Uwagi {#notes}

- Używa filtra `loudnorm` FFmpeg celującego w zintegrowaną głośność -16 LUFS z prawdziwym szczytem -1.5 dBTP i zakresem głośności 11 LU. EBU R128 to pomiar głośności; -16 LUFS to cel dla strumieniowania i podcastów.
- Częstotliwość próbkowania źródłowego audio jest zachowywana na wyjściu.
- Jeśli wideo nie ma ścieżki audio, żądanie zwraca błąd 400.
