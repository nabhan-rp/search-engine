const MAX_QUERY_LENGTH = 500;
const MAX_HISTORY_MESSAGES = 8;
const DEFAULT_MAX_RESULTS = 6;

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "";

  const config = inspectAiSearchConfig(env);

  if (action === "config") {
    return jsonResponse(config, 200, {
      "Cache-Control": "no-store"
    });
  }

  const query = (url.searchParams.get("q") || "").trim().slice(0, MAX_QUERY_LENGTH);
  if (!query) {
    return jsonResponse({ error: "Parameter pencarian 'q' kosong." }, 400);
  }

  const mode = url.searchParams.get("mode") === "search" ? "search" : "rag";
  const requestedInstance = (url.searchParams.get("instance") || "").trim();

  return executeAiSearchQuery(env, config, {
    query,
    messages: [{ role: "user", content: query }],
    mode,
    requestedInstance
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const secFetchSite = request.headers.get("Sec-Fetch-Site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return jsonResponse({ error: "Permintaan lintas situs tidak diizinkan." }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Body JSON tidak valid." }, 400);
  }

  const config = inspectAiSearchConfig(env);
  const mode = body?.mode === "search" ? "search" : "rag";
  const requestedInstance = typeof body?.instance === "string" ? body.instance.trim() : "";

  const sanitizedMessages = sanitizeMessages(body?.messages);
  const fallbackQuery =
    typeof body?.query === "string" ? body.query.trim().slice(0, MAX_QUERY_LENGTH) : "";

  const messages =
    sanitizedMessages.length > 0
      ? sanitizedMessages
      : fallbackQuery
        ? [{ role: "user", content: fallbackQuery }]
        : [];

  const lastUserMessage = [...messages].reverse().find((m) => m.role === "user");
  const query = lastUserMessage?.content || fallbackQuery;

  if (!query) {
    return jsonResponse({ error: "Pertanyaan atau kata kunci pencarian kosong." }, 400);
  }

  return executeAiSearchQuery(env, config, {
    query,
    messages,
    mode,
    requestedInstance
  });
}

function inspectAiSearchConfig(env) {
  const allowedInstances = parseInstanceList(env);
  const defaultInstance = allowedInstances[0] || "";

  const hasDirectInstanceBinding = Boolean(
    env.AI_SEARCH &&
      (typeof env.AI_SEARCH.chatCompletions === "function" ||
        typeof env.AI_SEARCH.search === "function")
  );
  const hasNamespaceBinding = Boolean(env.AI_SEARCH && typeof env.AI_SEARCH.get === "function");
  const hasAutoragBinding = Boolean(env.AI && typeof env.AI.autorag === "function");
  const hasRestCredentials = Boolean(
    env.CF_ACCOUNT_ID && (env.CF_AI_SEARCH_TOKEN || env.CF_API_TOKEN)
  );
  const workersAiConfigured = Boolean(
    (env.AI && typeof env.AI.run === "function") ||
      (env.CF_ACCOUNT_ID && (env.CF_AI_TOKEN || env.CF_API_TOKEN))
  );

  let bindingType = null;
  if (hasDirectInstanceBinding) {
    bindingType = "ai_search_instance";
  } else if (hasNamespaceBinding && defaultInstance) {
    bindingType = "ai_search_namespace";
  } else if (hasAutoragBinding && defaultInstance) {
    bindingType = "workers_ai_autorag";
  } else if (hasRestCredentials && defaultInstance) {
    bindingType = "rest_api";
  }

  return {
    configured: Boolean(bindingType),
    bindingType,
    defaultInstance: defaultInstance || (hasDirectInstanceBinding ? "bound-instance" : null),
    instances: allowedInstances,
    workersAiConfigured,
    needsInstanceName:
      !hasDirectInstanceBinding &&
      !defaultInstance &&
      Boolean(hasNamespaceBinding || hasAutoragBinding || hasRestCredentials)
  };
}

