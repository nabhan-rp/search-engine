const USER_AGENT = "VZSearch/1.3 (+https://search.vz.gay)";

const SHOPPING_SITES_QUERY =
  "(site:tokopedia.com OR site:shopee.co.id OR site:blibli.com OR site:lazada.co.id OR site:bukalapak.com OR site:amazon.com OR site:ebay.com)";

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") || "").trim();
  const type = normalizeSearchType(url.searchParams.get("type"));
  const page = Math.max(1, Math.min(10, parseInt(url.searchParams.get("page") || "1", 10)));

  if (!query) {
    return jsonResponse({ error: "Parameter pencarian 'q' kosong." }, 400);
  }

  // Kategori publik mandiri (0 Kuota Brave Search API!)
  if (type === "music") {
    return handleMusicSearch(query, page);
  }
  if (type === "maps") {
    return handleMapsSearch(query);
  }
  if (type === "science") {
    return handleScienceSearch(query, page);
  }

  // Kategori berbasis Brave Search Index (Web, Images, News, Videos, Shopping)
  if (!env.BRAVE_API_KEY) {
    return jsonResponse(
      { error: "BRAVE_API_KEY belum diatur di Environment Variables Cloudflare." },
      500
    );
  }

  if (type === "images") {
    return handleBraveImagesSearch(query, env.BRAVE_API_KEY);
  }
  if (type === "news") {
    return handleBraveNewsSearch(query, page, env.BRAVE_API_KEY);
  }
  if (type === "videos") {
    return handleBraveVideosSearch(query, page, env.BRAVE_API_KEY);
  }
  if (type === "shopping") {
    return handleBraveShoppingSearch(query, page, env.BRAVE_API_KEY);
  }

  return handleBraveWebSearch(query, page, env);
}

function normalizeSearchType(rawType) {
  const valid = new Set([
    "web",
    "images",
    "news",
    "videos",
    "shopping",
    "music",
    "maps",
    "science"
  ]);
  const clean = String(rawType || "web").toLowerCase().trim();
  return valid.has(clean) ? clean : "web";
}

