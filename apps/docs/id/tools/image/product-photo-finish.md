---
description: "Memotong foto produk studio di sekitar objek dan menaikkan eksposur per gambar, memakai penghapusan latar belakang AI untuk pemotongan."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 053834cd2216
i18n_hash_version: 2
---

# Penyelesaian Foto Produk {#product-photo-finish}

Menemukan objek dalam foto produk studio, memotongnya dengan margin, dan menaikkan eksposur setiap gambar. Dibuat untuk apa pun yang difoto di atas latar studio polos: pemotongan mengikuti objek, bukan latar, sehingga latar bergradasi, bayangan lembut, dan properti yang menyentuh tepi bingkai tidak mengacaukannya seperti yang bisa terjadi pada Auto Trim di Smart Crop.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Pemrosesan:** Asinkron (mengembalikan 202, poll `/api/v1/jobs/{jobId}/progress` untuk status melalui SSE)

**Bundel model:** `background-removal` (4-5 GB), diperlukan untuk setiap gambar

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| file | file | Ya | - | File gambar (multipart) |
| margin | integer | Tidak | `6` | Ruang yang disisakan di sekitar objek, sebagai persentase ukuran objek, dibagi ke kedua sisi (0-50). Default menyisakan 3% di tiap sisi. Artinya sama dengan margin pada mode trim Smart Crop |
| liftStrength | number | Tidak | `1` | Pengali peningkatan eksposur (0-2). `0` membiarkan eksposur apa adanya dan `1` adalah aturan yang dikalibrasi |
| backdrop | string | Tidak | `"keep"` | `keep` mempertahankan latar asli pada hasil potong. `color` meratakan objek ke `backgroundColor` |
| backgroundColor | string | Tidak | `"#ffffff"` | Warna heksadesimal enam digit yang dipakai ketika `backdrop` bernilai `color` |
| outputFormat | string | Tidak | `"png"` | `png`, `jpeg`, `webp`, atau `avif` |
| quality | integer | Tidak | `95` | Kualitas keluaran untuk `jpeg`, `webp`, dan `avif` (1-100). PNG selalu lossless |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## Respons {#response}

### Respons Awal (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Hasil Akhir (melalui SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Cara kerjanya {#how-it-works}

1. Penghapusan latar belakang menghasilkan mask beresolusi penuh. Kotak di sekeliling setiap piksel dengan alfa 40 atau lebih adalah objek. Piksel yang lebih lembut, seperti bayangan, tetap berada di luarnya.
2. Kotak diperluas sebesar `margin` dan diambil dari foto asli, sehingga margin adalah latar yang sebenarnya, bukan kanvas tambahan.
3. Median tepi dan rata-rata luminans bagian tengah diukur pada versi yang diperkecil.
4. Peningkatan gamma diterapkan pada resolusi penuh: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Objek gelap mendapat peningkatan terkuat dan porselen terang nyaris tidak berubah. `liftStrength` menskalakan seberapa jauh gamma bergeser dari 1.
5. Latar dengan median tepi di bawah 60 dianggap hitam. Latar itu tidak pernah dinaikkan. Tarikan titik hitam yang kecil, seperempat jalan menuju tingkat latar dan tidak pernah lebih dari 20, memperdalam warna hitam sambil menyisakan sedikit abu-abu.
6. Dengan `backdrop` diatur ke `color`, objek diratakan ke warna yang dipilih.

## Catatan {#notes}

- Memerlukan bundel fitur **background-removal**. Mengembalikan `409` dengan kode `FEATURE_NOT_INSTALLED` jika belum terpasang.
- Pekerjaan gagal dengan kesalahan input ketika tidak ada objek yang ditemukan pada gambar.
- File GIF, WebP, dan APNG beranimasi serta TIFF multi-halaman ditolak dengan `400` dan kode `MULTI_FRAME_UNSUPPORTED`, karena alat ini memproses satu gambar dalam satu waktu. Pisahkan file menjadi gambar-gambar terpisah terlebih dahulu.
- PNG atau TIFF 16-bit tetap 16-bit jika format keluarannya PNG dan `backdrop` bernilai `keep`. Dengan latar berwarna, atau dengan keluaran JPEG, WebP, atau AVIF, hasilnya 8-bit.
- Semua selain margin, kekuatan peningkatan, latar, dan format keluaran diturunkan per gambar. Nilai default dikalibrasi pada satu set foto studio yang diedit manual, jadi gunakan `liftStrength` sesuai selera.
