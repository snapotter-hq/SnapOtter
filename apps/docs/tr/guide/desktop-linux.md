---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 030feba29474
i18n_hash_version: 2
---
# Linux için SnapOtter {#snapotter-for-linux}

SnapOtter'ın masaüstü uygulaması, Docker imajındaki araçların aynısını Docker olmadan kendi bilgisayarınızda çalıştırır. 64 bit Intel ve AMD işlemcili Linux için derlenmiştir ve Ubuntu 24.04 üzerinde test edilmiştir.

## Kurulum {#install}

Üç kurulum yolu vardır ve hepsi aynı uygulamayı verir. `.deb` paketi ve AppImage [indirme sayfasından](https://snapotter.com/download) gelir; doğrudan bağlantılar `https://dl.snapotter.com/latest/snapotter_amd64.deb` ve `https://dl.snapotter.com/latest/SnapOtter.AppImage` dosyalarıdır. Aşağıdaki örneklerde sürüm numaraları görünür; kaydettiğiniz dosyanın adını kullanın.

- **`.deb` (önerilir)**: Ubuntu, Debian ve türevleri için:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt deposu**: `apt upgrade` SnapOtter'ı güncel tutsun istiyorsanız. İsteğe bağlıdır: `.deb` paketini kurmak depoyu eklemez. Ubuntu 24.04, Debian 12 ve sonrasında:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  Anahtar yalnızca bu depoyu doğrular, çünkü `Signed-By` onu yalnızca bu kaynağa bağlar. Depoyu kullanmayı bırakmak için `/etc/apt/sources.list.d/snapotter.sources` ve `/etc/apt/keyrings/snapotter.asc` dosyalarını silin.

- **AppImage**: diğer dağıtımlar için. Çalıştırılabilir yapıp başlatın:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  `No suitable fusermount binary found` hatasını verirse FUSE 3'ü kurun (Ubuntu'da `sudo apt install fuse3`). Ya da `--appimage-extract-and-run` ile çalıştırın; bu seçenek her başlatışta yaklaşık 270 MB'ı `/tmp` altına açar.

## İlk çalıştırma {#first-run}

İlk açılışta SnapOtter'ın çalışma zamanı indirilir (yaklaşık 2,5 GB), imzası ve sağlama toplamı doğrulanır ve yaklaşık 7,5 GB olarak açılır. Yaklaşık 15 GB boş alan bulundurun. Sonraki açılışlar birkaç saniye sürer ve ağ gerektirmez.

