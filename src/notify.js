/** Bell icon and notifications panel: the admin's messages, read and removed separately in each app. */
import { getToken } from "./auth.js";

const API = "/api/notifications";
const EVERY = 20_000;

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const button = (cls, text, on) => { const b = el("button", cls, text); b.type = "button"; if (on) b.addEventListener("click", on); return b; };

async function call(path = "", body, token = getToken()) {
  const res = await fetch(API + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not reach the server. Check your internet and try again.");
  return data;
}

/* The day group and the short time shown on a row. */
export function when(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { group: "Earlier", short: "", full: "" };
  const clock = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
  const full = `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })} at ${clock}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return { group: "Today", short: clock, full };
  if (d.toDateString() === yesterday.toDateString()) return { group: "Yesterday", short: clock, full };
  return { group: "Earlier", short: day, full };
}

/* ── sound: two soft notes. Browsers allow it only after the person has touched the page. ── */
let audio = null;
function chime() {
  try {
    if (!audio || audio.state !== "running") return;
    const t = audio.currentTime + 0.01;
    [[880, 0], [1318.5, 0.13]].forEach(([f, d]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.22, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.32);
      o.connect(g); g.connect(audio.destination); o.start(t + d); o.stop(t + d + 0.35);
    });
  } catch { /* no sound on this device */ }
}
function unlockSound() {
  try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch { /* ignore */ }
}

/* ── alerts when the app is closed ── */
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const installed = () => { try { return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; } catch { return false; } };
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const keyBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function register(pushKey) {
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error("Reload the page once and try again.")), 8000))]);
  let sub = await reg.pushManager.getSubscription();
  const old = sub?.options?.applicationServerKey;
  if (old && String(new Uint8Array(old)) !== String(keyBytes(pushKey))) { await sub.unsubscribe(); sub = null; }   // keys were changed
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) });
  const j = sub.toJSON();
  await call("/subscribe", { endpoint: j.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth });
}

/* On sign out this device stops getting alerts. Never blocks signing out. */
export async function disableNotifications() {
  const token = getToken();
  try {
    const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
    if (!sub) return;
    await call("/unsubscribe", { endpoint: sub.endpoint }, token).catch(() => {});
    await sub.unsubscribe();
  } catch { /* nothing to turn off */ }
}

let mounted = null;
export function mountNotifications(host, user) {
  mounted?.();
  const bell = host.querySelector("#sbn-bell"), badge = host.querySelector("#sbn-badge");
  if (!bell || !badge) return () => {};
  const cacheKey = `sms_sbn_${user?.id || "me"}`;   // "sms_" keys are cleared on sign out
  let items = [], pushKey = "", error = "", loaded = false, openId = null, confirmId = null, find = "", panel = null, registered = false, pushNote = "";
  try { items = JSON.parse(localStorage.getItem(cacheKey) || "[]"); loaded = items.length > 0; } catch { items = []; }
  const save = () => { try { localStorage.setItem(cacheKey, JSON.stringify(items)); } catch { /* storage full */ } };
  const unread = () => items.filter((i) => !i.read).length;

  function paintBadge() {
    const n = unread();
    badge.textContent = n > 9 ? "9+" : String(n);
    badge.hidden = !n;
    bell.setAttribute("aria-label", n ? `Notifications, ${n} new` : "Notifications");
  }

  async function load() {
    if (!navigator.onLine) return;
    try {
      const data = await call();
      const known = new Set(items.map((i) => i.id));
      const fresh = data.items.some((i) => !i.read && !known.has(i.id));
      const changed = JSON.stringify(data.items) !== JSON.stringify(items) || !!error || !loaded || data.pushKey !== pushKey;
      items = data.items; pushKey = data.pushKey || ""; error = ""; loaded = true; save(); paintBadge();
      if (fresh) chime();
      if (changed) paint();
      if (pushKey && !registered && canPush() && Notification.permission === "granted") { registered = true; register(pushKey).catch(() => { registered = false; }); }
    } catch (e) { error = e.message; loaded = true; paint(); }
  }

  function toggle(n) {
    confirmId = null;
    openId = openId === n.id ? null : n.id;
    if (!n.read) { n.read = true; save(); paintBadge(); call("/read", { ids: [n.id] }).catch(() => {}); }
    paint();
    panel?.querySelector(`[data-id="${n.id}"]`)?.focus();
  }
  async function remove(n) {
    if (confirmId !== n.id) { confirmId = n.id; return paint(); }   // second tap removes
    try { await call("/remove", { id: n.id }); items = items.filter((x) => x.id !== n.id); error = ""; save(); paintBadge(); }
    catch { error = "That message could not be removed. Check your internet and try again."; }
    paint();
  }
  function readAll() {
    items.forEach((i) => { i.read = true; }); save(); paintBadge(); paint();
    call("/read", { all: true }).catch((e) => { error = e.message; paint(); });
  }
  async function turnOn() {
    try {
      if (isIOS() && !installed()) pushNote = "On iPhone and iPad, first add this app to your Home Screen (Share, then Add to Home Screen), then open it from there.";
      else if ((await Notification.requestPermission()) !== "granted") pushNote = "Notifications were not allowed. You can allow them in your browser's site settings.";
      else { await register(pushKey); registered = true; pushNote = "Notifications are on for this device."; }
    } catch (e) { pushNote = e.message || "This browser could not turn notifications on."; }
    paint();
  }

  function row(n) {
    const t = when(n.at), isOpen = openId === n.id;
    const li = el("li", n.read ? "sbn-item" : "sbn-item is-new");
    const head = button("sbn-row", null, () => toggle(n));
    head.dataset.id = n.id; head.setAttribute("aria-expanded", String(isOpen));
    const top = el("span", "sbn-line");
    top.append(el("span", "sbn-title", n.title), el("span", "sbn-time", (n.read ? "" : "New · ") + t.short));
    head.append(top);
    if (!isOpen && n.body) head.append(el("span", "sbn-peek", n.body));
    li.append(head);
    if (isOpen) {
      const full = el("div", "sbn-full");
      if (n.body) full.append(el("p", null, n.body));
      full.append(el("div", "sbn-muted", `From Eduformium · Sent ${t.full}`), button("sbn-link sbn-remove", confirmId === n.id ? "Tap again to remove" : "Remove", () => remove(n)));
      li.append(full);
    }
    return li;
  }

  function paintList(box) {
    box.replaceChildren();
    const wanted = find.trim().toLowerCase();
    const shown = items.filter((n) => !wanted || `${n.title} ${n.body}`.toLowerCase().includes(wanted));
    if (!loaded) box.append(el("p", "sbn-muted", navigator.onLine ? "Loading…" : "Connect to the internet to see your messages."));
    else if (!items.length && !error) box.append(el("p", "sbn-empty", "Nothing yet. Messages from Eduformium appear here."));
    else if (wanted && !shown.length) box.append(el("p", "sbn-muted", `No message matches "${find.trim()}".`));
    let group = "", ul = null;
    shown.forEach((n) => {
      const g = when(n.at).group;
      if (g !== group) { group = g; ul = el("ul", "sbn-card"); box.append(el("h3", "sbn-group", g), ul); }
      ul.append(row(n));
    });
    if (error) { const p = el("p", "sbn-error", error); p.setAttribute("role", "alert"); box.append(p); }
  }

  function paint() {
    if (!panel) return;
    const head = el("div", "sbn-head");
    head.append(el("h2", null, "Notifications"));
    if (unread()) head.append(button("sbn-link", "Mark all as read", readAll));
    head.append(button("sbn-close", "✕", close));
    head.lastChild.setAttribute("aria-label", "Close notifications");
    const body = el("div", "sbn-body");
    const addFirst = isIOS() && !installed();   // iPhones offer no alerts until the app is on the Home Screen
    if (pushKey && (addFirst || (canPush() && (Notification.permission !== "granted" || pushNote)))) {
      const card = el("div", "sbn-card sbn-push");
      if (pushNote) card.append(el("span", "sbn-muted", pushNote));
      else if (addFirst) card.append(el("span", "sbn-muted", "To get alerts on iPhone or iPad, add this app to your Home Screen (Share, then Add to Home Screen) and open it from there."));
      else if (Notification.permission === "denied") card.append(el("span", "sbn-muted", "Browser notifications are blocked. Allow them in your browser's site settings."));
      else card.append(el("span", "sbn-muted", "Get alerted even when the app is closed."), button("sbn-link", "Turn on notifications", turnOn));
      body.append(card);
    }
    const box = el("div");
    if (items.length > 5 || find) {
      const search = el("input", "sbn-search");
      search.type = "search"; search.placeholder = "Search messages"; search.value = find;
      search.setAttribute("aria-label", "Search messages");
      search.addEventListener("input", () => { find = search.value; paintList(box); });
      body.append(search);
    }
    paintList(box);
    body.append(box);
    const scrolled = panel.querySelector(".sbn-body")?.scrollTop || 0;
    panel.replaceChildren(head, body);
    body.scrollTop = scrolled;
  }

  function close() {
    panel?.remove(); panel = null; openId = confirmId = null; pushNote = "";
    bell.setAttribute("aria-expanded", "false");
  }
  function open() {
    if (panel) return;
    panel = el("div", "sbn-panel");
    panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Notifications"); panel.tabIndex = -1;
    panel.addEventListener("click", (e) => e.stopPropagation());   // a repaint must not count as a click outside
    document.body.append(panel);
    bell.setAttribute("aria-expanded", "true");
    paint(); panel.focus(); load();
  }

  const onBell = (e) => { e.stopPropagation(); if (panel) close(); else open(); };
  const onOutside = (e) => { if (panel && !bell.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === "Escape" && panel) { close(); bell.focus(); } };
  const onShow = () => { if (document.visibilityState === "visible") load(); };
  const onWorker = ({ data }) => {
    if (data?.type === "sba-notify") load();
    if (data?.type === "sba-open-notifications") { open(); load(); }
  };
  bell.addEventListener("click", onBell);
  document.addEventListener("click", onOutside);
  document.addEventListener("keydown", onKey);
  document.addEventListener("pointerdown", unlockSound, { once: true });
  document.addEventListener("visibilitychange", onShow);
  window.addEventListener("online", load);
  navigator.serviceWorker?.addEventListener("message", onWorker);
  const timer = setInterval(onShow, EVERY);
  paintBadge(); load();

  // opened by tapping a notification while the app was closed
  const url = new URL(window.location.href);
  if (url.searchParams.get("open") === "notifications") {
    url.searchParams.delete("open");
    history.replaceState(history.state, "", url);
    open();
  }

  mounted = () => {
    close(); clearInterval(timer);
    bell.removeEventListener("click", onBell);
    document.removeEventListener("click", onOutside);
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("visibilitychange", onShow);
    window.removeEventListener("online", load);
    navigator.serviceWorker?.removeEventListener("message", onWorker);
    mounted = null;
  };
  return mounted;
}
