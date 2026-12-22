---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 51de86e4f0fe
i18n_hash_version: 2
---
# Windows için SnapOtter {#snapotter-for-windows}

SnapOtter'ın masaüstü uygulaması, Docker imajındaki araçların aynısını Docker olmadan kendi bilgisayarınızda çalıştırır. SnapOtter'ı Windows ile birlikte gelen Linux için Windows Alt Sistemi olan WSL 2 içinde çalıştırır ve ona yalnızca SnapOtter penceresi erişebilir. 64 bit Intel ve AMD bilgisayarlar için derlenmiştir ve Windows 10 22H2 (derleme 19045) üzerinde test edilmiştir.

## Gereksinimler {#requirements}

- x64 bir bilgisayarda Windows 11 veya Windows 10 sürüm 2004 (derleme 19041) ya da sonrası. Arm üzerinde Windows henüz desteklenmez.
- WSL 2. Kurulu değilse SnapOtter sizin için kurmayı önerir ([İlk çalıştırma](#first-run) bölümüne bakın).
- Açık donanım sanallaştırması (Intel VT-x veya AMD-V). Çoğu bilgisayarda zaten açıktır.
- İlk kurulum için yaklaşık 16 GB boş disk alanı: 2,7 GB indirme, açıldığında 8,4 GB ve çalışmak için 5 GB boşluk.
- 8 GB veya daha fazla RAM. Metin tanıma (OCR) ve yapay zekâ araçları için WSL'nin en az 4,5 GB belleği olması gerekir.

## Kurulum {#install}

1. Yükleyiciyi [indirme sayfasından](https://snapotter.com/download) indirin (doğrudan bağlantı: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) ve açın. Yalnızca kullanıcınız için kurulur ve yönetici hakkı istemez.
2. SnapOtter'ı Başlat menüsünden açın.

### SmartScreen {#smartscreen}

Yükleyici Azure Artifact Signing ile imzalanmıştır. Windows SmartScreen itibarı yayıncı ve dosya başına oluşturur; bu yüzden yeni bir sürüm genç olduğu sürece hâlâ "Windows protected your PC" veya "unrecognized app" diyebilir. Öyleyse yükleyiciye sağ tıklayın, **Properties** öğesini açın ve **Digital Signatures** sekmesinde imzanın geçerli olduğunu ve imzalayanın CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. olduğunu kontrol edin. Ardından **More info** ve **Run anyway** öğelerini seçin. Dosyanın yayımladığımız dosya olduğundan emin olmak için önce [indirmeyi doğrulayın](#verify).

### İndirmenizi doğrulayın {#verify}

Her sürümde kurulum dosyalarının yanında bir `SHA256SUMS` dosyası bulunur. İndirme sayfası, adı sağlama toplamı dosyasıyla eşleşen sürümlü yükleyiciye bağlanır. PowerShell'de:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Sonucu `SHA256SUMS` içindeki o dosyaya ait satırla karşılaştırın. Sağlama toplamı dosyası ayrıca [minisign](https://jedisct1.github.io/minisign/) ile imzalanmıştır (`SHA256SUMS.minisig`); genel anahtar, depodaki [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) içinde base64 ile çözülmüş `current` değerinin ikinci satırıdır.

## İlk çalıştırma {#first-run}

İlk açılışta bilgisayarınız denetlenir, ardından SnapOtter'ın çalışma zamanı indirilir (yaklaşık 2,7 GB), imzası ve sağlama toplamı doğrulanır ve açılır. Test dizüstümüzde (16 GB RAM'li Intel Core i7-8550U) ilk çalıştırmanın tamamı hızlı bir yerel ağda yaklaşık 4 dakika sürdü. Bunun çoğunu indirme hızınız belirler.

Uygulama yeni sürümleri denetler. Bunu SnapOtter menüsünden kapatabilirsiniz ([Güncellemeler](#updates) bölümüne bakın).

Kurulum ekranında **Share anonymous usage and crash reports** onay kutusu bulunur. Dosya adı, dosya içeriği veya kişisel bilgi göndermez ve bunu daha sonra Settings'ten değiştirebilirsiniz.

WSL henüz kurulu değilse SnapOtter bir **Install WSL** kartı gösterir. Kurulum yönetici izni ister ve ardından yeniden başlatma gerektirir. **Restart now** seçin veya kendiniz yeniden başlatmak için **Later** seçin. Yeniden oturum açtıktan sonra SnapOtter tekrar açılır ve kaldığı yerden devam eder.

## Başlatma ve kapatma {#startup-and-shutdown}

Kurulumdan sonra SnapOtter test dizüstünde yaklaşık 30 saniyede hazır olur. Pencereyi kapatmak her şeyi yaklaşık 5 saniyede düzgünce durdurur.

## Dosya açma {#open-files}

SnapOtter, araçlarının kabul ettiği dosya türleri için Windows'un **Open With** menüsünde görünür. Desteklenen bir dosyayı bu şekilde açmak, SnapOtter zaten çalışıyor olsa bile SnapOtter penceresini öne getirir ve dosyayı uygun bir araca yükler. Bir dosyayı SnapOtter penceresine sürüklemek onu açık aracın yükleme alanına bırakır.

## Bellek ve yapay zekâ araçları {#memory-and-ai}

WSL'nin tüm Linux dağıtımlarınız ve Docker Desktop tarafından paylaşılan tek bir bellek sınırı vardır. Bu sınır `%USERPROFILE%\.wslconfig` içinde ayarlanır ve varsayılan olarak RAM'inizin yarısıdır. WSL'nin belleği 4,5 GB'ın altındaysa SnapOtter, OCR ve yapay zekâ araçlarının çalışmayacağını söyleyen bir kart gösterir. Şunları yapabilirsiniz:

- **WSL'nin daha fazla bellek kullanmasına izin verin.** SnapOtter, `.wslconfig` dosyasını yalnızca WSL'yi yeniden başlattığını anladığınızı belirten kutuyu işaretlerseniz değiştirir. Bu yeniden başlatma diğer Linux dağıtımlarınızı ve Docker Desktop'ı kısa süre durdurur. SnapOtter önce dosyanın bir yedeğini yanına kaydeder (`.wslconfig.snapotter-<time>.bak`).
- **OCR ve yapay zekâ olmadan devam edin.** Geri kalan her şey çalışır.

Kendiniz değiştirmek için `%USERPROFILE%\.wslconfig` içinde `[wsl2]` altına `memory=` ayarlayın, ardından `wsl --shutdown` komutunu çalıştırın:

```ini
[wsl2]
memory=6GB
```

OCR, WSL'nin 12 GB kullanabildiği 16 GB'lık test dizüstünde çalıştı.

## Windows'ta göreceğiniz şeyler {#what-youll-see}

- **SnapOtter** adlı bir Linux dağıtımı Windows Terminal'in profil listesinde ve Dosya Gezgini'nde **Linux** altında görünür. SnapOtter çalışma zamanını ve dosyalarınızı barındırır. Yerinde bırakın: kaldırmak SnapOtter kitaplığınızı siler.
- SnapOtter yalnızca kendi dağıtımına dokunur. Bellek kartında onayladığınız WSL yeniden başlatması dışında diğer dağıtımlarınızı başlatmaz, durdurmaz veya değiştirmez.
- Dağıtım C: sürücünüze erişemez ve Windows programlarını başlatamaz. SnapOtter ikisini de onun için kapatır.

## Disk alanı {#disk-space}

SnapOtter dağıtımı her şeyi tek bir sanal diskte, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx` içinde tutar; bu disk SnapOtter'ı kullandıkça büyür. SnapOtter bu diski seyrek (sparse) olarak işaretler; böylece içindeki dosyalar silindiğinde Windows alanı geri alır. WSL buna yalnızca disk kullanımda değilken izin verir; bu yüzden başka bir dağıtım veya Docker Desktop WSL'yi çalışır durumda tutuyorsa bu, WSL'nin ilk kez boşta kaldığı anda gerçekleşir. WSL seyrek diskleri deneysel olarak adlandırır.

## Güncellemeler {#updates}

SnapOtter başladıktan bir dakika sonra ve ardından günde bir kez yeni sürüm için `dl.snapotter.com` adresini denetler. İstek hiçbir tanımlayıcı taşımaz ve analizden ayrıdır: SnapOtter menüsündeki **Check for Updates Automatically** ile kapatın, istediğiniz zaman **Check for Updates…** kullanın. Yeni bir sürüm olduğunda SnapOtter bir şey indirmeden önce sorar. İndirmenin imzasını doğrular, yükleyiciyi çalıştırır ve işlem bitince SnapOtter yeniden başlar. Bir iş veya yükleme gibi hâlâ çalışan bir şey varsa önce yeniden sorar. Kitaplığınız SnapOtter dağıtımında kalır.

## Düşük disk alanı {#low-disk}

SnapOtter, verilerini tutan sürücüdeki boş alanı denetler. 5 GB'ın altında uyarı gösterir. 2 GB'ın altında, yazmalar başarısız olmaya başlamadan önce çalışma zamanını durdurur; yer açıp **Try again** seçtiğinizde yeniden başlatır.

## Dosyalar nerede duruyor {#where-things-live}

| Ne | Nerede |
|---|---|
| Uygulama, günlükler ve ayarlar | `%LOCALAPPDATA%\SnapOtter\` |
| Çalışma zamanı ve dosyalarınız | `%LOCALAPPDATA%\SnapOtter\wsl\` içindeki WSL diski |
| Uygulamadan indirdiğiniz dosyalar | İndirilenler klasörünüz |

## Neyi korur, neyi korumaz {#security-limits}

- Uygulamayı yalnızca SnapOtter'ın kendi penceresi kullanabilir. Yalnızca `127.0.0.1` üzerinde dinler, tarayıcınızdaki web sayfalarından gelen istekleri reddeder ve her açılışta yeni bir oturum anahtarı alır.
- Bilgisayardaki diğer Windows kullanıcı hesapları o anahtar olmadan onu kullanamaz ve WSL dağıtımları onları oluşturan kullanıcıya aittir.
- Kendi kullanıcınız olarak çalıştırdığınız diğer programlara karşı koruma sağlamaz. Onlar zaten dosyalarınızı okuyabilir ve SnapOtter dağıtımını `wsl -d SnapOtter` ile açabilirler; bu da onlara çalışma zamanını, kitaplığınızı, çalışan uygulamanın oturum anahtarını ve veritabanı parolalarını verir.

## Sorun giderme {#troubleshooting}

- Yükleyiciyi açarken **"Windows protected your PC"**: [SmartScreen](#smartscreen) bölümüne bakın.
- **"Update Windows to run SnapOtter"**: SnapOtter, Windows 10 sürüm 2004 (derleme 19041) veya sonrasını gerektirir. En son Windows güncellemelerini kurun, ardından SnapOtter'ı yeniden açın.
- **"SnapOtter doesn't run on Windows on Arm yet"**: uygulama bir x64 bilgisayar gerektirir. SnapOtter'ı yine de başka bir bilgisayarda [Docker](/tr/guide/getting-started) ile çalıştırabilirsiniz.
- **"Turn on virtualization to run SnapOtter"**: bilgisayarınızın aygıt yazılımı ayarlarına yeniden başlatın (genellikle açılışın hemen ardından F2, F10, Del veya Esc), Intel Virtualization Technology (VT-x), AMD-V veya SVM Mode seçeneğini açın, ardından SnapOtter'ı yeniden açın. Zaten açıksa "Turn Windows features on or off" bölümünü açın ve Virtual Machine Platform'u işaretleyin.
- Yeniden başlatmadan sonra **"WSL still isn't ready"**: PowerShell'i yönetici olarak açın, `wsl --install --no-distribution` komutunu çalıştırın, Windows isterse yeniden başlatın, ardından SnapOtter'ı yeniden açın.
- **"WSL localhost forwarding is off"**: `%USERPROFILE%\.wslconfig` dosyanızda `localhostForwarding=false` var; bu yüzden pencere WSL içindeki SnapOtter'a erişemiyor. Aşağıdaki satırlarla değiştirin, `wsl --shutdown` komutunu çalıştırın, ardından **Check again** seçin.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: [Bellek ve yapay zekâ araçları](#memory-and-ai) bölümüne bakın.
- **"Port 1349 is in use"**: portu kullanan programı kapatıp **Try again** düğmesine tıklayın veya **Use a different port** düğmesine tıklayın. Yeni bir port, pencerenin sakladığı tercihleri sıfırlar; örneğin tema, dil, kayıtlı imzalar ve düzenleyicinin otomatik kaydı.
- **Başka herhangi bir sorun**: hata kartında kullanıcı adınızı ve ana klasörünüzü hariç tutan **Copy diagnostics** ile çalışma zamanını yeniden indirip dosyalarınızı koruyan **Repair runtime** bulunur.

## Kaldırma {#uninstall}

Uygulama yüklüyken çalışma ortamını, dosyaları ve ayarları kaldırmak için SnapOtter menüsünden **SnapOtter Verilerini Kaldır…** seçeneğini seçin. Onay ister, SnapOtter'ı durdurur, SnapOtter dağıtımını ve diskini kaldırır ve kurulum ekranını yeniden açar. Diğer dağıtımlarınıza dokunulmaz.

**Settings > Apps** öğesini açın, **SnapOtter** öğesini seçin ve **Uninstall** seçeneğini seçin. Kaldırıcı, uygulama verilerinin silinip silinmeyeceğini sorar:

- Kitaplığınızı korumak için kutuyu işaretsiz bırakın. SnapOtter dağıtımı ve diski kalır, SnapOtter'ı yeniden kurmak onları tekrar kullanır.
- Her şeyi, SnapOtter dağıtımı ve diski dahil, kaldırmak için işaretleyin. Diğer dağıtımlarınıza dokunulmaz.
