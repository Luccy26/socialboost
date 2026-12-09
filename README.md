# SocialBoost

SocialBoost adalah platform tugas media sosial untuk mendapatkan reward.
Pengguna dapat mengerjakan tugas Instagram, TikTok, YouTube, dan Telegram,
mengirim bukti untuk diverifikasi admin, mengumpulkan saldo di wallet,
mengundang teman melalui referral, dan mengajukan withdraw ke DANA, OVO,
GoPay, atau bank. Pengguna juga dapat beralih ke sisi **Pengiklan** dan
memesan layanan Instagram, TikTok, YouTube, dan Telegram secara manual:
pilih layanan, masukkan link target, tentukan jumlah, harga dihitung
otomatis, lalu checkout. Pembayaran manual (DANA/OVO/GoPay/bank/QRIS)
atau saldo pengiklan diverifikasi admin sebelum pesanan diproses, dengan
status Menunggu Pembayaran, Menunggu Verifikasi, Pembayaran Berhasil,
Sedang Diproses, Selesai, Gagal, dan Refund. Belum ada integrasi Provider
API; struktur database (`services`, `orders`, `order_payments`,
`order_status_history`, kolom `provider_*`) disiapkan agar integrasi itu
bisa ditambahkan nanti tanpa membangun ulang website. Halaman **Dukungan**
berisi tiket percakapan pengguna ↔ admin (judul, kategori, status Terbuka /
Dijawab / Ditutup, balasan dua arah), tautan Panduan, Tanya Jawab (FAQ),
dan Aturan, serta tombol **Chat Telegram** ke Telegram resmi SocialBoost
bila admin sudah mengisi link/username-nya di Panel Admin.

Paket kode ini disiapkan untuk repository GitHub **Luccy26/socialboost**
dan deployment ke **Railway**. Situs live saat ini:
https://socialboost-production-d7898755.up.railway.app/

## Isi paket

- `client/` — frontend React, termasuk seluruh halaman dan desain yang sudah ada.
- `server/` — action backend dan skema data yang dipakai aplikasi.
- `standalone/` — server production untuk Docker/Railway/Render dengan PostgreSQL.
- `drizzle/` — migrasi database yang sudah ada.
- `railway.json` — konfigurasi deployment Railway.
- `Dockerfile` — build production SocialBoost. Dockerfile ini bekerja dengan
  **dua susunan repository**: folder normal (`client/`, `server/`,
  `standalone/`, `drizzle/`) **dan** file rata di root (hasil upload satu-satu
  dari HP, tanpa folder). Saat build, folder yang belum ada disusun ulang
  otomatis dari file-file di root.
- `render.yaml` — konfigurasi alternatif Render, bila masih ingin digunakan.
- `.env.example` — contoh environment variables tanpa secret asli.
- `DEPLOYMENT.md` — panduan deployment dan batasan layanan secara lengkap.
- `.gitignore` dan `.dockerignore` — pengecualian file lokal, secret, database,
  dependency, dan hasil build.

Paket ini hanya berisi kode dan konfigurasi. Database lokal, akun, sesi,
kata sandi, secret, `node_modules`, hasil build, audit, dan file internal
tidak dimasukkan.

## Upload ke GitHub (termasuk dari HP)

Repository Luccy26/socialboost sudah memiliki workflow
`.github/workflows/unzip.yml`: upload file `socialboost-github-railway.zip`
(namanya harus persis itu) ke root repository dan commit — GitHub
mengekstraknya otomatis ke folder `client/`, `server/`, `standalone/`, dan
`drizzle/`, lalu Railway deploy ulang. Setelah commit, cek tab **Actions**
di GitHub: harus ada run workflow baru yang hijau dengan waktu sesuai
upload terakhir; bila tidak ada, ZIP belum terekstrak. Di Railway, pastikan
deployment ACTIVE waktunya sesuai upload terakhir. Build memverifikasi CSS
layout di dalam image dan gagal bila CSS tidak lengkap, jadi layout rusak
tidak bisa ter-deploy diam-diam. File rata lama di root (sisa upload
satu-satu dari HP) diabaikan build bila versi foldernya ada, jadi perbaikan
dari ZIP tidak tertimpa file lama. Cara manual di bawah ini hanya cadangan
bila workflow tidak ada.

1. Download dan ekstrak paket SocialBoost.
2. Buka repository **Luccy26/socialboost**.
3. Pilih **Add file → Upload files**.
4. Upload **seluruh isi hasil ekstrak** ke root repository, bukan folder
   pembungkusnya.
   - Dari komputer: folder `client`, `server`, `standalone`, dan `drizzle`
     ikut ter-upload sebagai folder.
   - Dari HP: file picker tidak bisa memilih folder, jadi upload semua file
     satu-satu sampai rata di root. Itu **tidak apa-apa** selama folder
     `client/`, `server/`, `standalone/`, dan `drizzle/` belum ada di repo —
     `Dockerfile` menyusun ulang folder-folder itu di dalam build. Bila
     foldernya sudah ada, versi folder yang dipakai dan file rata di root
     diabaikan; gunakan jalur ZIP + workflow di atas untuk memperbarui.
     Pastikan `Dockerfile` yang baru ini ikut ter-upload menimpa yang lama.
