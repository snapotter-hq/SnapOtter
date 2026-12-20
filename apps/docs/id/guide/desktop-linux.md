---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 438fa15be33a
i18n_hash_version: 2
---
# SnapOtter untuk Linux {#snapotter-for-linux}

Aplikasi desktop SnapOtter menjalankan alat yang sama dengan image Docker di komputer Anda sendiri, tanpa Docker. Aplikasi ini dibuat untuk Linux Intel dan AMD 64-bit dan diuji di Ubuntu 24.04.

## Instal {#install}

Ada tiga cara instalasi, dan ketiganya menghasilkan aplikasi yang sama. `.deb` dan AppImage tersedia di [halaman unduhan](https://snapotter.com/download), dan tautan langsungnya adalah `https://dl.snapotter.com/latest/snapotter_amd64.deb` dan `https://dl.snapotter.com/latest/SnapOtter.AppImage`. Nomor versi muncul pada contoh di bawah; gunakan nama file yang Anda simpan.

- **`.deb` (disarankan)** untuk Ubuntu, Debian, dan turunannya:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **Repositori apt** jika Anda ingin `apt upgrade` menjaga SnapOtter tetap mutakhir. Ini opsional: menginstal `.deb` tidak menambahkannya. Di Ubuntu 24.04, Debian 12, dan yang lebih baru:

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

  Kunci ini hanya menjamin repositori ini, karena `Signed-By` mengikatnya ke satu sumber ini saja. Untuk berhenti memakai repositori, hapus `/etc/apt/sources.list.d/snapotter.sources` dan `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** untuk distribusi lain. Jadikan file dapat dieksekusi lalu jalankan:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Jika muncul pesan `No suitable fusermount binary found`, instal FUSE 3 (`sudo apt install fuse3` di Ubuntu). Atau jalankan dengan `--appimage-extract-and-run`, yang mengekstrak sekitar 270 MB ke `/tmp` setiap kali Anda memulainya.

## Pertama kali dijalankan {#first-run}

Peluncuran pertama mengunduh runtime SnapOtter (sekitar 2,5 GB), memeriksa tanda tangan dan checksum-nya, lalu mengekstraknya menjadi sekitar 7,5 GB. Sediakan sekitar 15 GB ruang kosong. Peluncuran berikutnya hanya butuh beberapa detik dan tidak memerlukan jaringan.

Aplikasi memeriksa versi baru. Anda dapat mematikannya di menu SnapOtter (lihat [Pembaruan](#updates)).

Layar pengaturan memiliki kotak centang **Share anonymous usage and crash reports**. Opsi ini tidak mengirim nama file, isi file, atau data pribadi, dan Anda dapat mengubahnya nanti di Settings.

### Izin satu kali (AppImage di Ubuntu 24.04 ke atas) {#sandbox-permission}

SnapOtter memproses file Anda di dalam sandbox (`bwrap`, dari proyek bubblewrap). Ubuntu 24.04 dan yang lebih baru membatasi jenis sandbox yang dibutuhkan, sehingga ada yang harus memberikan izinnya.

- `.deb` menyertakan salinan `bwrap` sendiri di `/usr/lib/snapotter/bwrap` dan profil AppArmor di `/usr/share/snapotter/snapotter-bwrap.apparmor`. Pada sistem yang membatasi sandbox (Ubuntu 24.04 dan setelahnya), paket menyalin profil ke `/etc/apparmor.d/snapotter-bwrap` dan memuatnya untuk Anda.
- AppImage tidak dapat memasang file ke seluruh sistem sendirian, jadi ia meminta izin satu kali. Klik **Add the permission** lalu masukkan kata sandi Anda. Dari terminal, Anda bisa melakukan hal yang sama dengan:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Perintah ini memakai `pkexec` untuk menempatkan salinan `bwrap` di `/usr/local/lib/snapotter/bwrap` dan, jika AppArmor sistem menerima profil itu, memasangnya di `/etc/apparmor.d/snapotter-bwrap-local`. Profil itu hanya menyebut satu file tersebut, sehingga `/usr/bin/bwrap` tetap dibatasi seperti sebelumnya.

Pada distribusi yang tidak membatasi sandbox, kedua langkah ini tidak diperlukan.

## Membuka file {#open-files}

SnapOtter muncul di menu **Open With** pengelola file Anda untuk jenis file yang diterima alatnya. Membuka file yang didukung dengan cara itu, atau memberikannya di baris perintah dengan `snapotter <file>` atau `./SnapOtter-<version>.AppImage <file>`, membawa jendela yang sedang berjalan ke depan dan memuat file ke alat yang sesuai. Menyeret file ke jendela SnapOtter menaruhnya di area unggah alat yang terbuka.

## Verifikasi unduhan Anda {#verify}

Setiap rilis memiliki file `SHA256SUMS` di samping installer, dan `.deb` serta AppImage memiliki tanda tangan minisign. Gunakan tautan berversi dari [halaman unduhan](https://snapotter.com/download), karena file checksum mencantumkan nama file berversi (`snapotter_<version>_amd64.deb`, bukan alias `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Untuk memeriksa file checksum itu sendiri, instal [minisign](https://jedisct1.github.io/minisign/) lalu jalankan:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

Kunci publiknya adalah baris kedua dari nilai `current` yang didekodekan base64 di [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) dalam repositori. Aplikasi memakai kunci yang sama untuk memeriksa runtime dan pembaruannya. Anda dapat memverifikasi `.deb` atau AppImage secara langsung dengan cara yang sama, memakai `<file>.minisig`.

## Pembaruan {#updates}

SnapOtter memeriksa `dl.snapotter.com` untuk versi baru satu menit setelah dimulai, lalu sekali sehari. Permintaan itu tidak membawa pengenal apa pun dan terpisah dari analitik: matikan dengan **Check for Updates Automatically** di menu SnapOtter, dan gunakan **Check for Updates…** kapan saja. Saat ada versi baru, SnapOtter bertanya sebelum mengunduh apa pun. AppImage memperbarui dirinya sendiri: SnapOtter memeriksa tanda tangan unduhan, mengganti file AppImage, dan memulai ulang, serta bertanya lagi lebih dulu jika masih ada yang berjalan. Instalasi `.deb` tidak dapat mengganti dirinya tanpa root, jadi SnapOtter memberi tahu Anda tentang versi baru dan membuka halaman unduhan.

## Lokasi berbagai hal {#where-things-live}

| Apa | Di mana |
|---|---|
| Runtime, file Anda, pengaturan | `~/.local/share/snapotter/` (file dan database Anda ada di folder `data/` di dalamnya) |
| Log | `~/.local/share/snapotter/logs/` |
| File yang Anda unduh dari aplikasi | folder Downloads Anda |

Jika `XDG_DATA_HOME` diatur, foldernya adalah `$XDG_DATA_HOME/snapotter/`.

## Ruang disk menipis {#low-disk}

SnapOtter memantau ruang kosong di tempat data Anda disimpan. Di bawah 5 GB, SnapOtter menampilkan peringatan. Di bawah 2 GB, SnapOtter menghentikan runtime sebelum penulisan mulai gagal, lalu memulainya lagi setelah Anda mengosongkan ruang dan memilih **Try again**.

## GPU {#gpu}

Penggunaan GPU aktif secara default. Dengan driver NVIDIA terpasang, SnapOtter menyerahkan GPU ke alat AI-nya secara otomatis, dan tanpa driver, alat itu berjalan di CPU. Untuk memaksa CPU, keluar dari SnapOtter, atur `"gpu": "off"` di `~/.local/share/snapotter/shell.json`, lalu mulai lagi.

## Apa yang dilindungi sandbox, dan apa yang tidak {#sandbox-limits}

- Hanya jendela SnapOtter sendiri yang dapat menggunakan aplikasi. Aplikasi hanya mendengarkan di `127.0.0.1`, menolak permintaan dari halaman web di browser Anda, dan mendapat kunci sesi baru setiap kali diluncurkan.
- Runtime bersifat hanya-baca di dalam sandbox, sehingga file berbahaya tidak dapat mengubah program yang membuka file berikutnya.
- Sandbox tidak melindungi dari program lain yang Anda jalankan sebagai pengguna Anda sendiri. Program itu sudah dapat membaca file Anda. Mereka juga dapat membaca kunci sesi aplikasi yang sedang berjalan (dari `/proc/<pid>/environ`) dan kata sandi database di `~/.local/share/snapotter/data/.embedded-db-secrets`.
- Proses sandbox mempertahankan keanggotaan grup pengguna Anda. Hal itu hanya berpengaruh pada tampilan hanya-baca `/sys` dan `resolv.conf` yang dibagikan sandbox dengan host.

## Pemecahan masalah {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): jalankan `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`, atau instal ulang paketnya.
- **"The permission couldn't be added"** (AppImage): coba lagi, dan pastikan agen autentikasi polkit sedang berjalan. `pkexec` tidak dapat meminta kata sandi Anda tanpanya.
- **"Port 1349 is in use"**: tutup program yang memakainya lalu klik **Try again**, atau klik **Use a different port**. Port baru mengatur ulang preferensi yang disimpan jendela, seperti tema, bahasa, tanda tangan tersimpan, dan simpan otomatis editor.
- **Hal lain**: kartu galat memiliki **Copy diagnostics**, yang tidak menyertakan nama pengguna dan folder home Anda, serta **Repair runtime**, yang mengunduh ulang runtime dan tetap menyimpan file Anda.

## Hapus instalasi {#uninstall}

Untuk menghapus runtime, file, dan pengaturan Anda dari dalam aplikasi, pilih **Hapus Data SnapOtter…** di menu SnapOtter. Menu itu meminta konfirmasi, menghentikan SnapOtter, menghapus data dan penyimpanan jendelanya, lalu membuka kembali layar pengaturan.

Menghapus aplikasi dengan salah satu cara di bawah ini tetap meninggalkan file Anda di `~/.local/share/snapotter/`. Hapus folder itu jika Anda tidak menginginkannya.

- **`.deb`:** paketnya bernama `snapotter` (file yang diunduh adalah `snapotter_<version>_amd64.deb`). Jalankan:

  ```bash
  sudo apt remove snapotter
  ```

  Ini menghapus aplikasi, salinan `bwrap`-nya, dan profil AppArmor-nya.
- **AppImage:** jalankan sekali dengan `--remove-sandbox-helper`. Ia meminta kata sandi Anda, lalu menghapus `/usr/local/lib/snapotter/bwrap` dan `/etc/apparmor.d/snapotter-bwrap-local`. Setelah itu, hapus file AppImage. Menghapus file lebih dulu meninggalkan kedua item tersebut, karena tidak ada yang lain yang menghapusnya.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
