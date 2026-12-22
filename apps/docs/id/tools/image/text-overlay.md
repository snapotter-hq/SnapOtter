---
description: "Menambahkan overlay teks bergaya dengan bayangan jatuh dan kotak latar belakang."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 39464a0d4fd3
i18n_hash_version: 2
---

# Overlay Teks {#text-overlay}

Menambahkan teks bergaya ke gambar dengan bayangan jatuh opsional dan kotak latar belakang semi-transparan. Cocok untuk judul, keterangan, atau anotasi pada foto.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Menerima data formulir multipart dengan sebuah file gambar dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| text | string | Ya | - | Teks yang di-overlay. Tidak ada batas panjang tetap; ukuran payload pengaturan adalah batasnya. |
| fontSize | number | Tidak | `48` | Ukuran font dalam piksel (8 hingga 200) |
| color | string | Tidak | `"#FFFFFF"` | Warna teks dalam format hex (`#RRGGBB`) |
| position | string | Tidak | `"bottom"` | Penempatan: `top`, `center`, `bottom`, atau `custom` untuk menempatkan teks di `x` dan `y` |
| x | number | Tidak | `50` | Titik tengah horizontal blok teks sebagai persentase lebar gambar (0 hingga 100). Hanya dipakai saat `position` adalah `custom` |
| y | number | Tidak | `50` | Titik tengah vertikal blok teks sebagai persentase tinggi gambar (0 hingga 100). Hanya dipakai saat `position` adalah `custom` |
| wrap | boolean | Tidak | `true` | Bungkus teks panjang menjadi beberapa baris |
| maxWidth | number | Tidak | `90` | Lebar maksimum satu baris yang dibungkus, sebagai persentase lebar gambar (10 hingga 100) |
| backgroundBox | boolean | Tidak | `false` | Menampilkan persegi panjang latar belakang semi-transparan di belakang teks |
| backgroundColor | string | Tidak | `"#000000"` | Warna kotak latar belakang dalam format hex (`#RRGGBB`) |
| shadow | boolean | Tidak | `true` | Menerapkan bayangan jatuh di belakang teks |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Ditempatkan pada posisi kustom, dibungkus hingga setengah lebar gambar:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Dengan kotak latar belakang:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Catatan {#notes}

- Dengan `top`, `center`, atau `bottom`, teks diletakkan di tengah secara horizontal. `top` dan `bottom` menyisakan margin dari tepi sebesar ukuran font.
- Dengan `custom`, blok berpusat di `x` dan `y` serta dijaga tetap di dalam gambar jika muat.
- Baris yang dibungkus diletakkan di tengah. Satu kata yang lebih lebar dari `maxWidth` dipecah di antara karakter.
- Bayangan jatuh menggunakan offset 2px dengan blur 3px pada opasitas hitam 70%.
- Kotak latar belakang membentang selebar penuh gambar pada opasitas 70% dan menutupi blok teks ditambah padding 0,4 kali ukuran font di atas dan di bawah.
- Teks di-render dengan font sans-serif default server.
- Masukan GIF dan WebP animasi mendapat teks pada setiap frame.
- Teks yang akan ter-render lebih besar dari 32767 piksel pada salah satu sisinya ditolak dengan 400. Gunakan ukuran font yang lebih kecil atau teks yang lebih pendek.
- Format keluaran mengikuti format masukan. Masukan HEIC, RAW, PSD, dan SVG otomatis didekode sebelum diproses.
