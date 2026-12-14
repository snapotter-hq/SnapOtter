---
description: "Bir videoyu düz renkli çubuklar, bulanık dolgu veya kırpmayla sosyal bir en boy oranına sığdırın."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: 5154d4f8ab36
i18n_hash_version: 2
---

# En Boy Dolgusu {#aspect-pad}

Bir videoyu hedef en boy oranına sığdırın. Araç düz renkli çubuklar ekleyebilir, fazla alanı videonun bulanık bir kopyasıyla doldurabilir veya kareyi hedef biçime kırpabilir.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Bir video dosyası ve bir JSON `settings` alanı içeren multipart form verisini kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| target | string | Hayır | `"9:16"` | Hedef en boy oranı: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` veya `custom` |
| ratioW | integer | Hayır | `1` | Özel oran genişliği (1-100), `target` `custom` olduğunda kullanılır |
| ratioH | integer | Hayır | `1` | Özel oran yüksekliği (1-100), `target` `custom` olduğunda kullanılır |
| fill | string | Hayır | `"pad"` | Hedef orana ulaşma yöntemi: `pad`, `blur` veya `crop` |
| color | string | Hayır | `"#000000"` | `fill` `pad` olduğunda çubuklar için onaltılık renk (örn. siyah için `"#000000"`) |
| blur | number | Hayır | `20` | `fill` `blur` olduğunda arka plan için Gauss bulanıklık sigması (2-50) |

## Ön Ayarlar ve Dolgu Modları {#presets-and-fill-modes}

Dört ön ayar yaygın sosyal biçimleri kapsar. Çıktı kaynağın çözünürlüğünü korur, bu yüzden tuval sabit bir piksel boyutunda oluşturulmak yerine videonun çevresinde büyür (veya kırpılır).

| Ön ayar | Tipik kullanım |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Hikayeler |
| `4:5` | Instagram akış gönderileri |
| `1:1` | Kare akış gönderileri |
| `16:9` | YouTube ve diğer yatay videolar |

Başka herhangi bir şekil için `target` değerini `custom` yapın ve `ratioW` ile `ratioH` değerlerini 1 ile 100 arasında tam sayı olarak verin. Örneğin `ratioW: 21` ve `ratioH: 9` 21:9 ultra geniş bir kare üretir.

`fill` ayarı, video ile hedef oran arasındaki alana ne olacağını belirler:

| Mod | Sonuç |
|------|--------|
| `pad` | Kareyi doğal boyutunda tutar ve çevresine `color` renginde düz çubuklar ekler. |
| `blur` | Kareyi doğal boyutunda, videonun bulanık ve ölçeklenmiş bir kopyasının üzerine yerleştirir. `blur` bulanıklık gücünü 2 ile 50 arasında ayarlar. |
| `crop` | Videoyu hedef biçimi kaplayacak şekilde ölçekler ve taşan kısmı kırpar. Tuval, kaynağa sığan en büyük hedef orandır, bu yüzden kırpma videoyu asla büyütmez. |

Örneğin, yatay bir klibi Instagram akış gönderisi için kırpmak üzere:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Notlar {#notes}

- Kaynak zaten hedef oranla eşleşiyorsa eklenecek çubuk yoktur ve çıktı kaynağın boyutlarını korur.
- Dikey/portre sosyal medya biçimleri (TikTok, Reels, Shorts) için `9:16`, tam bir Reel yüksekliği olmadan 1:1'den daha fazla dikey alan sunan Instagram akış gönderileri için `4:5` kullanın.
- Ses parçası yeniden kodlanmadan kopyalanır ve çıktı giriş kapsayıcısını korur.
- Düz renk yerine bulanık dolgu için `fill` değerini `blur` yapın.
