import { isObj } from "./view.js";

export const TOKEN_KEYS = ["input_tokens", "cache_read_tokens", "cache_create_tokens", "output_tokens"];
const count = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const records = (text) => String(text ?? "").split("\n").map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(isObj);
const tokens = (input, read, create, output) => ({ input_tokens: count(input), cache_read_tokens: count(read), cache_create_tokens: count(create), output_tokens: count(output) });
const sumTokens = (list) => Object.fromEntries(TOKEN_KEYS.map((k) => [k, list.reduce((n, u) => n + count(u[k]), 0)]));

function claudeUsage(text) {
  const byMessage = new Map();
  records(text).forEach((e, i) => { const u = e.message?.usage; if (e.type === "assistant" && isObj(u)) byMessage.set(e.message.id ?? "line" + i, tokens(u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens, u.output_tokens)); });
  return byMessage.size ? sumTokens([...byMessage.values()]) : null;
}
function codexUsage(text) {
  let last = null;
  for (const e of records(text)) { const t = e.type === "event_msg" && e.payload?.type === "token_count" ? e.payload.info?.total_token_usage : null; if (isObj(t)) last = t; }
  return last && tokens(count(last.input_tokens) - count(last.cached_input_tokens), last.cached_input_tokens, last.cache_write_input_tokens, last.output_tokens);
}
function piUsage(text) {
  const list = records(text).filter((e) => e.type === "message" && e.message?.role === "assistant" && isObj(e.message.usage)).map(({ message: { usage: u } }) => tokens(u.input, u.cacheRead, u.cacheWrite, u.output));
  return list.length ? sumTokens(list) : null;
}
const PARSERS = { claude: claudeUsage, codex: codexUsage, pi: piUsage };
export const USAGE_ENGINES = Object.keys(PARSERS);

export const parseSessionUsage = (engine, text) => PARSERS[engine]?.(text) ?? null;

export function cacheHitRate(u) {
  const seen = count(u?.input_tokens) + count(u?.cache_read_tokens) + count(u?.cache_create_tokens);
  return seen ? Math.round((count(u.cache_read_tokens) / seen) * 1e4) / 1e4 : null;
}

export function sessionUsage(parts, wallMs = null) {
  const wall = typeof wallMs === "number" && Number.isFinite(wallMs) && wallMs >= 0 ? { wall_ms: Math.round(wallMs) } : {};
  const found = parts.filter(isObj);
  if (!found.length) return Object.keys(wall).length ? wall : null;
  const sum = sumTokens(found);
  return { ...sum, cache_hit_rate: cacheHitRate(sum), ...wall };
}

export function sumUsage(list) {
  const found = list.filter(isObj);
  if (!found.length) return null;
  const metered = found.filter((u) => TOKEN_KEYS.some((k) => typeof u[k] === "number")), sum = sumTokens(metered);
  return { attempts: found.length, metered: metered.length, tokens: TOKEN_KEYS.reduce((n, k) => n + sum[k], 0), ...sum, cache_hit_rate: cacheHitRate(sum), wall_ms: found.reduce((n, u) => n + count(u.wall_ms), 0) };
}

const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n));
const span = (ms) => (ms >= 36e5 ? (ms / 36e5).toFixed(1) + "h" : ms >= 6e4 ? Math.round(ms / 6e4) + "m" : Math.round(ms / 1e3) + "s");
export function formatUsage(u) {
  if (!isObj(u) || !u.metered) return null;
  return ["tok " + short(u.tokens), u.cache_hit_rate === null ? null : "cache " + Math.round(u.cache_hit_rate * 100) + "%", u.wall_ms ? "wall " + span(u.wall_ms) : null].filter(Boolean).join(" ");
}
