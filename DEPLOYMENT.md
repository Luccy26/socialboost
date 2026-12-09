# SocialBoost — Persiapan Deployment Publik

Status saat ini: **sudah live di Railway** di
https://socialboost-production-d7898755.up.railway.app/ (project
`mindful-emotion`, service aplikasi `socialboost`, database
`socialboost-db`). Konfigurasi deployment ada di repo ini (`railway.json`,
`render.yaml`, `Dockerfile`, server standalone di `standalone/`).
**Railway adalah jalur yang dipakai** karena trial dan plan Free-nya
tidak memerlukan kartu kredit; Render ternyata meminta verifikasi kartu
(otorisasi sementara $1) walaupun memakai free tier.

## Deploy ulang (memperbarui situs live)

1. Upload `socialboost-github-railway.zip` terbaru ke root repository
   GitHub **Luccy26/socialboost** dan commit. Nama file harus persis
   `socialboost-github-railway.zip` — workflow
   `.github/workflows/unzip.yml` hanya berjalan untuk nama itu, lalu
   mengekstraknya ke folder `client/`, `server/`, `standalone/`,
   `drizzle/`. Setelah commit, buka tab **Actions** di GitHub dan
   pastikan ada run workflow **baru** (waktunya sesuai upload terakhir)
   yang hijau; bila tidak ada run baru, ZIP belum terekstrak dan situs
   belum berubah. File rata lama di root sisa upload HP diabaikan build
   bila versi foldernya ada (folder menang), supaya perbaikan tidak
   tertimpa file lama. Susunan rata penuh tanpa folder tetap bisa
   dibangun: `Dockerfile` menyusun ulang folder-folder itu di dalam build.
2. Railway mendeteksi commit baru dan deploy ulang otomatis ke domain yang
   sama. Tunggu sampai statusnya Active / Deployment successful dan
   healthcheck `/healthz` hijau, dan pastikan waktu deployment ACTIVE
   sesuai upload terakhir (bukan deployment lama). Build sekarang
   memverifikasi CSS layout di dalam image (log build menampilkan
   `Verifikasi CSS lolos: … berisi utilitas layout kritis` dan
   `CSS layout terverifikasi di image:`); bila CSS tidak lengkap, build
   gagal dan deployment lama tetap live, bukan layout rusak yang
   ter-deploy. Setelah deployment baru ACTIVE, muat ulang situs dengan
   hard refresh (Ctrl+Shift+R di desktop) agar cache lama bersih.
3. **Jangan membuat database baru** dan jangan menghapus service
   `socialboost-db` — akun, tugas, saldo, dan riwayat yang sudah ada
   tersimpan di sana dan tetap dipakai. Server menjalankan migrasi
   idempoten saat startup (termasuk menambah kolom `support_email` bila
   belum ada) dan hanya mengisi katalog tugas awal bila tabel tugas kosong.
4. **Jangan mengubah** `DATABASE_URL`, `SESSION_SECRET`, dan `NODE_ENV`
   yang sudah terpasang. Mengganti `SESSION_SECRET` membuat hash kata sandi
   akun yang sudah terdaftar tidak terverifikasi lagi.
5. Setelah live, login dengan akun admin yang sudah ada. Email support
   dapat diisi di Panel Admin (pengaturan) dan akan tampil di halaman
   Dukungan, footer, dan halaman legal. Isi **Telegram dukungan resmi**
   sudah terisi secara bawaan dengan link resmi
   `https://t.me/socialboostind`, jadi tombol **Chat Telegram** langsung
   tampil di halaman Dukungan; admin bisa menggantinya kapan saja.
   Tiket pengguna dikelola di Panel Admin → Tiket Dukungan.

Bagian-bagian di bawah ini adalah panduan deployment dari nol dan batasan
layanan, untuk referensi bila suatu saat perlu membuat project baru.

## Yang sudah siap di dalam aplikasi

