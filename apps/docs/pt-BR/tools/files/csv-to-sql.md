---
description: "Converta dados CSV, TSV ou Excel em instruções SQL CREATE TABLE e INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 55dc330b3c81
i18n_hash_version: 2
---

# CSV / Excel para SQL {#csv-to-sql}

Converta uma planilha CSV, TSV ou Excel em SQL que você pode executar diretamente. A saída contém uma instrução CREATE TABLE (opcional) e instruções INSERT agrupadas, escapadas para PostgreSQL, MySQL ou SQLite.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Aceita dados de formulário multipart com uma planilha e uma string JSON settings opcional.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Padrão | Descrição |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Tabela a criar e preencher |
| `dialect` | string | `"postgres"` | postgres, mysql ou sqlite |
| `createTable` | boolean | `true` | Emitir a instrução CREATE TABLE |
| `rowsPerInsert` | integer | `100` | Linhas por INSERT (1-1000) |
| `sheet` | integer | `1` | Número da planilha para entrada XLSX |

## Requisição de exemplo {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Saída de exemplo {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Observações {#notes}

- Aceita .csv, .tsv e .xlsx. Em uma pasta de trabalho, sheet seleciona a planilha.
- Identificadores são escapados com " no PostgreSQL e SQLite, ou com crases no MySQL. Uma aspa dentro do nome é duplicada.
- Aspas simples nos valores são duplicadas. O MySQL também escapa barras invertidas e grava um byte NUL como \0. PostgreSQL e SQLite não conseguem armazenar NUL em texto, então um arquivo que o contenha é recusado.
- A inferência de tipos é conservadora: INTEGER ou BIGINT apenas quando todos os valores são inteiros, NUMERIC para decimais, DATE ou TIMESTAMP para datas ISO e TEXT nos demais casos.
- Células vazias viram NULL, datas do Excel viram carimbos ISO 8601 antes da inferência e cabeçalhos de coluna duplicados são recusados.
