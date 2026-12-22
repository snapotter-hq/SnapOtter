---
description: "Bir PDF'yi tarayıcıda düzenleyin. Metni değiştirin, içerik ekleyin, not düşün, form doldurun ve oluşturun, imzalayın, karartın, sayfaları yeniden düzenleyin ve sürümleri karşılaştırın; hepsi kendi sunucunuzda işlenir."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: f19dc76fca74
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

PDF Editor, bir PDF'yi `/pdf-editor` adresinde tam bir düzenleme çalışma alanında açar. Sayfada zaten bulunan metni değiştirebilir, metin ve görüntü ekleyebilir, belgeye not düşebilir, form doldurabilir veya oluşturabilir, imzalayabilir, kalıcı olarak karartabilir ve sayfalarını yeniden düzenleyebilirsiniz. Her SnapOtter aracında olduğu gibi dosya sunucunuzda işlenir. Tarayıcı sayfaları çizer ve düzenlemelerinizi toplar; indirdiğiniz PDF'yi ise sunucu üretir.

HTTP arayüzü için [REST API başvurusundaki PDF Editor](/tr/api/rest#pdf-editor) bölümüne bakın.

## PDF aç {#open}

Bunlardan herhangi biri bir düzenleme oturumu başlatır:

- **Üst gezinme**: **PDF Editor**'ı seçin (telefonda alt çubuk), ardından sayfaya bir PDF bırakın, cihazınızdan bir PDF seçin veya dosya kitaplığı etkinse **Kitaplıktan aç** seçeneğini kullanın.
- **Araçlar**: **PDF Editor** aracını açın ve **PDF düzenleyiciyi aç** seçeneğini seçin.
- **Dosyalar**: Kitaplıkta bir PDF seçin ve **PDF Editor'da aç** seçeneğini seçin. **Kitaplığa kaydet** bundan sonra ayrı bir kopya yerine o dosyanın yeni bir sürümünü ekler ve önceki sürüm geçmişinde kalır.
- **Bir araç sonucu**: Bir PDF aracı tek bir PDF ile bittikten sonra (birleştirme, sıkıştırma, OCR vb.), çıktısı üzerinde devam etmek için **PDF Editor'da düzenle** seçeneğini seçin. Düzenleyicide kaydedilmemiş düzenlemeler varsa, bunları değiştirmeden önce sorar.

Parola korumalı bir PDF parolasını ister ve yanlış girerseniz yeniden dener. Düzenleyici dosyayı bir kez yükler ve oturum boyunca sunucuda bir çalışma kopyası tutar, bu yüzden büyük bir PDF her kayıtta yeniden gönderilmez.

## Görüntüle ve gezin {#view}

- Sayfalar kesintisiz kayar ve yalnızca görünüme girdiklerinde işlenir, bu yüzden uzun belgeler hafif kalır.
- Araç çubuğuyla, dokunmatik ekranda sıkıştırarak veya klavyeyle yakınlaştırın. Genişliğe sığdır, sayfaya sığdır ve gerçek boyut yakınlaştırma menüsündedir. **Görünümü döndür**, dosyayı değiştirmeden ekranı çevirir.
- Durum çubuğu sayfa numarasını ve yakınlaştırmayı gösterir. Bir sayfaya atlamak için oraya bir numara yazın.
- Metni doğrudan sayfadan seçip kopyalayın. **Ara** (Ctrl/Cmd+F), büyük/küçük harf ve tam sözcük seçenekleriyle her eşleşmeyi listeler ve sayfada vurgular.
- Yan panelde **Sayfalar** (küçük resimler), **Yer imleri**, **Ara**, **Yorumlar**, **Ekler**, **Katmanlar**, **İmzalar** ve **Karartmalar** sekmeleri bulunur. Katmanlar, isteğe bağlı içeriği açıp kapatır (yalnızca görüntüleme).
- Kaydet menüsündeki **Yazdır**, düzenlemeler dahil, sunucuda işlenmiş geçerli durumu yazdırır.

## Mevcut metni düzenle {#edit-text}

**Metni düzenle**'yi seçin ve bir metin satırına tıklayın. Üzerine yazın, ardından uygulamak için Enter'a veya iptal etmek için Esc'ye basın. Özellikler paneli, düzenlenen aralığın yazı tipini, boyutunu, rengini, kalınlığını ve italiğini değiştirir.

Düzenleme, aralık aralık çalışır; bir aralık tek yazı tipi ve boyutundaki tek bir metin parçasıdır. Paragrafları yeniden akıtmaz: yeni metniniz özgün metinden uzunsa taşar ve düzenleyici, arkasından gelen içerikle çakıştığı konusunda uyarır. Daha uzun yeniden yazımlar için aralığı silin ve bunun yerine bir metin kutusu ekleyin.

Kaydettiğinizde sunucu özgün glifleri kaldırır ve yeni metni yazar:

- Yazdığınız her karakter PDF'nin kendi gömülü yazı tipinde varsa o yazı tipini yeniden kullanır.
- Aksi halde, pakete dahil Noto kümesinden (sans, serif, mono) en yakın yazı tipini seçer ve aralıkta bir **yazı tipi yedeği** notu gösterir.
- Bir OCR metin katmanından gelen aralıklar, alttaki taranmış sözcükleri de yeniden boyar.

**Bul ve değiştir** (Ctrl/Cmd+H veya Mac'te Cmd+Option+F), aynı düzenlemeyi tüm belgede çalıştırır. Farklı biçimlendirilmiş metne denk gelen bir eşleşme atlanır ve kayıt notları kaç tane olduğunu söyler.

## İçerik ekle {#add-content}

| Araç | Ne ekler |
|---|---|
| **Metin ekle** | Yazı tipi, boyut, renk, kalın, italik, altı çizili, hizalama, satır yüksekliği, arka plan, kenarlık, döndürme ve opaklık ayarlı bir metin kutusu. Sağdan sola ve CJK metin doğru biçimlendirilir. |
| **Görüntü ekle** | PNG, JPEG, WebP veya SVG (rasterleştirilir). Taşıyın, yeniden boyutlandırın, döndürün, kırpın ve opaklığı ayarlayın. |
| **Whiteout** | İçeriğin üzerine dolgulu bir kutu. Altındakini sayfada gizler ama **kaldırmaz**. Hassas her şey için [karartma](#redact) kullanın. |
| **Bağlantı** | Bir web adresine (`http`, `https`, `mailto`) veya başka bir sayfaya işaret eden tıklanabilir bir alan. Mevcut bağlantılar düzenlenebilir veya silinebilir. |
| **Sayfaları kırp** | Bir sayfa, tüm sayfalar veya bir aralık için kırpma kutusu belirler. Hiçbir şey silinmez: kırpmanın dışındaki içerik dosyada kalır. |

Metin kutuları sayfa içeriği olarak veya diğer PDF okuyucularında düzenlenebilir kalan bir FreeText ek açıklaması olarak kaydedilebilir.

## Not düş ve yorum yap {#annotate}

Her işaretleme yerel bir PDF ek açıklamasıdır, bu yüzden diğer okuyucular da onu gösterir.

- **Vurgula, altını çiz, üstünü çiz, dalgalı**: metni seçin, ardından aracı seçin (veya önce aracı seçip sonra metni seçin).
- **Yapışkan not**, **serbest çizim** (kalem ve fosforlu kalem ön ayarları, çizgiler için bir silgi), **şekiller** (dikdörtgen, elips, çizgi, ok, çoklu çizgi, çokgen, bulut) ve **damgalar** (Approved, Draft ve Confidential gibi ön ayarlar, özel metin veya bir görüntü).
- **Ölçüm**: bilinen bir mesafeden bir ölçek belirleyin, ardından mesafeyi, çevreyi ve alanı ölçün. Sonuç, etiketiyle birlikte bir ölçüm ek açıklaması olarak saklanır.
- **Yorumlar paneli**: her ek açıklamayı yazar, tarih, durum ve yanıtlarıyla listeler ve ona atlar. Yanıtlar ve durum değişiklikleri (kabul edildi, reddedildi, tamamlandı, iptal edildi) dosyaya kaydedilir.
- PDF'de zaten bulunan ek açıklamalar seçilebilir. Onları yeni olanlar gibi taşıyın, yeniden boyutlandırın, yeniden biçimlendirin, düzenleyin veya silin.

## Form doldur ve oluştur {#forms}

Form alanları olan bir PDF bir başlık gösterir ve alanları vurgular. Doldurmak için bir alana tıklayın: metin (tek satır, çok satır, tarak), onay kutuları, radyo düğmeleri, açılır listeler ve liste kutuları. Değerler, dosyanın gerçek dışa aktarma değerleriyle alan adına göre kaydedilir.

**Form** aracı alanları oluşturur, düzenler ve siler: metin, onay kutusu, radyo grubu, açılır liste, liste kutusu, imza yer tutucusu ve düğme. Her birinin bir adı, araç ipucu, zorunlu ve salt okunur işaretleri, bir varsayılan değeri, seçenekleri (gösterilen etiket ve kaydedilen değer) ve yazı tipi ayarları vardır. Bir radyo grubunun tek bir düğmesini silmek yalnızca o düğmeyi kaldırır. Mevcut bir adı yeniden kullanan yeni bir alan değerini paylaşır ve düzenleyici sizi uyarır.

Alan betikleri ve hesaplamalar çalışmaz ([sınırlamalara](#limits) bakın).

## İmzala {#sign}

İki tür imza vardır ve birbirinden farklı şeylerdir.

**Görsel imza.** Bir imza, baş harfler veya bugünün tarihini çizin, yazın ya da yükleyin, ardından yerleştirmek için sayfaya tıklayın. Bu sayfadaki bir resimdir, kriptografik bir imza değildir. Kaydedilen imzalar yalnızca bu tarayıcıda kalır. Boş bir imza alanına tıklamak onun için imza panosunu açar.

**Sertifika imzası.** **Sertifikayla imzala**'yı seçin, bir `.p12` veya `.pfx` dosyası (en fazla 100 KB) ve parolasını yükleyin, ardından nereye gideceğini seçin: mevcut boş bir imza alanı, çizdiğiniz yeni bir kutu veya görünmez. Neden, konum ve iletişim bilgisi isteğe bağlıdır. İmza, kaydın son adımı olarak eklenir; böylece belgedeki diğer her şey önce kesinleşir. Sertifika ve parolası yalnızca o tek kayıt için kullanılır, asla saklanmaz ve bir kurtarma taslağına asla yazılmaz.

**İmzalar** paneli, bir PDF'de zaten bulunan imzaları listeler: imzalayan, imzalama zamanı, içeriğin bozulmamış olup olmadığı, imzadan sonra bir şeyin değişip değişmediği ve imzanın belgenin tamamını kapsayıp kapsamadığı. Dosyanın kendi verisini okur. Sertifikanın güvenilir bir otoriteye zincirlendiğini denetlemez ve asla ağ isteği yapmaz (iptal veya zaman damgası sorgusu yok).

Dijital imza taşıyan bir PDF'yi kaydetmek dosyayı yeniden yazar ve bu da o imzayı geçersiz kılar. Düzenleyici önce onayınızı ister.

## Karart {#redact}

Karartma, kaydettiğinizde içeriği kalıcı olarak kaldırır. Neyin kaldırılacağını işaretleyin, listeyi **Karartmalar** panelinde gözden geçirin, ardından kaydedin. İşaretler varsa düzenleyici onay ister.

Şu yollarla işaretleyebilirsiniz:

- **Bir alan çizerek.** Kutunun dokunduğu her şey kaldırılır.
- **Metin seçerek.** Yalnızca seçilen karakterler kaldırılır, bu yüzden dar satır aralığındaki komşu satırlar korunur.
- Aramadaki **Tüm eşleşmeleri karart**. Sunucu dosyayı kayıt anında yeniden arar ve düzenleyicinin sayısının gösterdiğinden birkaç eşleşme fazla veya eksik bulabilir.

Karartmanın kaldırdıkları:

- Her işaretin altındaki metin, görüntü pikselleri ve vektör çizimleri. Kutu, seçtiğiniz renkle ve isteğe bağlı bindirme metniyle doldurulur.
- Bir işarete değen ek açıklamalar, form alanları ve bağlantılar.
- Arama karartmalarında, terimin yorumlardaki, bağlantı adreslerindeki, form değerlerindeki, yer imlerindeki, eklerdeki ve belgenin özelliklerindeki ile XMP meta verilerindeki her geçişi.

Yapmadıkları:

- Bir aramada belirtmediğiniz meta verileri temizlemez. Kaydedilen dosyanın başlığını, yazarını, konusunu ve anahtar sözcüklerini temizlemek için **Belge meta verilerini de kaldır**'ı açın.
- Cihazınızdaki veya kitaplığınızdaki özgün dosyayı değiştirmez. Bir kopya kaydedin ve özgününü güvenli bir yerde tutun.
- Karartılan bir alanın içindeki metin düzenlemesi atılır ve kayıt notları bunu belirtir.

[Whiteout](#add-content) aracını yalnızca görünüm amaçlı örtmeler için kullanın. Bir whiteout kutusunun altındaki metin hâlâ dosyadadır.

## Sayfalar {#pages}

**Sayfalar** paneli küçük resimler üzerinde çalışır: sürükleyerek yeniden sıralayın, birkaçını seçin (tıklama, Shift veya Ctrl/Cmd, dokunmatikte uzun basma), döndürün, silin, çoğaltın, boş bir sayfa ekleyin (aynı boyut, A4, Letter veya özel), başka bir PDF'den ya da bir görüntüden sayfa ekleyin, bir sayfayı değiştirin veya seçimi yeni bir PDF'ye çıkarın. Bir sayfayı silmek, aynı geri alma adımında o sayfanın düzenlemelerini de kaldırır.

## Belge ayarları {#document}

- **Yer imleri**: geçerli sayfadan ekleyin, yeniden adlandırın, sürükleyerek yeniden sıralayın ve iç içe yerleştirin, silin.
- **Sayfa etiketleri** (Romen rakamları, önekler vb.) ve **meta veriler** (başlık, yazar, konu, anahtar sözcükler).
- **Ekler**: gömülü dosyaları görüntüleyin ve indirin, dosya ekleyin, kaldırın.

## Üst bilgi, alt bilgi, Bates numaraları ve filigran {#page-marks}

Her birinin canlı önizlemeli ve sayfa aralıklı bir iletişim kutusu vardır.

- Sol, orta ve sağ metinli **Üst bilgi ve alt bilgi**. `{page}`, `{pages}`, `{date}` ve `{title}` belirteçleri sayfa numarasını, sayfa sayısını, kayıt tarihini ve belge başlığını doldurur. İsteğe bağlı olarak ilk sayfayı atlayın.
- Önek, sonek, başlangıç numarası, basamak sayısı ve altı köşe veya kenar konumundan biriyle **Bates numaralandırma**.
- Metin veya görüntüden **filigran**: opaklık, döndürme, ortalanmış veya döşenmiş, sayfa içeriğinin üstünde veya altında.

Bunlar kaydedilen dosyaya sayfa içeriği olarak çizilir. Kaldırılabilir ek açıklamalar değildir.

## Kaydet ve dışa aktar {#export}

**Kaydet**, düzenlenen PDF'yi indirir. Yanındaki menüde **Kitaplığa kaydet**, **İndir** ve **Yazdır** vardır. Dosyalar'dan açtığınız bir dosyadan kitaplığa kaydetmek o dosyanın yeni bir sürümünü ekler.

Kaydederken uygulanan dışa aktarma seçenekleri:

- Ek açıklamaları ve form alanlarını sayfa içeriğine **düzleştir**.
- **Meta verileri kaldır**.
- Hızlı web görüntüleme için **doğrusallaştır**.
- **Parolayla koru**: açma parolası, sahip parolası ve izinler (yazdırma, kopyalama, değiştirme, not ekleme, form doldurma).
- PDF/A için sonuç üzerinde [PDF/A Dönüştürücü](/tr/tools/pdf/pdfa-convert) aracını kullanın.

Son kayıttan gelen notlar (bir yazı tipi yedeği, atlanan bir eşleşme, artık doğrulanmayan bir imza), durum çubuğundaki uyarı sayısından listelenir.

## Taranmış PDF'ler: düzenlenebilir yap {#ocr}

Bir PDF tarama olduğunda düzenleyici **Düzenlenebilir yap** seçeneğini sunar. OCR dilini seçin; düzenleyici metni tanır ve sonucu yeni temel belge olarak yeniden yükler. Bunu yapmak geri alma geçmişinizi sıfırlar ve düzenleyici başlamadan önce sizi uyarır. Bundan sonra tanınan sözcükler diğer metinler gibi düzenlenebilir. OCR, sunucunuzdaki OCR motorunu gerektirir; bu, [OCR PDF](/tr/tools/pdf/ocr-pdf) aracının kullandığı motorun aynısıdır.

## Karşılaştır {#compare}

Üst çubukta **Başka bir PDF ile karşılaştır**'ı seçin, ardından cihazınızdan ikinci bir PDF seçin. Bu PDF tarayıcınızda kalır ve asla yüklenmez; parola korumalı olan parolasını ister. Açık belge, kaydedilmemiş düzenlemeleriniz olmadan, açıldığı haliyle karşılaştırılır. İki belge yan yana, sayfa sayfa birlikte kayar ve yakınlaşır. **Farklar**, kırmızıyla bir piksel farkı bindirir; **Değişiklikler** listesi sözcük düzeyindeki metin değişikliklerini gösterir ve her birine atlar. Sayfa sayıları farklı olduğunda, karşılığı olmayan sayfalar değişmiş sayılır.

## Taslaklar ve kurtarma {#drafts}

Çalışmanız her değişiklikten yaklaşık bir buçuk saniye sonra tarayıcının IndexedDB'sine kaydedilir: özgün dosya, düzenlemeler ve eklediğiniz görüntüler. Sekme kapanırsa, tarayıcı çökerse veya sunucu oturumunun süresi dolarsa, PDF Editor başlangıç sayfası geri yüklemeyi önerir ve düzenleyici oturumu saklanan özgün dosyadan kendiliğinden yeniden başlatır.

- Taslaklar yalnızca bu tarayıcıda bulunur, dosya başına bir tane, ve başlangıç sayfası en yeni beş taneyi listeler.
- Özgün dosya ile eklenen dosyaları 150 MB'ı aşan bir belge için taslak oluşturulmaz.
- Sertifikalar ve sertifika parolaları asla bir taslağa yazılmaz.
- Kaydetmeden kapatırsanız taslak silinir.
- Sunucudaki oturumlar sekmeyi kapattığınızda silinir ve [`PDF_EDITOR_SESSION_TTL_HOURS`](/tr/guide/configuration#processing-limits) etkinlik olmazsa sona erer.

Geri alma ve yineleme her işlemi kapsar ve geçmiş kayıtlardan sonra da korunur.

## Mobil {#mobile}

Telefonda aynı özellikler, araçlar, sayfalar, paneller ve özellikler için sayfalar açan bir alt çubuğun arkasındadır. Yakınlaştırmak için sıkıştırın, kaydırmak için iki parmakla sürükleyin. Bir çizim aracı etkinken tek parmak çizer, aksi halde kaydırır. Dokunmatik seçimin daha büyük tutamaçları vardır ve bir nesneye uzun basmak menüsünü açar (kopyala, çoğalt, sil, yorum yap, sırala).

## Klavye kısayolları {#shortcuts}

Mac'te Ctrl yerine Cmd kullanılır. Kısayollar, bir alana yazarken veya bir iletişim kutusu açıkken yok sayılır.

| Kısayol | Eylem |
|---|---|
| Ctrl+Z | Geri al |
| Ctrl+Shift+Z veya Ctrl+Y | Yinele |
| Ctrl+F | Belgede ara |
| Ctrl+H (Mac'te Cmd+Option+F) | Bul ve değiştir |
| Page Down, Page Up | Sonraki, önceki sayfa |
| Home, End | İlk, son sayfa |
| `+` veya `=`, `-` | Yakınlaştır, uzaklaştır |
| `0` | Sayfaya sığdır |
| Ctrl+Alt+1 | Gerçek boyut |
| Ctrl+Alt+2 | Genişliğe sığdır |
| Tab, Shift+Tab | Sayfadaki sonraki, önceki nesneyi seç (Seç aracı) |
| Enter | Seçili nesneyi düzenle, örneğin bir metin kutusunu |
| Ok tuşları | Seçimi 1 punto taşır (Shift ile 10) |
| Delete veya Backspace | Seçimi sil |
| Ctrl+C, Ctrl+X, Ctrl+V | Kopyala, kes, yapıştır. Sistem panosundan bir resim yapıştırmak onu görüntü olarak ekler |
| Ctrl+D | Seçimi çoğalt |
| Ctrl+A | Sayfadaki tüm nesneleri seç (Seç aracı) |
| Esc | Seçimi temizle, bir menüyü kapat veya çizdiğiniz şeyi iptal et |
| Enter (şekil veya ölçüm çizerken) | Şekli bitir |
| Backspace (çizerken) | Son noktayı kaldır |
| Enter, Delete, Esc (Form aracı) | Seçili alanı düzenle, sil veya seçimini kaldır |
| Sürüklerken Shift | Oranları koru veya döndürmeyi 15 dereceye oturt |
| Sürüklerken Ctrl | Yakalamayı kapat |
| Sürüklerken Alt (Seç aracı) | Metin seçmek yerine seçim kutusunu zorla |

## Sınırlar ve desteklenmeyenler {#limits}

- **Metin düzenleme aralık düzeyindedir.** Paragraf yeniden akışı yoktur. Uzun düzenlemeler yeni bir metin kutusu anlamına gelir.
- **Form JavaScript'i çalışmaz.** Hesaplanan alanlar, doğrulama ve eylemler dosyada kalır ama yürütülmez. Yazdığınız değerler olduğu gibi kaydedilir.
- **XFA formları doldurulamaz.** Düzenleyici, varsa belgenin AcroForm alanlarını gösterir ve yalnızca XFA varsa bunu söyler.
- **İmza güveni doğrulanmaz.** İmzalar paneli yalnızca bütünlüğü ve değiştirilmeyi bildirir; sertifika zinciri, iptal veya zaman damgası denetimi ve ağ erişimi yoktur.
- **Bazı belge özellikleri kayıttan sonra korunmaz.** Belge düzeyindeki JavaScript, bir `/OpenAction`, PDF portföyleri ve ek tarihleri atılır. Adlandırılmış hedefler açık sayfa hedefleri olarak yazılır. Yer imleri, sayfa etiketleri, meta veriler, XMP, isteğe bağlı içerik, görüntüleyici tercihleri ve gömülü dosyalar aktarılır.
- **Etiketli PDF'ler.** Yapı etiketleri düzenlenen sayfalarla artık eşleşmeyebilir ve kayıt notları bunu belirtir. Erişilebilirlik iyileştirmesi kapsam dışıdır.
- **Eklenen metin pakete dahil yazı tiplerini kullanır.** Eklediğiniz veya yeniden yazdığınız metin yalnızca özgün gömülü yazı tipini (mevcut aralıklar için) ya da sunucunun sahip olduğu yazı tiplerini kullanabilir: Noto Sans, Serif, Mono ve Sans CJK, ayrıca Arapça, İbranice, Devanagari, Bengalce ve Tayca, ve standart Helvetica, Times ile Courier. Kurulu olmayan bir yazı tipi bir uyarıyla en yakın olana geçer.
- Sayfalar, nesneler, eklenen dosya boyutu ve açık oturumlar üzerindeki **sınırları** yöneticiniz belirler. Sayfalar varsayılan olarak 2.000 ile sınırlıdır.
- Gerçek zamanlı iş birliği desteklenmez.

## Kendi sunucunuzda barındırma notları {#self-hosting}

- **Yazı tipleri.** İmaj, düzenleyicinin kullandığı Noto yazı tipi kümesini `/usr/share/fonts` altına kurulmuş olarak içerir. Kendi imajınızı derliyorsanız Noto Sans, Noto Serif, Noto Sans Mono, CJK ailelerini ve yukarıdaki yazı sistemi yazı tiplerini kurun veya `PDF_EDITOR_FONT_DIRS` değişkenini bunları barındıran dizinlere yönlendirin. Eksik yazı tipleri bir uyarıyla standart yazı tiplerine düşer, bir kaydı başarısız kılmaz.
- **İmzalama.** Sertifika imzalama ve imza doğrulama, imajda gelen sunucunun Python ortamında çalışır.
- **OCR.** Düzenlenebilir yap, OCR araçlarıyla aynı OCR motorunu kullanır.
- **Sınırlar ve oturumlar.** [Yapılandırma](/tr/guide/configuration#processing-limits) sayfasındaki `PDF_EDITOR_*` değişkenleri sayfa, nesne, eklenen dosya ve düzenleme belgesi sınırlarını, bir kullanıcının kaç oturum açık tutabileceğini, boştaki bir oturumun ne kadar süreceğini ve yazı tiplerinin nerede aranacağını belirler.
- **İzinler.** Düzenleyici, diğer PDF araçlarıyla aynı araç erişim kurallarının arkasındadır; bu yüzden PDF Editor aracına erişimi olmayan bir rol açamaz veya kaydedemez.
- **Depolama.** Oturumlar ve eklenen dosyaları yapılandırdığınız nesne depolamada bulunur ve süresi dolduktan sonra temizlik taramasıyla kaldırılır.
