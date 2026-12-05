---
description: "Video ses seviyesini -16 LUFS akış hedefine normalize edin."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: 42667091c115
---

# Video Sesini Normalleştir {#normalize-audio}

Video ses seviyesini, akış ve podcast'ler için bir hedef olan -16 LUFS değerine EBU R128 ses yüksekliği ölçümüyle normalize edin.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Bir video dosyası içeren multipart form data kabul eder. Bu aracın yapılandırılabilir ayarı yoktur.

## Parameters {#parameters}

Bu aracın parametresi yoktur. Ses parçasına -16 LUFS değerinde EBU R128 ses yüksekliği normalizasyonu uygular.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Notes {#notes}

- FFmpeg'in `loudnorm` filtresini kullanır; -16 LUFS entegre ses yüksekliği, -1.5 dBTP gerçek tepe ve 11 LU ses yüksekliği aralığını hedefler. EBU R128 ses yüksekliği ölçümüdür; -16 LUFS akış ve podcast'ler için bir hedeftir.
- Kaynak ses örnekleme hızı çıktıda korunur.
- Videoda ses parçası yoksa, istek 400 hatası döndürür.
