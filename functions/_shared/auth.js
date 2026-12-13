export const SESSION_COOKIE = "vz_search_session";
export const OIDC_ISSUER = "https://accounts.vz.gay";
export const OIDC_CLIENT_ID = "vzsearch";

export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  });
}

export function getDatabase(env) {
  return env.SEARCH_DB && typeof env.SEARCH_DB.prepare === "function" ? env.SEARCH_DB : null;
}

export async function sha256Hex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function randomToken(size = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return base64UrlEncode(bytes);
}

export function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function getCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

export function getRequestOrigin(request) {
  const requestUrl = new URL(request.url);
  if (
    request.headers.get("X-Proxy-Origin") !== "vz-wildcard-proxy" ||
    !requestUrl.hostname.endsWith(".pages.dev")
  ) {
    return requestUrl.origin;
  }

  const forwardedHost = request.headers.get("X-Forwarded-Host") || "";
  const forwardedProto = request.headers.get("X-Forwarded-Proto") || "";
  if (
    !forwardedHost ||
    /[\s,/@\\]/.test(forwardedHost) ||
    (forwardedProto && forwardedProto !== "https")
  ) {
    throw new Error("Invalid forwarded request origin");
  }

  const forwardedUrl = new URL(`${requestUrl.protocol}//${forwardedHost}`);
  if (
    requestUrl.protocol !== "https:" ||
    forwardedUrl.protocol !== "https:" ||
    forwardedUrl.username ||
    forwardedUrl.password ||
    forwardedUrl.pathname !== "/" ||
    forwardedUrl.search ||
    forwardedUrl.hash
  ) {
    throw new Error("Invalid forwarded request origin");
  }
  return forwardedUrl.origin;
}

export function sessionCookie(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function isSameOriginMutation(request) {
  const origin = request.headers.get("Origin");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite && fetchSite !== "same-origin") return false;
  try {
    return origin === getRequestOrigin(request);
  } catch {
    return false;
  }
}

export async function getSession(request, env) {
  const db = getDatabase(env);
  const token = getCookie(request, SESSION_COOKIE);
  if (!db || !token) return null;

  const sessionHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT owner_sub, display_name, email, expires_at
       FROM auth_sessions WHERE session_hash = ? AND expires_at > ? LIMIT 1`
    )
    .bind(sessionHash, Math.floor(Date.now() / 1000))
    .first();

  if (!row) return null;
  return { sub: row.owner_sub, name: row.display_name || "", email: row.email || "" };
}

export function getOidcSettings(env) {
  const issuer = (env.OIDC_ISSUER_URL || OIDC_ISSUER).replace(/\/+$/, "");
  const clientId = env.OIDC_CLIENT_ID || OIDC_CLIENT_ID;
  return { issuer, clientId };
}