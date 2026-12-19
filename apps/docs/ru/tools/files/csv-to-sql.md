---
description: "Преобразуйте данные CSV, TSV или Excel в SQL-инструкции CREATE TABLE и INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: bd551ca0b509
i18n_hash_version: 2
---

# CSV / Excel в SQL {#csv-to-sql}

Преобразует лист CSV, TSV или Excel в SQL, который можно выполнить сразу. Выходные данные содержат инструкцию CREATE TABLE (необязательно) и пакеты инструкций INSERT, экранированные для PostgreSQL, MySQL или SQLite.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Принимает данные multipart-формы с одной таблицей и необязательной JSON-строкой settings.

## Параметры {#parameters}

| Параметр | Тип | По умолчанию | Описание |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Таблица, которую нужно создать и заполнить |
| `dialect` | string | `"postgres"` | postgres, mysql или sqlite |
| `createTable` | boolean | `true` | Вывести инструкцию CREATE TABLE |
| `rowsPerInsert` | integer | `100` | Строк на INSERT (1-1000) |
| `sheet` | integer | `1` | Номер листа для входного XLSX |

## Пример запроса {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Пример вывода {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Примечания {#notes}

- Поддерживает .csv, .tsv и .xlsx. Для книги sheet выбирает лист.
- Имена экранируются символом " в PostgreSQL и SQLite или обратными кавычками в MySQL. Кавычка внутри имени удваивается.
- Одинарные кавычки в значениях удваиваются. MySQL также экранирует обратные слеши и записывает байт NUL как \0. PostgreSQL и SQLite не могут хранить NUL в тексте, поэтому файл с ним отклоняется.
- Вывод типов остаётся осторожным: INTEGER или BIGINT только если все значения целые, NUMERIC для дробей, DATE или TIMESTAMP для дат ISO, иначе TEXT.
- Пустые ячейки становятся NULL, даты Excel перед выводом типов превращаются в метки времени ISO 8601, а повторяющиеся заголовки столбцов отклоняются.
