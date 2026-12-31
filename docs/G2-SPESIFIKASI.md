# Spesifikasi Gelombang 2: analisis dan pemanfaatan hasil

Sumber: papan MVP-E0 sampai MVP-E15, User story, Swimlane 5 (Analisis) dan Swimlane 6 (Pemanfaatan), desain disetujui Kartika 28–29 Des 2026. Angka, tokoh, dan tanggal contoh ada di `docs/DATA-CONTOH-KANON.md` §12; bila berbeda, kanon yang dipakai. Rute, endpoint, dan nama tabel di sini **usulan** untuk pembangun; perilaku, teks, dan aturan privasi mengikuti papan.

Cara membaca: setiap layar memuat rute, peran, data yang tampil, aksi dan konfirmasinya, state wajib, riwayat dan email, aturan privasi, dan user story. "Tidak ditetapkan di desain" berarti papan tidak menyebutnya; pembangun memilih yang paling sederhana dan mencatatnya di PR.

## Peran

| Kode peran | Sebutan di layar | Di Gelombang 2 |
|---|---|---|
| `analyst` | Tim analis | E1–E6, E11, E13; menyusun draf program di E14 |
| `management` (**baru**) | Manajemen perusahaan | E7, E9, E14 (menetapkan program organisasi), E15 Layar 2 |
| `unit_head` | Kepala divisi (sebutan US-10) | E3 (konfirmasi), E8, E9 (laporan divisi), E14 (ikut atau program divisi, tindak lanjut anggota tim) |
| `hr_manager` | HR manager | E7, E9, E10, E14 (tindak lanjut individu, daftar program baca) |
| `company_admin` | Admin perusahaan | E3 (isian dan pantau), E12, E15 Layar 1. **Tidak melihat hasil** pada layanan dengan tim analis |
| `operator` | Tim platform (HCC) | Tidak punya layar G2 di desain |

- `management` ditambahkan ke `roleEnum` dan ke A6 Pengguna & peran. Contoh: Irawan Setiadi. Diberikan admin perusahaan di A6, tanpa batas jumlah (keputusan PO 31 Des).
- Satu akun bisa beberapa peran; pengalih peran di menu profil tetap seperti Gelombang 1.
- Menu per peran (dari papan):
  - Tim analis: Ruang analisis, langkah 1–5 (Uji kualitas, Sifat kerja tim, Peta dan pola, Validasi temuan, Terbitkan), Opsional: Triangulasi, Lainnya: Parameter.
  - Manajemen: Hasil survei, Laporan, Program tindak lanjut, Bantuan.
  - HR manager: Hasil survei, Data dengan identitas peserta, Laporan, Tindak lanjut individu, Bantuan.
  - Kepala divisi: Hasil divisi, Sifat kerja divisi, Laporan divisi, Program, Pengisian survei, Bantuan.
  - Admin perusahaan: menu Gelombang 1 + Pengaturan › Sifat kerja tim, Riwayat akses data dengan identitas peserta, Ukur ulang.

## Aturan lintas layar

1. **Lapis akses di server.** Setiap endpoint menyaring berdasarkan peran, `companyId`, dan untuk kepala divisi `unitId` dari sesi (`@CurrentCtx()`), tidak pernah dari body atau query. Kepala divisi tidak bisa membuka divisi lain lewat URL. PDF juga dibuat di server sesuai peran.
2. **Sebelum terbit** hanya tim analis yang melihat angka analisis. Peran lain melihat tahap dan tingkat respons dengan kalimat baku: "Analisis hasil baru akan dirilis setelah survei ditutup dan diperiksa tim analis." (US-50).
3. **Data dengan identitas peserta** (peta per orang E4, E10, berkas identitas E13, data mentah):
   - Kode 6 angka lewat email, berlaku 10 menit, sekali pakai, kirim ulang setelah 60 detik, 5 kali salah → dikunci 15 menit. Pesan salah selalu "Kode tidak cocok. Coba lagi."
   - Kode diminta lagi bila data dengan identitas tidak dipakai **lebih dari 60 menit**, dan saat masuk dari perangkat baru. Tanpa aplikasi autentikator, tanpa backup code. WhatsApp menyusul (Gelombang 3).
   - Setiap pembukaan, unduhan, dan ekspor tercatat di riwayat akses (E12) dengan lingkup dan alasan.
   - Izin unduh data mentah tetap 10 menit di sesi itu (perilaku Gelombang 1).
4. **Privasi agregat.** Unit < 5 orang (parameter "Ukuran kelompok minimal") digabung dan tidak diberi warna sendiri. Manajemen, kepala divisi, dan HR manager di E7–E9 hanya membaca agregat tanpa nama. Orang kunci ditulis "sedikit orang", tanpa jumlah.
5. **HR manager dan US-64.** Data dengan identitas hanya untuk peserta yang menyetujui (101 dari 123). Belum menjawab = tidak setuju. Angka agregat tetap memakai semua jawaban. Layar menulis jumlah yang disembunyikan.
6. **Kode warna** hanya untuk angka yang batasnya punya dasar (tabel "Dasar kode warna" di kanon §12.11), selalu dengan label teks dan tombol "Cara membaca" (4 bagian: apa yang diukur, kapan wajar atau perlu perhatian, pembanding, penegasan bukan ukuran kinerja). Angka lain netral dengan pembanding median atau acuan acak.
7. **Versi.** Nomor versi dan tanggal terbit tampil di chip judul semua layar hasil dan di setiap halaman PDF. Versi terbit dikunci; perubahan berikutnya = versi baru; versi lama dan versi ditarik tetap tersimpan.
8. **State wajib** di setiap layar: memuat, gagal memuat (dengan "Coba lagi" dan kalimat bahwa data aman), kosong, dan belum terbit bila layar itu layar hasil. State khusus disebut per layar.
9. **Aksi yang tidak bisa dibatalkan** memakai modal konfirmasi yang menyebut dampaknya; tombol pemicu `btn-secondary`, tombol konfirmasi `btn-danger`. Pengecualian G2-8: Terbitkan memakai `btn-primary` (hijau) karena versi bisa ditarik.
10. **Istilah.** Hipotesis awal (bukan kandidat temuan), data dengan identitas peserta (bukan data bernama), sistem, mesin pengolah, Bank pertanyaan standar, bank saran, library (tidak pernah "pustaka"), riwayat perubahan, riwayat akses. Layar, email, laporan, dan lembar pemberitahuan tidak menyebut cara kalimat disusun.
11. **Riwayat**: `audit.log(ctx, '<aksi>', { type, id, old, new })`, aksi snake_case Bahasa Indonesia seperti modul yang ada. Riwayat tidak bisa diubah atau dihapus, termasuk oleh admin.
12. **Email** lewat `MailService.send` (outbox), Bahasa Indonesia, tanpa isi hasil untuk admin.
13. **Validasi input** dengan Zod; batas panjang teks di bawah ini berlaku di klien dan server.

## E0. Urutan kerja Gelombang 2

Gelombang 2 mulai saat pengumpulan ditutup (Sel 19 Jan 2027 17.00) dan berjalan dalam tiga baris:

