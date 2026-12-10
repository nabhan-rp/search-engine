export async function onRequest(context) {
  const req = context.request;
  const url = new URL(req.url);
  const host = url.hostname;
  const viaProxy = req.headers.get("X-Proxy-Origin") === "vz-wildcard-proxy";

  if (url.pathname === "/docs" || url.pathname.startsWith("/docs/")) {
    return new Response("Not Found", { status: 404 });
  }

  if (host.endsWith(".pages.dev") && !viaProxy) {
    return new Response("Not Found", { status: 404 });
  }

  return context.next();
}
