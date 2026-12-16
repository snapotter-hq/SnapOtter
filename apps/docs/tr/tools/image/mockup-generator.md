---
description: "Bir tasarımı perspektif bükmesiyle telefon, dizüstü bilgisayar, poster, kupa veya tişört şablonuna ya da kendi şablon görselinize yerleştirin."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 3e0f84cb550e
i18n_hash_version: 2
---

# Mockup Oluşturucu {#mockup-generator}

Bir tasarımı ürün şablonuna yerleştirin. Tasarım, şablonun ekranına veya baskı alanına perspektif dönüşümüyle bükülür, ardından isteğe bağlı gölge ve arka planla birleştirilir. Yerleşik şablonlar telefonları, tabletleri, dizüstü bilgisayarları, bir monitörü, posterleri, bir kupayı ve bir tişörtü kapsar. Özel mod, kendi şablon görselinizi ve baskı alanının dört köşesini alır.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Bir görsel dosyası (tasarım) ve bir JSON `settings` alanı içeren multipart form verisini kabul eder. Özel modda iki görsel dosyası gönderin: önce tasarım, ardından şablon görseliniz.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| template | dize | Hayır | `"iphone"` | Yerleşik şablon kimliği veya `"custom"` |
| customCorners | dizi | Hayır | %10 içeri kaydırılmış dikdörtgen | Dört `{x, y}` noktası, her biri 0-1, şablon görselinin kesirleri olarak, sol üstten başlayarak saat yönünde. Yalnızca özel mod |
| fit | dize | Hayır | `"cover"` | Tasarımın baskı alanını nasıl doldurduğu: `cover`, `contain` veya `stretch` |
| backgroundType | dize | Hayır | `"transparent"` | `transparent`, `solid`, `linear-gradient`, veya `radial-gradient` |
| backgroundColor | dize | Hayır | `"#f3f4f6"` | Düz arka plan için onaltılık renk |
| gradientStops | dizi | Hayır | mor gradyan | İki veya daha fazla `{color, position}` durağı (konum 0-100) |
| gradientAngle | sayı | Hayır | `135` | Doğrusal gradyan açısı (0-360) |
| padding | tamsayı | Hayır | `0` | Mockup çevresindeki boşluk, piksel cinsinden (0-256) |
| shadowPreset | dize | Hayır | `"none"` | `none`, `subtle`, `medium`, veya `dramatic` |
| outputFormat | dize | Hayır | `"png"` | `png`, `jpeg`, veya `webp` |

Yerleşik şablon kimlikleri: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Özel şablon:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Notlar {#notes}

- `designCorners`, dolgu ve gölge uygulandıktan sonra tasarımın dört köşesinin çıktıdaki piksel konumunu verir (sol üst, sağ üst, sağ alt, sol alt).
- Dört özel köşe bu sırayla dışbükey bir şekil oluşturmalıdır. Kelebek (bow-tie) veya içbükey bir şekil 400 ile reddedilir.
- Kupa ve tişört şablonları hafif gölgelendirmeli düz bir baskı alanı kullanır. Tasarım kupanın eğriliğine sarılmaz.
- `contain` ile bir cihaz ekranının kaplanmayan kısmı siyah kalır, baskı alanının kaplanmayan kısmında ise ürün görünür.
- Çıktı boyutu şablonu (veya şablon görselinizi) artı dolgu ve gölgeyi izler; Resize ile aynı çıktı sınırlarına tabidir.
