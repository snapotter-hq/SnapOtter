---
description: "Görselleri piksel, yüzde, seçilen DPI'da fiziksel boyut veya sığdırma modlarıyla yeniden boyutlandırın."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 7aeeba1fc264
i18n_hash_version: 2
---

# Görüntü Boyutlandır {#resize}

Görselleri tam piksel boyutları, seçilen DPI'da santimetre, milimetre veya inç cinsinden fiziksel bir boyut, bir yüzde ölçek katsayısı veya görselin hedef boyutlara nasıl uyum sağlayacağını denetleyen bir sığdırma modu belirterek yeniden boyutlandırın.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/resize`

Bir görsel dosyası ve bir JSON `settings` alanı içeren çok parçalı form verisi kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| width | number | Hayır | - | `unit` `px` olduğunda piksel cinsinden hedef genişlik (en fazla 16383), aksi halde seçilen birimde fiziksel boyut |
| height | number | Hayır | - | `unit` `px` olduğunda piksel cinsinden hedef yükseklik (en fazla 16383), aksi halde seçilen birimde fiziksel boyut |
| unit | string | Hayır | `"px"` | `width` ve `height` için birim: `px`, `cm`, `mm` veya `in`. Fiziksel birimler `dpi` değerinde piksele dönüştürülür ve `percentage` veya `preset` ile birleştirilemez |
| dpi | integer | Hayır | `300` | Fiziksel birimleri dönüştürmek için kullanılan ve çıktıya yazılan baskı çözünürlüğü, 1 ile 2400 arası |
| fit | string | Hayır | `"contain"` | Görselin boyutlara nasıl sığdığı: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Hayır | `false` | Görsel hedeften küçükse büyütmeyi önle |
| percentage | number | Hayır | - | Yüzdeye göre ölçekle (örn. yarı boyut için 50) |
| preset | string | Hayır | - | Aşağıdaki listeden sosyal medya tuval kimliği. Genişliği ve yüksekliği ayarlar, `fit` için varsayılanı `cover` yapar. |
| background | string | Hayır | - | `fit: "contain"` için altı haneli hex dolgu rengi (örn. `"#ffffff"`). Belirtilmezse alfa destekli biçimler saydam kalır ve JPEG siyahla doldurulur. |

`width`, `height`, `percentage` veya `preset` değerlerinden en az biri sağlanmalıdır. Ön ayar boyutu belirler, bu yüzden `width`, `height` veya `percentage` ile birlikte gönderilemez.

### Sığdırma Modları {#fit-modes}

- **contain** - En boy oranını koruyarak boyutlara sığacak şekilde yeniden boyutlandırır (boş alan bırakabilir)
- **cover** - En boy oranını koruyarak boyutları kaplayacak şekilde yeniden boyutlandırır (kırpabilir)
- **fill** - Boyutlara tam olarak eşleşecek şekilde uzatır (en boy oranını göz ardı eder)
- **inside** - `contain` gibidir, ancak yalnızca küçültür, asla büyütmez
- **outside** - `cover` gibidir, ancak yalnızca küçültür, asla büyütmez

### Sosyal Medya Ön Ayarları {#social-media-presets}

`preset`, bir platformun tuvalini adlandırır ve tam genişliğini ile yüksekliğini sağlar, böylece pikselleri kendiniz hesaplamak zorunda kalmazsınız. Tek başına bir ön ayar tuvali kırparak doldurur (`fit: "cover"`). Bunun yerine letterbox için `fit: "contain"` ayarlayın ve dolgu rengini seçmek için `background` ayarlayın. API, bilinmeyen bir ön ayar kimliğini reddeder.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### Fiziksel Boyutlar {#physical-sizes}

`width` ve `height` değerlerini piksel ızgarası yerine basılı bir boyut olarak vermek için `unit` değerini `cm`, `mm` veya `in` yapın. Her kenar `dpi` değerinde `Math.round` ile piksele dönüştürülür, yani 300 DPI'da 3,5 cm 413 px olur. Bir boyutu verin, diğeri piksel modunda olduğu gibi kaynağın en-boy oranını izler.

Fiziksel mod, 16383 piksel kenar sınırını ve toplam piksel üst sınırını gönderdiğiniz sayıya değil, dönüştürülen boyuta uygular. DPI değerini çıktının yoğunluk etiketine yazar, böylece dosya istediğiniz boyutta basılır. `dpi` varsayılan olarak 300'dür ve 1 ile 2400 arasındaki tam sayıları kabul eder.

Fiziksel bir boyut `percentage` veya `preset` ile birleştirilemez. Ayrıca animasyonlu APNG'ler, çok sayfalı TIFF'ler ve yoğunluk etiketi saklayamayan çıktı formatları (WebP, GIF, AVIF, JXL) için reddedilir. Önce dosyayı PNG, JPEG veya TIFF'e dönüştürün ya da piksel olarak yeniden boyutlandırın.

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Yüzdeye göre yeniden boyutlandır:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

Basılı bir boyuta yeniden boyutlandır:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Notlar {#notes}

- Her iki eksende de maksimum boyut 16383 pikseldir (Sharp/libvips sınırı).
- Çıktı biçimi girdi biçimiyle eşleşir. HEIC, RAW, PSD ve SVG girdileri işlemden önce otomatik olarak çözülür.
- Yeniden boyutlandırmadan önce EXIF yönlendirmesi otomatik olarak uygulanır.
- `withoutEnlargement` bayrağı, bazı görsellerin zaten hedeften küçük olabileceği toplu işleme için kullanışlıdır.
