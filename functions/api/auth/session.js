import { getDatabase, getSession, jsonResponse } from "../../_shared/auth.js";

export async function onRequestGet(context) {
  if (!getDatabase(context.env)) return jsonResponse({ authenticated: false, available: false });
  try {
    const user = await getSession(context.request, context.env);
    return jsonResponse({ authenticated: Boolean(user), available: true, user });
  } catch (error) {
    console.error("Could not read account session", error instanceof Error ? error.message : "unknown");
    return jsonResponse({ authenticated: false, available: false }, 503);
  }
}