1. **Tim analis menyiapkan hasil (19–25 Jan)**: E1 Ruang analisis → langkah 1 E2 Uji kualitas → langkah 2 E3 Sifat kerja → langkah 3 E4 Peta dan pola → langkah 4 E5 Validasi temuan → langkah 5 E6 Terbitkan. Opsional di samping: E13 Triangulasi. Parameter (E11) bisa diubah kapan saja sebelum terbit.
2. **Pembaca hasil (sejak 25 Jan)**: E7 Hasil survei (manajemen, HR manager), E8 Hasil divisi (kepala divisi), E9 Laporan dan unduh PDF, lalu E14 Program tindak lanjut dan E15 Ukur ulang.
3. **Data dengan identitas peserta dan kendali**: E10 (HR manager), E11 Parameter (tim analis), E12 Riwayat akses (admin).

Terbitkan hanya terkunci oleh langkah 1–4. **E13, E14, dan E15 tidak pernah menahan Terbitkan** (G2-10). Tiga layar inti: E1, E5, E7.

Di luar Gelombang 2 (Gelombang 3): chatbot dan asisten tanya jawab, daftar mandiri dan pembayaran, paket mandiri (hanya kartu rencana di E6, US-51), WhatsApp Business API, pengaturan akses per peran oleh akun global, pilihan mesin pengolah (US-48). Layar S-06 hambatan antardivisi tidak dipakai.

---

## E1. Ruang analisis

- **Rute**: `/analisis` (beranda tim analis setelah pilih perusahaan, bila gelombang sudah ditutup).
- **Peran**: `analyst`.
- **Data**:
  - Subjudul: survei, tanggal tutup, keadaan "hari ini".
  - Banner "apa yang perlu dilakukan sekarang" dengan satu tombol utama (contoh: validasi 2 temuan tersisa).
  - Tiga kartu sama besar: Tingkat respons 83,6% (berwarna, Baik), Uji kualitas (9 lolos · 1 perlu perhatian · 1 informasi; pil "1 catatan"), Temuan siap terbit (netral, contoh "2 dari 4" pukul 14.00).
  - Lima langkah berurutan dengan status Selesai / Sedang berjalan / Terkunci dan teks "apa yang belum selesai". Langkah 5 Terbitkan: "Terkunci sampai langkah 1–4 selesai".
  - Kartu "Siapa yang sudah bisa melihat": manajemen, kepala divisi, HR manager, admin, tim analis, dengan apa yang mereka lihat sekarang.
  - Aktivitas terbaru (5 baris, "Lihat semua").
- **Aksi**: buka langkah; Unduh data mentah (modal kode email → izin 10 menit; sama dengan C1); pengalih perusahaan.
- **State**: memuat; gagal memuat ("Draf dan hasil uji Anda aman…", Coba lagi); pengumpulan belum ditutup ("Ruang analisis terbuka otomatis setelah pengumpulan ditutup…", tombol Pantau pengisian); uji otomatis sedang berjalan (contoh "uji 6 dari 11 selesai").
- **Riwayat dan email**:
  - Sistem menjalankan uji dan metrik otomatis saat gelombang ditutup → `uji_metrik_dijalankan` (aktor Sistem).
  - Email ke tim analis yang memegang perusahaan saat uji selesai.
  - Unduh data mentah → `unduh_data_mentah` (sudah ada).
- **Privasi**: semua draf hanya tim analis. Admin "Tidak melihat hasil" pada layanan dengan tim analis.
- **User story**: US-67, US-50, US-26, US-27, US-65.

## E2. Uji kualitas data

- **Rute**: `/analisis/uji-kualitas`.
- **Peran**: `analyst`.
- **Data**:
  - Empat kartu: Lolos, Perlu perhatian, Informasi, Gagal (warna hanya Lolos hijau dan Perlu perhatian kuning; Gagal bernilai 0 dan Informasi netral).
  - Tabel 11 uji (kanon §12.6): nomor, uji, hasil, batas waspada, status (ikon + teks), rincian yang bisa dibuka, temuan yang terkena.
  - Catatan untuk analisis: pegawai baru (0), tidak ikut (0, daftar alasan ditahan bila < 5).
  - Teks keterbatasan untuk laporan.
- **Aksi**:
  - "Tandai sudah ditinjau" → langkah 1 selesai (tanpa modal).
  - "Jalankan ulang" (tanpa modal; notifikasi "hasil sama" dan subjudul mencatat waktu jalan ulang; tanda tinjau tetap bila tidak ada status yang berubah).
  - Catat hasil uji 10 (uji tampang): isian analis.
  - Saring: semua / perlu perhatian.
  - Tautan ke data mentah dan ke batas waspada di E11.
- **Aturan**:
  - Uji berstatus Perlu perhatian otomatis menandai temuan terkait "dugaan" (uji 11 → T3).
  - Uji Gagal: temuan terkait tidak bisa disetujui tanpa catatan analis, dan teks keterbatasan menyebut uji yang gagal.
- **State**: memuat atau uji sedang berjalan; gagal memuat; uji belum dijalankan (pengumpulan belum ditutup); contoh satu uji gagal.
- **Riwayat**: `tandai_uji_ditinjau`, `jalankan_ulang_uji`, `catat_uji_tampang`.
- **Privasi**: hanya tim analis; tidak ada nama di layar ini.
- **User story**: US-26, US-58, US-61, US-62, US-63.

## E3. Sifat kerja tim

- **Rute**: `/analisis/sifat-kerja` (tim analis), `/admin/sifat-kerja` (admin, menu Pengaturan › Sifat kerja tim), `/unit/sifat-kerja` (kepala divisi, menu Sifat kerja divisi).
- **Peran**: `analyst`, `company_admin`, `unit_head`.
- **Pilihan**: Mandiri / Saling bergantung (dengan divisi lain) / Melayani banyak divisi; "Tidak tahu" **hanya** untuk isian admin.
- **Alur** (G2-2):
  1. Admin mengisi per divisi di lembar "Divisi" saat unggah data pegawai (A2). Sel kosong = "Tidak tahu".
  2. Kepala divisi mengonfirmasi atau mengoreksi **sekali** selama pengumpulan: pengisi survei di langkah akhir survei (B4e); yang bukan pengisi survei menerima permintaan terpisah saat pengumpulan dibuka, tenggat saat ditutup.
  3. Setelah ditutup, tim analis mengisi divisi yang belum dikonfirmasi ("Isi sebagai analis", tanda "sifat kerja diisi analis") atau merevisi yang sudah ada ("Direvisi analis").
- **Data**:
  - Per divisi: isian admin, jawaban kepala divisi (dengan nama dan waktu), status (Dikonfirmasi, Dikoreksi kepala divisi, Belum dikonfirmasi, Diisi analis, Direvisi analis), dampak ke label.
  - Kartu angka netral.
  - Pill status adalah tahap alur, bukan kategori warna.
- **Aksi**:
  - Admin: Ubah isian (hanya selama kepala divisi belum menjawab); Ingatkan kepala divisi.
  - Kepala divisi: pilih + alasan bila mengoreksi; Simpan sementara ("Tersimpan, bisa dilanjutkan nanti"); Kirim. Galat di bawah grup pilihan bila kosong.
  - Tim analis: modal Revisi atau Isi sebagai analis. Wajib jawaban + alasan 10–300 karakter. Modal menyebut dampak, misalnya: merevisi Produksi ke selain "saling bergantung" melepas label silo dan menandai T1 untuk ditinjau ulang. Hasil: "Revisi tercatat · label dihitung ulang otomatis".
