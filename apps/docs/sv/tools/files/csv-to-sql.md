---
description: "Omvandla CSV-, TSV- eller Excel-data till SQL-satserna CREATE TABLE och INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 52e69538faf2
i18n_hash_version: 2
---

# CSV / Excel till SQL {#csv-to-sql}

Omvandlar ett CSV-, TSV- eller Excel-ark till SQL som kan köras direkt. Resultatet innehåller en CREATE TABLE-sats (valfri) och batchade INSERT-satser, citats för PostgreSQL, MySQL eller SQLite.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Tar emot multipart-formulärdata med ett kalkylark och en valfri JSON-sträng settings.

## Parametrar {#parameters}

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Tabell att skapa och fylla |
| `dialect` | string | `"postgres"` | postgres, mysql eller sqlite |
| `createTable` | boolean | `true` | Skriv ut CREATE TABLE-satsen |
| `rowsPerInsert` | integer | `100` | Rader per INSERT (1-1000) |
| `sheet` | integer | `1` | Bladnummer för XLSX-indata |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Exempelutdata {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Anteckningar {#notes}

- Accepterar .csv, .tsv och .xlsx. För en arbetsbok väljer sheet bladet.
- Namn citats med " för PostgreSQL och SQLite, eller med backticks för MySQL. Ett citattecken i ett namn dubbleras.
- Enkla citattecken i värden dubbleras. MySQL escaprar även backslashes och skriver en NUL-byte som \0. PostgreSQL och SQLite kan inte lagra NUL i text, så en fil som innehåller det avvisas.
- Typinferensen är försiktig: INTEGER eller BIGINT bara när varje värde är ett heltal, NUMERIC för decimaler, DATE eller TIMESTAMP för ISO-datum och TEXT annars.
- Tomma celler blir NULL, Excel-datum blir ISO 8601-tidsstämplar före inferensen och dubblerade kolumnrubriker avvisas.
