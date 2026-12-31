# QA Gelombang 2: cakupan dan penelusuran persona

Diperiksa 30 Des 2026 di cabang `g2/qa-persona`, berbasis `gelombang-2` 915ee5a, lalu digabung dengan 6482314 (E15 perbandingan).
Sumber acuan: papan User story (US-xx), Swimlane 5 dan 6, papan MVP-E0 sampai MVP-E15, `docs/G2-SPESIFIKASI.md`, dan `docs/DATA-CONTOH-KANON.md` §12.

Cara memeriksa:
- **Cakupan**: setiap kriteria penerimaan (AC) user story Gelombang 2 dicocokkan dengan layar, endpoint, dan uji di `apps/api/test`.
- **Persona**: aplikasi dijalankan lokal dengan PGlite dan seed G2 (API port 3320, web 5320). Penelusuran memakai Chrome lewat Playwright dengan akun Fajar (tim analis), Irawan (manajemen), Yuni (HR manager), Siti (kepala Divisi Produksi), dan Rina (admin perusahaan).
  - Urutan seperti kejadian sungguhan: sebelum terbit → tim analis menyiapkan dan menerbitkan → pembaca membaca, mengunduh, membuat program dan tindak lanjut → admin menjadwalkan ukur ulang → semua peran dibuka lagi.
  - Lebar layar 1440 px, dan 390 px untuk layar pembaca utama.
- **Uji baru**: `apps/api/test/alur-g2.spec.ts` membuktikan alur lintas peran lewat API: analis terbit → manajemen, HR, kepala divisi membaca → program dan tindak lanjut → admin ukur ulang → pembaca tetap melihat Versi 1.0. Hasilnya 6 lolos dan 1 `todo` untuk temuan 1.

Catatan data: seed G2 memakai tanggal relatif. "Hari ini" = 30 Des 2026, pengumpulan ditutup 22 Des 2026. Angka jaringan dihitung mesin dari seed, jadi berbeda dari angka papan (kanon §12.14).

---

## Ringkasan

| | Jumlah AC |
|---|---|
| Ada | 106 |
| Sebagian | 7 |
| Belum | 0 |
| Di luar Gelombang 2 (paket mandiri, WhatsApp) | 2 |
| **Total AC user story G2** | **115** |

Hampir semua AC sudah punya layar, endpoint, dan uji. Masalah utama ada di sela-sela, bukan di AC:
- Admin kehilangan riwayat akses setelah ukur ulang dijadwalkan.
- Pembaca diberi tahu ada proses "sedang berjalan" padahal belum ada yang berjalan.
- Peran per orang yang tidak masuk akal di Produksi.
- Istilah teknis di layar pembaca.
- Beberapa angka yang tidak cocok antarlayar.

---

## A. Matriks cakupan per user story

Status per story: **Ada** = semua AC terpenuhi; **Sebagian** = ada AC sebagian. Rincian AC yang sebagian ada di bawah tabel.

