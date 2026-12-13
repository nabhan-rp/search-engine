import {
  getDatabase,
  getSession,
  isSameOriginMutation,
  jsonResponse
} from "../../../_shared/auth.js";
import {
  MAX_THREADS_PER_USER,
  parseTurns,
  purgeExpiredThreads,
  sanitizeThreadInput
} from "../../../_shared/threads.js";

const THREAD_ID_PATTERN = /^[0-9a-f-]{36}$/i;

export async function onRequestGet(context) {
  const { request, env, params } = context;
  const db = getDatabase(env);
  const user = await getSession(request, env);
  const id = String(params.id || "");
  if (!db) return jsonResponse({ error: "Riwayat belum tersedia." }, 503);
  if (!user) return jsonResponse({ error: "Silakan masuk." }, 401);
  if (!THREAD_ID_PATTERN.test(id)) return jsonResponse({ error: "Percakapan tidak ditemukan." }, 404);
  await purgeExpiredThreads(db);

  const row = await db
    .prepare(
      `SELECT id, title, pinned, turns_json, created_at, updated_at
       FROM ai_threads WHERE id = ? AND owner_sub = ? AND deleted_at IS NULL LIMIT 1`
    )
    .bind(id, user.sub)
    .first();
  if (!row) return jsonResponse({ error: "Percakapan tidak ditemukan." }, 404);
  return jsonResponse({
    thread: {
      id: row.id,
      title: row.title,
      pinned: Boolean(row.pinned),
      turns: parseTurns(row.turns_json),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  });
}

export async function onRequestPut(context) {
  const { request, env, params } = context;
  if (!isSameOriginMutation(request)) return jsonResponse({ error: "Permintaan tidak valid." }, 403);
  const db = getDatabase(env);
  const user = await getSession(request, env);
  const id = String(params.id || "");
  if (!db) return jsonResponse({ error: "Riwayat belum tersedia." }, 503);
  if (!user) return jsonResponse({ error: "Silakan masuk." }, 401);
  if (!THREAD_ID_PATTERN.test(id)) return jsonResponse({ error: "Percakapan tidak ditemukan." }, 404);
  await purgeExpiredThreads(db);

  const body = await readBody(request);
  const thread = sanitizeThreadInput(body);
  if (!thread) return jsonResponse({ error: "Percakapan tidak valid atau terlalu panjang." }, 400);
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `UPDATE ai_threads SET title = ?, pinned = ?, turns_json = ?, updated_at = ?
       WHERE id = ? AND owner_sub = ? AND deleted_at IS NULL`
    )
    .bind(thread.title, thread.pinned ? 1 : 0, JSON.stringify(thread.turns), now, id, user.sub)
    .run();
  if (!result.meta?.changes) return jsonResponse({ error: "Percakapan tidak ditemukan." }, 404);
  return jsonResponse({ ok: true, updatedAt: now });
}

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  if (!isSameOriginMutation(request)) return jsonResponse({ error: "Permintaan tidak valid." }, 403);
  const db = getDatabase(env);
  const user = await getSession(request, env);
  const id = String(params.id || "");
  if (!db) return jsonResponse({ error: "Riwayat belum tersedia." }, 503);
  if (!user) return jsonResponse({ error: "Silakan masuk." }, 401);
  if (!THREAD_ID_PATTERN.test(id)) return jsonResponse({ error: "Percakapan tidak ditemukan." }, 404);
  await purgeExpiredThreads(db);
  const body = await readBody(request);
  if (body?.action === "restore") {
    const activeCount = await db
      .prepare("SELECT COUNT(*) AS count FROM ai_threads WHERE owner_sub = ? AND deleted_at IS NULL")
      .bind(user.sub)
      .first();
    if (Number(activeCount?.count || 0) >= MAX_THREADS_PER_USER) {
      return jsonResponse({ error: "Batas riwayat tercapai. Hapus percakapan lama sebelum memulihkan." }, 409);
    }
    const result = await db
      .prepare("UPDATE ai_threads SET deleted_at = NULL WHERE id = ? AND owner_sub = ? AND deleted_at IS NOT NULL")
      .bind(id, user.sub)
      .run();
    if (!result.meta?.changes) return jsonResponse({ error: "Percakapan tidak ditemukan di tempat sampah." }, 404);
    return jsonResponse({ ok: true });
  }
  if (body?.action === "delete-permanently") {
    const result = await db
      .prepare("DELETE FROM ai_threads WHERE id = ? AND owner_sub = ? AND deleted_at IS NOT NULL")
      .bind(id, user.sub)
      .run();
    if (!result.meta?.changes) return jsonResponse({ error: "Percakapan tidak ditemukan di tempat sampah." }, 404);
    return jsonResponse({ ok: true });
  }
  if (!body || (typeof body.title !== "string" && typeof body.pinned !== "boolean")) {
    return jsonResponse({ error: "Perubahan tidak valid." }, 400);
  }
  if (typeof body.title === "string" && (!body.title.trim() || body.title.length > 120)) {
    return jsonResponse({ error: "Judul harus berisi 1–120 karakter." }, 400);
  }
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `UPDATE ai_threads SET
         title = COALESCE(?, title),
         pinned = COALESCE(?, pinned),
         updated_at = ?
       WHERE id = ? AND owner_sub = ? AND deleted_at IS NULL`
    )
    .bind(
      typeof body.title === "string" ? body.title.trim() : null,
      typeof body.pinned === "boolean" ? (body.pinned ? 1 : 0) : null,
      now,
      id,
      user.sub
    )
    .run();
  if (!result.meta?.changes) return jsonResponse({ error: "Percakapan tidak ditemukan." }, 404);
  return jsonResponse({ ok: true, updatedAt: now });
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  if (!isSameOriginMutation(request)) return jsonResponse({ error: "Permintaan tidak valid." }, 403);
  const db = getDatabase(env);
  const user = await getSession(request, env);
  const id = String(params.id || "");
  if (!db) return jsonResponse({ error: "Riwayat belum tersedia." }, 503);
  if (!user) return jsonResponse({ error: "Silakan masuk." }, 401);
  if (!THREAD_ID_PATTERN.test(id)) return jsonResponse({ error: "Percakapan tidak ditemukan." }, 404);
  await purgeExpiredThreads(db);
  const now = new Date().toISOString();
  const result = await db
    .prepare("UPDATE ai_threads SET deleted_at = ? WHERE id = ? AND owner_sub = ? AND deleted_at IS NULL")
    .bind(now, id, user.sub)
    .run();
  if (!result.meta?.changes) return jsonResponse({ error: "Percakapan tidak ditemukan." }, 404);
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