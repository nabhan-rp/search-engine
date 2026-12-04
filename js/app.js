(() => {
  const htmlEl = document.documentElement;
  const themeToggleBtn = document.getElementById("themeToggle");
  const aiOverviewToggleBtn = document.getElementById("aiOverviewToggle");
  const searchForm = document.getElementById("searchForm");
  const searchInput = document.getElementById("searchInput");
  const brandHome = document.getElementById("brandHome");

  // Elemen Tab
  const tabWebBtn = document.getElementById("tabWebBtn");
  const tabAiBtn = document.getElementById("tabAiBtn");
  const webSearchView = document.getElementById("webSearchView");
  const aiModeView = document.getElementById("aiModeView");

  // Elemen Web Search + AI Overview
  const statusBar = document.getElementById("statusBar");
  const spellcheckBar = document.getElementById("spellcheckBar");
  const aiOverviewCard = document.getElementById("aiOverviewCard");
  const resultsContainer = document.getElementById("resultsContainer");
  const paginationEl = document.getElementById("pagination");

  // Elemen Google-style AI Mode
  const groundingAutoBtn = document.getElementById("groundingAutoBtn");
  const groundingWebBtn = document.getElementById("groundingWebBtn");
  const groundingPureAiBtn = document.getElementById("groundingPureAiBtn");
  const aiResetChatBtn = document.getElementById("aiResetChatBtn");
  const aiSearchStatus = document.getElementById("aiSearchStatus");
  const aiThreadContainer = document.getElementById("aiThreadContainer");
  const aiFollowupForm = document.getElementById("aiFollowupForm");
  const aiFollowupInput = document.getElementById("aiFollowupInput");

  // State Aplikasi
  let activeTab = "web"; // "web" | "ai"
  let activeGrounding = localStorage.getItem("vz-ai-grounding") || "auto"; // "auto" | "web" | "ai"
  let currentQuery = "";
  let currentPage = 1;
  let lastWebQuery = "";
  let lastWebResults = [];
  let aiOverviewEnabled = localStorage.getItem("vz-ai-overview") !== "off";

  let aiConfig = null;
  let aiConfigLoaded = false;
  let aiChatHistory = []; // [{ role: "user" | "assistant", content: string }]
  let aiSessionSources = []; // Sumber web terakhir dalam sesi percakapan AI Mode
  let aiTurns = []; // [{ question, answer, sources, followups, sourceOrigin, usedBraveQuota }]

  let webAbortController = null;
  let overviewAbortController = null;
  let aiModeAbortController = null;

  // 1. Kelola Tema (Dark / Light)
  const savedTheme = localStorage.getItem("vz-search-theme") || "dark";
  htmlEl.setAttribute("data-theme", savedTheme);

  themeToggleBtn.addEventListener("click", () => {
    const next = htmlEl.getAttribute("data-theme") === "dark" ? "light" : "dark";
    htmlEl.setAttribute("data-theme", next);
    localStorage.setItem("vz-search-theme", next);
  });

  // 2. Kelola Toggle AI Overview (Default: ON)
  function syncAiToggleUi() {
    aiOverviewToggleBtn.setAttribute("aria-pressed", aiOverviewEnabled ? "true" : "false");
  }
  syncAiToggleUi();

  aiOverviewToggleBtn.addEventListener("click", () => {
    aiOverviewEnabled = !aiOverviewEnabled;
    localStorage.setItem("vz-ai-overview", aiOverviewEnabled ? "on" : "off");
    syncAiToggleUi();

    if (!aiOverviewEnabled) {
      if (overviewAbortController) overviewAbortController.abort();
      aiOverviewCard.hidden = true;
      aiOverviewCard.innerHTML = "";
    } else if (activeTab === "web" && currentQuery && currentPage === 1 && lastWebResults.length > 0) {
      loadAiOverview(currentQuery, lastWebResults, false);
    }
  });

  // 3. Sanitasi Aman & Renderer Markdown Ringan
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeSnippet(rawHtml) {
    const textarea = document.createElement("textarea");
    textarea.innerHTML = rawHtml || "";
    const decoded = textarea.value;

    const div = document.createElement("div");
    div.textContent = decoded
      .replace(/<strong>/gi, "[[B_OPEN]]")
      .replace(/<\/strong>/gi, "[[B_CLOSE]]")
      .replace(/<[^>]+>/g, "");
    return div.innerHTML
      .replace(/\[\[B_OPEN\]\]/g, "<strong>")
      .replace(/\[\[B_CLOSE\]\]/g, "</strong>");
  }

  function formatInlineMarkdown(escapedLine, citationMode = "none", sources = []) {
    let out = escapedLine;
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    out = out.replace(/\[(\d{1,2})\]/g, (match, numStr) => {
      const idx = parseInt(numStr, 10);
      if (idx < 1 || idx > sources.length) return match;
      if (citationMode === "web") {
        return `<button type="button" class="ai-cite-btn" data-cite-index="${idx}" title="Lihat hasil #${idx}">[${idx}]</button>`;
      }
      const targetUrl = sources[idx - 1]?.url;
      if (targetUrl) {
        return `<a href="${escapeHtml(targetUrl)}" class="ai-cite-btn" target="_blank" rel="noopener noreferrer" title="${escapeHtml(sources[idx - 1].title || "")}">[${idx}]</a>`;
      }
      return `<span class="ai-cite-btn">[${idx}]</span>`;
    });
    return out;
  }

  function renderSafeMarkdown(rawText, citationMode = "none", sources = []) {
    if (!rawText) return "";
    const lines = String(rawText).replace(/\r\n/g, "\n").split("\n");
    const htmlParts = [];
    let inCodeBlock = false;
    let codeBuffer = [];
    let listType = null;

    const closeList = () => {
      if (listType) {
        htmlParts.push(`</${listType}>`);
        listType = null;
      }
    };

    for (const rawLine of lines) {
      if (rawLine.trim().startsWith("```")) {
        closeList();
        if (!inCodeBlock) {
          inCodeBlock = true;
          codeBuffer = [];
        } else {
          htmlParts.push(`<pre><code>${escapeHtml(codeBuffer.join("\n"))}</code></pre>`);
          inCodeBlock = false;
          codeBuffer = [];
        }
        continue;
      }

      if (inCodeBlock) {
        codeBuffer.push(rawLine);
        continue;
      }

      const trimmed = rawLine.trim();
      if (!trimmed) {
        closeList();
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        closeList();
        const tag = headingMatch[1].length <= 2 ? "h3" : "h4";
        htmlParts.push(
          `<${tag}>${formatInlineMarkdown(escapeHtml(headingMatch[2]), citationMode, sources)}</${tag}>`
        );
        continue;
      }

      const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        if (listType !== "ul") {
          closeList();
          listType = "ul";
          htmlParts.push("<ul>");
        }
        htmlParts.push(
          `<li>${formatInlineMarkdown(escapeHtml(ulMatch[1]), citationMode, sources)}</li>`
        );
        continue;
      }

      const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        if (listType !== "ol") {
          closeList();
          listType = "ol";
          htmlParts.push("<ol>");
        }
        htmlParts.push(
          `<li>${formatInlineMarkdown(escapeHtml(olMatch[1]), citationMode, sources)}</li>`
        );
        continue;
      }

      closeList();
      htmlParts.push(
        `<p>${formatInlineMarkdown(escapeHtml(trimmed), citationMode, sources)}</p>`
      );
    }

    closeList();
    if (inCodeBlock && codeBuffer.length > 0) {
      htmlParts.push(`<pre><code>${escapeHtml(codeBuffer.join("\n"))}</code></pre>`);
    }

    return htmlParts.join("");
  }

  // 4. Sinkronisasi UI Tab & Mode Hemat Kuota
  function updateTabUi() {
    const isAi = activeTab === "ai";
    tabWebBtn.classList.toggle("is-active", !isAi);
    tabWebBtn.setAttribute("aria-selected", String(!isAi));
    tabAiBtn.classList.toggle("is-active", isAi);
    tabAiBtn.setAttribute("aria-selected", String(isAi));

    webSearchView.hidden = isAi;
    aiModeView.hidden = !isAi;

    searchInput.placeholder = isAi
      ? "Tanya apa saja ke AI Mode..."
      : "Ketik kata kunci pencarian...";
  }

  function updateGroundingUi() {
    groundingAutoBtn.classList.toggle("is-active", activeGrounding === "auto");
    groundingWebBtn.classList.toggle("is-active", activeGrounding === "web");
    groundingPureAiBtn.classList.toggle("is-active", activeGrounding === "ai");
  }

  // 5. Pencarian Web + AI Overview Otomatis di Halaman 1
  async function runWebSearch(query, page = 1) {
    const cleanQuery = (query || "").trim();
    currentQuery = cleanQuery;
    currentPage = page;

    if (webAbortController) webAbortController.abort();
    if (overviewAbortController) overviewAbortController.abort();

    if (!cleanQuery) {
      document.body.classList.remove("has-results");
      document.title = "Search — vz.gay";
      searchInput.value = "";
      statusBar.hidden = true;
      spellcheckBar.hidden = true;
      spellcheckBar.innerHTML = "";
      aiOverviewCard.hidden = true;
      aiOverviewCard.innerHTML = "";
      resultsContainer.innerHTML = "";
      paginationEl.hidden = true;
      return;
    }

    document.body.classList.add("has-results");
    document.title = `${cleanQuery} — search.vz.gay`;
    searchInput.value = cleanQuery;

    statusBar.hidden = false;
    statusBar.textContent = `Mencari "${cleanQuery}"...`;
    spellcheckBar.hidden = true;
    spellcheckBar.innerHTML = "";
    aiOverviewCard.hidden = true;
    aiOverviewCard.innerHTML = "";
    resultsContainer.innerHTML = "";
    paginationEl.hidden = true;

    webAbortController = new AbortController();
    const startTime = performance.now();

    try {
      const res = await fetch(
        `/api/search?q=${encodeURIComponent(cleanQuery)}&page=${page}`,
        { signal: webAbortController.signal }
      );
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Terjadi kesalahan saat mengambil hasil.");
      }

      const suggestion = data.spellcheckSuggestion || data.suggestion || null;
      if (suggestion) {
        spellcheckBar.hidden = false;
        spellcheckBar.innerHTML = `Did you mean: <button type="button" class="spellcheck-link" id="spellcheckBtn"></button>`;
        const btn = document.getElementById("spellcheckBtn");
        btn.textContent = suggestion;
        btn.addEventListener("click", () => {
          navigate({ query: suggestion, page: 1, tab: "web" });
        });
      }

      const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
      const items = data.results || [];
      if (page === 1) {
        lastWebQuery = cleanQuery;
        lastWebResults = items;
      }

      if (items.length === 0) {
        statusBar.textContent = `Tidak ditemukan hasil untuk "${cleanQuery}" (${elapsed} detik).`;
        return;
      }

      statusBar.textContent = `Menampilkan ${items.length} hasil teratas (Halaman ${page}) dalam ${elapsed} detik`;

      const perPage = data.perPage || 20;
      resultsContainer.innerHTML = items
        .map((item, idx) => {
          const rankNum = (page - 1) * perPage + idx + 1;
          const safeUrl = escapeHtml(item.url);
          const safeTitle = escapeHtml(item.title);
          const safeSite = escapeHtml(item.siteName);
          const faviconHtml = item.favicon
            ? `<img src="${escapeHtml(item.favicon)}" alt="" class="result-favicon" loading="lazy" onerror="this.style.display='none'">`
            : "";
          const ageHtml = item.age ? `<span>&bull; ${escapeHtml(item.age)}</span>` : "";

          return `
            <article class="result-card" id="web-result-${idx + 1}">
              <div class="result-meta">
                <span class="result-rank">#${rankNum}</span>
                ${faviconHtml}
                <span class="result-url">${safeSite} — ${safeUrl}</span>
                ${ageHtml}
              </div>
              <a href="${safeUrl}" class="result-title" target="_blank" rel="noopener noreferrer">
                ${safeTitle}
              </a>
              <p class="result-snippet">${sanitizeSnippet(item.description)}</p>
            </article>
          `;
        })
        .join("");

      renderPagination(cleanQuery, page, data.hasMore);

      if (page === 1 && aiOverviewEnabled) {
        loadAiOverview(cleanQuery, items, false);
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      statusBar.hidden = true;
      spellcheckBar.hidden = true;
      spellcheckBar.innerHTML = "";
      resultsContainer.innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    }
  }

  async function loadAiOverview(query, webItems, regenerate = false) {
    if (overviewAbortController) overviewAbortController.abort();
    overviewAbortController = new AbortController();

    aiOverviewCard.hidden = false;
    aiOverviewCard.innerHTML = `
      <div class="ai-overview-header">
        <div class="ai-overview-title">
          <span>✨ AI Overview</span>
          <span class="ai-badge">Llama 8B Fast</span>
        </div>
      </div>
      <div class="ai-shimmer-lines" aria-label="Menyusun ringkasan AI...">
        <div class="ai-shimmer-line w-90"></div>
        <div class="ai-shimmer-line w-75"></div>
        <div class="ai-shimmer-line w-60"></div>
      </div>
    `;

    try {
      const topSources = webItems.slice(0, 6);
      const res = await fetch("/api/ai-overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          sources: topSources,
          regenerate
        }),
        signal: overviewAbortController.signal
      });

      const data = await res.json();

      if (data.configured === false) {
        aiOverviewCard.innerHTML = `
          <div class="ai-overview-header">
            <div class="ai-overview-title">
              <span>✨ AI Overview</span>
              <span class="ai-badge">Belum Aktif</span>
            </div>
            <div class="ai-overview-actions">
              <button type="button" class="ai-mini-btn" id="hideOverviewHintBtn">Matikan</button>
            </div>
          </div>
          <p class="ai-setup-hint">${escapeHtml(data.message)}</p>
        `;
        document.getElementById("hideOverviewHintBtn")?.addEventListener("click", () => {
          aiOverviewToggleBtn.click();
        });
        return;
      }

      if (!res.ok || !data.answer) {
        throw new Error(data.error || "Ringkasan AI tidak tersedia saat ini.");
      }

      const sources = Array.isArray(data.sources) ? data.sources : topSources;
      const formattedHtml = renderSafeMarkdown(data.answer, "web", sources);
      const modelBadge = data.cached ? "Llama 8B • Cached" : "Llama 8B Fast";

      const chipsHtml = sources
        .map(
          (src, idx) => `
          <a
            href="${escapeHtml(src.url)}"
            class="ai-source-chip"
            target="_blank"
            rel="noopener noreferrer"
            title="${escapeHtml(src.title)}"
          >
            <span class="ai-source-num">[${idx + 1}]</span>
            <span class="ai-source-label">${escapeHtml(src.siteName || src.title)}</span>
          </a>
        `
        )
        .join("");

      aiOverviewCard.innerHTML = `
        <div class="ai-overview-header">
          <div class="ai-overview-title">
            <span>✨ AI Overview</span>
            <span class="ai-badge">${escapeHtml(modelBadge)}</span>
          </div>
          <div class="ai-overview-actions">
            <button type="button" class="ai-mini-btn" id="copyOverviewBtn">Salin</button>
            <button type="button" class="ai-mini-btn" id="regenOverviewBtn">Ulangi</button>
            <button type="button" class="ai-mini-btn" id="disableOverviewBtn" title="Nonaktifkan AI Overview">Off</button>
          </div>
        </div>
        <div class="ai-markdown" id="aiOverviewBody">${formattedHtml}</div>
        ${chipsHtml ? `<div class="ai-sources-strip">${chipsHtml}</div>` : ""}
        <form class="ai-overview-followup" id="overviewFollowupForm">
          <input
            type="text"
            id="overviewFollowupInput"
            class="ai-overview-followup-input"
            placeholder="Tanya lebih lanjut (otomatis beralih ke model cerdas 70B)..."
            autocomplete="off"
          />
          <button type="submit" class="ai-overview-followup-btn">
            ✨ Tanya 70B &rarr;
          </button>
        </form>
      `;

      document.getElementById("copyOverviewBtn")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        try {
          await navigator.clipboard.writeText(data.answer);
          btn.textContent = "Tersalin!";
          setTimeout(() => {
            btn.textContent = "Salin";
          }, 1500);
        } catch {
          btn.textContent = "Gagal";
        }
      });

      document.getElementById("regenOverviewBtn")?.addEventListener("click", () => {
        loadAiOverview(query, webItems, true);
      });

      document.getElementById("disableOverviewBtn")?.addEventListener("click", () => {
        aiOverviewToggleBtn.click();
      });

      document.getElementById("overviewFollowupForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const followupText = document.getElementById("overviewFollowupInput")?.value.trim() || "";
        if (!followupText) {
          navigate({ query, page: 1, tab: "ai" });
          return;
        }
        handoffOverviewTo70B(query, data.answer, sources, followupText);
      });

      aiOverviewCard.querySelectorAll("[data-cite-index]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = btn.getAttribute("data-cite-index");
          const targetCard = document.getElementById(`web-result-${idx}`);
          if (targetCard) {
            targetCard.scrollIntoView({ behavior: "smooth", block: "center" });
            targetCard.classList.add("is-highlighted");
            setTimeout(() => targetCard.classList.remove("is-highlighted"), 1800);
          }
        });
      });
    } catch (err) {
      if (err.name === "AbortError") return;
      aiOverviewCard.innerHTML = `
        <div class="ai-overview-header">
          <div class="ai-overview-title">
            <span>✨ AI Overview</span>
            <span class="ai-badge">Gangguan</span>
          </div>
          <div class="ai-overview-actions">
            <button type="button" class="ai-mini-btn" id="retryOverviewBtn">Coba Lagi</button>
          </div>
        </div>
        <p class="ai-setup-hint">${escapeHtml(err.message)}</p>
      `;
      document.getElementById("retryOverviewBtn")?.addEventListener("click", () => {
        loadAiOverview(query, webItems, true);
      });
    }
  }

  // 6. Google-style AI Mode (Hemat Kuota Brave + Workers AI)
  async function ensureAiModeConfig() {
    if (aiConfigLoaded) return aiConfig;
    try {
      const res = await fetch("/api/ai-mode?action=config");
      if (res.ok) {
        aiConfig = await res.json();
        aiConfigLoaded = true;
      }
    } catch {
      aiConfig = null;
    }
    return aiConfig;
  }

  function renderAiEmptyState(customMessage = "") {
    aiFollowupForm.hidden = true;
    aiResetChatBtn.hidden = true;
    aiSearchStatus.hidden = true;

    const notConfigured = aiConfigLoaded && aiConfig && !aiConfig.configured;

    if (notConfigured) {
      aiThreadContainer.innerHTML = `
        <div class="ai-empty-state">
          <h2>⚙️ Aktifkan Binding Workers AI</h2>
          <p>${escapeHtml(
            customMessage ||
              "Tambahkan 1 binding Workers AI di proyek Cloudflare Pages Anda untuk mengaktifkan AI Overview & AI Mode."
          )}</p>
          <ol class="ai-setup-steps">
            <li>Buka proyek Pages ini di <strong>Cloudflare Dashboard &rarr; Settings &rarr; Bindings</strong>.</li>
            <li>Klik <strong>+ Add &rarr; Workers AI</strong>, isi <strong>Variable name</strong> dengan <code>AI</code>, lalu <strong>Save</strong>.</li>
            <li>Buka tab <strong>Deployments &rarr; Retry deployment</strong> agar langsung aktif.</li>
          </ol>
        </div>
      `;
      return;
    }

    aiThreadContainer.innerHTML = `
      <div class="ai-empty-state">
        <h2>✨ AI Mode (Hemat Kuota Web)</h2>
        <p>
          Tanyakan topik mendalam, perbandingan, coding, atau rangkuman web seperti <strong>Google AI Mode</strong>.
          Pada mode <strong>⚡ Otomatis (Hemat)</strong>, pertanyaan umum &amp; tindak lanjut memakai kuota harian gratis
          <strong>Cloudflare Workers AI</strong> tanpa memotong kuota Brave Search API Anda.
        </p>
      </div>
    `;
  }

  function resetAiConversation(renderEmpty = true) {
    if (aiModeAbortController) aiModeAbortController.abort();
    aiChatHistory = [];
    aiSessionSources = [];
    aiTurns = [];
    aiResetChatBtn.hidden = true;
    aiFollowupForm.hidden = true;
    aiSearchStatus.hidden = true;
    if (renderEmpty) {
      renderAiEmptyState();
    }
  }

  function handoffOverviewTo70B(initialQuery, overviewAnswer, overviewSources, followupQuestion) {
    activeTab = "ai";
    currentQuery = initialQuery;

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("q", initialQuery);
    nextUrl.searchParams.set("tab", "ai");
    nextUrl.searchParams.delete("page");
    history.pushState({}, "", nextUrl);

    updateTabUi();
    updateGroundingUi();
    window.scrollTo({ top: 0, behavior: "smooth" });

    // Bawa langsung ringkasan 8B sebagai konteks awal tanpa memanggil ulang model 8B maupun Brave!
    aiSessionSources = Array.isArray(overviewSources) ? overviewSources : [];
    aiChatHistory = [
      { role: "user", content: initialQuery },
      { role: "assistant", content: overviewAnswer }
    ];
    aiTurns = [
      {
        question: initialQuery,
        answer: overviewAnswer,
        sources: aiSessionSources,
        followups: [],
        sourceOrigin: "overview_8b",
        usedBraveQuota: false,
        elapsed: "0.00"
      }
    ];
    renderAiTurns();

    // Pertanyaan lanjutan langsung dieksekusi dengan model cerdas Llama 3.3 70B
    runAiMode(followupQuestion, { isFollowup: true });
  }

  async function runAiMode(queryText, { isFollowup = false, forceGrounding = null } = {}) {
    const cleanQuery = (queryText || "").trim();
    await ensureAiModeConfig();

    if (!cleanQuery) {
      if (!isFollowup) {
        currentQuery = "";
        searchInput.value = "";
        document.body.classList.remove("has-results");
        document.title = "AI Mode — vz.gay";
        resetAiConversation(true);
      }
      return;
    }

    document.body.classList.add("has-results");
    if (!isFollowup) {
      currentQuery = cleanQuery;
      searchInput.value = cleanQuery;
      document.title = `${cleanQuery} — AI Mode — search.vz.gay`;
      aiChatHistory = [];
      aiSessionSources = [];
      aiTurns = [];
    }

    if (aiModeAbortController) aiModeAbortController.abort();
    aiModeAbortController = new AbortController();

    const effectiveGrounding = forceGrounding || activeGrounding;
    const nextMessages = [...aiChatHistory, { role: "user", content: cleanQuery }];

    // Cek apakah bisa reuse hasil pencarian dari tab Web Search (0 kuota Brave!)
    const canReuseFromWebTab =
      !isFollowup &&
      forceGrounding !== "web" &&
      effectiveGrounding !== "ai" &&
      lastWebResults.length > 0 &&
      lastWebQuery.toLowerCase() === cleanQuery.toLowerCase();

    const payloadSources = canReuseFromWebTab
      ? lastWebResults.slice(0, 6)
      : isFollowup
        ? aiSessionSources
        : [];

    aiSearchStatus.hidden = false;
    aiSearchStatus.textContent = `Menyusun jawaban AI Mode untuk "${cleanQuery}"...`;

    const loadingId = `ai-turn-loading-${Date.now()}`;
    const loadingHtml = `
      <article class="ai-turn-card" id="${loadingId}">
        <div class="ai-turn-header">
          <div class="ai-turn-question">💬 ${escapeHtml(cleanQuery)}</div>
        </div>
        <div class="ai-shimmer-lines">
          <div class="ai-shimmer-line w-90"></div>
          <div class="ai-shimmer-line w-75"></div>
          <div class="ai-shimmer-line w-60"></div>
        </div>
      </article>
    `;

    if (isFollowup && aiTurns.length > 0) {
      aiThreadContainer.insertAdjacentHTML("beforeend", loadingHtml);
    } else {
      aiThreadContainer.innerHTML = loadingHtml;
    }

    const startTime = performance.now();

    try {
      const res = await fetch("/api/ai-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: cleanQuery,
          messages: nextMessages,
          grounding: effectiveGrounding,
          sources: payloadSources,
          reusedFromWebTab: canReuseFromWebTab,
          isFollowup
        }),
        signal: aiModeAbortController.signal
      });

      const data = await res.json();
      document.getElementById(loadingId)?.remove();

      if (data.configured === false) {
        aiConfig = { ...(aiConfig || {}), configured: false, message: data.message };
        aiConfigLoaded = true;
        renderAiEmptyState(data.message);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || "Gagal memproses jawaban di AI Mode.");
      }

      const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
      const sources = Array.isArray(data.sources) ? data.sources : [];
      const answer = typeof data.answer === "string" ? data.answer : "";
      const followups = Array.isArray(data.followups) ? data.followups : [];

      if (sources.length > 0) {
        aiSessionSources = sources;
      }

      aiChatHistory = [
        ...nextMessages,
        ...(answer ? [{ role: "assistant", content: answer }] : [])
      ];

      aiTurns.push({
        question: cleanQuery,
        answer,
        sources,
        followups,
        sourceOrigin: data.sourceOrigin || "pure_ai",
        usedBraveQuota: Boolean(data.usedBraveQuota),
        elapsed
      });

      const quotaNote = data.usedBraveQuota
        ? "Mengambil referensi web terbaru"
        : "Hemat Kuota • 0 panggilan Brave baru";
      aiSearchStatus.textContent = `Selesai dalam ${elapsed} detik • ${quotaNote}`;

      renderAiTurns();
    } catch (err) {
      if (err.name === "AbortError") return;
      document.getElementById(loadingId)?.remove();
      aiSearchStatus.hidden = true;
      aiThreadContainer.insertAdjacentHTML(
        "beforeend",
        `<div class="error-box">${escapeHtml(err.message)}</div>`
      );
    }
  }

  function formatOriginBadge(turn) {
    if (turn.sourceOrigin === "overview_8b") {
      return { text: "⚡ Ringkasan Awal • Llama 8B", saved: true };
    }
    if (turn.sourceOrigin === "reused_web" || turn.sourceOrigin === "reused_context") {
      return { text: "🧠 Llama 70B • 0 Kuota Brave", saved: true };
    }
    if (turn.sourceOrigin === "brave_live") {
      return { text: "🌐 Llama 70B + Web Live", saved: false };
    }
    return { text: "🧠 Llama 70B • 0 Kuota Brave", saved: true };
  }

  function renderAiTurns() {
    aiThreadContainer.innerHTML = aiTurns
      .map((turn, turnIdx) => {
        const badge = formatOriginBadge(turn);
        const answerHtml = turn.answer
          ? renderSafeMarkdown(turn.answer, "ai", turn.sources)
          : `<p>Tidak ada jawaban teks yang dihasilkan.</p>`;

        const enrichBtnHtml =
          turn.sources.length === 0
            ? `<button type="button" class="ai-mini-btn" data-enrich-turn="${turnIdx}">🌐 Perkaya dengan Sumber Web</button>`
            : "";

        const sourcesHtml =
          turn.sources.length > 0
            ? `
              <div class="ai-sources-strip">
                ${turn.sources
                  .map(
                    (src, idx) => `
                    <a
                      href="${escapeHtml(src.url)}"
                      class="ai-source-chip"
                      target="_blank"
                      rel="noopener noreferrer"
                      title="${escapeHtml(src.title)}"
                    >
                      <span class="ai-source-num">[${idx + 1}]</span>
                      <span class="ai-source-label">${escapeHtml(src.siteName || src.title)}</span>
                    </a>
                  `
                  )
                  .join("")}
              </div>
            `
            : enrichBtnHtml
              ? `<div class="ai-sources-strip">${enrichBtnHtml}</div>`
              : "";

        const isLatestTurn = turnIdx === aiTurns.length - 1;
        const followupChipsHtml =
          isLatestTurn && turn.followups.length > 0
            ? `
              <div class="ai-followup-chips">
                ${turn.followups
                  .map(
                    (qText) =>
                      `<button type="button" class="ai-followup-chip" data-followup-q="${escapeHtml(
                        qText
                      )}">↳ ${escapeHtml(qText)}</button>`
                  )
                  .join("")}
              </div>
            `
            : "";

        return `
          <article class="ai-turn-card">
            <div class="ai-turn-header">
              <div class="ai-turn-question">💬 ${escapeHtml(turn.question)}</div>
              <span class="ai-quota-pill ${badge.saved ? "is-saved" : ""}">${escapeHtml(
                badge.text
              )}</span>
            </div>
            <div class="ai-markdown">${answerHtml}</div>
            ${sourcesHtml}
            ${followupChipsHtml}
          </article>
        `;
      })
      .join("");

    aiThreadContainer.querySelectorAll("[data-followup-q]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qText = btn.getAttribute("data-followup-q") || "";
        if (qText) runAiMode(qText, { isFollowup: true });
      });
    });

    aiThreadContainer.querySelectorAll("[data-enrich-turn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-enrich-turn") || "0", 10);
        const targetTurn = aiTurns[idx];
        if (!targetTurn) return;
        // Jalankan ulang pertanyaan tersebut dengan paksaan pencarian web live
        aiTurns.splice(idx, 1);
        aiChatHistory.splice(Math.max(0, aiChatHistory.length - 2), 2);
        runAiMode(targetTurn.question, {
          isFollowup: aiTurns.length > 0,
          forceGrounding: "web"
        });
      });
    });

    aiResetChatBtn.hidden = aiTurns.length === 0;
    aiFollowupForm.hidden = aiTurns.length === 0;
  }

  // 7. Pagination Web Search
  function renderPagination(query, page, hasMore) {
    paginationEl.hidden = false;
    paginationEl.innerHTML = `
      <button class="page-btn" id="prevPageBtn" ${page <= 1 ? "disabled" : ""}>
        &larr; Sebelumnya
      </button>
      <span class="page-info">Halaman ${page}</span>
      <button class="page-btn" id="nextPageBtn" ${!hasMore ? "disabled" : ""}>
        Berikutnya &rarr;
      </button>
    `;

    document.getElementById("prevPageBtn")?.addEventListener("click", () => {
      if (page > 1) navigate({ query, page: page - 1, tab: "web" });
    });

    document.getElementById("nextPageBtn")?.addEventListener("click", () => {
      if (hasMore) navigate({ query, page: page + 1, tab: "web" });
    });
  }

  // 8. Routing & URL State
  function navigate({ query = currentQuery, page = 1, tab = activeTab }) {
    activeTab = tab === "ai" ? "ai" : "web";
    const cleanQuery = (query || "").trim();

    const nextUrl = new URL(window.location.href);
    if (cleanQuery) {
      nextUrl.searchParams.set("q", cleanQuery);
      if (activeTab === "web") {
        nextUrl.searchParams.set("page", String(page));
        nextUrl.searchParams.delete("tab");
      } else {
        nextUrl.searchParams.set("tab", "ai");
        nextUrl.searchParams.delete("page");
      }
    } else {
      nextUrl.searchParams.delete("q");
      nextUrl.searchParams.delete("page");
      if (activeTab === "ai") {
        nextUrl.searchParams.set("tab", "ai");
      } else {
        nextUrl.searchParams.delete("tab");
      }
    }

    history.pushState({}, "", nextUrl);
    window.scrollTo({ top: 0, behavior: "smooth" });
    applyRoute(cleanQuery, page);
  }

  function applyRoute(query, page) {
    updateTabUi();
    updateGroundingUi();

    if (activeTab === "ai") {
      ensureAiModeConfig().then(() => {
        if (query) {
          runAiMode(query, { isFollowup: false });
        } else {
          document.body.classList.remove("has-results");
          document.title = "AI Mode — vz.gay";
          searchInput.value = "";
          resetAiConversation(true);
        }
      });
    } else {
      runWebSearch(query, page);
    }
  }

  function setGroundingMode(mode) {
    activeGrounding = mode;
    localStorage.setItem("vz-ai-grounding", mode);
    updateGroundingUi();
    if (activeTab === "ai" && currentQuery) {
      runAiMode(currentQuery, { isFollowup: false });
    }
  }

  // 9. Event Listeners
  searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    navigate({ query: searchInput.value, page: 1, tab: activeTab });
  });

  tabWebBtn.addEventListener("click", () => {
    if (activeTab === "web") return;
    navigate({ query: searchInput.value || currentQuery, page: 1, tab: "web" });
  });

  tabAiBtn.addEventListener("click", () => {
    if (activeTab === "ai") return;
    navigate({ query: searchInput.value || currentQuery, page: 1, tab: "ai" });
  });

  groundingAutoBtn.addEventListener("click", () => setGroundingMode("auto"));
  groundingWebBtn.addEventListener("click", () => setGroundingMode("web"));
  groundingPureAiBtn.addEventListener("click", () => setGroundingMode("ai"));

  aiResetChatBtn.addEventListener("click", () => {
    navigate({ query: "", page: 1, tab: "ai" });
  });

  aiFollowupForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = aiFollowupInput.value.trim();
    if (!text) return;
    aiFollowupInput.value = "";
    runAiMode(text, { isFollowup: true });
  });

  brandHome.addEventListener("click", (e) => {
    e.preventDefault();
    navigate({ query: "", page: 1, tab: "web" });
  });

  window.addEventListener("popstate", () => {
    const params = new URLSearchParams(window.location.search);
    activeTab = params.get("tab") === "ai" ? "ai" : "web";
    applyRoute(params.get("q") || "", parseInt(params.get("page") || "1", 10));
  });

  // Inisialisasi awal
  const initialParams = new URLSearchParams(window.location.search);
  activeTab = initialParams.get("tab") === "ai" ? "ai" : "web";
  applyRoute(
    initialParams.get("q") || "",
    parseInt(initialParams.get("page") || "1", 10)
  );
})();