| US | Peran | Layar | Endpoint utama | Uji | AC ada / total | Status |
|---|---|---|---|---|---|---|
| US-11 Sifat kerja diisi saat unggah | Admin | A2 lembar Divisi, E3 `/admin/sifat-kerja` | `GET/PUT admin/sifat-kerja`, templat pegawai | sifat-kerja-sisi (lembar Divisi, admin) | 3/3 | Ada |
| US-15 Ukur ulang dan pengingat | Admin | E15 L1 `/admin/ukur-ulang` | `GET/POST admin/ukur-ulang`, `salin-kuesioner`, `pengingat`, `pratinjau` | ukur-ulang | 3/3 | Ada |
| US-16 Riwayat akses | Admin | E12 `/admin/riwayat-akses` | `GET admin/riwayat-akses`, `/unduh` | riwayat-akses | 1/1 | Ada (lihat temuan 1) |
| US-17 Kepala divisi mengonfirmasi sifat kerja | Kepala divisi | B4e, E3 `/unit/sifat-kerja` | `GET/PUT unit/sifat-kerja`, `r/sifat-kerja` | sifat-kerja-sisi | 5/6 | Sebagian |
| US-18 Menjawab bila "Tidak tahu" | Kepala divisi | B4e, E3 | `PUT unit/sifat-kerja` | sifat-kerja-sisi | 2/2 | Ada |
| US-25 Revisi sifat kerja dengan alasan | Tim analis | E3 `/analisis/sifat-kerja` | `PUT analisis/sifat-kerja/:unitId` | analisis-layanan (E3) | 2/2 | Ada |
| US-26 Tinjau 11 uji | Tim analis | E2 | `GET analisis/uji`, `POST uji/tinjau`, `PATCH uji/10` | analisis-layanan, analisis-dasar | 1/1 | Ada |
| US-27 Validasi hipotesis awal | Tim analis | E5 | `analisis/temuan/*` | temuan-terbit | 2/2 | Ada |
| US-28 Asal angka | Tim analis | E4, E5 (laci asal angka) | `GET analisis/jaringan`, rincian temuan | temuan-terbit | 1/1 | Ada |
| US-29 Parameter dengan pratinjau dampak | Tim analis | E11 | `GET/PUT analisis/parameter`, `pratinjau` | parameter | 3/4 | Sebagian |
| US-30 Peta dengan identitas | Tim analis | E4 | `jaringan/peta/buka`, `jaringan/peta`, `peta/kunci` | temuan-terbit, verifikasi-ulang | 2/2 | Ada |
| US-31 Triangulasi | Tim analis | E13 | `analisis/triangulasi/*` | triangulasi | 5/5 | Ada (batas berkas 4 MB, spesifikasi 20 MB) |
| US-32 Analis mengisi sifat kerja kosong | Tim analis | E3, E13 | `PUT analisis/sifat-kerja/:unitId` | analisis-layanan, triangulasi | 4/4 + 1 di luar G2 | Ada |
| US-33 Draf program oleh analis | Tim analis | E14 `/program` | `POST program` (draf) | identitas-tindaklanjut | 3/3 | Ada |
| US-34 Terbitkan | Tim analis | E6 | `analisis/terbit`, `terbit/pratinjau` | temuan-terbit, dasbor-laporan | 5/6 | Sebagian |
| US-36 Dasbor dan laporan + pengantar | Manajemen | E7, E9 | `GET hasil`, `hasil/pengantar/sembunyikan`, `hasil/laporan` | dasbor-laporan, pengantar | 2/2 | Ada |
| US-37 Perbandingan antardivisi | Manajemen | E7 | `GET hasil` | dasbor-laporan, analisis-dasar | 2/2 | Ada |
| US-38 Program organisasi dari bank saran | Manajemen | E14 | `POST program`, `program/:id/tetapkan` | identitas-tindaklanjut | 2/2 | Ada |
| US-39 Pantau semua program | Manajemen | E14 | `GET program` | identitas-tindaklanjut | 3/3 | Ada |
| US-40 Perbandingan antargelombang | Manajemen | E15 L2 `/hasil/perbandingan` | `GET hasil/perbandingan` | perbandingan | 1/1 | Ada (warna "berubah nyata" belum, lihat B) |
| US-41 Hasil divisi saja | Kepala divisi | E8 | `GET unit/hasil` | dasbor-laporan | 4/4 | Ada |
| US-42 Ikut atau buat program divisi | Kepala divisi | E14 `/unit/program` | `program/:id/keikutsertaan`, `POST unit/program`, `kemajuan` | identitas-tindaklanjut | 4/4 | Ada |
| US-43 Buka data dengan identitas + alasan | HR manager | E10 | `hr/data-identitas/*` | identitas-tindaklanjut | 3/3 | Ada |
| US-44 Dinamika per orang + catatan | HR manager | E10, E14 `/hr/tindak-lanjut` | `hr/data-identitas/peserta/:id`, `hr/tindak-lanjut` | identitas-tindaklanjut | 1/1 | Ada |
| US-50 Draf hanya untuk analis | Tim analis | E1, E7/E8/E9 belum terbit | semua `hasil/*` | dasbor-laporan, alur-g2 | 4/4 | Ada (lihat temuan 2) |
| US-58 Tombol (i) / Cara membaca | Semua | E1–E15 | — | (komponen) | 4/5 | Sebagian |
| US-59 Gabungan dan hubungan berlapis | Manajemen | E7 tab Gabungan | `GET hasil` | analisis-integrasi | 4/4 | Ada |
| US-60 Atur gabungan dan batas berlapis | Tim analis | E11 bagian D | `PUT analisis/parameter` | parameter | 3/3 | Ada |
| US-61 Kartu sama besar dan berwarna | Semua | E1, E7, E8 | — | analisis-dasar (kategori) | 4/5 | Sebagian |
| US-63 Pegawai baru | Tim analis | A2, E2, E4, E11 | templat pegawai, `GET analisis/uji` | analisis-dasar | 4/4 | Ada |
| US-67 Ruang analisis otomatis | Tim analis | E1 | `GET analisis/ruang`, `POST analisis/jalankan` | analisis-layanan | 3/5 | Sebagian |
| US-68 Unduh PDF | Manajemen, kepala divisi, HR | E9 | `POST hasil/laporan/pdf`, `hasil/laporan/unduhan` | dasbor-laporan | 4/4 | Ada |
| US-69 Kode email | HR, tim analis | E4, E10 | `auth/mfa/*`, `identitas` | verifikasi-ulang | 4/4 + 1 di luar G2 | Ada |
| US-70 Empat lapis temuan | Manajemen | E7, E8, E9 | `GET hasil/temuan/:kode` | dasbor-laporan | 4/4 | Ada |
| US-71 Tarik versi | Tim analis | E6 | `analisis/versi/:no/tarik` | temuan-terbit, dasbor-laporan | 4/4 | Ada |

