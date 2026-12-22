---
description: "Konversi antar CSV dan JSON, kedua arah."
i18n_source_hash: 5b24abf5e9d2
i18n_provenance: human
i18n_output_hash: c1c4a5a5d854
---

# CSV ke JSON {#csv-to-json}

Konversi antar format CSV dan JSON dalam kedua arah. Unggah file CSV atau TSV untuk mendapatkan array objek JSON, atau unggah JSON (array objek, atau objek yang membungkusnya) untuk mendapatkan file CSV.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/csv-json`

Menerima multipart form data berisi file CSV, TSV, atau JSON dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| pretty | boolean | Tidak | `true` | Cetak-rapi output JSON dengan indentasi |

## Contoh Permintaan {#example-request}

CSV ke JSON:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-json \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@users.csv" \
  -F 'settings={"pretty": true}'
```

JSON ke CSV:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-json \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@users.json" \
  -F 'settings={}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/users.json",
  "originalSize": 1500,
  "processedSize": 2200
}
```

## Catatan {#notes}

- Arah konversi terdeteksi otomatis dari ekstensi file input: `.csv` atau `.tsv` menghasilkan `.json`, dan `.json` menghasilkan `.csv`.
- Parameter `pretty` hanya memengaruhi output JSON. Ketika diatur ke `false`, output berupa string JSON satu baris yang kompak.
- Input JSON bisa berupa array objek, objek dengan satu key yang berisi array seperti itu (misalnya `{"data": [...]}`), atau objek datar berisi nilai skalar. Setiap objek menjadi baris, dan setiap key menjadi header kolom. Objek datar menghasilkan tabel dua kolom `key,value`. Objek dengan beberapa key tingkat atas dan array kosong ditolak.
- File TSV (nilai yang dipisahkan tab) didukung selain CSV.
