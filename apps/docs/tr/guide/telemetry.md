---
description: "SnapOtter'ın hangi anonim kullanım verilerini topladığı, bunların ne zaman gönderildiği, masaüstü ilk kurulum seçiminin nasıl çalıştığı ve bir yöneticinin örnek genelindeki ürün analizini nasıl kapatacağı."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: 95c7c47fa8b5
i18n_hash_version: 2
---

# SnapOtter neler toplar {#what-snapotter-collects}

Anonymous Product Analytics, her örnekte varsayılan olarak açıktır. Sunucu kurulumunda ilk çalıştırmada herhangi bir istem gösterilmez: bir yönetici bunu Settings > System > Privacy altından tüm örnek için kapatabilir ve bu, PostHog ve Sentry'ye giden tüm analiz ve çökme raporu trafiğini durdurur. Masaüstü uygulaması ilk kurulum sırasında önceden işaretli bir kutucukla sorar: **Anonim kullanım ve çökme raporlarını paylaş**. Kuruluma başlamadan önce işaretli bırakın veya işareti kaldırın; işareti kaldırmak çalışma ortamını `SNAPOTTER_ANALYTICS_DEFAULT=off` ile başlatır, böylece analiz kapalı başlar ve siz Ayarlar'dan yeniden açana kadar PostHog veya Sentry'ye hiçbir şey gönderilmez.

Analiz açıkken SnapOtter, PostHog'a hangi araçların ve pipeline'ların çalıştığını, ne kadar sürdüklerini, başarılı olup olmadıklarını, hata kodlarını ve dosya sayılarını; ayrıca örneğin anonim kimliğini, sürümünü, CPU mimarisini, işletim sistemini, kurulum türünü ve GPU'su olup olmadığını gönderir. Çökme raporları, dosya adları, yollar, e-posta adresleri ve tırnak içindeki değerler çıkarılarak Sentry'ye gider. Dosyalarınızı, adlarını veya yollarını, içeriklerini, OCR çıktısını ya da çıkarılan metni, görüntü meta verilerini veya hesap kimliğinizi asla göndermez. PostHog ve Sentry, analiz ve çökme raporlarının gittiği tek iki yerdir ve analiz kapalıyken sunucu ikisine de hiçbir şey göndermez. Analiz dışındaki istekler ayrı kalır: aşağıda açıklanan masaüstü güncelleme denetimi, indirmeyi seçtiğiniz çalışma ortamı ve güncellemeler, Hugging Face'ten indirilen isteğe bağlı AI modelleri ve paketleri ve olay listesinde anlatılan genel SnapOtter web siteleri.

## Gönderdiğimiz olaylar (etkinleştirildiğinde) {#events-we-send-when-enabled}