Tidak dihitung: US-48 (pilihan mesin pengolah, Gelombang 3) dan US-51 (paket mandiri, hanya kartu rencana di E6, sudah tampil nonaktif). US-12, US-14, US-62, US-64, US-65 adalah story Gelombang 1 yang dipakai G2 dan sudah diuji di G1 (akses.spec, pemantauan.spec).

### AC yang sebagian

| US | AC | Yang ada | Yang kurang |
|---|---|---|---|
| US-17 | Bila tidak ikut survei, permintaan terpisah dikirim saat pengumpulan dibuka, dengan pengingat | Admin bisa "Ingatkan" (email, sekali sehari) | Tidak ditemukan email otomatis ke kepala divisi bukan pengisi survei saat pengumpulan dibuka |
| US-29 | Setiap perubahan ditandai di lampiran laporan | Lampiran memuat tabel "Parameter yang diubah dari rekomendasi" | Kolom parameter berisi kunci mesin (`kmin`, `baru`, …) dan nilai bentuk JSON (`laporan-isi.ts` baris 186–192). Pembaca laporan tidak paham |
| US-34 | Versi lama tetap tersimpan dan bisa dibuka tim analis | Riwayat versi mencatat semua versi ("Tersimpan · hanya tim analis") | Tidak ada tombol untuk membuka isi versi lama |
| US-58 | Teks di bawah angka memakai bahasa sehari-hari | Kartu utama sudah sederhana | Status bukti di E7/E8/E9 menulis "indeks E-I Produksi −0,76 … setelah koreksi untuk 6 divisi"; "kerapatan dalam 0,24" tanpa penjelasan di baris |
| US-61 | Batas bisa disesuaikan tim analis di Parameter | Batas waspada uji bisa diubah | Batas warna tingkat respons dikunci (keputusan 29 Des). Sesuai kanon, tetapi AC papan belum diperbarui |
| US-67 | Tim analis menerima pemberitahuan saat pengumpulan ditutup | Email ke analis ada saat admin menutup manual (C4) | Saat ditutup otomatis menurut jadwal, email ke analis tidak ditemukan. |
| US-67 | Uji kualitas dan metrik berjalan otomatis setelah ditutup | Tombol "Jalankan analisis" di E1 | Tidak ada job saat gelombang `closed`. Analis harus menekan tombol (lihat temuan 2) |

## B. Cakupan per layar (di luar AC)

| Layar | Rute web | Status | Catatan |
|---|---|---|---|
| E0 Urutan kerja | — | Ada | Terbitkan tidak menunggu E13–E15 |
| E1 Ruang analisis | `/analisis` | Sebagian | Tidak berjalan otomatis. Saat siap terbit, langkah 5 menulis "Masih kurang: . Terbitkan membuat Versi 1.0." (kalimat kosong). |
| E2 Uji kualitas | `/analisis/uji-kualitas` | Ada | |
| E3 Sifat kerja (3 sisi) | `/analisis/sifat-kerja`, `/admin/sifat-kerja`, `/unit/sifat-kerja` | Ada | Kartu admin "Isian admin Tidak tahu" menulis "Hendra Gunawan memilih sendiri di langkah akhir survei", padahal Hendra tidak menjawab |
| E4 Peta dan pola | `/analisis/peta` | Ada | Baris Total di tabel peran tidak sama dengan jumlah kolom (temuan 9) |
| E5 Validasi temuan | `/analisis/temuan` | Ada | Nama orang di judul ditolak dengan pesan yang jelas |
| E6 Terbitkan | `/analisis/terbitkan` | Sebagian | Isi versi lama tidak bisa dibuka |
| E7 Hasil survei | `/hasil` | Sebagian | Tidak ada jalan ke Program (spesifikasi: "menuju Laporan (E9), Program (E14)") |
| E8 Hasil divisi | `/unit/hasil` | Ada | Tidak ada tautan ke Program divisi (tidak diminta spesifikasi, tetapi dicari persona) |
| E9 Laporan dan PDF | `/hasil/laporan`, `/unit/laporan` | Ada | PDF manajemen 12 halaman, divisi 8 halaman. Watermark nama dan peran sudah benar, unduhan tercatat |
| E10 Data dengan identitas | `/hr/data-identitas` | Ada | "Siapa memilih dia" baris gabungan selalu 0 (temuan 9). Nama berkas ekspor memakai tanggal UTC (`…-2026-12-29.xlsx` pada 30 Des WIB) |
| E11 Parameter | `/analisis/parameter` | Ada | |
| E12 Riwayat akses | `/admin/riwayat-akses` | Sebagian | Kosong setelah ukur ulang dijadwalkan (temuan 1). Pencatatan bising (temuan 8) |
| E13 Triangulasi | `/analisis/triangulasi` | Ada | Batas unggah 4 MB, spesifikasi 20 MB. Kalimat "…jarang sampai ke divisi lain karena tidak ada forum rutin" diusulkan sebagai "Penjelasan lain", bukan "Menguatkan" T1 |
| E14 Program dan tindak lanjut | `/program`, `/unit/program`, `/hr/tindak-lanjut` | Ada | Di ponsel halaman `/program` melebar 697 px (temuan 10). Pilihan penanggung jawab hanya 6 kepala divisi + HR manager |
| E15 L1 Ukur ulang | `/admin/ukur-ulang` | Ada | Istilah "gelombang 1 / gelombang 2" (temuan 6) |
| E15 L2 Perbandingan | `/hasil/perbandingan` | Sebagian | Gabungan 6482314. Selisih tampil netral "Belum diuji", karena uji perubahan (permutasi/bootstrap) belum ada di salinan. State "belum tersedia" sudah benar untuk manajemen, HR, kepala divisi. State terisi hanya diperiksa lewat kode dan uji (perbandingan.spec), karena seed tidak punya gelombang kedua yang terbit |
| Bantuan | `/bantuan` | Belum | Semua peran punya menu Bantuan yang berisi "Layar ini sedang dibangun." |

