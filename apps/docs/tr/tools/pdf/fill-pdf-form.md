---
description: "Bir PDF'nin form alanlarını doldurun ve sonucu düzleştirin."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: fc2004c7ed52
i18n_hash_version: 2
---

# PDF Formunu Doldur {#fill-pdf-form}

Bir PDF'nin AcroForm alanlarına değer yazın ve varsayılan olarak bunları sayfaya gömün; böylece indirilen dosya artık düzenlenebilir bir form olmasın.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Bir PDF dosyası ve JSON `settings` alanıyla multipart form verisi kabul eder.

## Parameters {#parameters}

| Parametre | Tür | Gerekli | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| fields | object | Hayır | `{}` | Alan adı ve değeri. Anahtarlar formun AcroForm alan adlarıdır, her biri en fazla 500 karakterdir ve eşleme en fazla 200 giriş içerir. |
| flatten | boolean | Hayır | `true` | Doldurulan bileşenleri sayfa içeriğine gömer. Formu düzenlenebilir tutmak için `false` yapın. |

### Alan türleri {#field-values}

| Alan türü | Değer |
|------------|-------|
| Metin ve çok satırlı metin | dize, en fazla 20.000 karakter |
| Onay kutusu | mantıksal değer (`true` işaretler) |
| Radyo grubu | seçilen seçeneğin adını veren dize, örneğin `"Yes"` |
| Açılır liste | seçilen seçeneğin adını veren dize |
| Liste kutusu | dize veya çoklu seçimli liste için dize dizisi (en fazla 100 değer, her biri en fazla 2.000 karakter) |

Adlar PDF'nin kendisinden gelir. Birden çok bileşenle paylaşılan bir ad grubun tamamını işler: bir radyo grubu, etkin durumunu belirttiğiniz seçeneği alır ve birkaç sayfada yinelenen bir alan her sayfada doldurulur. Belgenin salt okunur olarak işaretlediği bir alan olduğu gibi bırakılır ve `readOnly` içinde listelenir. Belgede hiçbir bileşeni olmayan istenen bir ad `unmatched` içinde listelenir. İmza alanları doldurulamaz, bu nedenle istenen bir imza adı yok sayılır ve eşleşmemiş olarak bildirilir.

Web uygulaması bir PDF yüklediğinizde aynı adları okur: her alanı gösterir, salt okunur alanları devre dışı bırakır, imzaları atlar ve düzenlenebilir değerleri `fields` olarak gönderir.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Notes {#notes}

- Kabul edilen giriş biçimi: `.pdf`.
- Bu, sonucu doğrudan döndüren hızlı (eşzamanlı) bir araçtır.
- `flatten` varsayılan olarak `true` değerindedir. Gömülen değerler statik metin olarak görünür kalır ve çıktıda etkileşimli alan bulunmaz. `flatten: false` ile değerler bir PDF görüntüleyicide düzenlenebilir kalır.
- `filled`, isteğin ayarladığı alan adlarını sayar. `unmatched` ve `readOnly`, yazılmayan istenen adları listeler.
- XFA formları farklı bir biçimdir ve burada doldurulamaz; istek `XFA_FORM_UNSUPPORTED` ile başarısız olur.
- Doldurulabilir alanı olmayan bir PDF, metin katmanı olmayan bir tarama da dahil olmak üzere `NO_FORM_FIELDS` ile başarısız olur.
- Doldurma PyMuPDF gerektirir. Yüklü değilse istek `ENGINE_UNAVAILABLE` (503) ile başarısız olur.
