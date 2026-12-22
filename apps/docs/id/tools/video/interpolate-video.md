---
description: "Menaikkan laju bingkai video dengan membuat bingkai perantara baru."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 0ca134122917
i18n_hash_version: 2
---

# Interpolasi Video {#interpolate-video}

Menaikkan laju bingkai video dengan membuat bingkai perantara memakai estimasi gerakan. Klip 30 fps menjadi 60 fps sungguhan, bukan menggandakan setiap bingkai. Ini berat CPU dan jauh lebih lambat daripada [Ubah FPS](/id/tools/video/change-fps).

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Menerima data multipart dengan berkas video dan kolom JSON `settings`.

## Parameter {#parameters}

| Parameter | Jenis | Wajib | Bawaan | Deskripsi |
|-----------|------|----------|---------|-------------|
| mode | string | Tidak | `fps` | `fps` menetapkan laju target absolut. `multiplier` mengalikan laju sumber |
| fps | number | Tidak | `60` | Laju bingkai target (1-240), dipakai saat `mode` adalah `fps` |
| multiplier | number | Tidak | `2` | Pengali laju sumber, `2` atau `4`, dipakai saat `mode` adalah `multiplier` |
| quality | string | Tidak | `standard` | `standard` atau `high`. `high` memperluas pencarian gerakan dan memakan lebih banyak CPU |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Catatan {#notes}

- Hasil mempertahankan kontainer dan audio sumber. Trek audio disalin, jadi durasi dan sinkronisasinya tidak berubah.
- Estimasi gerakan kesulitan di sekitar oklusi dan potongan cepat, yang bisa mengaburkan tepi. Kualitas `high` mencari lebih luas tetapi tidak menghilangkannya.
- Pengali membutuhkan laju bingkai sumber yang terbaca. Berkas tanpa laju atau dengan laju `0/0` menjawab 400 dan meminta laju target.
- Alat ini berjalan sebagai tugas panjang. Klip 1080p sepuluh menit pada target 2x bisa memakan banyak menit.
