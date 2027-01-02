/**
 * Cloudflare Pages Function — Assessment Studio notifications.
 * Shows the messages the admin sends from the Lesson Planner admin page (table `broadcasts`, same Supabase project).
 * Read, removed and push-device data live in the app's own tables (supabase/005_notifications.sql).
 *
 *   GET  /api/notifications              → { items, unread, pushKey }
 *   POST /api/notifications/read         { ids:[...] } or { all:true }
 *   POST /api/notifications/remove       { id }
 *   POST /api/notifications/subscribe    { endpoint, p256dh, auth }
 *   POST /api/notifications/unsubscribe  { endpoint }
 *
 * ENV: the same Supabase + JWT variables as /api/auth. For alerts while the app is closed, also VAPID_PUBLIC_KEY,
 * with exactly the same value as in the Lesson Planner project (that project does the sending).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEEP = 100;
const APP = "questions";

function resolveEnv(raw, request) {
  const dev = new URL(request.url).hostname.startsWith("dev.");
  const pick = (n) => (dev ? raw[`DEV_${n}`] : raw[`PROD_${n}`] || raw[n]);
  return { ...raw, SUPABASE_URL: pick("SUPABASE_URL"), SUPABASE_SERVICE_KEY: pick("SUPABASE_SERVICE_KEY"), JWT_SECRET: pick("JWT_SECRET") };
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function userOf(request, env) {
  try {
    const [h, b, sig] = (request.headers.get("Authorization") || "").replace(/^Bearer /, "").split(".");
    const enc = new TextEncoder();
    const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", enc.encode(env.JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify("HMAC", key, bytes(sig), enc.encode(`${h}.${b}`)))) return null;
    const p = JSON.parse(new TextDecoder().decode(bytes(b)));
    // same rule as /api/sba: must expire, and single-purpose tokens (password reset) are not logins
    if (typeof p.exp !== "number" || p.exp < Date.now() / 1000 || p.purpose) return null;
    return p.sub ? String(p.sub) : null;
  } catch { return null; }
}

async function sb(env, path, opts = {}) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1${path}`, {
    ...opts,
    headers: { "Content-Type": "application/json", apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, Prefer: "return=minimal", ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new Error(data?.message || `Supabase ${res.status}`);
  return data;
}

const list = (v) => (Array.isArray(v) ? v.map(String) : []);
const upsert = (env, table, key, row) => sb(env, `/${table}?on_conflict=${key}`, { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
const getState = async (env, uid) => (await sb(env, `/questions_notif_state?user_id=eq.${encodeURIComponent(uid)}&select=*&limit=1`))?.[0] || {};

export async function onRequest(context) {
  const { request } = context;
  const env = resolveEnv(context.env, request);
  try {
    const uid = await userOf(request, env);
    if (!uid) return json({ error: "Authentication required." }, 401);
    const action = new URL(request.url).pathname.replace(/^\/api\/notifications\/?/, "").replace(/\/$/, "");

    if (request.method === "GET" && !action) {
      const [rows, state] = await Promise.all([sb(env, "/broadcasts?select=*&order=created_at.desc&limit=200"), getState(env, uid)]);
      const readAt = Date.parse(state.read_all_at || 0) || 0, read = new Set(list(state.read_ids)), hidden = new Set(list(state.hidden));
      const mine = (rows || []).filter((n) => (n.apps || ["planner"]).includes(APP)).slice(0, 30);   // the admin chooses the apps
      const items = mine.filter((n) => !hidden.has(n.id)).map((n) => ({ id: n.id, title: n.title, body: n.body || "", at: n.created_at, read: read.has(n.id) || Date.parse(n.created_at) <= readAt }));
      const pushKey = String(env.VAPID_PUBLIC_KEY || "").trim().replace(/^["']|["']$/g, "").trim();
      return json({ items, unread: items.filter((i) => !i.read).length, pushKey });
    }
    if (request.method !== "POST") return json({ error: "Not found." }, 404);
    let body = {}; try { body = (await request.json()) || {}; } catch { body = {}; }

    if (action === "read") {
      if (body.all) await upsert(env, "questions_notif_state", "user_id", { user_id: uid, read_all_at: new Date().toISOString(), read_ids: [] });
      else {
        const ids = list(body.ids).filter((x) => UUID.test(x));
        if (ids.length) {
          const old = list((await getState(env, uid)).read_ids);
          await upsert(env, "questions_notif_state", "user_id", { user_id: uid, read_ids: [...new Set([...old, ...ids])].slice(-KEEP) });
        }
      }
      return json({ ok: true });
    }
    if (action === "remove") {
      const id = String(body.id || "");
      if (!UUID.test(id)) return json({ error: "That message could not be removed." }, 400);
      const old = list((await getState(env, uid)).hidden);
      await upsert(env, "questions_notif_state", "user_id", { user_id: uid, hidden: [...new Set([...old, id])].slice(-KEEP) });
      return json({ ok: true });   // only hidden for this person; everyone else still sees it
    }
    if (action === "unsubscribe") {
      if (typeof body.endpoint === "string") await sb(env, `/questions_push_subs?endpoint=eq.${encodeURIComponent(body.endpoint)}&user_id=eq.${encodeURIComponent(uid)}`, { method: "DELETE" });
      return json({ ok: true });
    }
    if (action === "subscribe") {
      const { endpoint, p256dh, auth } = body;
      if (typeof endpoint !== "string" || !/^https:\/\/[^\s]{8,900}$/.test(endpoint) || typeof p256dh !== "string" || p256dh.length < 80 || p256dh.length > 100 || typeof auth !== "string" || auth.length < 20 || auth.length > 30) {
        return json({ error: "This device could not be registered." }, 400);
      }
      await upsert(env, "questions_push_subs", "endpoint", { endpoint, user_id: uid, p256dh, auth });
      return json({ ok: true });
    }
    return json({ error: "Not found." }, 404);
  } catch (e) {
    console.error("[notifications]", e?.message || e);
    return /does not exist|schema cache|PGRST205|42P01/i.test(String(e?.message))
      ? json({ error: "Notifications are not switched on yet (run supabase/005_notifications.sql)." }, 503)
      : json({ error: "Something went wrong on our end. Please try again in a moment." }, 500);
  }
}
