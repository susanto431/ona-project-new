# Capture Network (analisis jaringan organisasi) · MVP pengumpulan data

Nama produk: **Capture Network**. "ONA" / "analisis jaringan organisasi" hanya dipakai sebagai nama metode.

MVP untuk peluncuran: **penjadwalan → pengisian responden → pemantauan progres**.
Desain acuan: canvas "Prototipe Revamp Aplikasi ONA", halaman **MVP v2 · untuk disetujui**.

Stack: Vue 3 + Vite + TypeScript (Pinia, Vue Router, TanStack Query, Tailwind untuk tata letak, token HCC) · NestJS + TypeScript · Zod · Drizzle ORM · PostgreSQL (NeonDB) · Vercel.

## Menjalankan di komputer lokal

Butuh Node.js 20 atau lebih baru.

```bash
npm install
cp .env.example .env.local      # isi SESSION_SECRET; DATABASE_URL boleh kosong (pakai PGlite lokal)
npm run db:seed                 # buat tabel + data contoh PT Sinar Contoh (fiktif)
npm run dev                     # API di http://localhost:3000, aplikasi di http://localhost:5173
```

Buka http://localhost:5173. Akun contoh dan tautan responden contoh tercetak saat seed, dan tersimpan di `.data/akun-demo.txt`.
Kata sandi semua akun contoh: `OnaDemo2026`.

| Peran | Email | Yang bisa dicoba |
|---|---|---|
| Admin perusahaan (gelombang berjalan) | rina@sinarcontoh.example | Pemantauan, pengingat, detail responden, perpanjang/tutup |
| Admin perusahaan (gelombang draf) | sari@contohnusantara.example | Unggah data pegawai, kuesioner, jadwal, tinjau & jadwalkan |
| Kepala divisi Operasional | budi@sinarcontoh.example | Beranda unit (persen saja, tanpa nama) |
| Tim analis (mitra) | fajar@mitra-analis.example | Verifikasi dua langkah, pilih perusahaan, kunci kuesioner, pemantauan (baca saja) |

Responden contoh (tautan pribadi dan akun username) ada di `.data/akun-demo.txt`, mis. Dedi (belum mulai, WhatsApp), Hendra (sebagian), Andi (sudah selesai).
Verifikasi dua langkah (tim analis & manajer HR): kode 6 angka dikirim ke email saat masuk dari perangkat baru, berlaku 10 menit; centang "Ingat perangkat ini" agar 30 hari tidak diminta lagi. Saat lokal, kode juga ditampilkan di layar ("Kode uji lokal") dan ada di `/dev/kotak-surat`. Matikan dengan `ONA_DEV_TOOLS=0`; di produksi selalu mati.
HR manager (bisa diundang di Pengguna & peran) sementara diarahkan ke Pemantauan (baca saja); berandanya sendiri di luar MVP.

Email tidak benar-benar dikirim saat lokal. Semua email tercatat di **http://localhost:5173/dev/kotak-surat**.

Perintah lain:

```bash
npm run db:reset && npm run db:seed   # kosongkan dan isi ulang data contoh
npm test                              # tes API (PGlite di memori, tidak menyentuh database Anda)
npm run typecheck
npm run cek-rahasia                   # wajib sebelum commit: repo ini PUBLIK
```

### Database lokal vs produksi
- `.env.local` **tanpa** `DATABASE_URL` → PGlite lokal (`.data/pglite`). Data contoh hanya untuk di sini.
- `db:reset` dan `db:seed` menolak jalan ke PostgreSQL/Neon, supaya data contoh tidak masuk ke produksi.
- Perintah operator produksi membaca `.env.produksi` (tidak di-commit): `DATABASE_URL` Neon, `APP_URL`, `RESEND_API_KEY`, `MAIL_FROM`.

Jangan pernah menulis connection string di berkas yang di-commit.

### Perintah operator produksi (pemilik platform)
```bash
# Daftarkan perusahaan baru + admin perusahaannya. Admin menerima email undangan
# (berlaku 72 jam) untuk membuat kata sandi; tautannya juga dicetak di terminal.
npm run platform:daftar -w apps/api -- --perusahaan "PT Contoh Jaya" \
  --admin-nama "Nama Admin" --admin-email admin@contoh.co.id \
  [--slug contoh-jaya] [--sebutan-kepala-unit "Kepala Bagian"]

# Kosongkan SELURUH database produksi (semua perusahaan & jawaban). Tidak bisa dibatalkan.
npm run platform:kosongkan -w apps/api
```

## Deploy ke Vercel (dikerjakan pemilik)
1. Impor repo ini di Vercel. Pengaturan build sudah ada di `vercel.json` (build web + API, migrasi database, cron).
2. Environment Variables: `DATABASE_URL` (Neon, sebaiknya peran DB khusus aplikasi, bukan owner), `SESSION_SECRET`, `CRON_SECRET`, `APP_URL` (alamat Vercel), opsional `RESEND_API_KEY` + `MAIL_FROM` (isi `Capture Network <no-reply@assessorhub.id>` supaya nama pengirim email sesuai nama produk).
3. Cron: pengingat email Senin–Jumat 09.00 WIB (`/api/cron/pengingat`) dan gambar keadaan unit 18.00 WIB (`/api/cron/gambar-harian`). Keduanya sekali sehari, jadi cukup untuk paket Vercel Hobby.
   Undangan pertama tidak menunggu cron: dikirim saat survei dibuka begitu admin/analis membuka aplikasi atau responden membuka tautan (aman dari kiriman ganda).
4. **Rotasi kata sandi Neon** sebelum produksi (string lama pernah dibagikan di chat).
5. Data contoh tidak diisi di produksi. Perusahaan dibuat dengan `npm run platform:daftar` (lihat di atas).

## Struktur
```
apps/api   NestJS: src/modules/{auth,persiapan,responden,pemantauan}, src/db (skema, migrasi, seed), test/
apps/web   Vue 3: src/pages/{auth,admin,pemantauan,unit,responden}, src/components, src/stores, src/lib
api/       fungsi serverless Vercel yang memuat apps/api/dist
```

Aturan kerja tim ada di [KONTRIBUSI.md](KONTRIBUSI.md).
