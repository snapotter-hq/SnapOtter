---
description: "SnapOtter'ın monorepo yapısı, uygulama ve paket mimarisi, istek yaşam döngüsü ve kaynak ayak izi."
i18n_source_hash: dbd292a9ff03
i18n_provenance: machine
i18n_output_hash: 232d659a8740
i18n_hash_version: 2
---

# Mimari {#architecture}

SnapOtter, pnpm workspaces ve Turborepo ile yönetilen bir monorepo'dur. 3 konteynerli bir Docker Compose yığını olarak dağıtılır: SnapOtter uygulama imajı, PostgreSQL 17 ve Redis 8.

## Proje yapısı {#project-structure}

```
snapotter/
├── apps/
│   ├── api/          # Fastify backend
│   ├── web/          # React + Vite frontend
│   └── docs/         # This VitePress site
├── packages/
│   ├── image-engine/ # Sharp-based image operations
│   ├── media-engine/ # FFmpeg spawn + progress parsing
│   ├── doc-engine/   # qpdf, LibreOffice, ghostscript wrappers
│   ├── ai/           # Python AI model bridge
│   └── shared/       # Types, constants, i18n
└── docker/           # Dockerfile and Compose config
```

## Paketler {#packages}

### `@snapotter/image-engine` {#snapotter-image-engine}

