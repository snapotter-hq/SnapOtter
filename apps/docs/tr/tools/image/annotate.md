---
description: "Bir görselin üzerine ok, şekil, metin açıklaması, vurgu ve bulanıklık alanları çizin."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 5a0db033dd06
i18n_hash_version: 2
---

# Görsele Açıklama Ekle {#annotate}

Bir görseli ok, dikdörtgen, daire, çizgi, metin, serbest çizim, vurgu ve bulanıklık alanlarıyla işaretleyin. Doğrudan bir çizim tuvaliyle açılır ve varsayılan olarak kırmızı bir ok seçilidir; böylece bir ekran görüntüsünü birkaç saniyede işaretleyebilirsiniz.

## Tuvali Kullanma {#using-the-canvas}

Bir görsel yükleyin, bir araç seçin ve çizmek için görsel üzerinde sürükleyin. Tuval, görsel düzenleyicinin çizim alanını yeniden kullanır; bu yüzden nesneler uygulayana kadar düzenlenebilir kalır.

| Araç | Kısayol | Ne çizer |
|------|----------|---------------|
| Ok | `A` | Bastığınız noktadan bıraktığınız noktaya bir ok |
| Dikdörtgen | `R` | Bir dikdörtgen |
| Daire | `O` veya `E` | Bir elips. Tam daire için Shift tuşunu basılı tutun |
| Çizgi | `L` | Düz bir çizgi. Düzleştirmek için Shift tuşunu basılı tutun |
| Metin | `T` | Tıklayın, ardından yazın |
| Çiz | `D` | Serbest çizim darbesi |
| Vurgula | `H` | Yarı saydam bir işaretleyici darbesi |
| Bulanıklaştır | `B` | Hassas bilgileri gizlemek için bulanıklaştırılmış bir alan |
| Seç | `V` | Yerleştirilmiş nesneleri seçer, taşır ve yeniden boyutlandırır |

Geri alma `Ctrl+Z` (macOS'ta `Cmd+Z`), yineleme ise `Ctrl+Shift+Z` veya `Ctrl+Y` ile yapılır. `Delete` veya `Backspace` seçili nesneleri siler. Bir metin alanına yazarken kısayollar yok sayılır.

### Panel kontrolleri {#panel-controls}

- **Renk:** bir sıra renk örneği ve özel bir renk seçici. Varsayılan kırmızıdır (`#EF4444`).
- **Şekil dolgusu:** dikdörtgenler ve daireler için `Outline`, `Tint` veya `Solid`.
- **Çizgi kalınlığı:** çizginin kalınlığı. Varsayılan 4 px'tir.
- **Yazı tipi boyutu:** Metin aracı için.
- **Bulanıklık boyutu** ve **Bulanıklık gücü:** Bulanıklaştır aracı için.
- **Geri al**, **Yinele**, **Seçili olanı sil**, **Tümünü temizle** ve **Görünüme sığdır**.
- **Çıktı formatı:** `Same as original`, PNG, JPEG, WebP, AVIF veya TIFF; kayıplı formatlar için bir **Kalite** kaydırıcısı bulunur.

**Açıklamaları Uygula**, en az bir açıklama çizene kadar devre dışı kalır.

### Uyguladıktan sonra {#after-you-apply}

Sunucu, açıklamaları orijinal görselinizin üzerine tam çözünürlükte işler ve sonuç, öncesi ve sonrası karşılaştırmasında açılır. Nesneleriniz yerinde dururken tuvale dönmek için **Ayarları düzenle**'ye tıklayın, ardından onları değiştirip yeniden uygulayın. Araçtan ayrılmak tuvali temizler.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Bir görsel `file` ve bir JSON `settings` alanı içeren multipart form verisini kabul eder. Bir `file` parçası daha gönderebilirsiniz: görselin üzerine bindirilen saydam bir PNG ([Bindirme modu](#overlay-mode) bölümüne bakın).

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| annotations | array | Hayır | `[]` | Sırayla çizilen en fazla 200 açıklama öğesi (aşağıya bakın) |
| format | string | Hayır | `"auto"` | `auto` girdi formatını korur. Aksi halde `png`, `jpeg`, `jpg`, `webp`, `avif` veya `tiff` |
| quality | number | Hayır | `95` | Kayıplı formatlar için çıktı kalitesi (1 ile 100 arası) |

### Açıklama öğeleri {#annotation-items}

Koordinatlar ve boyutlar kaynak görselin piksel cinsindendir.

| Alan | Tür | Varsayılan | Açıklama |
|-------|------|---------|-------------|
| type | string | - | Zorunlu. `arrow`, `rect`, `ellipse`, `line`, `text` veya `blur` |
| x, y | number | `0` | Sol üst köşe (`arrow` ve `line` için başlangıç noktası; `text` için metnin çıkış noktası). 0 ile 50000 arası |
| width, height | number | `100` | Şeklin veya bulanıklık alanının boyutu. 1 ile 50000 arası |
| x2, y2 | number | - | `arrow` ve `line` için bitiş noktası. Belirtilmezse bitiş `x + width`, `y` olur |
| points | number[] | - | Düz koordinat listesi. `arrow` ve `line` için ilk dört değer (`x1, y1, x2, y2`) diğer konum alanlarını geçersiz kılar. En fazla 2000 değer |
| text | string | - | Bir `text` öğesi için metin, en fazla 1000 karakter |
| color | string | `"#EF4444"` | Çizgi, ok veya metin rengi, onaltılık biçimde (`#RRGGBB`) |
| fill | string | - | `rect` ve `ellipse` için dolgu rengi. Belirtilmezse şekil yalnızca anahattan oluşur. Oklarda yalnızca ok ucunu renklendirir |
| strokeWidth | number | `4` | Çizgi kalınlığı (1 ile 100 arası) |
| fontSize | number | `28` | Piksel cinsinden metin boyutu (8 ile 300 arası) |
| opacity | number | `1` | `0.05` ile `1` arası |
| blurSigma | number | `12` | `blur` öğeleri için bulanıklık gücü (1 ile 100 arası) |

## Örnek İstek {#example-request}

Bir ok, kutu içine alınmış bir bölge ve bir başlık:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Bir e-posta adresi gibi bir bölgeyi bulanıklaştırın:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Bindirme modu {#overlay-mode}

Kendi çizim katmanınızı görselin üzerine bindirmek için saydam bir PNG içeren ikinci bir `file` parçası gönderin. Bindirme görsel boyutuna gerilir, bu yüzden görselin en boy oranıyla eşleşmelidir. Web tuvali çizimini bu şekilde gönderir. `annotations` ile birleştirebilirsiniz.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Notlar {#notes}

- Öğeler verilen sırayla çizilir; bulanıklık alanları önce orijinal piksellere uygulanır, diğer öğeler üstüne çizilir. Bir bulanıklık, üzerine yerleştirilen bir oku veya metni asla yumuşatmaz.
- Animasyonlu GIF, WebP ve APNG girdileri tüm karelerini korur ve her kareye aynı açıklamalar uygulanır.
- Metin, sunucunun varsayılan sans-serif yazı tipini kullanır ve görselin sağ kenarında satır atlar. Çok büyük işlenecek metin 400 hatasıyla reddedilir. Daha küçük bir yazı tipi boyutu veya daha kısa bir metin kullanın.
- Bulanıklık çıktı dosyasında geri döndürülemez: kapatılan pikseller sonuçtan geri kazanılamaz.
- `format` değeri `auto` olarak ayarlandığında çıktı, girdi formatıyla aynı olur. HEIC, RAW, PSD ve SVG girdileri işlenmeden önce çözülür.
