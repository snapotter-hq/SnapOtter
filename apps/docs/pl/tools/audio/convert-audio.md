---
description: "Konwertuj dźwięk między formatami MP3, WAV, OGG, FLAC i M4A lub do docelowego rozmiaru pliku."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 10baf801144f
i18n_hash_version: 2
---

# Konwertuj audio {#convert-audio}

Konwertuj pliki audio między popularnymi formatami, w tym MP3, WAV, OGG, FLAC i M4A, z konfigurowalną przepływnością i częstotliwością próbkowania, albo skompresuj do docelowego rozmiaru pliku, aby wynik zmieścił się w limicie przesyłania.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Przyjmuje dane formularza multipart z plikiem audio oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| format | string | Nie | `"mp3"` | Format wyjściowy: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | Nie | `"bitrate"` | Tryb konwersji: `bitrate` lub `targetSize` |
| bitrateKbps | integer | Nie | `192` | Przepływność wyjściowa w kbps (32 do 320). Używane, gdy tryb to `bitrate` |
| targetSizeKb | number | Nie | - | Docelowy rozmiar pliku w KB (1 KB = 1000 bajtów). Wymagane w trybie `targetSize`. Tylko `mp3` i `m4a` mogą go spełnić |
| sampleRate | integer | Nie | częstotliwość źródłowa | Wyjściowa częstotliwość próbkowania w Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` lub `96000`. 96000 jest dostępne dla formatów innych niż mp3; mp3 sięga maksymalnie 48000. Pomiń, aby zachować częstotliwość źródłową |

## Przykładowe żądanie {#example-request}

Konwertuj do MP3 przy 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Skompresuj do celu 5 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Uwagi {#notes}

- Obsługiwane formaty wejściowe obejmują MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF i OPUS.
- Przepływność dotyczy tylko formatów stratnych (MP3, OGG, M4A). Formaty bezstratne, takie jak WAV i FLAC, ignorują to ustawienie.
- Wyjście MP3 obsługuje częstotliwości próbkowania do 48000 Hz. Opcja 96000 Hz dotyczy tylko formatów WAV, OGG, FLAC i M4A.
- Przepływność MP3 jest ograniczona przez częstotliwość próbkowania: maksymalnie 64 kbps przy 8000 Hz i 160 kbps przy 16000 lub 22050 Hz. Żądania przekraczające ten limit są odrzucane, a nie po cichu obniżane.
- Nazwa pliku wyjściowego zachowuje oryginalną nazwę z nowym rozszerzeniem.
- W trybie `targetSize` narzędzie wylicza stałą przepływność z celu i wykrytego czasu trwania dźwięku, dzięki czemu wynik pozostaje na poziomie celu lub poniżej. Wynik zadania dodaje `targetKb`, `targetMet: true` i wybraną `bitrateKbps`.
- Tryb docelowy wymaga wyjścia `mp3` lub `m4a`: to kodery o stałej przepływności, których rozmiar zależy od przepływności. `wav`, `flac` i `ogg` są odrzucane z `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- Tryb docelowy nigdy nie schodzi poniżej 32 kbps. Cel zbyt mały dla klipu przy tym progu jest odrzucany z `AUDIO_TARGET_UNREACHABLE`, a komunikat podaje najmniejszy rozmiar, jaki dźwięk może osiągnąć. Jeśli nie można wykryć długości, żądanie kończy się błędem `AUDIO_DURATION_UNKNOWN`.
- W trybie docelowym MP3 wyliczona przepływność jest obniżana do limitu formatu przy niskich częstotliwościach próbkowania wyjścia (64 kbps przy 8000 Hz, 160 kbps przy 16000 lub 22050 Hz). Plik może wtedy być tylko mniejszy.
