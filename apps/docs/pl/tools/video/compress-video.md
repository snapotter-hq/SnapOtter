---
description: "Zmniejsz rozmiar pliku wideo z kontrolą jakości lub do docelowego rozmiaru pliku."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 3b0bf217c2e6
i18n_hash_version: 2
---

# Kompresuj wideo {#compress-video}

Zmniejsz rozmiar plików wideo za pomocą konfigurowalnej siły kompresji i opcjonalnego zmniejszenia rozdzielczości albo skompresuj do docelowego rozmiaru pliku, aby wynik zmieścił się w limicie przesyłania.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Przyjmuje dane formularza multipart z plikiem wideo i polem JSON `settings`. To jest endpoint asynchroniczny - zwraca `202 Accepted` natychmiast, a postęp jest przesyłany strumieniowo przez SSE pod `GET /api/v1/jobs/{jobId}/progress`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| mode | string | Nie | `"quality"` | Tryb kompresji: `quality` lub `targetSize` |
| quality | string | Nie | `"balanced"` | Siła kompresji: `light`, `balanced`, `strong`. Używane, gdy tryb to `quality` |
| resolution | string | Nie | `"original"` | Rozdzielczość wyjściowa: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | Nie | - | Docelowy rozmiar pliku w KB (1 KB = 1000 bajtów). Wymagane w trybie `targetSize` |

## Przykładowe żądanie {#example-request}

Skompresuj z poziomem jakości i rozdzielczością:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Skompresuj do celu 10 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Uwagi {#notes}

- Ustawienie wstępne `light` zachowuje jakość zbliżoną do oryginalnej. Ustawienie wstępne `strong` agresywnie zmniejsza rozmiar pliku kosztem wierności wizualnej.
- Zmniejszenie rozdzielczości (np. z 4K do 720p) łączy się z kompresją, dając znaczną redukcję rozmiaru.
- Aktualizacje postępu są dostępne przez SSE pod `GET /api/v1/jobs/{jobId}/progress` aż do zakończenia zadania.
- W trybie `targetSize` narzędzie wylicza przepływność wideo z celu i wykrytego czasu trwania wideo, odejmuje udział ścieżki audio i koduje H.264 MP4. Mierzy wynik i ponawia raz z niższą przepływnością, jeśli plik nadal przekracza cel; wynik zadania dodaje wtedy `targetKb` i `targetMet: true`.
- Tryb docelowy zawsze zapisuje H.264 MP4. `quality` jest ignorowane, a `resolution` nadal obowiązuje.
- Interfejs webowy oferuje ustawienia wstępne Discord (10 MB), WhatsApp (16 MB) i e-mail (25 MB), które wysyłają `targetSizeKb` równe 10000, 16000 i 25000.
- Cel zbyt mały na oglądalny obraz jest odrzucany z `TARGET_SIZE_EXCEEDED` zamiast zwracać pokaz slajdów. Wideo, którego czasu trwania nie można wykryć, kończy się błędem `MEDIA_UNDECODABLE`.