// 1. WEB SEARCH (Brave /res/v1/web/search — 20 hasil/halaman)
async function handleBraveWebSearch(query, page, env) {
  const perPage = 20;
  const offset = page - 1;
  const braveUrl = new URL("https://api.search.brave.com/res/v1/web/search");
  braveUrl.searchParams.set("q", query);
  braveUrl.searchParams.set("count", String(perPage));
  braveUrl.searchParams.set("offset", String(offset));

  try {
    const webPromise = fetchBraveJson(braveUrl.toString(), env.BRAVE_API_KEY, 600);
    const spellcheckPromise =
      page === 1 && env.BRAVE_SPELLCHECK_API_KEY
        ? fetchSpellcheck(query, env.BRAVE_SPELLCHECK_API_KEY)
        : Promise.resolve({ suggestion: null });

    const [braveRes, spellData] = await Promise.all([webPromise, spellcheckPromise]);

    if (!braveRes.ok) {
      return jsonResponse(
        { error: `Brave API Error (${braveRes.status})`, detail: braveRes.errorText },
        braveRes.status
      );
    }

    const data = braveRes.data;
    const rawResults = data.web?.results || [];

    const webAltered = typeof data.query?.altered === "string" ? data.query.altered.trim() : "";
    const spellcheckSuggestion =
      spellData.suggestion ||
      (webAltered && webAltered.toLowerCase() !== query.toLowerCase() ? webAltered : null);

    const results = rawResults.map((item) => ({
      title: item.title || "",
      url: item.url || "",
      description: item.description || "",
      age: item.age || "",
      siteName: item.profile?.name || extractDomain(item.url),
      favicon: item.profile?.img || item.meta_url?.favicon || ""
    }));

    return jsonResponse(
      {
        type: "web",
        query,
        page,
        perPage,
        spellcheckSuggestion,
        hasMore: Boolean(data.query?.more_results_available),
        results
      },
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  } catch (err) {
    return jsonResponse(
      { error: "Gagal menghubungi server Brave Search.", detail: err.message },
      502
    );
  }
}

// 2. IMAGE SEARCH (Brave /res/v1/images/search — maksimal 200 gambar dalam 1 request, tanpa offset!)
async function handleBraveImagesSearch(query, apiKey) {
  const braveUrl = new URL("https://api.search.brave.com/res/v1/images/search");
  braveUrl.searchParams.set("q", query);
  braveUrl.searchParams.set("count", "200");
  braveUrl.searchParams.set("safesearch", "strict");

  try {
    const braveRes = await fetchBraveJson(braveUrl.toString(), apiKey, 1800);
    if (!braveRes.ok) {
      return jsonResponse(
        { error: `Brave Images API Error (${braveRes.status})`, detail: braveRes.errorText },
        braveRes.status
      );
    }

    const rawResults = braveRes.data.results || [];
    const results = rawResults
      .map((item) => ({
        title: item.title || "Gambar",
        pageUrl: item.url || "",
        imageUrl: item.properties?.url || item.thumbnail?.src || "",
        thumbnail: item.thumbnail?.src || item.properties?.placeholder || "",
        width: item.properties?.width || item.thumbnail?.width || null,
        height: item.properties?.height || item.thumbnail?.height || null,
        source: item.source || item.meta_url?.hostname || extractDomain(item.url || "")
      }))
      .filter((img) => img.thumbnail || img.imageUrl);

    return jsonResponse(
      {
        type: "images",
        query,
        page: 1,
        hasMore: false,
        results
      },
      200,
      { "Cache-Control": "public, max-age=900" }
    );
  } catch (err) {
    return jsonResponse({ error: "Gagal memuat pencarian gambar.", detail: err.message }, 502);
  }
}

// 3. NEWS SEARCH (Brave /res/v1/news/search — maksimal 50 berita per halaman)
async function handleBraveNewsSearch(query, page, apiKey) {
  const perPage = 50;
  const offset = Math.min(9, page - 1);
  const braveUrl = new URL("https://api.search.brave.com/res/v1/news/search");
  braveUrl.searchParams.set("q", query);
  braveUrl.searchParams.set("count", String(perPage));
  braveUrl.searchParams.set("offset", String(offset));

  try {
    const braveRes = await fetchBraveJson(braveUrl.toString(), apiKey, 600);
    if (!braveRes.ok) {
      return jsonResponse(
        { error: `Brave News API Error (${braveRes.status})`, detail: braveRes.errorText },
        braveRes.status
      );
    }

    const data = braveRes.data;
    const rawResults = data.results || [];
    const results = rawResults.map((item) => ({
      title: item.title || "",
      url: item.url || "",
      description: item.description || "",
      age: item.age || item.page_age || "",
      breaking: Boolean(item.breaking || item.is_news_breaking),
      source: item.meta_url?.netloc || item.meta_url?.hostname || extractDomain(item.url || ""),
      favicon: item.meta_url?.favicon || "",
      thumbnail: item.thumbnail?.src || ""
    }));

    const hasMore =
      (typeof data.query?.more_results_available === "boolean"
        ? data.query.more_results_available
        : rawResults.length >= 40) && offset < 9;

    return jsonResponse(
      {
        type: "news",
        query,
        page,
        perPage,
        hasMore,
        results
      },
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  } catch (err) {
    return jsonResponse({ error: "Gagal memuat pencarian berita.", detail: err.message }, 502);
  }
}

// 4. VIDEO SEARCH (Brave /res/v1/videos/search — maksimal 50 video per halaman)
async function handleBraveVideosSearch(query, page, apiKey) {
  const perPage = 50;
  const offset = Math.min(9, page - 1);
  const braveUrl = new URL("https://api.search.brave.com/res/v1/videos/search");
  braveUrl.searchParams.set("q", query);
  braveUrl.searchParams.set("count", String(perPage));
  braveUrl.searchParams.set("offset", String(offset));

  try {
    const braveRes = await fetchBraveJson(braveUrl.toString(), apiKey, 900);
    if (!braveRes.ok) {
      return jsonResponse(
        { error: `Brave Videos API Error (${braveRes.status})`, detail: braveRes.errorText },
        braveRes.status
      );
    }

    const data = braveRes.data;
    const rawResults = data.results || [];
    const results = rawResults.map((item) => ({
      title: item.title || "",
      url: item.url || "",
      description: item.description || "",
      age: item.age || item.page_age || "",
      thumbnail: item.thumbnail?.src || "",
      duration: item.video?.duration || "",
      views: item.video?.views ?? null,
      creator: item.video?.creator || "",
      publisher: item.video?.publisher || item.meta_url?.netloc || extractDomain(item.url || "")
    }));

    const hasMore =
      (typeof data.query?.more_results_available === "boolean"
        ? data.query.more_results_available
        : rawResults.length >= 40) && offset < 9;

    return jsonResponse(
      {
        type: "videos",
        query,
        page,
        perPage,
        hasMore,
        results
      },
      200,
      { "Cache-Control": "public, max-age=600" }
    );
  } catch (err) {
    return jsonResponse({ error: "Gagal memuat pencarian video.", detail: err.message }, 502);
  }
}

// 5. SHOPPING SEARCH (Marketplace Fokus Indonesia & Global via Brave Web Search — 20 produk/halaman)
async function handleBraveShoppingSearch(query, page, apiKey) {
  const perPage = 20;
  const offset = Math.min(9, page - 1);
  const shoppingQuery = `${query} ${SHOPPING_SITES_QUERY}`;

  const braveUrl = new URL("https://api.search.brave.com/res/v1/web/search");
  braveUrl.searchParams.set("q", shoppingQuery);
  braveUrl.searchParams.set("count", String(perPage));
  braveUrl.searchParams.set("offset", String(offset));

  try {
    const braveRes = await fetchBraveJson(braveUrl.toString(), apiKey, 1200);
    if (!braveRes.ok) {
      return jsonResponse(
        { error: `Shopping Search Error (${braveRes.status})`, detail: braveRes.errorText },
        braveRes.status
      );
    }

    const data = braveRes.data;
    const rawResults = data.web?.results || [];
    const results = rawResults.map((item) => {
      const domain = extractDomain(item.url || "");
      const priceMatch = String(item.description || item.title || "").match(
        /(Rp[\s.]?\d[\d.,]*|\$\s?\d[\d.,]*)/i
      );
      return {
        title: item.title || "",
        url: item.url || "",
        description: item.description || "",
        store: detectMarketplaceName(domain, item.profile?.name),
        domain,
        favicon: item.profile?.img || item.meta_url?.favicon || "",
        thumbnail: item.thumbnail?.src || "",
        priceHint: priceMatch ? priceMatch[1].trim() : "",
        rating: item.review?.rating || null
      };
    });

    return jsonResponse(
      {
        type: "shopping",
        query,
        page,
        perPage,
        hasMore: Boolean(data.query?.more_results_available),
        results
      },
      200,
      { "Cache-Control": "public, max-age=600" }
    );
  } catch (err) {
    return jsonResponse({ error: "Gagal memuat pencarian belanja.", detail: err.message }, 502);
  }
}

// 6. MUSIC SEARCH (iTunes Public API — 0 Kuota Brave, 60 lagu per halaman!)
async function handleMusicSearch(query, page) {
  const perPage = 60;
  const offset = (page - 1) * perPage;
  const itunesUrl = new URL("https://itunes.apple.com/search");
  itunesUrl.searchParams.set("term", query);
  itunesUrl.searchParams.set("media", "music");
  itunesUrl.searchParams.set("entity", "song");
  itunesUrl.searchParams.set("country", "ID");
  itunesUrl.searchParams.set("limit", String(perPage));
  itunesUrl.searchParams.set("offset", String(offset));

  try {
    const res = await fetch(itunesUrl.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT
      },
      cf: {
        cacheEverything: true,
        cacheTtl: 3600
      }
    });

    if (!res.ok) {
      return jsonResponse({ error: `Music API Error (${res.status})` }, 502);
    }

    const data = await res.json();
    const rawResults = Array.isArray(data.results) ? data.results : [];

    const results = rawResults.map((track) => ({
      title: track.trackName || "Tanpa Judul",
      artist: track.artistName || "Artis Tidak Diketahui",
      album: track.collectionName || "",
      artwork: (track.artworkUrl100 || "").replace("100x100bb", "300x300bb"),
      previewUrl: track.previewUrl || "",
      appleUrl: track.trackViewUrl || track.collectionViewUrl || "",
      genre: track.primaryGenreName || "",
      duration: formatDurationMs(track.trackTimeMillis),
      year: track.releaseDate ? String(track.releaseDate).slice(0, 4) : ""
    }));

    return jsonResponse(
      {
        type: "music",
        query,
        page,
        perPage,
        usedBraveQuota: false,
        hasMore: rawResults.length >= perPage,
        results
      },
      200,
      { "Cache-Control": "public, max-age=1800" }
    );
  } catch (err) {
    return jsonResponse({ error: "Gagal memuat pencarian musik.", detail: err.message }, 502);
  }
}

