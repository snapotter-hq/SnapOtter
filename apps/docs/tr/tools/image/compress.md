---
description: "Görüntü dosyası boyutunu kalite düzeyine göre veya hedef dosya boyutuna göre azaltın."
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: 970241c57205
i18n_hash_version: 2
---

# Görüntü Sıkıştır {#compress}

Bir kalite düzeyi veya kilobayt cinsinden hedef bir dosya boyutu belirterek görüntü dosyası boyutunu azaltın. Araç, boyut hedeflerine doğru bir şekilde ulaşmak için yinelemeli ikili arama kullanır.

Hedef boyutlar, yükleme formlarının yaptığı gibi 1 KB'ı 1000 bayt olarak sayar; bu yüzden 20 KB'lık bir hedef hiçbir zaman 20.000 bayttan fazlasını döndürmez. Kalite ayarı bulunan biçimlerde araç önce kaliteyi düşürür, ardından görüntüyü adım adım küçültür ve nihai genişlik ile yüksekliği `resizedTo` içinde bildirir. Hareketli PNG'de (APNG) kalite ayarı yoktur; bu nedenle hedef boyut modu önce daha az kare tutar (toplam süreyi koruyacak şekilde çıkarılan karelerin gecikmelerini tutulan karelere ekler) ve kareleri yalnızca bundan sonra küçültür; GIF'te de kalite ayarı yoktur ve doğrudan küçültülür. En küçük adım bile hedefe ulaşamazsa istek bunu belirten bir mesajla başarısız olur.

Asgari boyut modu bunun tersi yönde çalışır. Bazı yükleme formları çok küçük bir dosyayı reddeder. `mode` değerini `minSize`, `minSizeKb` değerini de alt sınıra ayarlayın: araç, sınırı zaten aşan bir dosyayı korur; sonra kaliteyi yükseltir, ardından boyut sınırları içinde büyütür, en son da bir JPEG'i yorum bölümüyle doldurur. Girdi zaten yeterince büyükse yanıt `minSizeAlreadyAbove`, büyütme yapıldıysa `minSizeUpscaledTo`, dolgu yapıldıysa `minSizePadded` bildirir.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/compress`

Bir görüntü dosyası ve bir JSON `settings` alanı ile çok parçalı form verilerini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| mode | string | Hayır | `"quality"` | Sıkıştırma modu: `quality`, `targetSize` veya `minSize` |
| quality | number | Hayır | `80` | Kalite düzeyi (1-100). Mod `quality` olduğunda kullanılır. |
| targetSizeKb | number | Hayır | - | Kilobayt cinsinden hedef dosya boyutu. Mod `targetSize` olduğunda kullanılır. |
| minSizeKb | number | Hayır | - | Kilobayt cinsinden alt dosya boyutu sınırı (1 KB = 1000 bayt). Mod `minSize` olduğunda zorunludur. |

## Örnek İstek {#example-request}

Kalite 60'a sıkıştır:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

200 KB hedef boyutuna sıkıştır:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Notlar {#notes}

- `quality` modunda, daha düşük değerler daha fazla sıkıştırma bozulmasıyla daha küçük dosyalar üretir. 80 değeri, web kullanımı için iyi bir varsayılandır.
- `targetSize` modunda, motor hedefi aşmadan mümkün olduğunca yaklaşmak için yinelemeli sıkıştırma gerçekleştirir. Kalite ayarı olmayan hareketli PNG (APNG) için önce toplam süreyi değiştirmeden kare sayısını azaltır (çıkarılan gecikmeleri tutulan karelere ekleyerek) ve yalnızca bundan sonra kareleri küçültür; `resizedTo` yalnızca boyutlar küçültüldüğünde bildirilir.
- `minSize` modunda araç, dosyayı en az `minSizeKb` değerine yükseltir. Alt sınırda veya üzerinde olan bir dosya değiştirilmeden döndürülür. Hiçbir ayar alt sınıra ulaşamazsa istek `MIN_SIZE_UNREACHABLE` ile başarısız olur.
- Çıktı biçimi giriş biçimiyle eşleşir. Sıkıştırma, biçimin yerel kodlamasına uygulanır (örn. JPEG dosyaları için JPEG kalitesi, WebP dosyaları için WebP kalitesi).
- Varsayılan kalite (80) kabul edilebilirse, `quality` parametresini tamamen atlayabilirsiniz.
