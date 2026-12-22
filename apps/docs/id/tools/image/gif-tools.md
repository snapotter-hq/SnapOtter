---
description: "Ubah ukuran, optimalkan, ubah kecepatan, balik, putar, dan ekstrak frame dari GIF beranimasi dalam satu alat."
i18n_source_hash: 1b2831fe24f0
i18n_provenance: human
i18n_output_hash: fe62d3a87f27
---

# Alat GIF {#gif-tools}

Ubah ukuran, optimalkan, ubah kecepatan, balik, ekstrak frame, dan putar GIF beranimasi. Menyediakan beberapa mode operasi dalam satu alat.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/gif-tools`

## Parameter {#parameters}

### Parameter Umum {#common-parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| mode | string | Tidak | `"resize"` | Mode operasi: `resize`, `optimize`, `speed`, `reverse`, `extract`, `rotate` |
| loop | number | Tidak | 0 | Jumlah loop untuk GIF output (0 = tak terbatas, 1-100 = loop terbatas) |

### Parameter Mode Ubah Ukuran {#resize-mode-parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| width | integer | Tidak | - | Lebar target dalam piksel (1 hingga 16384) |
| height | integer | Tidak | - | Tinggi target dalam piksel (1 hingga 16384) |
| percentage | number | Tidak | - | Skala berdasarkan persentase (1 hingga 500). Mengesampingkan width/height bila diatur. |

### Parameter Mode Optimalkan {#optimize-mode-parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| colors | number | Tidak | 256 | Jumlah warna maksimum dalam palet (2, 4, 16, atau 256) |
| dither | number | Tidak | 1.0 | Kekuatan dithering (0 hingga 1, di mana 0 menonaktifkan dithering) |
| effort | number | Tidak | 7 | Tingkat upaya optimasi (1 hingga 10, lebih tinggi = lebih lambat tetapi lebih kecil) |

### Parameter Mode Kecepatan {#speed-mode-parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| speedFactor | number | Tidak | 1.0 | Pengali kecepatan (0.1 hingga 10). Nilai > 1 mempercepat, < 1 memperlambat. |

### Parameter Mode Ekstrak {#extract-mode-parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| extractMode | string | Tidak | `"single"` | Mode ekstraksi: `single`, `range`, `all` |
| frameNumber | number | Tidak | 0 | Indeks frame yang akan diekstrak dalam mode `single` (berbasis 0) |
| frameStart | number | Tidak | 0 | Indeks frame awal untuk mode `range` (berbasis 0) |
| frameEnd | number | Tidak | - | Indeks frame akhir untuk mode `range` (berbasis 0, inklusif) |
| extractFormat | string | Tidak | `"png"` | Format untuk frame yang diekstrak: `png`, `webp` |

### Parameter Mode Putar {#rotate-mode-parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| angle | number | Tidak | - | Sudut rotasi: `90`, `180`, atau `270` derajat |
| flipH | boolean | Tidak | `false` | Balik horizontal |
| flipV | boolean | Tidak | `false` | Balik vertikal |

## Contoh Permintaan {#example-requests}

### Ubah Ukuran {#resize}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/gif-tools \
  -F "file=@animation.gif" \
  -F 'settings={"mode":"resize","percentage":50}'
```

### Optimalkan {#optimize}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/gif-tools \
  -F "file=@large.gif" \
  -F 'settings={"mode":"optimize","colors":16,"effort":9}'
```

### Percepat {#speed-up}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/gif-tools \
  -F "file=@animation.gif" \
  -F 'settings={"mode":"speed","speedFactor":2.0}'
```

### Ekstrak Satu Frame {#extract-single-frame}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/gif-tools \
  -F "file=@animation.gif" \
  -F 'settings={"mode":"extract","extractMode":"single","frameNumber":5,"extractFormat":"png"}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/animation.gif",
  "originalSize": 2345678,
  "processedSize": 1234567
}
```

## Subrute Info {#info-sub-route}

`POST /api/v1/tools/image/gif-tools/info`

Mengembalikan metadata tentang GIF beranimasi tanpa memprosesnya.

### Permintaan Info {#info-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/gif-tools/info \
  -F "file=@animation.gif"
```

### Respons Info {#info-response}

```json
{
  "width": 480,
  "height": 320,
  "pages": 24,
  "delay": [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100],
  "loop": 0,
  "fileSize": 2345678,
  "duration": 2400
}
```

## Catatan {#notes}

- Menggunakan factory `createToolRoute` standar untuk endpoint pemrosesan utama.
- Endpoint info hanya memerlukan unggahan file (tidak perlu pengaturan).
- Dalam mode `resize`, bila `percentage` disediakan, ia diprioritaskan di atas `width`/`height`. Pengubahan ukuran menggunakan `fit: inside` untuk mempertahankan rasio aspek.
- Dalam mode `speed`, delay frame dibagi dengan faktor kecepatan. Delay minimum per frame adalah 20ms (batasan spesifikasi GIF).
- Dalam mode `reverse`, parameter `speedFactor` juga tersedia untuk menyesuaikan kecepatan sekaligus membalik.
- Dalam mode `extract` dengan `range` atau `all`, output berupa file ZIP yang berisi frame-frame individual.
- Dalam mode `rotate`, setiap frame diproses secara individual dan dirakit ulang menjadi animasi.
- Parameter `loop` mengontrol berapa kali GIF output berputar. Gunakan 0 untuk perulangan tak terbatas.
- Field `duration` dalam respons info adalah total durasi animasi dalam milidetik.
