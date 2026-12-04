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
  const aiSearchView = document.getElementById("aiSearchView");

  // Elemen Web Search + AI Overview
  const statusBar = document.getElementById("statusBar");
  const spellcheckBar = document.getElementById("spellcheckBar");
  const aiOverviewCard = document.getElementById("aiOverviewCard");
  const resultsContainer = document.getElementById("resultsContainer");
  const paginationEl = document.getElementById("pagination");

  // Elemen Cloudflare AI Search
  const aiModeRagBtn = document.getElementById("aiModeRagBtn");
  const aiModeChunksBtn = document.getElementById("aiModeChunksBtn");
  const aiInstanceWrap = document.getElementById("aiInstanceWrap");
  const aiResetChatBtn = document.getElementById("aiResetChatBtn");
  const aiSearchStatus = document.getElementById("aiSearchStatus");
  const aiThreadContainer = document.getElementById("aiThreadContainer");
  const aiFollowupForm = document.getElementById("aiFollowupForm");
  const aiFollowupInput = document.getElementById("aiFollowupInput");

  // State Aplikasi
  let activeTab = "web"; // "web" | "ai"
  let activeAiSubmode = "rag"; // "rag" | "search"
  let currentQuery = "";
  let currentPage = 1;
  let lastWebResults = [];
  let aiOverviewEnabled = localStorage.getItem("vz-ai-overview") !== "off";

  let aiConfig = null;
  let aiConfigLoaded = false;
  let selectedAiInstance = "";
  let aiChatHistory = []; // [{ role: "user" | "assistant", content: string }]
  let aiTurns = []; // [{ question, answer, sources, mode, instance, elapsed }]

  let webAbortController = null;
  let overviewAbortController = null;
  let aiSearchAbortController = null;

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

  // 3. Utilitas Sanitasi & Markdown Ringan yang Aman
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

  function formatInlineMarkdown(escapedLine, citationMode = "none", sourcesCount = 0) {
    let out = escapedLine;
    // Inline code
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    // Bold & italic
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    // Sitasi [1], [2]
    out = out.replace(/\[(\d{1,2})\]/g, (match, numStr) => {
      const idx = parseInt(numStr, 10);
      if (idx < 1 || (sourcesCount > 0 && idx > sourcesCount)) return match;
      if (citationMode === "web") {
        return `<button type="button" class="ai-cite-btn" data-cite-index="${idx}" title="Lihat sumber #${idx}">[${idx}]</button>`;
      }
      return `<span class="ai-cite-btn">[${idx}]</span>`;
    });
    return out;
  }

  function renderSafeMarkdown(rawText, citationMode = "none", sourcesCount = 0) {
    if (!rawText) return "";
    const lines = String(rawText).replace(/\r\n/g, "\n").split("\n");
    const htmlParts = [];
    let inCodeBlock = false;
    let codeBuffer = [];
    let listType = null; // "ul" | "ol"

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
          `<${tag}>${formatInlineMarkdown(escapeHtml(headingMatch[2]), citationMode, sourcesCount)}</${tag}>`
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
          `<li>${formatInlineMarkdown(escapeHtml(ulMatch[1]), citationMode, sourcesCount)}</li>`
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
          `<li>${formatInlineMarkdown(escapeHtml(olMatch[1]), citationMode, sourcesCount)}</li>`
        );
        continue;
      }

      closeList();
      htmlParts.push(
        `<p>${formatInlineMarkdown(escapeHtml(trimmed), citationMode, sourcesCount)}</p>`
      );
    }

    closeList();
    if (inCodeBlock && codeBuffer.length > 0) {
      htmlParts.push(`<pre><code>${escapeHtml(codeBuffer.join("\n"))}</code></pre>`);
    }

    return htmlParts.join("");
  }

  // 4. Navigasi Tab (Web Search vs Cloudflare AI Search)
  function updateTabUi() {
    const isAi = activeTab === "ai";
    tabWebBtn.classList.toggle("is-active", !isAi);
    tabWebBtn.setAttribute("aria-selected", String(!isAi));
    tabAiBtn.classList.toggle("is-active", isAi);
    tabAiBtn.setAttribute("aria-selected", String(isAi));

    webSearchView.hidden = isAi;
    aiSearchView.hidden = !isAi;

    searchInput.placeholder = isAi
      ? "Tanyakan atau cari di indeks Cloudflare AI Search..."
      : "Ketik kata kunci pencarian...";
  }

  function updateAiSubmodeUi() {
    const isRag = activeAiSubmode === "rag";
    aiModeRagBtn.classList.toggle("is-active", isRag);
    aiModeChunksBtn.classList.toggle("is-active", !isRag);
    if (!isRag) {
      aiFollowupForm.hidden = true;
    } else if (aiTurns.length > 0) {
      aiFollowupForm.hidden = false;
    }
  }

  // 5. Pencarian Web + AI Overview Otomatis di Halaman 1
  async function runWebSearch(query, page = 1) {
    const cleanQuery = (query || "").trim();
    currentQuery = cleanQuery;
    currentPage = page;
    lastWebResults = [];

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
      lastWebResults = items;

      if (items.length === 0) {
        statusBar.textContent = `Tidak ditemukan hasil untuk "${cleanQuery}" (${elapsed} detik).`;
        return;
      }

      statusBar.textContent = `Menampilkan ${items.length} hasil teratas (Halaman ${page}) dalam ${elapsed} detik`;

      resultsContainer.innerHTML = items
        .map((item, idx) => {
          const rankNum = (page - 1) * 10 + idx + 1;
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

      // Panggil AI Overview otomatis pada halaman 1 bila toggle aktif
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
          <span class="ai-badge">Workers AI</span>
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
      const formattedHtml = renderSafeMarkdown(data.answer, "web", sources.length);
      const modelBadge = data.cached ? "Workers AI • Cached" : "Workers AI";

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

  // 6. Tab Khusus Instance Cloudflare AI Search
  async function ensureAiSearchConfig() {
    if (aiConfigLoaded) return aiConfig;
    try {
      const res = await fetch("/api/ai-search?action=config");
      if (res.ok) {
        aiConfig = await res.json();
        aiConfigLoaded = true;
        renderInstanceControl();
      }
    } catch {
      aiConfig = null;
    }
    return aiConfig;
  }

  function renderInstanceControl() {
    if (!aiConfig || !aiConfig.configured) {
      aiInstanceWrap.hidden = true;
      aiInstanceWrap.innerHTML = "";
      return;
    }

    const instances = Array.isArray(aiConfig.instances) ? aiConfig.instances : [];
    if (!selectedAiInstance) {
      selectedAiInstance = aiConfig.defaultInstance || instances[0] || "";
    }

    aiInstanceWrap.hidden = false;
    if (instances.length > 1) {
      aiInstanceWrap.innerHTML = `
        <select id="aiInstanceSelect" class="ai-instance-select" aria-label="Pilih instance AI Search">
          ${instances
            .map(
              (inst) =>
                `<option value="${escapeHtml(inst)}" ${
                  inst === selectedAiInstance ? "selected" : ""
                }>Instance: ${escapeHtml(inst)}</option>`
            )
            .join("")}
        </select>
      `;
      document.getElementById("aiInstanceSelect")?.addEventListener("change", (e) => {
        selectedAiInstance = e.target.value;
        resetAiConversation(false);
        if (currentQuery) {
          runCloudflareAiSearch(currentQuery, false);
        }
      });
    } else if (selectedAiInstance) {
      aiInstanceWrap.innerHTML = `<span class="ai-instance-pill">Instance: ${escapeHtml(
        selectedAiInstance
      )}</span>`;
    } else {
      aiInstanceWrap.hidden = true;
    }
  }

  function renderAiEmptyState(customMessage = "") {
    aiFollowupForm.hidden = true;
    aiResetChatBtn.hidden = true;
    aiSearchStatus.hidden = true;

    const notConfigured = aiConfigLoaded && aiConfig && !aiConfig.configured;

    if (notConfigured) {
      aiThreadContainer.innerHTML = `
        <div class="ai-empty-state">
          <h2>⚙️ Hubungkan Instance Cloudflare AI Search Anda</h2>
          <p>${escapeHtml(
            customMessage ||
              aiConfig.message ||
              "Tab ini digunakan untuk pencarian RAG & dokumen pada indeks Cloudflare AI Search milik Anda sendiri (Website, R2 Bucket, atau D1)."
          )}</p>
          <ol class="ai-setup-steps">
            <li>Buka dashboard <strong>Cloudflare &rarr; AI &rarr; AI Search</strong> dan buat atau salin nama instance Anda.</li>
            <li>Di proyek <strong>Workers &amp; Pages</strong> situs ini, buka <strong>Settings &rarr; Bindings</strong> lalu tambahkan binding <strong>Workers AI</strong> dengan nama variabel <code>AI</code>.</li>
            <li>Tambahkan Environment Variable <code>AI_SEARCH_INSTANCE</code> berisi nama instance AI Search Anda (atau beberapa instance dipisahkan koma di <code>AI_SEARCH_INSTANCES</code>), lalu redeploy.</li>
          </ol>
        </div>
      `;
      return;
    }

    aiThreadContainer.innerHTML = `
      <div class="ai-empty-state">
        <h2>✨ Cloudflare AI Search (Indeks Milik Sendiri)</h2>
        <p>
          Gunakan mode <strong>Tanya AI (RAG)</strong> untuk mendapatkan jawaban berbasis dokumen terindeks
          beserta percakapan lanjutan, atau pilih <strong>Cari Dokumen</strong> untuk pencarian potongan
          dokumen relevan secara langsung (Hybrid Vector + Keyword).
        </p>
      </div>
    `;
  }

  function resetAiConversation(renderEmpty = true) {
    if (aiSearchAbortController) aiSearchAbortController.abort();
    aiChatHistory = [];
    aiTurns = [];
    aiResetChatBtn.hidden = true;
    aiFollowupForm.hidden = true;
    aiSearchStatus.hidden = true;
    if (renderEmpty) {
      renderAiEmptyState();
    }
  }

  async function runCloudflareAiSearch(queryText, isFollowup = false) {
    const cleanQuery = (queryText || "").trim();
    await ensureAiSearchConfig();

    if (!cleanQuery) {
      if (!isFollowup) {
        currentQuery = "";
        searchInput.value = "";
        document.body.classList.remove("has-results");
        document.title = "AI Search — vz.gay";
        resetAiConversation(true);
      }
      return;
    }

    document.body.classList.add("has-results");
    if (!isFollowup) {
      currentQuery = cleanQuery;
      searchInput.value = cleanQuery;
      document.title = `${cleanQuery} — AI Search — search.vz.gay`;
      aiChatHistory = [];
      aiTurns = [];
    }

    if (aiSearchAbortController) aiSearchAbortController.abort();
    aiSearchAbortController = new AbortController();

    const nextMessages =
      activeAiSubmode === "rag"
        ? [...aiChatHistory, { role: "user", content: cleanQuery }]
        : [{ role: "user", content: cleanQuery }];

    aiSearchStatus.hidden = false;
    aiSearchStatus.textContent =
      activeAiSubmode === "rag"
        ? `Menanyakan "${cleanQuery}" ke Cloudflare AI Search...`
        : `Mencari dokumen relevan untuk "${cleanQuery}"...`;

    // Tampilkan kartu loading sementara
    const loadingId = `ai-turn-loading-${Date.now()}`;
    const loadingHtml = `
      <article class="ai-turn-card" id="${loadingId}">
        <div class="ai-turn-question">💬 ${escapeHtml(cleanQuery)}</div>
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
      const res = await fetch("/api/ai-search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: cleanQuery,
          messages: nextMessages,
          mode: activeAiSubmode,
          instance: selectedAiInstance
        }),
        signal: aiSearchAbortController.signal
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
        throw new Error(data.error || "Gagal menghubungi Cloudflare AI Search.");
      }

      const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
      const sources = Array.isArray(data.sources) ? data.sources : [];
      const answer = typeof data.answer === "string" ? data.answer : "";

      if (activeAiSubmode === "rag") {
        aiChatHistory = [
          ...nextMessages,
          ...(answer ? [{ role: "assistant", content: answer }] : [])
        ];
      }

      aiTurns.push({
        question: cleanQuery,
        answer,
        sources,
        mode: activeAiSubmode,
        instance: data.instance || selectedAiInstance,
        elapsed
      });

      aiSearchStatus.textContent = `Selesai dalam ${elapsed} detik • ${sources.length} sumber terindeks ditemukan`;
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

  function renderAiTurns() {
    aiThreadContainer.innerHTML = aiTurns
      .map((turn) => {
        const answerSection =
          turn.mode === "rag"
            ? `<div class="ai-markdown">${
                turn.answer
                  ? renderSafeMarkdown(turn.answer, "ai", turn.sources.length)
                  : `<p>Tidak ada jawaban teks yang dihasilkan untuk kueri ini.</p>`
              }</div>`
            : "";

        const chunksHtml =
          turn.sources.length > 0
            ? `
              <div class="ai-chunks-section">
                <div class="ai-chunks-heading">
                  Dokumen &amp; Sumber Terkait (${turn.sources.length})
                </div>
                <div class="ai-chunks-grid">
                  ${turn.sources
                    .map((src, idx) => {
                      const scoreBadge =
                        typeof src.score === "number"
                          ? `<span class="ai-score-badge">Skor ${(src.score * 100).toFixed(0)}%</span>`
                          : "";
                      const titleEl = src.url
                        ? `<a href="${escapeHtml(src.url)}" class="ai-chunk-title" target="_blank" rel="noopener noreferrer">[${idx + 1}] ${escapeHtml(src.title)}</a>`
                        : `<span class="ai-chunk-title">[${idx + 1}] ${escapeHtml(src.title)}</span>`;
                      const keyLine =
                        src.key && src.key !== src.url
                          ? `<div class="ai-chunk-key">${escapeHtml(src.key)}</div>`
                          : "";

                      return `
                        <div class="ai-chunk-card">
                          <div class="ai-chunk-top">
                            ${titleEl}
                            ${scoreBadge}
                          </div>
                          ${keyLine}
                          <p class="ai-chunk-snippet">${escapeHtml(src.snippet || "Tanpa cuplikan teks.")}</p>
                        </div>
                      `;
                    })
                    .join("")}
                </div>
              </div>
            `
            : `<p class="ai-setup-hint">Tidak ada potongan dokumen yang cocok di indeks ini.</p>`;

        return `
          <article class="ai-turn-card">
            <div class="ai-turn-question">💬 ${escapeHtml(turn.question)}</div>
            ${answerSection}
            ${chunksHtml}
          </article>
        `;
      })
      .join("");

    aiResetChatBtn.hidden = aiTurns.length === 0;
    aiFollowupForm.hidden = !(activeAiSubmode === "rag" && aiTurns.length > 0);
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
  function navigate({ query = currentQuery, page = 1, tab = activeTab, aimode = activeAiSubmode }) {
    activeTab = tab === "ai" ? "ai" : "web";
    activeAiSubmode = aimode === "search" ? "search" : "rag";
    const cleanQuery = (query || "").trim();

    const nextUrl = new URL(window.location.href);
    if (cleanQuery) {
      nextUrl.searchParams.set("q", cleanQuery);
      if (activeTab === "web") {
        nextUrl.searchParams.set("page", String(page));
        nextUrl.searchParams.delete("tab");
        nextUrl.searchParams.delete("aimode");
      } else {
        nextUrl.searchParams.set("tab", "ai");
        nextUrl.searchParams.delete("page");
        if (activeAiSubmode === "search") {
          nextUrl.searchParams.set("aimode", "search");
        } else {
          nextUrl.searchParams.delete("aimode");
        }
      }
    } else {
      nextUrl.searchParams.delete("q");
      nextUrl.searchParams.delete("page");
      nextUrl.searchParams.delete("aimode");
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
    updateAiSubmodeUi();

    if (activeTab === "ai") {
      ensureAiSearchConfig().then(() => {
        if (query) {
          runCloudflareAiSearch(query, false);
        } else {
          document.body.classList.remove("has-results");
          document.title = "AI Search — vz.gay";
          searchInput.value = "";
          resetAiConversation(true);
        }
      });
    } else {
      runWebSearch(query, page);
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

  aiModeRagBtn.addEventListener("click", () => {
    if (activeAiSubmode === "rag") return;
    navigate({ query: searchInput.value || currentQuery, page: 1, tab: "ai", aimode: "rag" });
  });

  aiModeChunksBtn.addEventListener("click", () => {
    if (activeAiSubmode === "search") return;
    navigate({ query: searchInput.value || currentQuery, page: 1, tab: "ai", aimode: "search" });
  });

  aiResetChatBtn.addEventListener("click", () => {
    resetAiConversation(true);
  });

  aiFollowupForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = aiFollowupInput.value.trim();
    if (!text) return;
    aiFollowupInput.value = "";
    runCloudflareAiSearch(text, true);
  });

  brandHome.addEventListener("click", (e) => {
    e.preventDefault();
    navigate({ query: "", page: 1, tab: "web" });
  });

  window.addEventListener("popstate", () => {
    const params = new URLSearchParams(window.location.search);
    activeTab = params.get("tab") === "ai" ? "ai" : "web";
    activeAiSubmode = params.get("aimode") === "search" ? "search" : "rag";
    applyRoute(params.get("q") || "", parseInt(params.get("page") || "1", 10));
  });

  // Inisialisasi saat halaman pertama kali dibuka
  const initialParams = new URLSearchParams(window.location.search);
  activeTab = initialParams.get("tab") === "ai" ? "ai" : "web";
  activeAiSubmode = initialParams.get("aimode") === "search" ? "search" : "rag";
  applyRoute(
    initialParams.get("q") || "",
    parseInt(initialParams.get("page") || "1", 10)
  );
})();