- **State**: memuat; kosong (belum ada konfirmasi); gagal memuat ("Isian yang belum dikirim tetap tersimpan di perangkat ini"); state khusus per tampilan (contoh "Kepala divisi · bukan pengisi survei").
- **Riwayat**:
  - `isi_sifat_kerja_admin`, `konfirmasi_sifat_kerja` (dengan nama kepala divisi; jawaban tidak rahasia).
  - `isi_sifat_kerja_analis`, `revisi_sifat_kerja` (nilai lama, baru, alasan).
  - Hitung ulang label otomatis → `hitung_ulang_label` (Sistem).
- **Email**: permintaan konfirmasi ke kepala divisi yang bukan pengisi survei saat pengumpulan dibuka; pengingat dari admin.
- **Privasi**: kepala divisi hanya divisinya. Layar ini tidak memuat jawaban survei.
- **Terbitkan**: langkah 2 selesai bila semua divisi punya sifat kerja selain "Tidak tahu".
- **User story**: US-11, US-17, US-18, US-25, US-32.
- **Catatan fondasi**: tabel sifat kerja, lembar "Divisi" di unggahan A2, dan langkah B4e belum ada di kode Gelombang 1.

## E4. Peta jaringan dan pola

- **Rute**: `/analisis/peta` (tab jaringan: Kolaborasi kerja, Berbagi informasi, Dukungan dan saran, Gabungan).
- **Peran**: `analyst`.
- **Data**:
  - Kartu angka organisasi, netral dengan pembanding: hubungan, per responden, lintas divisi (acuan acak ≈ 80%), hubungan berlapis, konsentrasi 10% teratas, Gini.
  - Peta jaringan per orang dengan peran: bentuk + warna + legenda, `role="img"` dengan ringkasan, alternatif "Lihat sebagai tabel", "Cari orang" sebagai jalur keyboard.
  - Panel orang: peran per jaringan, hitungan rekan, persentil, "Lihat asal angka".
  - Tabel "Pola antardivisi" per jaringan: responden, kerapatan dalam, ke luar per anggota, Indeks E-I, kecenderungan ke dalam (berwarna: Produksi Alert, lainnya Baik), median 6 divisi.
  - Sebaran peran per divisi.
- **Aksi**:
  - Verifikasi kode email untuk membuka peta dengan identitas; isi keperluan (contoh "Validasi temuan orang kunci").
  - "Lihat asal angka": laci berisi pertanyaan sumber, rumus, ambang, jumlah responden (117), versi aturan v1.0, waktu hitung.
- **State**: memuat; gagal memuat; kosong; verifikasi dulu (peta tanpa identitas sampai kode benar); kode salah; sesi berakhir setelah 60 menit tanpa aktivitas.
- **Riwayat**: `buka_peta_identitas` (lingkup, keperluan) masuk riwayat akses E12.
- **Privasi**: nama dan peran per orang hanya setelah verifikasi. Pegawai baru tidak diberi label pinggiran. Peran ditampilkan sebagai daftar, bukan peringkat.
- **User story**: US-30, US-28, US-37, US-59, US-63, US-58.

## E5. Validasi temuan

- **Rute**: `/analisis/temuan`, rincian `/analisis/temuan/:kode` (atau panel di halaman yang sama).
- **Peran**: `analyst`.
- **Data**:
  - Daftar hipotesis awal T1–T5 dengan area (contoh "Antardivisi · Berbagi informasi"), status tinjau (Perlu ditinjau, Disetujui, Ditolak), keyakinan, tanda dugaan.
  - Banner sisa yang perlu ditinjau.
  - Detail dalam lima bagian:
    1. Apa yang terlihat: batang nilai vs pembanding, juga sebagai tabel.
    2. Kemungkinan arti (dugaan).
    3. 2–3 pertanyaan pendalaman.
    4. Status bukti dan keyakinan: uji terkait, kategori warna dan dasarnya dalam satu kalimat.
    5. Tampil untuk: peran yang akan melihat.
  - Kotak "Hanya tim analis" untuk nama orang kunci (T2); tidak ikut terbit.
- **Aksi**:
  - **Setujui** (atau "Setujui sebagai dugaan" bila bertanda dugaan).
  - **Ubah**: judul minimal 10 karakter, kemungkinan arti 20–400 karakter, pertanyaan 1 dan 2 wajib, pertanyaan 3 opsional. Hasil tampil "Diubah dari draf · tercatat" dengan judul lama dicoret.
  - **Tolak**: alasan 10–300 karakter; modal konfirmasi dengan `btn-danger`.
  - "Lihat asal angka" seperti E4.
- **Aturan**:
  - Terbitkan terkunci selama ada temuan "Perlu ditinjau".
  - Tanda dugaan tidak bisa dihapus tim analis; tanda hilang hanya bila uji terkait menjadi Lolos setelah data diperbaiki dan dihitung ulang.
  - Tim analis boleh menurunkan keyakinan dengan alasan, tidak boleh menaikkan melewati aturan E11 bagian F.
  - Draf kalimat dibuat dari angka agregat tanpa nama. Bila draf tidak tersedia, semua sumber berlabel "Ditulis tim analis".
- **State**: memuat; kosong (tidak ada hipotesis awal); gagal memuat; draf otomatis tidak tersedia.
- **Riwayat**: `setujui_temuan`, `ubah_temuan` (teks lama dan baru), `tolak_temuan` (alasan), `turunkan_keyakinan`. Panel "Riwayat perubahan temuan" per temuan.
- **Privasi**: draf hanya tim analis sampai Terbitkan. Nama orang tidak pernah masuk teks terbit.
- **User story**: US-27, US-26, US-28, US-70, US-48 (catatan: pilihan mesin pengolah di Gelombang 3).

## E6. Terbitkan

- **Rute**: `/analisis/terbitkan`.
- **Peran**: `analyst`.
- **Data**:
  - Daftar periksa langkah 1–4 dengan status.
  - Catatan versi (maks. 500 karakter; baca-saja setelah terbit).
  - Pratinjau per peran: Manajemen / Kepala divisi (pilih satu dari 6 divisi) / HR manager / Admin. Pratinjau HR memakai angka persetujuan terkini, contoh 25 Jan 09.40: 96 setuju, 3 tidak setuju, 24 belum menjawab, 27 disembunyikan.
  - Penerima pemberitahuan: 8 pembaca (Irawan, 6 kepala divisi, Yuni) + admin tanpa isi hasil.
  - Riwayat versi.
  - Kartu rencana paket mandiri: "Terbitkan tanpa tim analis", nonaktif, bukan MVP.
- **Aksi**:
  - **Terbitkan** (`btn-primary` hijau, G2-8). Nonaktif dengan alasan tertulis bila langkah wajib belum selesai. Modal menyebut penerima, penguncian Versi n, bahwa perubahan berikutnya membuat versi baru, dan nama penerbit. Wajib mencentang "Saya sudah memeriksa pratinjau untuk setiap peran".
  - **Tarik versi** (pemicu `btn-secondary`, konfirmasi `btn-danger` "Tarik Versi 1.0"). Alasan 10–300 karakter. Modal menyebut dampak: pembaca diberi tahu; bila tidak ada versi sebelumnya, pembaca kembali melihat tahap Analisis; daftar yang sudah mengunduh PDF ikut diberi tahu. Versi yang ditarik tetap tersimpan.