Uygulama yeni sürümleri denetler. Bunu SnapOtter menüsünden kapatabilirsiniz ([Güncellemeler](#updates) bölümüne bakın).

Kurulum ekranında **Share anonymous usage and crash reports** onay kutusu bulunur. Dosya adı, dosya içeriği veya kişisel bilgi göndermez ve bunu daha sonra Settings'ten değiştirebilirsiniz.

### Tek seferlik izin (Ubuntu 24.04 ve sonrasında AppImage) {#sandbox-permission}

SnapOtter dosyalarınızı bir korumalı alan (sandbox) içinde işler (bubblewrap projesinden `bwrap`). Ubuntu 24.04 ve sonrası, gereken korumalı alan türünü kısıtlar; bu yüzden bir şeyin bu izni vermesi gerekir.

- `.deb` paketi, `bwrap`'nin kendi kopyasını `/usr/lib/snapotter/bwrap` konumunda ve bir AppArmor profilini `/usr/share/snapotter/snapotter-bwrap.apparmor` konumunda getirir. Korumalı alanı kısıtlayan sistemlerde (Ubuntu 24.04 ve sonrası) paket profili `/etc/apparmor.d/snapotter-bwrap` konumuna kopyalar ve sizin yerinize yükler.
- AppImage sistem genelinde dosya kuramaz, bu yüzden bir kez sorar. **Add the permission** düğmesine tıklayın ve parolanızı girin. Aynısını bir terminalden şöyle yapabilirsiniz:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  `pkexec` kullanarak `bwrap`'nin bir kopyasını `/usr/local/lib/snapotter/bwrap` konumuna yerleştirir ve sistemin AppArmor'u profili kabul ettiğinde profili `/etc/apparmor.d/snapotter-bwrap-local` konumuna kurar. Profil yalnızca o dosyayı adlandırır, bu yüzden `/usr/bin/bwrap` eskisi kadar kısıtlı kalır.

Korumalı alanı kısıtlamayan dağıtımlarda bu adımların hiçbiri gerekmez.

## Dosya açma {#open-files}

SnapOtter, araçlarının kabul ettiği dosya türleri için dosya yöneticinizin **Open With** menüsünde görünür. Desteklenen bir dosyayı bu şekilde açmak veya komut satırında `snapotter <file>` ya da `./SnapOtter-<version>.AppImage <file>` ile vermek çalışan pencereyi öne getirir ve dosyayı uygun bir araca yükler. Bir dosyayı SnapOtter penceresine sürüklemek onu açık aracın yükleme alanına bırakır.

## İndirmenizi doğrulayın {#verify}

Her sürümde kurulum dosyalarının yanında bir `SHA256SUMS` dosyası bulunur; `.deb` ve AppImage için de minisign imzaları vardır. [İndirme sayfasındaki](https://snapotter.com/download) sürümlü bağlantıları kullanın, çünkü sağlama toplamı dosyası sürüm numaralı dosya adlarını listeler (`snapotter_<version>_amd64.deb`; `latest/` takma adı değil).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Sağlama toplamı dosyasının kendisini doğrulamak için [minisign](https://jedisct1.github.io/minisign/) kurun ve şunu çalıştırın:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

Genel anahtar, depodaki [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) içinde base64 ile çözülmüş `current` değerinin ikinci satırıdır. Uygulama aynı anahtarı çalışma zamanını ve güncellemelerini doğrulamak için kullanır. `.deb` veya AppImage'ı da `<file>.minisig` kullanarak aynı şekilde doğrudan doğrulayabilirsiniz.

## Güncellemeler {#updates}

SnapOtter başladıktan bir dakika sonra ve ardından günde bir kez yeni sürüm için `dl.snapotter.com` adresini denetler. İstek hiçbir tanımlayıcı taşımaz ve analizden ayrıdır: SnapOtter menüsündeki **Check for Updates Automatically** ile kapatın, istediğiniz zaman **Check for Updates…** kullanın. Yeni bir sürüm olduğunda SnapOtter bir şey indirmeden önce sorar. AppImage kendini günceller: SnapOtter indirmenin imzasını doğrular, AppImage dosyasını değiştirir ve yeniden başlar; hâlâ çalışan bir şey varsa önce yeniden sorar. `.deb` kurulumu root yetkisi olmadan kendini değiştiremez; bu yüzden SnapOtter yeni sürümü size bildirir ve bunun yerine indirme sayfasını açar.

## Dosyalar nerede duruyor {#where-things-live}

| Ne | Nerede |
|---|---|
| Çalışma zamanı, dosyalarınız, ayarlar | `~/.local/share/snapotter/` (dosyalarınız ve veritabanı içindeki `data/` klasöründe) |
| Günlükler | `~/.local/share/snapotter/logs/` |
| Uygulamadan indirdiğiniz dosyalar | İndirilenler klasörünüz |

`XDG_DATA_HOME` ayarlıysa klasör bunun yerine `$XDG_DATA_HOME/snapotter/` olur.

## Düşük disk alanı {#low-disk}

SnapOtter, verilerinizin bulunduğu yerdeki boş alanı izler. 5 GB'ın altında uyarı gösterir. 2 GB'ın altında, yazmalar başarısız olmaya başlamadan önce çalışma zamanını durdurur; yer açıp **Try again** seçtiğinizde yeniden başlatır.

## GPU {#gpu}

GPU kullanımı varsayılan olarak açıktır. NVIDIA sürücüsü kuruluysa SnapOtter GPU'yu yapay zekâ araçlarına otomatik olarak verir, kurulu değilse bunları CPU üzerinde çalıştırır. CPU'yu zorlamak için SnapOtter'dan çıkın, `~/.local/share/snapotter/shell.json` içinde `"gpu": "off"` ayarlayın ve yeniden başlatın.

## Korumalı alan neyi korur, neyi korumaz {#sandbox-limits}

- Uygulamayı yalnızca SnapOtter'ın kendi penceresi kullanabilir. Yalnızca `127.0.0.1` üzerinde dinler, tarayıcınızdaki web sayfalarından gelen istekleri reddeder ve her açılışta yeni bir oturum anahtarı alır.
- Çalışma zamanı korumalı alan içinde salt okunurdur; bu yüzden kötü amaçlı bir dosya sonraki dosyaları açan programları değiştiremez.
- Kendi kullanıcınız olarak çalıştırdığınız diğer programlara karşı koruma sağlamaz. Onlar zaten dosyalarınızı okuyabilir. Ayrıca çalışan uygulamanın oturum anahtarını (`/proc/<pid>/environ` içinden) ve `~/.local/share/snapotter/data/.embedded-db-secrets` içindeki veritabanı parolalarını da okuyabilirler.
- Korumalı alandaki süreçler kullanıcınızın grup üyeliklerini korur. Bu yalnızca korumalı alanın ana makineyle paylaştığı `/sys` ve `resolv.conf` salt okunur görünümleri için önemlidir.

## Sorun giderme {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` komutunu çalıştırın veya paketi yeniden kurun.
- **"The permission couldn't be added"** (AppImage): yeniden deneyin ve bir polkit kimlik doğrulama aracısının çalıştığını kontrol edin. `pkexec` o olmadan parolanızı isteyemez.
- **"Port 1349 is in use"**: portu kullanan programı kapatıp **Try again** düğmesine tıklayın veya **Use a different port** düğmesine tıklayın. Yeni bir port, pencerenin sakladığı tercihleri sıfırlar; örneğin tema, dil, kayıtlı imzalar ve düzenleyicinin otomatik kaydı.
- **Başka herhangi bir sorun**: hata kartında kullanıcı adınızı ve ana klasörünüzü hariç tutan **Copy diagnostics** ile çalışma zamanını yeniden indirip dosyalarınızı koruyan **Repair runtime** bulunur.

## Kaldırma {#uninstall}

Çalışma ortamını, dosyalarınızı ve ayarlarınızı uygulamanın içinden kaldırmak için SnapOtter menüsünden **SnapOtter Verilerini Kaldır…** seçeneğini seçin. Onay ister, SnapOtter'ı durdurur, verilerini ve pencere depolamasını kaldırır ve kurulum ekranını yeniden açar.

Aşağıdaki iki yoldan biriyle uygulamayı kaldırmak dosyalarınızı `~/.local/share/snapotter/` içinde bırakır. İstemiyorsanız o klasörü silin.

- **`.deb`:** paketin adı `snapotter` (indirilen dosya `snapotter_<version>_amd64.deb`). Şunu çalıştırın:

  ```bash
  sudo apt remove snapotter
  ```

  Bu, uygulamayı, `bwrap` kopyasını ve AppArmor profilini kaldırır.
- **AppImage:** `--remove-sandbox-helper` ile bir kez çalıştırın. Parolanızı ister, ardından `/usr/local/lib/snapotter/bwrap` ve `/etc/apparmor.d/snapotter-bwrap-local` dosyalarını siler. Sonra AppImage dosyasını silin. Dosyayı önce silerseniz bu ikisi geride kalır, çünkü onları başka hiçbir şey kaldırmaz.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
