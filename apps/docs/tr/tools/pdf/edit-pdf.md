---
description: "Bir PDF'yi tarayıcıda veya API üzerinden düzenleyin: metni değiştirin, not düşün, form doldurun, imzalayın, karartın ve sayfaları yeniden düzenleyin."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: a41161029d69
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Tam bir PDF düzenleyici. Web uygulamasında `/pdf-editor` adresinde açılır ve mevcut metni düzenlemeyi, metin ve görüntü eklemeyi, ek açıklamaları ve yorumları, form doldurmayı ve form oluşturmayı, görsel ve sertifika imzalarını, karartmayı, sayfa yönetimini, yer imlerini, meta verileri, üst bilgileri, alt bilgileri, Bates numaralarını, filigranları, dışa aktarma seçeneklerini ve iki PDF'yi karşılaştırmayı kapsar. Tüm özellikler, klavye kısayolları ve sınırlar için [PDF Editor kılavuzuna](/tr/guide/pdf-editor) bakın.

Her kayıt, sunucuda bir düzenleme belgesinden oluşturulur; bu yüzden indirilen PDF asla tarayıcıdan gelmez.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Multipart form verisi kabul eder. Bu özel bir rotadır: düzenlemeler, standart `settings` alanı yerine bir `ops` JSON alanında gönderilir.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|-----|---------|------------|----------|
| ops | JSON dizesi veya dosya parçası | Evet | - | Düzenleme belgesi (sürüm 1). 1 MB'ı aşıyorsa bir dosya parçası olarak gönderin |
| sessionId | string | `sessionId` veya `file` değerlerinden biri | - | `POST /api/v1/tools/pdf/edit-pdf/session` ile oluşturulmuş bir düzenleyici oturumu |
| file | file | `sessionId` veya `file` değerlerinden biri | - | Oturumsuz tek seferlik bir düzenleme için bir PDF. Eklenen görüntü, PDF veya sertifika gerektiren düzenlemeler bir oturum gerektirir |
| password | string | Hayır | - | Şifreli bir `file` dosyasının açma parolası |
| clientJobId | string | Hayır | - | SSE ile ilerleme takibi için isteğe bağlı kimlik |
| fileId | string | Hayır | - | Düzenlenen sonucun kaydedileceği isteğe bağlı dosya kitaplığı kimliği |
| saveMode | string | Hayır | - | `fileId` ile kullanılan `new` veya `overwrite` |

Oturum rotaları, tam düzenleme belgesi şeması ve bir örnek [REST API başvurusundadır](/tr/api/rest#pdf-editor).

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

Eşzamanlı bekleme penceresi içinde bitemeyen bir kayıt, bir `jobId` ve `progressUrl` ile birlikte `202` döndürür. `/api/v1/jobs/<jobId>/progress` adresine bağlanın ve aynı alanları tamamlanma sonucundan okuyun.

## Notlar {#notes}

- Kabul edilen girdi biçimi: `.pdf`.
- `warnings`, kaydın tam olarak yapamadığı şeyleri listeler; örneğin bir yazı tipi yedeği veya düzenlemelerin geçersiz kıldığı mevcut bir dijital imza. Her birinin bir `code`, ilgili `objectId` ve bir iletisi vardır.
- Sınırlar (sayfalar, nesneler, düzenleme belgesi boyutu, eklenen dosyalar, açık oturumlar) [Yapılandırma](/tr/guide/configuration#processing-limits) sayfasındaki `PDF_EDITOR_*` değişkenlerinden gelir.
