---
description: "Yerel bir BLIP modeliyle görsel için tek cümlelik alt metin oluşturun."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 2379a71dc39d
i18n_hash_version: 2
---

# Yapay zekâ alt metni {#ai-alt-text}

Görseli `alt` özniteliğine yapıştırabileceğiniz tek cümleyle açıklayın. Başlık, sunucunuzda yerel bir Salesforce BLIP modeliyle çalışır; görsel ağınızdan çıkmaz.

## API uç noktası {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Bir görsel ve isteğe bağlı `settings` JSON dizesi içeren multipart form verisi kabul eder.

## Parametreler {#parameters}

| Ayar | Değerler | Varsayılan | Etki |
|------|----------|------------|------|
| `length` | `short`, `medium`, `detailed` | `short` | Metni yaklaşık 80, 140 veya 220 karakterle sınırlar. |
| `style` | `neutral`, `descriptive` | `neutral` | Nötr sade bir açıklama verir. Betimleyici daha zengin bir sahne ister. |

## Örnek istek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Ne alırsınız {#what-you-get-back}

Sonuç, başlığı taşıyan düz metin bir `.txt` dosyasıdır. İş sonucu ayrıca `caption`, `length`, `style` ve `truncated` alanlarını içerir.

## Notlar {#notes}

- Başlıklar bir model tarafından üretilir. Yayımlamadan önce metni gözden geçirip düzenleyin.
- `blip-image-captioning` özellik paketini gerektirir. Yoksa rota `409 FEATURE_NOT_INSTALLED` döndürür.
- İlk istek modeli yükler ve daha uzun sürebilir.
- Hareketli görseller ilk karelerinden tanımlanır.