- **State**: memuat; gagal memuat (Terbitkan nonaktif sampai status terbaca); belum siap; siap terbit; sudah terbit; sebagian email gagal terkirim ("Versi 1.0 terbit, 1 email belum terkirim", Kirim ulang pemberitahuan).
- **Riwayat dan email**:
  - `terbitkan_versi` (versi, catatan, penerima), `tarik_versi` (alasan), `kirim_ulang_pemberitahuan_terbit`.
  - Email "Hasil sudah terbit" ke pembaca dengan tautan sesuai peran; ke admin tanpa isi hasil.
  - Email "Versi ditarik" ke pembaca dan semua yang sudah mengunduh.
- **Privasi**: saat terbit server membekukan salinan hasil per peran (agregat; kepala divisi per divisi; lintas divisi menurut G2-7). Usulan triangulasi yang belum diputuskan tidak ikut.
- **Terbitkan tidak menunggu** E13, E14, E15.
- **User story**: US-34, US-50, US-71, US-51 (rencana), US-41, US-64, US-67.

## E7. Hasil survei · manajemen

- **Rute**: `/hasil`; rincian temuan `/hasil/temuan/:kode` atau panel.
- **Peran**: `management`, `hr_manager` (isi agregat yang sama + kartu menuju E10).
- **Data**:
  - Chip versi dan catatan versi.
  - Kartu "Cara memaknai hasil" (sekitar 1 menit) pada kunjungan pertama, sebelum angka pertama. "Sudah paham, sembunyikan" disimpan per akun; tombol di judul membukanya lagi.
  - Ringkasan 10 detik: (1) keandalan data (83,6% · 9 dari 11 uji lolos), (2) 4 temuan utama, (3) apa yang dibahas berikutnya. Satu tombol utama "Baca temuan utama".
  - Tiga kartu: tingkat respons (warna), hubungan lintas divisi 39% (netral, acuan acak ≈ 80%), hubungan berlapis 34% (netral, tanpa skor 0–100, tidak untuk memeringkat).
  - Temuan T1–T4: kategori (T1 Alert, T2/T3 Perlu perhatian, T4 netral); keyakinan sebagai pill netral bertulisan; label "Dugaan" pada T3. Empat lapis: apa yang terlihat → kemungkinan arti → pertanyaan pendalaman → status bukti dan keyakinan. Teks sama kata per kata dengan E5.
  - Grafik batang mendatar per divisi per jaringan (diurutkan, label nilai langsung, garis median); Produksi "Alert · berpotensi silo"; alternatif tabel.
  - Tabel sebaran peran per divisi dengan kolom Responden.
  - HR manager: kartu "Data dengan identitas peserta" → E10, keterangan "Hanya peserta yang menyetujui: 101 dari 123".
- **Aksi**: buka rincian temuan; ganti tab jaringan; Cara membaca; menuju Laporan (E9), Program (E14).
- **State**: memuat; gagal memuat; belum terbit (tahap + tingkat respons + kalimat baku, tanpa angka analisis); versi ditarik (waktu dan alasan; hasil disembunyikan bila tidak ada versi sebelumnya; bila ada, tampil versi sebelumnya).
- **Riwayat**: tidak ditetapkan di desain untuk membaca layar (usul: tidak dicatat).
- **Privasi**: tanpa nama dan tanpa jumlah orang kunci ("sedikit orang"); tanpa asal angka; unit < 5 digabung.
- **User story**: US-36, US-37, US-58, US-59, US-61, US-70, US-34, US-64.

## E8. Hasil divisi · kepala divisi

- **Rute**: `/unit/hasil`.
- **Peran**: `unit_head` (hanya divisinya, disaring di server).
- **Data**:
  - Chip versi; tiga kartu: tingkat respons divisi (warna, Baik mulai 80%), kerapatan dalam dan hubungan ke luar (masing-masing netral dengan "median 6 divisi").
  - Grafik dua pasangan batang (divisi vs median), `role="img"`, "Lihat sebagai tabel"; kecenderungan ke dalam "Alert · berpotensi silo" bila berlaku.
  - Kartu peran divisi (pinggiran = "2 rekan atau kurang").
  - Temuan untuk divisinya, lengkap empat lapis (contoh Produksi: T1).
  - "Temuan lintas divisi" (T2) dengan nama unit pasangan dan angka hubungan kedua unit (71%), sesuai G2-7.
  - "Bahan diskusi tim": daftar centang pertanyaan pendalaman.
- **Aksi**: "Salin pertanyaan" (menyalin yang dicentang, pemberitahuan); tombol utama di banner menggulir ke Bahan diskusi; Cara membaca.
- **State**: memuat; gagal memuat; belum terbit (meniru C5: tahap + % divisi + kalimat baku); unit terlalu kecil ("Unit terlalu kecil untuk ditampilkan" / hasil gabungan).
- **Privasi**: tidak ada angka internal divisi lain, nama orang, atau jumlah orang. Departemen pasangan < 5 orang → hanya nama divisinya.
- **User story**: US-41, US-58, US-61, US-70, US-34, US-50.
- Perbandingan antargelombang untuk kepala divisi menyusul di layar ini setelah ukur ulang (E15); desainnya belum ada.

## E9. Laporan dan unduh PDF

- **Rute**: `/hasil/laporan` (manajemen, HR manager), `/unit/laporan` (kepala divisi).
- **Peran**: `management`, `hr_manager`, `unit_head`. Admin perusahaan melihat state "Laporan hasil tidak tersedia untuk admin perusahaan".
- **Data**:
  - Pembaca laporan di layar (chip "Pratinjau di layar") dengan daftar isi lengket.
  - Halaman 1 "Cara memaknai hasil" sebelum angka pertama.
  - Versi manajemen/HR 18 halaman; versi kepala divisi 9 halaman, hanya divisinya. Daftar isi menulis "Temuan lintas divisi (T2: Produksi dan Gudang & Logistik)".
  - Lampiran: parameter dan penyimpangannya (dari E11), teks keterbatasan (dari E2).
  - Riwayat unduhan milik pengguna sendiri (contoh Yuni: "Belum ada unduhan.").
- **Aksi**: Unduh PDF → modal konfirmasi dengan cuplikan watermark → PDF dibuat di server.
- **Aturan PDF**:
  - Watermark tiap halaman: "Diunduh oleh {nama} · {tanggal unduh} · Versi {n} · Rahasia perusahaan".
  - Kaki halaman: "Versi 1.0 · terbit 25 Jan 2027 · halaman x dari N".
  - Huruf Arial.
  - Isi mengikuti hak akses peran saat dibuat.
- **State**: memuat; gagal memuat; belum terbit; versi ditarik (unduhan tidak tersedia; tidak ditetapkan di desain secara rinci).
- **Riwayat**: `unduh_laporan_pdf` (versi, varian, halaman). Daftar unduhan dipakai E6 untuk memberi tahu pengunduh bila versi ditarik.
- **Privasi**: tanpa nama, tanpa asal angka; unit < 5 digabung.
- **User story**: US-68, US-36, US-34, US-70, US-41.

## E10. Data dengan identitas peserta · HR manager

- **Rute**: `/hr/data-identitas`.
- **Peran**: `hr_manager`.
- **Alur 3 langkah**:
  1. **Verifikasi**: kode 6 angka lewat email (`autocomplete="one-time-code"`), aturan kode seperti di "Aturan lintas layar".
  2. **Keperluan**: lingkup (seluruh perusahaan / satu divisi), tujuan (Mentoring / Suksesi / Pemerataan beban / Lainnya), alasan 20–300 karakter dengan penghitung.
  3. **Data**: tabel peserta dan rincian per orang (peran per jaringan, jumlah yang memilih dia, pola dan arti, temuan terkait).
     Asal divisi pemilih dengan anggota yang mengisi di bawah ukuran kelompok minimal digabung menjadi "Divisi lain (digabung)" (keputusan PO 31 Des).
