---
description: "Zet CSV-, TSV- of Excel-gegevens om in SQL CREATE TABLE- en INSERT-opdrachten."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 7f073305caaa
i18n_hash_version: 2
---

# CSV / Excel naar SQL {#csv-to-sql}

Zet een CSV-, TSV- of Excel-werkblad om in SQL dat je direct kunt uitvoeren. De uitvoer bevat een CREATE TABLE-opdracht (optioneel) en gebundelde INSERT-opdrachten, gequote voor PostgreSQL, MySQL of SQLite.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Accepteert multipart-formuliergegevens met één spreadsheet en een optionele JSON-string settings.

## Parameters {#parameters}

| Parameter | Type | Standaard | Beschrijving |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Tabel die wordt gemaakt en gevuld |
| `dialect` | string | `"postgres"` | postgres, mysql of sqlite |
| `createTable` | boolean | `true` | De CREATE TABLE-opdracht uitvoeren |
| `rowsPerInsert` | integer | `100` | Rijen per INSERT (1-1000) |
| `sheet` | integer | `1` | Werkbladnummer voor XLSX-invoer |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Voorbeelduitvoer {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Opmerkingen {#notes}

- Accepteert .csv, .tsv en .xlsx. Bij een werkmap kiest sheet het werkblad.
- Namen worden gequote met " voor PostgreSQL en SQLite, of met backticks voor MySQL. Een aanhalingsteken in een naam wordt verdubbeld.
- Enkele aanhalingstekens in waarden worden verdubbeld. MySQL escapet ook backslashes en schrijft een NUL-byte als \0. PostgreSQL en SQLite kunnen geen NUL in tekst opslaan, dus een bestand met een NUL wordt geweigerd.
- Type-inferentie blijft voorzichtig: INTEGER of BIGINT alleen als elke waarde een geheel getal is, NUMERIC voor decimalen, DATE of TIMESTAMP voor ISO-datums en anders TEXT.
- Lege cellen worden NULL, Excel-datums worden vóór de inferentie ISO 8601-tijdstempels, en dubbele kolomkoppen worden geweigerd.
