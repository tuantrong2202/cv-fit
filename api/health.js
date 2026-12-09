// GET /api/health?token=HEALTH_TOKEN[&reasoning=off|low|medium|high]: locked: without HEALTH_TOKEN set on the server, or with a wrong token, it answers 404,
// because every call spends one request of each free AI quota.
// is each AI source alive right now? One tiny call per source, 25 s cap each, side by side.
// Reports status, time and the error text only; never the keys. For Gemini it also checks the model name exists
// and calls the native endpoint that /api/chat uses.
import { providersFromEnv, makeChat, resetCooldown, geminiThinking, defaultReasoning, LEVELS } from './_llm.js';

const CAP = 25000;
const cut = (s) => String(s ?? '').slice(0, 300);

async function timed(fn) {
  const t = Date.now();
  try { return { ...(await fn()), ms: Date.now() - t }; }
  catch (e) { return { ok: false, error: e.name === 'TimeoutError' ? `timed out after ${CAP / 1000}s` : cut(e.message), ms: Date.now() - t }; }
}

// Same path as the app (_llm.js): same reasoning fields, same clean-up. reasoning 'model default' = the source refused our fields.
async function pingOpenAI(p, reasoning) {
  const r = await makeChat([p], { timeoutMs: CAP })({ messages: [{ role: 'user', content: 'Reply with just: OK' }], reasoning });
  return { ok: true, reasoning: r.reasoning, reply: r.message.content.slice(0, 40), ...(r.tried.length && { retried: r.tried.join('; ').slice(0, 300) }) };
}

const GEM = 'https://generativelanguage.googleapis.com/v1beta';

async function geminiModels(key, model) {
  const r = await fetch(`${GEM}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(CAP) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, status: r.status, error: cut(data.error?.message) };
  const names = (data.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''));
  return { ok: names.includes(model), status: r.status, model_exists: names.includes(model), flash_models: names.filter((n) => /flash/.test(n)) };
}

async function geminiNative(key, model, lv) {
  const r = await fetch(`${GEM}/models/${model}:generateContent`, {
    method: 'POST', signal: AbortSignal.timeout(CAP), headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with just: OK' }] }],
      generationConfig: { thinkingConfig: { thinkingLevel: geminiThinking(lv) } } }),
  });
  const data = await r.json().catch(() => ({}));
  const text = (data.candidates?.[0]?.content?.parts || []).filter((x) => x.text && !x.thought).map((x) => x.text).join('');
  return { ok: r.ok, status: r.status, ...(data.error && { error: cut(data.error.message) }), reply: cut(text).slice(0, 40) };
}

export default async function handler(req, res) {
  const want = process.env.HEALTH_TOKEN;
  if (!want || req.query?.token !== want) return res.status(404).json({ error: 'Not found' });
  const providers = providersFromEnv(), lv = LEVELS.includes(req.query?.reasoning) ? req.query.reasoning : defaultReasoning();
  resetCooldown(); // a health check should ask every source, not skip one that failed a minute ago
  const checks = providers.map((p) => timed(() => pingOpenAI(p, lv)).then((r) => ({ source: p.name, model: p.model, ...r })));
  const g = providers.find((p) => p.name === 'gemini');
  if (g) {
    // ?try=a,b: also time other Gemini models (at most 4, names checked against Google's list first), to pick a faster GEMINI_MODEL.
    const wanted = String(req.query?.try || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 4);
    if (wanted.length) {
      const list = await geminiModels(g.key, g.model).catch(() => ({}));
      for (const m of wanted.filter((m) => list.flash_models?.includes(m)))
        checks.push(timed(() => pingOpenAI({ ...g, model: m }, lv)).then((r) => ({ source: 'gemini (try)', model: m, ...r })));
    }
    checks.push(timed(() => geminiModels(g.key, g.model)).then((r) => ({ source: 'gemini model list', model: g.model, ...r })));
    checks.push(timed(() => geminiNative(g.key, g.model, lv)).then((r) => ({ source: 'gemini native (/api/chat)', model: g.model, ...r })));
  }
  res.setHeader('cache-control', 'no-store');
  res.json({ checked_at: new Date().toISOString(), reasoning: lv, results: await Promise.all(checks) });
}
