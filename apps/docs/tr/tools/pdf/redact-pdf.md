---
description: "Bir PDF'ten metni veya çizdiğiniz herhangi bir alanı kalıcı olarak kaldırın (doğrulanmış gerçek redaksiyon)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: f300c02affa2
i18n_hash_version: 2
---

# PDF Redaksiyonu {#redact-pdf}

Doğrulanmış gerçek redaksiyon kullanarak belirtilen metni veya işaretlediğiniz herhangi bir sayfa bölgesini bir PDF'ten kalıcı olarak kaldırın. Redaksiyonu yapılan içerik, yalnızca siyah bir kutuyla örtülmek yerine dosyadan tamamen kaldırılır.

Uygulamada, sayfaları açmak ve kaldırılması gereken her şeyin üzerine kutular sürüklemek için **Draw areas** düğmesine tıklayın: metin, görseller, taranmış içerik, imzalar. Bir kutuyu taşımak için sürükleyin, yeniden boyutlandırmak için köşesinden sürükleyin. İşaretlenen alanlar aynı anda tek bir dosya için geçerlidir.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Bir PDF dosyası ve bir JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| terms | string[] | `terms` veya `areas`'dan biri | `[]` | Redaksiyonu yapılacak metin dizeleri (en fazla 50 terim, her biri en fazla 200 karakter) |
| areas | object[] | `terms` veya `areas`'dan biri | `[]` | Redaksiyonu yapılacak bölgeler, en fazla 200. Her biri `{page, x, y, w, h}` biçimindedir: `page` 0'dan başlar, `x`, `y`, `w`, `h` ise sayfanın görüntülendiği haliyle kesirleridir (başlangıç sol üstte, sayfa döndürme ve kırpma kutusu uygulanmış) |
| fill | string | Hayır | `"black"` | Geride kalan kutunun rengi: `black` veya `white` |
| caseSensitive | boolean | Hayır | `false` | Eşleştirmenin büyük/küçük harfe duyarlı olup olmadığı |

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Bir bölgeyi konumuna göre karartın (burada 1. sayfanın üst kısmına yakın bir kutu):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notlar {#notes}

- Kabul edilen girdi biçimi: `.pdf`.
- Bu, sonucu doğrudan döndüren hızlı (eşzamanlı) bir araçtır.
- Bu, gerçek redaksiyon gerçekleştirir: eşleşen metin görsel olarak yalnızca gizlenmek yerine PDF içerik akışından kaldırılır.
- Yanıttaki `found` alanı kaç terim geçişinin redaksiyonunun yapıldığını, `areas` ise kaç bölgenin uygulandığını gösterir.
- Bir bölgenin altındaki metin ve görseller kaldırılır: alandaki metin sayfadan silinir ve oradaki görsel pikselleri boşaltılır. Sonuç yeniden açılıp kontrol edilir ve bir bölgedeki herhangi bir metin hâlâ çıkarılabiliyorsa istek başarısız olur.
- Tek bir istekte en fazla 50 terimin ve 200 alanın redaksiyonunu yapabilirsiniz. Bir istekte ikisinden en az biri gerekir.