---

## C. Temuan per persona

### 1. Bu Yuni, HR manager

Alur yang dijalani: beranda (sebelum terbit, Pemantauan) → Hasil survei → Data dengan identitas (kode email, lingkup Produksi, tujuan Mentoring, alasan) → rincian Lina Marlina → Tambah tindak lanjut → Ekspor → Tindak lanjut individu → Program → Perbandingan.

- **Yang berjalan baik**
  - Tiga langkah (kode, alasan, data) jelas.
  - Banner "22 peserta tidak ditampilkan" muncul paling atas dengan alasannya.
  - Formulir tindak lanjut mengingatkan agar tidak menulis data jaringan.
  - Ekspor memberi watermark di lembar.
  - Daftar tindak lanjut hanya memakai kode peserta.
- **Bingung atau macet**
  - Di Produksi, 22 dari 27 peserta berlabel "Penghubung sentral". Daftar ini tidak membantu memilih siapa yang perlu didampingi atau dijadikan mentor (temuan 3).
  - Rincian orang: "Siapa memilih dia · gabungan · 0 rekan", padahal di Berbagi informasi 12 rekan memilihnya. Yuni akan menganggap datanya salah.
- **Kata yang sulit untuk orang awam**: "Penjembatan batas", "Perantara informasi", "pinggiran", "gabungan" (huruf kecil, tanpa penjelasan), "sebutan dua arah, pasangan unik".
- **Langkah hilang atau buntu**
  - Bantuan kosong ("Layar ini sedang dibangun.").
- **Apakah layar menjawab pertanyaannya**: sebagian. Ia bisa tahu hasil, membuka data bernama, dan membuat tindak lanjut. Ia belum bisa memilih orang dengan yakin karena label peran tidak membedakan.
- **Data yang tidak semestinya terlihat**: tidak ditemukan. Peserta yang tidak setuju tidak muncul, nama pemilih tidak dibuka, dan manajemen tidak melihat catatan individu (juga diuji di alur-g2).

### 2. Pak Irawan, manajemen/direksi (5 menit)

Alur yang dijalani: sebelum terbit → Hasil survei (kartu pengantar, ringkasan 10 detik, T1–T4, rincian T1) → Laporan → Unduh PDF → Program (tetapkan program T1, coba T3) → Perbandingan. Diulang di lebar 390 px.

- **Yang berjalan baik**
  - Ringkasan "Data cukup andal. Ada 4 temuan …" dengan tiga kolom (keandalan, temuan, bahas berikutnya) menjawab "apa masalahnya, seberapa yakin" dalam satu layar.
  - PDF 12 halaman siap untuk rapat, dengan watermark nama dan versi di setiap halaman.
  - Formulir program terisi dari bank saran.
  - Untuk T3, layar memberi anjuran "konfirmasi lewat diskusi dulu".
