---
description: "Hapus permanen teks, atau area apa pun yang Anda gambar, dari PDF (redaksi asli terverifikasi)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 465067aa48db
i18n_hash_version: 2
---

# Redaksi PDF {#redact-pdf}

Hapus secara permanen teks yang ditentukan, atau wilayah mana pun pada halaman yang Anda tandai, dari PDF menggunakan redaksi asli terverifikasi. Konten yang diredaksi dihapus sepenuhnya dari file, bukan sekadar ditutup dengan kotak hitam.

Di aplikasi, klik **Draw areas** untuk membuka halaman dan seret kotak ke atas apa pun yang harus dihapus: teks, gambar, konten hasil pindai, tanda tangan. Seret kotak untuk memindahkannya, atau sudutnya untuk mengubah ukuran. Area yang ditandai berlaku untuk satu file dalam satu waktu.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Menerima data form multipart berisi file PDF dan sebuah field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| terms | string[] | Salah satu dari `terms` atau `areas` | `[]` | String teks yang akan diredaksi (hingga 50 term, masing-masing hingga 200 karakter) |
| areas | object[] | Salah satu dari `terms` atau `areas` | `[]` | Wilayah yang akan diredaksi, hingga 200. Masing-masing berupa `{page, x, y, w, h}`: `page` dimulai dari 0, dan `x`, `y`, `w`, `h` adalah pecahan dari halaman sebagaimana ditampilkan (titik asal di kiri atas, rotasi halaman dan crop box diterapkan) |
| fill | string | Tidak | `"black"` | Warna kotak yang tertinggal: `black` atau `white` |
| caseSensitive | boolean | Tidak | `false` | Apakah pencocokan peka huruf besar-kecil |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Hitamkan wilayah berdasarkan posisi (di sini, kotak di dekat bagian atas halaman 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Catatan {#notes}

- Format input yang diterima: `.pdf`.
- Ini adalah alat cepat (sinkron) yang mengembalikan hasil secara langsung.
- Ini melakukan redaksi asli: teks yang cocok dihapus dari aliran konten PDF, tidak sekadar dikaburkan secara visual.
- Field `found` dalam respons menunjukkan berapa banyak kemunculan term yang diredaksi; `areas` menunjukkan berapa banyak wilayah yang diterapkan.
- Konten teks dan gambar di bawah suatu wilayah dihapus: teks di area tersebut dihapus dari halaman dan piksel gambar di sana dikosongkan. Hasilnya dibuka kembali dan diperiksa, dan permintaan gagal jika masih ada teks di suatu wilayah yang dapat diekstrak.
- Anda dapat meredaksi hingga 50 term dan 200 area dalam satu permintaan. Sebuah permintaan memerlukan setidaknya salah satu dari keduanya.
