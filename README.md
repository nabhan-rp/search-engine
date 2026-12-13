# vz.gay Search Engine

Mesin pencari web independen berbasis **Cloudflare Pages + Pages Functions**, **Brave Search Index**, dan **Cloudflare Workers AI** (*AI Overview* & *AI Mode* ala Google).

## Fitur Utama

- **🌐 Web Search (`GET /api/search?type=web`)** — Pencarian web 20 situs/halaman via Brave Search API lengkap dengan *spellcheck* ("Did you mean") dan *pagination*.
- **🖼️ Gambar, 📰 Berita, 🎬 Video, & 🛒 Belanja (`type=images|news|videos|shopping`)** — Galeri **200 gambar** sekaligus lengkap modal *Lightbox*, **50 berita** terkini dengan penanda *BREAKING*, **50 video** berdurasi, serta **20 produk** *marketplace* Indonesia & global per 1 kuota request.
- **🎵 Musik, 🗺️ Peta, & 📚 Ilmu (`type=music|maps|science` — 0 Kuota Brave)** — **50 lagu** + putar cuplikan audio 30 detik (Deezer Open API + fallback iTunes & MusicBrainz), **40 titik lokasi** peta interaktif (OpenStreetMap Nominatim + tautan Google Maps), serta ringkasan Wikipedia + **50 jurnal** riset akademik (Crossref Polite Pool + fallback Europe PMC & Wikipedia).
- **✨ AI Overview Otomatis (`POST /api/ai-overview`)** — Merangkum hasil halaman pertama menggunakan **Cloudflare Workers AI** (`@cf/meta/llama-3.1-8b-instruct-fast`) lengkap dengan sitasi sumber klik (`[1]`, `[2]`), cache edge 10 menit, tombol *Lanjut di AI Mode*, serta tombol **On/Off** di header.
- **✨ AI Mode (`POST /api/ai-mode`)** — Pengalaman tanya-jawab mendalam ala *Google AI Mode* berbasis `@cf/meta/llama-3.3-70b-instruct-fp8-fast` dengan **penghemat kuota pintar Brave Search**:
  - **Reuse Otomatis (0 Kuota Brave):** Berpindah dari tab *Web Search* ke *AI Mode* atau mengajukan pertanyaan lanjutan (*follow-up*) menggunakan konteks yang sudah ada tanpa memotong kuota Brave baru.
  - **Kutipan konteks & composer multiline:** Pilih teks dari jawaban AI untuk menyertakannya sebagai konteks pertanyaan lanjutan. Tekan **Enter** untuk mengirim atau **Shift+Enter** untuk membuat baris baru.
  - **⚡ Otomatis (Hemat):** Pertanyaan umum, coding, matematika, atau terjemahan dijawab langsung oleh kuota harian gratis **Workers AI** (10.000 Neurons/hari), dan hanya memanggil Brave Search (dengan cache edge 1 jam) saat butuh fakta/berita web terkini.
  - **🧠 Murni AI (0 Kuota Web) & 🌐 Web Live:** Kendali penuh di tangan pengguna.
- **👤 Akun VZ (opsional)** — Pencarian tetap publik. Pengguna yang masuk dapat menyinkronkan bahasa, filter konten, tema, dan riwayat percakapan AI yang bisa dicari, dibuka kembali, disematkan, diganti nama, atau dipulihkan dari tempat sampah selama 14 hari sebelum dihapus permanen.
- Pencarian Bahasa Indonesia menargetkan region Indonesia; Brave Search API tidak mendukung kode bahasa `id` untuk parameter filter bahasa.
- Jawaban AI mengikuti bahasa utama pertanyaan pengguna; preferensi bahasa antarmuka menjadi fallback jika bahasa pertanyaan tidak dapat dikenali.
- **🔍 OpenSearch (`/opensearch.xml`)** — Dapat ditambahkan langsung sebagai mesin telusur bawaan browser.

---

## Konfigurasi di Cloudflare Dashboard (`searchgay` Pages Project)

`wrangler.toml` menyimpan konfigurasi Pages dan binding yang dibutuhkan Functions. Sebelum deploy, ganti `database_id` contoh pada file itu dengan ID database D1 produksi. Nilai secret Brave tetap dikelola di Cloudflare Dashboard.

Buat database D1 dan terapkan migrasi:

```bash
npx wrangler d1 create searchgay-db
```

Salin ID D1 yang dibuat ke `database_id` dalam `wrangler.toml`, lalu terapkan migrasi:

```bash
npx wrangler d1 migrations apply searchgay-db --remote
```
Perintah ini juga menerapkan migrasi terbaru pada database yang sudah dibuat sebelumnya.

Binding `SEARCH_DB` dan Workers AI `AI` tercantum di file yang sama. Tidak dibutuhkan Workers Service Binding.

### Variables and Secrets (`Settings > Variables and Secrets`)

| Nama Variabel | Wajib? | Keterangan |
| :--- | :--- | :--- |
| `BRAVE_API_KEY` | **Wajib** | API Key Brave Web Search |
| `BRAVE_SPELLCHECK_API_KEY` | Opsional | API Key Brave Spellcheck |
| `WORKERS_AI_MODEL` | Opsional | Override model AI Overview (default: `@cf/meta/llama-3.1-8b-instruct-fast`) |
| `WORKERS_AI_CHAT_MODEL` | Opsional | Override model AI Mode (default: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`) |

Opsional, untuk menegaskan konfigurasi OIDC (default sudah disediakan):

| Nama Variabel | Nilai |
| :--- | :--- |
| `OIDC_ISSUER_URL` | `https://accounts.vz.gay` |
| `OIDC_CLIENT_ID` | `vzsearch` |
| `OIDC_REDIRECT_URI` | `https://search.vz.gay/auth/callback` |

### Integrasi Akun

Daftarkan public client `vzsearch` di registry OIDC repo `vzaccounts` sebelum login produksi diaktifkan:

- Issuer: `https://accounts.vz.gay`
- Redirect URI: `https://search.vz.gay/auth/callback`
- Post-logout redirect tidak diperlukan; sesi lokal search dihapus di `POST /api/auth/logout`.
- Scopes: `openid profile email`
- PKCE: wajib `S256`; client tidak memakai client secret.

Pages Functions menyimpan state/verifier login sementara, sesi aplikasi opaque, preferensi, dan thread AI di D1 `searchgay-db`. Cookie sesi bersifat `HttpOnly`, `Secure`, dan `SameSite=Lax`; token OIDC tidak disimpan di browser. Percakapan hanya dimuat untuk subject akun pemilik. Pengguna bisa tetap mencari tanpa membuat akun. Jika migrasi D1 atau registrasi client belum dilakukan, login dan penyimpanan akun belum aktif, tetapi endpoint pencarian publik tetap berjalan.

Deploy tetap menggunakan proyek Cloudflare Pages `searchgay` dan domain `search.vz.gay`; `searchgay.pages.dev` tetap dibatasi oleh middleware yang ada. Model AI yang digunakan tetap dua jalur saat ini: Overview Llama 3.1 8B dan AI Mode Llama 3.3 70B (fallback 8B internal). Tidak ada pemilih atau model tambahan.
