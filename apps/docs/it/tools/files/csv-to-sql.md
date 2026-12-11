---
description: "Converti dati CSV, TSV o Excel in istruzioni SQL CREATE TABLE e INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 85a365d3b9a1
i18n_hash_version: 2
---

# CSV / Excel in SQL {#csv-to-sql}

Converte un foglio CSV, TSV o Excel in SQL eseguibile direttamente. L'output contiene un'istruzione CREATE TABLE (opzionale) e istruzioni INSERT raggruppate, quotate per PostgreSQL, MySQL o SQLite.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Accetta dati di modulo multipart con un foglio di calcolo e una stringa JSON settings opzionale.

## Parametri {#parameters}

| Parametro | Tipo | Predefinito | Descrizione |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Tabella da creare e popolare |
| `dialect` | string | `"postgres"` | postgres, mysql o sqlite |
| `createTable` | boolean | `true` | Emetti l'istruzione CREATE TABLE |
| `rowsPerInsert` | integer | `100` | Righe per INSERT (1-1000) |
| `sheet` | integer | `1` | Numero di foglio per input XLSX |

## Richiesta di esempio {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Output di esempio {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Note {#notes}

- Accetta .csv, .tsv e .xlsx. Per una cartella di lavoro, sheet seleziona il foglio.
- Gli identificatori sono quotati con " per PostgreSQL e SQLite, o con backtick per MySQL. Un apice nel nome viene raddoppiato.
- Gli apici singoli nei valori vengono raddoppiati. MySQL esegue anche l'escape delle barre rovesciate e scrive un byte NUL come \0. PostgreSQL e SQLite non possono memorizzare NUL nel testo, quindi un file che lo contiene viene rifiutato.
- L'inferenza dei tipi resta prudente: INTEGER o BIGINT solo se ogni valore è un intero, NUMERIC per i decimali, DATE o TIMESTAMP per le date ISO, altrimenti TEXT.
- Le celle vuote diventano NULL, le date Excel diventano timestamp ISO 8601 prima dell'inferenza e le intestazioni di colonna duplicate vengono rifiutate.
