---
description: "Convierte datos CSV, TSV o Excel en sentencias SQL CREATE TABLE e INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 66a8cdbf19d8
i18n_hash_version: 2
---

# CSV / Excel a SQL {#csv-to-sql}

Convierte una hoja CSV, TSV o Excel en SQL que puedes ejecutar directamente. La salida contiene una sentencia CREATE TABLE (opcional) y sentencias INSERT agrupadas, entrecomilladas para PostgreSQL, MySQL o SQLite.

## Punto de acceso de la API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Acepta datos de formulario multipart con una hoja de cálculo y una cadena JSON settings opcional.

## Parámetros {#parameters}

| Parámetro | Tipo | Predeterminado | Descripción |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Tabla que se va a crear y rellenar |
| `dialect` | string | `"postgres"` | postgres, mysql o sqlite |
| `createTable` | boolean | `true` | Emitir la sentencia CREATE TABLE |
| `rowsPerInsert` | integer | `100` | Filas por INSERT (1-1000) |
| `sheet` | integer | `1` | Número de hoja para entradas XLSX |

## Solicitud de ejemplo {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Salida de ejemplo {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Notas {#notes}

- Acepta .csv, .tsv y .xlsx. En un libro, sheet selecciona la hoja.
- Los identificadores se entrecomillan con " en PostgreSQL y SQLite, o con comillas invertidas en MySQL. Una comilla dentro de un nombre se duplica.
- Las comillas simples de los valores se duplican. MySQL también escapa las barras invertidas y escribe un byte NUL como \0. PostgreSQL y SQLite no pueden almacenar NUL en texto, así que se rechaza un archivo que lo contenga.
- La inferencia de tipos es conservadora: INTEGER o BIGINT solo si todos los valores son enteros, NUMERIC para decimales, DATE o TIMESTAMP para fechas ISO y TEXT en el resto.
- Las celdas vacías se convierten en NULL, las fechas de Excel en marcas de tiempo ISO 8601 antes de inferir, y las cabeceras duplicadas se rechazan.
