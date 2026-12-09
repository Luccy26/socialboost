# SocialBoost

SocialBoost adalah platform tugas media sosial untuk mendapatkan reward.
Pengguna dapat mengerjakan tugas Instagram, TikTok, YouTube, dan Telegram,
mengirim bukti untuk diverifikasi admin, mengumpulkan saldo di wallet,
mengundang teman melalui referral, dan mengajukan withdraw ke DANA, OVO,
GoPay, atau bank.

Paket kode ini disiapkan untuk repository GitHub **Luccy26/socialboost**
dan deployment ke **Railway**. Belum ada URL publik SocialBoost sampai
deployment pertama selesai; URL akan ditentukan oleh Railway setelah domain
dibuat.

## Isi paket

- `client/` — frontend React, termasuk seluruh halaman dan desain yang sudah ada.
- `server/` — action backend dan skema data yang dipakai aplikasi.
- `standalone/` — server production untuk Docker/Railway/Render dengan PostgreSQL.
- `drizzle/` — migrasi database yang sudah ada.
- `railway.json` — konfigurasi deployment Railway.
- `Dockerfile` — build production SocialBoost.
- `render.yaml` — konfigurasi alternatif Render, bila masih ingin digunakan.
- `.env.example` — contoh environment variables tanpa secret asli.
- `DEPLOYMENT.md` — panduan deployment dan batasan layanan secara lengkap.
- `.gitignore` dan `.dockerignore` — pengecualian file lokal, secret, database,
  dependency, dan hasil build.

Paket ini hanya berisi kode dan konfigurasi. Database lokal, akun, sesi,
kata sandi, secret, `node_modules`, hasil build, audit, dan file internal
tidak dimasukkan.

## Upload ke GitHub

File ZIP harus diekstrak terlebih dahulu. Jangan upload file ZIP-nya langsung
ke repository karena GitHub tidak akan mengekstraknya dan Railway tidak dapat
membangun aplikasi dari ZIP tersebut.

1. Download dan ekstrak paket SocialBoost.
2. Buka repository **Luccy26/socialboost**.
3. Pilih **Add file → Upload files**, atau gunakan tautan
   **uploading an existing file** pada repository kosong.
4. Upload **seluruh isi hasil ekstrak** ke root repository, bukan folder
   pembungkusnya. Setelah selesai, `Dockerfile`, `railway.json`, `README.md`,
   serta folder `client`, `server`, `standalone`, dan `drizzle` harus berada
   langsung di root repository.
5. Pastikan file tersembunyi `.env.example`, `.gitignore`, dan
   `.dockerignore` ikut ter-upload.
6. Commit perubahan tersebut.

Bila menggunakan Git dari komputer:

```bash
git init
git add .
git commit -m "Initial SocialBoost deployment package"
git branch -M main
git remote add origin https://github.com/Luccy26/socialboost.git
git push -u origin main
```

## Deployment ke Railway

Panduan lengkap ada di [`DEPLOYMENT.md`](DEPLOYMENT.md). Ringkasnya:

1. Di Railway, buat project dari repository GitHub **Luccy26/socialboost**.
2. Tambahkan service **PostgreSQL** ke project yang sama.
3. Pada service aplikasi, isi environment variables berikut:

   ```text
   DATABASE_URL=${{Postgres.DATABASE_URL}}
   SESSION_SECRET=<string acak minimal 32 karakter>
   NODE_ENV=production
   ```

4. Jangan isi `PORT` secara manual; Railway mengisinya otomatis.
5. Buka **Settings → Networking → Generate Domain** pada service aplikasi.
6. Setelah deployment berhasil, buka URL yang diberikan Railway dan daftar
   pertama kali dengan akun pemilik. Pendaftar pertama menjadi admin.
7. Di Panel Admin, periksa tugas aktif, tautan tujuan, reward, dan minimum
   withdraw sebelum membagikan URL ke pengguna lain.

`SESSION_SECRET` jangan diganti atau dihapus setelah ada pengguna terdaftar,
karena secret tersebut dipakai untuk melindungi hash kata sandi.

## Catatan data awal

Deployment baru memakai database PostgreSQL baru. Server membuat tabel yang
diperlukan dan mengisi katalog tugas awal satu kali. Akun, saldo, riwayat,
dan perubahan tugas dari database lokal tidak ikut dipindahkan. Setelah
menjadi admin, isi atau sesuaikan tautan tujuan dan reward tugas melalui
Panel Admin.

Verifikasi bukti tugas dan pembayaran withdraw masih dilakukan manual oleh
admin. Paket ini tidak mengaktifkan pembayaran otomatis.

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
