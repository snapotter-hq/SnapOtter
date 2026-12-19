---
description: "Konwertuj dane CSV, TSV lub Excel na instrukcje SQL CREATE TABLE i INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 578f23af78be
i18n_hash_version: 2
---

# CSV / Excel do SQL {#csv-to-sql}

Konwertuje arkusz CSV, TSV lub Excel na SQL gotowy do uruchomienia. Wynik zawiera instrukcję CREATE TABLE (opcjonalnie) i połączone instrukcje INSERT, cytowane dla PostgreSQL, MySQL lub SQLite.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Przyjmuje dane formularza multipart z jednym arkuszem i opcjonalnym ciągiem JSON settings.

## Parametry {#parameters}

| Parametr | Typ | Domyślnie | Opis |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Tabela do utworzenia i wypełnienia |
| `dialect` | string | `"postgres"` | postgres, mysql lub sqlite |
| `createTable` | boolean | `true` | Wygeneruj instrukcję CREATE TABLE |
| `rowsPerInsert` | integer | `100` | Wiersze na INSERT (1-1000) |
| `sheet` | integer | `1` | Numer arkusza dla danych XLSX |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Przykładowy wynik {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Uwagi {#notes}

- Obsługuje .csv, .tsv i .xlsx. W skoroszycie sheet wybiera arkusz.
- Nazwy są cytowane znakiem " w PostgreSQL i SQLite albo backtickiem w MySQL. Cudzysłów w nazwie jest podwajany.
- Pojedyncze cudzysłowy w wartościach są podwajane. MySQL escapuje też ukośniki odwrotne i zapisuje bajt NUL jako \0. PostgreSQL i SQLite nie mogą przechowywać NUL w tekście, więc plik z nim jest odrzucany.
- Wnioskowanie typów pozostaje ostrożne: INTEGER lub BIGINT tylko gdy każda wartość jest liczbą całkowitą, NUMERIC dla ułamków, DATE lub TIMESTAMP dla dat ISO, w pozostałych przypadkach TEXT.
- Puste komórki stają się NULL, daty Excel przed wnioskowaniem zamieniają się w znaczniki czasu ISO 8601, a zduplikowane nagłówki kolumn są odrzucane.
