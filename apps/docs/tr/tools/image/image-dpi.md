---
description: "Bir görüntünün baskı çözünürlüğünü (DPI) ayarlayın veya kontrol edin."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 12a5f50aa6d7
i18n_hash_version: 2
---

# Görüntü DPI Ayarla {#image-dpi}

Bir görüntüde saklanan baskı çözünürlüğünü ayarlayın veya piksellerini yeniden örnekleyerek yeni çözünürlükte aynı fiziksel boyutu koruyun. Yanıt, dosyanın değişiklikten önce taşıdığı yoğunluğu da bildirir.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Bir görüntü dosyası ve bir JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| dpi | integer | Hayır | `300` | İnç başına nokta cinsinden baskı çözünürlüğü (1-2400) |
| mode | string | Hayır | `"metadataOnly"` | `metadataOnly` yalnızca etiketi değiştirir; `resample` baskı boyutu aynı kalsın diye pikselleri ölçekler |

### Modlar {#modes}

- `metadataOnly` yeni bir yoğunluk etiketi yazar ve hiçbir piksele dokunmaz. Baskı boyutu değişir, piksel sayısı değişmez.
- `resample` yeni çözünürlükte fiziksel boyutu korumak için pikselleri ölçekler. Girdide yoğunluk yoksa korunacak bir fiziksel boyut da yoktur, bu yüzden araç etiketi yeniden örnekleme yapmadan yazar.

72 DPI etiketli 3000 x 2000 boyutundaki bir JPEG 41.7 x 27.8 inç olarak basılır. Bunu 300 DPI'a yeniden örneklemek 12,500 x 8,333 piksel gerektirir; bu da 67,108,864 piksellik üst sınırın üzerindedir, dolayısıyla işe yarar yön aşağı doğrudur. Aynı dosyayı 36 DPI'a yeniden örneklemek 1,500 x 1,000 piksel verir ve aynı baskı boyutunu korur.

PNG, JPEG ve TIFF yoğunluğu saklar. WebP, GIF, AVIF ve JXL değeri sessizce atar, bu yüzden araç bunları `DPI_UNSUPPORTED_FORMAT` ile reddeder.

Çok sayfalı bir TIFF, `metadataOnly` modunda her sayfayı korur. Yoğunluk etiketi geneldir, bu yüzden sayfa yığını için `resample` reddedilir ve istek `INVALID_SETTINGS` ile başarısız olur.

Hareketli bir APNG reddedilir, çünkü yoğunluğunu değiştirmek animasyonu tek bir kareye düzleştirirdi. Önce onu durağan bir PNG'ye dönüştürün.

## Örnek İstek {#example-request}

Piksellere dokunmadan etiketi 300 DPI olarak ayarlayın:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi`, girdi yoğunluk taşımadığında `null` olur.
- `resampled`, yalnızca `mode` `resample` olduğunda ve pikseller ölçeklendiğinde `true` olur.

## Notlar {#notes}

- `metadataOnly` güvenli varsayılandır: pikselleri asla değiştirmez ve görüntüyü asla yeniden sıkıştırmaz.
- Yeniden örnekleme ayrıca kenar başına 16,383 piksel sınırına ve çıktı piksel üst sınırına uyar; ölçeklenen görüntü bunlardan birini aşacaksa `RESULT_TOO_LARGE` ile başarısız olur.
- En yüksek yoğunluk 2400 DPI'dır.
- Çıktı, girdi biçimini korur.
