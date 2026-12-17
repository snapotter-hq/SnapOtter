---
description: "Real-ESRGAN ile bir videoyu kare kare 2 veya 4 kat büyütür, özgün sesi korur."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: de0253ba1faa
i18n_hash_version: 2
---

# Videoyu Büyüt {#upscale-video}

Bir videoyu 2 veya 4 kat büyütür. Her kare, [Görüntü Büyütme](/tr/tools/image/upscale) görüntü aracıyla aynı Real-ESRGAN modelinden geçer ve video özgün kare hızıyla, özgün ses kopyalanarak yeniden oluşturulur. GPU gerekir.

## Gereksinimler {#requirements}

- Ayarlar > AI Özellikleri bölümünden kurulan Büyütme ve İyileştirme özelliği.
- AI yan hizmetinin kullanabileceği bir NVIDIA GPU. Yalnızca CPU olan bir sunucuda araç, klip başına saatler sürecek bir işe başlamak yerine başlamayı reddeder (HTTP 400). Web sayfası bunu siz yüklemeden önce belirtir. Görüntü Büyütme aracı CPU üzerinde yine çalışır.
- Video büyütme her zaman sunucunun kendi yan hizmetinde çalışır, hiçbir zaman [uzak bir AI çalışanında](/tr/guide/configuration) çalışmaz.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Bir video dosyası ve JSON `settings` alanıyla multipart form verisi kabul eder.

## Parameters {#parameters}

| Parametre | Tür | Gerekli | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| scale | number | Hayır | `2` | Büyütme faktörü: `2` veya `4` |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Sınırlar {#limits}

Her sınır bir ortam değişkenidir ve `0` değeri o sınırı kapatır.

| Değişken | Varsayılan | Sınırladığı şey |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Saniye cinsinden klip uzunluğu |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Çözüldükten sonra toplam kare sayısı |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Her çıktı karesinin genişlik çarpı yüksekliği (yaklaşık 4K) |

Sınırı aşan bir klip, iş başlamadan önce 400 yanıtı alır. İş çalışırken kareler diskte PNG dosyaları olarak durur, bu yüzden bu değerleri geçici dizinin boş disk alanını göz önünde tutarak yükseltin. `MAX_VIDEO_DURATION_S` ve iş zaman aşımı bunların üstüne yine geçerlidir.

## Notlar {#notes}

- Çıktı, kaynağın kapsayıcısını ve kare hızını korur. Tüm ses akışları yeniden kodlanmadan kopyalanır, bu yüzden senkron kaymaz. Altyazı ve veri akışları aktarılmaz.
- Çıktı 8 bit H.264'tür (veya kapsayıcının yerel kodeği). HDR ve 10 bit kaynaklar 8 bit SDR olarak çıkar.
- İlerleme kare başına bildirilir. Model klip başına bir kez yüklenir ve sıcak bir yan hizmet onu sonraki klip için yüklü tutar.
- Okunabilir kare hızı olmayan bir kaynak 400 döner.
