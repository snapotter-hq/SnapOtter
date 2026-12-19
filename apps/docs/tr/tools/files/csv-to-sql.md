---
description: "CSV, TSV veya Excel verilerini SQL CREATE TABLE ve INSERT ifadelerine dönüştürün."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: f8634a9937af
i18n_hash_version: 2
---

# CSV / Excel'den SQL'e {#csv-to-sql}

Bir CSV, TSV veya Excel çalışma sayfasını doğrudan çalıştırabileceğiniz SQL'e dönüştürür. Çıktı, PostgreSQL, MySQL veya SQLite için tırnaklanmış bir CREATE TABLE ifadesi (isteğe bağlı) ve toplu INSERT ifadeleri içerir.

## API uç noktası {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Bir elektronik tablo ve isteğe bağlı bir JSON settings dizesiyle multipart form verisi alır.

## Parametreler {#parameters}

| Parametre | Tür | Varsayılan | Açıklama |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Oluşturulacak ve doldurulacak tablo |
| `dialect` | string | `"postgres"` | postgres, mysql veya sqlite |
| `createTable` | boolean | `true` | CREATE TABLE ifadesini üret |
| `rowsPerInsert` | integer | `100` | INSERT başına satır (1-1000) |
| `sheet` | integer | `1` | XLSX girişi için çalışma sayfası numarası |

## Örnek istek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Örnek çıktı {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Notlar {#notes}

- .csv, .tsv ve .xlsx dosyalarını kabul eder. Çalışma kitabında sheet, çalışma sayfasını seçer.
- Tanımlayıcılar PostgreSQL ve SQLite için " ile, MySQL için ters tırnakla tırnaklanır. Ad içindeki tırnak ikiye katlanır.
- Değerlerdeki tek tırnaklar ikiye katlanır. MySQL ayrıca ters eğik çizgileri kaçırır ve NUL baytını \0 olarak yazar. PostgreSQL ve SQLite metinde NUL saklayamaz, bu yüzden bunu içeren dosya reddedilir.
- Tür çıkarımı temkinli kalır: yalnızca her değer tam sayıysa INTEGER veya BIGINT, ondalıklar için NUMERIC, ISO tarihler için DATE veya TIMESTAMP, aksi halde TEXT.
- Boş hücreler NULL olur, Excel tarihleri çıkarımdan önce ISO 8601 zaman damgasına dönüşür ve yinelenen sütun başlıkları reddedilir.
