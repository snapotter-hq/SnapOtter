---
description: "Powiększa wideo 2x lub 4x za pomocą Real-ESRGAN, klatka po klatce, z zachowaniem oryginalnego dźwięku."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 2e2127d00160
i18n_hash_version: 2
---

# Powiększanie wideo {#upscale-video}

Powiększa wideo do 2x lub 4x jego rozmiaru. Każda klatka przechodzi przez ten sam model Real-ESRGAN co narzędzie do obrazów [Powiększanie obrazu](/pl/tools/image/upscale), a wideo jest składane na nowo z oryginalną liczbą klatek na sekundę i skopiowanym oryginalnym dźwiękiem. Wymaga GPU.

## Wymagania {#requirements}

- Funkcja AI Upscale & Enhance, zainstalowana w Ustawienia > Funkcje AI.
- Karta graficzna NVIDIA dostępna dla sidecara AI. Na serwerze tylko z CPU narzędzie odmawia uruchomienia (HTTP 400) zamiast zaczynać zadanie, które trwałoby godzinami na klip. Strona internetowa informuje o tym przed wgraniem pliku. Narzędzie do obrazów Powiększanie obrazu nadal działa na CPU.
- Powiększanie wideo zawsze działa na własnym sidecarze serwera, nigdy na [zdalnym workerze AI](/pl/guide/configuration).

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Przyjmuje dane multipart z plikiem wideo i polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| scale | number | Nie | `2` | Współczynnik powiększenia, `2` lub `4` |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limity {#limits}

Każdy limit to zmienna środowiskowa, a `0` wyłącza dany limit.

| Zmienna | Domyślnie | Ogranicza |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Długość klipu w sekundach |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Łączna liczba klatek po zdekodowaniu |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Szerokość razy wysokość każdej klatki wyjściowej (około 4K) |

Klip przekraczający limit dostaje odpowiedź 400, zanim ruszy jakiekolwiek zadanie. Klatki leżą na dysku jako pliki PNG, dopóki trwa zadanie, więc podnosząc te limity, pamiętaj o wolnym miejscu w katalogu roboczym. `MAX_VIDEO_DURATION_S` i limit czasu zadania nadal obowiązują dodatkowo.

## Uwagi {#notes}

- Wynik zachowuje kontener i liczbę klatek na sekundę źródła. Każda ścieżka audio jest kopiowana bez ponownego kodowania, więc synchronizacja się nie przesuwa. Ścieżki napisów i danych nie są przenoszone.
- Wynik to 8-bitowy H.264 (lub natywny kodek kontenera). Źródła HDR i 10-bitowe wychodzą jako 8-bitowe SDR.
- Postęp jest raportowany na klatkę. Model ładuje się raz na klip, a rozgrzany sidecar trzyma go załadowanego dla następnego.
- Źródło bez odczytywalnej liczby klatek na sekundę zwraca 400.