- Register/login berkatasandi (hash PBKDF2, kunci akun setelah 5× gagal),
  sesi kedaluwarsa 30 hari, akun suspended tidak bisa login dan sesinya
  dicabut dari backend.
- Tugas Instagram/TikTok/YouTube/Telegram: mulai → kirim bukti → Pending →
  Approved/Rejected oleh admin. Status Approved dan saldo hanya bisa diubah
  server/admin; pengguna tidak bisa memalsukan status atau mengubah saldo.
- Wallet (saldo, reward tertunda, total pendapatan, riwayat), withdraw
  Pending → Processing → Completed/Rejected dengan validasi saldo dan
  minimum yang diatur admin, refund otomatis bila ditolak.
- Referral: kode unik per pengguna, hubungan pengundang–pengguna baru
  tersimpan, bonus cair sekali setelah tugas pertama teman Approved.
  Link referral berbentuk `URL_PUBLIK/?ref=KODE`; membuka link itu
  mengarahkan ke halaman registrasi dengan kode terisi otomatis.
- Panel admin terlindungi role admin di backend (bukan hanya disembunyikan
  di UI): kelola tugas/reward, verifikasi bukti, withdraw, pengguna
  (role/suspend), transaksi, statistik, pengaturan, checklist kesiapan
  publik.
- Dukungan: pengguna login membuat tiket (judul, kategori, pesan), melihat
  daftar tiket berstatus Terbuka/Dijawab/Ditutup, membuka percakapan, dan
  membalas; admin melihat semua tiket, membalas, menutup, dan membuka
  kembali tiket. Tamu tetap bisa mengirim formulir satu arah (mis. reset
  kata sandi). Halaman Dukungan menautkan Panduan, Tanya Jawab (FAQ), dan
  Aturan, plus tombol Chat Telegram ke Telegram resmi SocialBoost yang
  link/username-nya diatur admin (kosong secara bawaan, tombol tersembunyi
  sampai diisi; hanya link t.me yang diterima server).
- Pengiklan (sistem pemesanan manual): pembeli memesan layanan Instagram,
  TikTok, YouTube, Telegram (link target + jumlah, harga otomatis per
  1.000), checkout, lalu membayar manual (DANA/OVO/GoPay/bank/QRIS)
  atau saldo pengiklan. Admin memverifikasi pembayaran, mengubah status
  pesanan (Menunggu Pembayaran, Menunggu Verifikasi, Pembayaran Berhasil,
  Sedang Diproses, Selesai, Gagal, Refund), refund manual, serta menambah/
  menghapus/mengatur harga layanan. Tabel `services`, `orders`,
  `order_payments`, `order_status_history` dibuat idempoten saat startup;
  kolom `provider_*` disiapkan untuk integrasi Provider API di masa depan.
- Light/dark mode tersimpan, tampilan mobile-first.

## Deployment ke Railway (tanpa kartu kredit) — disarankan

