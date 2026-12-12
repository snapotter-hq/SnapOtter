---
description: "Ekstrak tabel PDF ke buku kerja Excel atau file CSV."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: e4ef7d6d4024
i18n_hash_version: 2
---

# PDF ke Excel {#pdf-to-excel}

Tarik tabel dari PDF ke spreadsheet. Secara default setiap tabel yang terdeteksi menjadi lembar tersendiri dalam satu buku kerja `.xlsx`, dinamai sesuai halaman asalnya (misalnya `Page 3 Table 1`).

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Menerima data formulir multipart dengan file PDF dan kolom JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Default | Deskripsi |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` mengekstrak hanya tabel yang terdeteksi. `text` menulis satu lembar per halaman dengan satu baris per baris teks. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` mengembalikan satu buku kerja dengan satu lembar per tabel atau halaman. `csv` mengembalikan satu `.csv` bila hanya ada satu lembar, dan `.zip` berisi satu file per lembar bila lebih. |
| `pages` | string | semua halaman | Halaman yang dibaca, dengan sintaks yang sama seperti alat halaman lain: `1-3, 5, 8-10`. `z` adalah halaman terakhir. |

## Contoh permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Contoh respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## Catatan {#notes}

- Format input yang diterima: `.pdf`.
- Ini alat berdurasi panjang: satu file mengembalikan `202` dengan `jobId`, dan progres dialirkan dari `/api/v1/jobs/{jobId}/progress`.
- Deteksi tabel membaca garis yang digambar PDF di sekitar sel. Tabel yang hanya dipisahkan spasi bisa kembali dengan sel tergabung atau terpecah, atau tidak kembali sama sekali; mode `text` adalah jalan keluar yang jujur untuk halaman seperti itu. OCR bukan bagian dari alat ini, jadi halaman hasil pindai harus melalui [PDF OCR](./ocr-pdf) lebih dulu.
- Sel ditulis sebagai teks, sehingga nol di depan dan nomor rekening panjang tetap utuh. Setelah file dibuka, Excel mungkin menawarkan mengonversi sel yang tampak berupa angka.
- Pada keluaran `csv`, sel yang diawali `=`, `+`, `-`, atau `@` ditulis dengan apostrof di depannya, sehingga Excel dan LibreOffice menampilkannya sebagai teks, bukan menjalankannya sebagai rumus. Angka biasa seperti `-3` dibiarkan apa adanya. Keluaran `xlsx` sudah menyimpan setiap sel sebagai teks.
- Hanya halaman dengan lapisan teks dan tabel terdeteksi yang menjadi lembar. Bila setiap halaman hasil pindai, permintaan gagal dengan 422 `NO_TEXT_LAYER` yang menawarkan OCR; bila halaman punya teks tetapi tidak ada tabel bergaris, permintaan gagal dengan 422 yang menyebut mode `text`. Halaman yang dilewati dalam dokumen campuran dihitung di kolom `scannedPages`.
- Kolom `sheets`, `tables`, dan `pages` pada respons menyebut berapa banyak yang diekstrak.