- **Bingung atau macet**
  - Sebelum terbit, tahap "Uji kualitas data otomatis · Sedang berjalan" tampil berhari-hari, padahal belum ada yang berjalan sampai analis menekan tombol (temuan 2).
  - "Apa yang harus dilakukan" berhenti di kolom "Bahas berikutnya". Tidak ada tombol ke Program tindak lanjut di halaman hasil (temuan 7).
  - Kartu "Hubungan lintas divisi 49%" tidak menyebut jaringannya (gabungan). Tim analis membaca 41% (Berbagi informasi) di E4, jadi angka yang dikutip di rapat bisa berbeda.
  - Tabel sebaran peran: Produksi, divisi yang dilabeli silo, punya 14 dari 16 "Penghubung sentral". Ini tampak bertentangan dengan temuan T1.
  - Menu "Perbandingan antargelombang" sudah tampil sejak hari pertama, tetapi isinya "belum tersedia" sampai pertengahan 2027.
- **Kata yang sulit untuk orang awam**
  - "Alert" (bahasa Inggris, di tengah label Indonesia).
  - "kerapatan dalam divisi 0,24 (0,13)".
  - "indeks E-I", "koreksi untuk 6 divisi", "aturan median", "3 dari 3 cara uji".
  - "Keyakinan: Tinggi" sudah dijelaskan, tetapi "dugaan" + "Keyakinan: Rendah" untuk T3 tetap butuh membaca catatan.
  - E15: "Belum diuji" dibaca sebagai "programnya belum diuji" (temuan 6).
- **Langkah hilang**
  - Dari temuan ke program harus lewat menu kiri.
  - Di ponsel, halaman Program bergeser ke samping 697 px.
- **Apakah layar menjawab pertanyaannya**: ya untuk "apa masalahnya" dan "seberapa yakin". Sebagian untuk "apa yang harus dilakukan".
- **Data yang tidak semestinya terlihat**: tidak ada nama orang di layar dan PDF (dicek juga lewat API di alur-g2).

### 3. Siti Rahmawati, kepala Divisi Produksi (divisi berlabel silo)

Alur yang dijalani: sebelum terbit (beranda unit, Hasil divisi, Sifat kerja, Laporan, Program) → Hasil divisi → Bahan diskusi → Program (ikut, buat program divisi) → tindak lanjut anggota tim → Laporan divisi (PDF) → coba buka `/hasil` dan API peran lain.

- **Yang berjalan baik**
  - Banner pertama menenangkan: "Angka di halaman ini bukan penilaian kinerja Anda atau tim", dan tombol utama mengarah ke "Siapkan diskusi tim".
  - Bahan diskusi bisa dicentang dan disalin, tanpa nama.
  - Sifat kerja yang ia konfirmasi tampil dengan nama dan tanggal, beserta kalimat "sampaikan ke tim analis bila berubah".
  - Ia tidak bisa membuka hasil perusahaan, data HR, atau analisis: UI mengalihkan, API menjawab 403.
- **Bingung atau takut**
  - Label "Alert · berpotensi silo" merah muda dengan ikon segitiga muncul tiga kali di layar (temuan, grafik, ringkasan peran).
  - Kalimat status bukti memakai "indeks E-I … koreksi untuk 6 divisi". Siti tidak tahu artinya dan merasa dinilai.
  - Kartu peran: 14 "Penghubung sentral" di divisinya. Itu terasa bertentangan dengan "silo" dan sulit dijelaskan ke tim.
  - Kepala halaman menulis "Masuk sebagai: Kepala unit", sedangkan layar G2 dan spesifikasi memakai "Kepala divisi". Riwayat akses juga menulis "Kepala unit".
  - Tindak lanjut Lina menulis "Penanggung jawab: Kepala Divisi Produksi, bersama Anda", padahal Siti sendiri kepala divisi itu.
- **Langkah hilang**: dari Hasil divisi tidak ada jalan ke "Program tindak lanjut" untuk langkah setelah diskusi. Siti harus menebak menu.
- **Sifat kerja**: alurnya jelas. Setelah ditutup hanya bisa dibaca, dengan arahan yang tepat.
- **Data yang tidak semestinya terlihat**: tidak ada. Angka divisi lain hanya median.

### 4. Fajar, tim analis

Alur yang dijalani: Ruang analisis (belum dijalankan) → Jalankan analisis → E2 (catat uji 10, tandai ditinjau) → E3 (isi Keuangan sebagai analis) → E4 (kode email, keperluan, peta) → E5 (setujui T1, T3, T4; ubah T2, termasuk mencoba menulis nama; tolak T5) → E11 → E13 (unggah FGD .txt) → E6 (buka 4 pratinjau, catatan versi, terbitkan).

- **Yang berjalan baik**
  - Urutan langkah dan angka "apa yang belum selesai" jelas.
  - Modal isi sifat kerja menyebut dampak pada label.
  - Mencoba menulis "Dedy Saputra" di judul T2 ditolak dengan pesan yang mengarahkan ke "sedikit orang".
  - Tolak T5 wajib alasan.
  - Modal Terbitkan menyebut penerima, penguncian, dan jumlah pratinjau yang sudah dibuka.
  - Triangulasi membaca berkas dan mengusulkan 3 kaitan dalam beberapa detik.
