---
description: "PDF üzerinde herhangi bir yere metin kutuları, dikdörtgenler ve çizgiler ekleyin."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 1710eba49c18
i18n_hash_version: 2
---

# PDF'ye Açıklama Ekle {#annotate-pdf}

Bir PDF'nin sayfalarına yeni metin, dikdörtgen ve çizgi ekleyin. Uygulamada **Metin ve şekil ekle** düğmesine tıklayın, bir araç seçin ve sayfa üzerinde sürükleyin. Metnini, yazı tipini, boyutunu, rengini, dolgusunu veya çizgi kalınlığını değiştirmek için bir öğe seçin.

Bu araç yalnızca yeni içerik ekler. PDF'de zaten bulunan metni düzenlemek desteklenmez. Mevcut metni kaldırmak için [PDF Redaksiyonu](/tr/tools/pdf/redact-pdf) aracını kullanın.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Bir PDF dosyası ve bir JSON `settings` alanı içeren multipart form verisi kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| items | object[] | Evet | - | Çizilecek 1-200 öğe. Her birinde `kind` değeri `text`, `rect` veya `line` olmalıdır, ayrıca aşağıdaki yerleşim alanları bulunur |

Her öğe, [PDF İmzala](/tr/tools/pdf/sign-pdf) ile aynı sayfa kesirlerini kullanan bir yerleşim taşır:

| Alan | Tür | Açıklama |
|-------|------|-------------|
| page | integer | Sıfır tabanlı PDF sayfa dizini |
| x, y | number | Sol üst köşe, görüntülenen sayfanın kesirleri olarak (sayfa döndürmesi ve kırpma kutusu uygulanmış) |
| w, h | number | Genişlik ve yükseklik, sayfanın kesirleri olarak |

Metin öğeleri (`kind: "text"`):

| Alan | Tür | Varsayılan | Açıklama |
|-------|------|---------|-------------|
| text | string | - | En fazla 2000 karakter. Yalnızca Latin harfleri, rakamlar ve yaygın noktalama işaretleri |
| fontSize | number | `12` | Punto cinsinden boyut, 4-144. Kutusuna sığmayacak metin sığana kadar küçülür |
| font | string | `"helv"` | `helv` (tırnaksız), `tiro` (tırnaklı) veya `cour` (sabit aralıklı) |
| bold | boolean | `false` | Kalın yüzü kullan |
| color | string | `"#000000"` | Onaltılık renk |

Dikdörtgen öğeleri (`kind: "rect"`): `color` (kontur, varsayılan `#000000`), `fill` (onaltılık renk veya `null`, varsayılan `null`) ve `strokeWidth` (punto, 0-24, varsayılan `2`).

Çizgi öğeleri (`kind: "line"`): `color`, `strokeWidth` (punto, 0.25-24, varsayılan `2`) ve `flip`. Bir çizgi, kutusunun sol üst köşesinden sağ alt köşesine doğru uzanır; `flip: true` onu sol alttan sağ üste doğru çizer.

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notlar {#notes}

- Kabul edilen girdi biçimi: `.pdf`.
- Bu hızlı (eşzamanlı) bir araçtır ve sonucu doğrudan döndürür.
- Öğeler sayfa içeriğine yazılır, bu nedenle sonradan bir PDF görüntüleyicide düzenlenemez.
- Metin standart PDF yazı tiplerini kullanır, dolayısıyla hiçbir şey sunucuda yüklü yazı tiplerine bağlı değildir. Latin aralığı dışındaki karakterler 400 hatasıyla reddedilir.
- Döndürülmüş sayfalar ve kaydırılmış kırpma kutusuna sahip sayfalar desteklenir: yerleşimler, bir görüntüleyicinin gösterdiği haliyle sayfanın kesirleridir.
