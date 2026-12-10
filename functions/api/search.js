const USER_AGENT = "VZSearch/1.3 (+https://search.vz.gay; mailto:search@vz.gay)";

const SHOPPING_SITES_QUERY =
  "(site:tokopedia.com OR site:shopee.co.id OR site:blibli.com OR site:lazada.co.id OR site:bukalapak.com OR site:amazon.com OR site:ebay.com)";

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") || "").trim();
  const type = normalizeSearchType(url.searchParams.get("type"));
  const page = Math.max(1, Math.min(10, parseInt(url.searchParams.get("page") || "1", 10)));
  const settings = {
    safeSearch: normalizeSafeSearch(url.searchParams.get("safeSearch")),
    language: normalizeLanguage(url.searchParams.get("language"))
  };

  if (!query) {
    return jsonResponse({ error: "Parameter pencarian 'q' kosong." }, 400);
  }

  // Kategori publik mandiri (0 Kuota Brave Search API!)
  if (type === "music") {
    return handleMusicSearch(query, page);
  }
  if (type === "maps") {
    return handleMapsSearch(query, settings.language);
  }
  if (type === "science") {
    return handleScienceSearch(query, page, settings.language);
  }

  // Kategori berbasis Brave Search Index (Web, Images, News, Videos, Shopping)
  if (!env.BRAVE_API_KEY) {
    return jsonResponse(
      { error: "BRAVE_API_KEY belum diatur di Environment Variables Cloudflare." },
      500
    );
  }

  if (type === "images") {
    return handleBraveImagesSearch(query, env.BRAVE_API_KEY, settings);
  }
  if (type === "news") {
    return handleBraveNewsSearch(query, page, env.BRAVE_API_KEY, settings);
  }
  if (type === "videos") {
    return handleBraveVideosSearch(query, page, env.BRAVE_API_KEY, settings);
  }
  if (type === "shopping") {
    return handleBraveShoppingSearch(query, page, env.BRAVE_API_KEY, settings);
  }

  return handleBraveWebSearch(query, page, env, settings);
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

function normalizeSafeSearch(raw) {
  return ["off", "moderate", "strict"].includes(raw) ? raw : "strict";
}

function normalizeLanguage(raw) {
  return raw === "en" ? "en" : "id";
}

function applyBraveSettings(url, settings) {
  url.searchParams.set("safesearch", settings.safeSearch);
  url.searchParams.set("search_lang", settings.language);
}