- **Data lain**:
  - Banner paling atas: "22 peserta tidak ditampilkan" (3 tidak setuju + 19 belum menjawab), angka agregat tetap memakai semua jawaban, (i) menjelaskan aturannya.
  - Tiga kartu angka netral.
- **Aksi**:
  - **Ekspor** daftar hasil filter saat ini, maks. 50 orang per ekspor, dengan watermark "Diekspor oleh {nama} · {tanggal} · Rahasia". Kolom tanpa "siapa memilih" dan tanpa catatan. Alasan ekspor terisi dari alasan sesi dan boleh diperjelas (minimal 10 karakter).
  - "Tambah tindak lanjut" di baris orang → formulir E14 HR.
- **State**: memuat; gagal memuat; kosong (tidak ada peserta yang menyetujui di lingkup ini); kode salah; sesi berakhir otomatis (60 menit tanpa aktivitas).
- **Riwayat**: `kirim_kode_identitas`, `buka_data_identitas` (lingkup, tujuan, alasan), `ekspor_data_identitas` (jumlah orang, alasan). Semuanya tampil di E12.
- **Privasi**:
  - Hanya peserta yang menyetujui. Nama pemilih tidak pernah dibuka, hanya jumlah.
  - Catatan tindak lanjut individu tidak masuk laporan.
  - Siapa yang melihat catatan individu mengikuti keputusan 29 Des di E14 (dibagikan ke atasan langsung), bukan kalimat lama "hanya HR manager".
- **User story**: US-69, US-43, US-44, US-64.

## E11. Parameter analisis

- **Rute**: `/analisis/parameter`.
- **Peran**: `analyst` (peran lain membaca daftar parameter di lampiran laporan setelah terbit).
- **Data**: bagian A (data dan privasi), B (batas waspada 11 uji), C (peran dan label silo), D (jaringan gabungan dan hubungan berlapis), E (kategori warna, baca-saja untuk tingkat respons), F (keyakinan dan tanda dugaan, berstatus usulan). Nilai bawaan dan pilihan ada di kanon §12.7. Setiap baris: nilai rekomendasi, nilai dipakai, status ("Menyimpang dari rekomendasi", "Belum disimpan", "Aturan tetap · dinilai analis").
- **Aksi**:
  - Ubah nilai → **Pratinjau dampak** (contoh: kelompok minimal 10 menggabungkan SDM dengan Keuangan).
  - Alasan wajib minimal 10 karakter bila menyimpang dari rekomendasi.
  - "Kembalikan" ke rekomendasi (alasan tidak wajib).
  - Satu tombol utama "Simpan n perubahan" hanya bila ada perubahan; "Batalkan perubahan".
  - Validasi: jaringan gabungan minimal 2; hubungan berlapis "Ketiga jaringan" butuh ketiganya dipilih.
- **Aturan**:
  - Simpan memicu hitung ulang metrik, uji, label, dan keyakinan. Temuan yang berubah kembali "Perlu ditinjau" di E5.
  - Pemicu konfirmasi jawaban ekstrem dikunci sejak kuesioner dikunci.
  - Setelah terbit semua kontrol baca-saja; perubahan membuat versi baru.
- **State**: memuat; gagal memuat; gagal menyimpan; sudah terbit (baca-saja).
- **Riwayat**: `ubah_parameter` (nama, dari → ke, alasan). Tabel "Riwayat perubahan parameter" di layar tidak bisa dihapus.
- **User story**: US-29, US-60, US-61, US-63, US-26.

## E12. Riwayat akses data dengan identitas peserta

- **Rute**: `/admin/riwayat-akses`.
- **Peran**: `company_admin`.
- **Data**:
  - Tiga kartu netral: pembukaan 7 hari terakhir (contoh 3: Fajar 1, Yuni 2), ekspor 7 hari terakhir (1), persetujuan akses HR manager (101 setuju · 3 tidak setuju · 19 belum menjawab dari 123), dengan batang berarsir + tabel alternatif.
  - Tabel kejadian, terbaru di atas: waktu, siapa, peran, kejadian, lingkup, alasan ("—" untuk unduh data mentah), "Lihat rincian" (waktu lengkap, cara verifikasi "Kode email", perangkat).
  - Kartu Perubahan akses (US-64) dan kartu Cara verifikasi.
- **Aksi**:
  - Filter periode (Gelombang ini / 7 hari terakhir / Hari ini), orang (termasuk "Peserta (tanpa identitas)" dan "Sistem"), jenis kejadian (Membuka data dengan identitas peserta, Membuka tindak lanjut individu, Menyimpan catatan, Mengunduh, Mengekspor, Perubahan akses, Sistem). Keputusan PO 31 Des: kepala divisi yang membuka tindak lanjut anggota tim dicatat sebagai "Membuka tindak lanjut individu", paling banyak sekali sehari per orang, cari, "Hapus filter".
  - Unduh riwayat (.csv); unduhan ini juga tercatat.
- **State**: memuat; gagal memuat; kosong / tidak ada yang cocok dengan filter.
- **Riwayat**: `unduh_riwayat_akses`.
- **Privasi**: admin tidak melihat isi data (nama, jawaban, catatan, berkas). Keputusan peserta hanya berupa jumlah. Riwayat tidak bisa diubah atau dihapus.
- **User story**: US-16, US-64, US-69, US-58.

## E13. Triangulasi data tambahan (opsional)

- **Rute**: `/analisis/triangulasi` (menu kiri bagian "Opsional", bukan langkah bernomor).
- **Peran**: `analyst`.
- **Data**:
  - Tiga kartu netral: berkas, usulan, temuan dikuatkan.
  - Daftar berkas: nama, jenis, ukuran, keterangan, label "berisi identitas pegawai · hanya tim analis" bila ada.
  - Per temuan: Lapis 1 (data jaringan) dan Lapis 2 (data tambahan) sebagai dua blok terpisah; status triangulasi Dikuatkan (pill-good) / Dibantah (pill-alert) / Belum ada data (pill-neutral).
  - Usulan kaitan dengan arah Menguatkan / Membantah / Penjelasan lain (netral, ikon).
  - Kartu usulan sifat kerja dari uraian jabatan (keputusan tetap di E3).
  - Tabel "Siapa melihat apa".
- **Aksi**:
  - **Unggah**: pilih jenis (FGD, wawancara, struktur organisasi dan uraian jabatan, penilaian kinerja, data lain); format .docx, .pdf, .txt, .xlsx, .csv; maks. 20 MB.
  - **Setujui / Tolak** tiap usulan. Tolak: pilih alasan atau "Lainnya" 10–200 karakter.
  - Buka berkas berisi identitas → kode email.
- **Aturan**:
  - Status dihitung hanya dari kaitan yang disetujui: dibantah menang atas dikuatkan; penjelasan lain tidak mengubah status.
  - Temuan yang menjadi dibantah perlu diperiksa ulang di E5, tetapi tidak menahan Terbitkan.
  - Usulan yang belum diputuskan saat terbit tidak ikut ke laporan.
  - Laporan memuat agregat dan ringkasan yang diparafrase saja, tanpa kutipan langsung atau nama narasumber.
  - Usulan yang menilai orang tertentu ditolak (contoh k6).
