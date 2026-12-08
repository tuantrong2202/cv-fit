// CV Fit agent: 2 tools (search_jobs, get_job) over 300 real job posts, run by the free-source chain in _llm.js.
// CV Studio (one prompt + optional CV photo -> JSON) stays on Gemini: needs GEMINI_API_KEY; optional GEMINI_MODEL.
import { SYSTEM, FOLLOWUP, TOOLS, runTool, stepOf, searchJobs, getJob } from './_tools.js';
import { providersFromEnv, makeChat, geminiThinking, cleanText } from './_llm.js';

export { searchJobs, getJob };

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
// Free-tier Gemini often answers 429/503 ("high demand"): retry the same call twice with a short wait.
async function gemini(url, opts) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(60000) }); // never hang until Vercel's 300 s limit
    if (![429, 500, 503].includes(r.status) || attempt === 2) return r;
    await new Promise((ok) => setTimeout(ok, 4000 * (attempt + 1)));
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
  const headers = { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY };
  const thinkingConfig = { thinkingLevel: geminiThinking('off') }; // CV Studio: short JSON jobs, no long thinking (same level as the chain below)

  // CV Studio: one prompt (+ optional CV photo) in, one JSON value out. No tools.
  if (typeof req.body?.prompt === 'string') {
    const prompt = req.body.prompt.slice(0, 80000), img = req.body.image;
    let tried;
    const hasImg = img?.data && /^image\/(png|jpeg|webp)$/.test(img.mime);
    // Text only: the free-source chain answers fastest (OpenRouter first). A CV photo, or an answer that is not JSON, goes to Gemini.
    if (!hasImg) {
      const t0 = Date.now(), viaChain = await jsonViaChain(prompt).catch((e) => ({ error: e.message }));
      if (viaChain.data !== undefined) return res.json({ data: viaChain.data, by: viaChain.by });
      tried = `${viaChain.by || viaChain.error || 'chain'}: no JSON after ${Date.now() - t0} ms${viaChain.sample ? `, began: ${viaChain.sample}` : ''}`;
    }
    if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: 'Server is missing GEMINI_API_KEY' });
    const parts = [{ text: prompt }];
    if (hasImg) parts.push({ inline_data: { mime_type: img.mime, data: String(img.data) } });
    let r;
    try {
      r = await gemini(url, { method: 'POST', headers, body: JSON.stringify({ contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json', thinkingConfig } }) });
    } catch (e) { return res.status(504).json({ error: e.name === 'TimeoutError' ? 'Gemini took too long, please try again' : e.message }); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ error: data.error?.message || `Gemini HTTP ${r.status}` });
    const text = cleanText((data.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join(''));
    try { return res.json({ data: JSON.parse(text), by: `${MODEL} (gemini native)`, ...(tried && { tried: tried.slice(0, 300) }) }); } catch { return res.status(502).json({ error: 'The model did not return valid JSON, please try again' }); }
  }

  const input = req.body?.messages;
  if (!Array.isArray(input) || !input.length) return res.status(400).json({ error: 'messages required' });
  if (!providersFromEnv().length) return res.status(500).json({ error: 'Server has no AI source: set OPENROUTER_API_KEY or GEMINI_API_KEY' });
  try {
    res.json(await chatWithTools(input, req.body.mode === 'followup' ? FOLLOWUP : SYSTEM));
  } catch (e) {
    res.status(e.allOut ? 503 : 502).json({ error: e.message, allOut: !!e.allOut, steps: e.steps || [] });
  }
}

// Models wrap JSON in ``` fences or add a sentence around it: try the whole text, then the outermost {...} or [...].
// Also accepts raw line breaks and tabs inside strings, which some models write.
export function readJSON(s) {
  const t = String(s || '').replace(/```(?:json)?/gi, '').trim();
  for (const [a, b] of [[0, t.length], [t.indexOf('{'), t.lastIndexOf('}') + 1], [t.indexOf('['), t.lastIndexOf(']') + 1]]) {
    if (a < 0 || b <= a) continue;
    for (const cut of [t.slice(a, b), escapeControls(t.slice(a, b))]) {
      try { return JSON.parse(cut); } catch { /* try the next one */ }
    }
  }
  return undefined;
}
function escapeControls(j) { // \n, \r, \t typed raw inside a "string" -> escaped
  let out = '', inStr = false;
  for (let i = 0; i < j.length; i++) {
    const c = j[i];
    if (inStr && c === '\\') { out += c + (j[++i] ?? ''); continue; }
    if (c === '"') inStr = !inStr;
    out += inStr && c === '\n' ? '\\n' : inStr && c === '\r' ? '\\r' : inStr && c === '\t' ? '\\t' : c;
  }
  return out;
}
// One prompt -> one JSON value through the free-source chain: { data, by }; data is undefined when the answer was not JSON.
export async function jsonViaChain(prompt, chat = makeChat(providersFromEnv())) {
  const { message, provider, model } = await chat({ messages: [{ role: 'system', content: 'Answer with one JSON value only: no markdown, no text around it.' },
    { role: 'user', content: prompt }], reasoning: 'off' });
  const data = readJSON(message.content);
  return { data, by: `${model} (${provider})`, ...(data === undefined && { sample: message.content.slice(0, 120) }) };
}

// Chat with search_jobs / get_job through the free-source chain (OpenRouter, then Gemini, ...), each call capped at 45 s.
// Calling Gemini alone here with tools took minutes on the free tier, past Vercel's 300 s limit.
const OPENAI_TOOLS = TOOLS.map((x) => ({ type: 'function', function: x }));
export async function chatWithTools(input, system, { chat = makeChat(providersFromEnv()), maxSteps = 4 } = {}) {
  // Stateless: the page sends the visible chat each time. Cap size so one visitor cannot burn the quota.
  const messages = [{ role: 'system', content: system }, ...input.slice(-10).map((m) => ({
    role: m.role === 'model' ? 'assistant' : 'user', content: String(m.text || '').slice(0, 8000) }))];
  const steps = [], by = [];
  try {
    for (let step = 0; ; step++) {
      const last = step >= maxSteps; // last step: no tools, so the model has to answer
      const { message, provider, model } = await chat({ messages, tools: last ? [] : OPENAI_TOOLS });
      if (!by.includes(`${model} (${provider})`)) by.push(`${model} (${provider})`);
      if (last || !message.tool_calls?.length)
        return { text: cleanText(message.content), steps, by: by.join(' → ') };
      messages.push({ role: 'assistant', content: message.content ?? null, tool_calls: message.tool_calls }); // keeps Gemini's thought signatures
      for (const tc of message.tool_calls) {
        let args = {}; try { args = JSON.parse(tc.function?.arguments || '{}'); } catch { /* broken JSON: run with no args */ }
        const result = runTool(tc.function?.name, args);
        steps.push(stepOf(tc.function?.name, args, result));
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
      }
    }
  } catch (e) { throw Object.assign(e, { steps }); }
}
