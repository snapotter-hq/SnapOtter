---
description: "Minifikasi file SVG dengan svgo dan pertahankan hasilnya sebagai SVG vektor, dengan kontrol presisi, multipass, metadata, dan format."
i18n_source_hash: 07a564ab53dd
i18n_provenance: machine
i18n_output_hash: e64ee35f6379
i18n_hash_version: 2
---

# Optimasi SVG {#optimize-svg}

Perkecil file SVG dengan menghapus sisa editor, atribut berlebih, dan angka desimal yang tidak perlu, lalu unduh hasilnya sebagai SVG. Berbeda dengan “Optimalkan untuk Web”, keluarannya tidak pernah dirasterisasi.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/optimize-svg`

Menerima data formulir multipart dengan file `.svg` atau `.svgz` dan kolom JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| precision | number | Tidak | `3` | Jumlah angka desimal yang dipertahankan pada data path dan angka (0 sampai 8). Nilai lebih rendah menghasilkan file lebih kecil dan kurva sedikit lebih kasar. |
| multipass | boolean | Tidak | `true` | Jalankan pengoptimal berulang kali sampai keluaran tidak mengecil lagi |
| removeMetadata | boolean | Tidak | `true` | Hapus komentar, `<metadata>`, elemen `<desc>` yang kosong atau dibuat oleh editor, dan data khusus editor. Matikan untuk mempertahankannya. |
| pretty | boolean | Tidak | `false` | Beri indentasi pada keluaran agar mudah dibaca, bukan meminifikasinya menjadi beberapa baris |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/optimize-svg \
  -F "file=@logo.svg" \
  -F 'settings={"precision":3,"multipass":true,"removeMetadata":true,"pretty":false}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/logo.svg",
  "originalSize": 48213,
  "processedSize": 17904
}
```

## Catatan {#notes}

- Masukan harus berupa file SVG atau SVGZ. Gambar raster ditolak dengan `400` dan kode `IMAGE_UNDECODABLE`.
- Masukan `.svgz` diekstrak lebih dulu, dan keluarannya selalu berupa `.svg` biasa.
- SVG dibatasi 10 MB setelah diekstrak. File yang lebih besar ditolak dengan `400` dan kode `SVG_TOO_LARGE`.
- `viewBox` dan `<title>` selalu dipertahankan, sehingga grafik tetap dapat diskalakan dan mempertahankan nama aksesibelnya.
- Masukan dan keluaran sama-sama melewati sanitizer SVG, yang menghapus skrip dan konten aktif lainnya.
- Menurunkan `precision` memberi penghematan ukuran terbesar untuk karya dengan banyak path. Periksa hasilnya secara visual pada nilai 0 sampai 2.
