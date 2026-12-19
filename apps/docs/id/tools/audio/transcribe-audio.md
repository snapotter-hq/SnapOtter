---
description: "Ubah ucapan menjadi teks dengan transkripsi bertenaga AI."
i18n_source_hash: 359eab312bad
i18n_provenance: human
i18n_output_hash: 98ae72cbc1c3
i18n_hash_version: 2
---

# Transcribe Audio {#transcribe-audio}

Ubah ucapan menjadi teks menggunakan transkripsi bertenaga AI (faster-whisper). Mendukung format output teks biasa, SRT, dan VTT dengan pemilihan bahasa otomatis atau manual.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/transcribe-audio`

Menerima multipart form data berisi file audio dan field JSON `settings`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| language | string | No | `"auto"` | Bahasa: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| model | string | No | `"small"` | Ukuran model Whisper: `tiny`, `base`, `small`, `medium`. Hanya `small` yang disertakan dalam bundel transkripsi; ukuran lain memerlukan direktori di `<MODELS_PATH>/faster-whisper-<size>` atau `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1`, dan lebih lambat di CPU |
| outputFormat | string | No | `"txt"` | Format output: `txt`, `srt`, `vtt` |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/transcribe-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"language": "en", "outputFormat": "srt"}'
```

## Example Response {#example-response}

Ini adalah tool asinkron. API mengembalikan `202 Accepted` secara langsung:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Lacak progres melalui SSE di `GET /api/v1/jobs/{jobId}/progress`. Ketika pekerjaan selesai, aliran SSE mengirimkan hasil akhir dengan `downloadUrl`.

## Notes {#notes}

- Memerlukan feature bundle **transcription** untuk diinstal. Mengembalikan `409` dengan kode `FEATURE_NOT_INSTALLED`, `feature` yang hilang, `featureName`, dan `estimatedSize` jika bundle tidak tersedia.
- Menggunakan faster-whisper untuk transkripsi. Bahasa `auto` mendeteksi bahasa yang diucapkan secara otomatis.
- Format `srt` dan `vtt` menyertakan timestamp untuk setiap segmen, cocok untuk subtitle.
- Format `txt` mengembalikan teks biasa tanpa timestamp.
- Ini adalah tool AI yang berjalan lama; waktu pemrosesan bergantung pada panjang audio dan perangkat keras server.
