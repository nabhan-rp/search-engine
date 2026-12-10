import { beginOidcLogin } from "../../_shared/oidc.js";
import { getDatabase } from "../../_shared/auth.js";

export async function onRequestGet(context) {
  if (!getDatabase(context.env)) {
    return new Response(null, {
      status: 303,
      headers: { Location: "/?account_status=unavailable", "Cache-Control": "no-store" }
    });
  }
  try {
    return await beginOidcLogin(context.request, context.env);
  } catch (error) {
    console.error("Could not start sign-in", error instanceof Error ? error.message : "unknown");
    return new Response(null, {
      status: 303,
      headers: { Location: "/?account_status=failed", "Cache-Control": "no-store" }
    });
  }
}