import {
  base64UrlDecode,
  base64UrlEncode,
  getDatabase,
  getOidcSettings,
  getRequestOrigin,
  randomToken,
  sessionCookie,
  sha256Hex
} from "./auth.js";

const AUTHORIZATION_TTL_SECONDS = 600;
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;

async function getDiscovery(issuer) {
  const response = await fetch(`${issuer}/.well-known/openid-configuration`, {
    headers: { Accept: "application/json" },
    cf: { cacheTtl: 300 }
  });
  if (!response.ok) throw new Error("OIDC discovery unavailable");
  const config = await response.json();
  if (config.issuer !== issuer) throw new Error("OIDC issuer mismatch");

  for (const endpoint of [config.authorization_endpoint, config.token_endpoint, config.jwks_uri]) {
    const parsed = new URL(endpoint || "");
    if (parsed.protocol !== "https:" || parsed.origin !== issuer) {
      throw new Error("Unexpected OIDC endpoint");
    }
  }
  return config;
}

export async function beginOidcLogin(request, env) {
  const db = getDatabase(env);
  if (!db) return new Response(null, { status: 303, headers: { Location: "/?account_status=unavailable" } });

  const { issuer, clientId } = getOidcSettings(env);
  const discovery = await getDiscovery(issuer);
  const redirectUri = env.OIDC_REDIRECT_URI || new URL("/auth/callback", getRequestOrigin(request)).toString();
  const callbackUrl = new URL(redirectUri);
  if (
    (callbackUrl.protocol !== "https:" && callbackUrl.hostname !== "localhost") ||
    callbackUrl.origin !== getRequestOrigin(request) ||
    callbackUrl.pathname !== "/auth/callback" ||
    callbackUrl.search ||
    callbackUrl.hash
  ) {
    throw new Error("Invalid OIDC callback URL");
  }
  const state = randomToken(32);
  const nonce = randomToken(32);
  const verifier = randomToken(48);
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  );
  const codeChallenge = base64UrlEncode(digest);
  const expiresAt = Math.floor(Date.now() / 1000) + AUTHORIZATION_TTL_SECONDS;

  await db
    .prepare(
      `INSERT INTO oidc_authorizations (state_hash, code_verifier, nonce, redirect_uri, expires_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(await sha256Hex(state), verifier, nonce, redirectUri, expiresAt)
    .run();
  await db.prepare("DELETE FROM oidc_authorizations WHERE expires_at <= ?").bind(Math.floor(Date.now() / 1000)).run();
  await db.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").bind(Math.floor(Date.now() / 1000)).run();

  const authorizeUrl = new URL(discovery.authorization_endpoint);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("scope", "openid profile email");
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("nonce", nonce);
  authorizeUrl.searchParams.set("code_challenge", codeChallenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");

  return Response.redirect(authorizeUrl.toString(), 302);
}

export async function finishOidcLogin(request, env) {
  const db = getDatabase(env);
  if (!db) return accountRedirect("unavailable");

  const url = new URL(request.url);
  if (url.searchParams.has("error")) {
    const deniedState = url.searchParams.get("state") || "";
    if (deniedState) {
      await db.prepare("DELETE FROM oidc_authorizations WHERE state_hash = ?").bind(await sha256Hex(deniedState)).run();
    }
    return accountRedirect("cancelled");
  }
  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  if (!code || !state || code.length > 4096 || state.length > 256) return accountRedirect("failed");

  const stateHash = await sha256Hex(state);
  const authorization = await db
    .prepare(
      `DELETE FROM oidc_authorizations
       WHERE state_hash = ? AND expires_at > ?
       RETURNING code_verifier, nonce, redirect_uri`
    )
    .bind(stateHash, Math.floor(Date.now() / 1000))
    .first();
  if (!authorization) return accountRedirect("failed");
  const callbackUrl = new URL(authorization.redirect_uri);
  if (callbackUrl.origin !== getRequestOrigin(request) || callbackUrl.pathname !== url.pathname) {
    console.error("OIDC callback rejected", "request origin does not match stored redirect URI");
    return accountRedirect("failed");
  }

  try {
    const { issuer, clientId } = getOidcSettings(env);
    const discovery = await getDiscovery(issuer);
    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: authorization.redirect_uri,
      code_verifier: authorization.code_verifier
    });
    const tokenResponse = await fetch(discovery.token_endpoint, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenBody
    });
    if (!tokenResponse.ok) return accountRedirect("failed");
    const tokens = await tokenResponse.json();
    if (typeof tokens.id_token !== "string") return accountRedirect("failed");

    const claims = await validateIdToken(tokens.id_token, discovery.jwks_uri, {
      issuer,
      clientId,
      nonce: authorization.nonce
    });
    const sessionToken = randomToken(32);
    const now = Math.floor(Date.now() / 1000);
    await db
      .prepare(
        `INSERT INTO auth_sessions (session_hash, owner_sub, display_name, email, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(
        await sha256Hex(sessionToken),
        claims.sub,
        String(claims.name || claims.preferred_username || "").slice(0, 120),
        String(claims.email || "").slice(0, 254),
        new Date().toISOString(),
        now + SESSION_TTL_SECONDS
      )
      .run();

    return new Response(null, {
      status: 303,
      headers: {
        Location: "/?account_status=signed_in",
        "Cache-Control": "no-store",
        "Set-Cookie": sessionCookie(sessionToken, SESSION_TTL_SECONDS)
      }
    });
  } catch (error) {
    console.error("OIDC sign-in failed", error instanceof Error ? error.message : "unknown");
    return accountRedirect("failed");
  }
}

async function validateIdToken(token, jwksUri, expected) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed ID token");
  const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
  if (header.alg !== "ES256" || typeof header.kid !== "string") throw new Error("Unsupported ID token");

  const response = await fetch(jwksUri, { headers: { Accept: "application/json" }, cf: { cacheTtl: 300 } });
  if (!response.ok) throw new Error("OIDC keys unavailable");
  const keys = (await response.json()).keys;
  const jwk = Array.isArray(keys) ? keys.find((key) => key.kid === header.kid && key.kty === "EC") : null;
  if (!jwk) throw new Error("OIDC signing key not found");

  const publicKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );
  const signedContent = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const validSignature = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    base64UrlDecode(parts[2]),
    signedContent
  );
  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!validSignature || claims.iss !== expected.issuer || !audiences.includes(expected.clientId)) {
    throw new Error("Invalid ID token");
  }
  if (audiences.length > 1 && claims.azp !== expected.clientId) throw new Error("Invalid authorized party");
  if (
    !Number.isFinite(claims.exp) ||
    !Number.isFinite(claims.iat) ||
    claims.exp <= now ||
    claims.iat > now + 60 ||
    (Number.isFinite(claims.nbf) && claims.nbf > now + 60)
  ) {
    throw new Error("Expired ID token");
  }
  if (claims.nonce !== expected.nonce || typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 160) {
    throw new Error("Invalid ID token claims");
  }
  return claims;
}

function accountRedirect(status) {
  return new Response(null, {
    status: 303,
    headers: { Location: `/?account_status=${encodeURIComponent(status)}`, "Cache-Control": "no-store" }
  });
}