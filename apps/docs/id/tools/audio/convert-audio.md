---
description: "Konversi audio antara format MP3, WAV, OGG, FLAC, dan M4A, atau ke ukuran file target."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 7ef0e3fdf92e
i18n_hash_version: 2
---

# Konversi Audio {#convert-audio}

Konversi file audio antara format umum termasuk MP3, WAV, OGG, FLAC, dan M4A, dengan bitrate dan laju sampel keluaran yang dapat diatur, atau kompres ke ukuran file target agar hasilnya muat dalam batas unggahan.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Menerima data formulir multipart dengan file audio dan bidang JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Bawaan | Deskripsi |
|-----------|------|----------|---------|-------------|
| format | string | Tidak | `"mp3"` | Format output: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | Tidak | `"bitrate"` | Mode konversi: `bitrate` atau `targetSize` |
| bitrateKbps | integer | Tidak | `192` | Bitrate output dalam kbps (32 hingga 320). Dipakai saat mode `bitrate` |
| targetSizeKb | number | Tidak | - | Ukuran file target dalam KB (1 KB = 1000 byte). Wajib saat mode `targetSize`. Hanya `mp3` dan `m4a` yang dapat memenuhinya |
| sampleRate | integer | Tidak | laju sumber | Laju sampel output dalam Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000`, atau `96000`. 96000 tersedia untuk format selain mp3; mp3 maksimal 48000. Kosongkan untuk mempertahankan laju sumber |

## Contoh Permintaan {#example-request}

Konversi ke MP3 pada 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Kompres ke target 5 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Catatan {#notes}

- Format input yang didukung meliputi MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF, dan OPUS.
- Bitrate hanya berlaku untuk format lossy (MP3, OGG, M4A). Format lossless seperti WAV dan FLAC mengabaikan pengaturan ini.
- Output MP3 mendukung laju sampel hingga 48000 Hz. Opsi 96000 Hz hanya berlaku untuk WAV, OGG, FLAC, dan M4A.
- Bitrate MP3 dibatasi oleh laju sampel: maksimal 64 kbps pada 8000 Hz dan 160 kbps pada 16000 atau 22050 Hz. Permintaan di atas batas tersebut ditolak, bukan diturunkan secara diam-diam.
- Nama file output mempertahankan nama asli dengan ekstensi baru.
- Dalam mode `targetSize`, alat menghitung bitrate konstan dari target dan durasi audio yang dipindai, sehingga hasilnya tetap pada atau di bawah target. Hasil job menambahkan `targetKb`, `targetMet: true`, dan `bitrateKbps` yang dipilih.
- Mode target memerlukan keluaran `mp3` atau `m4a`: keduanya encoder bitrate konstan yang ukurannya mengikuti bitrate. `wav`, `flac`, dan `ogg` ditolak dengan `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- Mode target tidak pernah turun di bawah 32 kbps. Target yang terlalu kecil untuk klip pada batas itu ditolak dengan `AUDIO_TARGET_UNREACHABLE`, dan pesannya menyebutkan ukuran terkecil yang dapat dicapai audio. Jika durasi tidak dapat dipindai, permintaan gagal dengan `AUDIO_DURATION_UNKNOWN`.
- Dalam mode target MP3, bitrate yang dihitung diturunkan ke batas format pada laju sampel keluaran rendah (64 kbps pada 8000 Hz, 160 kbps pada 16000 atau 22050 Hz). File kemudian hanya menjadi lebih kecil.
