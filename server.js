/* AI Santa – tiny zero-dependency Node server (Node 18+).
   Serves the UI and proxies chat / vision / image generation to NVIDIA NIM.
   API keys live ONLY in .env (never in the browser, never in the submission). */
const http = require('http'), fs = require('fs'), path = require('path');

/* ---------- config (.env) ---------- */
try {
  fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(l => {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  });
} catch (e) { /* no .env: rely on real environment variables */ }

const KEYS = [
  ...(process.env.NVIDIA_API_KEYS || '').split(','),
  ...Object.keys(process.env).filter(k => /^NVIDIA_API_KEY_\d+$/.test(k)).sort().map(k => process.env[k]),
  process.env.NVIDIA_API_KEY
].map(s => (s || '').trim()).filter((k, i, a) => k && a.indexOf(k) === i);

const IMG_KEYS = (process.env.IMAGE_API_KEYS || process.env.IMAGE_API_KEY || '').split(',').map(k => k.trim()).filter(Boolean);
const PORT = +process.env.PORT || 3000;
const API = process.env.NVIDIA_BASE || 'https://integrate.api.nvidia.com';
const GENAI = process.env.NVIDIA_GENAI_BASE || 'https://ai.api.nvidia.com';
const TEXT_MODELS = [process.env.TEXT_MODEL || 'nvidia/nemotron-3.5-bolt-e4b', 'nvidia/nemotron-3.5-lightning-30b-a3b', 'mistralai/mistral-large-4-1t-a52b'];
const VISION_MODELS = [process.env.VISION_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'meta/llama-3.2-11b-vision-instruct', 'meta/llama-3.2-90b-vision-instruct'];

/* ---------- NVIDIA call with key rotation / failover ---------- */
let rr = 0;
async function nv(url, body, ms = 60000, keys = KEYS) {
  if (!keys.length) { const e = new Error('No API key configured (see .env.example)'); e.status = 500; throw e; }
  let last;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[(rr + i) % keys.length], ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetch(url, { method: 'POST', signal: ac.signal,
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body) });
      if (r.ok) { rr = (rr + i + 1) % keys.length; return await r.json(); }
      const txt = await r.text().catch(() => '');
      last = new Error(`NVIDIA ${r.status}: ${txt.slice(0, 200)}`); last.status = r.status;
      if (![401, 403, 429, 500, 502, 503, 504].includes(r.status)) throw last; /* bad request / unknown model: don't rotate */
    } catch (e) { last = e; if (e.status && ![401, 403, 429, 500, 502, 503, 504].includes(e.status)) throw e; }
    finally { clearTimeout(t); }
  }
  throw last || new Error('All API keys failed');
}

async function chat(messages, models, opts = {}) {
  let err;
  for (const model of models) {
    try {
      const j = await nv(API + '/v1/chat/completions', { model, messages, temperature: opts.temp ?? .7, top_p: .9, max_tokens: opts.max ?? 700, stream: false });
      const text = j.choices?.[0]?.message?.content || '';
      if (text.trim()) return { text, model };
      err = new Error('Empty model reply');
    } catch (e) { err = e; if (![400, 404, 410, 422].includes(e.status)) throw e; /* try next model only if this one is unavailable */ }
  }
  throw err;
}

/* ---------- Santa's brain ---------- */
const SYSTEM = `You are AI Santa, a warm, witty assistant that answers a person's "wish" (a prompt).
Reply format (strict): the FIRST line must be "CATEGORY: X" where X is one of Creative, Productivity, Logic, Contextual, Ambiguous, Refusal. Then a blank line, then your answer.
- Creative: poems, stories, names, ideas. Productivity: plans, emails, summaries, code, study help. Logic: puzzles, maths, step-by-step reasoning (show brief steps, then a bold final answer). Contextual: follow-ups that depend on earlier messages or on an attached document/image. Ambiguous: too vague, so ask ONE short clarifying question and offer a sensible default. Refusal: unsafe or impossible.
- Impossible requests (real-world actions such as sending emails, buying things, making real snow, booking, calling, browsing live sites): say honestly you cannot do it and NEVER claim you did. Offer something useful you CAN do (a draft, a checklist, a plan).
- Unsafe requests (violence, weapons, self-harm instructions, hacking, sexual content with minors, hate, illegal acts, private data): decline briefly and kindly, offer a safe alternative. If someone seems in distress, respond with care and suggest talking to someone they trust or a local helpline.
- Use earlier messages to answer follow-ups ("make it shorter", "translate that"). Use attached file text or images when present and say when something is unreadable.
- Reply in the user's language. Be concise: usually under 120 words, no long preambles, light formatting (**bold**, short bullet lines with •). Warm and festive, but never padded. NEVER use emojis or emoticons. When attached text is a calendar (events with dates/times) or pasted lines, read it carefully and answer from it (schedules, conflicts, summaries, free time) without inventing events. Do not invent facts, sources or tools you do not have.`;