// 7. MAPS / LOKASI SEARCH (OpenStreetMap Nominatim — 0 Kuota Brave, maksimal 40 lokasi!)
async function handleMapsSearch(query) {
  const osmUrl = new URL("https://nominatim.openstreetmap.org/search");
  osmUrl.searchParams.set("q", query);
  osmUrl.searchParams.set("format", "jsonv2");
  osmUrl.searchParams.set("addressdetails", "1");
  osmUrl.searchParams.set("limit", "40");
  osmUrl.searchParams.set("accept-language", "id,en");

  try {
    const res = await fetch(osmUrl.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT
      },
      cf: {
        cacheEverything: true,
        cacheTtl: 86400
      }
    });

    if (!res.ok) {
      return jsonResponse({ error: `Maps API Error (${res.status})` }, 502);
    }

    const rawList = await res.json();
    const results = (Array.isArray(rawList) ? rawList : []).map((place) => {
      const lat = parseFloat(place.lat);
      const lon = parseFloat(place.lon);
      const bbox = Array.isArray(place.boundingbox)
        ? place.boundingbox.map((v) => parseFloat(v))
        : null;

      return {
        name: place.name || place.display_name?.split(",")[0] || query,
        displayName: place.display_name || "",
        category: [place.category, place.type].filter(Boolean).join(" • "),
        lat,
        lon,
        bbox,
        osmUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`,
        gmapsUrl: `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`
      };
    });

    return jsonResponse(
      {
        type: "maps",
        query,
        page: 1,
        usedBraveQuota: false,
        hasMore: false,
        results
      },
      200,
      { "Cache-Control": "public, max-age=3600" }
    );
  } catch (err) {
    return jsonResponse({ error: "Gagal memuat pencarian peta/lokasi.", detail: err.message }, 502);
  }
}

// 8. SCIENCE, JURNAL & ENSIKLOPEDIA (Wikipedia + OpenAlex — 0 Kuota Brave, 50 jurnal/halaman!)
async function handleScienceSearch(query, page) {
  const perPage = 50;
  const openAlexUrl = new URL("https://api.openalex.org/works");
  openAlexUrl.searchParams.set("search", query);
  openAlexUrl.searchParams.set("per-page", String(perPage));
  openAlexUrl.searchParams.set("page", String(page));

  try {
    const [wikiCard, worksRes] = await Promise.all([
      page === 1 ? fetchWikipediaSummary(query) : Promise.resolve(null),
      fetch(openAlexUrl.toString(), {
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT
        },
        cf: {
          cacheEverything: true,
          cacheTtl: 7200
        }
      })
    ]);

    if (!worksRes.ok) {
      return jsonResponse({ error: `Science API Error (${worksRes.status})` }, 502);
    }

    const worksData = await worksRes.json();
    const rawWorks = Array.isArray(worksData.results) ? worksData.results : [];

    const results = rawWorks.map((work) => {
      const authors = Array.isArray(work.authorships)
        ? work.authorships
            .slice(0, 4)
            .map((a) => a.author?.display_name)
            .filter(Boolean)
            .join(", ")
        : "";
      const venue =
        work.primary_location?.source?.display_name || work.type_crossref || "Publikasi Ilmiah";
      const primaryUrl =
        work.primary_location?.landing_page_url || work.doi || work.id || "";
      const pdfUrl = work.open_access?.oa_url || work.primary_location?.pdf_url || "";

      return {
        title: work.display_name || work.title || "Tanpa Judul",
        url: primaryUrl,
        pdfUrl,
        authors,
        year: work.publication_year || null,
        citedBy: work.cited_by_count ?? 0,
        venue,
        isOpenAccess: Boolean(work.open_access?.is_oa),
        snippet: reconstructAbstract(work.abstract_inverted_index)
      };
    });

    return jsonResponse(
      {
        type: "science",
        query,
        page,
        perPage,
        usedBraveQuota: false,
        wiki: wikiCard,
        hasMore: rawWorks.length >= perPage,
        results
      },
      200,
      { "Cache-Control": "public, max-age=1800" }
    );
  } catch (err) {
    return jsonResponse(
      { error: "Gagal memuat pencarian jurnal & ensiklopedia.", detail: err.message },
      502
    );
  }
}

async function fetchWikipediaSummary(query) {
  for (const lang of ["id", "en"]) {
    try {
      const searchUrl = new URL(`https://${lang}.wikipedia.org/w/api.php`);
      searchUrl.searchParams.set("action", "query");
      searchUrl.searchParams.set("list", "search");
      searchUrl.searchParams.set("srsearch", query);
      searchUrl.searchParams.set("srlimit", "1");
      searchUrl.searchParams.set("format", "json");

      const sRes = await fetch(searchUrl.toString(), {
        headers: { "User-Agent": USER_AGENT },
        cf: { cacheEverything: true, cacheTtl: 86400 }
      });
      if (!sRes.ok) continue;
      const sData = await sRes.json();
      const topTitle = sData?.query?.search?.[0]?.title;
      if (!topTitle) continue;

      const sumUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
        topTitle
      )}`;
      const sumRes = await fetch(sumUrl, {
        headers: { "User-Agent": USER_AGENT },
        cf: { cacheEverything: true, cacheTtl: 86400 }
      });
      if (!sumRes.ok) continue;
      const sumData = await sumRes.json();
      if (sumData.extract) {
        return {
          title: sumData.title,
          extract: sumData.extract,
          url:
            sumData.content_urls?.desktop?.page ||
            `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(topTitle)}`,
          thumbnail: sumData.thumbnail?.source || "",
          lang: lang.toUpperCase()
        };
      }
    } catch {
      // Lanjut ke bahasa berikutnya
    }
  }
  return null;
}

function reconstructAbstract(invertedIndex) {
  if (!invertedIndex || typeof invertedIndex !== "object") return "";
  const words = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === "number" && pos < 90) {
        words[pos] = word;
      }
    }
  }
  const text = words.filter(Boolean).join(" ").trim();
  return text.length > 360 ? `${text.slice(0, 360)}...` : text;
}

async function fetchBraveJson(targetUrl, apiKey, cacheTtl = 600) {
  const res = await fetch(targetUrl, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "Accept-Encoding": "gzip",
      "X-Subscription-Token": apiKey
    },
    cf: {
      cacheEverything: true,
      cacheTtl
    }
  });

  if (!res.ok) {
    const errorText = await res.text();
    return { ok: false, status: res.status, errorText };
  }

  const data = await res.json();
  return { ok: true, status: 200, data };
}

async function fetchSpellcheck(query, apiKey) {
  try {
    const spellUrl = new URL("https://api.search.brave.com/res/v1/spellcheck/search");
    spellUrl.searchParams.set("q", query);

    const res = await fetch(spellUrl.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip",
        "X-Subscription-Token": apiKey
      },
      cf: {
        cacheEverything: true,
        cacheTtl: 3600
      }
    });

    const data = await res.json();
    if (!res.ok) return { suggestion: null };

    const candidate =
      data.results?.[0]?.query ||
      data.results?.[0]?.text ||
      data.query?.altered ||
      data.altered ||
      null;

    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      if (trimmed && trimmed.toLowerCase() !== query.toLowerCase()) {
        return { suggestion: trimmed };
      }
    }
    return { suggestion: null };
  } catch {
    return { suggestion: null };
  }
}

function detectMarketplaceName(domain, fallbackName) {
  const d = String(domain || "").toLowerCase();
  if (d.includes("tokopedia")) return "Tokopedia";
  if (d.includes("shopee")) return "Shopee";
  if (d.includes("blibli")) return "Blibli";
  if (d.includes("lazada")) return "Lazada";
  if (d.includes("bukalapak")) return "Bukalapak";
  if (d.includes("amazon")) return "Amazon";
  if (d.includes("ebay")) return "eBay";
  return fallbackName || domain;
}

function formatDurationMs(ms) {
  if (typeof ms !== "number" || ms <= 0) return "";
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function extractDomain(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return rawUrl;
  }
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders
    }
  });
}
