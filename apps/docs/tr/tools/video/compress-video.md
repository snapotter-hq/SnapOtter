---
description: "Video dosya boyutunu kalite kontrolüyle veya hedef dosya boyutuna göre küçültün."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 0951729f64a2
i18n_hash_version: 2
---

# Video Sıkıştır {#compress-video}

Video dosyalarını yapılandırılabilir sıkıştırma gücü ve isteğe bağlı çözünürlük küçültmeyle azaltın veya sonuç bir yükleme sınırına sığsın diye hedef dosya boyutuna sıkıştırın.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Bir video dosyası ve bir JSON `settings` alanı içeren multipart form data kabul eder. Bu asenkron bir uç noktadır; hemen `202 Accepted` döndürür ve ilerleme `GET /api/v1/jobs/{jobId}/progress` adresinde SSE ile aktarılır.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| mode | string | Hayır | `"quality"` | Sıkıştırma modu: `quality` veya `targetSize` |
| quality | string | Hayır | `"balanced"` | Sıkıştırma gücü: `light`, `balanced`, `strong`. Mod `quality` olduğunda kullanılır |
| resolution | string | Hayır | `"original"` | Çıktı çözünürlüğü: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | Hayır | - | KB cinsinden hedef dosya boyutu (1 KB = 1000 bayt). Mod `targetSize` olduğunda gerekli |

## Örnek İstek {#example-request}

Kalite düzeyi ve çözünürlükle sıkıştır:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

10 MB hedefine sıkıştır:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notlar {#notes}

- `light` ön ayarı neredeyse orijinal kaliteyi korur. `strong` ön ayarı ise görsel doğruluk pahasına dosya boyutunu agresif şekilde azaltır.
- Çözünürlüğü küçültmek (örneğin 4K'dan 720p'ye) sıkıştırmayla birleşerek belirgin bir boyut azalması sağlar.
- İş tamamlanana kadar ilerleme güncellemeleri `GET /api/v1/jobs/{jobId}/progress` adresinde SSE ile sunulur.
- `targetSize` modunda araç, hedeften ve algılanan video süresinden bir video bit hızı hesaplar, ses kanalının payını çıkarır ve H.264 MP4 olarak kodlar. Sonucu ölçer ve dosya hâlâ hedefin üzerindeyse daha düşük bir bit hızıyla bir kez daha dener; iş sonucu ardından `targetKb` ve `targetMet: true` ekler.
- Hedef mod her zaman H.264 MP4 yazar. `quality` yok sayılır ve `resolution` hâlâ uygulanır.
- Web arayüzü Discord (10 MB), WhatsApp (16 MB) ve e-posta (25 MB) ön ayarlarını sunar; bunlar 10000, 16000 ve 25000 değerinde `targetSizeKb` gönderir.
- İzlenebilir bir görüntü için fazla küçük olan hedef, slayt gösterisi döndürmek yerine `TARGET_SIZE_EXCEEDED` ile reddedilir. Süresi algılanamayan video `MEDIA_UNDECODABLE` ile başarısız olur.