async function executeAiSearchQuery(env, config, { query, messages, mode, requestedInstance }) {
  if (!config.configured) {
    return jsonResponse({
      configured: false,
      query,
      mode,
      needsInstanceName: config.needsInstanceName,
      message: config.needsInstanceName
        ? "Binding AI sudah terdeteksi, tetapi nama instance belum diatur. Tambahkan Environment Variable 'AI_SEARCH_INSTANCE' berisi nama instance Cloudflare AI Search Anda."
        : "Cloudflare AI Search belum dikonfigurasi. Tambahkan binding Workers AI ('AI') + variabel 'AI_SEARCH_INSTANCE' (atau binding 'AI_SEARCH') di pengaturan Cloudflare Pages."
    });
  }

  const instanceName = resolveInstanceName(config, requestedInstance);
  if (!instanceName && config.bindingType !== "ai_search_instance") {
    return jsonResponse(
      { error: "Instance AI Search yang dipilih tidak diizinkan atau belum diatur." },
      400
    );
  }

  const maxResults = clampInt(env.AI_SEARCH_MAX_RESULTS, 1, 20, DEFAULT_MAX_RESULTS);
  const systemPrompt = (env.AI_SEARCH_SYSTEM_PROMPT || "").trim();

  const fullMessages = systemPrompt
    ? [{ role: "system", content: systemPrompt }, ...messages]
    : messages;

  try {
    let normalized;

    if (config.bindingType === "ai_search_instance") {
      normalized = await queryModernBinding(env.AI_SEARCH, {
        fullMessages,
        mode,
        maxResults,
        instanceLabel: instanceName || "default"
      });
    } else if (config.bindingType === "ai_search_namespace") {
      const client = env.AI_SEARCH.get(instanceName);
      normalized = await queryModernBinding(client, {
        fullMessages,
        mode,
        maxResults,
        instanceLabel: instanceName
      });
    } else if (config.bindingType === "workers_ai_autorag") {
      normalized = await queryLegacyAutoragBinding(env.AI, {
        instanceName,
        query,
        messages,
        mode,
        maxResults,
        model: (env.AI_SEARCH_MODEL || "").trim(),
        systemPrompt
      });
    } else {
      normalized = await queryRestApi(env, {
        instanceName,
        fullMessages,
        mode,
        maxResults
      });
    }

    return jsonResponse({
      configured: true,
      query,
      mode,
      instance: normalized.instance,
      answer: normalized.answer,
      sources: normalized.sources
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        level: "error",
        route: "/api/ai-search",
        bindingType: config.bindingType,
        instance: instanceName,
        mode,
        message: err?.message || String(err)
      })
    );
    return jsonResponse(
      {
        configured: true,
        error: "Gagal menjalankan pencarian pada instance Cloudflare AI Search.",
        detail: err?.message || "Unknown error"
      },
      502
    );
  }
}

async function queryModernBinding(client, { fullMessages, mode, maxResults, instanceLabel }) {
  const options = {
    messages: fullMessages,
    ai_search_options: {
      retrieval: {
        max_num_results: maxResults
      }
    }
  };

  if (mode === "search") {
    const res = await client.search(options);
    return {
      instance: instanceLabel,
      answer: null,
      sources: normalizeModernChunks(res?.chunks || [])
    };
  }

  const res = await client.chatCompletions(options);
  const answer = res?.choices?.[0]?.message?.content || "";
  return {
    instance: instanceLabel,
    answer: typeof answer === "string" ? answer.trim() : "",
    sources: normalizeModernChunks(res?.chunks || [])
  };
}

async function queryLegacyAutoragBinding(
  aiBinding,
  { instanceName, query, messages, mode, maxResults, model, systemPrompt }
) {
  const rag = aiBinding.autorag(instanceName);

  // Gabungkan konteks percakapan singkat bila ada pertanyaan lanjutan
  const contextualQuery = buildContextualQuery(messages, query);

  if (mode === "search") {
    const res = await rag.search({
      query: contextualQuery,
      rewrite_query: true,
      max_num_results: maxResults
    });
    return {
      instance: instanceName,
      answer: null,
      sources: normalizeLegacyData(res?.data || [])
    };
  }

  const payload = {
    query: contextualQuery,
    rewrite_query: true,
    max_num_results: maxResults
  };
  if (model) payload.model = model;
  if (systemPrompt) payload.system_prompt = systemPrompt;

  const res = await rag.aiSearch(payload);
  return {
    instance: instanceName,
    answer: typeof res?.response === "string" ? res.response.trim() : "",
    sources: normalizeLegacyData(res?.data || [])
  };
}

