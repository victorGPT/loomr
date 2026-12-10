import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { nextSnoozeExpiry } from "../../mods/spec01-panel/panel.js";
import { SNOOZE_KEY, snoozeStore } from "./snooze.js";
import { ORCH_FEED_LIMIT, ORCH_LIST_MS, ORCH_POLL_MS, orchKey, pendingOf, pickOrch, prunePending } from "./orch.js";

const POLL_MS = 3000;

export async function api(path, body) {
  const r = await fetch(path, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, error: "HTTP " + r.status }));
  if (!r.ok || j.ok === false) throw Object.assign(new Error(j.error || "HTTP " + r.status), { step: j.step });
  return j;
}

// One picture into the paste folder (POST /api/orch/upload, raw body). XHR for upload progress: onProgress(0..1).
// Resolves {path, name, url}; rejects with the server's error. `signal` aborts it.
export function uploadImage(file, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", "/api/orch/upload");
    x.setRequestHeader("content-type", file.type);
    x.setRequestHeader("x-filename", encodeURIComponent(file.name || "image"));
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => {
      let j = null; try { j = JSON.parse(x.responseText); } catch {}
      if (x.status === 200 && j?.ok) resolve(j); else reject(new Error(j?.error || "HTTP " + x.status));
    };
    x.onerror = () => reject(new Error("Upload failed"));
    x.onabort = () => reject(Object.assign(new Error("Upload cancelled"), { aborted: true }));
    signal?.addEventListener("abort", () => x.abort(), { once: true });
    x.send(file);
  });
}

export const useMedia = (query) => useSyncExternalStore(
  (cb) => { const m = matchMedia(query); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
  () => matchMedia(query).matches,
);

// Light-first (Flockbook paper): the system scheme never forces dark; only the header toggle does.
export function useTheme() {
  const [mode, setMode] = useState(() => localStorage.getItem("loomr.theme") || "light");
  const dark = mode === "dark";
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#161616" : "#ffffff");
  }, [dark]);
  return { dark, toggle: () => { const next = dark ? "light" : "dark"; localStorage.setItem("loomr.theme", next); setMode(next); } };
}

