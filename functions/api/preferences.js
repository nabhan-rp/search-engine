import {
  getDatabase,
  getSession,
  isSameOriginMutation,
  jsonResponse
} from "../_shared/auth.js";

const DEFAULTS = { language: "id", safeSearch: "strict", theme: "dark", aiOverview: true, grounding: "auto" };

export async function onRequestGet(context) {
  return withAccountPreferences(context, "GET");
}

export async function onRequestPut(context) {
  return withAccountPreferences(context, "PUT");
}

async function withAccountPreferences(context, method) {
  const { request, env } = context;
  if (method === "PUT" && !isSameOriginMutation(request)) {
    return jsonResponse({ error: "Permintaan tidak valid." }, 403);
  }
  const db = getDatabase(env);
  if (!db) return jsonResponse({ error: "Pengaturan akun belum tersedia." }, 503);
  const user = await getSession(request, env);
  if (!user) return jsonResponse({ error: "Silakan masuk untuk menyimpan pengaturan." }, 401);

  if (method === "GET") {
    const row = await db
      .prepare("SELECT language, safe_search, theme, ai_overview_enabled, grounding FROM user_preferences WHERE owner_sub = ? LIMIT 1")
      .bind(user.sub)
      .first();
    return jsonResponse({ preferences: row ? toPreferences(row) : DEFAULTS, hasPreferences: Boolean(row) });
  }

  let body;
  try {
    if (Number(request.headers.get("Content-Length") || 0) > 4096) throw new Error("too large");
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Pengaturan tidak valid." }, 400);
  }
  const currentRow = await db
    .prepare("SELECT language, safe_search, theme, ai_overview_enabled, grounding FROM user_preferences WHERE owner_sub = ? LIMIT 1")
    .bind(user.sub)
    .first();
  const current = currentRow ? toPreferences(currentRow) : DEFAULTS;
  const preferences = {
    language: oneOf(body?.language, ["id", "en"], current.language),
    safeSearch: oneOf(body?.safeSearch, ["off", "moderate", "strict"], current.safeSearch),
    theme: oneOf(body?.theme, ["dark", "light"], current.theme),
    aiOverview: typeof body?.aiOverview === "boolean" ? body.aiOverview : current.aiOverview,
    grounding: oneOf(body?.grounding, ["auto", "web", "ai"], current.grounding)
  };

  await db
    .prepare(
      `INSERT INTO user_preferences (owner_sub, language, safe_search, theme, ai_overview_enabled, grounding, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_sub) DO UPDATE SET
         language = excluded.language,
         safe_search = excluded.safe_search,
         theme = excluded.theme,
         ai_overview_enabled = excluded.ai_overview_enabled,
         grounding = excluded.grounding,
         updated_at = excluded.updated_at`
    )
    .bind(
      user.sub,
      preferences.language,
      preferences.safeSearch,
      preferences.theme,
      preferences.aiOverview ? 1 : 0,
      preferences.grounding,
      new Date().toISOString()
    )
    .run();
  return jsonResponse({ preferences });
}

function toPreferences(row) {
  return {
    language: oneOf(row.language, ["id", "en"], DEFAULTS.language),
    safeSearch: oneOf(row.safe_search, ["off", "moderate", "strict"], DEFAULTS.safeSearch),
    theme: oneOf(row.theme, ["dark", "light"], DEFAULTS.theme),
    aiOverview: Boolean(row.ai_overview_enabled),
    grounding: oneOf(row.grounding, ["auto", "web", "ai"], DEFAULTS.grounding)
  };
}

function oneOf(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}