5. Bila bisa, sertakan juga file tersembunyi `.env.example`, `.gitignore`,
   dan `.dockerignore`. Bila file picker HP tidak menampilkannya, build tetap
   berjalan tanpanya.
6. Commit perubahan tersebut. Railway akan deploy ulang otomatis dari commit
   baru.

Bila menggunakan Git dari komputer:

```bash
git add .
git commit -m "Update SocialBoost"
git push
```

## Deploy ulang ke Railway (situs yang sudah live)

Situs live memakai project Railway yang sudah ada, dengan service aplikasi
**socialboost** dan database **socialboost-db**. Untuk memperbarui situs,
cukup upload kode baru ke GitHub seperti di atas; Railway membangun ulang dan
men-deploy ke domain yang sama:
https://socialboost-production-d7898755.up.railway.app/

Penting agar data yang sudah ada tidak hilang:

- **Jangan membuat database baru** dan jangan menghapus service
  `socialboost-db`. Akun, tugas, saldo, dan riwayat tersimpan di database itu
  dan tetap dipakai setelah deploy ulang.
- **Jangan mengubah** variabel `DATABASE_URL`, `SESSION_SECRET`, dan
  `NODE_ENV` yang sudah terpasang di service `socialboost`.
  `SESSION_SECRET` dipakai untuk melindungi hash kata sandi; menggantinya
  membuat akun yang sudah terdaftar tidak bisa login.
- Jangan mengisi `PORT` secara manual; Railway mengisinya otomatis.
- Server menjalankan migrasi secara idempoten saat startup (membuat tabel /
  kolom yang belum ada, misalnya `support_email`) dan hanya mengisi katalog
  tugas awal bila tabel tugas masih kosong, jadi deploy ulang tidak menimpa
  akun atau tugas yang sudah ada.

Setelah deploy ulang selesai (status Active / Deployment successful), buka
situsnya dan login dengan akun admin yang sudah ada. Di Panel Admin, email
support dapat diisi pada pengaturan; alamat itu tampil di halaman Dukungan,
footer, dan halaman legal setelah diisi. Isi juga **Telegram dukungan
resmi** sudah terisi secara bawaan dengan link resmi
`https://t.me/socialboostind`, jadi tombol **Chat Telegram** langsung tampil
di halaman Dukungan; admin bisa mengganti username/link-nya kapan saja.
Tiket pengguna dikelola di Panel Admin → Tiket Dukungan: buka tiket untuk
melihat percakapan, membalas, menutup, atau membuka kembali tiket. Untuk fitur Pengiklan, isi
**Metode Pembayaran** di Panel Admin (nama pemilik, nomor akun/HP/rekening,
nama bank untuk Bank, lalu aktifkan) agar nomor tujuan tampil otomatis saat
pembeli memilih DANA, GoPay, OVO, atau Bank saat checkout. QRIS sudah terisi
gambar QRIS pemilik (ULTRAMANSHOP) dan aktif secara bawaan — pembeli yang
memilih QRIS langsung melihat gambar QRIS, nama pemilik, dan total harga,
lalu tinggal scan dan kirim bukti pembayaran; admin bisa mengganti gambar
QRIS atau menonaktifkannya kapan saja di Metode Pembayaran. Atur layanan
serta harga per 1.000 tiap layanan bila perlu (Panel Admin → Layanan &
harga). Pesanan masuk dikelola di Panel Admin → Kelola pesanan.

Panduan deployment dari nol (project baru) ada di
[`DEPLOYMENT.md`](DEPLOYMENT.md).

## Catatan data

Verifikasi bukti tugas, pembayaran withdraw, pembayaran pesanan, dan isi
saldo pengiklan masih dilakukan manual oleh admin. Paket ini tidak
mengaktifkan pembayaran otomatis/payment gateway maupun Provider API.

## Menjalankan dengan Docker

Untuk host Docker lain, siapkan PostgreSQL lalu jalankan:

```bash
docker build -t socialboost .
docker run \
  -e PORT=3000 \
  -e DATABASE_URL='postgres://user:password@host:5432/socialboost' \
  -e SESSION_SECRET='ganti-dengan-string-acak-minimal-32-karakter' \
  -e NODE_ENV=production \
  -p 3000:3000 \
  socialboost
```

Jangan commit file `.env` asli atau connection string database ke GitHub.
Gunakan `.env.example` hanya sebagai contoh nama variabel.
