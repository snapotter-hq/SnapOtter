---
description: "Bir fotoğraftaki sayfa kenarını bulun, perspektifi düzeltin ve sayfayı düz bir tarama olarak kaydedin."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: 055c2b463d9f
i18n_hash_version: 2
---

# Belge Tara {#document-scanner}

Bir sayfanın telefonla çekilmiş fotoğrafını düz bir taramaya dönüştürün. Araç sayfa kenarını bulur, perspektifi kaldırır ve sayfayı dik bir dikdörtgen olarak döndürür. Dört sayfa köşesini kendiniz de ayarlayabilirsiniz.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Bir görüntü dosyası ve bir JSON `settings` alanı ile çok parçalı form verilerini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| corners | array | Hayır | - | Dört sayfa köşesi. Her köşe, 0 ile 100 arasında değerler içeren bir `{ "x": number, "y": number }` nesnesidir; değerler çerçevenin yüzdesidir. `corners` ayarlamadığınızda araç sayfa kenarını kendisi bulur |
| mode | string | Hayır | `"color"` | Çıktı renkleri: `color`, `grayscale` veya `black-white` |
| maxDimension | integer | Hayır | `2400` | Taramanın en uzun kenarı, piksel cinsinden (400-6000). Daha küçük bir sayfa kendi boyutunu korur |

### Modlar {#modes}

| Mod | Sonuç |
|------|--------|
| `color` | Fotoğrafın renklerini korur |
| `grayscale` | Sayfayı gri tonlarına dönüştürür |
| `black-white` | Her pikseli siyah veya beyaza dönüştürür. Araç eşik noktasını sayfadan hesaplar, bu nedenle metin gri veya sarı bir arka planda da net kalır |

## Örnek İstek {#example-request}

Sayfa kenarını otomatik olarak bulun:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Sayfa köşelerini çerçevenin yüzdesi olarak kendiniz ayarlayın:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` ve `height`, taramanın piksel cinsinden boyutlarıdır.
- `detected` değeri, araç sayfa kenarını bulduğunda `true` olur. Araç bir sayfa kenarı bulamadığında `false` olur; `corners` ayarladığınızda da durum aynıdır.
- `corners`, aracın kullandığı köşelerdir ve sol üst, sağ üst, sağ alt, sol alt sırasındadır. Değerler yüzde değil, çerçevenin 0 ile 1 arasındaki kesirleridir. Bunları yeniden `corners` ayarı olarak kullanmak için her değeri 100 ile çarpın.

## Notlar {#notes}

- Otomatik algılama, sayfa farklı parlaklıkta düz bir arka planın önündeyken en iyi sonucu verir; örneğin koyu renkli bir masa üzerindeki beyaz bir sayfa.
- Araç bir sayfa kenarı bulamadığında tüm çerçeveyi kullanır. İstek başarısız olmaz ve `detected` değeri `false` olur. Daha iyi bir sonuç almak için `corners` değerini kendiniz ayarlayın.
- Dört köşeyi herhangi bir sırada verebilirsiniz. Araç bunları sol üst, sağ üst, sağ alt, sol alt sırasına koyar.
- Dört köşe farklı noktalar olmalı ve dışbükey bir şekil oluşturmalıdır. Her kenar çerçevenin en az %2'si kadar olmalı ve şekil çerçevenin en az %2'sini kaplamalıdır. Aksi takdirde istek `400` hatasıyla başarısız olur.
- Çıktı boyutu, fotoğraftaki sayfa kenarlarından belirlenir. Araç, taramayı en uzun kenarı `maxDimension` değerini aşmayana kadar küçültür. Araç bir taramayı büyütmez.
- Taramada [`MAX_RESIZE_OUTPUT_PIXELS`](/tr/guide/configuration#env-max-resize-output-pixels) değerinden fazla piksel varsa istek `400` hatasıyla başarısız olur.
- EXIF yönlendirmesi algılamadan önce uygulanır, bu nedenle köşe değerleri dik konumdaki fotoğrafa göredir.
- Saydam alanlar beyaz olur. Çıktı biçimi giriş biçimiyle aynıdır.
