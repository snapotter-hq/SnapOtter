---
description: "Penghapusan latar belakang bertenaga AI dengan efek opsional (blur, bayangan, gradien, latar belakang kustom)."
i18n_source_hash: 0814cd471fc1
i18n_provenance: human
i18n_output_hash: 69e5f30df60b
---

# Hapus Latar Belakang {#remove-background}

Penghapusan latar belakang bertenaga AI dengan efek opsional (blur, bayangan, gradien, latar belakang kustom).

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/remove-background`

**Processing:** Asinkron (mengembalikan 202, polling `/api/v1/jobs/{jobId}/progress` untuk status via SSE)

**Model bundle:** `background-removal` (4-5 GB)

## Parameter {#parameters}

Fase 1 menghapus latar belakang dan meng-cache PNG transparan mask serta gambar asli. Penggantian latar belakang, blur, drop shadow, dan konversi format output diterapkan di [Fase 2 (`/api/v1/tools/image/remove-background/effects`)](#effects-endpoint-phase-2) (atau saat menjalankan `remove-background` sebagai langkah pipeline atau job batch); meneruskan field tersebut ke Fase 1 mengembalikan 400.

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| file | file | Ya | - | Berkas gambar (multipart) |
| model | string | Tidak | - | Varian model AI yang digunakan |
| edgeRefine | integer | Tidak | - | Tingkat penghalusan tepi (0-3) |
| decontaminate | boolean | Tidak | - | Hapus rembesan warna dari tepi |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-background \
  -F "file=@photo.jpg" \
  -F 'settings={"model":"birefnet-portrait","edgeRefine":2,"decontaminate":true}'
```

## Respons {#response}

### Respons Awal (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Progres (SSE di `/api/v1/jobs/{jobId}/progress`) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Removing background...","percent":50}
```

### Hasil Akhir (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/photo_mask.png",
    "maskUrl": "/api/v1/download/{jobId}/photo_mask.png",
    "originalSize": 245000,
    "processedSize": 180000,
    "filename": "photo.jpg",
    "model": "rembg"
  }
}
```

## Endpoint Efek (Fase 2) {#effects-endpoint-phase-2}

`POST /api/v1/tools/image/remove-background/effects`

Menerapkan ulang efek latar belakang tanpa menjalankan ulang model AI. Menggunakan mask dan gambar asli yang di-cache dari Fase 1.

### Parameter {#parameters-1}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| settings | JSON | Ya | - | JSON dengan pengaturan efek (lihat di bawah) |
| backgroundImage | file | Wajib saat `backgroundType` adalah `image` | - | Gambar latar belakang kustom |

#### Field JSON pengaturan {#settings-json-fields}

| Bidang | Tipe | Wajib | Default | Deskripsi |
|-------|------|----------|---------|-------------|
| jobId | string | Ya | - | ID job dari Fase 1 |
| filename | string | Ya | - | Nama berkas asli dari Fase 1 |
| backgroundType | string | Tidak | `"transparent"` | Salah satu dari: `transparent`, `color`, `gradient`, `blur`, `image` |
| backgroundColor | string | Wajib saat `backgroundType` adalah `color` | - | Warna hex: `#RRGGBB` atau `#RGB` (`#` opsional) |
| gradientColor1 | string | Wajib saat `backgroundType` adalah `gradient` | - | Warna gradien pertama, hex seperti `backgroundColor` |
| gradientColor2 | string | Wajib saat `backgroundType` adalah `gradient` | - | Warna gradien kedua, hex seperti `backgroundColor` |
| gradientAngle | number | Tidak | - | Sudut gradien dalam derajat |
| blurEnabled | boolean | Tidak | - | Memburamkan latar belakang asli di belakang subjek (`backgroundType: "blur"` menyiratkannya) |
| blurIntensity | number | Tidak | - | Intensitas blur (0-100) |
| shadowEnabled | boolean | Tidak | - | Aktifkan drop shadow pada subjek |
| shadowOpacity | number | Tidak | `35` | Opasitas bayangan (0-100), digunakan saat `shadowEnabled` bernilai true |
| outputFormat | string | Tidak | `"png"` | Format output: `png`, `webp`, atau `avif` |

### Contoh Permintaan {#example-request-1}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-background/effects \
  -F 'settings={"jobId":"a1b2c3d4-...","filename":"photo.jpg","backgroundType":"color","backgroundColor":"#FF5500","outputFormat":"png"}'
```

### Respons (200 OK) {#response-200-ok}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/{jobId}/photo_nobg.png",
  "processedSize": 195000
}
```

#### Kesalahan: Penghapusan Latar Belakang Kedaluwarsa (410) {#error-background-removal-expired-410}

Endpoint effects bekerja dari mask dan gambar asli yang disimpan oleh Fase 1 untuk `jobId`. Keluaran tersimpan dibersihkan setelah beberapa waktu, jadi jika terlalu lama berlalu antara kedua panggilan, semuanya sudah hilang. Jalankan Fase 1 lagi dengan gambar yang sama dan gunakan `jobId` yang dikembalikannya.

```json
{
  "error": "This image's background removal has expired. Remove the background again.",
  "code": "BACKGROUND_REMOVAL_EXPIRED"
}
```

`jobId` atau `filename` yang tidak dapat menunjuk file tersimpan (pemisah jalur, `..`, string kosong) akan mendapat jawaban 400.

## Catatan {#notes}

- Membutuhkan model bundle `background-removal` terpasang (4-5 GB).
- Fase 1 meng-cache mask transparan dan gambar asli sehingga Fase 2 (efek) dapat menerapkan ulang latar belakang berbeda secara instan tanpa menjalankan ulang model AI.
- Mendukung format input HEIC/HEIF, RAW, TGA, PSD, EXR, dan HDR via dekode otomatis.
- Rotasi EXIF dikoreksi otomatis sebelum diproses.
