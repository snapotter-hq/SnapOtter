---
description: "Gambar panah, bentuk, catatan teks, sorotan, dan area buram pada gambar."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 3f6cc19a1746
i18n_hash_version: 2
---

# Anotasi Gambar {#annotate}

Tandai gambar dengan panah, persegi panjang, lingkaran, garis, teks, goresan bebas, sorotan, dan area buram. Alat ini langsung terbuka di kanvas gambar dengan panah merah sebagai default, sehingga tangkapan layar bisa diberi tanda dalam beberapa detik.

## Menggunakan Kanvas {#using-the-canvas}

Unggah gambar, pilih alat, lalu seret di atas gambar untuk menggambar. Kanvas memakai ulang area gambar milik editor gambar, sehingga objek tetap bisa diedit sampai Anda menerapkannya.

| Alat | Pintasan | Yang digambar |
|------|----------|---------------|
| Panah | `A` | Panah dari titik Anda menekan sampai titik Anda melepas |
| Persegi panjang | `R` | Sebuah persegi panjang |
| Lingkaran | `O` atau `E` | Sebuah elips. Tahan Shift untuk lingkaran sempurna |
| Garis | `L` | Garis lurus. Tahan Shift agar garis lurus sempurna |
| Teks | `T` | Klik, lalu ketik |
| Gambar | `D` | Goresan bebas |
| Sorot | `H` | Goresan penanda tembus pandang |
| Buram | `B` | Area buram, untuk menyembunyikan detail sensitif |
| Pilih | `V` | Memilih, memindahkan, dan mengubah ukuran objek yang sudah ditempatkan |

Urungkan adalah `Ctrl+Z` (`Cmd+Z` di macOS) dan ulangi adalah `Ctrl+Shift+Z` atau `Ctrl+Y`. `Delete` atau `Backspace` menghapus objek yang dipilih. Pintasan diabaikan saat Anda mengetik di kolom teks.

### Kontrol panel {#panel-controls}

- **Warna:** deretan sampel warna ditambah pemilih warna kustom. Defaultnya merah (`#EF4444`).
- **Isi bentuk:** `Outline`, `Tint`, atau `Solid`, untuk persegi panjang dan lingkaran.
- **Ketebalan garis:** ketebalan garis. Defaultnya 4 px.
- **Ukuran font:** untuk alat Teks.
- **Ukuran buram** dan **Kekuatan buram:** untuk alat Buram.
- **Urungkan**, **Ulangi**, **Hapus pilihan**, **Hapus semua**, dan **Pas ke tampilan**.
- **Format keluaran:** `Same as original`, PNG, JPEG, WebP, AVIF, atau TIFF, dengan penggeser **Kualitas** untuk format lossy.

**Terapkan Anotasi** tetap nonaktif sampai Anda menggambar setidaknya satu anotasi.

### Setelah diterapkan {#after-you-apply}

Server merender anotasi ke gambar asli Anda pada resolusi penuh, dan hasilnya terbuka dalam perbandingan sebelum dan sesudah. Klik **Sesuaikan pengaturan** untuk kembali ke kanvas dengan objek Anda tetap di tempatnya, lalu ubah dan terapkan lagi. Keluar dari alat akan mengosongkan kanvas.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Menerima data formulir multipart dengan gambar `file` dan bidang JSON `settings`. Anda dapat mengirim satu bagian `file` lagi: PNG transparan yang digabungkan di atas gambar (lihat [Mode overlay](#overlay-mode)).

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| annotations | array | Tidak | `[]` | Hingga 200 item anotasi, digambar berurutan (lihat di bawah) |
| format | string | Tidak | `"auto"` | `auto` mempertahankan format input. Selain itu `png`, `jpeg`, `jpg`, `webp`, `avif`, atau `tiff` |
| quality | number | Tidak | `95` | Kualitas keluaran untuk format lossy (1 sampai 100) |

### Item anotasi {#annotation-items}

Koordinat dan ukuran dalam piksel gambar sumber.

| Bidang | Tipe | Default | Deskripsi |
|-------|------|---------|-------------|
| type | string | - | Wajib. `arrow`, `rect`, `ellipse`, `line`, `text`, atau `blur` |
| x, y | number | `0` | Sudut kiri atas (titik awal untuk `arrow` dan `line`; titik asal teks untuk `text`). 0 sampai 50000 |
| width, height | number | `100` | Ukuran bentuk atau area buram. 1 sampai 50000 |
| x2, y2 | number | - | Titik akhir untuk `arrow` dan `line`. Jika dihilangkan, ujungnya adalah `x + width`, `y` |
| points | number[] | - | Daftar koordinat datar. Untuk `arrow` dan `line`, empat nilai pertama (`x1, y1, x2, y2`) menimpa bidang posisi lainnya. Hingga 2000 nilai |
| text | string | - | Teks untuk item `text`, hingga 1000 karakter |
| color | string | `"#EF4444"` | Warna goresan, panah, atau teks dalam format hex (`#RRGGBB`) |
| fill | string | - | Warna isi untuk `rect` dan `ellipse`. Jika dihilangkan, bentuk hanya berupa garis tepi. Untuk panah, hanya mewarnai kepala panah |
| strokeWidth | number | `4` | Ketebalan garis (1 sampai 100) |
| fontSize | number | `28` | Ukuran teks dalam piksel (8 sampai 300) |
| opacity | number | `1` | Dari `0.05` sampai `1` |
| blurSigma | number | `12` | Kekuatan buram untuk item `blur` (1 sampai 100) |

## Contoh Permintaan {#example-request}

Sebuah panah, area yang dikotaki, dan keterangan:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Buramkan sebuah area, misalnya alamat email:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Mode overlay {#overlay-mode}

Kirim bagian `file` kedua berisi PNG transparan untuk menggabungkan lapisan gambar Anda sendiri di atas gambar. Overlay diregangkan mengikuti ukuran gambar, jadi rasio aspeknya harus sama dengan gambar. Beginilah kanvas web mengirim gambarnya. Anda dapat menggabungkannya dengan `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Catatan {#notes}

- Item digambar sesuai urutan yang diberikan, dengan area buram diterapkan lebih dulu pada piksel asli lalu item lain digambar di atasnya. Area buram tidak pernah melembutkan panah atau teks yang ditempatkan di atasnya.
- Input GIF, WebP, dan APNG beranimasi mempertahankan setiap frame, dan setiap frame mendapat anotasi yang sama.
- Teks memakai font sans-serif default server dan turun baris di tepi kanan gambar. Teks yang akan dirender terlalu besar ditolak dengan 400. Gunakan ukuran font lebih kecil atau teks lebih pendek.
- Buram bersifat destruktif pada file keluaran: piksel yang tertutup tidak dapat dipulihkan dari hasilnya.
- Dengan `format` diatur ke `auto`, keluaran mengikuti format input. Input HEIC, RAW, PSD, dan SVG didekode sebelum diproses.