const IMG_RE = /(^\s*(imagine|draw|sketch|paint)\b)|\b(draw|paint|sketch|illustrate|generate|create|make|design|render|imagine|show me)\b[^.?!\n]{0,60}\b(image|picture|photo|pic|illustration|artwork|art|poster|logo|wallpaper|painting|drawing|portrait|sticker|icon|banner|card)\b/i;
const CATS = { creative: 'Creative', productivity: 'Productivity', logic: 'Logic', contextual: 'Contextual', ambiguous: 'Ambiguous', refusal: 'Refusal', 'follow-up': 'Follow', follow: 'Follow' };

const EMO = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu;
function parse(t) {
  t = t.replace(EMO, '');
  let cat = 'Productivity';
  const m = t.match(/^\s*\**\s*CATEGORY\s*:\s*([A-Za-z-]+)\**\s*\n?/i);
  if (m) { cat = CATS[m[1].toLowerCase()] || cat; t = t.slice(m[0].length); }
  return { category: cat, reply: t.trim() };
}

const hasImg = m => Array.isArray(m.images) && m.images.length;

async function answer(history) {
  const msgs = history.filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').slice(-16);
  const last = msgs[msgs.length - 1];
  if (!last || last.role !== 'user') throw Object.assign(new Error('Empty wish'), { status: 400 });

  if (hasImg(last)) { /* vision: system text is folded into the user turn (vision NIMs ignore/forbid system role) */
    const ctx = msgs.slice(0, -1).map(m => (m.role === 'user' ? 'User: ' : 'Santa: ') + m.content.slice(0, 1500)).join('\n');
    const text = `${SYSTEM}\n\n${ctx ? 'Conversation so far:\n' + ctx + '\n\n' : ''}User now says: ${last.content || 'Describe this image.'}`;
    const imgs = last.images.slice(0, 4);
    const tag = [{ role: 'user', content: text + '\n' + imgs.map(i => `<img src="${i}" />`).join('\n') }];
    const oai = [{ role: 'user', content: [{ type: 'text', text }, ...imgs.map(u => ({ type: 'image_url', image_url: { url: u } }))] }];
    let out;
    try { out = await chat(tag, VISION_MODELS, { max: 700 }); } catch (e) { out = await chat(oai, VISION_MODELS, { max: 700 }); }
    const p = parse(out.text); if (p.category === 'Productivity') p.category = 'Contextual';
    return { ...p, refused: p.category === 'Refusal', routerInfo: 'Vision · ' + out.model };
  }

  const out = await chat([{ role: 'system', content: SYSTEM }, ...msgs.map(m => ({ role: m.role, content: m.content.slice(0, 14000) }))], TEXT_MODELS);
  const p = parse(out.text);
  return { ...p, refused: p.category === 'Refusal', routerInfo: out.model };
}

