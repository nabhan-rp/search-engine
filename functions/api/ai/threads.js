import {
  getDatabase,
  getSession,
  isSameOriginMutation,
  jsonResponse
} from "../../_shared/auth.js";
import {
  MAX_THREADS_PER_USER,
  parseTurns,
  purgeExpiredThreads,
  sanitizeThreadInput,
  threadSummary
} from "../../_shared/threads.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const db = getDatabase(env);
  const user = await getSession(request, env);
  if (!db) return jsonResponse({ error: "Riwayat belum tersedia." }, 503);
  if (!user) return jsonResponse({ error: "Silakan masuk untuk melihat riwayat." }, 401);

  await purgeExpiredThreads(db);
  const view = new URL(request.url).searchParams.get("view") === "trash" ? "trash" : "active";
  const query = (new URL(request.url).searchParams.get("q") || "").trim().toLowerCase().slice(0, 80);
  const result = await db
    .prepare(
      `SELECT id, title, pinned, turns_json, created_at, updated_at, deleted_at
       FROM ai_threads WHERE owner_sub = ? AND ${view === "trash" ? "deleted_at IS NOT NULL" : "deleted_at IS NULL"}
       ORDER BY pinned DESC, updated_at DESC LIMIT ?`
    )
    .bind(user.sub, MAX_THREADS_PER_USER)
    .all();
  const rows = result.results || [];
  const threads = rows
    .filter((row) => {
      if (!query) return true;
      const searchable = parseTurns(row.turns_json)
        .map((turn) => `${turn.question} ${turn.answer}`)
        .join(" ");
      return `${row.title} ${searchable}`.toLowerCase().includes(query);
    })
    .map(threadSummary);
  const trashCount = await db
    .prepare("SELECT COUNT(*) AS count FROM ai_threads WHERE owner_sub = ? AND deleted_at IS NOT NULL")
    .bind(user.sub)
    .first();
  return jsonResponse({ threads, view, trashCount: Number(trashCount?.count || 0) });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!isSameOriginMutation(request)) return jsonResponse({ error: "Permintaan tidak valid." }, 403);
  const db = getDatabase(env);
  const user = await getSession(request, env);
  if (!db) return jsonResponse({ error: "Riwayat belum tersedia." }, 503);
  if (!user) return jsonResponse({ error: "Silakan masuk untuk menyimpan percakapan." }, 401);
  await purgeExpiredThreads(db);
  const body = await readBody(request);
  const thread = sanitizeThreadInput(body);
  if (!thread) return jsonResponse({ error: "Percakapan tidak valid atau terlalu panjang." }, 400);

  const count = await db
    .prepare("SELECT COUNT(*) AS count FROM ai_threads WHERE owner_sub = ? AND deleted_at IS NULL")
    .bind(user.sub)
    .first();
  if (Number(count?.count || 0) >= MAX_THREADS_PER_USER) {
    return jsonResponse({ error: "Batas riwayat tercapai. Hapus percakapan lama untuk melanjutkan." }, 409);
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO ai_threads (id, owner_sub, title, pinned, turns_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(id, user.sub, thread.title, thread.pinned ? 1 : 0, JSON.stringify(thread.turns), now, now)
    .run();
  return jsonResponse({ id, createdAt: now, updatedAt: now }, 201);
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  if (!isSameOriginMutation(request)) return jsonResponse({ error: "Permintaan tidak valid." }, 403);
  const db = getDatabase(env);
  const user = await getSession(request, env);
  if (!db) return jsonResponse({ error: "Riwayat belum tersedia." }, 503);
  if (!user) return jsonResponse({ error: "Silakan masuk." }, 401);
  await purgeExpiredThreads(db);
  const emptyTrash = new URL(request.url).searchParams.get("view") === "trash";
  if (emptyTrash) {
    await db
      .prepare("DELETE FROM ai_threads WHERE owner_sub = ? AND deleted_at IS NOT NULL")
      .bind(user.sub)
      .run();
  } else {
    const now = new Date().toISOString();
    await db
      .prepare("UPDATE ai_threads SET deleted_at = ? WHERE owner_sub = ? AND deleted_at IS NULL")
      .bind(now, user.sub)
      .run();
  }
  return jsonResponse({ ok: true });
}

async function readBody(request) {
  try {
    const raw = await request.text();
    if (raw.length > 300000) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}