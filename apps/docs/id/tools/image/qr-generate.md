---
description: "Buat kode QR dengan warna kustom dan tingkat koreksi kesalahan."
i18n_source_hash: b732b55411c7
i18n_provenance: human
i18n_output_hash: f2de527b0127
---

# Generator Kode QR {#qr-code-generator}

Buat gambar kode QR dari teks atau URL dengan ukuran, tingkat koreksi kesalahan, dan warna latar depan/latar belakang kustom yang dapat dikonfigurasi.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/qr-generate`

Menerima **JSON body** (bukan multipart). Tidak perlu unggah berkas.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| text | string | Ya | - | Konten yang di-encode dalam kode QR (1 hingga 7089 karakter) |
| size | number | Tidak | `400` | Lebar/tinggi gambar output dalam piksel (100 hingga 10000) |
| errorCorrection | string | Tidak | `"M"` | Tingkat koreksi kesalahan: `L` (7%), `M` (15%), `Q` (25%), `H` (30%) |
| foreground | string | Tidak | `"#000000"` | Warna latar depan/modul kode QR dalam hex (`#RRGGBB`) |
| background | string | Tidak | `"#FFFFFF"` | Warna latar belakang kode QR dalam hex (`#RRGGBB`) |
| logoDataUri | string | Tidak | - | Gambar logo sebagai data URI (`data:image/png;base64,...` atau `data:image/jpeg;base64,...`, maks 700 KB). Diposisikan di tengah kode QR pada 22% dari ukuran QR. Memaksa koreksi kesalahan ke `H` |

### Tingkat Koreksi Kesalahan {#error-correction-levels}

| Level | Recovery | Use Case |
|-------|----------|----------|
| `L` | ~7% | Kepadatan data maksimum |
| `M` | ~15% | Seimbang (default) |
| `Q` | ~25% | Baik untuk kode cetak |
| `H` | ~30% | Terbaik untuk kode dengan overlay logo |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/qr-generate \
  -H "Authorization: Bearer si_your-api-key" \
  -H "Content-Type: application/json" \
  -d '{"text": "https://snapotter.com", "size": 500, "errorCorrection": "H"}'
```

Kode QR bermerek dengan warna kustom:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/qr-generate \
  -H "Authorization: Bearer si_your-api-key" \
  -H "Content-Type: application/json" \
  -d '{"text": "Hello World", "size": 300, "foreground": "#1a365d", "background": "#f7fafc"}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/qrcode.png",
  "originalSize": 0,
  "processedSize": 4520
}
```

## Catatan {#notes}

- Endpoint ini menerima JSON, bukan multipart form data, karena tidak perlu unggah gambar.
- Output selalu berupa gambar PNG.
- Nama berkas output selalu `qrcode.png`.
- `originalSize` selalu 0 karena alat ini menghasilkan gambar dari awal.
- Zona sunyi 2 modul (margin) disertakan di sekitar kode QR.
- Panjang teks maksimum adalah 7089 karakter. Kapasitas sebenarnya bergantung pada tingkat koreksi kesalahan dan enkode karakter.
- Tingkat koreksi kesalahan yang lebih tinggi memungkinkan kode QR tetap dapat dipindai meskipun sebagian tertutup, tetapi mengurangi kapasitas data.
- Saat `logoDataUri` disediakan, koreksi kesalahan secara otomatis dipaksa ke `H` (30%) agar kode QR tetap dapat dipindai meskipun logo menutupi bagian tengah.
