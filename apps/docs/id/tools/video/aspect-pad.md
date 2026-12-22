---
description: "Sesuaikan video ke rasio aspek sosial dengan bilah warna solid, isian buram, atau potongan."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: dd3a3c06eb45
i18n_hash_version: 2
---

# Padding Rasio Aspek {#aspect-pad}

Sesuaikan video ke rasio aspek target. Alat ini dapat menambahkan bilah warna solid, mengisi ruang ekstra dengan salinan video yang diburamkan, atau memotong bingkai ke bentuk target.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Menerima data form multipart berisi file video dan sebuah field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| target | string | Tidak | `"9:16"` | Rasio aspek target: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4`, atau `custom` |
| ratioW | integer | Tidak | `1` | Lebar rasio khusus (1-100), dipakai saat `target` bernilai `custom` |
| ratioH | integer | Tidak | `1` | Tinggi rasio khusus (1-100), dipakai saat `target` bernilai `custom` |
| fill | string | Tidak | `"pad"` | Cara mencapai rasio target: `pad`, `blur`, atau `crop` |
| color | string | Tidak | `"#000000"` | Warna hex untuk bilah saat `fill` bernilai `pad` (mis. `"#000000"` untuk hitam) |
| blur | number | Tidak | `20` | Sigma blur Gaussian untuk latar saat `fill` bernilai `blur` (2-50) |

## Preset dan Mode Isian {#presets-and-fill-modes}

Empat preset mencakup format sosial yang umum. Output mempertahankan resolusi sumber, jadi kanvas tumbuh (atau dipotong) di sekitar video, bukan dirender pada ukuran piksel tetap.

| Preset | Penggunaan umum |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Stories |
| `4:5` | Postingan feed Instagram |
| `1:1` | Postingan feed persegi |
| `16:9` | YouTube dan video lanskap lainnya |

Untuk bentuk lain, atur `target` ke `custom` dan berikan `ratioW` serta `ratioH` sebagai bilangan bulat 1 sampai 100. Misalnya, `ratioW: 21` dan `ratioH: 9` menghasilkan bingkai ultrawide 21:9.

Pengaturan `fill` menentukan apa yang terjadi pada ruang antara video dan rasio target:

| Mode | Hasil |
|------|--------|
| `pad` | Mempertahankan bingkai pada ukuran aslinya dan menambahkan bilah warna solid `color` di sekelilingnya. |
| `blur` | Mempertahankan bingkai pada ukuran aslinya di atas salinan video yang diburamkan dan diskalakan. `blur` mengatur kekuatan blur, dari 2 sampai 50. |
| `crop` | Menskalakan video agar menutupi bentuk target dan memotong kelebihannya. Kanvas adalah rasio target terbesar yang muat di dalam sumber, sehingga pemotongan tidak pernah memperbesar video. |

Misalnya, untuk memotong klip lanskap menjadi postingan feed Instagram:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Catatan {#notes}

- Jika sumber sudah cocok dengan rasio target, tidak ada bilah yang perlu ditambahkan dan output mempertahankan dimensi sumber.
- Gunakan `9:16` untuk format media sosial vertikal/potret (TikTok, Reels, Shorts) dan `4:5` untuk postingan feed Instagram, yang menampilkan lebih banyak ruang vertikal daripada 1:1 tanpa setinggi Reel penuh.
- Trek audio disalin tanpa encode ulang, dan output mempertahankan kontainer input.
- Untuk padding buram alih-alih warna solid, atur `fill` ke `blur`.
