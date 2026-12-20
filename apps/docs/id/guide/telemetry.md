---
description: "Data penggunaan anonim apa saja yang dikumpulkan SnapOtter, kapan data dikirim, cara pilihan penyiapan pertama desktop bekerja, dan cara admin mematikan analitik produk untuk seluruh instans."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: 192adf09635a
i18n_hash_version: 2
---

# Apa yang dikumpulkan SnapOtter {#what-snapotter-collects}

Anonymous Product Analytics aktif secara default di setiap instans. Instalasi server tidak menampilkan dialog saat pertama kali dijalankan: administrator dapat mematikannya untuk seluruh instans di Settings > System > Privacy, dan itu menghentikan semua lalu lintas analitik dan laporan crash ke PostHog dan Sentry. Aplikasi desktop bertanya saat penyiapan pertama dengan kotak yang sudah tercentang **Bagikan laporan penggunaan dan crash secara anonim**. Biarkan tercentang atau hapus centangnya sebelum memulai penyiapan; menghapus centang menjalankan runtime dengan `SNAPOTTER_ANALYTICS_DEFAULT=off`, jadi analitik dimulai dalam keadaan mati dan tidak ada yang dikirim ke PostHog atau Sentry sampai Anda menyalakannya kembali di Pengaturan.

Saat analitik aktif, SnapOtter mengirim ke PostHog alat dan pipeline apa yang dijalankan, berapa lama prosesnya, apakah berhasil, kode kesalahan, dan jumlah file, beserta ID anonim instans, versinya, arsitektur CPU, sistem operasi, jenis instalasi, dan ada tidaknya GPU. Laporan crash dikirim ke Sentry dengan nama file, path, email, dan nilai dalam tanda kutip dihapus. SnapOtter tidak pernah mengirim file Anda, nama atau path-nya, isinya, keluaran OCR atau teks hasil ekstraksi, metadata gambar, maupun identitas akun Anda. PostHog dan Sentry adalah satu-satunya tujuan untuk analitik dan laporan crash, dan saat analitik mati server tidak mengirim apa pun ke keduanya. Permintaan di luar analitik tetap terpisah: pemeriksaan pembaruan desktop yang dijelaskan di bawah, runtime dan pembaruan yang Anda pilih untuk diunduh, model dan bundel AI opsional yang diunduh dari Hugging Face, serta situs web publik SnapOtter yang dibahas dalam daftar peristiwa.

## Peristiwa yang kami kirim (saat diaktifkan) {#events-we-send-when-enabled}

- instance_started: sekali per boot, versi aplikasi, arsitektur CPU, sistem operasi, mode penerapan (`embedded`, `external`, `native`, atau `desktop`), dan ada tidaknya GPU. Di desktop juga mengirim fakta host yang dilaporkan shell aplikasi: sistem operasi host (`host_os`), format instalasi (`install_format`: `exe-nsis`, `dmg`, `appimage`, atau `deb`), backend runtime (`runtime_backend`: `wsl2`, `vz-vfkit`, atau `bwrap`), RAM dalam GB bulat (`host_ram_gb`) dan jumlah CPU (`host_cpus`), serta ruang disk kosong (`host_free_disk_gb`) sebagai batas bawah sebuah kelompok (0, 10, 25, 50, 100, 250, 500, 1000, atau 2000 GB).
- auth_login dan auth_login_failed: apakah login dengan password atau OIDC berhasil atau gagal, ditambah alasan kegagalan tetap untuk kegagalan password (tidak pernah nama pengguna atau email).
- tool_used: id alat, status, durasi, kategori, apakah ini alat AI, kode error saat gagal, dan nama langkah untuk alat yang melaporkan satu tahap secara terpisah (langkah analisis Passport Photo).
- pipeline_executed: jumlah langkah, id alat, flag batch, jumlah file, durasi, status.
- ai_bundle_action: id bundle, aksi (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, atau `imported`), durasi, dan saat instalasi gagal, kategori kegagalan dari daftar tetap (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, atau `other`). Output penginstal, path, dan pesan galat tidak pernah dikirim.
- feedback_submitted dan onboarding_survey_submitted: masukan yang dikirim dan jawaban survei penyiapan pertama, dengan sumber, id survei, dan varian perintah. Nama kontak, email, dan perusahaan hanya dikirim jika Anda mencentang kotak izin kontak.
- Penggunaan frontend: halaman alat mana yang dibuka (`tool_opened`), file ditambahkan (`file_added`, hanya jumlah), alat dimulai (`tool_started`), unduhan (`result_downloaded`), penyimpanan (`result_saved`), pencarian (`search`, hanya jumlah hasil), batch diproses (`batch_processed`), perintah dan permintaan bundle AI (`ai_bundle_prompted`, `ai_bundle_requested`), crash React yang ditangkap batas galat (`tool_client_error`), editor dibuka, alat editor digunakan, status dan alasan kegagalan ekspor editor (`editor_opened`, `editor_tool_used`, `editor_exported`), pipeline dibuka, langkah ditambahkan, disimpan, dan template dipilih (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), klik tugas pemula (`starter_job_clicked`) dan saran alat, penurunan file (`home_file_dropped`) dan saran alat (`home_tool_suggestion_clicked`) di halaman utama, perintah otomasi ditampilkan dan diterima, serta klik sponsor.
- Perintah masukan: saat perintah ditampilkan atau ditutup (`feedback_prompt_shown`, `feedback_prompt_dismissed`), dengan sumber, id survei, varian, dan jenis penutupan (`close`, `dont_ask_again`, atau `snooze`).
- Proses yang menurun: `tool_run_degraded` saat respons sinkron sebuah proses gagal setelah unggahan selesai dan browser beralih ke streaming asinkron, dengan id alat, flag batch, pemicu (`socket`, `timeout`, atau `http-<status>` seperti `http-502`), dan apakah kemajuan sudah terlihat sebelumnya.
- Tampilan halaman: `$pageview`, `$pageleave`, dan `$web_vitals` saat rute berubah. String kueri, fragmen, parameter kampanye, dan id klik iklan dihapus sebelum dikirim.
- Situs web publik SnapOtter: snapotter.com, docs.snapotter.com, dan demo.snapotter.com adalah situs pemasaran dan dokumentasi kami sendiri, terpisah dari instans Anda. Situs landing dan dokumentasi menggunakan PostHog untuk tampilan halaman, klik, replay sesi yang disamarkan, heatmap, klik mati, dan metrik web, dengan cookie pihak pertama dan tanpa spanduk persetujuan; ketiganya juga menggunakan Cloudflare Web Analytics tanpa cookie. Halaman landing mencatat `landing_cta_clicked` dengan tombol mana yang diklik, lokasinya, tautannya, dan bahasa halaman.
- Laporan crash: tipe error, pesan error yang sudah disamarkan (nama file, path, email, dan nilai dalam tanda kutip dihapus), source stack dengan basename file, dan untuk alat AI, traceback Python dengan hanya basename file.

