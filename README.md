# vz.gay Search Engine

Mesin pencari web independen berbasis **Cloudflare Pages + Pages Functions**, **Brave Search Index**, dan **Cloudflare Workers AI** (*AI Overview* & *AI Mode* ala Google).

## Fitur Utama

- **🌐 Web Search (`GET /api/search?type=web`)** — Pencarian web 20 situs/halaman via Brave Search API lengkap dengan *spellcheck* ("Did you mean") dan *pagination*.
- **🖼️ Gambar, 📰 Berita, 🎬 Video, & 🛒 Belanja (`type=images|news|videos|shopping`)** — Galeri **200 gambar** sekaligus lengkap modal *Lightbox*, **50 berita** terkini dengan penanda *BREAKING*, **50 video** berdurasi, serta **20 produk** *marketplace* Indonesia & global per 1 kuota request.
- **🎵 Musik, 🗺️ Peta, & 📚 Ilmu (`type=music|maps|science` — 0 Kuota Brave)** — **50 lagu** + putar cuplikan audio 30 detik (Deezer Open API + fallback iTunes & MusicBrainz), **40 titik lokasi** peta interaktif (OpenStreetMap Nominatim + tautan Google Maps), serta ringkasan Wikipedia + **50 jurnal** riset akademik (Crossref Polite Pool + fallback Europe PMC & Wikipedia).
- **✨ AI Overview Otomatis (`POST /api/ai-overview`)** — Merangkum hasil halaman pertama menggunakan **Cloudflare Workers AI** (`@cf/meta/llama-3.1-8b-instruct-fast`) lengkap dengan sitasi sumber klik (`[1]`, `[2]`), cache edge 10 menit, tombol *Lanjut di AI Mode*, serta tombol **On/Off** di header.
- **✨ AI Mode (`POST /api/ai-mode`)** — Pengalaman tanya-jawab mendalam ala *Google AI Mode* berbasis `@cf/meta/llama-3.3-70b-instruct-fp8-fast` dengan **penghemat kuota pintar Brave Search**:
  - **Reuse Otomatis (0 Kuota Brave):** Berpindah dari tab *Web Search* ke *AI Mode* atau mengajukan pertanyaan lanjutan (*follow-up*) menggunakan konteks yang sudah ada tanpa memotong kuota Brave baru.
  - **⚡ Otomatis (Hemat):** Pertanyaan umum, coding, matematika, atau terjemahan dijawab langsung oleh kuota harian gratis **Workers AI** (10.000 Neurons/hari), dan hanya memanggil Brave Search (dengan cache edge 1 jam) saat butuh fakta/berita web terkini.
  - **🧠 Murni AI (0 Kuota Web) & 🌐 Web Live:** Kendali penuh di tangan pengguna.
- **🔍 OpenSearch (`/opensearch.xml`)** — Dapat ditambahkan langsung sebagai mesin telusur bawaan browser.

---

## Konfigurasi di Cloudflare Dashboard (`searchgay` Pages Project)

> **Catatan penting:** Repositori ini sengaja tidak menyertakan `wrangler.toml` / `wrangler.jsonc` aktif agar pengaturan Environment Variables & Bindings di Dashboard Cloudflare Pages tidak terkunci/tertimpa saat auto-deploy dari GitHub.

Buka proyek Pages di **Cloudflare Dashboard &rarr; Compute (Workers & Pages) &rarr; Settings**:

### 1. Bindings (`Settings > Bindings`)
Tambahkan 1 binding **Workers AI** (cukup ini saja untuk menyalakan *AI Overview* sekaligus *AI Mode*, tanpa perlu membuat Worker terpisah atau mengatur RAG):
- **Type:** `Workers AI`
- **Variable name:** `AI`

### 2. Variables and Secrets (`Settings > Variables and Secrets`)

| Nama Variabel | Wajib? | Keterangan |
| :--- | :--- | :--- |
| `BRAVE_API_KEY` | **Wajib** | API Key Brave Web Search |
| `BRAVE_SPELLCHECK_API_KEY` | Opsional | API Key Brave Spellcheck |
| `WORKERS_AI_MODEL` | Opsional | Override model AI Overview (default: `@cf/meta/llama-3.1-8b-instruct-fast`) |
| `WORKERS_AI_CHAT_MODEL` | Opsional | Override model AI Mode (default: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`) |

Setelah menambahkan binding `AI` di Dashboard, lakukan **Retry deployment** satu kali pada tab **Deployments** agar binding langsung aktif.
