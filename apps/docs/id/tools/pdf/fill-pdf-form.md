---
description: "Isi kolom formulir PDF dan ratakan hasilnya."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: 3398bb73fb45
i18n_hash_version: 2
---

# Isi Formulir PDF {#fill-pdf-form}

Ketik nilai ke kolom AcroForm PDF dan, secara default, bake nilai tersebut ke halaman sehingga unduhan bukan lagi formulir yang dapat diedit.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Menerima data formulir multipart dengan berkas PDF dan kolom JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| fields | object | Tidak | `{}` | Nama kolom ke nilai. Kuncinya adalah nama kolom AcroForm formulir, masing-masing hingga 500 karakter, dan peta berisi paling banyak 200 entri. |
| flatten | boolean | Tidak | `true` | Bake widget yang telah diisi ke konten halaman. Setel ke `false` agar formulir tetap dapat diedit. |

### Tipe kolom {#field-values}

| Tipe kolom | Nilai |
|------------|-------|
| Teks dan teks multibaris | string, hingga 20.000 karakter |
| Kotak centang | boolean (`true` mencentangnya) |
| Grup tombol radio | string yang menamai opsi yang dipilih, seperti `"Yes"` |
| Kotak kombo | string yang menamai opsi yang dipilih |
| Kotak daftar | string, atau larik string untuk daftar pilihan ganda (hingga 100 nilai, masing-masing hingga 2.000 karakter) |

Nama berasal dari PDF itu sendiri. Nama yang dipakai bersama oleh beberapa widget menangani seluruh grup: grup tombol radio mengambil opsi yang status aktifnya Anda sebutkan, dan kolom yang berulang di beberapa halaman diisi di setiap halaman. Kolom yang ditandai dokumen sebagai hanya-baca dibiarkan dan dicantumkan di `readOnly`. Nama yang diminta tetapi tidak memiliki widget di dokumen dicantumkan di `unmatched`. Kolom tanda tangan tidak dapat diisi, jadi nama tanda tangan yang diminta diabaikan dan dilaporkan sebagai tidak cocok.

Aplikasi web membaca nama yang sama saat Anda mengunggah PDF: aplikasi menampilkan setiap kolom, membiarkan kolom hanya-baca dinonaktifkan, melewati tanda tangan, dan mengirim nilai yang dapat diedit sebagai `fields`.

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Catatan {#notes}

- Format masukan yang diterima: `.pdf`.
- Ini adalah alat cepat (sinkron) yang mengembalikan hasil secara langsung.
- `flatten` defaultnya `true`. Nilai yang di-bake tetap terlihat sebagai teks statis dan keluaran tidak memiliki kolom interaktif. Dengan `flatten: false`, nilai tetap dapat diedit di penampil PDF.
- `filled` menghitung nama kolom yang disetel oleh permintaan. `unmatched` dan `readOnly` mencantumkan nama yang diminta tetapi tidak ditulis.
- Formulir XFA adalah format berbeda dan tidak dapat diisi di sini; permintaan gagal dengan `XFA_FORM_UNSUPPORTED`.
- PDF tanpa kolom yang dapat diisi, termasuk pindaian tanpa lapisan teks, gagal dengan `NO_FORM_FIELDS`.
- Pengisian memerlukan PyMuPDF. Saat tidak terpasang, permintaan gagal dengan `ENGINE_UNAVAILABLE` (503).
