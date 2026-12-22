---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: bb7f8b34afcd
i18n_hash_version: 2
---
# SnapOtter untuk Mac {#snapotter-for-mac}

Aplikasi desktop SnapOtter menjalankan alat yang sama dengan image Docker di Mac Anda sendiri, tanpa Docker. Aplikasi ini menjalankan SnapOtter di dalam mesin virtual Linux kecil yang disediakan framework Virtualization milik Apple, dan hanya jendela SnapOtter yang dapat berkomunikasi dengannya. Aplikasi ini dibuat untuk Apple silicon (M1 atau yang lebih baru) dan membutuhkan macOS 14 atau lebih baru. Aplikasi diuji di macOS 26. Mac Intel tidak didukung.

## Instal {#install}

1. Unduh disk image dari [halaman unduhan](https://snapotter.com/download) (tautan langsung: `https://dl.snapotter.com/latest/SnapOtter.dmg`), buka, lalu seret SnapOtter ke Applications.
2. Buka SnapOtter. Peluncuran pertama mengunduh runtime (sekitar 0,9 GB), memeriksa tanda tangan dan checksum-nya, lalu mengekstraknya menjadi sekitar 5,1 GB. Di Mac uji kami, proses ekstraksi itu memakan 24 detik di M2 Max dan 39 detik di MacBook Air M4, setelah pengunduhan. Sediakan sekitar 11 GB ruang disk kosong.

Aplikasi memeriksa versi baru. Anda dapat mematikannya di menu SnapOtter (lihat [Pembaruan](#updates)).

Layar pengaturan memiliki kotak centang **Share anonymous usage and crash reports**. Opsi ini tidak mengirim nama file, isi file, atau data pribadi, dan Anda dapat mengubahnya nanti di Settings.

### Gatekeeper {#gatekeeper}

Aplikasi ditandatangani dengan Apple Developer ID dan dinotarisasi oleh Apple, sehingga terbuka seperti aplikasi Mac lainnya. Identitas penandatangannya adalah "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". Untuk memeriksanya, jalankan `codesign -dv --verbose=2 /Applications/SnapOtter.app` dan baca baris `Authority` dan `TeamIdentifier`. macOS mungkin meminta Anda mengonfirmasi satu kali bahwa Anda ingin membuka aplikasi yang diunduh dari internet. Jika muncul pesan bahwa aplikasi tidak dapat diverifikasi, kemungkinan unduhan rusak atau diubah. Hapus, unduh ulang, lalu [verifikasi](#verify).

### Verifikasi unduhan Anda {#verify}

Setiap rilis memiliki file `SHA256SUMS` di samping installer. Gunakan tautan berversi dari halaman unduhan, agar nama file cocok dengan file checksum:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Bandingkan hasilnya dengan baris untuk file itu di `SHA256SUMS`. File checksum juga ditandatangani dengan [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); kunci publiknya adalah baris kedua dari nilai `current` yang didekodekan base64 di [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) dalam repositori. Notarisasi adalah pemeriksaan milik Apple sendiri, sehingga disk image itu sendiri tidak memiliki tanda tangan minisign.

## Memulai dan menutup {#startup-and-shutdown}

Setelah pengaturan selesai, SnapOtter siap dalam sekitar 6 sampai 7 detik dari kondisi dingin di M2 Max (11 detik di M4 Air), dan sekitar 5 sampai 6 detik (8 detik di Air) jika baru saja dijalankan. Keluar dengan Cmd+Q menghentikan semuanya dengan bersih dalam sekitar 3 detik. Mematikan atau memulai ulang Mac Anda melakukan hal yang sama.

Jika listrik padam atau Anda memulai ulang paksa, Anda bisa kehilangan perubahan beberapa detik terakhir. File yang selesai beberapa saat lalu aman.

## Membuka file {#open-files}

SnapOtter muncul di menu **Open With** Finder untuk jenis file yang diterima alatnya. Membuka file yang didukung dengan cara itu, dengan `open -a SnapOtter.app <file>`, atau menyeretnya ke ikon SnapOtter di Dock membawa jendela ke depan dan memuat file ke alat yang sesuai. Menyeret file ke jendela SnapOtter menggunakan area jatuhkan milik alat.

## Memori dan alat AI {#memory-and-ai}

SnapOtter memberi mesin virtualnya setengah dari memori Mac Anda, minimal 4,5 GB dan maksimal 8 GB:

| Mac Anda | VM SnapOtter |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB atau lebih | 8 GB |

Memori yang sudah dipakai VM tetap bersamanya sampai Anda keluar dari SnapOtter. Di Mac 8 GB, keluarlah dari SnapOtter saat Anda selesai menggunakannya.

Alat AI berjalan di prosesor Mac Anda. Apple tidak memberi mesin virtual akses ke GPU, jadi alat ini tetap berfungsi tetapi lebih lambat daripada di kartu grafis. Pengenalan teks (OCR) dengan kualitas terbaik berfungsi pada ukuran 4,5 GB, sehingga berjalan di setiap Mac yang didukung.

## Ruang disk {#disk-space}

File dan model AI Anda disimpan dalam satu disk image, `~/Library/Application Support/SnapOtter/vm/data.img`. Finder menampilkannya sebesar 256 GB, tetapi ia hanya memakai ruang yang sudah ditulis SnapOtter. Gunakan Get Info dan lihat "on disk". Setelah dijalankan pertama kali, ukurannya sekitar 430 MiB, dan menginstal model OCR menaikkannya menjadi sekitar 860 MiB. Menghapus file di SnapOtter mengembalikan ruangnya ke Mac Anda. Pengaturan shell SnapOtter, seperti port yang disimpan dan pemeriksaan pembaruan, disimpan di `~/Library/Application Support/SnapOtter/shell.json`, dan data browser yang tersimpan (tanda tangan, templat, simpan otomatis editor) disimpan di `~/Library/WebKit/com.snapotter.desktop`.

SnapOtter memeriksa ruang kosong di Mac Anda, bukan di disk image, karena itulah angka yang bisa habis. Di bawah 5 GB kosong, SnapOtter menampilkan peringatan. Di bawah 2 GB, SnapOtter menghentikan VM sebelum penulisan mulai gagal, lalu memulainya lagi setelah Anda mengosongkan ruang dan memilih **Try again**.

## Cadangan {#backups}

SnapOtter mengecualikan folder `vm/` miliknya dari Time Machine, sehingga pustaka tersimpan Anda tidak dicadangkan. Unduh apa pun yang ingin Anda simpan, atau salin keluar dengan cara lain.

## Jaringan {#network}

Mesin virtual dapat menjangkau internet, yang dibutuhkan untuk mengunduh model AI. Tidak ada yang berada di luar Mac Anda yang dapat menjangkau SnapOtter.

## Pembaruan {#updates}

SnapOtter memeriksa `dl.snapotter.com` untuk versi baru satu menit setelah dimulai, lalu sekali sehari. Permintaan itu tidak membawa pengenal apa pun dan terpisah dari analitik: matikan dengan **Check for Updates Automatically** di menu SnapOtter, dan gunakan **Check for Updates…** kapan saja. Saat ada versi baru, SnapOtter bertanya sebelum mengunduh apa pun. SnapOtter memeriksa tanda tangan unduhan, mengganti aplikasi, lalu memulai ulang. Jika masih ada yang berjalan, seperti pekerjaan atau unggahan, SnapOtter bertanya lagi sebelum memulai ulang.

## Lokasi berbagai hal {#where-things-live}

| Apa | Di mana |
|---|---|
| Aplikasi | `/Applications/SnapOtter.app` |
| Runtime, file Anda, pengaturan | `~/Library/Application Support/SnapOtter/` (disk image ada di folder `vm/` di dalamnya) |
| Log | `~/Library/Application Support/SnapOtter/logs/` |

## Pemecahan masalah {#troubleshooting}

- **"SnapOtter can't be opened"** saat peluncuran pertama: lihat [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: tutup program yang memakainya lalu klik **Try again**, atau klik **Use a different port**. Port baru mengatur ulang preferensi yang disimpan jendela, seperti tema, bahasa, tanda tangan tersimpan, dan simpan otomatis editor.
- **Hal lain**: kartu galat memiliki **Copy diagnostics**, yang tidak menyertakan nama pengguna dan folder home Anda, serta **Repair runtime**, yang mengunduh ulang runtime dan tetap menyimpan file Anda.

## Hapus instalasi {#uninstall}

1. Keluar dari SnapOtter.
2. Seret SnapOtter dari Applications ke Trash.
3. Untuk menghapus data Anda juga, pilih **Hapus Data SnapOtter…** di menu SnapOtter sebelum menyeret aplikasi ke Trash, atau hapus `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` dan `~/Library/Preferences/com.snapotter.desktop.plist` setelah keluar. Hanya menyeret aplikasi ke Trash akan meninggalkannya di tempat.