- **State**: memuat; kosong (belum ada data tambahan); mengunggah lalu dibaca sistem; berkas ditolak (format atau ukuran); usulan kaitan ditolak; temuan menjadi dibantah.
- **Riwayat**: `unggah_data_tambahan`, `setujui_kaitan`, `tolak_kaitan` (alasan), `buka_berkas_identitas` (masuk riwayat akses E12), `hapus_data_tambahan` (aksi hapus tidak ditetapkan di desain).
- **Privasi**: semua usulan dan ringkasan hanya tim analis sampai terbit. Penilaian kinerja hanya tim analis, dibuka dengan kode email. Berkas disimpan per perusahaan.
- **User story**: US-31, US-32, US-50, US-69, US-16.

## E14. Program tindak lanjut

- **Rute**:
  - `/program` (manajemen, tim analis, HR manager baca).
  - `/unit/program` (kepala divisi; termasuk bagian "Tindak lanjut anggota tim").
  - `/hr/tindak-lanjut` (HR manager, menu "Tindak lanjut individu").
- **Peran**: `management`, `unit_head`, `analyst`, `hr_manager`.
- **Data**:
  - Satu daftar program organisasi dan divisi. Saringan jenis (chip) dan divisi.
  - Per baris: nama, temuan dasar (tautan ke E7), penanggung jawab (pemegang jabatan), target, tenggat, status, kemajuan (batang + teks).
  - Rincian: keikutsertaan per divisi beserta alasan bila tidak ikut.
  - Bank saran per temuan, dengan tanda "Sudah dipakai".
- **Aksi**:
  - **Manajemen**: "Tetapkan program organisasi". Mulai dari temuan dasar (wajib), pilih dari bank saran. Isian: nama (min. 5 karakter), penanggung jawab, target (10–240 karakter), tenggat, "Bagikan ke divisi" (bawaan dari saran). Temuan bertanda dugaan memunculkan anjuran mengonfirmasi lewat diskusi dulu. "Tinjau dan tetapkan" untuk draf tim analis. "Ingatkan divisi" yang belum menjawab. Ubah tenggat wajib alasan minimal 10 karakter.
  - **Kepala divisi**: Ikut, atau Tidak ikut dengan alasan 10–300 karakter. Buat program divisi (nama, temuan dasar, rencana, penanggung jawab, target, tenggat). Perbarui kemajuan.
  - **Tim analis**: formulir yang sama dengan "Kirim draf ke manajemen". Tidak bisa menetapkan.
  - **HR manager**: "Tambah tindak lanjut" dari E10. Isian: jenis (Mentoring, Kaderisasi atau suksesi, Pemerataan beban, Rotasi), rencana singkat, penanggung jawab, tenggat, sakelar "Bagikan ke atasan langsung" (bawaan menyala). Status Rencana / Berjalan / Selesai.
- **Status program**: Belum mulai (abu-abu), Berjalan (warna merek), Selesai (biru), Terlambat (alert; otomatis bila tenggat lewat dan belum Selesai), Draf tim analis (abu-abu bergaris putus). Selalu pill berlabel teks dan ikon.
- **State**: belum ada program; program terlambat; divisi tidak ikut; draf tim analis menunggu; program selesai; plus memuat dan gagal memuat.
- **Riwayat dan email**:
  - `tetapkan_program`, `kirim_draf_program`, `ikut_program`, `tidak_ikut_program` (alasan), `buat_program_divisi`, `perbarui_kemajuan`, `ubah_tenggat` (alasan).
  - `tambah_tindak_lanjut_individu` dan `buka_tindak_lanjut_individu` masuk riwayat akses E12.
  - Email: program dibagikan ke kepala divisi; pengingat divisi yang belum menjawab; pengingat H-1 bulan ukur ulang meminta penanggung jawab memperbarui kemajuan (E15). Teks email tidak ditetapkan di desain.
- **Privasi**:
  - Kepala divisi hanya melihat program yang dibagikan ke divisinya dan program divisinya (disaring di server).
  - Target program organisasi tanpa angka internal satu divisi. Pengecualian G2-7: target T2 memuat 71% dan hanya dibagikan ke Operasional dan Produksi.
  - Tindak lanjut individu:
    - Hanya untuk peserta yang menyetujui (101 dari 123).
    - Dibuka HR manager dan atasan langsung bila dibagikan.
    - Tidak untuk manajemen, tim analis, admin, atau peserta.
    - Atasan melihat jenis, rencana, penanggung jawab, tenggat, dan status, tanpa data jaringan.
    - Tidak bisa diunduh; disimpan terenkripsi.
    - Untuk pengembangan, bukan penilaian kinerja.
- **Terbitkan tidak menunggu E14.**
- **User story**: US-33, US-38, US-39, US-42, US-44, US-61, US-15, US-40.

## E15. Ukur ulang dan pengingatnya

- **Rute**:
  - Layar 1: `/admin/ukur-ulang` (admin).
  - Layar 2: `/hasil/perbandingan` (manajemen).
- **Peran**:
  - `company_admin` (Layar 1).
  - `management` (Layar 2).
  - Tim analis mengubah pertanyaan di A3.
  - Akses HR manager ke Layar 2 tidak ditetapkan di desain.
- **Layar 1 · data dan aksi**:
  1. **Jadwal**: tanggal dan jam dibuka/ditutup, durasi, hari kerja; pola sama dengan A4. Disarankan 6–12 bulan setelah gelombang sebelumnya.
  2. **Salin kuesioner** gelombang sebelumnya (termasuk aturan maks. 10 rekan) → draf otomatis. Status per pertanyaan; pertanyaan yang diubah atau ditambah otomatis "Tidak bisa dibandingkan".
  3. **Data pegawai terbaru**: paling lambat H-2 minggu; ringkasan pegawai baru, keluar, pindah divisi, diundang, dikeluarkan.
  4. **Pengingat**: H-1 bulan, H-2 minggu, hari H, pukul 09.00, email saja, ke admin, manajemen, kepala divisi, HR manager, dan tim analis. Isi berbeda per waktu:
     - H-1 bulan: jalankan dan pantau program, tautan ke E14.
     - H-2 minggu: data pegawai terbaru dan periksa kuesioner.
     - Hari H: pengumpulan dibuka.
     - Admin menerima email tanpa tautan program.
     - Pratinjau pesan tersedia.
  - Tanggal dihitung dari tanggal dibuka: H-1 bulan = tanggal yang sama sebulan sebelumnya, H-2 minggu = 14 hari sebelumnya. Sabtu/Minggu → hari kerja berikutnya. Pengingat yang tanggalnya lewat ditandai dan tidak dikirim. Gagal kirim dicoba 3 kali, lalu admin diberi tahu dengan tombol Kirim ulang.
- **Layar 2 · data**:
  - Perbandingan antargelombang per temuan T1–T4 dan per divisi, hanya jaringan dan pertanyaan yang sama.
  - Bila satu pertanyaan dalam jaringan berubah, angka gelombang sebelumnya dihitung ulang dengan pertanyaan yang tetap sama.
  - Warna perubahan hanya bila lolos uji permutasi atau bootstrap 1.000 putaran dengan koreksi:
    - "Berubah nyata · sesuai arah program" (hijau).
    - "Berubah nyata · berlawanan arah" (kuning).
    - "Belum berubah nyata" (abu-abu).
  - Selama uji perubahan belum tersedia: label netral "Belum bisa disimpulkan" dengan kalimat "selisih kecil bisa terjadi karena kebetulan" (keputusan PO 31 Des).
  - Menu "Perbandingan antargelombang" (manajemen, HR manager, kepala divisi) tampil setelah ukur ulang dijadwalkan (keputusan PO 31 Des).
  - Status target program tetap netral.
  - Uji perubahan memakai orang yang mengisi di kedua gelombang. Pegawai baru tidak dihitung sebagai perubahan.
  - Tautan ke target program E14.
