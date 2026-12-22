---
description: "Edit PDF di browser. Ubah teks, tambah konten, beri anotasi, isi dan buat formulir, tanda tangani, redaksi, susun ulang halaman, dan bandingkan versi, semuanya diproses di server Anda sendiri."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: 12f073f5b8ec
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

PDF Editor membuka PDF di ruang kerja pengeditan lengkap di `/pdf-editor`. Anda dapat mengubah teks yang sudah ada di halaman, menambah teks dan gambar, menandai dokumen, mengisi atau membuat formulir, menandatanganinya, meredaksinya secara permanen, dan menyusun ulang halamannya. Seperti setiap tool SnapOtter, file diproses di server Anda. Browser menggambar halaman dan mengumpulkan edit Anda, sedangkan server membuat PDF yang Anda unduh.

Untuk antarmuka HTTP, lihat [PDF Editor di referensi REST API](/id/api/rest#pdf-editor).

## Buka PDF {#open}

Salah satu cara berikut memulai sesi pengeditan:

- **Navigasi atas**: pilih **PDF Editor** (di ponsel, bilah bawah), lalu letakkan PDF di halaman, pilih satu dari perangkat Anda, atau gunakan **Open from library** saat pustaka file diaktifkan.
- **Tools**: buka tool **PDF Editor** dan pilih **Open PDF editor**.
- **Files**: pilih PDF di pustaka dan pilih **Open in PDF Editor**. **Save to library** kemudian menambahkan versi baru file tersebut, bukan salinan terpisah, dan versi sebelumnya tetap ada di riwayatnya.
- **Hasil tool**: setelah tool PDF selesai dengan satu PDF (merge, compress, OCR, dan sebagainya), pilih **Edit in PDF Editor** untuk melanjutkan dari keluarannya. Jika editor masih menyimpan edit yang belum disimpan, editor bertanya dulu sebelum menggantinya.

PDF yang dilindungi password meminta passwordnya dan mencoba lagi jika Anda salah memasukkan. Editor mengunggah file sekali dan menyimpan salinan kerja di server selama sesi, sehingga PDF besar tidak dikirim ulang pada setiap penyimpanan.

## Tampilan dan navigasi {#view}

- Halaman bergulir terus-menerus dan baru dirender saat terlihat, sehingga dokumen panjang tetap ringan.
- Perbesar dengan toolbar, cubitan di layar sentuh, atau keyboard. Fit width, fit page, dan ukuran sebenarnya ada di menu zoom. **Rotate view** memutar tampilan tanpa mengubah file.
- Bilah status menampilkan nomor halaman dan zoom. Ketik angka di dalamnya untuk melompat ke halaman.
- Pilih dan salin teks langsung dari halaman. **Search** (Ctrl/Cmd+F) mencantumkan setiap hasil dengan opsi huruf besar-kecil dan kata utuh, lalu menyorotnya di halaman.
- Panel samping memiliki tab **Pages** (thumbnail), **Bookmarks**, **Search**, **Comments**, **Attachments**, **Layers**, **Signatures**, dan **Redactions**. Layers mengalihkan konten opsional (hanya tampilan).
- **Print** di menu simpan mencetak status terkini yang dirender server, termasuk edit.

## Edit teks yang ada {#edit-text}

Pilih **Edit text** dan klik satu baris teks. Ketik menimpanya, lalu tekan Enter untuk menerapkan atau Esc untuk membatalkan. Panel properti mengubah font, ukuran, warna, tebal, dan miring dari span yang diedit.

Pengeditan bekerja per span, satu rangkaian teks dalam satu font dan ukuran. Paragraf tidak disusun ulang: jika teks baru Anda lebih panjang dari aslinya, teks itu terus memanjang dan editor memperingatkan bahwa teks tumpang tindih dengan apa yang mengikutinya. Untuk penulisan ulang yang lebih panjang, hapus span dan tambahkan kotak teks.

Saat Anda menyimpan, server menghapus glyph asli dan menulis teks baru:

- Server memakai ulang font tersemat milik PDF itu sendiri bila font tersebut memiliki setiap karakter yang Anda ketik.
- Jika tidak, server memilih font terdekat dari set Noto bawaan (sans, serif, mono) dan menampilkan catatan **font fallback** pada span.
- Span dari lapisan teks OCR juga menggambar ulang kata hasil pindaian di bawahnya.

**Find and replace** (Ctrl/Cmd+H, atau Cmd+Option+F di Mac) menjalankan edit yang sama ke seluruh dokumen. Kecocokan yang melintasi teks dengan gaya berbeda dilewati, dan catatan penyimpanan menyebutkan jumlahnya.

## Tambah konten {#add-content}

| Tool | Yang ditambahkan |
|---|---|
| **Add text** | Kotak teks dengan font, ukuran, warna, tebal, miring, garis bawah, perataan, tinggi baris, latar belakang, border, rotasi, dan opasitas. Teks kanan-ke-kiri dan CJK dibentuk dengan benar. |
| **Add image** | PNG, JPEG, WebP, atau SVG (di-rasterisasi). Pindahkan, ubah ukuran, putar, pangkas, dan atur opasitas. |
| **Whiteout** | Kotak berisi warna di atas konten. Menyembunyikan apa yang ada di bawahnya pada halaman tetapi **tidak** menghapusnya. Gunakan [redaksi](#redact) untuk apa pun yang sensitif. |
| **Link** | Area yang dapat diklik yang mengarah ke alamat web (`http`, `https`, `mailto`) atau halaman lain. Tautan yang ada dapat diedit atau dihapus. |
| **Crop pages** | Menetapkan crop box untuk satu halaman, semua halaman, atau rentang. Tidak ada yang dihapus: konten di luar pemangkasan tetap ada di file. |

Kotak teks dapat disimpan sebagai konten halaman atau sebagai anotasi FreeText, yang tetap dapat diedit di pembaca PDF lain.

## Anotasi dan komentar {#annotate}

Setiap markup adalah anotasi PDF bawaan, sehingga pembaca lain juga menampilkannya.

- **Highlight, underline, strikethrough, squiggly**: pilih teks, lalu pilih tool-nya (atau pilih tool dulu lalu pilih teks).
- **Sticky note**, **freehand** (preset pena dan stabilo, penghapus untuk goresan), **shapes** (persegi panjang, elips, garis, panah, polyline, poligon, awan), dan **stamps** (preset seperti Approved, Draft, dan Confidential, teks kustom, atau gambar).
- **Measure**: tetapkan skala dari jarak yang diketahui, lalu ukur jarak, keliling, dan luas. Hasilnya disimpan sebagai anotasi pengukuran beserta labelnya.
- **Panel Comments**: mencantumkan setiap anotasi dengan penulis, tanggal, status, dan balasan, serta melompat ke anotasi itu. Balasan dan perubahan status (accepted, rejected, completed, cancelled) disimpan ke dalam file.
- Anotasi yang sudah ada di PDF dapat dipilih. Pindahkan, ubah ukuran, ubah gaya, edit, atau hapus seperti anotasi baru.

## Isi dan buat formulir {#forms}

PDF dengan kolom formulir menampilkan spanduk dan menyorot kolomnya. Klik kolom untuk mengisinya: teks (satu baris, multibaris, comb), kotak centang, tombol radio, dropdown, dan list box. Nilai disimpan menurut nama kolom dengan nilai ekspor asli file.

Tool **Form** membuat, mengedit, dan menghapus kolom: teks, kotak centang, grup radio, dropdown, list box, placeholder tanda tangan, dan tombol. Masing-masing memiliki nama, tooltip, flag wajib diisi dan hanya-baca, nilai default, opsi (label yang ditampilkan dan nilai yang disimpan), dan pengaturan font. Menghapus satu tombol dari grup radio hanya menghapus tombol itu. Kolom baru yang memakai ulang nama yang sudah ada berbagi nilainya, dan editor memperingatkan Anda.

Skrip kolom dan kalkulasi tidak dijalankan (lihat [keterbatasan](#limits)).

## Tanda tangan {#sign}

Ada dua jenis tanda tangan, dan keduanya berbeda.

**Tanda tangan visual.** Gambar, ketik, atau unggah tanda tangan, paraf, atau tanggal hari ini, lalu klik halaman untuk menempatkannya. Ini gambar di halaman, bukan tanda tangan kriptografis. Tanda tangan yang tersimpan hanya ada di browser ini. Mengklik kolom tanda tangan yang kosong membuka papan tanda tangan untuknya.

**Tanda tangan sertifikat.** Pilih **Sign with a certificate**, unggah file `.p12` atau `.pfx` (hingga 100 KB) beserta passwordnya, lalu pilih tempatnya: kolom tanda tangan kosong yang ada, kotak baru yang Anda gambar, atau tidak terlihat. Alasan, lokasi, dan kontak bersifat opsional. Tanda tangan ditambahkan sebagai langkah terakhir penyimpanan, sehingga semua hal lain di dokumen sudah final lebih dulu. Sertifikat dan passwordnya dipakai untuk satu penyimpanan itu saja dan tidak pernah disimpan, serta tidak pernah ditulis ke draf pemulihan.

Panel **Signatures** mencantumkan tanda tangan yang sudah ada di PDF: penanda tangan, waktu penandatanganan, apakah konten masih utuh, apakah ada yang berubah setelah penandatanganan, dan apakah tanda tangan mencakup seluruh dokumen. Panel ini membaca data file itu sendiri. Panel tidak memeriksa apakah sertifikat terhubung ke otoritas tepercaya dan tidak pernah membuat permintaan jaringan (tanpa pencarian pencabutan atau stempel waktu).

Menyimpan PDF yang sudah memiliki tanda tangan digital menulis ulang file, yang membatalkan tanda tangan itu. Editor meminta konfirmasi Anda terlebih dahulu.

## Redaksi {#redact}

Redaksi menghapus konten secara permanen saat Anda menyimpan. Tandai apa yang akan dihapus, tinjau daftarnya di panel **Redactions**, lalu simpan. Editor meminta konfirmasi setelah ada tanda.

Anda dapat menandai dengan:

- **Menggambar area.** Semua yang disentuh kotak dihapus.
- **Memilih teks.** Hanya karakter yang dipilih yang dihapus, sehingga baris di sekitarnya dengan jarak baris rapat tetap utuh.
- **Redact all matches** di Search. Server mencari ulang file saat penyimpanan dan mungkin menemukan beberapa kecocokan lebih banyak atau lebih sedikit daripada jumlah yang ditampilkan editor.

Yang dihapus oleh redaksi:

- Teks, piksel gambar, dan seni garis vektor di bawah setiap tanda. Kotak diisi dengan warna pilihan Anda, dengan teks overlay opsional.
- Anotasi, kolom formulir, dan tautan yang menyentuh sebuah tanda.
- Untuk redaksi pencarian, setiap kemunculan istilah di komentar, alamat tautan, nilai formulir, bookmark, lampiran, serta properti dokumen dan metadata XMP.

Yang tidak dilakukannya:

- Redaksi tidak menghapus metadata yang tidak Anda sebutkan dalam pencarian. Aktifkan **Also remove document metadata** untuk menghapus judul, penulis, subjek, dan kata kunci file yang disimpan.
- Redaksi tidak mengubah file asli di perangkat Anda atau di pustaka Anda. Simpan salinan dan simpan file asli di tempat yang aman.
- Edit teks di dalam area yang diredaksi dibuang, dan catatan penyimpanan menyebutkannya.

Gunakan [Whiteout](#add-content) hanya untuk penutupan kosmetik. Teks di bawah kotak whiteout masih ada di file.

## Halaman {#pages}

Panel **Pages** bekerja pada thumbnail: seret untuk mengurutkan ulang, pilih beberapa (klik, Shift atau Ctrl/Cmd, tekan lama di layar sentuh), putar, hapus, duplikat, sisipkan halaman kosong (ukuran sama, A4, Letter, atau kustom), sisipkan halaman dari PDF atau gambar lain, ganti halaman, atau ekstrak pilihan ke PDF baru. Menghapus halaman juga menghapus edit-nya dalam langkah undo yang sama.

## Pengaturan dokumen {#document}

- **Bookmarks**: tambah dari halaman saat ini, ganti nama, seret untuk mengurutkan dan membuat tingkat, hapus.
- **Page labels** (angka romawi, awalan, dan sebagainya) dan **metadata** (judul, penulis, subjek, kata kunci).
- **Attachments**: lihat dan unduh file tersemat, tambah file, hapus.

## Header, footer, nomor Bates, dan watermark {#page-marks}

Masing-masing memiliki dialog dengan pratinjau langsung dan rentang halaman.

- **Header dan footer** dengan teks kiri, tengah, dan kanan. Token `{page}`, `{pages}`, `{date}`, dan `{title}` mengisi nomor halaman, jumlah halaman, tanggal simpan, dan judul dokumen. Halaman pertama dapat dilewati secara opsional.
- **Penomoran Bates** dengan awalan, akhiran, nomor awal, jumlah digit, dan satu dari enam posisi sudut atau tepi.
- **Watermark** berupa teks atau gambar: opasitas, rotasi, di tengah atau berpetak, di atas atau di bawah konten halaman.

Semua ini digambar ke file yang disimpan sebagai konten halaman. Bukan anotasi yang dapat dihapus.

## Simpan dan ekspor {#export}

**Save** mengunduh PDF yang sudah diedit. Menu di sebelahnya memiliki **Save to library**, **Download**, dan **Print**. Menyimpan ke pustaka dari file yang Anda buka dari Files menambahkan versi baru file tersebut.

Opsi ekspor, diterapkan saat menyimpan:

- **Flatten** anotasi dan kolom formulir menjadi konten halaman.
- **Remove metadata**.
- **Linearize** untuk tampilan web yang cepat.
- **Password protect**: password buka, password pemilik, dan izin (cetak, salin, ubah, anotasi, isi formulir).
- Untuk PDF/A, gunakan [PDF/A Converter](/id/tools/pdf/pdfa-convert) pada hasilnya.

Catatan dari penyimpanan terakhir (font fallback, kecocokan yang dilewati, tanda tangan yang tidak lagi valid) tercantum dari jumlah peringatan di bilah status.

## PDF hasil pindaian: jadikan dapat diedit {#ocr}

Jika PDF berupa hasil pindaian, editor menawarkan **Make editable**. Pilih bahasa OCR dan editor mengenali teksnya lalu memuat ulang hasilnya sebagai dokumen dasar baru. Langkah ini mengatur ulang riwayat undo Anda, dan editor memperingatkan Anda sebelum memulai. Setelah itu, kata-kata yang dikenali dapat diedit seperti teks lain. OCR memerlukan mesin OCR di server Anda, yang sama dengan yang dipakai tool [OCR PDF](/id/tools/pdf/ocr-pdf).

## Bandingkan {#compare}

Pilih **Compare with another PDF** di bilah atas, lalu pilih PDF kedua dari perangkat Anda. File itu tetap di browser Anda dan tidak pernah diunggah, dan yang dilindungi password meminta passwordnya. Dokumen yang terbuka dibandingkan sebagaimana saat dibuka, tanpa edit Anda yang belum disimpan. Kedua dokumen bergulir dan diperbesar bersama secara berdampingan, halaman demi halaman. **Differences** menumpangkan diff piksel berwarna merah, dan daftar **Changes** menampilkan perubahan teks tingkat kata serta melompat ke masing-masing. Bila jumlah halaman berbeda, halaman tanpa pasangan dihitung sebagai berubah.

## Draf dan pemulihan {#drafts}

Pekerjaan Anda disimpan ke IndexedDB browser sekitar satu setengah detik setelah setiap perubahan: file asli, edit, dan gambar yang Anda tambahkan. Jika tab ditutup, browser mogok, atau sesi server kedaluwarsa, halaman awal PDF Editor menawarkan untuk memulihkannya, dan editor memulai ulang sesi dari file asli yang tersimpan dengan sendirinya.

- Draf hanya ada di browser ini, satu per file, dan halaman awal mencantumkan lima yang terbaru.
- Dokumen dengan file asli ditambah file tambahan lebih dari 150 MB tidak mendapat draf.
- Sertifikat dan password sertifikat tidak pernah ditulis ke draf.
- Tutup tanpa menyimpan, dan draf dihapus.
- Sesi di server dihapus saat Anda menutup tab, dan kedaluwarsa setelah [`PDF_EDITOR_SESSION_TTL_HOURS`](/id/guide/configuration#processing-limits) tanpa aktivitas.

Undo dan redo mencakup setiap tindakan, dan riwayatnya bertahan setelah penyimpanan.

## Seluler {#mobile}

Di ponsel, fitur yang sama ada di balik bilah bawah yang membuka sheet untuk tool, halaman, panel, dan properti. Cubit untuk memperbesar dan seret dengan dua jari untuk menggeser. Satu jari menggambar saat tool gambar aktif dan menggulir bila tidak. Pemilihan sentuh memiliki gagang lebih besar, dan tekan lama pada objek membuka menunya (salin, duplikat, hapus, komentar, urutan).

## Pintasan keyboard {#shortcuts}

Ctrl adalah Cmd di Mac. Pintasan diabaikan saat Anda mengetik di sebuah kolom atau saat dialog terbuka.

| Pintasan | Tindakan |
|---|---|
| Ctrl+Z | Undo |
| Ctrl+Shift+Z atau Ctrl+Y | Redo |
| Ctrl+F | Cari di dokumen |
| Ctrl+H (Cmd+Option+F di Mac) | Cari dan ganti |
| Page Down, Page Up | Halaman berikutnya, sebelumnya |
| Home, End | Halaman pertama, terakhir |
| `+` atau `=`, `-` | Perbesar, perkecil |
| `0` | Fit page |
| Ctrl+Alt+1 | Ukuran sebenarnya |
| Ctrl+Alt+2 | Fit width |
| Tab, Shift+Tab | Pilih objek berikutnya, sebelumnya di halaman (tool Select) |
| Enter | Edit objek yang dipilih, seperti kotak teks |
| Tombol panah | Geser pilihan sebesar 1 poin (10 dengan Shift) |
| Delete atau Backspace | Hapus pilihan |
| Ctrl+C, Ctrl+X, Ctrl+V | Salin, potong, tempel. Menempel gambar dari clipboard sistem menambahkannya sebagai gambar |
| Ctrl+D | Duplikat pilihan |
| Ctrl+A | Pilih semua objek di halaman (tool Select) |
| Esc | Hapus pilihan, tutup menu, atau batalkan yang sedang Anda gambar |
| Enter (saat menggambar bentuk atau pengukuran) | Selesaikan gambar |
| Backspace (saat menggambar) | Hapus titik terakhir |
| Enter, Delete, Esc (tool Form) | Edit, hapus, atau batal pilih kolom yang dipilih |
| Shift saat menyeret | Pertahankan proporsi, atau kunci rotasi ke 15 derajat |
| Ctrl saat menyeret | Matikan snapping |
| Alt saat menyeret (tool Select) | Paksa kotak pilihan alih-alih memilih teks |

## Batasan dan yang tidak didukung {#limits}

- **Pengeditan teks bersifat tingkat span.** Tidak ada penyusunan ulang paragraf. Edit yang panjang berarti kotak teks baru.
- **JavaScript formulir tidak berjalan.** Kolom terhitung, validasi, dan aksi tetap ada di file tetapi tidak dieksekusi. Nilai yang Anda ketik disimpan apa adanya.
- **Formulir XFA tidak dapat diisi.** Editor menampilkan kolom AcroForm dokumen bila ada, dan memberi tahu bila hanya XFA yang ada.
- **Kepercayaan tanda tangan tidak diverifikasi.** Panel Signatures hanya melaporkan integritas dan modifikasi, tanpa pemeriksaan rantai sertifikat, pencabutan, atau stempel waktu, dan tanpa akses jaringan.
- **Beberapa fitur dokumen tidak bertahan setelah penyimpanan.** JavaScript tingkat dokumen, `/OpenAction`, portofolio PDF, dan tanggal lampiran dibuang. Named destination ditulis sebagai tujuan halaman eksplisit. Bookmark, label halaman, metadata, XMP, konten opsional, preferensi penampil, dan file tersemat dibawa serta.
- **PDF bertag.** Tag struktur mungkin tidak lagi cocok dengan halaman yang diedit, dan catatan penyimpanan menyebutkannya. Perbaikan aksesibilitas di luar cakupan.
- **Teks yang disisipkan memakai font bawaan.** Teks yang Anda tambah atau ketik ulang hanya dapat memakai font tersemat asli (untuk span yang ada) atau font yang dimiliki server: Noto Sans, Serif, Mono, dan Sans CJK, ditambah Arab, Ibrani, Devanagari, Bengali, dan Thai, serta Helvetica, Times, dan Courier standar. Font yang tidak terpasang digantikan font terdekat disertai pemberitahuan.
- **Batas** halaman, objek, ukuran file tambahan, dan sesi terbuka ditetapkan oleh administrator Anda. Halaman dibatasi 2.000 secara default.
- Kolaborasi waktu nyata tidak didukung.

## Catatan self-hosting {#self-hosting}

- **Font.** Image menyertakan set font Noto yang dipakai editor, terpasang di `/usr/share/fonts`. Jika Anda membangun image sendiri, pasang Noto Sans, Noto Serif, Noto Sans Mono, keluarga CJK, dan font aksara di atas, atau arahkan `PDF_EDITOR_FONT_DIRS` ke direktori yang menyimpannya. Font yang hilang turun ke font standar dengan peringatan, dan tidak menggagalkan penyimpanan.
- **Penandatanganan.** Penandatanganan sertifikat dan validasi tanda tangan berjalan di lingkungan Python server, yang disertakan dalam image.
- **OCR.** Make editable memakai mesin OCR yang sama dengan tool OCR.
- **Batas dan sesi.** Variabel `PDF_EDITOR_*` di [Configuration](/id/guide/configuration#processing-limits) mengatur batas halaman, objek, file tambahan, dan dokumen edit, berapa banyak sesi yang boleh dibuka satu pengguna, berapa lama sesi menganggur bertahan, dan tempat font dicari.
- **Izin.** Editor berada di balik aturan akses tool yang sama dengan tool PDF lain, sehingga peran tanpa akses ke tool PDF Editor tidak dapat membuka atau menyimpan.
- **Penyimpanan.** Sesi dan file tambahannya berada di object storage yang Anda konfigurasi dan dihapus oleh penyapuan pembersihan setelah kedaluwarsa.