// 1. WEB SEARCH (Brave /res/v1/web/search — 20 hasil/halaman)
async function handleBraveWebSearch(query, page, env, settings) {
  const perPage = 20;
  const offset = page - 1;
  const braveUrl = new URL("https://api.search.brave.com/res/v1/web/search");
  braveUrl.searchParams.set("q", query);
  braveUrl.searchParams.set("count", String(perPage));
  braveUrl.searchParams.set("offset", String(offset));
  applyBraveSettings(braveUrl, settings);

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
async function handleBraveImagesSearch(query, apiKey, settings) {
  const braveUrl = new URL("https://api.search.brave.com/res/v1/images/search");
  braveUrl.searchParams.set("q", query);
  braveUrl.searchParams.set("count", "200");
  applyBraveSettings(braveUrl, settings);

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
async function handleBraveNewsSearch(query, page, apiKey, settings) {
  const perPage = 50;
  const offset = Math.min(9, page - 1);
  const braveUrl = new URL("https://api.search.brave.com/res/v1/news/search");
  braveUrl.searchParams.set("q", query);
  braveUrl.searchParams.set("count", String(perPage));
  braveUrl.searchParams.set("offset", String(offset));
  applyBraveSettings(braveUrl, settings);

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
async function handleBraveVideosSearch(query, page, apiKey, settings) {
  const perPage = 50;
  const offset = Math.min(9, page - 1);
  const braveUrl = new URL("https://api.search.brave.com/res/v1/videos/search");
  braveUrl.searchParams.set("q", query);
  braveUrl.searchParams.set("count", String(perPage));
  braveUrl.searchParams.set("offset", String(offset));
  applyBraveSettings(braveUrl, settings);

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
async function handleBraveShoppingSearch(query, page, apiKey, settings) {
  const perPage = 20;
  const offset = Math.min(9, page - 1);
  const shoppingQuery = `${query} ${SHOPPING_SITES_QUERY}`;

  const braveUrl = new URL("https://api.search.brave.com/res/v1/web/search");
  braveUrl.searchParams.set("q", shoppingQuery);
  braveUrl.searchParams.set("count", String(perPage));
  braveUrl.searchParams.set("offset", String(offset));
  applyBraveSettings(braveUrl, settings);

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
      const store = detectMarketplaceName(domain, item.profile?.name);
      const rawDesc = String(item.description || "").trim();
      const description =
        !rawDesc || /we cannot provide a description for this page/i.test(rawDesc)
          ? `Lihat detail produk, foto, ulasan, dan harga terbaru di ${store}.`
          : rawDesc;
      const priceMatch = `${item.title || ""} ${description}`.match(
        /(Rp[\s.]?\d[\d.,]*|\$\s?\d[\d.,]*)/i
      );
      return {
        title: item.title || "",
        url: item.url || "",
        description,
        store,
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

// 6. MUSIC SEARCH (Deezer Public API utama + fallback iTunes & MusicBrainz — 0 Kuota Brave!)
async function handleMusicSearch(query, page) {
  const perPage = 50;
  const offset = (page - 1) * perPage;

  // Jalur 1: Deezer Public API (bebas limit IP Cloudflare, ada preview MP3 30 detik & cover HD)
  try {
    const deezerUrl = new URL("https://api.deezer.com/search");
    deezerUrl.searchParams.set("q", query);
    deezerUrl.searchParams.set("limit", String(perPage));
    deezerUrl.searchParams.set("index", String(offset));

    const res = await fetch(deezerUrl.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT
      },
      cf: {
        cacheEverything: true,
        cacheTtl: 3600
      }
    });

    if (res.ok) {
      const data = await res.json();
      if (!data?.error && Array.isArray(data?.data)) {
        const rawResults = data.data;
        const results = rawResults.map((track) => ({
          title: track.title || "Tanpa Judul",
          artist: track.artist?.name || "Artis Tidak Diketahui",
          album: track.album?.title || "",
          artwork: track.album?.cover_medium || track.album?.cover_big || track.album?.cover || "",
          previewUrl: track.preview || "",
          appleUrl: track.link || "",
          genre: "Deezer",
          duration: formatDurationSec(track.duration),
          year: ""
        }));

        return jsonResponse(
          {
            type: "music",
            provider: "deezer",
            query,
            page,
            perPage,
            usedBraveQuota: false,
            hasMore: Boolean(data.next) || rawResults.length >= perPage,
            results
          },
          200,
          { "Cache-Control": "public, max-age=1800" }
        );
      }
    }
  } catch {
    // Lanjut ke fallback iTunes / MusicBrainz
  }

  // Jalur 2: Fallback iTunes Public API
  try {
    const itunesUrl = new URL("https://itunes.apple.com/search");
    itunesUrl.searchParams.set("term", query);
    itunesUrl.searchParams.set("media", "music");
    itunesUrl.searchParams.set("entity", "song");
    itunesUrl.searchParams.set("country", "ID");
    itunesUrl.searchParams.set("limit", String(perPage));
    itunesUrl.searchParams.set("offset", String(offset));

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

    if (res.ok) {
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
          provider: "itunes",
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
    }
  } catch {
    // Lanjut ke fallback MusicBrainz
  }

  // Jalur 3: Fallback MusicBrainz Open Database
  try {
    const mbUrl = new URL("https://musicbrainz.org/ws/2/recording/");
    mbUrl.searchParams.set("query", query);
    mbUrl.searchParams.set("fmt", "json");
    mbUrl.searchParams.set("limit", "40");
    mbUrl.searchParams.set("offset", String(offset));

    const res = await fetch(mbUrl.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT
      },
      cf: {
        cacheEverything: true,
        cacheTtl: 3600
      }
    });

    if (res.ok) {
      const data = await res.json();
      const rawRecs = Array.isArray(data.recordings) ? data.recordings : [];
      const results = rawRecs.map((rec) => ({
        title: rec.title || "Tanpa Judul",
        artist:
          rec["artist-credit"]
            ?.map((c) => c.name || c.artist?.name)
            .filter(Boolean)
            .join(", ") || "Artis Tidak Diketahui",
        album: rec.releases?.[0]?.title || "",
        artwork: "",
        previewUrl: "",
        appleUrl: rec.id ? `https://musicbrainz.org/recording/${rec.id}` : "",
        genre: "MusicBrainz",
        duration: formatDurationMs(rec.length),
        year: rec["first-release-date"] ? String(rec["first-release-date"]).slice(0, 4) : ""
      }));

      return jsonResponse(
        {
          type: "music",
          provider: "musicbrainz",
          query,
          page,
          perPage: 40,
          usedBraveQuota: false,
          hasMore: rawRecs.length >= 40,
          results
        },
        200,
        { "Cache-Control": "public, max-age=1800" }
      );
    }
  } catch {
    // Abaikan jika semua gagal
  }

  return jsonResponse(
    {
      error:
        "Server katalog musik publik sedang sibuk sementara. Silakan coba lagi sebentar atau gunakan pintasan Spotify / YouTube Music di atas."
    },
    502
  );
}

// 7. MAPS / LOKASI SEARCH (OpenStreetMap Nominatim + fallback Photon fuzzy search — 0 Kuota Brave!)
async function handleMapsSearch(query, language) {
  let results = [];
  let provider = "nominatim";

  // Jalur 1: Nominatim OpenStreetMap (maksimal 40 titik lokasi)
  try {
    const osmUrl = new URL("https://nominatim.openstreetmap.org/search");
    osmUrl.searchParams.set("q", query);
    osmUrl.searchParams.set("format", "jsonv2");
    osmUrl.searchParams.set("addressdetails", "1");
    osmUrl.searchParams.set("limit", "40");
    osmUrl.searchParams.set("accept-language", language);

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

    if (res.ok) {
      const rawList = await res.json();
      results = (Array.isArray(rawList) ? rawList : []).map((place) => {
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
    }
  } catch {
    // Lanjut ke fallback Photon
  }

  // Jalur 2: Fallback Photon (Komoot OSM fuzzy geocoder — lebih toleran terhadap nama tempat lokal seperti "Mall Indramayu")
  if (results.length === 0) {
    try {
      const photonUrl = new URL("https://photon.komoot.io/api/");
      photonUrl.searchParams.set("q", query);
      photonUrl.searchParams.set("limit", "40");
      photonUrl.searchParams.set("lang", language);

      const pRes = await fetch(photonUrl.toString(), {
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT
        },
        cf: {
          cacheEverything: true,
          cacheTtl: 86400
        }
      });

      if (pRes.ok) {
        const pData = await pRes.json();
        const features = Array.isArray(pData?.features) ? pData.features : [];
        results = features
          .map((feat) => {
            const coords = feat?.geometry?.coordinates || [];
            const lon = Number(coords[0]);
            const lat = Number(coords[1]);
            if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
            const props = feat.properties || {};
            const name = props.name || props.street || props.city || query;
            const displayName = [
              props.name,
              props.street,
              props.district,
              props.city || props.county,
              props.state,
              props.country
            ]
              .filter(Boolean)
              .join(", ");
            const ext = Array.isArray(props.extent) && props.extent.length === 4 ? props.extent : null;
            // Photon extent: [westLon, northLat, eastLon, southLat] -> konversi ke [southLat, northLat, westLon, eastLon]
            const bbox = ext ? [ext[3], ext[1], ext[0], ext[2]] : null;

            return {
              name,
              displayName: displayName || name,
              category: [props.osm_key, props.osm_value].filter(Boolean).join(" • "),
              lat,
              lon,
              bbox,
              osmUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`,
              gmapsUrl: `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`
            };
          })
          .filter(Boolean);
        if (results.length > 0) provider = "photon";
      }
    } catch {
      // Abaikan jika fallback gagal
    }
  }

  return jsonResponse(
    {
      type: "maps",
      provider,
      query,
      page: 1,
      usedBraveQuota: false,
      hasMore: false,
      results
    },
    200,
    { "Cache-Control": "public, max-age=3600" }
  );
}

// 8. SCIENCE, JURNAL & ENSIKLOPEDIA (Wikipedia + Crossref Polite Pool + fallback Europe PMC — 0 Kuota Brave!)
async function handleScienceSearch(query, page, language) {
  const perPage = 50;
  const offset = (page - 1) * perPage;

  try {
    const [wikiCard, scholarly] = await Promise.all([
      page === 1 ? fetchWikipediaSummary(query, language) : Promise.resolve(null),
      fetchScholarlyWorks(query, perPage, offset, page)
    ]);

    let results = scholarly.results;
    let hasMore = scholarly.hasMore;

    // Jika penyedia jurnal tidak mengembalikan hasil, tetap tampilkan artikel Wikipedia agar tidak error
    if (results.length === 0 && page === 1) {
      results = await fetchWikipediaArticles(query, language);
      hasMore = false;
    }

    return jsonResponse(
      {
        type: "science",
        provider: scholarly.provider,
        query,
        page,
        perPage,
        usedBraveQuota: false,
        wiki: wikiCard,
        hasMore,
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

async function fetchScholarlyWorks(query, perPage, offset, page) {
  // Jalur 1: Crossref REST API (Polite Pool — 100% gratis tanpa API key, mencakup jurnal Indonesia/OJS & global!)
  try {
    const crossrefUrl = new URL("https://api.crossref.org/works");
    crossrefUrl.searchParams.set("query", query);
    crossrefUrl.searchParams.set("rows", String(perPage));
    crossrefUrl.searchParams.set("offset", String(offset));
    crossrefUrl.searchParams.set("mailto", "search@vz.gay");

    const res = await fetch(crossrefUrl.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT
      },
      cf: {
        cacheEverything: true,
        cacheTtl: 7200
      }
    });

    if (res.ok) {
      const data = await res.json();
      const rawItems = Array.isArray(data?.message?.items) ? data.message.items : [];
      const results = rawItems.map((item) => {
        const title = Array.isArray(item.title) ? item.title[0] : item.title || "Tanpa Judul";
        const authors = Array.isArray(item.author)
          ? item.author
              .slice(0, 4)
              .map((a) => [a.given, a.family].filter(Boolean).join(" ") || a.name)
              .filter(Boolean)
              .join(", ")
          : "";
        const venue =
          (Array.isArray(item["container-title"]) ? item["container-title"][0] : "") ||
          item.publisher ||
          item.type ||
          "Publikasi Ilmiah";
        const year =
          item.issued?.["date-parts"]?.[0]?.[0] ||
          item.published?.["date-parts"]?.[0]?.[0] ||
          item.created?.["date-parts"]?.[0]?.[0] ||
          null;
        const pdfLink = Array.isArray(item.link)
          ? item.link.find((l) => String(l["content-type"] || "").includes("pdf"))?.URL || ""
          : "";
        const primaryUrl = item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : "");

        return {
          title: cleanJatsText(title),
          url: primaryUrl,
          pdfUrl: pdfLink,
          authors,
          year,
          citedBy: typeof item["is-referenced-by-count"] === "number" ? item["is-referenced-by-count"] : 0,
          venue,
          isOpenAccess: Boolean(pdfLink),
          snippet: cleanJatsText(item.abstract || "").slice(0, 360)
        };
      });

      const totalResults = data?.message?.["total-results"] ?? 0;
      return {
        provider: "crossref",
        results,
        hasMore: offset + rawItems.length < totalResults && page < 10
      };
    }
  } catch {
    // Lanjut ke fallback Europe PMC
  }

  // Jalur 2: Fallback Europe PMC REST API (Gratis, tanpa API key)
  try {
    const epmcUrl = new URL("https://www.ebi.ac.uk/europepmc/webservices/rest/search");
    epmcUrl.searchParams.set("query", query);
    epmcUrl.searchParams.set("format", "json");
    epmcUrl.searchParams.set("resultType", "core");
    epmcUrl.searchParams.set("pageSize", String(perPage));
    epmcUrl.searchParams.set("page", String(page));

    const res = await fetch(epmcUrl.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT
      },
      cf: {
        cacheEverything: true,
        cacheTtl: 7200
      }
    });

    if (res.ok) {
      const data = await res.json();
      const rawItems = Array.isArray(data?.resultList?.result) ? data.resultList.result : [];
      const results = rawItems.map((item) => {
        const pdfUrl =
          item.fullTextUrlList?.fullTextUrl?.find((u) => u.documentStyle === "pdf")?.url || "";
        const primaryUrl =
          item.doi
            ? `https://doi.org/${item.doi}`
            : item.pmid
              ? `https://europepmc.org/article/MED/${item.pmid}`
              : item.id
                ? `https://europepmc.org/article/${item.source || "PPR"}/${item.id}`
                : "";

        return {
          title: cleanJatsText(item.title || "Tanpa Judul"),
          url: primaryUrl,
          pdfUrl,
          authors: item.authorString || "",
          year: item.pubYear ? parseInt(item.pubYear, 10) : null,
          citedBy: typeof item.citedByCount === "number" ? item.citedByCount : 0,
          venue: item.journalTitle || item.source || "Europe PMC",
          isOpenAccess: item.isOpenAccess === "Y",
          snippet: cleanJatsText(item.abstractText || "").slice(0, 360)
        };
      });

      return {
        provider: "europepmc",
        results,
        hasMore: rawItems.length >= perPage && page < 10
      };
    }
  } catch {
    // Abaikan jika fallback gagal
  }

  return { provider: "wikipedia", results: [], hasMore: false };
}

async function fetchWikipediaArticles(query, language) {
  const preferredLanguages = language === "en" ? ["en", "id"] : ["id", "en"];
  for (const lang of preferredLanguages) {
    try {
      const searchUrl = new URL(`https://${lang}.wikipedia.org/w/api.php`);
      searchUrl.searchParams.set("action", "query");
      searchUrl.searchParams.set("list", "search");
      searchUrl.searchParams.set("srsearch", query);
      searchUrl.searchParams.set("srlimit", "15");
      searchUrl.searchParams.set("format", "json");

      const res = await fetch(searchUrl.toString(), {
        headers: { "User-Agent": USER_AGENT },
        cf: { cacheEverything: true, cacheTtl: 86400 }
      });
      if (!res.ok) continue;
      const data = await res.json();
      const hits = data?.query?.search || [];
      if (hits.length > 0) {
        return hits.map((hit) => ({
          title: hit.title,
          url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(hit.title)}`,
          pdfUrl: "",
          authors: "Kontributor Wikipedia",
          year: hit.timestamp ? parseInt(String(hit.timestamp).slice(0, 4), 10) : null,
          citedBy: 0,
          venue: `Wikipedia (${lang.toUpperCase()})`,
          isOpenAccess: true,
          snippet: cleanJatsText(hit.snippet || "")
        }));
      }
    } catch {
      // Coba bahasa berikutnya
    }
  }
  return [];
}

function cleanJatsText(raw) {
  const decoded = String(raw || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");

  return decoded
    .replace(/<[^>]+>/g, " ")
    .replace(/^abstract[\s:.\-]*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchWikipediaSummary(query, language) {
  const preferredLanguages = language === "en" ? ["en", "id"] : ["id", "en"];
  for (const lang of preferredLanguages) {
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

function formatDurationSec(sec) {
  if (typeof sec !== "number" || sec <= 0) return "";
  const mins = Math.floor(sec / 60);
  const rem = String(Math.round(sec % 60)).padStart(2, "0");
  return `${mins}:${rem}`;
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
