---
description: "Ubah data CSV, TSV, atau Excel menjadi pernyataan SQL CREATE TABLE dan INSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 626ac170575f
i18n_hash_version: 2
---

# CSV / Excel ke SQL {#csv-to-sql}

Ubah lembar kerja CSV, TSV, atau Excel menjadi SQL yang bisa langsung dijalankan. Hasilnya berisi pernyataan CREATE TABLE (opsional) dan pernyataan INSERT yang dibatch, dikutip untuk PostgreSQL, MySQL, atau SQLite.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Menerima data formulir multipart dengan satu spreadsheet dan string JSON settings opsional.

## Parameter {#parameters}

| Parameter | Tipe | Default | Deskripsi |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Tabel yang akan dibuat dan diisi |
| `dialect` | string | `"postgres"` | postgres, mysql, atau sqlite |
| `createTable` | boolean | `true` | Terbitkan pernyataan CREATE TABLE |
| `rowsPerInsert` | integer | `100` | Baris per INSERT (1-1000) |
| `sheet` | integer | `1` | Nomor lembar kerja untuk input XLSX |

## Contoh permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Contoh keluaran {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Catatan {#notes}

- Menerima .csv, .tsv, dan .xlsx. Untuk buku kerja, sheet memilih lembar kerja.
- Pengenal dikutip dengan " untuk PostgreSQL dan SQLite, atau dengan backtick untuk MySQL. Tanda kutip di dalam nama digandakan.
- Tanda kutip tunggal dalam nilai digandakan. MySQL juga meng-escape backslash dan menulis byte NUL sebagai \0. PostgreSQL dan SQLite tidak dapat menyimpan NUL dalam teks, jadi file yang memuatnya ditolak.
- Inferensi tipe tetap konservatif: INTEGER atau BIGINT hanya jika semua nilai bilangan bulat, NUMERIC untuk desimal, DATE atau TIMESTAMP untuk tanggal ISO, selain itu TEXT.
- Sel kosong menjadi NULL, tanggal Excel menjadi stempel waktu ISO 8601 sebelum inferensi, dan header kolom duplikat ditolak.
