// One chat() for every free AI source, in the OpenAI format (/chat/completions with tools).
// Sources are tried in order; one that is out of quota (429), out of credit (402), down (5xx), missing the model (404),
// too slow, or refusing the request (400: providers differ in what they accept) is skipped and the next one answers.
// Each source is only used within its own free limits: one account per provider, no key rotation.

export function providersFromEnv(env = process.env) {
  return [
    // Any OpenAI-compatible server you run yourself, e.g. Ollama on your laptop: LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=qwen3:8b
    { name: 'custom', url: env.LLM_BASE_URL, key: env.LLM_API_KEY || 'none', model: env.LLM_MODEL },
    { name: 'openrouter', url: 'https://openrouter.ai/api/v1', key: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || 'google/gemma-4-31b-it:free' },
    { name: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || 'gemini-3.8-flash',
      extra: { reasoning_effort: env.GEMINI_THINKING || 'low' } }, // long thinking made agent steps time out
    { name: 'groq', url: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY, model: env.GROQ_MODEL },
  ].filter((p) => p.url && p.key && p.model);
}

// Source -> time (ms) until which it is skipped. Lives as long as this server instance: a cold start just tries again.
const coolUntil = {};
export const resetCooldown = () => { for (const k in coolUntil) delete coolUntil[k]; };

export function makeChat(providers, { timeoutMs = 45000 } = {}) {
  return async function chat({ messages, tools }) {
    const tried = [];
    for (const p of providers) for (let attempt = 0; attempt < 2; attempt++) { // a 503 ("high demand") gets one more try
      if (coolUntil[p.name] > Date.now()) { tried.push(`${p.name}: cooling down`); break; }
      if (attempt) await new Promise((ok) => setTimeout(ok, 3000));
      let r;
      try {
        r = await fetch(`${p.url.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
          body: JSON.stringify({ model: p.model, messages, ...(tools?.length && { tools }), ...p.extra }),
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
        if (r.status === 503 && !attempt) continue; else break;
      }
      const msg = data.choices?.[0]?.message;
      if (!msg || (!msg.content?.trim() && !msg.tool_calls?.length)) { tried.push(`${p.name}: empty answer`); break; }
      return { message: msg, provider: p.name, model: p.model };
    }
    throw Object.assign(new Error(`No free AI source answered (${tried.join('; ') || 'none configured'})`), { allOut: true });
  };
}
