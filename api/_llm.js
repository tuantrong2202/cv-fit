// One chat() for every free AI source, in the OpenAI format (/chat/completions with tools).
// Sources are tried in order; one that is out of quota (429), out of credit (402), down (5xx), missing the model (404),
// too slow, or refusing the request (400: providers differ in what they accept) is skipped and the next one answers.
// Each source is only used within its own free limits: one account per provider, no key rotation.
//
// Same behaviour whichever model answers:
// - reasoning: one level (off | low | medium | high) for every source, spelled the way each API wants it.
//   Default from env LLM_REASONING (else low); a call can pass its own, e.g. 'off' for short JSON jobs.
// - answers: hidden reasoning (<think>…</think>, reasoning fields) and stray CJK characters are removed,
//   so every model hands back the same shape: { role, content, tool_calls }.

export const LEVELS = ['off', 'low', 'medium', 'high'];
const level = (v) => (LEVELS.includes(v) ? v : 'low');
export const defaultReasoning = (env = process.env) => level(env.LLM_REASONING || env.GEMINI_THINKING);
// Gemini 3 cannot switch thinking off; 'minimal' is its lowest level (native thinkingLevel and OpenAI-style reasoning_effort).
export const geminiThinking = (lv) => (level(lv) === 'off' ? 'minimal' : level(lv));

// How each API spells the reasoning level and the sampling temperature. Sources not listed get neither.
const DIALECT = {
  openrouter: (lv) => ({ reasoning: lv === 'off' ? { enabled: false } : { effort: lv, exclude: true }, temperature: 0.3 }),
  gemini: (lv) => ({ reasoning_effort: geminiThinking(lv) }), // Google advises keeping Gemini 3 at its default temperature
  groq: () => ({ temperature: 0.3 }),
  custom: () => ({ temperature: 0.3 }),
};

export function providersFromEnv(env = process.env) {
  return [
    // Any OpenAI-compatible server you run yourself, e.g. Ollama on your laptop: LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=qwen3:8b
    { name: 'custom', url: env.LLM_BASE_URL, key: env.LLM_API_KEY || 'none', model: env.LLM_MODEL },
    { name: 'openrouter', url: 'https://openrouter.ai/api/v1', key: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || 'nvidia/nemotron-3.5-super-vl:free' },
    { name: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || 'gemini-3.5-flash' },
    { name: 'groq', url: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY, model: env.GROQ_MODEL },
  ].filter((p) => p.url && p.key && p.model);
}

// Text as the user should see it: no reasoning, no characters from scripts the app never writes (a model slipping into Korean or Chinese).
export function cleanText(s) {
  return String(s ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[\s\S]*?<\/think>/i, '') // the opening tag was cut off
    .replace(/[぀-ヿ㐀-鿿가-힯豈-﫿]+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
const cleanMessage = (m) => ({ role: 'assistant', content: cleanText(m.content), ...(m.tool_calls?.length && { tool_calls: m.tool_calls }) });

// Source -> time (ms) until which it is skipped. Lives as long as this server instance: a cold start just tries again.
const coolUntil = {};
export const resetCooldown = () => { for (const k in coolUntil) delete coolUntil[k]; };

export function makeChat(providers, { timeoutMs = 45000, reasoning: fallbackLevel = defaultReasoning() } = {}) {
  return async function chat({ messages, tools, reasoning }) {
    const lv = level(reasoning ?? fallbackLevel), tried = [];
    for (const p of providers) {
      let plain = false; // true after the source refused our reasoning/temperature fields: send the bare request
      for (let attempt = 0; attempt < 3; attempt++) {
        if (coolUntil[p.name] > Date.now()) { tried.push(`${p.name}: cooling down`); break; }
        let r;
        try {
          r = await fetch(`${p.url.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
            body: JSON.stringify({ model: p.model, messages, ...(tools?.length && { tools }), ...(!plain && DIALECT[p.name]?.(lv)) }),
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (e) { // timeout or network error: try the next source
          tried.push(`${p.name}: ${e.name === 'TimeoutError' ? 'timed out' : e.message}`); break;
        }
        const data = await r.json().catch(() => ({}));
        const why = data.error?.message || (Array.isArray(data) && data[0]?.error?.message) || `HTTP ${r.status}`;
        if (!r.ok) { // out of quota or credit: skip this source for a while; anything else: just try the next one
          if (r.status === 429 || r.status === 402) coolUntil[p.name] = Date.now() + 1000 * (Number(r.headers?.get?.('retry-after')) || 60);
          if (r.status === 401 || r.status === 403) coolUntil[p.name] = Date.now() + 600000; // bad or revoked key: stop wasting time on it
          tried.push(`${p.name}: ${r.status} ${why}`.slice(0, 200));
          if (r.status === 400 && !plain && DIALECT[p.name]) { plain = true; continue; } // maybe this model rejects our fields
          if (r.status === 503 && attempt === 0) { await new Promise((ok) => setTimeout(ok, 3000)); continue; } // "high demand": one more try
          break;
        }
        const raw = data.choices?.[0]?.message, msg = raw && cleanMessage(raw);
        if (!msg || (!msg.content && !msg.tool_calls)) { // often: the reasoning used up the answer budget
          tried.push(`${p.name}: empty answer`);
          if (!plain && DIALECT[p.name]) { plain = true; continue; } // ask again with the model's own defaults
          break;
        }
        return { message: msg, provider: p.name, model: p.model, reasoning: plain ? 'model default' : lv, tried };
      }
    }
    throw Object.assign(new Error(`No free AI source answered (${tried.join('; ') || 'none configured'})`), { allOut: true });
  };
}
