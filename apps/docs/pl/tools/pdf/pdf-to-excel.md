---
description: "Wyodrębnij tabele z PDF-a do skoroszytu Excel lub plików CSV."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 8e977e477e66
i18n_hash_version: 2
---

# PDF na Excel {#pdf-to-excel}

Przenieś tabele z PDF-a do arkusza kalkulacyjnego. Domyślnie każda wykryta tabela staje się osobnym arkuszem w jednym skoroszycie `.xlsx`, nazwanym od strony, z której pochodzi (na przykład `Page 3 Table 1`).

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Przyjmuje dane formularza multipart z plikiem PDF i polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Domyślnie | Opis |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` wyodrębnia tylko wykryte tabele. `text` zapisuje arkusz na stronę z jednym wierszem na linię tekstu. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` zwraca jeden skoroszyt z arkuszem na tabelę lub stronę. `csv` zwraca pojedynczy `.csv`, gdy jest jeden arkusz, a w przeciwnym razie `.zip` z plikiem na arkusz. |
| `pages` | string | wszystkie strony | Strony do odczytu, w tej samej składni co w innych narzędziach stron: `1-3, 5, 8-10`. `z` oznacza ostatnią stronę. |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## Uwagi {#notes}

- Akceptowany format wejściowy: `.pdf`.
- To narzędzie działa długo: pojedynczy plik zwraca `202` z `jobId`, a postęp jest przesyłany z `/api/v1/jobs/{jobId}/progress`.
- Wykrywanie tabel czyta linie, które PDF rysuje wokół komórek. Tabela rozdzielona tylko odstępami może wrócić ze scalonymi lub rozdzielonymi komórkami albo wcale; tryb `text` jest dla takich stron uczciwym rozwiązaniem zastępczym. OCR nie jest częścią tego narzędzia, więc zeskanowaną stronę trzeba najpierw przepuścić przez [PDF OCR](./ocr-pdf).
- Komórki są zapisywane jako tekst, dzięki czemu zera wiodące i długie numery kont przetrwają. Po otwarciu pliku Excel może zaproponować konwersję komórek wyglądających na liczby.
- W wyniku `csv` komórka zaczynająca się od `=`, `+`, `-` lub `@` jest zapisywana z apostrofem na początku, dzięki czemu Excel i LibreOffice pokazują ją jako tekst, zamiast wykonywać jako formułę. Zwykłe liczby, takie jak `-3`, pozostają bez zmian. Wynik `xlsx` już zapisuje każdą komórkę jako tekst.
- Arkuszami stają się tylko strony z warstwą tekstową i wykrytymi tabelami. Gdy każda strona jest skanem, żądanie kończy się błędem 422 `NO_TEXT_LAYER`, który proponuje OCR; gdy strony mają tekst, ale nie mają tabel z liniami, kończy się błędem 422 wskazującym tryb `text`. Pominięte strony w mieszanym dokumencie są liczone w polu `scannedPages`.
- Pola odpowiedzi `sheets`, `tables` i `pages` mówią, ile wyodrębniono.
