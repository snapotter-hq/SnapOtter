---
description: "Tambahkan kotak teks, persegi panjang, dan garis di mana saja pada PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 8bb4c58f85ad
i18n_hash_version: 2
---

# Anotasi PDF {#annotate-pdf}

Tambahkan teks, persegi panjang, dan garis baru ke halaman PDF. Di aplikasi, klik **Add text and shapes**, pilih alat, lalu seret pada halaman. Pilih sebuah item untuk mengubah teks, font, ukuran, warna, isian, atau lebar garisnya.

Alat ini hanya menambahkan konten baru. Mengedit teks yang sudah ada di PDF tidak didukung. Untuk menghapus teks yang ada, gunakan [Redact PDF](/id/tools/pdf/redact-pdf).

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Menerima data formulir multipart berisi file PDF dan field `settings` JSON.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| items | object[] | Ya | - | 1-200 item yang akan digambar. Masing-masing memiliki `kind` berupa `text`, `rect` atau `line`, ditambah field penempatan di bawah |

Setiap item membawa penempatan, menggunakan pecahan halaman yang sama dengan [Sign PDF](/id/tools/pdf/sign-pdf):

| Bidang | Tipe | Deskripsi |
|-------|------|-------------|
| page | integer | Indeks halaman PDF berbasis nol |
| x, y | number | Sudut kiri atas sebagai pecahan halaman sebagaimana ditampilkan (rotasi halaman dan crop box diterapkan) |
| w, h | number | Lebar dan tinggi sebagai pecahan halaman |

Item teks (`kind: "text"`):

| Bidang | Tipe | Default | Deskripsi |
|-------|------|---------|-------------|
| text | string | - | Hingga 2000 karakter. Hanya huruf Latin, angka, dan tanda baca umum |
| fontSize | number | `12` | Ukuran dalam poin, 4-144. Teks yang melebihi kotaknya akan mengecil hingga pas |
| font | string | `"helv"` | `helv` (sans-serif), `tiro` (serif) atau `cour` (monospace) |
| bold | boolean | `false` | Gunakan huruf tebal |
| color | string | `"#000000"` | Warna hex |

Item persegi panjang (`kind: "rect"`): `color` (garis tepi, default `#000000`), `fill` (warna hex atau `null`, default `null`) dan `strokeWidth` (poin, 0-24, default `2`).

Item garis (`kind: "line"`): `color`, `strokeWidth` (poin, 0.25-24, default `2`) dan `flip`. Garis berjalan dari sudut kiri atas kotaknya ke kanan bawah; `flip: true` membuatnya berjalan dari kiri bawah ke kanan atas.

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Catatan {#notes}

- Format input yang diterima: `.pdf`.
- Ini adalah alat cepat (sinkron) yang langsung mengembalikan hasilnya.
- Item ditulis ke dalam konten halaman, sehingga tidak dapat diedit lagi di penampil PDF.
- Teks menggunakan font PDF standar, jadi tidak bergantung pada font yang terpasang di server. Karakter di luar rentang Latin ditolak dengan 400.
- Halaman yang dirotasi dan halaman dengan crop box yang bergeser ditangani: penempatan berupa pecahan halaman sebagaimana ditampilkan penampil.