async function queryRestApi(env, { instanceName, fullMessages, mode, maxResults }) {
  const token = env.CF_AI_SEARCH_TOKEN || env.CF_API_TOKEN;
  const accountId = env.CF_ACCOUNT_ID.trim();
  const namespace = (env.AI_SEARCH_NAMESPACE || "").trim();

  const basePath = namespace
    ? `/accounts/${encodeURIComponent(accountId)}/ai-search/namespaces/${encodeURIComponent(
        namespace
      )}/instances/${encodeURIComponent(instanceName)}`
    : `/accounts/${encodeURIComponent(accountId)}/ai-search/instances/${encodeURIComponent(
        instanceName
      )}`;

  const actionPath = mode === "search" ? "search" : "chat/completions";
  const endpoint = `https://api.cloudflare.com/client/v4${basePath}/${actionPath}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      messages: fullMessages,
      stream: false,
      ai_search_options: {
        retrieval: {
          max_num_results: maxResults
        }
      }
    })
  });

  const payload = await res.json();
  if (!res.ok || payload?.success === false) {
    const msg = payload?.errors?.[0]?.message || `Cloudflare AI Search HTTP ${res.status}`;
    throw new Error(msg);
  }

  const body = payload?.result ?? payload;
  const answer =
    mode === "search"
      ? null
      : (body?.choices?.[0]?.message?.content || body?.response || "").trim();

  const sources = Array.isArray(body?.chunks)
    ? normalizeModernChunks(body.chunks)
    : normalizeLegacyData(body?.data || []);

  return {
    instance: instanceName,
    answer,
    sources
  };
}

function normalizeModernChunks(chunks) {
  if (!Array.isArray(chunks)) return [];
  return chunks.map((chunk, index) => {
    const key = chunk?.item?.key || chunk?.filename || `source-${index + 1}`;
    const metadata = chunk?.item?.metadata || {};
    const urlCandidate = extractSourceUrl(key, metadata);

    return {
      id: chunk?.id || `chunk-${index + 1}`,
      title: metadata?.title || formatKeyTitle(key),
      key,
      url: urlCandidate,
      snippet: String(chunk?.text || "").trim(),
      score: typeof chunk?.score === "number" ? chunk.score : null,
      timestamp: chunk?.item?.timestamp || null,
      metadata
    };
  });
}

function normalizeLegacyData(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item, index) => {
    const key = item?.filename || item?.file_id || `source-${index + 1}`;
    const metadata = item?.attributes || {};
    const urlCandidate = extractSourceUrl(key, metadata);
    const combinedText = Array.isArray(item?.content)
      ? item.content
          .map((c) => c?.text || "")
          .filter(Boolean)
          .join("\n\n")
      : String(item?.text || "");

    return {
      id: item?.file_id || `doc-${index + 1}`,
      title: metadata?.title || formatKeyTitle(key),
      key,
      url: urlCandidate,
      snippet: combinedText.trim(),
      score: typeof item?.score === "number" ? item.score : null,
      timestamp: metadata?.modified_date || null,
      metadata
    };
  });
}

function extractSourceUrl(key, metadata) {
  const candidates = [metadata?.url, metadata?.source_url, key];
  for (const val of candidates) {
    if (typeof val === "string" && /^https?:\/\//i.test(val.trim())) {
      return val.trim();
    }
  }
  return null;
}

function formatKeyTitle(key) {
  if (!key || typeof key !== "string") return "Dokumen";
  if (/^https?:\/\//i.test(key)) {
    try {
      const u = new URL(key);
      const cleanPath = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
      return `${u.hostname.replace(/^www\./, "")}${cleanPath}`;
    } catch {
      return key;
    }
  }
  const parts = key.split("/").filter(Boolean);
  return parts[parts.length - 1] || key;
}

function buildContextualQuery(messages, fallbackQuery) {
  if (!Array.isArray(messages) || messages.length <= 1) {
    return fallbackQuery;
  }
  const recent = messages.slice(-4);
  const transcript = recent
    .map((m) => `${m.role === "assistant" ? "Asisten" : "Pengguna"}: ${m.content}`)
    .join("\n");
  return `${transcript}\n\nPertanyaan terbaru: ${fallbackQuery}`.slice(0, 1200);
}

function parseInstanceList(env) {
  const rawList = [env.AI_SEARCH_INSTANCES || "", env.AI_SEARCH_INSTANCE || ""]
    .join(",")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return [...new Set(rawList)];
}

function resolveInstanceName(config, requestedInstance) {
  if (!requestedInstance) {
    return config.defaultInstance;
  }
  if (config.instances.includes(requestedInstance)) {
    return requestedInstance;
  }
  return null;
}

function sanitizeMessages(rawMessages) {
  if (!Array.isArray(rawMessages)) return [];
  const cleaned = [];
  for (const msg of rawMessages.slice(-MAX_HISTORY_MESSAGES)) {
    if (!msg || typeof msg !== "object") continue;
    const role = msg.role === "assistant" ? "assistant" : msg.role === "user" ? "user" : null;
    const content =
      typeof msg.content === "string" ? msg.content.trim().slice(0, MAX_QUERY_LENGTH) : "";
    if (role && content) {
      cleaned.push({ role, content });
    }
  }
  return cleaned;
}

function clampInt(rawValue, min, max, fallback) {
  const parsed = parseInt(String(rawValue ?? ""), 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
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
