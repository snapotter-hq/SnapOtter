---
description: "Catatan rilis dan riwayat versi untuk SnapOtter. Lihat apa yang baru, ditingkatkan, dan diperbaiki di setiap rilis."
i18n_source_hash: 7569f8b732cc
i18n_provenance: machine
i18n_output_hash: 3cadad18ae16
i18n_hash_version: 2
---

# Catatan perubahan {#changelog}

## Belum dirilis {#unreleased}

### Diubah {#unreleased-changed}

- **Bundle AI yang tidak terpasang kini mengembalikan `409`.** Isi respons tidak berubah: `code: "FEATURE_NOT_INSTALLED"` dengan `feature`, `featureName`, dan `estimatedSize`. Klien yang bercabang pada `code` tidak perlu berubah; pasang bundel lalu coba lagi. (#4354)
- **Penolakan lisensi enterprise memiliki kode kesalahannya sendiri.** Respons 403 dari pemeriksaan lisensi enterprise kini membawa `code: "ENTERPRISE_REQUIRED"` alih-alih `FORBIDDEN`, sehingga klien dapat membedakannya dari izin yang hilang tanpa mengurai pesan. Statusnya tetap 403, jadi klien yang hanya memeriksa status tidak perlu berubah. (#5557)

## v2.4.0 {#v2-4-0}

Tingkatkan versi jika lebih dari satu orang menggunakan instans Anda. 2.4.0 menutup pemberitahuan keamanan dengan tingkat keparahan tinggi: hasil batch, pipeline, dan PDF ke gambar dapat diunduh oleh siapa pun yang mengetahui id pekerjaan.

Sebagian besar alat baru berasal dari masukan Anda: Optimize SVG, PDF to Markdown, Convert Font, Convert Subtitles, pengubahan ukuran halaman PDF untuk label pengiriman 4x6, penggabungan file teks, Base64, Convert Case, serta kalkulator rasio aspek dan proporsi. Konversi ke AVIF kini mempertahankan animasi, dan ada konversi video ke AVIF yang baru. Crop PDF dapat memotong halaman ke suatu area.

Host GPU menjadi lebih cepat. Instalasi native dan LXC yang hanya memiliki cuDNN dari pip diam-diam menjalankan model ONNX di CPU, dan itu sudah diperbaiki. GPU NVIDIA di bawah WSL2 terdeteksi. Sidecar AI kini mulai saat pertama digunakan dan keluar saat menganggur, yang mengembalikan sekitar 2 GB RAM di server yang tenang.

Instalasi baru tidak lagi memaksakan aturan kerumitan kata sandi. Instalasi yang ada mempertahankan aturannya sendiri.

> [!IMPORTANT]
> GHSA-jh4x-x7c5-v6vh memengaruhi 2.3.0 dan versi sebelumnya. Jika orang lain menggunakan instans Anda, atau instans dapat dijangkau dari luar jaringan Anda, tingkatkan versi.

### Keamanan {#v2-4-0-security}

- **Hasil batch, pipeline, dan PDF ke gambar dapat diunduh dengan id pekerjaan pilihan klien (GHSA-jh4x-x7c5-v6vh, tinggi).** Rute ini menggunakan `clientJobId` yang dikirim browser sebagai kunci penyimpanan, dan rute unduhan tidak memerlukan login, sehingga siapa pun yang menebak atau memperoleh id batch pengguna lain dapat mengambil hasil pengguna tersebut. Server kini memilih id sendiri, dan rute unduhan menolak file muatan internal. Terdampak: 2.3.0 dan versi sebelumnya. (#4476)
- **Token sesi disimpan sebagai hash SHA-256.** Tabel sesi sebelumnya menyimpan token mentah, sehingga siapa pun yang dapat membaca basis data, dump, atau snapshot volume dapat menggunakan ulang setiap sesi aktif. Sesi yang ada di-hash ulang selama peningkatan, jadi tidak ada yang dikeluarkan. (#4986)
- **Parameter kueri basis data tidak lagi mencapai Sentry (perbaikan privasi).** Pada 2.3.0, kueri basis data yang gagal dapat menaruh parameternya di judul laporan kerusakan, termasuk id sesi, yang berfungsi sebagai kredensial bearer. Laporan kerusakan kini hanya menyimpan teks SQL, dan koneksi basis data yang hilang dilaporkan sebagai gangguan, bukan bug. (#4676)
- **Permintaan diautentikasi sebelum isinya dibaca.** Permintaan anonim ditolak sebelum penguraian, isi login dan MFA dibatasi 16 KiB, dan isi SCIM serta pembatalan pekerjaan memiliki batas kecilnya sendiri. (#4633, #4562, #4650, #4635)
- **Perbaikan kecil**: gerbang webhook perusahaan ditegakkan, dan rute status ekspor GDPR menolak pengguna anonim. (#4459, #5398)
- **Dependensi yang ditambal**: image menjalankan Node 22.23.4 untuk CVE-2026-111497 (#4464), dan paket OpenTelemetry di venv AI pindah ke 1.45.2 untuk CVE-2026-126360 (#4654). tar, ws, dan minimatch diperbarui ke versi yang ditambal. (#5413)

### Fitur Baru {#v2-4-0-new-features}

- **Optimize SVG**: mengecilkan SVG dengan svgo dan tetap menyimpannya sebagai SVG. Compress dan Optimize for Web merasterkan SVG, jadi sebelumnya tidak ada cara untuk melakukannya. (#5076, #5299)
- **PDF to Markdown**, untuk siapa pun yang memindahkan dokumen ke wiki, situs statis, atau pipeline LLM. (#5075)
- **Convert Font** antara TTF, OTF, WOFF, dan WOFF2, dengan preset sekali klik seperti OTF ke TTF dan TTF ke WOFF2. (#5079, #5175)
- **Convert Subtitles** antara SRT, WebVTT, dan ASS, plus preset SRT ke VTT dan pilihan format keluaran di Extract Subtitles. (#5073, #5171)
- **Ubah ukuran halaman PDF**: menyesuaikan setiap halaman ke ukuran target, dibuat untuk mengubah label pengiriman Letter atau A4 menjadi label termal 4x6. (#5078)
- **Crop PDF ke area atau margin per sisi**, sehingga Anda dapat memotong halaman hingga label di salah satu sudut. (#5144, #5307)
- **Gabungkan file teks**: menggabungkan file teks, Markdown, CSV, dan log dalam urutan yang Anda tetapkan. (#5070)
- **Utilitas teks**: pengodean dan pendekodean Base64, Convert Case, kalkulator rasio aspek, dan kalkulator proporsi (aturan tiga). (#4996, #5025, #5068, #5067)
- **AVIF animasi**: mengonversi GIF atau WebP ke AVIF mempertahankan setiap bingkai, dan konversi video ke AVIF adalah fitur baru. (#5033)
- **Gambar ke GIF atau WebP animasi**: Images to Video kini dapat membuat animasi, bukan hanya MP4. (#5062)
- **Setiap pasangan format audio memiliki konverternya sendiri**, sehingga pencarian seperti "opus to mp3" atau "mp3 to ogg" menemukan alat. (#5066)
- **Text Overlay membungkus teks keterangan yang panjang**, menerima posisi khusus, dan memungkinkan Anda menyeret kotak teks di atas pratinjau. (#5044, #5285, #5333)
- **Trim Video dan Trim Audio menerima kode waktu** seperti `1:30` atau `1:02:03.5`, dan memiliki mode yang memotong dari kedua ujung sekaligus. (#4977)
- **Hapus semua metadata dari PDF**: kolom Info, XMP pada halaman dan gambar, dan opsional lampiran tersemat. (#4998, #5224, #5318)
- **Mode pemangkasan Smart Crop memiliki kontrol margin.** (#4971)
- **Kisi level saat meluruskan** di alat Rotate. (#4962)
- **Foto Sony `.hif` diterima** sebagai HEIF. (#5023)
- **Batalkan pemasangan paket AI**, baik dalam antrean maupun sedang berjalan, dan juga pemasangan Accurate OCR. Setelah pemasangan, SnapOtter menunjukkan alat yang telah dibukanya. (#4990, #5238, #5050)
- **Foto besar pada pembesaran CPU diperkecil agar muat** alih-alih ditolak, dan alat memperingatkan Anda sebelum menjalankan. (#5041, #5140)
- **pdf-to-text menawarkan OCR setelahnya** ketika beberapa halaman tidak memiliki teks yang dapat dibaca. (#5169)
- **Blok Memulai di halaman beranda** untuk instalasi baru, dan layar masuk saat pertama kali dijalankan menampilkan login default `admin` / `admin`. (#4976, #4852)
- **API status pekerjaan**: `GET /api/v1/jobs/:jobId` mengembalikan status, kemajuan, hasil, dan kesalahan. Setiap kesalahan JSON kini membawa `code` yang stabil dan `requestId`, dan setiap respons 202 memiliki header `Location`. Referensi API diterjemahkan ke semua 21 bahasa. (#4398, #4390)
- **Port dan kata sandi basis data tersemat**: image all-in-one dapat memindahkan port Postgres dan Redis serta membuat kata sandi per instalasi, untuk penyiapan `--network host`. (#4581)
- **`HOST`** menetapkan alamat tempat API mendengarkan, sehingga instalasi native dapat mengikat `127.0.0.1`. (#4574)

### Peningkatan {#v2-4-0-improvements}

- **Alat ONNX menggunakan GPU pada instalasi native dan LXC.** Ketika cuDNN hanya berasal dari roda pip, onnxruntime kembali ke CPU tanpa memberi tahu, sehingga penghapusan latar belakang dan alat ONNX lainnya berjalan lambat dan memuat ulang modelnya pada setiap permintaan. Satu panggilan penghapusan latar belakang pada RTX 4070 turun dari 14,8 detik menjadi 0,9 detik. Jika GPU kecil kini kehabisan memori di tengah pekerjaan, setel `SNAPOTTER_GPU=0` agar alat AI tetap di CPU. (#5375, #4924, #5377, #5378, #5388)
- **GPU NVIDIA di bawah WSL2 terdeteksi**, begitu juga kontainer yang hanya diberi GPU selain yang pertama. Karena itu, porsi instans yang melaporkan GPU dalam analitik anonim kami naik pada rilis ini. Ini perbaikan pengukuran, bukan pertumbuhan. (#4572, #4449)
- **Alat AI berhenti menahan memori saat menganggur.** Sidecar Python dan runtime Accurate OCR sebelumnya memakai sekitar 2 GB sejak boot. Kini keduanya mulai pada permintaan AI pertama dan keluar setelah 10 menit menganggur (`AI_SIDECAR_IDLE_TIMEOUT`). (#4802, #4814)
- **Alat wajah berjalan pada CPU x86-64 tanpa AVX.** MediaPipe dipatok ke rilis yang tidak membutuhkan AVX, dan paketnya dibangun ulang. SnapOtter kini juga dapat menolak paket lebih awal ketika CPU tidak dapat menjalankannya, alih-alih setelah unduhan beberapa GB. (#4772, #4722, #4680)
- **Erase Object berkualitas tinggi berhenti mengarang objek.** Alat ini mengisi area bertopeng dari sekitarnya terlebih dahulu lalu menyempurnakannya pada kekuatan 0,95, sehingga air yang tenang tidak lagi menumbuhkan jet ski. Setelan `SD15_INPAINT_*`-nya kini benar-benar mencapai model. (#5374, #5000, #5388)
- **Isian Erase Object lebih tajam** dan menyatu dengan sambungan. (#4905, #5016, #4643)
- **Penghapusan latar belakang di GPU**: Ultra turun ke General alih-alih gagal saat kehabisan memori, dan matting HR tidak lagi melebihi VRAM GPU kecil. (#4761, #4754)
- **Transcribe Audio dan Auto Subtitles mencoba lagi di CPU saat GPU kehabisan memori**, misalnya pada kartu yang dipakai bersama aplikasi lain, alih-alih menggagalkan pekerjaan. (#5421)
- **Unduhan model menghormati `HF_ENDPOINT`**, untuk host yang membutuhkan cermin Hugging Face. (#4967, #5243)
- **Konversi Office mempertahankan tata letaknya**: image menyertakan Carlito dan Caladea, pengganti yang kompatibel secara metrik untuk Calibri dan Cambria, dan mengalias Aptos ke Carlito. (#4880, #4927)
- **Resize default ke Fit inside**, sehingga lebar dan tinggi yang tidak proporsional menghasilkan bingkai alih-alih memotong tepi. Fit inside mengisi dengan transparansi pada format yang mendukungnya. Preset tetap memotong. (#4866, #4868)
- **Peningkatan gambar otomatis menjadi lebih baik**: menerapkan eksposur dan kontrasnya, mencerahkan subjek yang terkena cahaya belakang, mengoreksi cast warna di kedua arah, dan membiarkan foto abu-abu netral apa adanya. (#4873, #4992, #5130, #5251)
- **TIFF multi-halaman mempertahankan setiap halaman** melalui pengubahan ukuran, pemisahan, rotasi, OCR, pemangkasan pintar, dan alat keluaran TIFF lainnya. (#4851, #4865, #4883, #4931, #5105, #5108)
- **Audio mempertahankan kedalaman bitnya**: keluaran WAV dan alat filter audio mempertahankan sumber 24-bit pada 24 bit. (#5147, #5173)
- **Masukan SVG dirender pada ukuran yang Anda minta**, termasuk SVG dalam pt, persentase, dan hanya viewBox, dan rendering SVG berjalan di proses terpisah dengan batas waktu. (#4949, #5086, #5212, #5286, #5349, #5350)
- **Hapus satu file dari alat multi-file** dan urutkan ulang halaman Gambar ke PDF. Mengunduh beberapa file pustaka kini menghasilkan satu ZIP; Safari sebelumnya hanya menyimpan file terakhir. (#4876, #4891)
- **Pengaturan > Alat menyembunyikan preset yang alat dasarnya mati**, dan alat yang dinonaktifkan tetap mati untuk presetnya. (#4630, #4638, #4465)
- **Kesehatan admin melaporkan pekerjaan yang tertunda dan unggahan yang masih masuk**, dan instans yang menganggur berhenti bangun setiap satu atau dua detik untuk pekerjaan yang tidak melakukan apa-apa. (#4797, #4803)
- **Kesalahan menyebutkan apa yang terjadi** untuk mesin yang hilang, dekoder yang crash, batas memori, font PDF yang tidak terbaca, terlalu banyak piksel, dan render yang terlalu besar. Kesalahan masukan alat membawa kode yang diterjemahkan antarmuka. (#4725, #4697, #4735, #4728, #4893, #4898, #5152)
- **Halaman masuk berpindah dari nama pengguna ke kata sandi**, dan kata sandi yang dibuat lebih mudah digunakan dan disimpan. (#5389, #5088)

### Perbaikan Bug {#v2-4-0-bug-fixes}

- **Stabilize Video crash atau menulis bingkai yang rusak**, paling sering pada masukan WebM, karena bug buffer di libvidstab. Bingkai kini disalin sebelum mencapainya. (#4717, #4371)
- **Beberapa file audio gagal ditranskripsikan** dengan kesalahan dekoder. Unggahan kini dikonversi terlebih dahulu ke WAV 16 kHz. Ketika tidak ada ucapan atau teks yang ditemukan, Transcribe Audio, Auto Subtitles, dan OCR menyebutkannya alih-alih mengembalikan file kosong. (#5106, #5132)
- **Auto Subtitles pada video tanpa jalur audio gagal seperti kesalahan server.** Kini menjawab 400 dan menyebutkan bahwa video tidak memiliki audio. (#5422)
- **Accurate PDF OCR kehabisan waktu pada dokumen panjang.** Tenggatnya kini menyesuaikan jumlah halaman. (#4674, #4730)
- **SVG transparan berubah menjadi JPEG yang sepenuhnya hitam.** (#4844)
- **File TGA didekode terbalik**, dan pratinjau yang diputar EXIF tampil menyamping. (#4862, #5163)
- **Compress Video memperbesar sumber kecil** ke resolusi target. (#4520)
- **Mode cepat Trim Video mengembalikan klip lebih panjang dari rentang yang diminta**, dan jendela di bawah 0,1 detik kini ditolak dengan pesan yang jelas. (#5032, #5229)
- **Tanda air yang lebih tinggi dari gambar dasar gagal.** (#4858, #5021)
- **csv-excel dapat menghabiskan memori** pada CSV atau XLSX besar. Kedua arah kini menggunakan streaming. (#4848, #4860, #4897)
- **json-xml menulis XML tidak valid** untuk array tingkat atas dan kunci yang bukan nama XML yang valid, dan XML yang cacat dikonversi menjadi keluaran sebagian. (#4864, #4993, #4928)
- **Penghapusan mata merah dan pengurangan noise mengabaikan format keluaran.** (#4933, #4881, #4845)
- **Collage diam-diam membuang gambar berlebih.** Kini menolak jika terlalu sedikit dan memperingatkan tentang kelebihan. (#4918)
- **Bulk Rename menerima file yang bukan gambar.** (#4925)
- **PDF pindaian di pdf-to-word** menghasilkan dokumen kosong. Kini ditolak dengan tawaran OCR, dan PDF dengan font tidak terbaca tidak lagi dianggap pindaian. (#4875, #5151, #5002)
- **Batch di atas 2 GiB gagal membaca masukannya.** (#4682)
- **Alat PDF tidak berfungsi di browser lama.** (#4686)
- **Pipeline menerima langkah yang tidak dapat membaca keluaran langkah sebelumnya**, dan kemajuan melonjak dari 0 ke 100. (#4958, #4944, #4544)
- **Pintasan editor tidak melakukan apa pun di desktop jarak jauh** dan alat lain yang mengirim tombol tanpa kode tombol fisik. (#4915)
- **Pembuat barcode gagal saat autentikasi aktif.** (#5116)
- **File subtitle UTF-16 ditolak** sebagai tidak valid. (#5091)
- **Variabel numerik kosong seperti `PORT=` berarti 0**, yang mengikat port acak atau mencabut batas. Kosong kini berarti tidak disetel. (#4588)
- **`LOGIN_ATTEMPT_LIMIT=0` dan `API_KEYS_RATE_LIMIT_PER_MIN=0` memblokir setiap permintaan**, dan `LIBREOFFICE_TIMEOUT_S=0` berarti 120 detik. Ketiganya kini memperlakukan 0 sebagai tanpa batas. (#5226)
- **Image menolak unggahan ketika ruang kerja melewati 10 GB.** Image yang diterbitkan kini hadir tanpa batas ruang kerja, seperti batas lainnya. (#4867)
- **Pesan waktu tunggu untuk alat non-AI berbicara tentang GPU dan unduhan model.** (#4538)
- **Pemeriksaan kesehatan Docker mengabaikan `PORT`**, sehingga kontainer pada port lain dilaporkan tidak sehat. (#4533)
- **Postgres melalui soket Unix** tidak pernah melewati tunggu mulai. (#4973, #5198)
- **Alat wajah gagal pada sistem file root hanya-baca.** (#4711)
- **Menghapus peran memindahkan anggotanya ke peran pengguna tanpa memberi tahu.** Respons dan log audit kini mencantumkan siapa yang dipindahkan. (#5005)

### Catatan Peningkatan {#v2-4-0-upgrade-notes}

Migrasi berjalan sendiri saat mulai. Ada dua yang baru:

- **0013 meng-hash ulang token sesi** di tempat, jadi tidak ada yang dikeluarkan. Jika setelahnya Anda kembali ke 2.3.0, semua orang harus masuk lagi.
- **0014 mempertahankan aturan kata sandi Anda.** Instalasi baru menerima kata sandi tidak kosong apa pun sampai admin mengaktifkan aturan di Pengaturan > Keamanan. Instalasi yang sudah memiliki pengguna mempertahankan default lama (8 karakter, huruf besar, huruf kecil, angka), dan aturan yang disimpan admin tidak disentuh. (#5089)

Perubahan lain:

- **Analitik penggunaan anonim tetap aktif secara default**, tanpa prompt saat pertama dijalankan. Admin dapat mematikannya untuk seluruh instans di Pengaturan > Sistem > Privasi, dan itu menghentikan semua yang dikirim ke PostHog dan Sentry. Saat aktif, SnapOtter mengirim alat dan pipeline mana yang berjalan, berapa lama, apakah berhasil, kode kesalahan dan jumlah file, plus id anonim instans, versi, arsitektur CPU, OS, jenis instalasi, dan apakah memiliki GPU. SnapOtter tidak pernah mengirim file Anda, nama atau jalurnya, isinya, teks OCR atau yang diekstrak, metadata gambar, atau identitas akun. Untuk memulai instans baru dengan analitik mati, setel `SNAPOTTER_ANALYTICS_DEFAULT=off` sebelum boot pertamanya. Jika server tidak dapat membaca setelan saat boot, kini menganggap analitik mati. Detailnya ada di [panduan telemetri](https://docs.snapotter.com/guide/telemetry). (#5386, #4574)
- **`HOST` harus berupa alamat IP.** tcsh menyetel `HOST` ke nama mesin, sehingga instalasi native yang dimulai dari tcsh berhenti saat boot dengan pesan. Hapus setelannya, atau setel `0.0.0.0` atau `127.0.0.1`.
- **`PUID` dan `PGID` menghentikan kontainer jika tidak dapat diterapkan**, misalnya pada root hanya-baca, alih-alih diam-diam menyerahkan `/data` ke uid 999. (#4894)
- **Lebih banyak rute alat berjalan di antrean pekerjaan.** html-to-image, langkah pembuatan foto paspor, dan vectorize tetap menjawab 200 ketika selesai dalam jendela sinkron, dan 202 dengan id pekerjaan ketika tidak. Content-aware resize kini selalu menjawab 202. Bingkai kemajuan akhirnya membawa kolom yang sama dengan isi 200 lama, dan masukan yang tidak dapat diterimanya (di atas 25 MP, atau pembesaran lebih dari 2x) gagal pada aliran dengan 400 alih-alih 422. Skrip yang hanya menangani 200 harus mengikuti pekerjaan. Halaman alat [content-aware resize](https://docs.snapotter.com/tools/image/content-aware-resize), [vectorize](https://docs.snapotter.com/tools/image/vectorize), [foto paspor](https://docs.snapotter.com/tools/image/passport-photo), dan [HTML to image](https://docs.snapotter.com/tools/image/html-to-image) menunjukkan responsnya. (#5035, #5118, #5019, #5060)
- **Jalur API `compress-image-to-{20,50,100,200,500}kb` sudah usang.** Masih berfungsi. Gunakan `compress` dengan `{"mode":"targetSize","targetSizeKb":N}`. (#4475)
- **Variabel opsional baru**: `HOST`, `SNAPOTTER_ANALYTICS_DEFAULT`, `AI_SIDECAR_IDLE_TIMEOUT` (600, `0` membuat sidecar tetap berjalan), `EMBEDDED_PG_PORT`, `EMBEDDED_REDIS_PORT`, `EMBEDDED_DB_PASSWORDS`, `MAX_SETTINGS_PAYLOAD_KB` (64), `MAX_SUBTITLE_SIZE_MB` (1), dan `MAX_METADATA_TAG_LENGTH` (10000). `SNAPOTTER_GPU` dan setelan `SD15_INPAINT_*` kini didokumentasikan di [panduan konfigurasi](https://docs.snapotter.com/guide/configuration).

### Ucapan Terima Kasih {#v2-4-0-acknowledgements}

Sebagian besar alat baru dalam rilis ini dimulai sebagai permintaan dari seseorang yang menggunakan SnapOtter.

Kode dan kontribusi:

- **@theeaashish** ❤️: Membuat pintasan editor berfungsi di desktop jarak jauh dan alat lain yang mengirim tombol tanpa kode tombol fisik, dan membuat Resize mengisi dengan transparansi pada format yang mendukungnya. (#4915, #4868, #5289)
- **@mayuriphad** ❤️: Membuat alat subtitle menerima file UTF-16, dan memberi json-xml 400 yang jelas untuk nilai `#text` non-skalar. (#5091, #5090)
- **@SuranaSanyam** ❤️: Menulis ulang pesan umpan balik offline dalam semua 21 bahasa agar tidak lagi bergantung pada setelan analitik, dan memperketat harness pengujian tanpa autentikasi. (#4584, #4780, #4455, #4278)
- **@RClaudiuM** ❤️: Membuat variabel numerik kosong seperti `PORT=` kembali ke default alih-alih menjadi 0. (#4588, #4499)
- **@CloudCorpRecords** ❤️: Menghentikan pesan waktu tunggu pekerjaan non-AI membahas GPU dan unduhan model, dan menyebutkan setelan yang berlaku. (#4538)
- **@dltsum** ❤️: Membuat rute SCIM dan pembatalan pekerjaan memeriksa autentikasi sebelum membaca isi permintaan. (#4635)
- **@hetbhalani** ❤️: Memperbaiki pembuat barcode yang kehilangan header autentikasinya. (#5116)
- **@OpenLucasKaka** ❤️: Menyelaraskan kembali 20 panduan telemetri terjemahan dengan halaman bahasa Inggris. (#4636)
- **zgy** ❤️: Membuat pemeriksaan kesehatan Docker dan contoh Compose mengikuti `PORT`. (#4533)
- **@mvanhorn** ❤️: Mengganti nama skrip e2e gambar eksternal agar tidak tertukar dengan jalur pengujian Docker. (#4281)
- **@albanobattistella** ❤️: Perbaikan terjemahan bahasa Italia. (#5250)

Laporan bug:

- **@mahfuz-rahman007** ❤️: Menandai bahwa image menyertakan Node 22.23.1, yang terdampak CVE-2026-111497, yang berujung pada peningkatan ke Node 22.23.4. (#4254, #4464)

Permintaan fitur dan masukan:

- **@gravelfreeman** ❤️: Meminta kalkulator rasio aspek, Convert Case, kalkulator proporsi, dan Base64, agar tidak perlu lagi menempelkan teks ke situs pihak ketiga. Keempatnya telah dirilis. (#762, #763, #764, #880)
- **@pxlnic** ❤️: Meminta Text Overlay membungkus teks panjang dan membiarkan kotaknya bergerak bebas, yang menjadi pembungkusan keterangan dan kotak teks yang dapat diseret. (#749, #5044, #5285)
- **@Morethanevil** ❤️: Meminta koneksi soket Unix ke Postgres, yang kini berfungsi melewati tunggu mulai. (#460, #4973)
- **@OpenLucasKaka** ❤️: Menemukan bahwa penjaga rahasia repositori menandai referensi lingkungan yang berakhiran koma atau titik koma. Perbaikannya masuk melalui PR pemelihara. (#4591, #4596)

Terima kasih juga kepada semua yang meminta sesuatu melalui umpan balik dalam aplikasi dan yang namanya tidak kami ketahui: PDF to Markdown (#1096), konverter audio (#1099), penggabungan file teks (#1101), kode waktu di Trim Video (#728), kisi pelurusan (#732), dukungan Sony `.hif` (#4825), gambar ke GIF (#4826), AVIF animasi (#4827), Convert Subtitles (#4828), Optimize SVG (#4829), Convert Font (#4830), label pengiriman 4x6 (#4831), dan penghapusan metadata PDF (#4837).

[Diff lengkap di GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v2.3.0...v2.4.0)

---

## v2.3.0 {#v2-3-0}

SnapOtter baru saja melewati satu juta pull image di Docker Hub dan GHCR, serta 3.000 bintang di GitHub. Itu berarti banyak sekali server self-hosted, jadi rilis ini adalah ucapan terima kasih kami untuk semua yang menjalankannya.

Segera upgrade. 2.3.0 menutup enam advisory keamanan, salah satunya dengan tingkat keparahan tinggi. Detailnya ada di bagian Keamanan di bawah.

Selain perbaikan, ada tool baru: editor halaman PDF Multi-Tool, preset kompres ke ukuran target sekali klik untuk gambar dan PDF, serta pengurutan halaman dengan drag-and-drop di Organize PDF. OCR kini bisa membaca bahasa Arab, dan pdf-to-text menawarkan OCR saat menemukan PDF hasil pindaian. SnapOtter bisa berjalan di bawah subpath seperti `/snapotter` di belakang reverse proxy. Aplikasi tidak lagi membutuhkan superuser Postgres untuk berjalan. Admin yang terkunci bisa memulihkan akses dari command line. Sisanya sekitar 1.400 perbaikan, sebagian besar untuk masalah yang Anda laporkan.

> [!IMPORTANT]
> Keenam advisory di bawah memengaruhi 2.2.0, dan sebagian berlaku sampai 2.0.0. Jika Anda berbagi instance dengan pengguna lain atau mengeksposnya di luar jaringan Anda sendiri, lakukan upgrade.

### Keamanan {#v2-3-0-security}

- **Upload SVG bisa melewati sanitasi (GHSA-9c7h-xjrp-8gh3, tinggi).** SVG yang ditolak decoder gambar disimpan dan disajikan apa adanya, bukan disanitasi. Terdampak: 2.2.0 dan sebelumnya. Dilaporkan oleh @xaferima. (#1211)
- **Stream progres job tidak memeriksa siapa yang meminta (GHSA-ff22-w6x2-fm98, sedang).** Sekarang stream ini mewajibkan login dan kepemilikan job. Terdampak: 2.0.0 sampai 2.2.0. (#1750)
- **Link unduhan hasil juga menyajikan file upload asli (GHSA-jgv3-2jc6-f628, sedang).** Terdampak: 2.2.0 dan sebelumnya. Dilaporkan oleh @emirhancatkin. (#3623)
- **Foto paspor dan efek latar belakang memercayai job id yang dikirim klien (GHSA-3c8g-8v4x-qq9j, sedang).** Terdampak: 2.2.0 dan sebelumnya. Dilaporkan oleh @shaoyuuuuu. (#3623)
- **Impor URL, upload, dan pratinjau melewati pemeriksaan izin role dan API key (GHSA-8xxr-g2w8-7f9r, sedang).** Terdampak: 2.2.0 dan sebelumnya. Dilaporkan oleh @nguyenvantiennani. (#3780, #707)
- **Penegakan SSO membocorkan username break-glass (GHSA-q6fg-vvw9-cr8r, rendah).** Login lokal yang ditolak kini mendapat 401 yang sama dengan login gagal lainnya. Terdampak: 2.0.0 sampai 2.2.0. (#2148)
- **Postgres tidak lagi berjalan sebagai superuser.** Aplikasi kini terhubung dengan role yang hanya bisa membaca dan menulis data. Migrasi memakai koneksi terpisah yang opsional. Lihat Catatan Upgrade. (#918)
- **Dependensi yang ditambal**: batas minimum override dompurify dan handlebars dinaikkan ke versi yang sudah diperbaiki. (#4247)

### Fitur Baru {#v2-3-0-new-features}

- **PDF Multi-Tool**: editor halaman yang bisa mengurutkan ulang, menduplikasi, memutar, dan menghapus halaman, serta menarik halaman dari PDF lain. Server merakit file akhirnya. (#1338)
- **Kompres ke ukuran target sekali klik**: lima preset gambar (20, 50, 100, 200, 500 KB) dan lima preset PDF (100, 200, 500 KB, 1 MB, 2 MB). (#1250, #1377)
- **Jalankan SnapOtter di bawah subpath**: atur `BASE_PATH=/snapotter` dan image yang sama melayani dari sana. Link hasil, cookie, redirect SSO, dan dokumentasi API semuanya mengikuti. (#1252, #1324)
- **OCR bahasa Arab**: pilih bahasa Arab secara eksplisit, atau biarkan mode otomatis mendeteksinya. Berlaku untuk OCR gambar dan PDF. (#4130, #4183)
- **pdf-to-text menawarkan OCR** saat sebuah PDF, atau seluruh batch, tidak punya lapisan teks, alih-alih mengembalikan file kosong. (#4142, #4198)
- **Pengurutan halaman dengan drag-and-drop di Organize PDF**, dengan mouse maupun sentuhan. (#1249, #2601)
- **Urutkan ulang file sebelum menjalankan tool multi-file**: merge, stitch, collage, dan tool multi-file lainnya mempertahankan urutan yang Anda atur. (#756, #757)
- **Batalkan batch dan pipeline**, dan pekerjaannya benar-benar berhenti di server. (#807)
- **Perintah pemulihan `snapotter-admin`**: `reset-password`, `create-admin`, `unlock-user`, dan reset MFA, untuk admin yang terkunci dari web UI. (#4016)
- **Pendaftaran MFA saat login**: jika MFA diwajibkan, pengguna yang belum memilikinya langsung menyiapkannya di tempat alih-alih diblokir.
- **Ambil foto dari kamera dan aplikasi yang bisa diinstal**: ambil foto langsung ke dalam tool di ponsel, dan instal SnapOtter sebagai PWA. (#773)
- **Padding transparan di dialog Canvas Size editor.** (#4111)
- **Pemberitahuan update untuk admin**: saat versi SnapOtter yang lebih baru tersedia, admin melihat pemberitahuan yang bisa ditutup dengan link ke catatan rilis. Pemeriksaannya lewat koneksi analytics yang sudah ada, jadi nonaktif saat analytics dimatikan.

### Peningkatan {#v2-3-0-improvements}

- **Hapus latar belakang lebih cepat pada run berulang**: model tetap dimuat di antara request alih-alih dimuat ulang setiap kali. (#4144)
- **Upload batch memakai memori jauh lebih sedikit**: setiap file ditulis ke disk sementara dan diproses satu per satu alih-alih menumpuk di RAM. (#2687)
- **Instalasi bundle AI gagal dengan bersih dan melakukan rollback** alih-alih meninggalkan venv yang setengah terpasang. Instalasi hapus latar belakang di Proxmox LXC kembali berfungsi, dan host dengan memori kecil mendapat batas CPU yang masuk akal sebelum job dimulai. (#2628, #2597, #2526, #2546)
- **Deteksi GPU lebih andal**: CUDA dideteksi lewat driver, kartu seri RTX 50 beralih ke CPU alih-alih gagal, dan encoder video hardware diuji dulu sebelum dipakai. (#4225, #4075, #3980, #3983)
- **`MAX_WORKER_THREADS` kini berfungsi**. Sebelumnya nilainya dibaca tetapi tidak pernah diterapkan. (#3249)
- **Tool yang berjalan lama mendapat timeout panjang**: pdf-to-word, compress-pdf, convert-document, dan content-aware resize tidak lagi timeout terlalu cepat pada file besar. (#3276)
- **Compress PDF menjaga hasil pindaian tetap terbaca**, dan memberi tahu saat ukuran target tidak bisa dicapai alih-alih menghasilkan file yang tidak terbaca. (#4112)
- **Login gagal dibatasi per username**: lebih dari sepuluh kali dalam lima belas menit mendapat 429 dengan `Retry-After`. (#827)
- **Pesan error menjelaskan apa yang salah**: binary yang hilang, gangguan storage, proses yang dimatikan karena kehabisan memori, dan batas upload kini mendapat pesan yang spesifik alih-alih sekadar 500 atau 422.
- **Audit log mencakup run tool, batch, dan pipeline**, dan event pengguna, role, tim, serta GDPR mencatat siapa melakukan apa kepada siapa. (#3991, #3984)
- **Container all-in-one berhenti saat boot pertama gagal** alih-alih restart terus-menerus, dan Postgres serta Redis embedded punya batas waktu startup. (#3008, #1130)
- **Tanggal dan bentuk jamak mengikuti bahasa Anda**, dan string bahasa Inggris terakhir yang di-hardcode sudah diterjemahkan.
- **Penyempurnaan mobile dan editor**: tata letak slider, Sign PDF, dan crop di ponsel, drag dengan sentuhan, kuas piksel yang lebih cepat, serta Levels dan Curves di undo dan autosave.

### Perbaikan Bug {#v2-3-0-bug-fixes}

- **Adjust Colors salah menggabungkan pengaturan**: temperature, saturation, hue, contrast, dan sepia saling menimpa alih-alih bertumpuk. (#3153, #3120, #3469)
- **Pixelate tidak membuat piksel**, dan output PNG diam-diam direduksi ke palet di berbagai tool gambar. (#709, #716)
- **GIF dan WebP animasi kehilangan frame** di beberapa tool, dan palet serta transparansi GIF keluar salah. (#1184, #1225, #3407, #2573)
- **Upload yang diputar kehilangan kualitas**: auto-orient membuang encoding lossless, transparansi, dan kedalaman 16-bit. WebP animasi kini memutar setiap frame. (#2384, #2529)
- **TIFF dengan transparansi, file HEIF AV1, dan beberapa format RAW** gagal atau kehilangan alpha. (#2609, #2572, #1120)
- **Mengubah ukuran canvas editor ikut menskalakan gambar** alih-alih menambah ruang di sekelilingnya. (#2081)
- **Nama file output rusak**: `.jpeg` dan `.tif` berubah menjadi ekstensi lain, dan dotfile atau nama yang mengulang ekstensinya jadi rusak. (#3495, #3382)
- **Auto-save library mengabaikan kuota storage**, dan penghitung storage bisa menjadi negatif. (#2389, #2585)
- **Job yang macet setelah restart** kini diselesaikan saat startup alih-alih menampilkan "processing" selamanya. (#3219, #3193)
- **Login OIDC menamai setiap pengguna baru "admin"**, dan login di Safari iOS berakhir di halaman error meski sudah berhasil. (#862, #4021)
- **Aturan password yang dinonaktifkan tetap diberlakukan** saat membuat pengguna. (#1028)
- **PDF yang rusak menggantung selama 30 detik** sebelum gagal. (#920)
- **Pemeriksaan disk bundle AI meminta sekitar 18 GB** untuk menginstal satu bundle. (#1248)
- **Compress Video gagal pada rekaman layar dengan frame rate variabel.** (#2427)
- **Hapus latar belakang batch kehilangan hasil yang sudah selesai** saat browser mengulang request. (#2015)
- **Field angka di Settings tidak bisa dikosongkan** saat mengetik. (#1449)
- **Mematikan analytics masih menyisakan event antrean yang terkirim** sekitar 30 detik kemudian. Sekarang event itu dibuang saat Anda opt out. (#4270)

### Catatan Upgrade {#v2-3-0-upgrade-notes}

Migrasi berjalan sendiri saat startup. Anda tidak perlu menjalankan SQL apa pun.

- **Role database.** File Compose kanonis kini memberi aplikasi role yang hanya bisa membaca dan menulis data (`DATABASE_URL`) dan koneksi privileged terpisah (`DATABASE_MIGRATION_URL`) yang hanya dipakai saat boot untuk migrasi dan grant. File Compose yang sudah ada tetap berjalan seperti sebelumnya: biarkan `DATABASE_MIGRATION_URL` tidak diatur dan SnapOtter berjalan dengan satu role. Untuk deployment non-lokal, atur `POSTGRES_APP_PASSWORD` bersama `POSTGRES_PASSWORD`.
- **Pemeriksaan startup lebih ketat.** Kesalahan ini dulu baru gagal belakangan, atau diam-diam. Sekarang container berhenti dengan pesan yang menyebut nama variabelnya: `DEFAULT_LOCALE` yang tidak didukung (pakai kode yang didukung seperti `de`, bukan `de_DE`), `SAML_IDP_SSO_URL`, `SAML_CALLBACK_URL`, atau `OIDC_ISSUER_URL` yang formatnya salah saat SSO aktif, daftar `TRUST_PROXY` yang tidak valid, `BASE_PATH` yang salah, dan `LOG_DIR` yang tidak bisa ditulisi.
- **`TRUST_PROXY` tidak lagi menerima jumlah hop.** Angka seperti `TRUST_PROXY=2` kini menghentikan container saat startup alih-alih diam-diam tidak memercayai proxy apa pun. Isi dengan alamat proxy atau rentang bernama (default-nya `loopback,linklocal,uniquelocal`), `false` jika tidak ada yang mem-proxy SnapOtter, atau `true` hanya jika proxy yang Anda kendalikan berada di depan pada alamat publik. (#998)
- **`MAX_WORKER_THREADS` kini berlaku.** Jika Anda sudah mengaturnya dan tidak melihat perubahan sebelumnya, sekarang Anda akan melihatnya.
- **Kode status API.** Gangguan engine dan storage mengembalikan 503 `ENGINE_UNAVAILABLE` (endpoint batch dulu mengembalikan 422). Upload yang melebihi batas mengembalikan 413 (dulu 400). `clientJobId` yang formatnya salah mengembalikan 400 dan yang dipakai ulang 409 (dulu 500). Mengulang batch pipeline milik Anda sendiri mengembalikan 202. `mode=targetSize` tanpa `targetSizeKb` mengembalikan 400. Login lokal yang ditolak di bawah penegakan SSO mengembalikan 401, bukan 403 `SSO_ENFORCED`. Login yang dibatasi mengembalikan 429 `LOGIN_THROTTLED`. Hasil remove-background tidak lagi menyertakan `originalUrl`.
- **Variabel opsional baru**: `BASE_PATH`, `DATABASE_MIGRATION_URL`, `GDPR_EXPORT_TIMEOUT_MS` (default 15 menit, `0` menonaktifkan), `EMBEDDED_REDIS_TIMEOUT_S` (180), dan `EMBEDDED_POSTGRES_TIMEOUT_S` (600).
- **File Compose disertakan dalam rilis.** `docker-compose.yml` dan `docker-compose-gpu.yml` dilampirkan pada rilis ini, jadi Anda bisa mengunduhnya langsung dari halaman rilis.

### Ucapan Terima Kasih {#v2-3-0-acknowledgements}

Satu juta pull berarti banyak orang yang melaporkan bug, mengirim perbaikan, dan memberi tahu kami apa yang masih kurang. Rilis ini sebagian besar adalah hasil kerja mereka.

Kode dan kontribusi:

- **@zakka258** ❤️: Membangun editor halaman PDF Multi-Tool dan deployment di bawah subpath, dua fitur terbesar di rilis ini, termasuk test untuk auth dan SSO di bawah subpath. (#1338, #1252, #1324, #1295)
- **@akshat-lakhera** ❤️: Membangun preset gambar kompres ke ukuran target sekali klik, memperbaiki konkurensi dan pembersihan pratinjau, dan mencegah storage browser yang diblokir membuat spinner login macet. (#1250, #1368, #2359)
- **@ChrisCreatesNet** ❤️: Menambahkan pengurutan ulang halaman dengan drag-and-drop di Organize PDF, yang awalnya ia minta di Discussions. (#1249, #965)
- **@drakeo338** ❤️: Sepuluh perbaikan di seluruh stack, termasuk auto-orient yang mempertahankan format dan kualitas, grup SCIM yang dibuat dalam satu transaksi, instalasi AI di bawah cgroup v2, dan error 5xx yang tidak lagi tersamar sebagai 422. (#1229, #2014, #1638, #1667)
- **@SuranaSanyam** ❤️: Menambahkan padding canvas transparan ke editor, memperbaiki putusan ukuran target Compress PDF yang basi, dan memungkinkan update tim secara parsial. (#4111, #4112, #1906, #2366, #2367)
- **@thejdubb02** ❤️: Menghentikan instance self-hosted mengirim data heatmap, memvalidasi `TRUST_PROXY` saat startup alih-alih crash, dan memperbaiki penanganan nama grup SCIM dan timeout qpdf. (#1051, #1052, #1053, #993, #994)
- **@88subarno88** ❤️: Mengubah beberapa error 500 menjadi jawaban 400 dan 409 yang tepat untuk job id yang formatnya salah dan impor multipart, serta memperbaiki pengosongan field angka di Settings. (#1486, #1556, #1603, #1449)
- **@harshoutoftokens** ❤️: Membuat pembacaan barcode bekerja offline dengan membundel decoder-nya, memperbaiki pratinjau media yang menampilkan input, dan meningkatkan pencarian format. (#1401, #1512, #1388)
- **@darklabs9** ❤️: Melaporkan dan memperbaiki Compress Video yang gagal pada rekaman layar dengan frame rate variabel. (#2426, #2427)
- **@dvd233** ❤️: Membuka semua format RAW kamera yang didukung decoder, dan membuat tool favicon muncul di pencarian ICO. (#1120, #1121)
- **@bercedev** ❤️: Memperbaiki nama file yang stem-nya mengulang ekstensi, dan membuat AI melaporkan device yang benar-benar dipakainya. (#3382, #3613)
- **@pamod-madubashana** ❤️: Menerjemahkan judul MFA terakhir yang masih berbahasa Inggris dan menyambungkan string progres yang belum terpakai. (#1228, #1227)
- **@mvanhorn** ❤️: Memperbaiki alokasi username ganda saat login SAML. (#2640)
- **@peremunoz** ❤️: Mencegah pembuatan barcode menyembunyikan gangguan storage dan memori sebagai "Invalid text". (#4057)
- **@mayuriphad** ❤️: Memperbaiki crash pada header auth alert tersimpan yang formatnya salah. (#3080)
- **@DevShoaib78** ❤️: Memperbaiki penutupan polygonal lasso di editor. (#1207)
- **@dltsum** ❤️: Memindahkan tampilan progres ke katalog pesan bersama. (#1262)
- **@albanobattistella** ❤️: Perbaikan terjemahan. (#1024)
- **@shoaibyazdani** ❤️: Membuat ulang baseline visual macOS. (#2475)

Pengungkapan keamanan:

- **@xaferima** ❤️: Menemukan bahwa SVG yang ditolak decoder melewati sanitasi, dan menelusuri dampaknya bersama kami. (GHSA-9c7h-xjrp-8gh3, #1211)
- **@emirhancatkin** ❤️: Menemukan bahwa link hasil juga menyajikan file upload asli. (GHSA-jgv3-2jc6-f628, #3623)
- **@shaoyuuuuu** ❤️: Menemukan bahwa foto paspor dan efek latar belakang memercayai job id yang dikirim klien. (GHSA-3c8g-8v4x-qq9j, #3623)
- **@nguyenvantiennani** ❤️: Menemukan bahwa impor URL melewati pemeriksaan izin. (GHSA-8xxr-g2w8-7f9r, #3780)
- **tonghuaroot** ❤️: Melaporkan bypass IPv6 pada pemeriksaan alamat SSRF, lengkap dengan proof of concept yang berfungsi. Perbaikannya sudah rilis di 2.0.0, dan ucapan terima kasih ini sudah lama tertunda. (#287)

Laporan bug:

- **@kabo** ❤️: Contoh `docker-compose.yml` tidak berfungsi. (#1027)
- **@xromen** ❤️: PDF rusak yang menggantung sampai timeout qpdf 30 detik. (#920)
- **@snmabaur** ❤️: Login OIDC yang mengubah setiap nama profil menjadi "admin". (#862)
- **@CodecNomad** ❤️: Tool Blur yang menduplikasi gambar. (#829)
- **@ohora0923** ❤️ dan **@Alexis-VS-CSharp** ❤️: Pixelate yang tidak berfungsi. (#678, #775)
- **@mptpro** ❤️: Unduhan AI hapus latar belakang yang gagal. (#714)
- **@dominic427** ❤️: Mengubah ukuran canvas editor menskalakan gambar alih-alih memperluasnya. (#2016)
- **@CodeByToast** ❤️: Field angka di Settings yang tidak bisa dikosongkan. (#1186)
- **@gioxx** ❤️: Pemeriksaan disk bundle AI yang meminta sekitar 18 GB untuk satu bundle. (#1248)
- **@rekcodocker** ❤️ dan **@madmike970** ❤️: Instalasi bundle AI yang gagal di Proxmox LXC, dengan detail container yang membantu menemukan penyebabnya. (#1030, #352)
- **@wxf26054** ❤️: Aturan password yang dinonaktifkan tetap diberlakukan saat membuat pengguna. (#1028)
- **@ersil** ❤️: Safari iOS yang meminta callback OIDC dua kali dan berakhir di halaman error setelah login berhasil. (#4021)
- **@casi-3** ❤️: Hapus latar belakang batch yang kehilangan hasil selesai saat browser mengulang request, dengan diagnosis yang tepat. (#2015)
- **@killervette42** ❤️: Kegagalan GPU Blackwell di unRaid, yang menjadi dasar fallback CPU untuk seri RTX 50. (#120, #4075)

Permintaan fitur dan masukan:

- **@photoevents** ❤️: Mengukur bahwa hapus latar belakang menghabiskan sekitar 11 detik untuk memuat model dan 1 detik untuk inferensi, mengusulkan caching session, dan membagikan pengalamannya menjalankan cache sendiri. Itu menjadi session cache di rilis ini. (#768, #776, #4144)
- **@benbou8231** ❤️: Menunjukkan bahwa file yang diimpor masuk dalam urutan terbalik di tool multi-file, yang berujung pada fitur pengurutan ulang sebelum run. (#729, #756)
- **@cf3901646** ❤️: Menelusuri error produksi yang berisik ke kelas error Postgres 58 dan mengusulkan perbaikannya. Kami tidak bisa me-merge PR-nya tanpa CLA yang ditandatangani, jadi kami menulis perbaikan yang sama sendiri. (#4210, #4253)
- **@chiliec** ❤️: Menyadari bahwa auto-orient yang gagal ditelan diam-diam dan progres instalasi mengabaikan katalog terjemahan. Kedua usulan itu dirilis lewat PR maintainer. (#1266, #1416, #1258, #1262)
- **@wahajahmed010** ❤️: Mengusulkan single-flight untuk impor modul enterprise, perbaikan untuk request SCIM bersamaan yang tidak sepakat soal lisensi. (#1267, #1283)
- **@chenzeyan54-commits** ❤️: Menunjukkan bahwa panduan konfigurasi tidak pernah menyebut override binary engine atau `SNAPOTTER_HW_ACCEL`, yang kini sudah didokumentasikan. (#1312, #1696)
- **@aron-intframe** ❤️: Mereproduksi celah penanganan error exiftool di clone baru dan menemukan bahwa race pada path sementara lebih parah daripada yang dijelaskan di issue. (#3458)

Terima kasih juga kepada anggota komunitas yang melaporkan masalah-masalah ini lewat Discord dan email, yang namanya tidak kami catat.

[Diff lengkap di GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v2.2.0...v2.3.0)

---

## v2.2.0 {#v2-2-0}

Sebagian besar 2.2 berfokus pada penguatan. Seorang non-admin yang memegang role `users:manage` hasil delegasi dapat mengambil alih instance, dan ternyata setiap endpoint tool tidak memiliki pemeriksaan izin. Upgrade jika Anda menjalankan lebih dari satu pengguna.

Sisanya adalah berbagai masalah self-hosting: unduhan yang dimulai tetapi tidak pernah selesai, preset yang rusak begitu Anda menambahkan file kedua, kontainer yang crash-loop saat Postgres masih dalam proses startup. Dua tool baru juga hadir. Dokumentasi dan situs web kini diterjemahkan ke 21 bahasa, dan antarmuka akhirnya lolos kontras WCAG AA.

> [!IMPORTANT]
> Jika Anda memberikan `users:manage` kepada non-admin melalui role kustom, role itu dapat mengambil alih akun administrator pada 2.0.0 hingga 2.1.0. Detailnya di Keamanan.

### Keamanan {#v2-2-0-security}

- **Eskalasi hak istimewa melalui role `users:manage` yang didelegasikan (GHSA-9xgh-95qh-2x7h).** Pengguna non-admin yang memegang `users:manage` melalui role kustom dapat mereset kata sandi atau menghapus akun dengan hak istimewa lebih tinggi, termasuk administrator bawaan, dan mengambil alih instance. Reset kata sandi dan penghapusan akun kini memverifikasi otoritas pemanggil atas target, sehingga role yang didelegasikan tidak dapat melebihi tingkatnya sendiri. Terdampak: 2.0.0 hingga 2.1.0. Dilaporkan oleh 李春来 (Chunlai Li). (#616)
- **Setiap endpoint tool kini dijaga.** Akses tool diberlakukan per rute, jadi 45 rute yang ditulis tangan harus mengingat panggilan yang sama dan tidak ada yang melakukannya. Role tanpa `tools:use` masih dapat menjalankan image-to-pdf, erase-object, upscale, sign-pdf, dan lainnya. Pemeriksaan kini berada di satu preHandler yang dipicu oleh rute yang cocok, sehingga mencakup sub-jalur dan rute apa pun yang ditambahkan nanti. (#646)
- **Pembatasan laju dapat dilewati pada instalasi Docker.** Image menyertakan `TRUST_PROXY=true`, sehingga IP klien berasal dari header permintaan dan `X-Forwarded-For` yang dipalsukan melewati pembatas login. Default-nya kini daftar kepercayaan jaringan privat. (#649)
- **Penulisan pengaturan diperiksa per pengaturan**, bukan sekali di pintu masuk, dan impor konfigurasi kini transaksional sehingga kunci yang ditolak tidak dapat meninggalkan konfigurasi yang diterapkan sebagian. (#618)
- **Nama file pustaka tidak dapat keluar dari akar penyimpanannya.** Nama tersimpan yang dirancang khusus, yang disalin apa adanya oleh impor SQLite 1.x berbahaya, dapat membaca atau menghapus file di luar direktori file. Hanya dapat dijangkau setelah operator mengimpor database SQLite 1.x yang dipasok penyerang, satu-satunya jalur yang memungkinkan nama tersimpan dipilih. Dilaporkan oleh @Alpastx. (GHSA-55w2-8cqf-w969, #600)
- **Pembatalan job memberlakukan kepemilikan**, sehingga pengguna terautentikasi tidak lagi dapat membatalkan job pengguna lain berdasarkan id-nya. Dilaporkan oleh @Alpastx. (GHSA-wqxf-gj2p-689x, #599)
- **Audit ulang seluruh basis kode 2.0 menemukan apa yang masih terbuka**: assertion SAML yang berhasil ditangkap dapat diputar ulang, tantangan MFA tidak gugur setelah berapa pun kode salah, pencarian kunci API per permintaan adalah pemindaian tabel penuh, `MAX_WORKSPACE_SIZE_GB` adalah konfigurasi mati, dan sanitizer SVG meloloskan href `javascript:` tanpa tanda kutip. (#620)
- **Sembilan CVE yang telah diungkapkan berhasil ditambal**: fast-uri, svgo, sharp, dan tar secara transitif (#619), plus Pillow 12.3.0 (#517). Dekode RAW di arm64 kini membangun LibRaw 0.22.2 dari sumber alih-alih menautkan salinan sistem yang belum ditambal. (#649)

### Fitur baru {#v2-2-0-new-features}

- **Rounded Crop**: mask persegi dengan sudut membulat dan squircle bergaya iOS, dengan kontrol radius sudut. Dibuat untuk favicon dan ikon aplikasi. (#602)
- **Remove GIF Background**: hapus latar belakang dari GIF animasi, WebP, atau APNG frame demi frame dan dapatkan kembali animasi transparan. (#502)
- **Lasso dan mode High Quality di Object Eraser**: seret lasso bentuk bebas alih-alih melukis setiap piksel, dan opsional pasang bundel inpainting difusi untuk pengisian area besar yang lebih bersih. (#503, #566)
- **Simpan sebagai baru, atau timpa.** Mengedit file pustaka dulu diam-diam menggantikan aslinya. Kini Anda memilih per edit, dan default-nya mempertahankan file asli. (#564, #577)
- **Preset rasio aspek di Resize.** Pilih 1:1, 4:3, atau 16:9 dan kedua dimensi tetap terkunci, tanpa upscaling. (#530)
- **OCR dua tingkat**: tingkat cepat disertakan langsung di dalam image dan berjalan offline tanpa unduhan, sementara runtime yang lebih akurat dipasang sesuai permintaan. (#519)
- **Ketik di mana saja untuk mencari.** Mulai mengetik di dasbor atau beranda dan ketikan Anda langsung masuk ke kotak pencarian. (#644)
- **Dokumentasi dan situs web dalam 21 bahasa**: situs docs, halaman landing, dan referensi API semuanya kini diterjemahkan, bergabung dengan antarmuka aplikasi. Panduan deployment sumber daya rendah yang baru mencakup Raspberry Pi dan mesin 2 GB. (#548)
- **Nama tool lebih jelas**: 18 nama ambigu kini menjelaskan dirinya sendiri, sehingga "Compress" menjadi "Compress Image". ID tool dan rute tidak berubah, jadi tidak ada bookmark yang rusak. (#520)

### Peningkatan {#v2-2-0-improvements}

- **Kontras WCAG AA di seluruh antarmuka**: palet disetel ulang sehingga oranye cerah tetap pada isian sementara teks dan label memakai token warna teks yang aksesibel, dan 57 indikator fokus kini memenuhi ambang non-teks 3:1. (#567, #574)
- **Upscale dan penghapusan latar belakang tidak lagi terlihat membeku**: bilah progres maju selama inferensi alih-alih berhenti di 30%, dan kedua tool kini memperingatkan bahwa host khusus CPU jauh lebih lambat. (#605, #608)
- **Pesan timeout menyebut penyebab sebenarnya** dan memperhitungkan host khusus CPU alih-alih menyalahkan unggahan. (#596)
- **SnapOtter menunggu Postgres dan Redis saat startup** alih-alih crash-loop, baik di Compose maupun image all-in-one. Instalasi Proxmox LXC sempat restart 76 kali. (#537, #595)
- **Unduhan bertahan di balik reverse proxy**: SnapOtter meminta nginx dan proxy kompatibel untuk tidak melakukan buffering respons file, yang biasanya menjadi alasan unduhan self-hosted dimulai dan tidak pernah selesai. (#604, #607)
- **Compress PDF mendekati ukuran target**, dan mengatakannya dengan jujur ketika target tidak tercapai. (#522)
- **Kontrol tool seluler tetap terjangkau** karena shell aplikasi kini menyesuaikan ukuran dengan viewport dinamis. (#559)
- **Convert Audio menampilkan pengaturan sample rate.** (#561)
- **Admin dapat melonggarkan panjang kata sandi minimum**, hingga 1 untuk instance LAN tepercaya. (#543)
- **MFA bersifat swalayan**, masalah lockout kebijakan sudah ditutup, dan login OIDC atau SAML mendapat tantangan MFA nyata alih-alih blokir keras. (#531, #536)
- **`Error: Error` kosong kini menyebut penyebabnya.** Kegagalan encode Sharp, sidecar AI keluar, keluaran sidecar dokumen non-JSON, dan kegagalan penghapusan latar belakang semuanya dulu muncul dengan alasan yang sudah dihapus. (#532, #534, #535, #538, #612)
- **Dialog bantuan diterjemahkan.** Label pintasan dan teks panduan awalnya di-hardcode dalam bahasa Inggris sementara terjemahan yang sudah selesai tidak terpakai di 21 file locale. (#647)

### Perbaikan bug {#v2-2-0-bug-fixes}

- **File HEIC iPhone ditolak** sebagai tidak dapat dibaca sebelum mencapai dekoder yang menanganinya. (#631)
- **Preset konversi gagal pada file kedua**: jpg-to-pdf dan saudara image-to-pdf-nya, plus pdf-to-png, pdf-to-jpg, dan pdf-to-tiff, semuanya mengembalikan `Tool not found` setelah Anda mengunggah dua file. (#633, #643)
- **Preset konversi PDF kehilangan tombol unduhannya.** (#629)
- **Timeout pemrosesan tak terbatas tidak dihormati**, dan aliran progres yang macet kini pulih alih-alih membuat antarmuka menunggu. (#638)
- **Unduhan menggantung alih-alih gagal** ketika file tersimpan ternyata lebih pendek dari panjang yang tercatat. (#617)
- **Tool halaman PDF gagal pada file pendek dan terenkripsi**: Remove Pages default ke rentang halaman yang tidak dimiliki dokumen di bawah enam halaman, dan PDF yang dilindungi kata sandi gagal dengan pesan error yang tidak jelas di dalam worker. (#594)
- **PDF to Text diam-diam mengembalikan file kosong** untuk PDF hasil pindai. Kini mengarahkan Anda ke OCR dan menyajikan teks sebagai UTF-8. (#603)
- **PDF to Word menghilangkan blok teks berwarna** dan memecahnya di seluruh halaman. (#500)
- **Object Eraser meninggalkan sisa-sisa samar** dan memburamkan objek kecil pada gambar resolusi tinggi. (#501)
- **Stabilize Video menulis keluaran yang tidak dapat diputar** tanpa faststart. (#593)
- **Perbaikan editor gambar**: rotate, flip, resize, levels, curves, filter, dan kunci layer. (#597)
- **Sign PDF menampilkan kanvas kosong** alih-alih melaporkan mengapa PDF gagal dimuat. (#545)
- **Pustaka file mencatat dimensi 0x0** dan melewati pratinjau untuk unggahan HEIC, RAW, dan PSD. (#636, #637)
- **Memasang lebih dari satu bundel AI** membuat virtualenv bersama berisi banyak versi dan diam-diam merusak tiga tool. (#649)
- **Konversi ke JXL pada kualitas 1 hingga 4 mengembalikan 500**, dan ffmpeg yang hilang dilaporkan kepada Anda sebagai unggahan rusak. (#649)
- **Gangguan Postgres sementara membuat job yang sudah selesai menjadi terdampar**, meninggalkan keluaran di disk tanpa baris yang menunjuknya. Reconciler kini mengadopsi pekerjaan itu alih-alih membuangnya. (#649)
- **Endpoint Redis yang berubah alamat membuat setiap consumer macet** sementara pemeriksaan kesehatan tetap menjawab 200. (#649)
- **Perbaikan situs web dan docs**: tautan terlokalisasi tidak lagi menghilangkan fragmen `#` atau mengubah `zh-CN` menjadi huruf kecil, navigasi docs tetap di dalam viewport pada tablet, dan tidak ada situs yang memanggil API GitHub dari browser Anda lagi. (#516, #562, #570, #560)

### Catatan upgrade {#v2-2-0-upgrade-notes}

Tidak ada yang perlu dimigrasikan, tetapi dua default yang dikirim berubah:

- **`TRUST_PROXY` kini default ke `loopback,linklocal,uniquelocal`** alih-alih memercayai setiap peer. Jaringan bridge Docker dan Compose berada dalam rentang itu, jadi sebagian besar penyiapan tidak perlu diubah. Jika reverse proxy Anda menjangkau SnapOtter dari alamat publik, setel `TRUST_PROXY` secara eksplisit, atau pembatasan laju dan log audit akan mengatribusikan setiap permintaan ke proxy.
- **`MAX_AI_JOBS_PER_USER` default ke 5** job AI file tunggal yang sedang berjalan per pengguna. Proses AI batch dan pipeline tetap tanpa batas.

Pengaturan opsional baru: `DB_STARTUP_TIMEOUT_MS`, `SUBPROCESS_MEMORY_LIMIT_MB` (mati secara default), dan `GIF_BG_MAX_FRAMES`.

### Ucapan terima kasih {#v2-2-0-acknowledgements}

Sebagian besar rilis ini dimulai sebagai laporan bug orang lain.

Kode dan kontribusi:

- **@mvanhorn** ❤️: Menulis ulang kegagalan timeout remove-background menjadi pesan yang menyatakan apa yang harus dilakukan, bukan timeout kosong. (#518, #494)
- **@EuanTop** ❤️: Memulihkan aksi unduhan di halaman preset konversi PDF dengan membuat rute sinkron mengembalikan kontrak hasil tool standar. (#629, #623)
- **@harshjainnn** ❤️: Mendiagnosis unduhan yang dimulai dan tidak pernah selesai, dan mengusulkan arah reset soket yang menjadi dasar perbaikannya. (#617, #590)

Pengungkapan keamanan:

- **李春来 (Chunlai Li)** ❤️ ([@laijunyue](https://github.com/laijunyue)): Mengungkapkan secara privat eskalasi hak istimewa melalui role `users:manage` yang didelegasikan, dengan analisis source-to-sink lengkap dan rantai eksploitasi yang dapat dijalankan. (GHSA-9xgh-95qh-2x7h, #616)
- **@Alpastx** ❤️ (Alpesh Bhagwatkar): Mengungkapkan IDOR terautentikasi pada pembatalan job, dan path traversal pada nama file tersimpan pustaka yang dapat dijangkau setelah impor SQLite 1.x berbahaya, dengan proof of concept yang berfungsi untuk masing-masing. (#599, #600)

Laporan bug:

- **@riz467** ❤️: File HEIC iPhone asli ditolak saat validasi, dengan akar masalah yang sudah diuraikan dalam laporan. (#622)
- **@coupej** ❤️: Halaman preset PDF menggantung selamanya, dan jpg-to-pdf gagal begitu file kedua ditambahkan. Dua bug berbeda, dipisahkan dengan benar. (#623, #627)
- **@linuxuser1** ❤️: `PROCESSING_TIMEOUT_S=0` didokumentasikan sebagai tak terbatas tetapi dibatasi lima menit. (#630)
- **@bezibaerchen** ❤️: Convert Audio menyembunyikan pengaturan sample rate yang dijanjikan deskripsinya sendiri. (#558)
- **@hell-toupee** ❤️: Bundel OCR akurat gagal dipasang dengan error `libpaddle`. (#505)
- **@Michael1260** ❤️ dan **@And-CSH** ❤️: Mengonfirmasi kegagalan pemasangan OCR itu secara independen dan menetapkan bahwa ekstraksi manual berfungsi sementara penginstal dalam aplikasi tidak, yang memastikan bug-nya ada di penginstal. (#505)
- **@TomErnst1972** ❤️: Mengaktifkan kebijakan wajib MFA mengunci admin dari instance-nya sendiri. (#515)
- **@thokich** ❤️: Penghapusan objek menghasilkan isian buram yang tidak dapat digunakan, yang mendorong penulisan ulang inpainting HD dan bundel kualitas tinggi opsional. (#141)
- **@Hennie-git** ❤️: Instalasi Proxmox LXC restart 76 kali terhadap Postgres yang belum menerima koneksi. (community-scripts/ProxmoxVE#15796)
- **MickLesk** ❤️ (Proxmox VE community-scripts): Memilah laporan itu secara real time dan menghasilkan diagnosis yang menjadi dasar perbaikan startup. (#537)

Permintaan fitur dan umpan balik:

- **@LECOQQ** ❤️: Meminta pelonggaran kompleksitas kata sandi pada instalasi home server. (#136)
- **@killervette42** ❤️: Meminta Unraid Community App, kini diterbitkan ke toko Unraid CA. (#96)
- **@alienatedsec** ❤️: Menunjukkan bahwa perbaikan fallback GPU ke CPU terkubur di issue tertutup dan tidak dapat ditemukan, yang menjadi alasan kini ada di dokumentasi deployment. (#490, #587)
- **@neilp316** ❤️: Mengonfirmasi kegagalan GPU Blackwell pada RTX 5060 dan memetakan jalur upgrade CUDA 12.8 yang berfungsi. (#120)
- **@Roiki11** ❤️: Berargumen untuk penyimpanan bersama dengan referensi jalur alih-alih transfer file HTTP untuk komputasi AI off-box. (#189)

Terima kasih juga kepada anggota komunitas yang melaporkan hal-hal ini melalui Discord dan email, yang namanya tidak kami catat: permintaan crop squircle (#602), unduhan image-to-PDF yang dimulai dan tidak pernah selesai (#604, #607), tool Delete Pages yang macet (#594), teks Arab yang hilang dari pdf-to-text (#603), dan diagnosis di balik fallback GPU ONNX (#490).

[Diff lengkap di GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v2.1.0...v2.2.0)

---

## v2.0.0 {#v2-0-0}

SnapOtter 2.0 mengubah toolkit gambar menjadi rangkaian manipulasi file yang lengkap: 200+ tool di lima modalitas (Image, Video, Audio, PDF, dan Files), dibangun ulang di atas Postgres 17 dan antrean job berbasis Redis, dengan `docker run` satu perintah. Ini adalah rilis besar; baca Perubahan yang merusak kompatibilitas sebelum melakukan upgrade dari 1.x.

### Fitur baru {#new-features}

- **Empat modalitas tool baru**: Video, Audio, PDF, dan Files bergabung dengan Image, membawa katalog ke 200+ tool.
- **Background job yang tahan lama**: Antrean berbasis Redis (BullMQ) menjalankan setiap tool sebagai job yang dilacak dengan progres SSE langsung.
- **Mode all-in-one kontainer tunggal**: Satu `docker run` mem-boot instance lengkap dengan Postgres dan Redis tertanam.
- **Bundel AI sesuai permintaan**: Penghapusan latar belakang, OCR, transkripsi, upscaling, deteksi dan penyempurnaan wajah, penghapus objek, pewarnaan, dan restorasi foto dipasang dari UI. Akselerasi GPU terdeteksi per framework.
- **Sign PDF**: Gambar, ketik, atau unggah tanda tangan lalu tempatkan di PDF langsung di browser.
- **Automate**: Pembuat pipeline visual yang merangkai tool, dengan sembilan templat siap pakai.
- **83 preset konversi sekali klik**: Konverter khusus JPG-ke-PNG, MP4-ke-GIF, dan sejenisnya dengan pencarian fuzzy.
- **Editor gambar berbasis layer**: Editor bertenaga Konva di `/editor` dengan kuas, bentuk, penyesuaian, filter, dan kurva.
- **Pustaka Files**: Simpan hasil apa pun dan gunakan kembali sebagai input untuk tool lain.
- Tool yang disematkan, zoom dan pan dalam kanvas, 21 bahasa, dan kemampuan enterprise (OIDC/SSO, SAML, SCIM, penyimpanan S3, izin per tool, ekspor audit, pelacakan terdistribusi).

### Peningkatan {#improvements}

- Membatalkan proses yang sedang berjalan. (#137)
- Dekode RAW resolusi penuh melalui LibRaw, termasuk DNG. (#289)
- Deployment non-root dan foreign-UID (TrueNAS, Unraid, OpenShift, PUID/PGID). (#230, #127)
- Deteksi pemasangan AI yang akurat dan alur pemasangan yang diperkuat. (#214, #352)
- Penguatan privasi: tidak ada egress pihak ketiga otomatis, plus mode strict-offline opsional.
- Tombol umpan balik yang selalu aktif, bahkan dengan analitik dimatikan.

### Perbaikan bug {#bug-fixes}

- `RATE_LIMIT_PER_MIN=0` menonaktifkan pembatasan laju untuk route tool lagi. (#271)
- Memperbaiki jalur virtualenv AI di dalam image Docker. (#390)
- Kompatibilitas sharp 0.35.2+. (#362)
- Perbaikan tata letak editor gambar: penggaris, perilaku isian, sidebar, dan ukuran kanvas. (#258, #259)
- Menyelesaikan terjemahan bahasa Italia. (#231, #206, #425)
- Audio normalize dan loudnorm mempertahankan sample rate sumber.
- Penguatan SSRF: pencocokan CIDR IPv6 numerik dan pra-pemindaian URL yang diperluas. (#287)
- PDF yang dihasilkan diberi cap SnapOtter sebagai Producer.
- mediapipe terpasang di Python 3.13 dan Debian 13.

### Perubahan yang merusak kompatibilitas {#breaking-changes}

2.0 mengganti basis data SQLite tertanam dengan Postgres 17 dan menambahkan Redis 8 untuk antrean job. Data 1.x Anda bermigrasi secara otomatis pada boot pertama, tetapi stack kontainer berubah, jadi cadangkan seluruh volume `/data` Anda terlebih dahulu (1.x menjalankan SQLite dalam mode WAL, jadi data yang telah di-commit biasanya berada di `snapotter.db-wal`). Kemudian pilih image kontainer tunggal (Postgres dan Redis tertanam, hanya root) atau stack Compose (aplikasi plus Postgres 17 dan Redis 8). Lihat [panduan migrasi](https://github.com/snapotter-hq/SnapOtter/blob/main/MIGRATING.md) dan [panduan upgrade](/id/guide/upgrading).

### Pemutakhiran {#upgrade}

```bash
docker pull snapotter/snapotter:2.0.0
```

Atau dengan Docker Compose:

```bash
docker compose pull && docker compose up -d
```

[Diff lengkap di GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v1.17.2...v2.0.0)

---

## v1.17.2 {#v1-17-2}

Tool HTML ke Image baru, aksesibilitas WCAG 2.2 AA, penguatan keamanan dari pengujian penetrasi, dan 5 perbaikan Docker penting.

### Fitur baru {#new-features-1}

- **HTML ke Image**: Tangkap tangkapan layar dari URL atau HTML mentah sebagai PNG/JPEG/WebP. Tangkapan halaman penuh, viewport kustom, mode gelap.
- **Konvensi secret Docker _FILE**: Pasang variabel env sensitif sebagai file alih-alih teks biasa. (#205)
- **Lisensi enterprise dan penyimpanan S3**: Kunci lisensi komersial opsional dan penyimpanan objek yang kompatibel dengan S3.
- **Peningkatan editor bentuk**: Transparansi isian/goresan, pemilih warna RGBA, gaya garis putus-putus.
- **Arsip rilis siap pakai**: Unduh tarball dari GitHub Releases untuk instalasi non-Docker (Proxmox, bare metal, LXC). (#202)

### Peningkatan {#improvements-1}

- **Aksesibilitas WCAG 2.2 AA**: Lewati navigasi, jebakan fokus, region aria-live, dukungan gerakan tereduksi, rasio kontras yang benar. (#209)
- **Responsivitas seluler**: Pengaturan responsif, sambung ulang otomatis SSE saat beralih tab di seluler. (#203, #204)
- **Kualitas penghapusan latar belakang**: Penghalusan tepi, dekontaminasi warna, pemilihan format keluaran.
- **Terjemahan bahasa Italia**: ~145 string baru oleh @albanobattistella. (#206)
- **Dokumentasi API per tool**: 53 halaman dokumen dengan parameter, contoh, dan format respons.
- **Unduhan model AI**: Logika coba ulang dengan backoff eksponensial untuk HuggingFace. (#201)

### Perbaikan bug {#bug-fixes-1}

- Kontainer Docker yang baru sama sekali tidak dapat digunakan (pembatasan laju memblokir semua permintaan).
- Tool AI deteksi wajah (blur-faces, red-eye-removal, enhance-faces, passport-photo) gagal di semua platform.
- File HEIC rusak di ARM (ketidakcocokan simbol libheif).
- Bundel AI upscale dan restore-photo gagal dipasang di ARM.
- OCR menggunakan versi CUDA yang salah pada kontainer GPU.
- Bypass penjaga SSRF melalui alamat IPv6 yang dipetakan ke IPv4 heksadesimal. (Kredit: @tonghuaroot)
- Dekode HEIC iPhone dengan gambar tambahan. (#183, #199)
- Real-ESRGAN CUDA OOM pada GPU 8GB. (#200)
- 6 error Sentry produksi dan 7 bug QA. (#208)

### Keamanan {#security}

- 10 temuan uji penetrasi ditangani (bypass XFF, crash JSON cacat, pipeline tak terbatas, XSS log audit, metode TRACE, dan lainnya). (#207)
- Bypass SSRF IPv6 heksadesimal diblokir. (Kredit: @tonghuaroot)
- Image dasar Dockerfile disematkan berdasarkan digest.

### Pemutakhiran {#upgrade-1}

```bash
docker pull snapotter/snapotter:1.17.2
```

Atau dengan Docker Compose:

```bash
docker compose pull && docker compose up -d
```

[Diff lengkap di GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v1.17.1...v1.17.2)

---

## v1.17.1 {#v1-17-1}

Demo langsung, halaman landing per tool, dan sekumpulan perbaikan penyempurnaan.

### Fitur baru {#new-features-2}

- **Demo langsung** - [demo.snapotter.com](https://demo.snapotter.com) memungkinkan orang mencoba SnapOtter tanpa memasang apa pun.
- **Halaman indeks tool** - Jelajahi semua 50+ tool di `/tools` dengan pencarian dan filter kategori.
- **50+ halaman landing SEO** - Setiap tool kini memiliki halaman landing khusus dengan FAQ, kasus penggunaan, dan tabel perbandingan.
- **Pratinjau latar belakang** - Slider sebelum-sesudah menampilkan latar belakang kotak-kotak di balik gambar transparan.
- **Generator kata sandi kuat** - Tombol sekali klik di formulir Add Members.

### Perbaikan bug {#bug-fixes-2}

- Tool info HEIC/HEIF tidak lagi gagal (pra-dekode ditambahkan).
- Pemasangan bundel model AI menampilkan pesan error yang lebih baik dan menghormati batas sumber daya.
- Thumbnail pustaka dimuat dengan benar (header autentikasi hilang).
- Menu dropdown tidak lagi terpotong pada tabel pengaturan People dan Teams.
- Persentase perbandingan ukuran disembunyikan pada tool non-kompresi.
- Tautan kebijakan privasi ganda dihapus.
- Terjemahan bahasa Italia ditambahkan untuk pengaturan fitur AI.
- Ikon Lucide yang diganti nama diperbarui (Wand2, Columns).

### Infrastruktur {#infrastructure}

- OpenSSF Scorecard diperkuat dari 4.3 ke ~7.0.
- Tes CI diparalelkan menjadi 4 shard dengan fixture yang diperkecil.
- 41 pembaruan dependensi.

### Pemutakhiran {#upgrade-2}

```bash
docker pull snapotter/snapotter:1.17.1
```

Atau dengan Docker Compose:

```bash
docker compose pull && docker compose up -d
```

[Diff lengkap di GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v1.17.0...v1.17.1)

---

## v1.17.0 {#v1-17-0}

Lima tool baru, editor gambar lengkap, login SSO, 20 bahasa. Mungkin seharusnya menjadi tiga rilis terpisah, tetapi jadinya begini.

### Fitur baru {#new-features-3}

- **Editor gambar** - Layer, kuas, bentuk, penyesuaian, filter, kurva, pintasan keyboard. Berjalan di browser Anda, memproses di perangkat keras Anda.
- **Autentikasi OIDC / SSO** - Login dengan Google, GitHub, Okta, atau penyedia OpenID Connect apa pun. Atur beberapa variabel env dan tim Anda memakai akun mereka yang sudah ada.
- **Generator meme** - 100 templat bawaan dengan render teks melalui opentype.js. Atau unggah gambar Anda sendiri.
- **Beautify** - Masukkan tangkapan layar, keluarkan gambar yang dipoles. Bingkai perangkat (macOS, Windows, browser), bayangan, gradien, preset media sosial.
- **Simulasi buta warna** - Pratinjau tampilan gambar dengan protanopia, deuteranopia, tritanopia, dan defisiensi penglihatan warna lainnya.
- **Pemperbaiki transparansi PNG** - Mendeteksi PNG transparan-palsu dan memperbaikinya dengan matting HR BiRefNet. Penghapusan watermark opsional melalui inpainting LaMa.
- **Perluasan kanvas AI** - Perluas batas gambar dengan isian AI. Tiga tingkat kualitas (cepat, seimbang, kualitas) tergantung berapa banyak waktu GPU yang ingin Anda korbankan.
- **20 bahasa** - Arab, Mandarin (Sederhana/Tradisional), Ceko, Belanda, Prancis, Jerman, Hindi, Indonesia, Italia, Jepang, Korea, Polandia, Portugis, Rusia, Spanyol, Thai, Turki, Ukraina, Vietnam. RTL berfungsi untuk bahasa Arab.
- **Impor URL** - Tempelkan URL ke dropzone atau impor massal dari daftar. Pengambilan sisi server dengan proteksi SSRF.
- **Penghapus multi-file** - Gambar mask penghapus di beberapa gambar, proses semuanya dengan satu klik. Goresan bertahan per gambar.
- **Impor/ekspor pipeline** - Simpan rantai tool sebagai JSON, bagikan dengan orang lain.
- **17 format RAW kamera baru** melalui exiftool, plus input QOI, JP2, EPS, DDS, CUR, DPX, FITS, PPM/PGM/PBM, SVGZ, dan APNG. Codec keluaran baru untuk BMP, ICO, JP2, QOI. Ekspor AVIF, TIFF, GIF, JXL, dan PSD dipulihkan dari cabang yang sebelumnya hilang.

### Peningkatan {#improvements-2}

- **Penyempurnaan gambar** - Mengganti pipeline lama dengan CLAHE + normalise + gamma. Toggle Deep Enhance baru menggunakan model AI untuk hasil yang lebih agresif.
- **Restore photo** - Deteksi goresan ditulis ulang dengan pemfilteran Otsu 8-sudut. Inpainting LaMa kini berjalan pada resolusi native.
- **Format eksotis di mana-mana** - OCR, image-to-PDF, generator favicon, komposisi, stitch, dan vectorize semuanya kini mendekode HEIC, RAW, PSD.
- **Compress** - Toleransi ukuran target diperketat dari 5% ke 1%. Ukuran target adalah mode default. Menambahkan tombol stepper dan pemilih unit KB/MB.
- **Pembersihan Sentry** - 644 peristiwa tak dapat ditindaklanjuti difilter. Error nyata kini ditangani dengan benar.
- **Deteksi GPU** - Diagnostik lebih baik untuk kontainer di mana CUDA ada tetapi nvidia-smi tidak.
- **Mode auth dinonaktifkan** - Pengguna anonim ditanamkan di DB dengan peran admin. Kunci API, pipeline, dan file pengguna tidak lagi rusak karena kendala FK.
- **2.705+ tes baru** di seluruh unit, integrasi, dan E2E.

### Perbaikan bug {#bug-fixes-3}

- Upscale di CPU tidak lagi kehabisan waktu pada perangkat NAS dan perangkat keras berdaya rendah.
- Logo kode QR tidak lagi membuat pratinjau menghilang secara permanen.
- Overflow crop diperbaiki untuk gambar potret tinggi.
- File alfa TIFF dengan benar memaksa keluaran PNG alih-alih menghasilkan korupsi.
- Dekode HDR/EXR mengonversi ke 8-bit sebelum CLAHE, memperbaiki kegagalan dekode.
- Buffer input landmark wajah dikonversi ke PNG sebelum sidecar Python, memperbaiki crash.
- Find duplicates menangani batch berformat campuran dan error jaringan.
- Pratinjau Beautify diperbarui secara real time.
- Bilah progres untuk stitch dan vectorize.
- SVGZ ditangani oleh SVG-to-raster.
- Nama file non-ASCII diperbaiki melalui header X-File-Results yang di-percent-encode.

### Pemutakhiran {#upgrade-3}

```bash
docker pull snapotter/snapotter:1.17.0
```

Atau dengan Docker Compose:

```bash
docker compose pull && docker compose up -d
```

[Diff lengkap di GitHub](https://github.com/snapotter-hq/SnapOtter/compare/v1.16.0...v1.17.0)

---

## v1.14.0 {#v1-14-0}

Image Docker terpadu dengan deteksi otomatis GPU. Satu image menangani beban kerja CPU dan GPU. Compose yang disederhanakan menjadi satu file dengan rotasi log. Pra-unduh model kini menyertakan verifikasi dan smoke test.

---

## v1.13.0 {#v1-13-0}

Kontrol akses berbasis peran (RBAC). 14 izin granular, tiga peran bawaan (admin, editor, user), dukungan peran kustom. Pemeriksaan izin pada semua route API. Tab frontend difilter berdasarkan izin pengguna.

---

## v1.12.0 {#v1-12-0}

Tool PDF ke Image. Konversi halaman PDF ke PNG, JPEG, WebP, atau TIFF pada DPI kustom. Image Docker terpadu dengan deteksi otomatis GPU.

---

## v1.11.0 {#v1-11-0}

llms.txt yang dibuat otomatis melalui vitepress-plugin-llms untuk dokumentasi yang ramah AI.

---

## v1.10.0 {#v1-10-0}

Pengubahan ukuran sadar-konten (seam carving) dengan proteksi wajah. Ubah ukuran gambar sambil mempertahankan konten penting.

---

## v1.9.0 {#v1-9-0}

Tool Stitch / Combine. Gabungkan gambar secara berdampingan, ditumpuk vertikal, atau dalam kisi kustom.

---

## v1.8.0 {#v1-8-0}

Tool Edit Metadata. Lihat dan edit metadata EXIF, IPTC, dan XMP dengan antarmuka strip/keep yang granular.

---

## Rilis lama {#older-releases}

Untuk changelog tingkat commit yang lengkap termasuk rilis patch, lihat [GitHub Releases](https://github.com/snapotter-hq/snapotter/releases).