- **Bingung atau macet**
  - Analisis tidak berjalan sendiri setelah pengumpulan ditutup. Analis yang tidak membuka aplikasi tidak tahu harus menekan tombol.
  - E1 saat siap: "Masih kurang: ." (daftar kosong).
  - E4: baris Total peran (22 penjembatan, 15 perantara) tidak sama dengan jumlah kolomnya (20 dan 5).
  - Peran per orang terpusat di Produksi (14 dari 16 penghubung sentral di Berbagi informasi; kanon: Produksi 3). Analis perlu memeriksa apakah ini benar atau efek hitungan.
  - Setelah ukur ulang dijadwalkan admin, beranda analis berpindah ke Kuesioner gelombang baru, bukan Ruang analisis.
  - Usulan triangulasi untuk kalimat yang jelas menguatkan T1 diberi arah "Penjelasan lain" karena kata "karena".
  - Batas unggah 4 MB, padahal notulen atau penilaian kinerja bisa lebih besar. Spesifikasi menulis 20 MB.
- **Kata**: istilah sudah sesuai aturan (hipotesis awal, sistem, library). Tidak ditemukan kata terlarang.
- **Data yang tidak semestinya terlihat**: tidak ada. Draf tidak terlihat peran lain sebelum terbit (diuji).

### 5. Rina, admin perusahaan

Alur yang dijalani: beranda sebelum dan sesudah terbit → Sifat kerja tim → Riwayat akses → Ukur ulang (salin kuesioner, jadwalkan) → beranda dan Pemantauan setelah dijadwalkan → Riwayat akses lagi.

- **Yang berjalan baik**
  - Admin tidak pernah melihat hasil: layar mengalihkan, API menjawab 403 untuk `hasil`, `laporan`, `program`, dan `perbandingan`.
  - Riwayat akses (sebelum ukur ulang) lengkap dengan alasan dan rincian.
  - Ukur ulang: usulan tanggal 6 bulan, salin kuesioner dengan status "Sama · bisa dibandingkan", pengingat dengan pratinjau email per peran.
- **Bingung atau macet**
  - **Setelah ukur ulang dijadwalkan, Riwayat akses kosong** ("0 pembukaan … 0 ekspor"), padahal HR manager masih membuka data dengan identitas atas hasil Versi 1.0. Pembukaan baru Yuni sesudahnya juga tidak muncul (temuan 1).
  - Sesudah hasil terbit, beranda admin tetap menulis "Tim analis menyiapkan hasil" dan "Analisis hasil baru akan dirilis…". Rina tidak tahu bahwa hasil sudah terbit.
  - Sesudah ukur ulang dijadwalkan, beranda menulis "Jadwal & akses · Belum diatur" dan "Lanjutkan ke Jadwal & akses", sedangkan Pemantauan menulis undangan akan terkirim "ke 0 orang". Rina ragu apakah jadwalnya tersimpan, dan tidak diberi tahu di E15 bahwa undangan masih perlu diatur di Jadwal & akses.
  - Riwayat akses menghitung 13 "pembukaan data dengan identitas peserta" dalam beberapa menit. Empat di antaranya Siti yang hanya membuka halaman Program, dan "Menyimpan catatan" pun dihitung sebagai "Membuka". Ini menimbulkan alarm palsu.
  - Nama survei: beranda admin menulis "Survei jaringan kerja 2026" untuk gelombang yang sama yang dibaca pembaca sebagai "2027". Sesudah ukur ulang, gelombang baru juga bernama "Survei jaringan kerja 2027", jadi ada dua survei dengan nama sama.
  - Kartu sifat kerja: "Hendra Gunawan memilih sendiri di langkah akhir survei" salah, karena Hendra tidak menjawab.
  - Satu kejadian contoh di riwayat akses bertanggal hari ini pukul 09.59, lebih lambat dari jam saat diperiksa. Ini efek seed relatif, tetapi tampak seperti waktu di masa depan.
- **Kata**: "gelombang 1 / gelombang 2" di Ukur ulang (aturan istilah: selalu dengan bulan).
- **Data yang tidak semestinya terlihat**: tidak ada isi data. Riwayat hanya nama pengakses, lingkup, dan alasan.

---

## D. Sepuluh temuan terpenting (urut dampak bagi pengguna)