- **State**:
  - Layar 1: belum dijadwalkan; terjadwal; kuesioner diubah; pengingat gagal terkirim.
  - Layar 2: perbandingan belum tersedia.
  - Plus memuat dan gagal memuat.
- **Riwayat**: `jadwalkan_ukur_ulang`, `salin_kuesioner`, `kirim_pengingat_ukur_ulang` (Sistem), `pengingat_gagal`, `kirim_ulang_pengingat`.
- **Privasi**: nama peserta tidak tampil untuk manajemen; unit < 5 digabung di kedua gelombang; kepala divisi hanya divisinya (menyusul di E8); admin tidak melihat hasil maupun program; nama penanggung jawab ditulis sebagai peran.
- **Istilah**: di dalam aplikasi "gelombang" = putaran pengukuran di perusahaan, bukan tahap rilis produk. Ke pengguna, gelombang disebut dengan bulan dan tahun tanggal buka (atau tanggal tutup): "Survei Jan 2027", "Survei Jul 2027", tanpa nomor "gelombang 1/2" (keputusan PO 31 Des).
- **Terbitkan tidak menunggu E15.**
- **User story**: US-15, US-40, US-12, US-14.

---

## Endpoint API usulan per modul

Semua di bawah `/api`, memakai `@Roles(...)`, `@CurrentCtx()`, dan Zod. `:waveId` tidak pernah dari klien: gelombang aktif diambil dari sesi. Bila perlu memilih gelombang lama (E15), server memeriksa `companyId`.

**Modul `analisis`** (`apps/api/src/modules/analisis`, `@Roles('analyst')` kecuali disebut lain)
- `GET analisis/ruang`: langkah 1–5, kartu, siapa yang bisa melihat, aktivitas (E1).
- `GET analisis/uji` · `POST analisis/uji/tinjau` · `POST analisis/uji/jalankan-ulang` · `PATCH analisis/uji/10` (catatan uji tampang) (E2).
- `GET analisis/sifat-kerja` · `PUT analisis/sifat-kerja/:unitId` (isi atau revisi, alasan wajib) (E3, analis).
- `GET admin/sifat-kerja` · `PUT admin/sifat-kerja/:unitId` · `POST admin/sifat-kerja/:unitId/ingatkan` (`company_admin`).
- `GET unit/sifat-kerja` · `PUT unit/sifat-kerja` (`unit_head`, divisinya; juga dipakai B4e).
- `GET analisis/jaringan?jaringan=` (agregat, pola antardivisi) · `GET analisis/jaringan/peta?jaringan=` (per orang, butuh izin identitas) · `GET analisis/asal-angka/:kunci` (E4).
- `GET analisis/temuan` · `GET analisis/temuan/:kode` · `POST analisis/temuan/:kode/setujui` · `PATCH analisis/temuan/:kode` (ubah) · `POST analisis/temuan/:kode/tolak` · `POST analisis/temuan/:kode/keyakinan` (turunkan) (E5).
- `GET analisis/terbit` (daftar periksa, penerima, versi) · `GET analisis/terbit/pratinjau?peran=&unitId=` · `POST analisis/terbit` · `POST analisis/versi/:no/tarik` · `POST analisis/versi/:no/kirim-ulang` (E6).
- `GET analisis/parameter` · `POST analisis/parameter/pratinjau` · `PUT analisis/parameter` (E11).
- `GET analisis/triangulasi` · `POST analisis/triangulasi/berkas` (multipart) · `GET analisis/triangulasi/berkas/:id` (berkas identitas butuh izin identitas) · `POST analisis/triangulasi/kaitan/:id/setujui` · `POST analisis/triangulasi/kaitan/:id/tolak` (E13).

**Modul `identitas`** (verifikasi dan riwayat akses data dengan identitas peserta)
- `POST identitas/kode` · `POST identitas/verifikasi` (`analyst`, `hr_manager`): membuka izin identitas di sesi; berlaku sampai 60 menit tanpa aktivitas.
- `POST identitas/buka` (lingkup, tujuan, alasan) · `GET identitas/peserta?unitId=` · `GET identitas/peserta/:employeeId` · `POST identitas/ekspor` (`hr_manager`) (E10).
- `GET admin/riwayat-akses?periode=&orang=&jenis=&q=` · `GET admin/riwayat-akses/:id` · `GET admin/riwayat-akses.csv` (`company_admin`) (E12).
- Data mentah Gelombang 1 (`admin/data-mentah`) tetap; catatannya ikut tampil di E12.

**Modul `hasil`** (pembaca versi terbit)
- `GET hasil` (`management`, `hr_manager`): salinan terbit tingkat perusahaan.
- `GET hasil/temuan/:kode`.
- `GET unit/hasil` (`unit_head`, divisinya).
- `POST hasil/pengantar/sembunyikan` (simpan "Sudah paham" per akun).
- `GET hasil/laporan` · `POST hasil/laporan/pdf` (`management`, `hr_manager`, `unit_head`; varian dari peran di sesi) · `GET hasil/laporan/unduhan` (E9).

**Modul `tindak-lanjut`**
- `GET program` · `POST program` (`management`: tetapkan; `analyst`: draf) · `POST program/:id/tetapkan` (`management`) · `PATCH program/:id` · `POST program/:id/ingatkan`.
- `POST program/:id/keikutsertaan` (`unit_head`) · `POST program/:id/kemajuan` · `GET program/bank-saran?temuan=`.
- `GET hr/tindak-lanjut` · `POST hr/tindak-lanjut` · `PATCH hr/tindak-lanjut/:id` (`hr_manager`; butuh izin identitas).
- `GET unit/tindak-lanjut-anggota` · `PATCH unit/tindak-lanjut-anggota/:id` (atasan langsung; hanya status dan kemajuan).

**Modul `ukur-ulang`**
- `GET admin/ukur-ulang` · `POST admin/ukur-ulang` (jadwal) · `POST admin/ukur-ulang/salin-kuesioner` · `GET admin/ukur-ulang/pengingat` · `POST admin/ukur-ulang/pengingat/:id/kirim-ulang` (`company_admin`).
- `GET hasil/perbandingan` (`management`).
- Pengiriman pengingat lewat job harian 09.00 (`@CronOnly`), sama dengan pengingat Gelombang 1.

**Job sistem**
- Saat gelombang `closed`: jalankan 11 uji dan metrik, buat hipotesis awal, kirim email ke tim analis.
- Hitung ulang saat sifat kerja atau parameter berubah.
- Status Terlambat program dihitung saat dibaca atau oleh job harian.

## Tabel data yang dibutuhkan

Ditulis sebagai kebutuhan, bukan DDL. Semua tabel memuat `company_id` dan, bila relevan, `wave_id`. Nama boleh disesuaikan pembangun.

