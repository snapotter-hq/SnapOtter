---
description: "Bangun ulang selubung audio dari gambar gelombang."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: 6317380bc311
i18n_hash_version: 2
---

# Gelombang ke Audio {#waveform-to-audio}

Ubah gambar gelombang kembali menjadi suara. Hasilnya mengikuti selubung amplitudo gambar, bukan rekaman aslinya. Gambar gelombang menyimpan kenyaringan seiring waktu dan kehilangan fase serta isi frekuensi aslinya, jadi alat ini menulis nada atau derau baru yang dibentuk selubung itu.

## Titik akhir API {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Menerima data formulir multipart dengan berkas gambar dan bidang JSON `settings`.

## Parameter {#parameters}

| Parameter | Jenis | Wajib | Bawaan | Keterangan |
|-----------|------|----------|---------|-------------|
| duration | number | Tidak | `5` | Durasi keluaran dalam detik (0.5 sampai 120) |
| carrier | string | Tidak | `"tone"` | `tone` atau `noise`; sinyal yang dibentuk selubung |
| frequency | number | Tidak | `220` | Nada dalam Hz (40 sampai 12000); diabaikan untuk derau |
| gainDb | number | Tidak | `0` | Penguatan dalam dB (-30 sampai 24) |
| channelMode | string | Tidak | `"mono"` | `mono` membaca satu gelombang; `stereo` membaca dua gelombang bertumpuk, atas kiri dan bawah kanan |

## Contoh permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Contoh respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Catatan {#notes}

- Alat memperkirakan garis dasar sebagai baris dengan tinta terbanyak, mengambil satu amplitudo per kolom gambar, lalu menyebar kolom itu sepanjang durasi keluaran.
- Latar polos paling baik; warna latar diambil dari sudut gambar. Gambar tanpa gelombang yang terbaca mengembalikan 400, bukan berkas senyap.
- Keluaran selalu WAV PCM 16-bit pada 44,1 kHz. Mono satu kanal; stereo mengharapkan dua gelombang bertumpuk.
- Ini sonifikasi gambar, bukan pemulihan. Gunakan berkas audio asli saat membutuhkan suara aslinya.
