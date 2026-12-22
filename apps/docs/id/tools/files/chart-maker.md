---
description: "Buat grafik batang, garis, atau lingkaran dari data CSV atau JSON."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 4fb4d9699f7e
i18n_hash_version: 2
---

# Pembuat Grafik {#chart-maker}

Buat grafik batang, garis, atau lingkaran dari data CSV atau JSON. Mengembalikan gambar PNG dari grafik yang dirender.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Menerima multipart form data berisi file CSV atau JSON dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| kind | string | Tidak | `"bar"` | Jenis grafik: `bar`, `line`, `pie` |
| title | string | Tidak | - | Judul grafik (maks 120 karakter) |
| width | integer | Tidak | `960` | Lebar grafik dalam piksel (320-2048) |
| height | integer | Tidak | `540` | Tinggi grafik dalam piksel (240-1536) |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Catatan {#notes}

- Unggah file `.csv` atau `.json`. Format data dibaca dari isi file, sehingga file CSV bernama `.json` tetap diuraikan.
- Kolom nilai adalah kolom paling kanan yang berisi angka di lebih dari separuh barisnya. Kolom paling kanan yang berisi nilai negatif dilewati, karena nilai diagram tidak boleh negatif.
- Kolom label adalah kolom paling kiri yang tidak berisi angka di lebih dari separuh barisnya.
- Jika semua kolom numerik, kolom pertama digunakan untuk label dan kolom terakhir untuk nilai.
- Satu kolom angka dibuatkan diagram dengan baris bernomor 1, 2, 3.
- Baris pertama diperlakukan sebagai header jika tidak ada sel di dalamnya yang berupa angka.
- Input JSON dapat berupa array objek (`label` dan `value` jika ada, jika tidak kolom dideteksi seperti pada CSV), objek nama ke angka, atau array yang dibungkus dalam satu properti seperti `{"data": [...]}`.
- Angka yang ditulis untuk tampilan, seperti `"1,200"` dan `$40`, dibaca sebagai angka.
- Maksimum 100 titik data secara default, dapat dinaikkan dengan `MAX_CHART_DATA_POINTS` (0 menghapus batas). Semua nilai harus nol atau lebih besar.
- Output selalu berupa gambar PNG terlepas dari format input.