[Sharp](https://sharp.pixelplumbing.com/) üzerine inşa edilmiş temel görüntü işleme kütüphanesi. Tüm AI olmayan işlemleri yönetir: yeniden boyutlandırma, kırpma, döndürme, çevirme, dönüştürme, sıkıştırma, meta veri çıkarma ve renk ayarlamaları (parlaklık, kontrast, doygunluk, gri tonlama, sepya, tersleme, renk kanalları).

Bu paketin ağ bağımlılığı yoktur ve tamamen işlem içinde çalışır.

### `@snapotter/ai` {#snapotter-ai}

Yerel ve Python ML çalışma zamanlarını çağıran bir köprü katmanı. Çoğu Python aracı, ağır kitaplıkları (PIL, NumPy, MediaPipe, rembg) önceden içe aktaran kalıcı bir dispatcher kullanır, böylece sonraki çağrılar içe aktarma yükünü atlar. OCR, bu değiştirilebilir paylaşılan ortamdan yalıtılmıştır: `fast`, yerel Tesseract'yi çağırırken, `balanced` ve `best`, aktif değişmez RapidOCR/ONNX nesline sabitlenmiş özel bir kalıcı JSONL dispatcher kullanır. Her istek bir generation lease içerir. Etkinleştirme önce bir aday üzerinde smoke test çalıştırır, ardından atomik olarak dispatcher'ye geçiş yapar. Önceki dispatcher, nesli çöp toplamaya alınmadan önce boşaltılır.

**Modeller önceden yüklenmez.** Her araç betiği, model ağırlıklarını istek zamanında diskten yükler ve istek bittiğinde bunları atar. Tam bellek profili için [Kaynak ayak izi](#resource-footprint) bölümüne bakın.

Desteklenen işlemler: arka plan kaldırma (rembg/BiRefNet), ölçeklendirme (RealESRGAN), yüz bulanıklaştırma (MediaPipe), yüz geliştirme (GFPGAN/CodeFormer), nesne silme (LaMa ONNX), OCR (PP-OCR ONNX modelleriyle Tesseract ve RapidOCR), renklendirme (DDColor), gürültü giderme, kırmızı göz giderme, fotoğraf restorasyon, vesikalık fotoğraf oluşturma, şeffaflık sabitleme (BiRefNet HR matlaştırma) ve içeriğe duyarlı yeniden boyutlandırma (Go caire ikili programı).

Python komut dosyaları `packages/ai/python/`'de bulunur. Büyük isteğe bağlı model paketleri, isteğe bağlı olarak kalıcı `/data/ai` birimine yüklenir. Doğru OCR imzalı, platforma özel yapıtlar kullanır; yerleşik Tesseract katmanı, model paketinin indirilmesini gerektirmez.

### `@snapotter/shared` {#snapotter-shared}

Hem ön uç hem de arka uç tarafından kullanılan paylaşılan TypeScript türleri, sabitler (`APP_VERSION` ve araç tanımları gibi) ve i18n çeviri dizeleri.

## Uygulamalar {#applications}

### API (`apps/api`) {#api-apps-api}

Beş modalite (image, video, audio, PDF, file) genelinde 200+ araç rotası sunan bir Fastify v5 sunucusu; şunları yönetir:
- Dosya yüklemeleri, geçici çalışma alanı yönetimi ve kalıcı dosya depolama
- Kullanıcı dosya kütüphanesi (`user_files` tablosu): kaydedilen bir düzenleme, varsayılan olarak bağımsız yeni bir dosya olarak veya özgün dosyanın üzerine yazdığınızda üst öğeye bağlı bir sürüm olarak saklanır. Hangi araçların uygulandığını kaydeder (`toolChain`) ve Files sayfası için otomatik oluşturulan bir küçük resim alır
- Araç yürütme (her araç isteğini görüntü motoruna veya AI köprüsüne yönlendirir)
- İşlem hattı düzenleme (birden fazla aracı sırayla zincirleme)
- BullMQ iş kuyrukları aracılığıyla eşzamanlılık denetimli toplu işleme (havuzlar: image, media, ai, docs, system)
- Kullanıcı kimlik doğrulama, RBAC (tam izin kümesiyle admin/user rolleri), API anahtarı yönetimi ve hız sınırlama
- Ekip yönetimi - yalnızca admin CRUD; kullanıcılar profillerindeki `team` alanı aracılığıyla bir ekibe atanır
- Çalışma zamanı ayarları - `settings` tablosunda, yeniden dağıtım yapmadan `disabledTools`, `enableExperimentalTools`, `loginAttemptLimit` ve diğer operasyonel düğmeleri kontrol eden bir anahtar-değer deposu
- Veritabanı destekli ayarlar aracılığıyla özel markalama ve çalışma zamanı tercihleri
- `/api/docs` adresinde Scalar/OpenAPI belgeleri
- Üretimde derlenmiş ön ucu bir SPA olarak sunma

Anahtar bağımlılıklar: Fastify, Drizzle ORM (pg-core, node-postgres), Sharp, BullMQ, ioredis, doğrulama için Zod.

Sunucu, SIGTERM/SIGINT üzerinde düzgün kapatmayı yönetir: HTTP bağlantılarını boşaltır, BullMQ işçilerini durdurur, Python dağıtıcısını kapatır ve veritabanı bağlantısını kapatır.

### Web (`apps/web`) {#web-apps-web}

Vite ile derlenmiş bir React 19 tek sayfalık uygulaması. Durum yönetimi için Zustand, stil için Tailwind CSS v4 ve simgeler için Lucide kullanır. API ile REST ve SSE (ilerleme izleme için) üzerinden iletişim kurar.

Sayfalar bir araç çalışma alanı, kalıcı yüklemeleri ve sonuçları yönetmek için bir Files sayfası, bir otomasyon/işlem hattı oluşturucu ve bir admin ayarları paneli içerir.

Derlenmiş ön uç, üretimde Fastify arka ucu tarafından sunulur, dolayısıyla Docker konteynerinde ayrı bir web sunucusu yoktur.

### Docs (`apps/docs`) {#docs-apps-docs}

Bu VitePress sitesi. `main` üzerine push edildiğinde Cloudflare Pages'e otomatik olarak dağıtılır.

## Bir isteğin akışı {#how-a-request-flows}

1. Kullanıcı web arayüzünde bir araç seçer ve bir dosya yükler.
2. Ön uç, dosya ve ayarlarla birlikte `/api/v1/tools/:section/:toolId` adresine bir multipart POST gönderir.
3. API rotası girdiyi Zod ile doğrular, ardından işlemeyi yönlendirir.
4. Standart araçlar için iş, uygun BullMQ havuzuna (modaliteye göre image, media veya docs) eklenir. İşlem içi BullMQ işçisi, görüntüyü EXIF meta verilerine göre otomatik yönlendirir, aracın işlem fonksiyonunu çalıştırır ve sonucu döndürür.
5. Çoğu yapay zeka aracı için TypeScript köprüsü, kalıcı Python dispatcher'ye bir istek gönderir. Hızlı OCR bunun yerine Tesseract'yi çağırır ve doğru OCR, sabitlenmiş yürütülebilir dosyayı aktif değişmez OCR neslinden başlatır. İstenen OCR katmanı girişte sabitlenir ve yürütme sırasında hiçbir zaman sessizce değiştirilmez.
6. İş ilerlemesi, durumun konteyner yeniden başlatmalarında hayatta kalması için PostgreSQL'deki `jobs` tablosuna kaydedilir. Gerçek zamanlı güncellemeler `/api/v1/jobs/:jobId/progress` adresinde SSE aracılığıyla iletilir.
7. API bir `jobId` ve `downloadUrl` döndürür. Kullanıcı işlenmiş dosyayı `/api/v1/download/:jobId/:filename` adresinden indirir.

İşlem hatları için API, her adımın çıktısını bir sonrakinin girdisi olarak besler ve bunları sırayla çalıştırır.

Toplu işleme için API, adım başına alt işlerle BullMQ akışlarını kullanır ve tüm işlenmiş dosyaları içeren bir ZIP dosyası döndürür.

## Kaynak ayak izi {#resource-footprint}

SnapOtter, düşük boşta bellek kullanımı için tasarlanmıştır. Başlangıçta hiçbir şey önceden yüklenmez veya sıcak tutulmaz.

### Boştayken {#at-idle}

Node.js/Fastify işlemi, PostgreSQL ve Redis çalışır durumdadır. Tipik boşta RAM, üç konteynerin tümünde (Node.js işlemi, Postgres ve Redis) **~200-300 MB**'dir. Python işlemi yok, bellekte model ağırlığı yok.

### Ne başlar ve ne zaman {#what-starts-and-when}

| Bileşen | Ne zaman başlar | Etkinken bellek |
|-----------|-------------|---------------------|
| Fastify sunucusu + Postgres + Redis | Konteyner başlangıcı | Toplam ~200-300 MB |
| BullMQ işçileri | Konteyner başlangıcı (işlem içi) | Havuz başına bir işçi (image, media, ai, docs, system) |
| Python dağıtıcısı | İlk AI araç isteği | Python yorumlayıcısı + önceden içe aktarılmış kütüphaneler (PIL, NumPy, MediaPipe, rembg), ısındığında yaklaşık 1,3 GB. İstek gelmezse [`AI_SIDECAR_IDLE_TIMEOUT`](/tr/guide/configuration#env-ai-sidecar-idle-timeout) (600 sn) sonra çıkar |
| Doğru OCR çalışma zamanı | İlk `balanced` veya `best` OCR isteği | Isındığında yaklaşık 0,7 GB. Aynı boşta çıkış uygulanır |
| AI model ağırlıkları | Belirli aracın isteği sırasında | Diskten yüklenir. GPU'lu bir ana makinede istekler arasında önbellekte kalabilir (aşağıya bakın) |

### Model yükleme {#model-loading}

Model ağırlığı dosyaları diskte `/data/ai/models` (`MODELS_PATH`) altında bulunur. Her AI araç betiği yalnızca kendi model(ler)ini belleğe yükler.

GPU'lu bir ana makinede yüklenen modeller bir oturum önbelleğinde kalır, böylece aynı aracı art arda çalıştırmak yeniden yüklemeyi atlar. Önbellek varsayılan olarak GPU belleğinin en fazla %40'ını tutar ([`AI_SESSION_CACHE_BYTES`](/tr/guide/configuration#env-ai-session-cache-bytes)) ve bir modeli [`AI_SESSION_IDLE_TIMEOUT`](/tr/guide/configuration#env-ai-session-idle-timeout) (600 sn) boyunca kullanılmadığında bırakır. Yalnızca CPU'lu bir ana makinede varsayılan olarak önbellek yoktur; her AI isteği modelini yükler ve ardından serbest bırakır. Dağıtıcı boşta çıktığında önbellekteki tüm modeller de onunla birlikte gider.

### İlk AI isteği soğuk başlangıcı {#first-ai-request-cold-start}

Konteyner başladığında Python dağıtıcısı çalışmıyordur. İlk AI isteği onu başlatır ve hazır olana kadar bekler; kütüphane içe aktarmaları için bu birkaç saniye sürer. Sonraki istekler, dağıtıcı `AI_SIDECAR_IDLE_TIMEOUT` süresince boşta kalana kadar çalışan dağıtıcıyı kullanır; sürekli çalışmasını istiyorsanız `0` yapın. Belge araçlarının Python işlemi de aynı yaşam döngüsünü izler.
