---
description: "Wyrównaj głośność do -16 LUFS dla strumieniowania i podcastów (pomiar głośności EBU R128)."
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: 2200de6cbb0a
---

# Normalizuj audio {#normalize-audio}

Wyrównaj głośność dźwięku do -16 LUFS, używając normalizacji EBU R128, celu dla strumieniowania i podcastów.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

Przyjmuje dane formularza multipart z plikiem audio oraz polem JSON `settings`.

## Parametry {#parameters}

To narzędzie nie ma konfigurowalnych parametrów. Stosuje normalizację głośności EBU R128 przy -16 LUFS automatycznie.

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## Uwagi {#notes}

- Używa pomiaru głośności EBU R128, celując w -16 LUFS dla strumieniowania i podcastów.
- Idealne do podcastów, audiobooków i innych treści strumieniowanych, gdzie ważna jest spójna głośność.
- Źródłowa częstotliwość próbkowania jest zachowywana w wyjściu.
- Wyjście zwykle zachowuje kontener wejściowy. Wejście AAC jest zapisywane jako M4A, a nieobsługiwane wejścia tylko do dekodowania są zapisywane awaryjnie jako MP3.
