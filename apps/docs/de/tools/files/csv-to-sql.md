---
description: "CSV-, TSV- oder Excel-Daten in SQL-Anweisungen CREATE TABLE und INSERT umwandeln."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: d5f8d070d24e
i18n_hash_version: 2
---

# CSV / Excel zu SQL {#csv-to-sql}

Wandelt eine CSV-, TSV- oder Excel-Tabelle in direkt ausführbares SQL um. Die Ausgabe enthält eine CREATE-TABLE-Anweisung (optional) und gebündelte INSERT-Anweisungen, quotiert für PostgreSQL, MySQL oder SQLite.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Nimmt Multipart-Formulardaten mit einer Tabelle und einem optionalen JSON-String settings entgegen.

## Parameter {#parameters}

| Parameter | Typ | Standard | Beschreibung |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Tabelle, die erstellt und befüllt wird |
| `dialect` | string | `"postgres"` | postgres, mysql oder sqlite |
| `createTable` | boolean | `true` | CREATE-TABLE-Anweisung ausgeben |
| `rowsPerInsert` | integer | `100` | Zeilen pro INSERT (1-1000) |
| `sheet` | integer | `1` | Arbeitsblattnummer für XLSX-Eingaben |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Beispielausgabe {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Hinweise {#notes}

- Akzeptiert .csv, .tsv und .xlsx. Bei einer Arbeitsmappe wählt sheet das Arbeitsblatt aus.
- Bezeichner werden für PostgreSQL und SQLite mit " und für MySQL mit Backticks quotiert. Ein Anführungszeichen im Namen wird verdoppelt.
- Einfache Anführungszeichen in Werten werden verdoppelt. MySQL maskiert außerdem Backslashes und schreibt ein NUL-Byte als \0. PostgreSQL und SQLite können NUL nicht in Text speichern, daher wird eine Datei damit abgelehnt.
- Die Typerkennung bleibt konservativ: INTEGER oder BIGINT nur, wenn jeder Wert eine Ganzzahl ist, NUMERIC für Dezimalzahlen, DATE oder TIMESTAMP für ISO-Daten, sonst TEXT.
- Leere Zellen werden zu NULL, Excel-Daten vor der Erkennung zu ISO-8601-Zeitstempeln, und doppelte Spaltenüberschriften werden abgelehnt.
