---
description: "Demucs ile bir şarkıyı vokal, davul, bas ve diğer stem'lere ayırın; ayrı dosyalar olarak ZIP içinde."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: b8148cc90045
i18n_hash_version: 2
---

# Stem Ayırma {#stem-separation}

Bir şarkıyı yeniden miksleyebileceğiniz, örnekleyebileceğiniz veya üzerine şarkı söyleyebileceğiniz stem'lere ayırın. İki stem modu vokali ve geri kalan her şeyi verir (bir akapella ve bir enstrümantal). Dört stem modu davul, bas, diğer ve vokal stem'lerini verir. Ayırma işlemi sunucunuzda Demucs ile çalışır, bu yüzden parça ağınızdan hiç çıkmaz.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Bir ses dosyası ve isteğe bağlı bir `settings` JSON dizesi içeren multipart form verisi kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| mode | string | Hayır | `"two-stem"` | `two-stem` `vocals` ve `accompaniment` döndürür. `four-stem` `drums`, `bass`, `other` ve `vocals` döndürür. |
| model | string | Hayır | `"htdemucs"` | `htdemucs` standart modeldir. `htdemucs_ft` ince ayarlı dört model çalıştırır, yaklaşık dört kat uzun sürer ve biraz daha temiz ayırır. |
| outputFormat | string | Hayır | `"mp3"` | Her stem'in formatı: `mp3` (320 kbps), `wav` (16 bit) veya `flac` (16 bit). |

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Örnek Yanıt {#example-response}

Bu asenkron bir araçtır. API hemen `202 Accepted` döndürür:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

İlerlemeyi `GET /api/v1/jobs/{jobId}/progress` adresinde SSE üzerinden izleyin. İş tamamlandığında, SSE akışı nihai sonucu bir `downloadUrl` ile birlikte teslim eder. İndirilen dosya, `<file>_stems.zip` adlı ve her stem için bir dosya içeren bir ZIP'tir, örneğin `song_vocals.wav` ve `song_drums.wav`. İş sonucu stem adlarını `resultPayload.stems` içinde listeler.

## Notlar {#notes}

- **stem-separation** özellik paketinin kurulu olmasını gerektirir. Paket kullanılabilir değilse `409` koduyla `FEATURE_NOT_INSTALLED`, eksik `feature`, `featureName` ve `estimatedSize` döndürür. Paket yaklaşık 2-3 GB'tır ve iki model ağırlığını da içerir, bu yüzden istek sırasında hiçbir şey indirilmez.
- Ayırma CPU'da yavaştır: şarkı süresinin birkaç katını bekleyin, `htdemucs_ft` ile bunun yaklaşık dört katını. NVIDIA GPU işlemi büyük ölçüde hızlandırır.
- Sunucunun çözebildiği her girdi çalışır. Ayrıştırmanın kendisi 44,1 kHz stereo olarak çalışır, bu yüzden mono bir kaynak her stem için iki özdeş kanal verir. Ardından her stem, kaynağın örnekleme hızına geri yeniden örneklenir (MP3 stem'leri en fazla 48 kHz olur).
- `STEM_MAX_DURATION_S` değerinden (varsayılan 20 dakika) uzun parçalar `400` alır, çünkü model tüm parçayı bellekte birkaç kez tutar. Bu değeri yalnızca kapsayıcıda yeterli bellek varsa yükseltin ya da sınırı kaldırmak için 0 yapın.
- Bir stem diğer enstrümanlardan hafif izler taşıyabilir. Bu modelin çalışma biçimidir, dosyadaki bir hata değildir.
- Stem ayırma her zaman yerel yapay zeka yardımcı sürecinde çalışır ve uzak bir yapay zeka çalışanına devredilmez.
