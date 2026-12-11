---
description: "Перетворіть дані CSV, TSV або Excel на SQL-інструкції CREATE TABLE та INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 6c40d14d9419
i18n_hash_version: 2
---

# CSV / Excel у SQL {#csv-to-sql}

Перетворює аркуш CSV, TSV або Excel на SQL, який можна виконати одразу. Результат містить інструкцію CREATE TABLE (необов'язково) та пакети інструкцій INSERT, екрановані для PostgreSQL, MySQL або SQLite.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Приймає дані multipart-форми з однією таблицею та необов'язковим JSON-рядком settings.

## Параметри {#parameters}

| Параметр | Тип | Типово | Опис |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Таблиця, яку потрібно створити й заповнити |
| `dialect` | string | `"postgres"` | postgres, mysql або sqlite |
| `createTable` | boolean | `true` | Вивести інструкцію CREATE TABLE |
| `rowsPerInsert` | integer | `100` | Рядків на INSERT (1-1000) |
| `sheet` | integer | `1` | Номер аркуша для вхідного XLSX |

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Приклад результату {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Примітки {#notes}

- Підтримує .csv, .tsv і .xlsx. Для книги sheet вибирає аркуш.
- Назви екрануються символом " у PostgreSQL і SQLite або зворотними лапками в MySQL. Лапка в назві подвоюється.
- Одинарні лапки у значеннях подвоюються. MySQL також екранує зворотні слеші й записує байт NUL як \0. PostgreSQL і SQLite не можуть зберігати NUL у тексті, тому файл із ним відхиляється.
- Виведення типів залишається обережним: INTEGER або BIGINT лише коли всі значення цілі, NUMERIC для дробів, DATE або TIMESTAMP для дат ISO, інакше TEXT.
- Порожні клітинки стають NULL, дати Excel перед виведенням типів перетворюються на часові позначки ISO 8601, а повторювані заголовки стовпців відхиляються.