Fakta plan (dicek 2026-12-09 dari pengumuman resmi Railway
https://railway.com/changelog/2026-12-04-free-plan-5-dollars):

- Akun baru mulai dengan **trial $5 kredit selama 30 hari, tanpa kartu**.
- Setelah trial, **plan Free memberi $5 kredit pemakaian setiap bulan,
  tanpa kartu kredit** (naik dari $1 sejak Desember 2026). Kredit reset
  tiap siklus dan tidak menumpuk.
- Di plan Free, service **tidur saat idle** dan bangun pada request
  berikutnya (pengunjung pertama menunggu beberapa detik), batasnya
  1 project, maks. 3 service, 1 vCPU / 0,5 GB RAM per service, volume
  database 0,5 GB, dan **tidak bisa domain custom** (pakai subdomain
  gratis `*.up.railway.app`). Bila kredit $5 habis di tengah bulan,
  service berhenti sampai kredit berikutnya masuk.
- Untuk SocialBoost (1 service aplikasi + 1 Postgres, trafik awal kecil),
  kredit itu cukup untuk mulai. Upgrade ke Hobby ($5/bulan, perlu kartu)
  hanya bila butuh always-on atau domain custom.

Yang sudah disiapkan di repo:

- `railway.json` — config-as-code: builder `DOCKERFILE`, health check
  `/healthz`, restart `ON_FAILURE` maks. 10×. Railway membaca file ini
  otomatis dari root repo.
- `Dockerfile` — build client + server standalone dengan Bun, runtime
  image tanpa `node_modules` (bundle mandiri). Server membaca `PORT`
  dari Railway dan bind `0.0.0.0`. Bekerja dengan susunan folder normal
  maupun file rata di root hasil upload dari HP (folder disusun ulang di
  dalam build).
- `standalone/` — server production yang menjalankan action handler yang
  sama persis dengan artifact (`server/src/actions.ts`) di atas Postgres
  (`standalone/schema-pg.ts`), migrasi idempoten saat startup, seed
  katalog tugas sekali, rate limit, security header, pepper kata sandi
  dari `SESSION_SECRET`. Desain, fitur, dan struktur halaman tidak berubah.
- Link referral aktif otomatis: server membaca `RAILWAY_PUBLIC_DOMAIN`
  bawaan Railway (atau `PUBLIC_BASE_URL` untuk domain custom) dan mengisi
  URL publik hanya bila masih kosong, jadi pengaturan admin tidak tertimpa.
- Catatan: `railway.json` tidak bisa membuat service Postgres atau mengisi
  variabel — dua hal itu dilakukan sekali di dashboard (langkah 3–4 di
  bawah). Ini memang batasan config-as-code Railway, bukan kekurangan repo.

Langkah yang harus dilakukan pemilik akun:

1. Buat akun di **railway.com** — daftar pakai akun **GitHub** (paling
   gampang, sekaligus untuk menghubungkan repo). Tidak diminta kartu.
   Bila belum punya GitHub, buat dulu di github.com.
2. Push folder proyek ini ke repository GitHub (privat boleh).
   `.gitignore` sudah mengecualikan database lokal dan `.env`.
3. Di Railway: **New Project → Deploy from GitHub repo**, pilih repo
   SocialBoost. Railway membaca `railway.json` + `Dockerfile` dan mulai
   build. Deploy pertama mungkin gagal/healthcheck merah karena variabel
   belum diisi — itu normal, lanjut ke langkah 4–5 lalu redeploy.
4. Di project yang sama: **+ New → Database → PostgreSQL**. Railway
   membuat service bernama `Postgres` (jangan diganti namanya, atau
   sesuaikan reference di langkah 5).
5. Klik service aplikasi → tab **Variables** → tambahkan tiga variabel:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
     (ketik persis begitu; ini reference variable, bukan teks biasa —
     Railway menggantinya dengan connection string Postgres internal)
   - `SESSION_SECRET` = string acak minimal 32 karakter. Buat sendiri,
     misalnya dari password manager, atau jalankan `openssl rand -hex 32`.
     **Jangan diganti/dihapus setelah ada pengguna terdaftar** — hash kata
     sandi di-pepper dengan secret ini.
   - `NODE_ENV` = `production`
   Jangan mengisi `PORT` manual; Railway mengisinya otomatis. Menyimpan
   variabel memicu redeploy otomatis.
6. Klik service aplikasi → **Settings → Networking → Generate Domain**.
   Railway memberi subdomain gratis berbentuk
   `https://socialboost-xxxx.up.railway.app` (nama persisnya ditentukan
   Railway). HTTPS aktif otomatis. Redeploy sekali lagi bila perlu agar
   `RAILWAY_PUBLIC_DOMAIN` terbaca dan link referral aktif.
7. Buka URL itu dan **daftar pertama kali dengan akun sendiri** —
   pendaftar pertama menjadi admin. Lakukan sebelum membagikan link ke
   siapa pun.
8. Di Panel Admin: isi tautan tujuan (`targetUrl`) tugas yang aktif atau
   buat tugas asli, periksa minimum withdraw, isi **Metode Pembayaran**
   (nama pemilik + nomor DANA/GoPay/OVO/rekening bank, lalu aktifkan) agar
   nomor tujuan tampil otomatis saat pembeli checkout. QRIS sudah terisi
   gambar QRIS pemilik (ULTRAMANSHOP) dan aktif secara bawaan; admin bisa
   mengganti gambarnya atau menonaktifkannya di Metode Pembayaran.
   Pastikan link
   referral di halaman Referral sudah berbentuk URL publik.
9. Setiap `git push` ke branch utama akan auto-deploy ulang.

Batasan yang wajib diketahui sebelum mengundang pengguna:

- Kredit Free $5/bulan dipakai bersama oleh aplikasi **dan** Postgres.
  Pantau pemakaian di dashboard Railway (Usage); bila kredit habis,
  service berhenti sampai bulan berikutnya. Tidur-saat-idle membantu
  menghemat kredit untuk trafik kecil.
- Volume Postgres Free 0,5 GB dan tidak ada backup otomatis di plan Free.
  Ekspor/backup manual berkala sangat disarankan begitu ada saldo
  pengguna sungguhan.
- Filesystem Railway ephemeral; semua data persisten ada di Postgres,
  bukan di file lokal.
- `SESSION_SECRET` jangan diganti/dihapus setelah ada pengguna terdaftar.

## Deployment ke Render (free tier, perlu verifikasi kartu)

Perhatian: Render meminta **verifikasi kartu kredit** (otorisasi sementara
$1 USD, tidak ditagih) walaupun memakai free tier. Bila tidak punya kartu,
gunakan Railway di atas.

Yang sudah disiapkan di repo:

- `render.yaml` — Blueprint: web service Docker (plan free, region
  Singapore) + Postgres (plan free), `DATABASE_URL` terhubung otomatis
  dari database, `SESSION_SECRET` dibuat otomatis oleh Render,
  health check `/healthz`.
- `Dockerfile` — build client + server standalone dengan Bun, runtime
  image tanpa `node_modules` (bundle mandiri).
- `standalone/` — server production yang menjalankan action handler yang
  sama persis dengan artifact (`server/src/actions.ts`) di atas Postgres
  (`standalone/schema-pg.ts`, nama tabel/kolom identik), migrasi
  idempoten saat startup, seed katalog tugas sekali, rate limit,
  security header, dan pepper kata sandi dari `SESSION_SECRET`.
  Desain, fitur, dan struktur halaman tidak berubah.
- Link referral aktif otomatis: server membaca `RENDER_EXTERNAL_URL`
  bawaan Render (atau `PUBLIC_BASE_URL` untuk domain custom) dan mengisi
  URL publik hanya bila masih kosong, jadi pengaturan admin tidak tertimpa.

Langkah yang harus dilakukan pemilik akun:

1. Buat akun di render.com (bisa pakai akun GitHub) dan akun GitHub bila
   belum punya.
2. Push folder proyek ini ke repository GitHub (privat boleh).
   `.gitignore` sudah mengecualikan database lokal dan `.env`.
3. Di Render: **New → Blueprint**, hubungkan repository tersebut,
   Render membaca `render.yaml`, lalu **Apply**. Render membuat web
   service `socialboost` dan database `socialboost-db`, mengisi
   `DATABASE_URL`, dan membuat `SESSION_SECRET`.
4. Tunggu build + deploy selesai (beberapa menit). URL publik muncul di
   dashboard service, bentuknya `https://socialboost-xxxx.onrender.com`
   (nama persisnya ditentukan Render). HTTPS aktif otomatis.
5. Buka URL itu dan **daftar pertama kali dengan akun sendiri** —
   pendaftar pertama menjadi admin. Lakukan sebelum membagikan link ke
   siapa pun.
6. Di Panel Admin: isi tautan tujuan (`targetUrl`) tugas yang aktif atau
   buat tugas asli, periksa minimum withdraw, isi Metode Pembayaran
   (DANA/GoPay/OVO/Bank; QRIS ULTRAMANSHOP sudah aktif bawaan) agar nomor
   tujuan / gambar QRIS tampil otomatis saat checkout,
   dan pastikan link referral di halaman Referral sudah berbentuk URL
   publik.
7. Setiap `git push` ke branch utama akan auto-deploy ulang
   (`autoDeploy: true`).

Batasan free tier yang wajib diketahui sebelum mengundang pengguna:

- Web service free **tidur setelah 15 menit** tanpa pengunjung; pengunjung
  berikutnya menunggu ±1 menit sampai bangun. Kuota 750 jam instance/bulan.
- Postgres free **kedaluwarsa 30 hari** setelah dibuat (1 GB, tanpa
  backup), lalu ada masa tenggang 14 hari untuk upgrade sebelum data
  dihapus permanen. Sebelum hari ke-30: upgrade database di Render, atau
  ganti `DATABASE_URL` ke Postgres eksternal (mis. Neon free, tambahkan
  `?sslmode=require`). Saldo dan akun pengguna ada di database ini —
  jangan sampai terhapus.
- Filesystem Render ephemeral; semua data persisten ada di Postgres,
  bukan di file lokal.
- `SESSION_SECRET` jangan diganti/dihapus setelah ada pengguna terdaftar:
  hash kata sandi di-pepper dengan secret ini dan tidak akan terverifikasi
  lagi bila secret berubah.

Menjalankan di luar Railway/Render (opsional): `docker build -t socialboost .`
lalu `docker run -e PORT=3000 -e DATABASE_URL=postgres://… -e
SESSION_SECRET=… -p 3000:3000 socialboost`. Contoh env di `.env.example`.

## Langkah yang masih diperlukan untuk publik sungguhan

1. **Domain custom (opsional).** Subdomain gratis `*.up.railway.app`
   (Railway) atau `*.onrender.com` (Render) sudah cukup untuk mulai.
   Domain custom di Railway perlu plan berbayar; bila membeli domain,
   tambahkan di hosting, arahkan DNS sesuai petunjuknya, lalu set
   `PUBLIC_BASE_URL` ke domain tersebut.
2. **Database jangka panjang + backup.** Di Railway Free tidak ada backup
   otomatis (volume 0,5 GB); di Render Postgres free kedaluwarsa 30 hari.
   Backup manual berkala, dan upgrade/pindah sebelum data pengguna
   sungguhan menumpuk.
3. **Tautan tujuan tugas.** Isi `targetUrl` asli untuk setiap tugas aktif
   (saat ini tugas awal belum punya tautan tujuan) atau nonaktifkan tugas
   contoh dan buat tugas asli.
4. **Pembayaran.** Withdraw masih manual oleh admin. Untuk payout otomatis
   perlu payment gateway/payout API (mis. Xendit/Midtrans) + rekening bisnis
   dan dana float; sampai itu ada, kirim dana manual dulu baru tandai
   Completed.
5. **Email.** Perlu penyedia email (Resend/SMTP) untuk verifikasi email dan
   reset kata sandi mandiri — saat ini belum ada.
6. **Legal & operasional.** Halaman Syarat & Ketentuan dan Kebijakan
   Privasi sudah ada di aplikasi; kontak support resmi dapat diisi admin
   lewat pengaturan email support di Panel Admin.
7. **Keamanan production.** Rate limit dasar sudah ada di server
   standalone; tambahkan monitoring dan rotasi kredensial admin.

## Yang masih simulasi/manual

- Pembayaran withdraw: manual oleh admin, bukan transfer otomatis.
- Pesanan pengiklan: pembayaran dan pemrosesan manual oleh admin; belum
  ada Provider API, payment gateway, atau biaya provider otomatis.
- Verifikasi bukti tugas: manual oleh admin berdasarkan bukti teks
  (username/komentar), belum ada verifikasi otomatis ke platform media sosial.
- Tugas awal adalah katalog contoh generik tanpa tautan tujuan sampai admin
  mengisinya.
