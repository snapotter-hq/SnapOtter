---
description: "CSV veya JSON verilerinden çubuk, çizgi veya pasta grafikleri oluşturun."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 8316c9730310
i18n_hash_version: 2
---

# Grafik Oluşturucu {#chart-maker}

CSV veya JSON verilerinden çubuk, çizgi veya pasta grafikleri oluşturun. İşlenmiş grafiğin PNG görüntüsünü döndürür.

## API Uç Noktası {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Bir CSV veya JSON dosyası ve JSON `settings` alanı içeren multipart form verisi kabul eder.

## Parametreler {#parameters}

| Parametre | Tür | Zorunlu | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| kind | string | Hayır | `"bar"` | Grafik türü: `bar`, `line`, `pie` |
| title | string | Hayır | - | Grafik başlığı (maks. 120 karakter) |
| width | integer | Hayır | `960` | Piksel cinsinden grafik genişliği (320-2048) |
| height | integer | Hayır | `540` | Piksel cinsinden grafik yüksekliği (240-1536) |

## Örnek İstek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Örnek Yanıt {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Notlar {#notes}

- Bir `.csv` veya `.json` dosyası yükleyin. Veri biçimi dosyanın içeriğinden okunur, bu nedenle `.json` adlı bir CSV dosyası yine de işlenir.
- Değer sütunu, satırlarının yarısından fazlasında sayı bulunan en sağdaki sütundur. Negatif değerler içeren en sağdaki sütun atlanır, çünkü grafik değerleri negatif olamaz.
- Etiket sütunu, satırlarının yarısından fazlasında sayı bulunmayan en soldaki sütundur.
- Her sütun sayısal olduğunda ilk sütun etiketler, son sütun ise değerler için kullanılır.
- Yalnızca sayılardan oluşan tek bir sütun, satırlar 1, 2, 3 olarak numaralandırılarak grafiğe dökülür.
- İlk satırdaki hiçbir hücre sayı değilse bu satır başlık olarak kabul edilir.
- JSON girişi bir nesneler dizisi (`label` ve `value` varsa bunlar kullanılır, yoksa sütunlar CSV'deki gibi algılanır), adı sayıya eşleyen bir nesne veya `{"data": [...]}` gibi tek bir özellik içine sarılmış bir dizi olabilir.
- `"1,200"` ve `$40` gibi görüntüleme için yazılmış sayılar sayı olarak okunur.
- Varsayılan olarak en fazla 100 veri noktası; `MAX_CHART_DATA_POINTS` ile artırılır (0 sınırı kaldırır). Tüm değerler sıfır veya daha büyük olmalıdır.
- Giriş formatından bağımsız olarak çıktı her zaman bir PNG görüntüsüdür.
