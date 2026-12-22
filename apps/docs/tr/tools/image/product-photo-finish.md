---
description: "Stüdyo ürün fotoğraflarını nesnenin çevresinden kırpın ve her görüntü için pozlamayı yükseltin; kırpma için yapay zeka ile arka plan kaldırma kullanılır."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: e5358b1f5708
i18n_hash_version: 2
---

# Ürün Fotoğrafı Cilası {#product-photo-finish}

Stüdyo ürün fotoğrafındaki nesneyi bulur, çevresinden bir kenar boşluğuyla kırpar ve her görüntünün pozlamasını yükseltir. Düz stüdyo fonunda çekilen her şey için tasarlanmıştır: kırpma arka planı değil nesneyi izler, bu yüzden gradyan fonlar, yumuşak gölgeler ve kadraj kenarına değen aksesuarlar, Smart Crop'un Auto Trim özelliğinde olabildiği gibi sonucu bozmaz.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**İşleme:** Eşzamansız (202 döndürür, durum için SSE ile `/api/v1/jobs/{jobId}/progress` adresini sorgulayın)

**Model paketi:** `background-removal` (4-5 GB), her görüntü için gereklidir

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| file | file | Evet | - | Görüntü dosyası (multipart) |
| margin | integer | Hayır | `6` | Nesnenin çevresinde bırakılan boşluk, nesne boyutunun yüzdesi olarak, iki tarafa bölünür (0-50). Varsayılan her yanda %3 bırakır. Smart Crop'un trim modundaki margin ile aynı anlamdadır |
| liftStrength | number | Hayır | `1` | Pozlama yükseltmesinin çarpanı (0-2). `0` pozlamayı olduğu gibi bırakır, `1` ise kalibre edilmiş kuraldır |
| backdrop | string | Hayır | `"keep"` | `keep` kırpmada özgün arka planı korur. `color` nesneyi `backgroundColor` üzerine düzleştirir |
| backgroundColor | string | Hayır | `"#ffffff"` | `backdrop` değeri `color` olduğunda kullanılan altı haneli onaltılık renk |
| outputFormat | string | Hayır | `"png"` | `png`, `jpeg`, `webp` veya `avif` |
| quality | integer | Hayır | `95` | `jpeg`, `webp` ve `avif` için çıktı kalitesi (1-100). PNG her zaman kayıpsızdır |

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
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
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Nasıl çalışır {#how-it-works}

1. Arka plan kaldırma tam çözünürlükte bir maske verir. Alfa değeri 40 veya daha yüksek her pikseli çevreleyen kutu nesnedir. Gölge gibi daha yumuşak pikseller dışarıda kalır.
2. Kutu `margin` kadar büyür ve orijinal fotoğraftan kesilir, bu yüzden kenar boşluğu eklenmiş bir tuval değil gerçek arka plandır.
3. Kenar medyanı ve merkez ortalama parlaklığı küçültülmüş görüntü üzerinde ölçülür.
4. Tam çözünürlükte bir gama yükseltmesi uygulanır: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Koyu nesneler en güçlü yükseltmeyi alır, açık renkli porselen ise neredeyse hiç değişmez. `liftStrength`, gamanın 1'den ne kadar uzaklaşacağını ölçekler.
5. Kenar medyanı 60'ın altındaki bir arka plan siyah kabul edilir ve asla aydınlatılmaz. Arka plan seviyesine giden yolun dörtte biri kadar ve en fazla 20 olan küçük bir siyah nokta çekmesi, biraz gri bırakarak siyahları derinleştirir.
6. `backdrop` değeri `color` olduğunda nesne seçilen renk üzerine düzleştirilir.

## Notlar {#notes}

- **background-removal** özellik paketini gerektirir. Kurulu değilse `FEATURE_NOT_INSTALLED` koduyla `409` döndürür.
- Görüntüde nesne bulunamazsa iş bir girdi hatasıyla başarısız olur.
- Animasyonlu GIF, WebP ve APNG dosyaları ile çok sayfalı TIFF'ler, araç aynı anda tek bir görüntüyü tamamladığı için `400` ve `MULTI_FRAME_UNSUPPORTED` koduyla reddedilir. Önce dosyayı ayrı görüntülere bölün.
- 16 bit bir PNG veya TIFF, çıktı biçimi PNG ve `backdrop` değeri `keep` olduğunda 16 bit kalır. Renkli bir arka planla ya da JPEG, WebP veya AVIF çıktısıyla sonuç 8 bit olur.
- Kenar boşluğu, yükseltme gücü, arka plan ve çıktı biçimi dışındaki her şey görüntü başına türetilir. Varsayılanlar elle düzenlenmiş tek bir stüdyo fotoğrafı kümesine göre kalibre edildi, bu yüzden `liftStrength` değerini zevkinize göre ayarlayın.