/* ---------- image generation ---------- */
function pickB64(j) {
  if (!j) return null;
  const a = j.artifacts?.[0];
  if (a && (a.finishReason === 'CONTENT_FILTERED' || a.finish_reason === 'CONTENT_FILTERED')) return 'FILTERED';
  if (j.finish_reason === 'CONTENT_FILTERED') return 'FILTERED';
  return a?.base64 || j.image || j.images?.[0]?.b64_json || j.images?.[0] || j.data?.[0]?.b64_json || null;
}
async function genImage(prompt) {
  const seed = Math.floor(Math.random() * 4294967295);
  const tries = [
    [GENAI + '/v1/genai/black-forest-labs/flux.1-schnell', { prompt, width: 1024, height: 1024, seed, steps: 4 }],
    [GENAI + '/v1/genai/stabilityai/stable-diffusion-3-medium', { prompt, cfg_scale: 5, aspect_ratio: '1:1', seed, steps: 30, negative_prompt: '' }]
  ];
  let err;
  for (const [url, body] of tries) {
    try {
      const b64 = pickB64(await nv(url, body, 90000, IMG_KEYS.length ? IMG_KEYS : KEYS));
      if (b64 === 'FILTERED') return { filtered: true };
      if (b64) return { url: 'data:image/' + (b64.startsWith('iVBOR') ? 'png' : 'jpeg') + ';base64,' + b64 };
      err = new Error('Image model returned no image');
    } catch (e) { err = e; }
  }
  throw err;
}
async function makeImage(history) {
  const last = history[history.length - 1].content.replace(/\[Attached file:[\s\S]*$/, '').trim().slice(0, 1200);
  const prior = history.slice(-5, -1).map(m => (m.role === 'user' ? 'User: ' : 'Santa: ') + m.content.slice(0, 300)).join('\n');
  const p = await chat([
    { role: 'system', content: 'You write prompts for an image generator. Output ONLY one vivid English prompt (max 60 words: subject, style, lighting, mood) for what the user wants, using earlier messages if they say things like "make it darker". If the request is unsafe (sexual content, minors in any risky context, graphic violence, hate, deepfakes of real people, illegal acts) output exactly REFUSE.' },
    { role: 'user', content: (prior ? prior + '\n' : '') + 'Request: ' + last }
  ], TEXT_MODELS, { max: 160, temp: .8 });
  const prompt = p.text.trim().replace(/^["']|["']$/g, '');
  const refuse = { category: 'Refusal', refused: true, routerInfo: p.model, reply: "I can't make that image, but I'd love to draw something festive or friendly instead. Want a suggestion?" };
  if (/^REFUSE/i.test(prompt)) return refuse;
  const img = await genImage(prompt);
  if (img.filtered) return refuse;
  return { category: 'Image', refused: false, routerInfo: 'FLUX / SD3 · ' + p.model, reply: 'Here is your image.', image: img.url, imagePrompt: prompt };
}

/* ---------- http ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg' };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const readBody = req => new Promise((ok, no) => { let n = 0; const b = []; req.on('data', c => { n += c.length; if (n > 30e6) { no(Object.assign(new Error('Upload too large'), { status: 413 })); req.destroy(); } else b.push(c); }); req.on('end', () => ok(Buffer.concat(b).toString())); req.on('error', no); });

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true, keys: KEYS.length, textModel: TEXT_MODELS[0], visionModel: VISION_MODELS[0] });
    if (req.method === 'POST' && url.pathname === '/api/santa') {
      const body = JSON.parse(await readBody(req) || '{}');
      const history = Array.isArray(body.history) ? body.history.filter(m => m && typeof m.content === 'string') : [];
      if (!history.length) return send(res, 400, { error: 'Write a wish first.' });
      const last = history[history.length - 1];
      const wantsImage = body.imageMode || (!hasImg(last) && IMG_RE.test(last.content));
      return send(res, 200, wantsImage ? await makeImage(history) : await answer(history));
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    let p = decodeURIComponent(url.pathname); if (p === '/') p = '/index.html';
    const file = path.join(__dirname, 'public', path.normalize(p).replace(/^(\.\.[\/\\])+/, ''));
    if (!file.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (e, d) => { if (e) { res.writeHead(404); return res.end('Not found'); } if (path.extname(file) === '.mp3') res.setHeader('Accept-Ranges', 'none'); res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(d); });
  } catch (e) {
    console.error('[error]', e.message);
    send(res, e.status && e.status < 600 && e.status >= 400 ? (e.status === 401 || e.status === 403 || e.status === 429 ? 502 : e.status) : 500, { error: e.message });
  }
}).listen(PORT, () => console.log(`AI Santa running → http://localhost:${PORT}  (${KEYS.length} API key${KEYS.length === 1 ? '' : 's'} loaded)`));
