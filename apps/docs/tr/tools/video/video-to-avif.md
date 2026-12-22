---
description: "Bir video klibini animasyonlu bir AVIF görüntüsüne dönüştürün."
i18n_source_hash: 824c23e5d184
i18n_provenance: machine
i18n_output_hash: fe101f3256ac
i18n_hash_version: 2
---

# Videodan AVIF {#video-to-avif}

Bir video klibini kare hızı, genişlik, kalite ve klip aralığı yapılandırılabilen animasyonlu bir AVIF görüntüsüne dönüştürün.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/video/video-to-avif`

Bir video dosyası ve bir JSON `settings` alanı içeren multipart form data kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| fps | integer | Hayır | `12` | Çıktı kare hızı (1-30) |
| width | integer | Hayır | `480` | Piksel cinsinden çıktı genişliği (64-1280). Yükseklik orantılı olarak ölçeklenir |
| startS | number | Hayır | `0` | Klibin başladığı nokta, saniye cinsinden |
| durationS | number | Hayır | `5` | Saniye cinsinden klip uzunluğu (en fazla 60) |
| quality | integer | Hayır | `50` | AVIF kalitesi (1-100) |
| loop | boolean | Hayır | `true` | Animasyonu döngüye al |

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-to-avif \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"fps": 15, "width": 640, "durationS": 4}'
```

## Örnek Yanıt {#example-response}

AV1 kodlaması GIF veya WebP'den yavaştır, bu yüzden bu araç genellikle `202` ile yanıt verir ve ilerlemesi SSE üzerinden `/api/v1/jobs/{jobId}/progress` adresinden izlenen bir iş döndürür. Kısa bir klip senkron bekleme süresi içinde bitip sonucu doğrudan döndürebilir:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.avif",
  "originalSize": 12500000,
  "processedSize": 900000
}
```

## Notlar {#notes}

- Animasyonlu AVIF telifsizdir ve aynı görsel kalitede genellikle animasyonlu WebP veya GIF'ten küçüktür.
- Güncel tarayıcılar animasyonlu AVIF oynatır. Bazı masaüstü görüntü görüntüleyicileri yalnızca ilk kareyi gösterir.
- Ses parçası kaldırılır.