| Tabel (usulan) | Kolom inti | Untuk |
|---|---|---|
| `role_enum` + `management` | nilai baru di `roleEnum` | Peran manajemen |
| `companies.service_type` | `with_analyst` (bawaan) / `self_service` | G2-5, label "Belum divalidasi tim analis" |
| `unit_work_natures` | unit_id, wave_id, nilai admin, nilai kepala divisi + oleh + waktu + alasan koreksi, nilai analis + oleh + waktu + alasan, sumber akhir, status | E3, B4e, A2 |
| `analysis_runs` | wave_id, mulai, selesai, status, versi aturan, parameter yang dipakai, pemicu (tutup / jalan ulang / ubah parameter / ubah sifat kerja) | E1, E2 |
| `network_metrics` | run_id, jaringan, tingkat (organisasi / divisi / departemen / cabang / orang), unit_id atau employee_id, nama metrik, nilai, pembanding | E4, E7, E8; baris per orang hanya dibaca lewat izin identitas |
| `network_roles` | run_id, jaringan, employee_id, peran, bertahan_jackknife | E4, E10 |
| `quality_checks` | run_id, no 1–11, hasil (teks + angka), batas dipakai, status, catatan analis, ditinjau oleh + waktu | E2 |
| `findings` | wave_id, kode (T1…), area, jaringan, aturan + versi, angka utama, kategori warna, keyakinan, dugaan, status tinjau, judul, apa yang terlihat, kemungkinan arti, pertanyaan (2–3), status bukti, tampil untuk (peran/unit), nama orang kunci (hanya analis), alasan tolak | E5 |
| `finding_events` | finding_id, jenis (setujui / ubah / tolak / turunkan / tandai dugaan), lama, baru, alasan, oleh, waktu | Riwayat perubahan temuan |
| `analysis_parameters` | wave_id, kunci, nilai dipakai, nilai rekomendasi, sumber ("library metode Capture Network versi 1.0") | E11 |
| `parameter_changes` | wave_id, kunci, dari, ke, alasan, oleh, waktu | E11, lampiran laporan |
| `result_versions` | wave_id, nomor, catatan (≤ 500), terbit oleh + waktu, ditarik oleh + waktu + alasan, salinan hasil per peran (beku) | E6–E9 |
| `result_notifications` | version_id, user_id, jenis (terbit / tarik), status kirim, percobaan | E6 |
| `report_downloads` | version_id, user_id, varian (manajemen / divisi:unit_id), halaman, waktu | E9, E6 (tarik versi) |
| `reader_prefs` | user_id, pengantar disembunyikan | E7 |
| `identity_sessions` | session_id atau user_id, company_id, terverifikasi pada, terakhir dipakai, lingkup, tujuan, alasan | G2-4, E4, E10, E13 |
| `identity_access_logs` | company_id, user_id, peran, jenis (buka / unduh / ekspor / perubahan akses / sistem), kejadian, lingkup, alasan, cara verifikasi, perangkat, waktu | E12 (boleh berupa tampilan dari `audit_logs` bila kolomnya cukup) |
| `identity_exports` | log_id, jumlah orang, filter, watermark | E10 |
| `triangulation_files` | wave_id, nama, jenis data, ukuran, berisi identitas, lokasi simpan, diunggah oleh + waktu, status baca | E13 |
| `triangulation_links` | file_id, finding_id, arah (menguatkan / membantah / penjelasan lain), ringkasan parafrase, status (menunggu / disetujui / ditolak), alasan tolak, diputuskan oleh + waktu | E13 |
| `suggestion_bank` | kode (T1a…), jenis temuan atau aturan, judul, target bawaan, bagikan ke divisi bawaan | E14 |
| `programs` | wave_id, kode, jenis (organisasi / divisi), unit pemilik, finding_id, suggestion_id, nama, rencana, penanggung jawab (jabatan), target, tenggat, status, kemajuan %, teks kemajuan, draf, dibuat oleh, ditetapkan oleh + waktu | E14 |
| `program_participations` | program_id, unit_id, status (penyelenggara / ikut / tidak ikut / belum), alasan, waktu | E14 |
| `program_updates` | program_id, oleh, waktu, kemajuan, catatan, ubah tenggat + alasan | E14 |
| `individual_followups` | company_id, employee_id, jenis, rencana (terenkripsi), penanggung jawab, tenggat, status (Rencana / Berjalan / Selesai), dibagikan ke atasan (bawaan true), dibuat oleh, waktu | E14 HR |
| `remeasure_schedules` | company_id, wave_sebelumnya, wave_baru, dibuka, ditutup, dijadwalkan oleh + waktu | E15 |
| `remeasure_reminders` | schedule_id, jenis (H-1 bulan / H-2 minggu / hari H), tanggal rencana, tanggal kirim, penerima, status, percobaan | E15 |
| `question_comparability` | wave_baru, item, status (sama / diubah / ditambah) | E15 |

Kebutuhan data yang belum ada di model:
- **Atasan langsung per pegawai** untuk berbagi catatan individu. Belum ada kolom atasan di `employees`, dan atasan belum tentu punya akun.
- **Cabang** sudah ada (`employees.branch`) dan cukup untuk T3.

## Urutan pembangunan

1. **Fondasi**:
   - Peran `management`; `companies.service_type`.
   - Sifat kerja: tabel, lembar "Divisi" A2, langkah B4e, permintaan terpisah untuk kepala divisi.
   - Izin identitas 60 menit + riwayat akses.
   - Mesin metrik dan 11 uji yang berjalan saat gelombang ditutup.
   - Tabel temuan, parameter, dan versi.
   - Seed Gelombang 2 sesuai kanon §12.12.
   - Menu per peran.
2. **E1–E6**: Ruang analisis, Uji kualitas, Sifat kerja, Peta dan pola, Validasi temuan, Terbitkan (termasuk tarik versi dan email).
3. **E7–E9**: Hasil manajemen/HR, Hasil divisi, Laporan dan PDF dengan watermark.
4. **E10–E12 + E11**: Data dengan identitas peserta (HR), Riwayat akses (admin), Parameter dengan pratinjau dampak.
5. **E13–E15**: Triangulasi, Program tindak lanjut (termasuk tindak lanjut individu), Ukur ulang dan pengingat.

Tahap 3 bisa mulai setelah tahap 2 bisa menerbitkan Versi 1.0 di seed. Tahap 5 tidak menghalangi rilis hasil pertama (G2-10).

## Tidak ditetapkan di desain

- Cara sistem mengetahui "atasan langsung" (belum ada kolom atasan; atasan bisa saja tidak punya akun). Usul sementara: kepala divisi pegawai itu.
- Siapa yang memberi peran `management` dan batas jumlahnya.
- Teks email: hasil terbit, versi ditarik, permintaan konfirmasi sifat kerja, program dibagikan, pengingat ukur ulang per waktu. Papan hanya menyebut isi pokoknya.
- Akses HR manager ke perbandingan antargelombang (E15 Layar 2) dan desain perbandingan untuk kepala divisi.
- Apakah membaca layar hasil dicatat di riwayat.
- Hapus berkas triangulasi dan masa simpannya.
- Perilaku E9 saat versi ditarik (selain "hasil disembunyikan" di E7).
- Pembagian sebagian/belum mulai per divisi selain Produksi.
- Halaman PDF selain yang dicontohkan.
- Waktu baca usulan triangulasi (papan hanya menulis "biasanya 5 menit").
- Rute web, endpoint, dan nama tabel (semuanya usulan dokumen ini).
