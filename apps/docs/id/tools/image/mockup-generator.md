---
description: "Tempatkan desain pada templat ponsel, laptop, poster, mug, atau kaos dengan perspective warp, atau pada gambar templat Anda sendiri."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 1bf8710a2d6f
i18n_hash_version: 2
---

# Generator Mockup {#mockup-generator}

Tempatkan desain pada templat produk. Desain di-warp ke area layar atau area cetak templat dengan transformasi perspektif, lalu dikomposit dengan bayangan dan latar belakang opsional. Templat bawaan mencakup ponsel, tablet, laptop, monitor, poster, mug, dan kaos. Mode custom menerima gambar templat Anda sendiri dan empat sudut area cetak.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Menerima data formulir multipart dengan satu file gambar (desain) dan field `settings` JSON. Pada mode custom, kirim dua file gambar: desain terlebih dahulu, lalu gambar templat Anda.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Bawaan | Deskripsi |
|-----------|------|----------|---------|-------------|
| template | string | Tidak | `"iphone"` | ID templat bawaan, atau `"custom"` |
| customCorners | array | Tidak | persegi panjang inset 10% | Empat titik `{x, y}`, masing-masing 0-1, sebagai pecahan dari gambar templat, searah jarum jam dari kiri atas. Hanya mode custom |
| fit | string | Tidak | `"cover"` | Cara desain mengisi area cetak: `cover`, `contain`, atau `stretch` |
| backgroundType | string | Tidak | `"transparent"` | `transparent`, `solid`, `linear-gradient`, atau `radial-gradient` |
| backgroundColor | string | Tidak | `"#f3f4f6"` | Warna hex untuk latar belakang solid |
| gradientStops | array | Tidak | gradien ungu | Dua atau lebih stop `{color, position}` (posisi 0-100) |
| gradientAngle | number | Tidak | `135` | Sudut gradien linear (0-360) |
| padding | integer | Tidak | `0` | Ruang di sekitar mockup dalam piksel (0-256) |
| shadowPreset | string | Tidak | `"none"` | `none`, `subtle`, `medium`, atau `dramatic` |
| outputFormat | string | Tidak | `"png"` | `png`, `jpeg`, atau `webp` |

ID templat bawaan: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Templat custom:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Catatan {#notes}

- `designCorners` memberikan posisi piksel output dari empat sudut desain (kiri atas, kanan atas, kanan bawah, kiri bawah), setelah padding dan bayangan diterapkan.
- Keempat sudut custom harus membentuk bentuk cembung dalam urutan tersebut. Bentuk dasi kupu-kupu atau cekung ditolak dengan 400.
- Templat mug dan kaos menggunakan area cetak datar dengan pembayangan ringan. Desain tidak melengkung mengikuti lekuk mug.
- Dengan `contain`, bagian layar perangkat yang tidak tertutup tetap hitam dan bagian area cetak yang tidak tertutup menampilkan produk.
- Ukuran output mengikuti templat (atau gambar templat Anda) ditambah padding dan bayangan, dan dibatasi oleh batas output yang sama dengan Resize.
