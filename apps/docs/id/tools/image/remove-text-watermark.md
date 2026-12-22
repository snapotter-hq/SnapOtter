---
description: "Hapus watermark teks dari gambar secara otomatis, dari area tetap yang disimpan sebagai preset atau dengan mendeteksi teks memakai OCR, lalu isi celahnya dengan inpainting LaMa."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 5d71925a94a6
i18n_hash_version: 2
---

# Hapus Watermark Teks {#remove-text-watermark}

Membuat masker hapus untuk Anda dan mengisinya dengan inpainting LaMa yang sama seperti yang dipakai Penghapus Objek. Tidak ada yang perlu digambar manual, jadi alat ini bisa dijalankan pada satu batch penuh dan lewat API.

Ada dua cara untuk menunjukkan letak watermark, dan keduanya bisa digabung:

- **Area tetap.** Persegi panjang yang dinyatakan sebagai pecahan dari gambar, misalnya sudut kanan bawah. Area yang sama menyesuaikan ke semua ukuran foto, sehingga satu preset tersimpan cukup untuk pemasok yang watermark-nya selalu berada di tempat yang sama.
- **Deteksi.** OCR menemukan teks dan hanya teks itu yang dihapus. Jika area ditentukan, deteksi tetap berada di dalamnya, sehingga label produk di bagian lain bingkai tidak tersentuh.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Pemrosesan:** Asinkron (mengembalikan 202, polling `/api/v1/jobs/{jobId}/progress` untuk status via SSE)

**Model bundle:** `object-eraser-colorize` (1-2 GB), wajib. Detektor `balanced` dan `best` juga memerlukan paket `ocr`. Detektor `fast` memakai Tesseract yang sudah disertakan di image.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| file | file | Ya | - | File gambar (multipart) |
| regions | array | Tidak | `[]` | Hingga 8 persegi panjang `{x, y, width, height}`, masing-masing berupa pecahan 0 sampai 1 dari gambar, diukur dari kiri atas. Diperlukan kecuali `detect` aktif |
| detect | boolean | Tidak | `false` | `false` menghapus area sesuai yang digambar. `true` mencari teks dengan OCR dan hanya menghapus teks itu, di dalam area jika ada yang diberikan |
| sensitivity | integer | Tidak | `50` | 0-100. Nilai lebih tinggi juga menghapus teks yang kurang diyakini detektor. Berlaku untuk detektor `fast`, yang melaporkan tingkat keyakinan per kata |
| padding | integer | Tidak | `20` | 0-100. Persentase tinggi setiap kotak teks yang ditambahkan di semua sisi sebelum dihapus, sehingga tepi lembut dan anti-aliasing ikut tercakup |
| detector | string | Tidak | `"fast"` | `fast`, `balanced`, atau `best` |
| language | string | Tidak | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, atau `ar`. `fast` mendukung `en`, `de`, `fr`, `es`, `zh`, dan `ja` |
| outputFormat | string | Tidak | `"png"` | `png`, `jpeg`, `webp`, atau `avif` |
| quality | integer | Tidak | `95` | Kualitas output untuk `jpeg`, `webp`, dan `avif` (1-100). PNG selalu lossless |

## Contoh Permintaan {#example-request}

Watermark tetap di sudut kanan bawah setiap foto:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Deteksi dibatasi pada strip bawah:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Respons {#response}

### Respons Awal (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Hasil Akhir (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Preset dan batch {#presets-and-batches}

Di halaman alat, **Preset** menyimpan area dan setiap pengaturan lain dengan sebuah nama. Karena area berupa pecahan dari gambar, preset yang dibuat pada satu foto cocok untuk ukuran lain. Tambahkan beberapa file untuk menjalankannya sebagai batch, atau panggil endpoint sekali per file dari alur kerja seperti n8n.

## Catatan {#notes}

- Memerlukan feature bundle **object-eraser-colorize**. Mengembalikan `409` dengan kode `FEATURE_NOT_INSTALLED` jika belum terpasang. `balanced` dan `best` mengembalikan `503` jika paket OCR tidak ada.
- Jika deteksi tidak menemukan teks, gambar dikembalikan tanpa perubahan dengan `warning` pada hasilnya.
- Kotak yang terdeteksi dianggap berada di dalam wilayah jika setidaknya separuh luasnya berada di dalamnya. Kata yang melintasi tepi wilayah tetap diikutkan jika sebagian besar berada di dalam.
- Deteksi membaca seluruh gambar sekali lalu menyaring berdasarkan area setelahnya. Watermark yang sangat samar atau bergaya rumit bisa terlewat oleh OCR, jadi turunkan ambang sensitivitas (naikkan `sensitivity`) atau gunakan area tetap untuk kasus itu.
- File GIF, WebP, dan APNG beranimasi serta TIFF multi-halaman ditolak dengan `400` dan kode `MULTI_FRAME_UNSUPPORTED`. Pisahkan file menjadi gambar terpisah terlebih dahulu.
- Memakai inpainting LaMa yang cepat. Mode difusi High-Quality di Penghapus Objek tidak tersedia di sini.
