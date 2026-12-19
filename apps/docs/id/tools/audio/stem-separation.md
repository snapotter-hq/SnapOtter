---
description: "Pisahkan lagu menjadi stem vokal, drum, bass, dan lainnya dengan Demucs, sebagai file terpisah dalam ZIP."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 0780829968b8
i18n_hash_version: 2
---

# Pemisahan stem {#stem-separation}

Pisahkan lagu menjadi stem yang bisa Anda remix, sampel, atau nyanyikan di atasnya. Mode dua stem menghasilkan vokal dan semua sisanya (acapella dan instrumental). Mode empat stem menghasilkan drum, bass, other, dan vokal. Pemisahan berjalan di server Anda dengan Demucs, sehingga trek tidak pernah keluar dari jaringan Anda.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Menerima multipart form data berisi satu file audio dan string JSON `settings` opsional.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | Tidak | `"two-stem"` | `two-stem` menghasilkan `vocals` dan `accompaniment`. `four-stem` menghasilkan `drums`, `bass`, `other`, dan `vocals`. |
| model | string | Tidak | `"htdemucs"` | `htdemucs` adalah model standar. `htdemucs_ft` menjalankan empat model yang di-fine-tune, memakan waktu sekitar empat kali lebih lama, dan memisahkan sedikit lebih bersih. |
| outputFormat | string | Tidak | `"mp3"` | Format setiap stem: `mp3` (320 kbps), `wav` (16-bit), atau `flac` (16-bit). |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Example Response {#example-response}

Ini adalah tool asinkron. API langsung mengembalikan `202 Accepted`:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Pantau progres lewat SSE di `GET /api/v1/jobs/{jobId}/progress`. Saat job selesai, stream SSE mengirimkan hasil akhir dengan `downloadUrl`. Unduhannya berupa ZIP bernama `<file>_stems.zip` yang berisi satu file per stem, seperti `song_vocals.wav` dan `song_drums.wav`. Hasil job mencantumkan nama stem di `resultPayload.stems`.

## Notes {#notes}

- Memerlukan bundel fitur **stem-separation** terpasang. Jika bundel tidak tersedia, mengembalikan `409` dengan kode `FEATURE_NOT_INSTALLED`, `feature` yang hilang, `featureName`, dan `estimatedSize`. Bundel berukuran sekitar 2-3 GB dan menyertakan kedua bobot model, jadi tidak ada yang diunduh saat permintaan dikirim.
- Pemisahan lambat di CPU: perkirakan beberapa kali durasi lagu, dan sekitar empat kali lipatnya dengan `htdemucs_ft`. GPU NVIDIA mempercepatnya secara signifikan.
- Input apa pun yang bisa didekode server dapat dipakai. Proses pemisahannya sendiri berjalan pada 44,1 kHz stereo, jadi sumber mono menghasilkan dua kanal identik per stem. Setiap stem lalu di-resample kembali ke sample rate sumber (stem MP3 maksimal 48 kHz).
- Lagu yang lebih panjang dari `STEM_MAX_DURATION_S` (20 menit secara default) mendapat `400`, karena model menyimpan seluruh lagu di memori beberapa kali lipat. Naikkan batas ini, atau setel ke 0 untuk tanpa batas, hanya jika kontainer punya memori yang cukup.
- Sebuah stem bisa membawa jejak samar instrumen lain. Begitulah cara kerja model, bukan bug pada file.
- Pemisahan stem selalu berjalan di sidecar AI lokal dan tidak dialihkan ke worker AI jarak jauh.
