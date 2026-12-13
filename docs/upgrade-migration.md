# Panduan upgrade dan migrasi

Panduan ini untuk maintainer yang meng-upgrade deployment Cloudflare Pages
`searchgay` (`search.vz.gay`) dan database D1-nya. Dokumen ini hanya untuk
maintainer; jangan menautkannya dari UI publik.

## Komponen deployment

- Cloudflare Pages project: `searchgay`
- Build output: root repository (`.`)
- Binding Workers AI: `AI`
- Binding D1: `SEARCH_DB`, database `searchgay-db`
- Migrasi awal: [`../migrations/0001_init.sql`](../migrations/0001_init.sql)
- Tempat sampah percakapan AI: [`../migrations/0002_ai_thread_recycle_bin.sql`](../migrations/0002_ai_thread_recycle_bin.sql)
- OIDC issuer: `https://accounts.vz.gay`
- Callback produksi: `https://search.vz.gay/auth/callback`

Jangan deploy konfigurasi `wrangler.toml` sebelum mengganti `database_id`
placeholder dengan ID D1 yang benar. Simpan backup produksi di lokasi privat,
bukan di repository.

## Upgrade aplikasi

1. Periksa perubahan kode, `wrangler.toml`, dan berkas baru di `migrations/`.
   Jangan mengubah migrasi yang sudah pernah diterapkan; buat migrasi bernomor
   berikutnya, misalnya `0002_add_preference.sql`.
2. Uji perubahan dan SQL terhadap database lokal/staging terlebih dahulu.
   Pastikan versi aplikasi lama dan baru dapat berjalan selama masa rollout
   ketika skema perlu kompatibel dengan keduanya.
3. Sebelum migrasi produksi, pastikan `database_id` menunjuk ke database yang
   benar dan buat backup D1 menggunakan prosedur backup Cloudflare organisasi.
   Jangan menyimpan dump atau kredensial dalam Git.
4. Periksa status migrasi:

   ```bash
   npx wrangler d1 migrations list searchgay-db --remote
   ```

5. Terapkan migrasi yang belum berjalan:

   ```bash
   npx wrangler d1 migrations apply searchgay-db --remote
   ```

6. Deploy aplikasi dari branch yang sudah ditinjau ke Pages project
   `searchgay`. Periksa deployment dan log Functions sebelum mengarahkan trafik
   produksi.
7. Verifikasi pencarian publik, login/logout, baca/tulis preferensi, serta
   pembuatan, pembukaan, pembaruan, dan penghapusan riwayat AI dengan akun uji.

Untuk database baru, buat database D1 terlebih dahulu, pasang ID-nya di
`wrangler.toml`, lalu jalankan langkah pemeriksaan dan penerapan migrasi di
atas. `0001_init.sql` membuat tabel otorisasi PKCE, sesi, preferensi, dan
riwayat AI. Migrasi berikutnya menambahkan tempat sampah percakapan AI dengan
masa pemulihan 14 hari. Terapkan semua migrasi pada database baru sebelum
mengaktifkan fitur akun.

## Binding dan konfigurasi akun

Di Pages project `searchgay`, pastikan binding berikut tersedia pada environment
produksi dan preview yang memang akan diuji:

- `AI`: Workers AI.
- `SEARCH_DB`: D1 `searchgay-db`.

Atur secret Brave di Cloudflare Variables and Secrets; jangan memasukkannya ke
`wrangler.toml`, dokumen ini, atau commit.

Daftarkan public OIDC client `vzsearch` pada issuer `accounts.vz.gay` dengan:

- Redirect URI: `https://search.vz.gay/auth/callback`
- Scopes: `openid profile email`
- PKCE: wajib `S256`
- Client authentication: public client tanpa client secret

Variabel OIDC di Pages bersifat opsional bila memakai default yang tercantum di
README. Jika override callback dipakai, origin dan path harus sama persis dengan
host deployment yang sedang diuji. Jangan memakai callback produksi untuk
preview deployment.

## Rollback dan pemulihan

- Rollback kode aplikasi tidak membatalkan migrasi D1 yang telah diterapkan.
  Pertahankan perubahan skema yang kompatibel ke belakang selama rollback masih
  mungkin dilakukan.
- Jangan menghapus tabel atau kolom produksi sebagai langkah rollback.
  Gunakan perbaikan maju (migrasi baru) kecuali pemulihan backup telah ditinjau
  dan disetujui.
- Jika migrasi gagal, hentikan rollout, simpan pesan error deployment, periksa
  status migrasi, lalu perbaiki penyebabnya sebelum mencoba lagi.
- Jika D1 belum tersedia, fitur pencarian publik tetap dapat dipakai; fitur
  akun dan penyimpanan riwayat tidak akan tersedia sampai binding serta
  migrasinya siap.

## Akses dokumen

Cloudflare Pages saat ini menerbitkan root repository sebagai output statis.
Karena itu middleware menolak `/docs` dan seluruh subpath-nya dengan HTTP 404.
Dokumen ini tetap tersimpan di repository untuk maintainer dan tidak ditautkan
ke antarmuka pencarian.
