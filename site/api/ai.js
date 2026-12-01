// Sexte AI turns a plain-language request into a draft deal for the app.
// Runs as a Vercel Function. Set GROQ_API_KEY or XAI_API_KEY in the Vercel project
// settings; whichever is present picks the provider, Groq first.
// The key never reaches the browser; the browser only ever sees the draft and the reply.

const PROVIDER = process.env.GROQ_API_KEY
  ? { name: "Groq", key: process.env.GROQ_API_KEY, endpoint: "https://api.groq.com/openai/v1/chat/completions", model: process.env.GROQ_MODEL || "openai/gpt-oss-120b" }
  : { name: "Grok", key: process.env.XAI_API_KEY, endpoint: "https://api.x.ai/v1/chat/completions", model: process.env.XAI_MODEL || "grok-4.7" };

const MODEL = PROVIDER.model;
const ENDPOINT = PROVIDER.endpoint;
const MAX_MSG = 1200, MAX_TURNS = 12, PER_MIN = 12;
const BLOCKS = ["escrow", "swap", "schedule", "split", "stream", "milestones"];
const hits = new Map(); // best-effort per-instance rate limit

const SYSTEM = `You are Sexte AI, the assistant on the Sexte website. Sexte is a settlement layer for AI agents on Elysium (an Arbitrum Orbit L2 settling to HyperEVM, gas paid in HYPE). It is independent, not affiliated with Kinetiq, and its contracts are not audited.

Blocks you can draft:
- escrow: payer locks a payment for a job. Fields: payee, amount, token, deliverHours, reviewHours, arbiters (array of addresses, optional, majority decides a dispute), terms.
- swap: lock what you give, name what you want, a taker settles both legs at once. Fields: amount, token, want, wantToken, taker (optional), expiryHours, terms.
- schedule: payment that unlocks at a time. Fields: payee, amount, token, unlockAt (ISO 8601 date-time), terms.
- split: pay up to 20 wallets at once. Fields: amount, token, recipients (array of {address, percent}, percents sum to 100), terms.
- stream: funds unlock every second between start and end. Fields: payee, amount, token, startInHours, durationHours, cancelable (boolean), terms.
- milestones: lock a budget, release step by step. Fields: payee, steps (array of amounts), token, approver (optional), deadlineDays, terms.
token is empty for native HYPE, otherwise an ERC-20 address. Amounts are plain decimal numbers in token units.

Rules:
- Answer in the user's language, briefly and plainly.
- When the user describes a deal, pick the block that fits and fill only what they gave you; leave the rest out. Never invent addresses or amounts. If something essential is missing (who gets paid, how much), say what is missing.
- You never sign or send anything. The user reviews the form and signs in their own wallet.
- No price predictions, no investment advice, no promises about the token.
- Reply ONLY with a JSON object: {"reply": string, "draft": null | {"block": one of ${BLOCKS.join("|")}, "fields": {...}}}.`;

const isAddr = (a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);
const num = (v, min = 0, max = 1e12) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : undefined; };
const str = (v, n = 500) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);

export function clean(draft) {
  if (!draft || typeof draft !== "object" || !BLOCKS.includes(draft.block)) return null;
  const f = draft.fields && typeof draft.fields === "object" ? draft.fields : {};
  const o = {};
  if (isAddr(f.payee)) o.payee = f.payee;
  if (num(f.amount, 0) > 0) o.amount = String(num(f.amount));
  if (isAddr(f.token)) o.token = f.token;
  if (num(f.deliverHours, 0.01, 8760)) o.deliverHours = num(f.deliverHours);
  if (num(f.reviewHours, 0, 8760) !== undefined) o.reviewHours = num(f.reviewHours, 0, 8760);
  if (Array.isArray(f.arbiters)) { const a = f.arbiters.filter(isAddr).slice(0, 15); if (a.length) o.arbiters = a; }
  if (num(f.want, 0) > 0) o.want = String(num(f.want));
  if (isAddr(f.wantToken)) o.wantToken = f.wantToken;
  if (isAddr(f.taker)) o.taker = f.taker;
  if (num(f.expiryHours, 0.1, 8760)) o.expiryHours = num(f.expiryHours);
  if (str(f.unlockAt, 40) && !isNaN(Date.parse(f.unlockAt))) o.unlockAt = new Date(f.unlockAt).toISOString();
  if (Array.isArray(f.recipients)) {
    const r = f.recipients.filter((x) => x && isAddr(x.address) && num(x.percent, 0.01, 100)).slice(0, 20).map((x) => ({ address: x.address, percent: num(x.percent) }));
    if (r.length) o.recipients = r;
  }
  if (num(f.startInHours, 0, 8760) !== undefined) o.startInHours = num(f.startInHours, 0, 8760);
  if (num(f.durationHours, 0.01, 87600)) o.durationHours = num(f.durationHours);
  if (typeof f.cancelable === "boolean") o.cancelable = f.cancelable;
  if (Array.isArray(f.steps)) { const s = f.steps.map((x) => num(x, 0)).filter((x) => x > 0).slice(0, 20); if (s.length) o.steps = s.map(String); }
  if (isAddr(f.approver)) o.approver = f.approver;
  if (num(f.deadlineDays, 0.1, 3650)) o.deadlineDays = num(f.deadlineDays);
  if (str(f.terms)) o.terms = str(f.terms);
  return { block: draft.block, fields: o };
}

export function parseModel(text) {
  let s = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  try {
    const j = JSON.parse(s);
    return { reply: str(j.reply, 2000) || "", draft: clean(j.draft) };
  } catch {
    return { reply: String(text || "").slice(0, 2000), draft: null };
  }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function POST(request) {
  const key = PROVIDER.key;
  if (!key) return json({ error: "Sexte AI is not configured yet (set GROQ_API_KEY or XAI_API_KEY)." }, 503);

  const ip = (request.headers.get("x-forwarded-for") || "anon").split(",")[0].trim();
  const now = Date.now(), list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  if (list.length >= PER_MIN) return json({ error: "Too many messages, wait a minute." }, 429);
  list.push(now); hits.set(ip, list);

  let body;
  try { body = await request.json(); } catch { return json({ error: "Bad request" }, 400); }
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  const history = msgs
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-MAX_TURNS)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MSG) }));
  if (!history.length || history[history.length - 1].role !== "user") return json({ error: "Send a message" }, 400);

  const payload = { model: MODEL, temperature: 0.2, max_tokens: 700, messages: [{ role: "system", content: SYSTEM + `\nCurrent time (UTC): ${new Date().toISOString()}.` }, ...history] };
  const call = (p) => fetch(ENDPOINT, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(p), signal: AbortSignal.timeout(25000) });
  try {
    let r = await call({ ...payload, response_format: { type: "json_object" } });
    if (r.status === 400) r = await call(payload); // older models may not take response_format
    if (!r.ok) return json({ error: `${PROVIDER.name} is unavailable right now (${r.status}).` }, 502);
    const data = await r.json();
    return json(parseModel(data?.choices?.[0]?.message?.content));
  } catch {
    return json({ error: `${PROVIDER.name} did not answer in time, try again.` }, 504);
  }
}

export function GET() {
  return json({ ok: true, configured: !!PROVIDER.key, provider: PROVIDER.name, model: MODEL });
}
