---
description: "Pembuat foto paspor dan ID bertenaga AI dengan deteksi wajah, penghapusan latar belakang, dan penataan lembar cetak."
i18n_source_hash: 95ef3e208b62
i18n_provenance: machine
i18n_output_hash: ef430028208a
i18n_hash_version: 2
---

# Foto Paspor {#passport-photo}

Pembuat foto paspor dan ID bertenaga AI. Alur kerja dua fase: analisis (deteksi wajah + penghapusan latar belakang) lalu generasi (pemotongan, pengubahan ukuran, dan penataan untuk pencetakan).

## API Endpoint {#api-endpoints}

Alat ini menggunakan alur dua fase dengan endpoint terpisah untuk analisis dan generasi.

**Model bundles:** `background-removal` dan `face-detection`

---

### Fase 1: Analisis {#phase-1-analyze}

`POST /api/v1/tools/image/passport-photo/analyze`

Mendeteksi landmark wajah dan menghapus latar belakang. Mengembalikan data landmark dan pratinjau agar frontend dapat menampilkan pratinjau pemotongan.

#### Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| file | file | Ya | - | Berkas gambar (multipart) |
| clientJobId | string | Tidak | - | ID job opsional untuk pelacakan progres via SSE |

#### Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/passport-photo/analyze \
  -F "file=@headshot.jpg"
```

#### Respons (200 OK) {#response-200-ok}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "filename": "headshot.jpg",
  "preview": "<base64-encoded PNG>",
  "previewWidth": 800,
  "previewHeight": 1067,
  "landmarks": {
    "leftEye": { "x": 0.42, "y": 0.35 },
    "rightEye": { "x": 0.58, "y": 0.35 },
    "eyeCenter": { "x": 0.50, "y": 0.35 },
    "chin": { "x": 0.50, "y": 0.65 },
    "forehead": { "x": 0.50, "y": 0.22 },
    "crown": { "x": 0.50, "y": 0.18 },
    "nose": { "x": 0.50, "y": 0.48 },
    "faceCenterX": 0.50
  },
  "imageWidth": 2400,
  "imageHeight": 3200
}
```

#### Progres (SSE, opsional) {#progress-sse-optional}

Jika `clientJobId` disediakan, progres dialirkan (0-30% untuk deteksi wajah, 30-95% untuk penghapusan latar belakang).

#### Kesalahan: Tidak Ada Wajah Terdeteksi (422) {#error-no-face-detected-422}

```json
{
  "error": "No face detected",
  "details": "Could not detect a face in the uploaded image. Please upload a clear, front-facing photo with good lighting."
}
```

---

### Fase 2: Hasilkan {#phase-2-generate}

`POST /api/v1/tools/image/passport-photo/generate`

Memotong, mengubah ukuran, dan secara opsional menata foto ke lembar cetak. Menggunakan gambar yang di-cache dari Fase 1 (tanpa menjalankan ulang AI).

Pemotongan berjalan sebagai job dalam antrean. Jika selesai dalam jendela tunggu sinkron, Anda mendapat hasil di bawah dengan `200`. Yang lebih lambat dijawab dengan `202` beserta `{"jobId":"...","async":true}`, dan hasilnya tiba di stream progres job; ikuti seperti dijelaskan di [Progress Tracking](/id/api/rest#progress-tracking). Job dapat dibatalkan dengan `POST /api/v1/jobs/{jobId}/cancel`. Hingga 2.3.0 endpoint ini selalu menunggu dan menjawab `200`, jadi skrip yang hanya menangani `200` sebaiknya juga menangani `202`.

#### Parameter (body JSON) {#parameters-json-body}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| jobId | string | Ya | - | ID job dari Fase 1 |
| filename | string | Ya | - | Nama berkas asli dari Fase 1 |
| countryCode | string | Ya | - | Kode negara untuk spesifikasi paspor (mis., `US`, `GB`, `IN`) |
| documentType | string | Tidak | `"passport"` | Jenis dokumen (dari spesifikasi negara) |
| bgColor | string | Tidak | `"#FFFFFF"` | Warna latar belakang hex |
| printLayout | string | Tidak | `"none"` | Tata letak kertas cetak: `none`, `4x6`, `a4` |
| maxFileSizeKb | number | Tidak | `0` | Batas ukuran berkas maksimum dalam KB, dengan 1 KB = 1000 byte (0 = tanpa batas) |
| dpi | number | Tidak | `300` | DPI output (72-1200) |
| customWidthMm | number | Tidak | - | Lebar foto kustom dalam mm (menimpa spesifikasi negara) |
| customHeightMm | number | Tidak | - | Tinggi foto kustom dalam mm (menimpa spesifikasi negara) |
| zoom | number | Tidak | `1` | Faktor zoom (0.5-3). Nilai > 1 memotong lebih ketat |
| adjustX | number | Tidak | `0` | Penyesuaian posisi horizontal |
| adjustY | number | Tidak | `0` | Penyesuaian posisi vertikal |
| landmarks | object | Ya | - | Objek landmark dari respons Fase 1 |
| imageWidth | number | Ya | - | Lebar gambar dari respons Fase 1 |
| imageHeight | number | Ya | - | Tinggi gambar dari respons Fase 1 |
| clientJobId | string | Tidak | (generated) | ID job Anda sendiri, agar Anda bisa membuka stream progres sebelum jawaban tiba |

#### Contoh Permintaan {#example-request-1}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/passport-photo/generate \
  -H "Content-Type: application/json" \
  -d '{
    "jobId": "a1b2c3d4-...",
    "filename": "headshot.jpg",
    "countryCode": "US",
    "documentType": "passport",
    "bgColor": "#FFFFFF",
    "printLayout": "4x6",
    "dpi": 300,
    "zoom": 1,
    "adjustX": 0,
    "adjustY": 0,
    "landmarks": { "leftEye": {"x":0.42,"y":0.35}, "rightEye": {"x":0.58,"y":0.35}, "eyeCenter": {"x":0.50,"y":0.35}, "chin": {"x":0.50,"y":0.65}, "forehead": {"x":0.50,"y":0.22}, "crown": {"x":0.50,"y":0.18}, "nose": {"x":0.50,"y":0.48}, "faceCenterX": 0.50 },
    "imageWidth": 2400,
    "imageHeight": 3200
  }'
