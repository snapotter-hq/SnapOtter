---
description: "Kendi sunucunuzda barındırılan bir SnapOtter sunucusu için komut satırı istemcisi. Kurulum, yapılandırma, komutlar, JSON modu ve çıkış kodları."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 7803665aaae5
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Kendi sunucunuzda barındırılan bir SnapOtter sunucusu için komut satırı istemcisi. Bir dosyayı bir araca yükler, işi takip eder (senkron `200` veya kuyrukta `202`) ve sonucu kaydeder; böylece betikler ve CI işleri curl ile multipart istekleri oluşturmak zorunda kalmaz.

CLI, herkese açık API üzerinde çalışan ince bir istemcidir. Görüntü, medya veya belge motorlarını içermez.

## Kurulum {#install}

Paket npm'de yayımlanmamıştır. Bir checkout'tan çalıştırın veya derledikten sonra bağlayın.

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Node 22.22 veya daha yenisi gerekir.

## Yapılandırma {#configure}

SnapOtter'da Settings > API Keys altında bir API anahtarı oluşturun. `POST /api/auth/login` ile alınan bir oturum token'ı da çalışır.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Dosya `0600` izinleriyle `~/.config/snapotter/config.json` konumuna yazılır. Windows'ta `XDG_CONFIG_HOME` veya `%USERPROFILE%\.config` izlenir. Konumu `--config` veya `SNAPOTTER_CONFIG` ile değiştirebilirsiniz.

Bayraklar ortam değişkenlerinden, ortam değişkenleri de dosyadan önceliklidir:

| Ayar | Bayrak | Ortam değişkeni |
|---|---|---|
| Sunucu URL'si | `--url` | `SNAPOTTER_URL` |
| API anahtarı | `--api-key` | `SNAPOTTER_API_KEY` |

CI çalıştırmaları yapılandırma dosyasını tamamen atlayabilir:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Kullanım {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

Bir araç kimliği komutun kendisi de olabilir; yani `snapotter resize photo.jpg`, `snapotter run resize photo.jpg` ile aynıdır.

Ayarlar tek bir JSON nesnesidir; satır içi veya `@file` olarak verilir. `snapotter tools` bu sürümün bildiği kimlikleri listeler. CLI sunucudan eskiyse `--path image/new-tool` ile ham bir yol iletin.

`-o` olmadan sonuç, sunucunun seçtiği dosya adıyla geçerli dizine kaydedilir. `--force` verilmedikçe mevcut bir dosyanın üzerine yazılmaz.

İlerleme bilgisi stderr'e gider. Başarılı olduğunda stdout yalnızca kaydedilen dosyanın mutlak yolunu içerir, bu yüzden `out=$(snapotter resize photo.jpg -s '{"width":100}')` çalışır.

### Pipeline'lar {#pipelines}

API'nin pipeline uç noktası aynı yüklemeyi kabul eder, bu yüzden `run` onu çalıştırabilir:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Kuyruktaki işler {#queued-jobs}

Uzun süren araçlar ve senkron süresi dolan her araç `202` ile yanıt verir. CLI, iş tamamlanana kadar `GET /api/v1/jobs/:jobId` adresini sorgular. Bu beklemeyi sınırlamak için `--timeout` (varsayılan 300 saniye), her HTTP isteği için de `--request-timeout` (varsayılan 120 saniye) kullanın.

Bekleme zaman aşımına uğradığında iş hâlâ çalışıyor olabilir. Hata, iş kimliğini içerir:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON modu {#json-mode}

`--json`, stdout'a tek bir nesne yazar ve ilerleme bilgisini gizler. Hatalar da çıkış kodunu içeren JSON olarak döner.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Başarı biçimi:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

Hata biçimi:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Çıkış kodları {#exit-codes}

| Kod | Anlamı |
|---|---|
| 0 | Başarılı |
| 1 | Beklenmeyen hata |
| 2 | Kullanım hatası (geçersiz bayrak, eksik dosya, bilinmeyen araç) |
| 3 | Yapılandırma hatası (URL veya API anahtarı yok) |
| 4 | Kimlik doğrulama başarısız |
| 5 | Sunucu veya ağ hatası |
| 6 | İş başarısız oldu veya iptal edildi |
| 7 | İş takip edilirken zaman aşımı |

## Sınırlamalar {#limits}

- Araç daha fazlasını kabul etmedikçe her çağrıda bir dosya; tüm dosyaları araç kimliğinden sonra verin, CLI bunları ayrı `file` parçaları olarak gönderir.
- Toplu (`/batch`) ve dosya kitaplığı işlemleri henüz desteklenmiyor.
- Dosyanın tamamı yüklemeden önce belleğe okunur; bu yüzden çok büyük videoları şimdilik `curl` ile göndermek daha iyidir.
