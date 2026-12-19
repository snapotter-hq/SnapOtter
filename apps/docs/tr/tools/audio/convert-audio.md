---
description: "Sesi MP3, WAV, OGG, FLAC ve M4A formatları arasında veya hedef dosya boyutuna dönüştürün."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 31913a0a2228
i18n_hash_version: 2
---

# Convert Audio {#convert-audio}

Ses dosyalarını MP3, WAV, OGG, FLAC ve M4A dahil yaygın formatlar arasında, yapılandırılabilir çıktı bit hızı ve örnekleme hızıyla dönüştürün veya sonuç bir yükleme sınırına sığsın diye hedef dosya boyutuna sıkıştırın.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Bir ses dosyası ve bir JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| format | string | Hayır | `"mp3"` | Çıktı formatı: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | Hayır | `"bitrate"` | Dönüştürme modu: `bitrate` veya `targetSize` |
| bitrateKbps | integer | Hayır | `192` | kbps cinsinden çıktı bit hızı (32 ile 320 arası). Mod `bitrate` olduğunda kullanılır |
| targetSizeKb | number | Hayır | - | KB cinsinden hedef dosya boyutu (1 KB = 1000 bayt). Mod `targetSize` olduğunda gerekli. Yalnızca `mp3` ve `m4a` bunu karşılayabilir |
| sampleRate | integer | Hayır | kaynak hızı | Hz cinsinden çıktı örnekleme hızı: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` veya `96000`. 96000, mp3 dışındaki formatlarda kullanılabilir; mp3 en fazla 48000 destekler. Kaynak hızını korumak için atlayın |

## Örnek İstek {#example-request}

192 kbps MP3'e dönüştür:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

5 MB hedefine sıkıştır:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Notlar {#notes}

- Desteklenen girdi formatları arasında MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF ve OPUS bulunur.
- Bit hızı yalnızca kayıplı formatlar (MP3, OGG, M4A) için geçerlidir. WAV ve FLAC gibi kayıpsız formatlar bu ayarı yok sayar.
- MP3 çıktısı 48000 Hz'e kadar örnekleme hızlarını destekler. 96000 Hz seçeneği yalnızca WAV, OGG, FLAC ve M4A için geçerlidir.
- MP3 bit hızı örnekleme hızına göre sınırlıdır: 8000 Hz'de en fazla 64 kbps, 16000 veya 22050 Hz'de ise en fazla 160 kbps. Sınırın üzerindeki istekler sessizce düşürülmek yerine reddedilir.
- Çıktı dosya adı, orijinal adı yeni uzantıyla korur.
- `targetSize` modunda araç, hedeften ve algılanan ses süresinden sabit bir bit hızı hesaplar; böylece çıktı hedefte veya altında kalır. İş sonucu `targetKb`, `targetMet: true` ve seçilen `bitrateKbps` değerlerini ekler.
- Hedef mod `mp3` veya `m4a` çıktısı gerektirir: bunlar boyutu bit hızını izleyen sabit bit hızlı kodlayıcılardır. `wav`, `flac` ve `ogg` `AUDIO_TARGET_FORMAT_UNSUPPORTED` ile reddedilir.
- Hedef mod hiçbir zaman 32 kbps'nin altına inmez. Bu alt sınırda klip için fazla küçük olan hedef `AUDIO_TARGET_UNREACHABLE` ile reddedilir ve mesaj sesin ulaşabileceği en küçük boyutu belirtir. Süre algılanamazsa istek `AUDIO_DURATION_UNKNOWN` ile başarısız olur.
- MP3 hedef modunda, hesaplanan bit hızı düşük çıktı örnekleme hızlarında biçimin üst sınırına düşürülür (8000 Hz'de 64 kbps, 16000 veya 22050 Hz'de 160 kbps). Dosya bu durumda yalnızca küçülür.