```

#### Respons (200 OK) {#response-200-ok-1}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/{jobId}/headshot_passport.jpg",
  "originalSize": 1843200,
  "processedSize": 48213,
  "dimensions": {
    "widthMm": 51,
    "heightMm": 51,
    "widthPx": 602,
    "heightPx": 602,
    "dpi": 300
  },
  "spec": {
    "country": "United States",
    "countryCode": "US",
    "documentType": "passport",
    "documentLabel": "Passport"
  },
  "printDownloadUrl": "/api/v1/download/{jobId}/headshot_passport_print_4x6.jpg"
}
```

#### Kesalahan: Analisis Kedaluwarsa (410) {#error-analysis-expired-410}

Generate bekerja dari gambar yang sudah dihapus latar belakangnya dan disimpan oleh analyze untuk `jobId`. Keluaran tersimpan dibersihkan setelah beberapa waktu, jadi jika terlalu lama berlalu antara kedua panggilan, gambar itu sudah hilang. Panggil analyze lagi dengan foto yang sama dan gunakan `jobId` yang dikembalikannya.

```json
{
  "error": "This photo's analysis has expired. Analyze it again, then generate.",
  "code": "ANALYSIS_EXPIRED"
}
```

`jobId` atau `filename` yang tidak dapat menunjuk file tersimpan (pemisah jalur, `..`, string kosong) akan mendapat jawaban 400.

---

### Rute Dasar {#base-route}

`POST /api/v1/tools/image/passport-photo`

Mengembalikan panduan untuk menggunakan sub-endpoint yang benar.

```json
{
  "error": "Use /api/v1/tools/image/passport-photo/analyze or /generate"
}
```

## Catatan {#notes}

- Membutuhkan model bundle `background-removal` dan `face-detection` terpasang.
- Fase 1 menjalankan AI (landmark wajah + penghapusan latar belakang) dan meng-cache hasilnya. Fase 2 adalah manipulasi gambar Sharp murni (cepat, tanpa perlu AI).
- Landmark dikembalikan sebagai koordinat ternormalisasi (rentang 0-1 relatif terhadap dimensi gambar).
- Field `preview` dalam respons analisis adalah PNG yang di-encode base64 (maks lebar 800px) untuk tampilan cepat.
- Spesifikasi negara mencakup dimensi dokumen, rasio tinggi kepala, dan penempatan garis mata berdasarkan persyaratan foto paspor resmi.
- Opsi `printLayout` menghasilkan lembar yang ditata pada kertas 4x6" atau A4 dengan gutter 2mm di antara foto.
- Saat `maxFileSizeKb` diatur, kualitas JPEG output diturunkan bertahap hingga muat. Ukuran piksel ditetapkan oleh spesifikasi negara, jadi jika foto tetap tidak muat pada kualitas terendah, `/generate` mengembalikan 422 dengan pesan yang menyatakannya, bukan berkas yang melebihi batas.
