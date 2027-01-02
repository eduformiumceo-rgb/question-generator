// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import { onRequest } from "../functions/api/notifications/[[path]].js";

const SECRET = "s".repeat(40);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const head = `${b64({ alg: "HS256" })}.${b64({ sub: "u1", exp: Math.floor(Date.now() / 1000) + 600 })}`;
const token = `${head}.${createHmac("sha256", SECRET).update(head).digest("base64url")}`;
const env = { SUPABASE_URL: "https://x.test", SUPABASE_SERVICE_KEY: "k", JWT_SECRET: SECRET };
const rows = [["a", ["questions"]], ["b", ["planner", "sba"]], ["c", ["planner", "questions"]], ["d", undefined]]
  .map(([id, apps]) => ({ id, title: id, body: "", apps, created_at: "2026-01-01T00:00:00Z" }));
afterEach(() => vi.unstubAllGlobals());

describe("Assessment Studio notifications", () => {
  it("shows only messages addressed to this app, from its own tables", async () => {
    const seen = [];
    vi.stubGlobal("fetch", vi.fn(async (url) => { seen.push(String(url)); return new Response(JSON.stringify(String(url).includes("/broadcasts") ? rows : [])); }));
    const res = await onRequest({ env, request: new Request("https://q.test/api/notifications", { headers: { Authorization: `Bearer ${token}` } }) });
    expect((await res.json()).items.map((i) => i.id)).toEqual(["a", "c"]);
    expect(seen.some((u) => u.includes("/questions_notif_state"))).toBe(true);
    expect(seen.some((u) => /sba_|\/notif_state/.test(u))).toBe(false);
  });
});
