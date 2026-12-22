---
description: "Ses yüksekliğini akış ve podcast'ler için -16 LUFS değerine eşitleyin (EBU R128 ses yüksekliği ölçümü)."
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: 49b01fbde91b
---

# Ses Normalleştir {#normalize-audio}

EBU R128 normalleştirmesini kullanarak ses yüksekliğini, akış ve podcast'ler için bir hedef olan -16 LUFS değerine eşitleyin.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

Bir ses dosyası ve bir JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

Bu aracın yapılandırılabilir parametresi yoktur. -16 LUFS değerinde EBU R128 ses yüksekliği normalleştirmesini otomatik olarak uygular.

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## Notlar {#notes}

- EBU R128 ses yüksekliği ölçümünü kullanır ve akış ile podcast'ler için -16 LUFS'i hedefler.
- Tutarlı ses yüksekliğinin önemli olduğu podcast'ler, sesli kitaplar ve diğer akış içerikleri için idealdir.
- Kaynak örnekleme hızı çıktıda korunur.
- Çıktı genellikle girdi konteynerini korur. AAC girdisi M4A olarak yazılır ve desteklenmeyen yalnızca-çözümleme (decode-only) girdileri MP3'e geri döner.
