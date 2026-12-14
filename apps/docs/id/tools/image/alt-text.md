---
description: "Buat teks alternatif satu kalimat untuk gambar dengan model BLIP lokal."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 8a77bafe637d
i18n_hash_version: 2
---

# Teks alternatif AI {#ai-alt-text}

Jelaskan gambar dalam satu kalimat yang bisa ditempel ke atribut `alt`. Keterangan berjalan di server Anda melalui model Salesforce BLIP lokal, jadi gambar tidak pernah meninggalkan jaringan Anda.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Menerima data formulir multipart dengan satu gambar dan string JSON `settings` opsional.

## Parameter {#parameters}

| Pengaturan | Nilai | Default | Efek |
|------------|-------|---------|------|
| `length` | `short`, `medium`, `detailed` | `short` | Membatasi teks sekitar 80, 140, atau 220 karakter. |
| `style` | `neutral`, `descriptive` | `neutral` | Netral memberi deskripsi sederhana. Deskriptif meminta adegan lebih lengkap. |

## Contoh permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Yang Anda dapatkan {#what-you-get-back}

Hasilnya adalah berkas `.txt` teks biasa berisi keterangan. Hasil pekerjaan juga membawa bidang `caption`, `length`, `style`, dan `truncated`.

## Catatan {#notes}

- Keterangan dibuat oleh model. Tinjau dan edit teks sebelum diterbitkan.
- Membutuhkan paket `blip-image-captioning`. Tanpanya rute menjawab `409 FEATURE_NOT_INSTALLED`.
- Permintaan pertama memuat model dan bisa lebih lama.
- Gambar animasi dijelaskan dari frame pertamanya.
