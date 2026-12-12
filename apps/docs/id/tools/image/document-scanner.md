---
description: "Temukan tepi halaman pada foto, perbaiki perspektif, dan simpan halaman sebagai hasil pindaian datar."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: 036422970caa
i18n_hash_version: 2
---

# Pindai Dokumen {#document-scanner}

Ubah foto halaman dari ponsel menjadi hasil pindaian datar. Alat ini menemukan tepi halaman, menghilangkan perspektif, dan mengembalikan halaman sebagai persegi panjang tegak. Anda juga dapat menetapkan sendiri keempat sudut halaman.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Menerima data formulir multipart dengan file gambar dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| corners | array | Tidak | - | Empat sudut halaman. Setiap sudut adalah objek `{ "x": number, "y": number }` dengan nilai dari 0 hingga 100, sebagai persentase dari bingkai. Jika Anda tidak menetapkan `corners`, alat akan menemukan tepi halaman |
| mode | string | Tidak | `"color"` | Warna output: `color`, `grayscale`, atau `black-white` |
| maxDimension | integer | Tidak | `2400` | Sisi terpanjang hasil pindaian, dalam piksel (400-6000). Halaman yang lebih kecil tetap pada ukurannya |

### Mode {#modes}

| Mode | Hasil |
|------|--------|
| `color` | Mempertahankan warna foto |
| `grayscale` | Mengubah halaman menjadi gradasi abu-abu |
| `black-white` | Mengubah setiap piksel menjadi hitam atau putih. Alat menghitung titik batas dari halaman, sehingga teks tetap jelas pada latar belakang abu-abu atau kuning |

## Contoh Permintaan {#example-request}

Temukan tepi halaman secara otomatis:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Tetapkan sendiri sudut halaman, sebagai persentase dari bingkai:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` dan `height` adalah dimensi hasil pindaian, dalam piksel.
- `detected` bernilai `true` jika alat menemukan tepi halaman. Nilainya `false` jika alat tidak menemukan tepi halaman, dan juga jika Anda menetapkan `corners`.
- `corners` adalah sudut yang digunakan alat, dengan urutan kiri atas, kanan atas, kanan bawah, kiri bawah. Nilainya adalah pecahan dari bingkai dari 0 hingga 1, bukan persentase. Untuk menggunakannya lagi sebagai pengaturan `corners`, kalikan setiap nilai dengan 100.

## Catatan {#notes}

- Deteksi otomatis bekerja paling baik jika halaman berada di depan latar belakang polos dengan kecerahan yang berbeda, misalnya halaman putih di atas meja gelap.
- Jika alat tidak menemukan tepi halaman, alat menggunakan seluruh bingkai. Permintaan tidak gagal, dan `detected` bernilai `false`. Untuk hasil yang lebih baik, tetapkan sendiri `corners`.
- Anda dapat memberikan keempat sudut dalam urutan apa pun. Alat menyusunnya dengan urutan kiri atas, kanan atas, kanan bawah, kiri bawah.
- Keempat sudut harus berupa titik yang berbeda dan harus membentuk bangun cembung. Setiap sisi harus minimal 2% dari bingkai, dan bangun tersebut harus mencakup minimal 2% dari bingkai. Jika tidak, permintaan gagal dengan error `400`.
- Ukuran output ditentukan oleh tepi halaman pada foto. Alat memperkecil hasil pindaian hingga sisi terpanjangnya tidak lebih dari `maxDimension`. Alat tidak memperbesar hasil pindaian.
- Jika hasil pindaian memiliki piksel lebih banyak dari [`MAX_RESIZE_OUTPUT_PIXELS`](/id/guide/configuration#env-max-resize-output-pixels), permintaan gagal dengan error `400`.
- Orientasi EXIF diterapkan sebelum deteksi, sehingga nilai sudut mengacu pada foto dalam posisi tegak.
- Area transparan menjadi putih. Format output sama dengan format input.
