---
description: "Zamienia mowę na tekst dzięki transkrypcji opartej na AI."
i18n_source_hash: 359eab312bad
i18n_provenance: human
i18n_output_hash: eee61970ff06
i18n_hash_version: 2
---

# Transkrypcja audio {#transcribe-audio}

Zamienia mowę na tekst przy użyciu transkrypcji opartej na AI (faster-whisper). Obsługuje formaty wyjściowe zwykłego tekstu, SRT i VTT z automatycznym lub ręcznym wyborem języka.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/audio/transcribe-audio`

Przyjmuje dane formularza multipart z plikiem audio oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślny | Opis |
|-----------|------|----------|---------|-------------|
| language | string | Nie | `"auto"` | Język: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| model | string | Nie | `"small"` | Rozmiar modelu Whisper: `tiny`, `base`, `small`, `medium`. W pakiecie transkrypcji jest tylko `small`; pozostałe rozmiary wymagają katalogu w `<MODELS_PATH>/faster-whisper-<size>` lub `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1` i są wolniejsze na CPU |
| outputFormat | string | Nie | `"txt"` | Format wyjściowy: `txt`, `srt`, `vtt` |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/transcribe-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"language": "en", "outputFormat": "srt"}'
```

## Przykładowa odpowiedź {#example-response}

To jest narzędzie asynchroniczne. API natychmiast zwraca `202 Accepted`:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Śledź postęp przez SSE pod `GET /api/v1/jobs/{jobId}/progress`. Po zakończeniu zadania strumień SSE dostarcza końcowy wynik z `downloadUrl`.

## Uwagi {#notes}

- Wymaga zainstalowania pakietu funkcji **transcription**. Zwraca `409` z kodem `FEATURE_NOT_INSTALLED`, brakującym `feature`, `featureName` oraz `estimatedSize`, jeśli pakiet nie jest dostępny.
- Do transkrypcji używa faster-whisper. Język `auto` automatycznie wykrywa mówiony język.
- Formaty `srt` i `vtt` zawierają znaczniki czasu dla każdego segmentu, odpowiednie do napisów.
- Format `txt` zwraca zwykły tekst bez znaczników czasu.
- To jest długotrwałe narzędzie AI; czas przetwarzania zależy od długości audio i sprzętu serwera.
