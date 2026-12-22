---
description: "Putar gambar pada sudut mana pun dan balik secara horizontal atau vertikal."
i18n_source_hash: acd7099eef06
i18n_provenance: human
i18n_output_hash: be86e729a78e
i18n_hash_version: 2
---

# Putar & Balik Gambar {#rotate-flip}

Putar gambar pada sudut sembarang dan/atau balik secara horizontal atau vertikal. Operasi rotasi dan pembalikan dapat digabungkan dalam satu permintaan.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/rotate`

Menerima multipart form data dengan berkas gambar dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| angle | number | Tidak | `0` | Sudut rotasi dalam derajat (searah jarum jam). Menerima nilai numerik apa pun. |
| horizontal | boolean | Tidak | `false` | Balik gambar secara horizontal (cermin) |
| vertical | boolean | Tidak | `false` | Balik gambar secara vertikal |
| transparent | boolean | Tidak | `false` | Isi sudut yang ditambahkan rotasi non-90 derajat dengan transparansi. Hanya output PNG, WebP, AVIF, TIFF, dan JXL yang dapat menyimpan kanal alfa; JPEG dan GIF tetap hitam buram. Warna latar eksplisit tetap menang. |

## Contoh Permintaan {#example-request}

Putar 90 derajat searah jarum jam:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 90}'
```

Balik secara horizontal:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"horizontal": true}'
```

Putar dan balik sekaligus:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 45, "vertical": true}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2480000
}
```

## Catatan {#notes}

- Rotasi diterapkan terlebih dahulu, lalu operasi pembalikan.
- Rotasi non-90-derajat (mis. 45 derajat) akan memperbesar kanvas agar pas dengan gambar yang diputar. Sudut yang terbuka menjadi transparan saat `transparent` bernilai true dan format output mendukung alfa (PNG, WebP, AVIF, TIFF, JXL); JPEG dan GIF tetap memiliki sudut hitam buram.
- Nilai umum: 90, 180, 270 untuk rotasi seperempat putaran.
- Orientasi EXIF diterapkan otomatis sebelum diproses, sehingga rotasi relatif terhadap orientasi visual.
