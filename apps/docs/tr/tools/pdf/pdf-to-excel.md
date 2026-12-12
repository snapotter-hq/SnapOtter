---
description: "PDF'deki tabloları bir Excel çalışma kitabına veya CSV dosyalarına aktarın."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 6a777b964f56
i18n_hash_version: 2
---

# PDF'den Excel'e {#pdf-to-excel}

Bir PDF'deki tabloları elektronik tabloya taşıyın. Varsayılan olarak bulunan her tablo, `.xlsx` çalışma kitabında geldiği sayfanın adını taşıyan ayrı bir sayfa olur (örneğin `Page 3 Table 1`).

## API uç noktası {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Bir PDF dosyası ve JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Varsayılan | Açıklama |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` yalnızca bulunan tabloları çıkarır. `text` sayfa başına bir sayfa ve metin satırı başına bir satır yazar. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` tablo veya sayfa başına bir sayfa içeren tek bir çalışma kitabı döndürür. `csv` tek sayfa olduğunda tek bir `.csv`, aksi halde sayfa başına bir dosya içeren `.zip` döndürür. |
| `pages` | string | tüm sayfalar | Okunacak sayfalar, diğer sayfa araçlarındaki sözdizimiyle: `1-3, 5, 8-10`. `z` son sayfadır. |

## Örnek istek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Örnek yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## Notlar {#notes}

- Kabul edilen giriş biçimi: `.pdf`.
- Bu uzun süren bir araçtır: tek dosya `202` ve bir `jobId` döndürür, ilerleme `/api/v1/jobs/{jobId}/progress` adresinden akar.
- Tablo algılama, PDF'in hücrelerin çevresine çizdiği çizgileri okur. Yalnızca boşlukla ayrılan bir tablo, hücreleri birleşmiş veya bölünmüş olarak dönebilir ya da hiç dönmeyebilir; `text` modu bu sayfalar için dürüst bir geri dönüştür. OCR bu aracın parçası değildir, bu yüzden taranmış bir sayfa önce [PDF OCR](./ocr-pdf) aracından geçmelidir.
- Hücreler metin olarak yazılır, böylece baştaki sıfırlar ve uzun hesap numaraları korunur. Dosya açıldıktan sonra Excel sayı gibi görünen hücreleri dönüştürmeyi önerebilir.
- `csv` çıktısında `=`, `+`, `-` veya `@` ile başlayan bir hücrenin başına kesme işareti eklenir; böylece Excel ve LibreOffice onu formül olarak çalıştırmak yerine metin olarak gösterir. `-3` gibi düz sayılar olduğu gibi bırakılır. `xlsx` çıktısı her hücreyi zaten metin olarak saklar.
- Yalnızca metin katmanı ve bulunan tablosu olan sayfalar sayfa olur. Her sayfa taranmışsa istek, OCR öneren bir `NO_TEXT_LAYER` 422 ile başarısız olur; sayfalarda metin varsa ama çizgili tablo yoksa `text` modunu adlandıran bir 422 ile başarısız olur. Karışık bir belgede atlanan sayfalar `scannedPages` alanında sayılır.
- Yanıtın `sheets`, `tables` ve `pages` alanları ne kadarının çıkarıldığını söyler.
