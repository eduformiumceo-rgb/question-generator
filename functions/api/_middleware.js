/* Turns away sign-ins that belong to deleted or removed accounts. Login tokens last 30 days, so without this
   a phone that is still signed in could keep writing data after the account is gone.
   Everything else passes straight through, and so does a request if the check itself cannot run. */
function sessionEnv(raw, request) {
  const dev = new URL(request.url).hostname.startsWith("dev.");
  const pick = (name) => (dev ? raw[`DEV_${name}`] : raw[`PROD_${name}`] || raw[name]);
  return { ...raw, SUPABASE_URL: pick("SUPABASE_URL"), SUPABASE_SERVICE_KEY: pick("SUPABASE_SERVICE_KEY"), JWT_SECRET: pick("JWT_SECRET") };
}
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function userId(env, request) {
  try {
    const [h, b, sig] = (request.headers.get("Authorization") || "").replace(/^Bearer /, "").split(".");
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(env.JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify("HMAC", key, bytes(sig), enc.encode(`${h}.${b}`)))) return null;
    const p = JSON.parse(new TextDecoder().decode(bytes(b)));
    return p.exp && p.exp < Date.now() / 1000 ? null : p.sub || null;
  } catch { return null; }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function onRequest(context) {
  const { request } = context;
  try {
    if (request.method !== "OPTIONS" && request.headers.get("Authorization")) {
      const env = sessionEnv(context.env, request);
      const id = await userId(env, request);
      if (id && UUID.test(id)) {
        const res = await fetch(`${env.SUPABASE_URL}/rest/v1/users?id=eq.${id}&select=is_deleted&limit=1`, {
          headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` },
        });
        const rows = res.ok ? await res.json() : [];
        if (rows?.[0]?.is_deleted === true) {
          return new Response(JSON.stringify({ error: "This account has been deleted." }), {
            status: 401, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          });
        }
      }
    }
  } catch (e) { console.error("[account check]", e?.message || e); }
  return context.next();
}