| # | Persona | Layar | Masalah | Usulan | Keputusan PO? |
|---|---|---|---|---|---|
| 1 | Admin (pengawas privasi) | E12 Riwayat akses | Setelah ukur ulang dijadwalkan, E12 membaca gelombang draf baru. Pembukaan, ekspor, dan unduhan atas hasil terbit (Versi 1.0) hilang dari layar, termasuk yang terjadi sesudahnya. Pengawasan data dengan identitas buta selama 6 bulan program berjalan | Kejadian dicatat per perusahaan, dengan filter periode lintas gelombang. "Gelombang ini" mengikuti gelombang yang hasilnya dibaca, bukan gelombang draf. Uji `it.todo` sudah ada di alur-g2 | Tidak (bug) |
| 2 | Tim analis, semua pembaca | E1, E7/E8 belum terbit | Uji dan metrik tidak berjalan otomatis saat ditutup, dan email ke analis saat tutup otomatis tidak ditemukan. Pembaca melihat "Uji kualitas data otomatis · Sedang berjalan" padahal tidak ada yang berjalan | Job saat gelombang `closed` menjalankan analisis lalu mengirim email ke analis. Tahap pembaca mengikuti keadaan sebenarnya ("Menunggu tim analis menjalankan uji") | Tidak |
| 3 | HR, kepala divisi, manajemen, analis | E4, E7, E8, E10 | Peran per orang terpusat di Produksi: 14 dari 16 penghubung sentral di Berbagi informasi, 22 dari 27 peserta Produksi di E10; kanon Produksi 3. Divisi silo tampak "paling terhubung", dan daftar HR tidak bisa dipakai memilih mentor | Tim metode memeriksa hitungan peran (10% teratas dihitung global atau per divisi, ukuran yang dipakai) terhadap kanon §12.3. Bila hitungan benar, perbaiki pola seed | Tidak (Mandor dan tim metode) |
| 4 | Irawan, Siti, Yuni | E7, E8, E9, PDF | Istilah teknis di layar pembaca: "Alert", "indeks E-I … koreksi untuk 6 divisi", "kerapatan dalam 0,24", "3 dari 3 cara uji", "penjembatan batas", "pinggiran". Kepala divisi merasa dinilai | Kalimat "Kode warna …" dipindah ke Cara membaca. Untuk pembaca, status bukti cukup satu kalimat awam. Pertimbangkan label Indonesia untuk "Alert" | Ya (istilah "Alert" dan teks status bukti untuk pembaca) |
| 5 | Admin | Beranda admin, E15, Pemantauan | Beranda tidak berubah saat hasil terbit. Setelah ukur ulang dijadwalkan, beranda menulis "Jadwal & akses Belum diatur" dan Pemantauan "ke 0 orang", tanpa penjelasan di E15 bahwa undangan perlu diatur terpisah | Tahap 5 beranda: "Hasil terbit Versi 1.0 · Anda tidak melihat isinya". Setelah ukur ulang terjadwal, E15 menampilkan langkah berikut "Atur cara masuk dan undangan di Jadwal & akses" | Tidak |
| 6 | Irawan, Rina, Yuni, Siti | E15 L1 dan L2 | "Gelombang 1 / gelombang 2" melanggar aturan istilah (selalu dengan bulan). Label netral "Belum diuji" dibaca sebagai "program belum diuji". Persona tidak tahu apakah selisih itu berarti | "Gelombang Des 2026 → gelombang Jun 2027". Ganti "Belum diuji" dengan "Belum bisa disimpulkan" + kalimat "selisih kecil bisa karena kebetulan". Sembunyikan menu Perbandingan sampai ukur ulang dijadwalkan | Ya (teks label "Belum diuji") |
| 7 | Irawan, Siti | E7, E8 | Tidak ada jalan dari temuan ke Program tindak lanjut. Spesifikasi E7 meminta "menuju Program (E14)" | Tombol sekunder "Tetapkan program untuk temuan ini" (manajemen) dan "Program divisi" (kepala divisi) di ringkasan dan per temuan | Tidak |
| 8 | Rina | E12 | Pencatatan bising: kepala divisi tercatat "Membuka data dengan identitas peserta" setiap kali membuka halaman Program (4 kali per menit); "Menyimpan catatan" dikategorikan "Membuka"; peran ditulis "Kepala unit" | Catat sekali per sesi atau per hari. Jenis tersendiri "Tindak lanjut individu". Pakai sebutan "Kepala divisi" | Ya (apakah atasan membuka catatan dihitung sebagai pembukaan data dengan identitas) |
| 9 | Irawan, Yuni, Fajar | E4, E7, E10 | Angka tidak cocok: total peran E4 ≠ jumlah kolom; "Siapa memilih dia · gabungan 0 rekan"; kartu "Hubungan lintas divisi 49%" tanpa nama jaringan (E4 41%) | Perbaiki total dan hitungan gabungan per orang. Tulis "di jaringan gabungan" di kartu E7 | Tidak |
| 10 | Irawan (ponsel) | E14 `/program` | Di lebar 390 px halaman melebar 697 px (tabel program keluar wadah) | Tabel di dalam wadah gulir, atau kartu per program di layar sempit | Tidak |

