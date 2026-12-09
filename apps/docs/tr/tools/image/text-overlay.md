---
description: "Gölge düşürme ve arka plan kutularıyla stilize metin katmanları ekleyin."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 6a9495948a24
i18n_hash_version: 2
---

# Metin Katmanı {#text-overlay}

Görüntülere isteğe bağlı gölge düşürme ve yarı saydam arka plan kutusuyla stilize metin ekleyin. Fotoğraflarda başlıklar, altyazılar veya açıklamalar için uygundur.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Bir görüntü dosyası ve bir JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| text | string | Evet | - | Katman metni. Sabit bir uzunluk sınırı yoktur; ayarlar yükünün boyutu sınırdır. |
| fontSize | number | Hayır | `48` | Piksel cinsinden yazı tipi boyutu (8 ile 200 arası) |
| color | string | Hayır | `"#FFFFFF"` | Hex biçiminde metin rengi (`#RRGGBB`) |
| position | string | Hayır | `"bottom"` | Yerleşim: `top`, `center`, `bottom` veya metni `x` ve `y` konumuna yerleştirmek için `custom` |
| x | number | Hayır | `50` | Metin bloğunun yatay merkezi, görüntü genişliğinin yüzdesi olarak (0 ile 100 arası). Yalnızca `position` `custom` olduğunda kullanılır |
| y | number | Hayır | `50` | Metin bloğunun dikey merkezi, görüntü yüksekliğinin yüzdesi olarak (0 ile 100 arası). Yalnızca `position` `custom` olduğunda kullanılır |
| wrap | boolean | Hayır | `true` | Uzun metni birkaç satıra sar |
| maxWidth | number | Hayır | `90` | Sarılmış bir satırın en geniş olabileceği değer, görüntü genişliğinin yüzdesi olarak (10 ile 100 arası) |
| backgroundBox | boolean | Hayır | `false` | Metnin arkasında yarı saydam arka plan dikdörtgeni göster |
| backgroundColor | string | Hayır | `"#000000"` | Hex biçiminde arka plan kutusu rengi (`#RRGGBB`) |
| shadow | boolean | Hayır | `true` | Metnin arkasına gölge düşürme uygula |

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Özel konumda, görüntü genişliğinin yarısına sarılmış:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Arka plan kutusuyla:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Notlar {#notes}

- `top`, `center` veya `bottom` ile metin yatay olarak ortalanır. `top` ve `bottom`, kenardan yazı tipi boyutuna eşit bir boşluk bırakır.
- `custom` ile blok `x` ve `y` etrafında ortalanır ve sığıyorsa görüntünün içinde tutulur.
- Sarılmış satırlar ortalanır. `maxWidth` değerinden geniş tek bir sözcük karakterler arasından bölünür.
- Gölge düşürme, %70 siyah opaklıkta 3px bulanıklıkla 2px kaydırma kullanır.
- Arka plan kutusu %70 opaklıkta tüm görüntü genişliğini kaplar ve metin bloğunu, alt ve üstte yazı tipi boyutunun 0,4 katı dolguyla birlikte içine alır.
- Metin, sunucunun varsayılan sans-serif yazı tipiyle render edilir.
- Animasyonlu GIF ve WebP girdilerinde metin her kareye eklenir.
- Herhangi bir kenarda 32767 pikselden büyük render edilecek metin 400 ile reddedilir. Daha küçük bir yazı tipi boyutu veya daha kısa bir metin kullanın.
- Çıktı biçimi giriş biçimiyle eşleşir. HEIC, RAW, PSD ve SVG girdileri işlenmeden önce otomatik olarak çözülür.
