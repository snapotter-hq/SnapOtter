---
description: "Podziel utwór na wokal, perkusję, bas i pozostałe stemy za pomocą Demucs, jako osobne pliki w archiwum ZIP."
i18n_source_hash: 11a2747236fc
i18n_provenance: machine
i18n_output_hash: 0abf45b99729
i18n_hash_version: 2
---

# Rozdzielanie stemów {#stem-separation}

Podziel utwór na stemy, które możesz zremiksować, wykorzystać jako sample albo zaśpiewać do nich. Tryb dwóch stemów daje wokal i całą resztę (a cappella i podkład instrumentalny). Tryb czterech stemów daje perkusję, bas, pozostałe i wokal. Rozdzielanie działa na Twoim serwerze z użyciem Demucs, więc utwór nigdy nie opuszcza Twojej sieci.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Przyjmuje dane formularza multipart z jednym plikiem audio oraz opcjonalnym ciągiem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślny | Opis |
|-----------|------|----------|---------|-------------|
| mode | string | Nie | `"two-stem"` | `two-stem` zwraca `vocals` i `accompaniment`. `four-stem` zwraca `drums`, `bass`, `other` i `vocals`. |
| model | string | Nie | `"htdemucs"` | `htdemucs` to model standardowy. `htdemucs_ft` uruchamia cztery dostrojone modele, trwa około cztery razy dłużej i rozdziela nieco czyściej. |
| outputFormat | string | Nie | `"mp3"` | Format każdego stemu: `mp3` (320 kbps), `wav` (16-bitowy) lub `flac` (16-bitowy). |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Przykładowa odpowiedź {#example-response}

To narzędzie asynchroniczne. API od razu zwraca `202 Accepted`:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Postęp śledzisz przez SSE pod adresem `GET /api/v1/jobs/{jobId}/progress`. Po zakończeniu zadania strumień SSE dostarcza wynik końcowy z polem `downloadUrl`. Pobierany plik to archiwum ZIP o nazwie `<file>_stems.zip`, zawierające po jednym pliku na stem, na przykład `song_vocals.wav` i `song_drums.wav`. Wynik zadania wymienia nazwy stemów w polu `resultPayload.stems`.

## Uwagi {#notes}

- Wymaga zainstalowanego pakietu funkcji **stem-separation**. Jeśli pakiet jest niedostępny, zwraca `409` z kodem `FEATURE_NOT_INSTALLED`, brakującym `feature`, `featureName` i `estimatedSize`. Pakiet ma około 2-3 GB i zawiera wagi obu modeli, więc nic nie jest pobierane w trakcie żądania.
- Na CPU rozdzielanie jest wolne: spodziewaj się czasu kilkukrotnie dłuższego niż utwór, a z `htdemucs_ft` około cztery razy dłuższego. Karta NVIDIA GPU znacznie je przyspiesza.
- Działa każde wejście, które serwer potrafi zdekodować. Jest ono najpierw konwertowane do stereo 44.1 kHz, więc źródło mono daje dwa identyczne kanały w każdym stemie.
- Stem może zawierać słabe ślady innych instrumentów. Tak działa model, to nie jest błąd pliku.
- Rozdzielanie stemów zawsze działa na lokalnym module pomocniczym AI i nie jest przekazywane do zdalnego workera AI.