Temuan lain (dampak lebih kecil):
- **E1**: "Masih kurang: ." saat siap terbit.
- **E3 admin**: kalimat Hendra keliru.
- **E6**: isi versi lama tidak bisa dibuka.
- **E9 lampiran**: parameter pakai kunci mesin dan JSON.
- **E10**: nama berkas ekspor bertanggal UTC.
- **E13**:
  - Batas 4 MB vs 20 MB (perlu keputusan PO bila 4 MB karena batas server).
  - Arah usulan "karena" → "Penjelasan lain".
- **E14**:
  - Penanggung jawab hanya bisa dipilih dari 6 kepala divisi + HR manager.
  - "Kepala Divisi Produksi, bersama Anda" untuk orang yang sama.
- **Nama survei**: 2026 vs 2027, dan dua gelombang bernama sama.
- **Bantuan**: kosong di semua peran.
- **Analis**: beranda pindah ke Kuesioner setelah ukur ulang dijadwalkan.

## E. Bagaimana persona membaca Perbandingan (E15 L2)

Layar Perbandingan dibuka sebagai Irawan, Yuni, dan Siti. Dengan seed G2, ketiganya melihat keadaan "belum tersedia" (ukur ulang baru dijadwalkan Jun 2027). Keadaan terisi dibaca dari kode `Perbandingan.vue` dan `perbandingan.spec.ts`: setiap selisih tampil netral dengan pill "Belum diuji" dan catatan kaki "Selisih belum diuji, jadi selisih kecil bisa muncul karena kebetulan".

- **Irawan**: membaca "Belum diuji" sebagai "programnya belum diuji" atau "datanya belum diperiksa". Pertanyaannya, "jadi programnya berhasil atau tidak?", tidak terjawab, dan catatan kaki terlalu jauh dari angka. Ia cenderung mengutip selisih besar sebagai keberhasilan.
- **Yuni**: paham bahwa angka belum pasti, tetapi ingin tahu kapan "sudah diuji" dan siapa yang mengujinya.
- **Siti**: lega karena tidak ada merah. Namun selisih turun di divisinya tetap terasa sebagai penilaian, karena tidak ada kalimat yang menyebut batas kebetulan.
- **Rina** (E15 L1): "gelombang 1 / gelombang 2" tidak cocok dengan nama survei yang ia lihat ("2026" dan "2027").

Usulan: pill "Belum bisa disimpulkan", dengan satu kalimat di bawah judul: "Selisih kecil bisa terjadi karena kebetulan. Tim analis akan menandai perubahan yang nyata." Sebut gelombang dengan bulan dan tahun. Menu Perbandingan tampil setelah gelombang kedua terbit, atau tetap tampil dengan tanggal perkiraan.

## F. Keputusan yang dibutuhkan dari PO

| Isu | Opsi | Rekomendasi | Keputusan PO (setuju/tidak + catatan) |
|---|---|---|---|
| Label "Alert" di layar pembaca | a) tetap "Alert" (istilah kerja umum); b) "Perlu perhatian" | b, karena pembaca kepala divisi merasa dinilai dan label lain berbahasa Indonesia | |
| Status bukti untuk pembaca (indeks E-I, koreksi, kerapatan) | a) tetap; b) satu kalimat awam di layar, rincian di Cara membaca dan lampiran | b | |
| Label selisih E15 "Belum diuji" | a) tetap; b) "Belum bisa disimpulkan" + kalimat kebetulan; c) sembunyikan selisih sampai uji tersedia | b | |
| Kepala divisi membuka tindak lanjut anggota tim: apakah dicatat sebagai "pembukaan data dengan identitas" | a) ya, setiap kali; b) ya, sekali per hari dengan jenis "Tindak lanjut individu"; c) tidak dicatat | b | |
| Batas unggah triangulasi | a) 4 MB (sekarang); b) 20 MB (spesifikasi) | b bila server mampu; bila tidak, ubah spesifikasi ke 4 MB | |
| Menu Perbandingan sebelum ada gelombang kedua | a) selalu tampil; b) tampil setelah ukur ulang dijadwalkan; c) tampil setelah gelombang kedua terbit | b | |

## G. Bukti dan cara mengulang

- Uji lintas peran: `npm test -w apps/api -- test/alur-g2.spec.ts` (6 lolos, 1 todo).
- Penelusuran browser: skrip Playwright dan tangkapan layar ada di scratchpad sesi QA (tidak di-commit). Langkahnya bisa diulang dengan urutan di bagian C dan `npm run db:seed:g2 -w apps/api` di PGlite terpisah (`PGLITE_DIR`).
