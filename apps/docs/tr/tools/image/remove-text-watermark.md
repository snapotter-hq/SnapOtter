---
description: "Metin filigranlarını görüntülerden otomatik olarak silin; ön ayar olarak kaydedilen sabit bölgeleri kullanın veya metni OCR ile algılayın, ardından boşluğu LaMa inpainting ile doldurun."
i18n_source_hash: 481b5a690b63
i18n_provenance: machine
i18n_output_hash: 05c7d5cc11a5
i18n_hash_version: 2
---

# Metin Filigranı Kaldırma {#remove-text-watermark}

Silme maskesini sizin için oluşturur ve Nesne silici'nin kullandığı LaMa inpainting ile doldurur. Elle boyanacak bir şey olmadığından tüm bir toplu işte ve API üzerinden çalışır.

Filigranın nerede olduğunu belirtmenin iki yolu vardır ve bunlar birlikte kullanılabilir:

- **Sabit bölgeler.** Görüntünün kesirleri olarak verilen bir dikdörtgen, örneğin sağ alt köşe. Aynı bölge her fotoğraf boyutuna ölçeklenir, bu yüzden kaydedilmiş tek bir ön ayar, filigranı her zaman aynı yerde olan bir tedarikçinin tüm görsellerini kapsar.
- **Algılama.** OCR metni bulur ve yalnızca o metin silinir. Bölgeler ayarlandığında algılama bunların içinde kalır, böylece kadrajın başka yerindeki ürün etiketlerine dokunmaz.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**İşleme:** Eşzamansız (202 döndürür, durum için SSE ile `/api/v1/jobs/{jobId}/progress` adresini sorgulayın)

**Model paketi:** `object-eraser-colorize` (1-2 GB), gereklidir. `balanced` ve `best` algılayıcıları ayrıca `ocr` paketine ihtiyaç duyar. `fast` algılayıcı, imajla birlikte gelen Tesseract'ı kullanır.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| file | file | Evet | - | Görüntü dosyası (multipart) |
| regions | array | Hayır | `[]` | En fazla 8 dikdörtgen `{x, y, width, height}`; her biri görüntünün 0 ile 1 arasında bir kesridir ve sol üstten ölçülür. `detect` açık değilse gereklidir |
| detect | boolean | Hayır | `false` | `false` bölgeleri çizildiği gibi siler. `true` metni OCR ile bulur ve yalnızca onu siler; bölge verilmişse bunların içinde kalır |
| sensitivity | integer | Hayır | `50` | 0-100. Yüksek değer, algılayıcının daha az emin olduğu metni de siler. Kelime başına güven değeri bildiren `fast` algılayıcı için geçerlidir |
| padding | integer | Hayır | `20` | 0-100. Silmeden önce her metin kutusunun her yanına eklenen yükseklik yüzdesi; böylece yumuşak kenarlar ve kenar yumuşatma da kapsanır |
| detector | string | Hayır | `"fast"` | `fast`, `balanced`, ya da `best` |
| language | string | Hayır | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, ya da `ar`. `fast` şunları destekler: `en`, `de`, `fr`, `es`, `zh`, ve `ja` |
| outputFormat | string | Hayır | `"png"` | `png`, `jpeg`, `webp`, ya da `avif` |
| quality | integer | Hayır | `95` | Çıkış kalitesi: `jpeg`, `webp` ve `avif` (1-100). PNG her zaman kayıpsızdır |

## Örnek İstek {#example-request}

Her fotoğrafın sağ alt köşesinde sabit bir filigran:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Alt şeritle sınırlı algılama:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Yanıt {#response}

### İlk Yanıt (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Nihai Sonuç (SSE ile) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Ön ayarlar ve toplu işler {#presets-and-batches}

Araç sayfasında **Ön ayarlar**, bölgeleri ve diğer tüm ayarları bir adla kaydeder. Bölgeler görüntünün kesirleri olduğundan, bir fotoğrafta oluşturulan ön ayar her boyuta uyar. Birden çok dosya ekleyerek toplu iş olarak çalıştırabilir veya n8n gibi bir iş akışından uç noktayı dosya başına bir kez çağırabilirsiniz.

## Notlar {#notes}

- **object-eraser-colorize** özellik paketini gerektirir. Kurulu değilse `409` durumunu ve `FEATURE_NOT_INSTALLED` kodunu döndürür. `balanced` ve `best` için OCR paketi eksikse `503` döndürülür.
- Algılama hiç metin bulmazsa görüntü değişmeden döner ve sonuçta bir `warning` bulunur.
- Algılanan bir kutu, merkezi bir bölgenin içindeyse o bölgenin içinde sayılır. Bölge kenarına taşan bir kelimede merkezin nereye düştüğüne bakılır.
- Algılama tüm görüntüyü bir kez okur ve ardından bölgeye göre süzer. Çok soluk veya aşırı stilize filigranlar OCR tarafından kaçırılabilir; bunlar için hassasiyet eşiğini düşürün (`sensitivity` değerini yükseltin) veya sabit bölgeler kullanın.
- Animasyonlu GIF, WebP ve APNG dosyaları ile çok sayfalı TIFF'ler `400` ve `MULTI_FRAME_UNSUPPORTED` koduyla reddedilir. Önce dosyayı ayrı görüntülere bölün.
- Hızlı LaMa inpainting kullanır. Nesne silici'deki Yüksek Kalite difüzyon modu burada sunulmaz.