- instance_started: her açılışta bir kez, uygulama sürümü, CPU mimarisi, işletim sistemi, dağıtım modu (`embedded`, `external`, `native` veya `desktop`) ve GPU olup olmadığı. Masaüstünde uygulama kabuğunun bildirdiği ana makine bilgilerini de gönderir: ana makine işletim sistemi (`host_os`), kurulum biçimi (`install_format`: `exe-nsis`, `dmg`, `appimage` veya `deb`), çalışma ortamı arka ucu (`runtime_backend`: `wsl2`, `vz-vfkit` veya `bwrap`), tam GB cinsinden RAM (`host_ram_gb`) ve CPU sayısı (`host_cpus`) ile boş disk alanı (`host_free_disk_gb`) bir aralığın alt sınırı olarak (0, 10, 25, 50, 100, 250, 500, 1000 veya 2000 GB).
- auth_login ve auth_login_failed: parola veya OIDC ile oturum açmanın başarılı mı başarısız mı olduğu, ayrıca parola hatalarında sabit bir hata nedeni (asla kullanıcı adı veya e-posta değil).
- tool_used: araç kimliği, durum, süre, kategori, AI aracı olup olmadığı, başarısızlıkta bir hata kodu ve bir aşamayı ayrı bildiren araçlar için adım adı (Passport Photo'nun analiz adımı).
- pipeline_executed: adım sayısı, araç kimlikleri, toplu işlem bayrağı, dosya sayısı, süre, durum.
- ai_bundle_action: paket kimliği, eylem (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), süre ve başarısız bir kurulumda sabit bir listeden hata kategorisi (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`). Yükleyici çıktısı, yollar ve hata mesajları asla gönderilmez.
- feedback_submitted ve onboarding_survey_submitted: gönderilen geri bildirim ve ilk kurulum anketi yanıtları, kaynak, anket kimliği ve istem varyantıyla birlikte. İletişim adı, e-posta ve şirket yalnızca iletişim izni kutusunu işaretlerseniz gönderilir.
- Frontend kullanımı: hangi araç sayfalarının açıldığı (`tool_opened`), eklenen dosyalar (`file_added`, yalnızca sayılar), başlatılan araç (`tool_started`), indirmeler (`result_downloaded`), kaydetmeler (`result_saved`), arama (`search`, yalnızca sonuç sayısı), işlenen toplu işlem (`batch_processed`), AI paket istemleri ve talepleri (`ai_bundle_prompted`, `ai_bundle_requested`), hata sınırının yakaladığı React çökmeleri (`tool_client_error`), düzenleyicinin açılması, düzenleyici aracının kullanılması, düzenleyici dışa aktarma durumu ve hata nedeni (`editor_opened`, `editor_tool_used`, `editor_exported`), pipeline'ın açılması, adım eklenmesi, kaydedilmesi ve şablon seçilmesi (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), başlangıç işi (`starter_job_clicked`) ve araç önerisi tıklamaları, ana sayfada dosya bırakma (`home_file_dropped`) ve araç önerileri (`home_tool_suggestion_clicked`), otomasyon isteminin gösterilmesi ve kabul edilmesi ve sponsor tıklamaları.
- Geri bildirim istemleri: bir istem gösterildiğinde veya kapatıldığında (`feedback_prompt_shown`, `feedback_prompt_dismissed`), kaynak, anket kimliği, varyant ve kapatma türüyle (`close`, `dont_ask_again` veya `snooze`).
- Bozulan çalıştırmalar: bir çalıştırmanın yükleme tamamlandıktan sonra eşzamanlı yanıtı başarısız olur ve tarayıcı eşzamansız akışa düşerse `tool_run_degraded`, araç kimliği, toplu işlem bayrağı, tetikleyici (`socket`, `timeout` veya `http-502` gibi `http-<status>`) ve ilerlemenin daha önce görülüp görülmediğiyle birlikte.
- Sayfa görüntülemeleri: rota değişikliklerinde `$pageview`, `$pageleave` ve `$web_vitals`. Sorgu dizeleri, parçalar, kampanya parametreleri ve reklam tıklama kimlikleri gönderilmeden önce kaldırılır.
- Genel SnapOtter web siteleri: snapotter.com, docs.snapotter.com ve demo.snapotter.com kendi pazarlama ve belge sitelerimizdir ve örneğinizden ayrıdır. Açılış ve belge siteleri sayfa görüntülemeleri, tıklamalar, maskelenmiş oturum tekrarları, ısı haritaları, ölü tıklamalar ve web vitals için PostHog kullanır; birinci taraf çerezi vardır ve onay bannerı yoktur. Üçü de çerezsiz Cloudflare Web Analytics kullanır. Açılış sayfası `landing_cta_clicked` olayını hangi düğmeye tıklandığı, konumu, bağlantısı ve sayfa diliyle kaydeder.
- Çökme raporları: hata türü, temizlenmiş bir hata mesajı (dosya adları, yollar, e-postalar ve tırnak içindeki değerler çıkarılmış), dosya temel adlarını içeren bir kaynak yığını ve AI araçları için yalnızca dosya temel adlarını içeren bir Python traceback'i.

## Asla toplamadıklarımız {#what-we-never-collect}

- Dosya adları veya yolları
- Dosya içerikleri
- OCR çıktı metni
- Görüntü meta verileri (EXIF)
- Belgelerden çıkarılan metin
- Hesap kimliğiniz

PostHog, her sunucu gibi, her isteğin geldiği IP adresini görür. Tarayıcı analizi örneğinizin kendi `/ingest` vekilinden geçer, bu yüzden PostHog son kullanıcının değil örneğin adresini görür; sunucu olayları onun yerine bir yer tutucu gönderir. PostHog projemiz gördüğü adresi saklamak yerine atar.

## Güncelleme bildirimleri {#update-notices}

Analiz açıkken sunucu, birkaç saatte bir PostHog'a hangi SnapOtter sürümünün en yeni olduğunu sorar ve bunun için örneğin anonim kimliğini ve sürümünü kullanır. Daha yeni bir sürüm olduğunda yöneticiler, sürüm notlarına bağlantı içeren bir bildirim görür. Bildirimi kapatırsanız bir sonraki sürüme kadar gizli kalır. Sizin için hiçbir şey kurulmaz veya indirilmez ve analiz kapalıyken sunucu hiçbir zaman sormaz.

Masaüstü uygulaması farklı çalışır. PostHog'a hiç sormaz. Bunun yerine başladıktan bir dakika sonra, ardından günde bir kez, hiçbir tanımlayıcı taşımayan sade bir istekle `dl.snapotter.com` adresinde daha yeni bir sürüm olup olmadığına bakar. Bu denetimin kendi anahtarı vardır: SnapOtter menüsündeki **Check for Updates Automatically**. Varsayılan olarak açıktır ve analiz anahtarından ayrıdır. Kapatırsanız SnapOtter yalnızca **Check for Updates…** seçeneğini seçtiğinizde denetler. Siz söylemeden hiçbir şey indirilmez veya kurulmaz.

## Kapatma {#turning-it-off}

Yöneticiler: Settings > System > Privacy, "Anonymous Product Analytics" seçeneğini kapatın. Bu işlem hemen durur, tüm örneği kapsar ve PostHog ya da Sentry'ye artık hiçbir şey gönderilmez. Masaüstü uygulamasında ilk kurulum sırasında **Anonim kullanım ve çökme raporlarını paylaş** kutusunun işaretini kaldırmak, çalışma ortamı başlamadan önce aynı işi yapar. Hiçbir zaman veri göndermeyecek bir imaj oluşturmak için `SNAPOTTER_ANALYTICS=off` derleme argümanını ayarlayın. Sunucunun ortamındaki `SNAPOTTER_TELEMETRY=off` çalışma zamanında aynı işi yapar, yeniden derleme gerekmez. Analizi kapatmak, yukarıda açıklanan masaüstü güncelleme denetimini veya kendi başlattığınız indirmeleri, örneğin güncellemeleri ve Hugging Face'ten isteğe bağlı AI modellerini ya da paketlerini durdurmaz.

Yeni bir örneği analiz zaten kapalı olarak başlatmak için `SNAPOTTER_ANALYTICS_DEFAULT=off` değerini sunucunun ortamına ilk açılıştan önce ekleyin. Docker Compose ile bunu uygulama servisinin `environment:` bölümüne koyun, çünkü yalnızca `.env` içinde ayarlamak kapsayıcıya ulaşmaz.
