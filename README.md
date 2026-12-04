# vz.gay Search Engine

Mesin pencari web independen berbasis **Cloudflare Pages + Pages Functions**, **Brave Search Index**, **Cloudflare Workers AI** (*AI Overview*), dan **Cloudflare AI Search** (*RAG / pencarian indeks milik sendiri*).

## Fitur Utama

- **🌐 Web Search (`GET /api/search`)** — Pencarian web cepat via Brave Search API lengkap dengan *spellcheck* ("Did you mean") dan *pagination*.
- **✨ AI Overview Otomatis (`POST /api/ai-overview`)** — Merangkum hasil halaman pertama menggunakan **Cloudflare Workers AI** lengkap dengan sitasi sumber klik (`[1]`, `[2]`), cache edge 10 menit untuk menghemat kuota *neurons*, serta tombol **On/Off** di header.
- **🧠 Tab AI Search (`POST /api/ai-search`)** — Antarmuka khusus untuk mencari dan tanya-jawab multi-giliran (*RAG*) maupun *hybrid document search* pada instance **Cloudflare AI Search** milik sendiri (Website, R2 Bucket, atau D1).
- **🔍 OpenSearch (`/opensearch.xml`)** — Dapat ditambahkan langsung sebagai mesin telusur bawaan browser.

---

## Konfigurasi di Cloudflare Dashboard (Workers & Pages)

> **Catatan penting:** Repositori ini sengaja tidak menyertakan `wrangler.toml` / `wrangler.jsonc` aktif agar pengaturan Environment Variables & Bindings di Dashboard Cloudflare Pages tidak terkunci/tertimpa saat auto-deploy dari GitHub.

Buka proyek ini di **Cloudflare Dashboard &rarr; Compute (Workers & Pages) &rarr; Settings**:

### 1. Bindings (`Settings > Bindings` / `Functions`)
Tambahkan binding **Workers AI**:
- **Variable name:** `AI`

*(Opsional: jika menggunakan proyek dengan binding native AI Search, Anda juga dapat menambahkan binding `AI_SEARCH`.)*

### 2. Variables and Secrets (`Settings > Variables and Secrets`)

| Nama Variabel | Wajib? | Keterangan |
| :--- | :--- | :--- |
| `BRAVE_API_KEY` | **Wajib** | API Key Brave Web Search |
| `BRAVE_SPELLCHECK_API_KEY` | Opsional | API Key Brave Spellcheck |
| `AI_SEARCH_INSTANCE` | Wajib untuk tab AI Search | Nama instance di menu **AI > AI Search** (mis. `vz-docs` atau `marimenulis`) |
| `AI_SEARCH_INSTANCES` | Opsional | Daftar beberapa instance dipisahkan koma (mis. `marimenulis,vzsupport`) untuk memunculkan dropdown pemilih instance di UI |
| `WORKERS_AI_MODEL` | Opsional | Override model AI Overview (default: `@cf/meta/llama-3.1-8b-instruct-fast`, contoh lain: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`) |
| `AI_SEARCH_SYSTEM_PROMPT` | Opsional | Instruksi sistem tambahan untuk jawaban RAG pada tab AI Search |
| `AI_SEARCH_MAX_RESULTS` | Opsional | Jumlah potongan dokumen maksimum yang diambil (default: `6`) |

#### Alternatif Tanpa Binding (REST API Fallback)
Jika tidak memakai binding `AI`, Anda juga dapat mengatur:
- `CF_ACCOUNT_ID` — Account ID Cloudflare Anda
- `CF_API_TOKEN` (atau `CF_AI_TOKEN` / `CF_AI_SEARCH_TOKEN`) — API Token dengan izin *Workers AI: Read/Run* dan *AI Search: Run*

Setelah menambahkan binding atau variabel baru di Dashboard, lakukan **Redeploy** pada deployment terbaru agar perubahan aktif.
