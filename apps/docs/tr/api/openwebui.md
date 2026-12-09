---
description: "OpenWebUI'yi veya başka bir OpenAPI araç sunucusunu SnapOtter'a bağlayın ve bir sohbet istemcisinden hangi uç noktaların çalıştığını görün."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: 855e0290eee7
i18n_hash_version: 2
---

# OpenWebUI ve OpenAPI araç sunucuları {#openwebui-and-openapi-tool-servers}

SnapOtter, tam OpenAPI 3.1 belgesini iki genel URL'de yayınlar:

| Biçim | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

İkisi de aynı API'yi tanımlar. OpenWebUI ve çoğu OpenAPI araç sunucusu JSON biçimini getirir.

## OpenWebUI'yi bağlama {#connect-openwebui}

1. SnapOtter'da Ayarlar'ı açın ve API Anahtarları altında bir API anahtarı oluşturun. Anahtar `si_` ile başlar ve yalnızca bir kez gösterilir.
2. OpenWebUI'de Ayarlar > Entegrasyonlar (yönetici bölümü) ve ardından Araçlar'ı açın. Connectors (veya External Tool Servers) yanındaki artıya tıklayıp bir OpenAPI bağlayıcısı ekleyin.
3. Temel URL'yi `http://<snapotter-host>:1349` olarak ayarlayın. Gelişmiş bölümünde openapi.json URL'sini veya yolunu /api/v1/openapi.json olarak ayarlayın.
4. Kimlik doğrulamayı Bearer yapın ve `si_...` anahtarını yapıştırın.
5. Kaydedin, bağlantıyı doğrulayın, araçları etkinleştirin ve bir sohbet başlatın.

SnapOtter `/snapotter` gibi bir `BASE_PATH` altında çalışıyorsa öneki temel URL'ye koyun (`http://host/snapotter`) ve openapi.json yolunu /api/v1/openapi.json olarak bırakın. Şartnamenin `servers` girdisi `BASE_PATH` değerini izler, böylece araç sunucusunun istekleri önek altında kalır.

OpenWebUI ile SnapOtter ayrı kapsayıcılarda çalışıyorsa `localhost` OpenWebUI kapsayıcısını gösterir. Her iki kapsayıcının da çözebildiği bir ana makine adı kullanın; örneğin Compose hizmet adı (`http://snapotter:1349`) veya LAN adresiniz. API'ye ana makinenin tarayıcısından erişilip OpenWebUI'den erişilemiyorsa nedeni genellikle budur.

## Sohbet istemcisinden neler çalışır {#what-works-from-a-chat-client}

Salt okunur ve JSON girdili rotalar OpenAPI üzerinden çalışır; API anahtarının çağırmasına izin verilen yönetim ve üst veri uç noktaları da öyle. Örnekler: `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular` ve `GET /api/v1/meme-templates/list`. Anahtarın kullanıcısı ve rolü hangilerinin başarılı olacağını belirler.

## Ham OpenAPI ile neler çalışmaz {#what-does-not-work-over-raw-openapi}

Neredeyse her araç rotası ikili bir `file` parçasıyla `multipart/form-data` kabul eder. Genel OpenAPI araç yürütücüleri modelin yanıtından JSON bağımsız değişkenleri oluşturur ve ikili dosya yüklemesi üretemez, bu yüzden "resize this image" gibi bir istemin göndereceği bir şey yoktur. Dosya gerektiren toplu ve işlem hattı adımları aynı sınıra takılır ve uzun süren araçlar daha sonra bitecek bir işle `202 Accepted` döndürür. Async sözleşmesi için [Progress Tracking](/tr/api/rest#progress-tracking) sayfasına bakın.

Önce dosyayı kitaplığa yüklemek sınırı tek başına kaldırmaz. `fileId` form alanı bir araç çağrısı için mevcut kitaplık öğesini seçer, ancak araç rotası yine de dosya parçası içeren multipart istek gerektirir.

Dosya iş akışları için bunun yerine şu yollardan birini kullanın:

- **Kendi MCP sunucunuz.** Yerel yolları, kitaplık `fileId` değerlerini veya URL'leri kabul eder ve yükleme, async bekleme ve indirmeyi arka planda yürütür. [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710) içinde talep edildi.
- **Kendi aracınız veya betiğiniz.** Multipart isteği bir API anahtarıyla gönderin, iş bitince `downloadUrl` değerini alın. [REST API Reference](/tr/api/rest#using-tools) isteğin biçimini gösterir.

## Sorun giderme {#troubleshooting}

- Her çağrıda `401`, anahtarın eksik, süresi dolmuş veya o rota için yetkisiz olduğu anlamına gelir.
- Şartname URL'sinde `404` genellikle yanlış ana makine ya da bağlantı noktası veya eksik `BASE_PATH` öneki anlamına gelir.
- Başarılı getirmeden sonra boş araç listesi genellikle araç sunucusunun API ana makinesine ulaşamadığı anlamına gelir, şartnamenin eksik olduğu değil. Şartname her rotayı listeler.

`/api/docs` üzerindeki etkileşimli başvuru aynı kaynak belgeyi kullanır, dolayısıyla orada olmayan şey sunulan şartnamede de yoktur.
