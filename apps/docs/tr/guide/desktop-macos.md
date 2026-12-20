---
i18n_source_hash: 3f1030cf4668
i18n_provenance: human
i18n_output_hash: a9c241e4a215
i18n_hash_version: 2
---
# Mac için SnapOtter {#snapotter-for-mac}

SnapOtter'ın masaüstü uygulaması, Docker imajındaki araçların aynısını Docker olmadan kendi Mac'inizde çalıştırır. SnapOtter'ı, Apple'ın Virtualization çerçevesinin sağladığı küçük bir Linux sanal makinesi içinde çalıştırır ve ona yalnızca SnapOtter penceresi erişebilir. Apple silicon (M1 veya sonrası) için derlenmiştir ve macOS 14 veya sonrasını gerektirir. macOS 26 üzerinde test edilmiştir. Intel Mac'ler desteklenmez.

## Kurulum {#install}

1. Disk imajını [indirme sayfasından](https://snapotter.com/download) indirin (doğrudan bağlantı: `https://dl.snapotter.com/latest/SnapOtter.dmg`), açın ve SnapOtter'ı Applications'a sürükleyin.
2. SnapOtter'ı açın. İlk açılışta çalışma zamanı indirilir (yaklaşık 1 GB), imzası ve sağlama toplamı doğrulanır ve yaklaşık 4,5 GB olarak açılır. Test Mac'lerimizde bu açma işlemi, indirmeden sonra M2 Max'te 24 saniye, M4 MacBook Air'de 39 saniye sürdü. Yaklaşık 11 GB boş disk alanı bulundurun.

Uygulama yeni sürümleri denetler. Bunu SnapOtter menüsünden kapatabilirsiniz ([Güncellemeler](#updates) bölümüne bakın).

Kurulum ekranında **Share anonymous usage and crash reports** onay kutusu bulunur. Dosya adı, dosya içeriği veya kişisel bilgi göndermez ve bunu daha sonra Settings'ten değiştirebilirsiniz.

### Gatekeeper {#gatekeeper}

Uygulama bir Apple Developer ID ile imzalanmış ve Apple tarafından noter onayından (notarization) geçirilmiştir; bu yüzden diğer Mac uygulamaları gibi açılır. İmza kimliği "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)" şeklindedir. Denetlemek için `codesign -dv --verbose=2 /Applications/SnapOtter.app` komutunu çalıştırın ve `Authority` ile `TeamIdentifier` satırlarını okuyun. macOS, internetten indirilmiş bir uygulamayı açmak istediğinizi bir kez onaylamanızı isteyebilir. Uygulamayı doğrulayamadığını söylerse indirme büyük olasılıkla bozulmuş veya değiştirilmiştir. Silin, yeniden indirin ve [doğrulayın](#verify).

### İndirmenizi doğrulayın {#verify}

Her sürümde kurulum dosyalarının yanında bir `SHA256SUMS` dosyası bulunur. Dosya adının sağlama toplamı dosyasıyla eşleşmesi için indirme sayfasındaki sürümlü bağlantıyı kullanın:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Sonucu `SHA256SUMS` içindeki o dosyaya ait satırla karşılaştırın. Sağlama toplamı dosyası ayrıca [minisign](https://jedisct1.github.io/minisign/) ile imzalanmıştır (`SHA256SUMS.minisig`); genel anahtar, depodaki [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) içinde base64 ile çözülmüş `current` değerinin ikinci satırıdır. Notarization Apple'ın kendi denetimidir; bu yüzden disk imajının kendisinde minisign imzası yoktur.

## Başlatma ve kapatma {#startup-and-shutdown}

Kurulumdan sonra SnapOtter, M2 Max'te soğuk başlangıçtan yaklaşık 6 ila 7 saniyede (M4 Air'de 11 saniye), yakın zamanda çalıştıysa yaklaşık 5 ila 6 saniyede (Air'de 8 saniye) hazır olur. Cmd+Q ile çıkmak her şeyi yaklaşık 3 saniyede düzgünce durdurur. Mac'inizi kapatmak veya yeniden başlatmak da aynısını yapar.

Elektrik kesilirse veya yeniden başlatmaya zorlarsanız son birkaç saniyelik değişiklikleri kaybedebilirsiniz. Bir süre önce bitirdiğiniz dosyalar güvendedir.

## Dosya açma {#open-files}

SnapOtter, araçlarının kabul ettiği dosya türleri için Finder'ın **Open With** menüsünde görünür. Desteklenen bir dosyayı bu şekilde açmak, `open -a SnapOtter.app <file>` ile açmak veya Dock'taki SnapOtter simgesine sürüklemek pencereyi öne getirir ve dosyayı uygun bir araca yükler. Bir dosyayı SnapOtter penceresine sürüklemek bunun yerine aracın bırakma alanını kullanır.

## Bellek ve yapay zekâ araçları {#memory-and-ai}

SnapOtter, sanal makinesine Mac'inizin belleğinin yarısını verir; en az 4,5 GB, en fazla 8 GB:

| Mac'iniz | SnapOtter'ın sanal makinesi |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB veya daha fazla | 8 GB |

Sanal makinenin kullandığı bellek, SnapOtter'dan çıkana kadar onda kalır. 8 GB'lık bir Mac'te işiniz bitince SnapOtter'dan çıkın.

Yapay zekâ araçları Mac'inizin işlemcisinde çalışır. Apple sanal makinelere GPU erişimi vermez; bu yüzden araçlar çalışır ama bir grafik kartına göre daha yavaştır. En yüksek kalitede metin tanıma (OCR) 4,5 GB boyutunda çalışır, yani desteklenen her Mac'te çalışır.

## Disk alanı {#disk-space}

Dosyalarınız ve yapay zekâ modelleriniz tek bir disk imajında, `~/Library/Application Support/SnapOtter/vm/data.img` içinde durur. Finder bunu 256 GB gösterir, ama imaj yalnızca SnapOtter'ın yazdığı kadar yer kaplar. Get Info'yu kullanın ve "on disk" değerine bakın. İlk başlatmadan sonra yaklaşık 430 MiB'dir; OCR modellerini kurmak onu yaklaşık 860 MiB'ye çıkarır. SnapOtter'da dosya silmek alanı Mac'inize geri verir. Kayıtlı bağlantı noktaları ve güncelleme denetimleri gibi SnapOtter kabuk ayarları `~/Library/Application Support/SnapOtter/shell.json` içinde, kayıtlı tarayıcı verileri (imzalar, şablonlar, düzenleyicinin otomatik kaydı) ise `~/Library/WebKit/com.snapotter.desktop` içinde durur.

SnapOtter, disk imajının değil Mac'inizin boş alanını denetler, çünkü tükenen sayı odur. 5 GB'ın altında boş alanda uyarı gösterir. 2 GB'ın altında, yazmalar başarısız olmaya başlamadan önce sanal makineyi durdurur; yer açıp **Try again** seçtiğinizde yeniden başlatır.

## Yedekler {#backups}

SnapOtter kendi `vm/` klasörünü Time Machine dışında tutar; bu yüzden kayıtlı kitaplığınız yedeklenmez. Saklamak istediğiniz her şeyi indirin veya başka bir yolla dışarı kopyalayın.

## Ağ {#network}

Sanal makine, yapay zekâ modellerini indirmek için ihtiyaç duyduğu internete erişebilir. Mac'inizin dışındaki hiçbir şey SnapOtter'a erişemez.

## Güncellemeler {#updates}

SnapOtter başladıktan bir dakika sonra ve ardından günde bir kez yeni sürüm için `dl.snapotter.com` adresini denetler. İstek hiçbir tanımlayıcı taşımaz ve analizden ayrıdır: SnapOtter menüsündeki **Check for Updates Automatically** ile kapatın, istediğiniz zaman **Check for Updates…** kullanın. Yeni bir sürüm olduğunda SnapOtter bir şey indirmeden önce sorar. İndirmenin imzasını doğrular, uygulamayı değiştirir ve yeniden başlar. Bir iş veya yükleme gibi hâlâ çalışan bir şey varsa yeniden başlatmadan önce bir kez daha sorar.

## Dosyalar nerede duruyor {#where-things-live}

| Ne | Nerede |
|---|---|
| Uygulama | `/Applications/SnapOtter.app` |
| Çalışma zamanı, dosyalarınız, ayarlar | `~/Library/Application Support/SnapOtter/` (disk imajı içindeki `vm/` klasöründe) |
| Günlükler | `~/Library/Application Support/SnapOtter/logs/` |

## Sorun giderme {#troubleshooting}

- İlk açılışta **"SnapOtter can't be opened"**: [Gatekeeper](#gatekeeper) bölümüne bakın.
- **"Port 1349 is in use"**: portu kullanan programı kapatıp **Try again** düğmesine tıklayın veya **Use a different port** düğmesine tıklayın. Yeni bir port, pencerenin sakladığı tercihleri sıfırlar; örneğin tema, dil, kayıtlı imzalar ve düzenleyicinin otomatik kaydı.
- **Başka herhangi bir sorun**: hata kartında kullanıcı adınızı ve ana klasörünüzü hariç tutan **Copy diagnostics** ile çalışma zamanını yeniden indirip dosyalarınızı koruyan **Repair runtime** bulunur.

## Kaldırma {#uninstall}

1. SnapOtter'dan çıkın.
2. SnapOtter'ı Applications'tan Çöp Sepeti'ne (Trash) sürükleyin.
3. Verilerinizi de silmek için uygulamayı Çöp Sepeti'ne sürüklemeden önce SnapOtter menüsünden **SnapOtter Verilerini Kaldır…** seçeneğini seçin veya çıktıktan sonra `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` ve `~/Library/Preferences/com.snapotter.desktop.plist` öğelerini kaldırın. Uygulamayı yalnızca Çöp Sepeti'ne sürüklemek bunları yerinde bırakır.