export function useSnooze() {
  const store = useRef(null);
  store.current ??= snoozeStore(localStorage);
  const [map, setMap] = useState(() => store.current.prune());
  useEffect(() => {
    const at = nextSnoozeExpiry(map);
    if (at == null) return;
    const t = setTimeout(() => setMap(store.current.prune()), Math.min(Math.max(0, at - Date.now()) + 50, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [map]);
  useEffect(() => {
    const sync = (e) => { if (e.key === SNOOZE_KEY) setMap(store.current.read()); };
    addEventListener("storage", sync);
    return () => removeEventListener("storage", sync);
  }, []);
  return {
    map,
    snooze: (thread, ms) => setMap(store.current.snooze(thread, ms)),
    unsnooze: (thread) => setMap(store.current.unsnooze(thread)),
  };
}

export function useFeed() {
  const [repo, setRepoState] = useState(() => localStorage.getItem("loomr.repo") || "");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const etag = useRef(null);
  const load = useCallback(async (force = false) => {
    if (!force && document.hidden) return;
    try {
      const r = await fetch("/api/state" + (repo ? "?repo=" + encodeURIComponent(repo) : ""), { headers: etag.current && !force ? { "if-none-match": etag.current } : {} });
      if (r.status === 404 && repo) { localStorage.setItem("loomr.repo", ""); return setRepoState(""); }
      if (r.status === 304) return;
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "HTTP " + r.status);
      etag.current = r.headers.get("etag");
      setData(body); setError(null);
    } catch (err) { setError(err.message); }
  }, [repo]);
  useEffect(() => {
    etag.current = null; load(true);
    const t = setInterval(load, POLL_MS), vis = () => { if (!document.hidden) load(true); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [load]);
  return { data, error, repo, setRepo: (r) => { localStorage.setItem("loomr.repo", r); setRepoState(r); }, reload: () => load(true) };
}

export function useChat() {
  const [s, setS] = useState({ repo: localStorage.getItem("loomr.chat.repo") || "", agent: "claude", msgs: [], draft: "", waiting: false, note: "", link: "idle" });
  const es = useRef(null), cur = useRef(s.repo);
  const patch = (p) => setS((o) => ({ ...o, ...(typeof p === "function" ? p(o) : p) }));
  const sync = async (repo) => {
    try {
      const j = await api("/api/chat/history?repo=" + encodeURIComponent(repo));
      if (repo !== cur.current) return;
      const last = j.messages.at(-1)?.ts ?? "";
      patch((o) => ({ msgs: [...j.messages, ...o.msgs.filter((m) => m.ts > last)], agent: j.agent, waiting: j.busy, draft: j.draft || "" }));
    } catch (err) { patch({ note: "Read failed · " + err.message }); }
  };
  const open = useCallback((repo) => {
    es.current?.close(); cur.current = repo;
    setS((o) => ({ ...o, repo, msgs: [], draft: "", waiting: false, note: "", link: "connecting" }));
    if (!repo) return;
    const src = (es.current = new EventSource("/api/chat/stream?repo=" + encodeURIComponent(repo)));
    src.onopen = () => { patch({ link: "open" }); sync(repo); };
    src.onerror = () => { patch({ link: "error" }); if (src.readyState === EventSource.CLOSED) setTimeout(() => { if (es.current === src) open(repo); }, 3000); };
    src.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === "delta") patch((o) => ({ draft: o.draft + m.text }));
      else if (m.type === "human") patch((o) => ({ msgs: [...o.msgs, m], waiting: true, note: "" }));
      else if (m.type === "assistant") patch((o) => ({ msgs: [...o.msgs, m], draft: "", waiting: false }));
      else if (m.type === "error") patch({ draft: "", waiting: false, note: "Orch error · " + m.text });
      else if (m.type === "reset") patch({ msgs: [], draft: "", waiting: false, note: "New session started" });
    };
  }, []);
  useEffect(() => () => es.current?.close(), []);
  const post = async (action, body) => {
    try { return await api("/api/chat/" + action, { repo: cur.current, ...body }); }
    catch (err) { patch({ note: action + " failed · " + err.message }); return null; }
  };
  return { ...s, open, pick: (r) => { localStorage.setItem("loomr.chat.repo", r); open(r); }, send: (text) => post("send", { text }), reset: async (agent) => { const j = await post("reset", agent ? { agent } : {}); if (j) patch({ agent: j.agent }); } };
}

// The Chat tab's live Herdr orchestrator for a repo: /api/orch/list picks it (guarded first), /api/orch/feed is polled
// every ORCH_POLL_MS with an ETag while the page is visible, /api/orch/send types into it. No live one: list stays [].
const ORCH_BLANK = { loaded: false, list: [], terminal: null, rows: [], status: null, error: null, fed: false, pending: [], note: "" };
export function useOrch(repo) {
  const [s, setS] = useState(() => ({ ...ORCH_BLANK, repo }));
  const cur = useRef({ repo, terminal: null }), rows = useRef([]), etag = useRef(null);
  cur.current.repo = repo; cur.current.terminal = s.repo === repo ? s.terminal : null; rows.current = s.rows;
  const patch = (p) => setS((o) => ({ ...o, ...(typeof p === "function" ? p(o) : p) }));

  useEffect(() => {
    setS({ ...ORCH_BLANK, repo });
    if (!repo) return;
    let dead = false;
    const load = async (force = false) => {
      if (!force && document.hidden) return;
      try {
        const j = await api("/api/orch/list?repo=" + encodeURIComponent(repo));
        if (dead) return;
        const list = Array.isArray(j.orchestrators) ? j.orchestrators : [];
        setS((o) => {
          const terminal = pickOrch(list, o.terminal, localStorage.getItem(orchKey(repo)));
          return terminal === o.terminal ? { ...o, loaded: true, list } : { ...o, ...ORCH_BLANK, repo, loaded: true, list, terminal };
        });
      } catch { if (!dead) patch((o) => (o.loaded ? {} : { loaded: true })); }
    };
    load(true);
    const t = setInterval(load, ORCH_LIST_MS), vis = () => { if (!document.hidden) load(true); };
    document.addEventListener("visibilitychange", vis);
    return () => { dead = true; clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [repo]);

  const terminal = s.repo === repo ? s.terminal : null;
  const pull = useCallback(async (force = false) => {
    if (!terminal || (!force && document.hidden)) return;
    try {
      const r = await fetch("/api/orch/feed?terminal=" + encodeURIComponent(terminal) + "&limit=" + ORCH_FEED_LIMIT, { headers: etag.current && !force ? { "if-none-match": etag.current } : {} });
      if (cur.current.terminal !== terminal || r.status === 304) return;
      const j = await r.json().catch(() => ({ ok: false, error: "HTTP " + r.status }));
      if (cur.current.terminal !== terminal) return;
      etag.current = r.headers.get("etag");
      if (!j.ok) return patch({ error: j.error || "HTTP " + r.status, fed: true });
      patch((o) => ({ rows: j.rows ?? [], status: j.status ?? o.status, error: null, fed: true, pending: prunePending(o.pending, j.rows ?? []) }));
    } catch (err) { if (cur.current.terminal === terminal) patch({ error: err.message }); }
  }, [terminal]);
  useEffect(() => {
    etag.current = null;
    if (!terminal) return;
    pull(true);
    const t = setInterval(pull, ORCH_POLL_MS), vis = () => { if (!document.hidden) pull(true); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [pull]);

  // files: uploaded pictures ({path, url}); with them the text may be empty.
  const send = async (text, files = []) => {
    const t = cur.current.terminal;
    if (!t) return false;
    const p = pendingOf(rows.current, text, Date.now(), files);
    patch((o) => ({ pending: [...o.pending, p], note: "" }));
    try {
      await api("/api/orch/send", { terminal: t, text, ...(files.length ? { files: files.map((f) => f.path) } : {}) });
      etag.current = null; pull(true); setTimeout(() => pull(true), 900);
      return true;
    } catch (err) {
      patch((o) => ({ pending: o.pending.filter((x) => x.id !== p.id), note: "Send failed → " + t + " · " + err.message }));
      return false;
    }
  };
  const select = (t) => {
    if (!t || t === cur.current.terminal || !s.list.some((o) => o.terminal === t)) return;
    localStorage.setItem(orchKey(repo), t);
    patch((o) => ({ ...ORCH_BLANK, repo: o.repo, loaded: true, list: o.list, terminal: t }));
  };
  const view = s.repo === repo ? s : { ...ORCH_BLANK, repo }, live = view.list.find((o) => o.terminal === terminal) ?? null;
  return { ...view, repo, terminal, live, status: view.status ?? live?.status ?? null, send, select, reload: () => pull(true) };
}

export function useTerminal(id, auto = false) {
  const [s, setS] = useState({ text: "", error: null, loading: false, first: true });
  const cur = useRef(id); cur.current = id;
  const read = useCallback(async () => {
    if (!id) return;
    setS((o) => ({ ...o, loading: true }));
    try {
      const j = await api("/api/terminal?id=" + encodeURIComponent(id));
      if (cur.current === id) setS((o) => ({ text: j.text || "(empty screen)", error: null, loading: false, first: !o.text }));
    } catch (err) { if (cur.current === id) setS((o) => ({ ...o, error: err.message, loading: false })); }
  }, [id]);
  useEffect(() => { setS({ text: "", error: null, loading: Boolean(id), first: true }); read(); }, [read]);
  useEffect(() => { if (!auto || !id) return; const t = setInterval(() => { if (!document.hidden) read(); }, POLL_MS); return () => clearInterval(t); }, [auto, read]);
  return { ...s, read };
}

export function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const ta = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
  ta.style.cssText = "position:fixed;opacity:0";
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
  const ok = document.execCommand("copy"); ta.remove();
  return ok ? Promise.resolve() : Promise.reject(new Error("execCommand copy refused"));
}
