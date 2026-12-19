---
description: "Bir PDF'nin gömülü görsellerini özgün çözünürlüklerinde çıkarın."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: 9405edfa12b9
i18n_hash_version: 2
---

# PDF'ten Görsel Çıkar {#extract-pdf-images}

Bir PDF içinde saklanan görsel nesnelerini, yayıncının gömdüğü çözünürlükte ayrı görsel dosyaları olarak çıkarın. Bu, [PDF'ten görsele](/tr/tools/pdf/pdf-to-image) çevirmeden farklıdır: o araç tüm sayfaları seçtiğiniz DPI'da rasterleştirir, bu araç ise orijinal görselleri döndürür ve sayfa düzenini geride bırakır.

## API uç noktası {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Bir PDF dosyası ve isteğe bağlı bir JSON `settings` alanıyla multipart form verisi kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Gerekli | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| pages | string | Hayır | `"all"` | Okunacak sayfalar: `all` veya `1-3, 5, 8-10` gibi bir liste |
| minSize | integer | Hayır | `0` | Bu piksel sayısından dar veya kısa görselleri atlar (0-16383). 0 her boyutu korur |
| format | string | Hayır | `"original"` | `original` PDF içinde saklanan baytları korur. `png` veya `jpg` her görseli yeniden kodlar |

## Örnek istek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Örnek yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Notlar {#notes}

- Bir görsel dosyada genellikle birden çok görsel nesnesidir, çünkü yumuşak maske (saydamlık) ikinci bir nesnedir. Maskeler görselin alfa kanalına birleştirilir, böylece her görünen görsel bir kez çıkar.
- Birden çok sayfaya yerleştirilmiş bir görsel bir kez çıkarılır. `duplicates` atlanan tekrarları sayar.
- `original`, yayıncının baytlarını tek başına kullanılabilir olduğunda korur. CMYK akışları, indeksli renk, yumuşak maskeler ve bir görüntüleyicinin açamadığı akış biçimleri çözülür ve PNG olarak yazılır.
- Birden fazla görsel çıkarıldığında çıktı bir ZIP dosyasıdır. Tek görsel o görsel dosyası olarak döner.
- Her görsel 100 megapiksel ile sınırlıdır ve bir çalıştırma 1000 görselde veya 512 MB görsel verisinde durur.
- Bu araç sunucu imajında PyMuPDF gerektirir. Resmi imajda bulunur ve özel bir derleme onu dışarıda bıraktığında API `503 ENGINE_UNAVAILABLE` yanıtını verir.
