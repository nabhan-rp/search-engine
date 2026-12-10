import {
  getCookie,
  getDatabase,
  isSameOriginMutation,
  jsonResponse,
  SESSION_COOKIE,
  sessionCookie,
  sha256Hex
} from "../../_shared/auth.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!isSameOriginMutation(request)) return jsonResponse({ error: "Permintaan tidak valid." }, 403);
  const db = getDatabase(env);
  const token = getCookie(request, SESSION_COOKIE);
  if (db && token) {
    await db.prepare("DELETE FROM auth_sessions WHERE session_hash = ?").bind(await sha256Hex(token)).run();
  }
  return jsonResponse({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
}