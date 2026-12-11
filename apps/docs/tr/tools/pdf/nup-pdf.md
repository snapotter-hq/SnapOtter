---
description: "Yaprak başına birden fazla PDF sayfasını düzenleyin (2'li, 4'lü vb.)."
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: 410dccad4b7b
i18n_hash_version: 2
---

# Yaprak Başına Sayfa (N-up) {#n-up-pdf}

Yazdırırken kâğıttan tasarruf etmek için yaprak başına birden fazla sayfayı, örneğin 2'li veya 4'lü düzenlerde yerleştirin.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

Bir PDF dosyası ve bir JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| perSheet | integer | Hayır | `2` | Yaprak başına sayfa: `2`, `3`, `4`, `8`, `9`, `12` veya `16` |
| border | boolean | Hayır | `true` | Her sayfanın çevresine kenarlık çizer. Sayfalar arasındaki çizgiler olmadan yazdırmak için `false` olarak ayarlayın |
| margin | number | Hayır | `0` | Yerleştirilen her sayfanın çevresindeki boşluk, punto cinsinden (0-72). `0` varsayılan düzeni korur |

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Notlar {#notes}

- Sayfalar okuma sırasına göre düzenlenir (soldan sağa, yukarıdan aşağıya).
- Çıktı sayfa boyutu orijinalle eşleşir; her bir sayfa ızgaraya sığacak şekilde küçültülür.
- `perSheet: 4` ile 20 sayfalık bir belge 5 sayfalık bir çıktı üretir.
- Yerleştirilen her sayfanın çevresindeki çerçeveyi kaldırmak için `"border": false` olarak ayarlayın.
- `margin`, yaprak üzerindeki her sayfanın çevresine punto cinsinden boşluk ekler. Bir punto 1/72 inçtir, bu yüzden `18` çeyrek inçlik bir aralık bırakır. Değer en fazla 72 puntoyla sınırlıdır.