## Yang tidak pernah kami kumpulkan {#what-we-never-collect}

- Nama file atau path
- Isi file
- Teks keluaran OCR
- Metadata gambar (EXIF)
- Teks dokumen hasil ekstraksi
- Identitas akun Anda

PostHog melihat alamat IP asal setiap permintaan, seperti server pada umumnya. Analitik browser lewat proxy `/ingest` milik instans Anda sendiri, jadi PostHog melihat alamat instans, bukan alamat pengguna akhir; peristiwa server mengirim nilai pengganti sebagai gantinya. Proyek PostHog kami membuang alamat yang dilihatnya alih-alih menyimpannya.

## Pemberitahuan pembaruan {#update-notices}

Selama analitik aktif, server menanyakan ke PostHog setiap beberapa jam rilis SnapOtter mana yang terbaru, dengan menggunakan ID anonim instans dan versinya. Jika ada rilis yang lebih baru, admin melihat pemberitahuan dengan tautan ke catatan rilis. Jika Anda menutupnya, pemberitahuan tetap tersembunyi sampai rilis berikutnya. Tidak ada yang diinstal atau diunduh untuk Anda, dan saat analitik mati server tidak pernah menanyakannya.

Aplikasi desktop bekerja dengan cara berbeda. Aplikasi ini tidak pernah bertanya ke PostHog. Sebagai gantinya, aplikasi memeriksa `dl.snapotter.com` untuk versi yang lebih baru satu menit setelah dimulai, lalu sekali sehari, dengan permintaan biasa yang tidak membawa pengenal apa pun. Pemeriksaan itu punya sakelarnya sendiri, **Check for Updates Automatically** di menu SnapOtter, yang aktif secara bawaan dan terpisah dari sakelar analitik. Jika dimatikan, SnapOtter hanya memeriksa saat Anda memilih **Check for Updates…**. Tidak ada yang diunduh atau dipasang sampai Anda memintanya.

## Mematikannya {#turning-it-off}

Admin: Settings > System > Privacy, matikan "Anonymous Product Analytics". Pengiriman berhenti seketika, untuk seluruh instans, dan tidak ada lagi yang dikirim ke PostHog maupun Sentry. Di aplikasi desktop, menghapus centang kotak **Bagikan laporan penggunaan dan crash secara anonim** saat penyiapan pertama melakukan hal yang sama sebelum runtime berjalan. Untuk membuat image yang tidak akan pernah mengirim data, setel build arg `SNAPOTTER_ANALYTICS=off`. `SNAPOTTER_TELEMETRY=off` pada environment server melakukan hal yang sama saat runtime tanpa build ulang. Mematikan analitik tidak menghentikan pemeriksaan pembaruan desktop yang dijelaskan di atas atau unduhan yang Anda mulai sendiri, seperti pembaruan dan model atau bundel AI opsional dari Hugging Face.

Untuk memulai instans baru dengan analitik yang sudah mati, tambahkan `SNAPOTTER_ANALYTICS_DEFAULT=off` ke environment server sebelum boot pertamanya. Dengan Docker Compose, letakkan di bawah `environment:` milik layanan aplikasi, karena menyetelnya hanya di `.env` tidak sampai ke container.
