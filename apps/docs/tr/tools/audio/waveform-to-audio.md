---
description: "Bir dalga formu görselinden ses zarfını yeniden oluştur."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: 456dfcbad6cf
i18n_hash_version: 2
---

# Dalga Formundan Sese {#waveform-to-audio}

Bir dalga formu görselini tekrar sese dönüştür. Sonuç, orijinal kaydı değil görselin genlik zarfını izler. Dalga formu görseli zaman içindeki ses düzeyini saklar, orijinalin fazını ve frekans içeriğini kaybeder; bu araç o zarfın şekillendirdiği yeni bir ton veya gürültü yazar.

## API uç noktası {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Bir görsel dosyası ve JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Gerekli | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| duration | number | Hayır | `5` | Çıktı süresi saniye cinsinden (0.5 ile 120) |
| carrier | string | Hayır | `"tone"` | `tone` veya `noise`; zarfın şekillendirdiği sinyal |
| frequency | number | Hayır | `220` | Ton perdesi Hz cinsinden (40 ile 12000); gürültüde yok sayılır |
| gainDb | number | Hayır | `0` | Kazanç dB cinsinden (-30 ile 24) |
| channelMode | string | Hayır | `"mono"` | `mono` tek dalga formu okur; `stereo` üst üste iki dalga formu okur, üst sol ve alt sağ |

## Örnek istek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Örnek yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Notlar {#notes}

- Araç, taban çizgisini en çok mürekkep içeren satır olarak tahmin eder, görselin her sütunu için bir genlik alır ve bu sütunları çıktı süresine yayar.
- Düz bir arka plan en iyi sonucu verir; arka plan rengi görselin köşelerinden okunur. Okunabilir dalga formu olmayan görsel, sessiz dosya yerine 400 döndürür.
- Çıktı her zaman 44,1 kHz'de 16 bit PCM WAV'dır. Mono tek kanaldır; stereo üst üste iki dalga formu bekler.
- Bu, görselin seslendirilmesidir, geri yükleme değildir. Orijinal sesi gerektiğinde orijinal ses dosyasını kullan.
