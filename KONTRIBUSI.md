# Aturan kerja (pembangun A, B, C, penguji)

## Cabang
- `uat` = cabang integrasi. `main` = produksi, **hanya dengan izin pemilik produk**.
- Pembangun bekerja di cabang sendiri: `fitur/persiapan` (A), `fitur/responden` (B), `fitur/pemantauan` (C), lalu PR ke `uat`.
- Sebelum commit: `npm run cek-rahasia`, `npm run typecheck`, `npm test`. Repo PUBLIK: tidak ada `.env`, connection string, atau kunci.

## Kepemilikan berkas (supaya tidak saling tabrak)
| Pemilik | API | Web |
|---|---|---|
| Mandor (fondasi) | `src/common/**`, `src/db/**`, `src/modules/auth/**`, `app.*`, `main.ts`, `serverless.ts` | `src/router.ts`, `src/components/shell/**`, `src/components/ui/**`, `src/lib/**`, `src/stores/**`, `src/styles/**` |
| A · Persiapan | `src/modules/persiapan/**` | `src/pages/admin/**` |
| B · Responden + halaman masuk | `src/modules/responden/**` | `src/pages/responden/**`, `src/pages/auth/**` |
| C · Pemantauan | `src/modules/pemantauan/**` | `src/pages/pemantauan/**`, `src/pages/unit/**` |

Butuh perubahan di berkas milik orang lain (mis. kolom baru di `schema.ts`, rute baru)? Tulis di laporan untuk Mandor, atau buat perubahan sekecil mungkin dan sebutkan jelas di PR. Migrasi baru: `npm run db:generate -- --name <nama>`.
Komponen bersama kecil yang hanya dipakai satu modul: taruh di `src/pages/<modul>/_komponen/`.

## Aturan API (wajib)
- Setiap handler menyatakan akses: `@Public()`, `@Roles(...)`, `@AnyUser()`, `@RespondentOnly()`, atau `@CronOnly()`. Tanpa itu, ditolak.
- `companyId`, `waveId`, `respondentId` **selalu dari sesi** (`@CurrentCtx()`), tidak pernah dari body/query. Setiap query difilter `companyId`.
- Validasi masukan dengan Zod (`new ZodPipe(Schema)`); pesan error Bahasa Indonesia; kirim `fields` per isian.
- Admin, kepala unit, dan analis **tidak pernah** menerima isi jawaban (pilihan rekan, status per pertanyaan). Hanya status orang: belum mulai / sebagian (x dari 6) / selesai.
- Siapa yang memilih "tidak ikut" tidak dikirim per orang ke admin/kepala unit. Hanya jumlah perusahaan.
- Aksi penting dicatat: `audit.log(ctx, 'aksi', { type, id, old, new })` (riwayat perubahan, append-only).
- Email lewat `MailService.send` (masuk outbox; lokal terlihat di /dev/kotak-surat). Escape nama dengan `esc()` bila membuat HTML.
- Tautan pribadi lewat `AccessService.issue()` (mencabut token & sesi lama) dan `AccessService.currentLink()`. WhatsApp = tautan `wa.me` dengan pesan siap kirim (`waLink`), admin yang menekan kirim.
- Waktu disimpan `timestamptz`; tampilan WIB. Status gelombang menurut jam server (`WaveService.current()`).

## Aturan UI (wajib, sesuai desain MVP v2.1)
- Pakai kelas HCC: `.h1 .h2 .h3 .b2 .b2s .b3 .muted .btn .btn-primary .btn-secondary .btn-ghost .btn-danger .card .section .info .pill-* .kpi-* .t .field .label .error-text`. Tailwind hanya untuk tata letak (flex, grid, gap, p-, w-). **Tidak ada warna hex** dan tidak ada warna Tailwind.
- Satu tombol utama per layar. Aksi lain sekunder/ghost/tautan. Aksi yang tidak bisa dibatalkan: pemicu sekunder → `ModalDialog` → tombol `btn-danger`.
- State wajib per layar: memuat (`LoadState`), gagal memuat + coba lagi, kosong, error formulir (`ErrorSummary` di atas + `.error-text` per isian). Tombol kirim tidak dinonaktifkan sebelum diklik; saat proses tampil "Menyimpan…".
- Ikon Remix Icon `ri-*-line` (aktif: `-fill`), ukuran 16/20/24. Target sentuh minimal 44 px. Angka tabel: `.num`/`.tnum`.
- Teks persis dari desain dan `apps/api/src/common/content.ts` (6 pertanyaan, kalimat privasi, persetujuan).
- Data contoh dan istilah: lihat DATA-CONTOH-KANON (disalin di brief tiap pembangun).
