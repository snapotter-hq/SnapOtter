---
description: "İmzayı mürekkebine kadar kırpın, tam piksel kutusunu ayarlayın ve KB sınırının altında tutun."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 7e076a55fd91
i18n_hash_version: 2
---

# Formlar için İmza {#signature-for-forms}

Bir imzanın fotoğrafını veya taramasını, çevrimiçi bir form için temiz ve doğru boyutlu bir görüntüye dönüştürün. Araç taramayı eşikleyerek mürekkep ve kâğıda ayırır, boş kenar boşluğunu kırpar, mürekkebi seçtiğiniz kutunun içine sığdırır ve sonucu bir boyut sınırının altına sıkıştırır.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Bir görüntü dosyası ve bir JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| width | integer | Hayır | `140` | İmza kutusunun piksel cinsinden genişliği |
| height | integer | Hayır | `60` | İmza kutusunun piksel cinsinden yüksekliği |
| background | string | Hayır | `"white"` | `white` opak beyaz arka planı korur; `transparent` yalnızca mürekkebi korur ve PNG çıktısını zorunlu kılar |
| format | string | Hayır | `"png"` | `png` veya `jpeg`. Saydam arka plan her zaman PNG döndürür |
| maxSizeKb | number | Hayır | `10` | Aracın döndürebileceği en büyük dosya boyutu, KB cinsinden (1 KB = 1000 bayt), en fazla 10240 |
| threshold | integer | Hayır | `180` | 1 ile 254 arasında kesme noktası. Bundan koyu pikseller mürekkep sayılır |

### Aracın Yaptığı İşlemler {#what-the-tool-does}

- Saydamlığı beyaz üzerine düzleştirir, görüntüyü gri tonlamaya çevirir ve `threshold` değerinde eşikler.
- Mürekkep kutusunu bulur ve çevresindeki kâğıdı kırpar.
- Kırpılmış mürekkebi germeden `width` x `height` kutusunun içine sığdırır, böylece en boy oranı korunur. Kutunun geri kalanı beyaz veya saydam kalır.
- Kutuyu küçültmeden sonucu `maxSizeKb` altında sıkıştırır.

## Örnek İstek {#example-request}

140 x 60 kutusunda, 10 KB altında saydam bir PNG:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo`, mürekkep kutusunu çıktıya sığdırılmadan önceki haliyle bildirir.
- `formatChanged`, bir JPEG isteği saydam arka plan yüzünden PNG'ye çevrildiğinde `true` olur.

## Notlar {#notes}

- `threshold` değerinde hiçbir piksel yeterince koyu değilse istek `NO_SIGNATURE_INK` ile başarısız olur. Eşiği yükseltin veya daha koyu bir tarama yükleyin.
- Kutu küçültülmeden `maxSizeKb` altına indirilemiyorsa istek `TARGET_SIZE_UNREACHABLE` ile başarısız olur. `maxSizeKb` değerini yükseltin veya daha küçük bir kutu kullanın.
- `background: "transparent"` ile gelen bir `jpeg` isteği PNG döndürür ve `formatChanged` değerini `true` yapar.
