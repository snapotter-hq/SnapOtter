---
description: "Bir Word belgesini Markdown'a dönüştürür, görseller media klasöründe kalır."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 78f13d8d95be
i18n_hash_version: 2
---

# Word'den Markdown'a {#word-to-markdown}

Bir Word belgesini (DOCX), wiki'de, dokümantasyon sitesinde veya Git deposunda tutabileceğiniz Markdown'a çevirin.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

`.docx` dosyası içeren multipart form verisini kabul eder.

## Parameters {#parameters}

Bu aracın ayarlanabilir parametresi yok. Bir Word belgesi yükleyin ve Markdown alın.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Ne elde edersiniz {#what-you-get-back}

Görsel içermeyen belge tek bir `.md` dosyası olarak döner. Görsel içeren belge, `<name>.md` ve `media/` klasörünü barındıran bir `.zip` olarak döner. Markdown'daki görsel bağlantıları göreli olduğundan klasörü dosyanın yanında tutun.

Başlıklar, listeler, kalın, italik, bağlantılar, kod blokları ve tablolar Markdown'a aktarılır. Dönüştürme sunucuda Pandoc ile çalışır.

## Notes {#notes}

- Kabul edilen giriş biçimi: `.docx`.
- Bozuk veya okunamayan bir DOCX, boş dosya döndürmek yerine `400` ve `DOCUMENT_UNREADABLE` koduyla reddedilir.
- Geri dönüş için [Markdown'dan Word'e](./markdown-to-docx) `.md` dosyalarını okur.
- [PDF'den Markdown'a](../pdf/pdf-to-markdown) aynı işi PDF'ler için yapar.
