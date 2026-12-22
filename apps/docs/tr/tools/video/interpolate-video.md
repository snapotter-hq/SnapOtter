---
description: "Yeni ara kareler üreterek videonun kare hızını yükseltir."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 2070eb1e222e
i18n_hash_version: 2
---

# Video Ara Değerleme {#interpolate-video}

Hareket kestirimiyle yeni ara kareler üreterek videonun kare hızını yükseltir. 30 fps bir klip, her kareyi çiftlemek yerine gerçek 60 fps olur. Yoğun CPU kullanır ve [FPS Değiştir](/tr/tools/video/change-fps) aracından çok daha yavaştır.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Bir video dosyası ve JSON `settings` alanıyla multipart form verisi kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Gerekli | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| mode | string | Hayır | `fps` | `fps` mutlak bir hedef hız belirler. `multiplier` kaynak hızı çarpar |
| fps | number | Hayır | `60` | Hedef kare hızı (1-240), `mode` değeri `fps` iken kullanılır |
| multiplier | number | Hayır | `2` | Kaynak kare hızı çarpanı, `2` veya `4`, `mode` değeri `multiplier` iken kullanılır |
| quality | string | Hayır | `standard` | `standard` veya `high`. `high` hareket aramasını genişletir ve belirgin biçimde daha fazla CPU harcar |

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notlar {#notes}

- Çıktı, kaynağın kapsayıcısını ve sesini korur. Ses akışı kopyalanır, süresi ve senkronu değişmez.
- Hareket kestirimi örtüşme ve sert kesmelerde zorlanır, bu da kenarları bulandırabilir. `high` kalitesi daha geniş arar ama bunu gidermez.
- Çarpan, okunabilir bir kaynak kare hızı ister. Kare hızı eksik veya `0/0` olan dosya 400 döner ve hedef hız ister.
- Bu araç uzun bir iş olarak çalışır. On dakikalık 1080p bir klip 2x hedefte uzun dakikalar sürebilir.
