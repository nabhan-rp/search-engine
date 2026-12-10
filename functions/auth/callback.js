import { finishOidcLogin } from "../_shared/oidc.js";

export async function onRequestGet(context) {
  return finishOidcLogin(context.request, context.env);
}