// CV Fit agent: Gemini + 2 tools (search_jobs, get_job) over 300 real job posts.
// Vercel serverless function. Needs env GEMINI_API_KEY; optional GEMINI_MODEL.
import { SYSTEM, FOLLOWUP, TOOLS, runTool, stepOf, searchJobs, getJob } from './_tools.js';

export { searchJobs, getJob };

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
// Free-tier Gemini often answers 429/503 ("high demand"): retry the same call twice with a short wait.
async function gemini(url, opts) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, opts);
    if (![429, 500, 503].includes(r.status) || attempt === 2) return r;
    await new Promise((ok) => setTimeout(ok, 4000 * (attempt + 1)));
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: 'Server is missing GEMINI_API_KEY' });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
  const headers = { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY };
  const thinkingConfig = { thinkingLevel: process.env.GEMINI_THINKING || 'low' };

  // CV Studio: one prompt (+ optional CV photo) in, one JSON value out. No tools.
  if (typeof req.body?.prompt === 'string') {
    const parts = [{ text: req.body.prompt.slice(0, 80000) }];
    const img = req.body.image;
    if (img?.data && /^image\/(png|jpeg|webp)$/.test(img.mime)) parts.push({ inline_data: { mime_type: img.mime, data: String(img.data) } });
    const r = await gemini(url, { method: 'POST', headers, body: JSON.stringify({ contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', thinkingConfig } }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ error: data.error?.message || `Gemini HTTP ${r.status}` });
    const text = (data.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
    try { return res.json({ data: JSON.parse(text) }); } catch { return res.status(502).json({ error: 'The model did not return valid JSON, please try again' }); }
  }

  const messages = req.body?.messages;
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'messages required' });

  // Stateless: the page sends the visible chat each time. Cap size so one visitor cannot burn the quota.
  const contents = messages.slice(-10).map((m) => ({
    role: m.role === 'model' ? 'model' : 'user',
    parts: [{ text: String(m.text || '').slice(0, 8000) }],
  }));
  const steps = [];
  const system = req.body.mode === 'followup' ? FOLLOWUP : SYSTEM; // followup: the page's chat, after the offline engine scored the CV

  for (let i = 0; i < 6; i++) {
    const r = await gemini(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, tools: [{ functionDeclarations: TOOLS }],
        generationConfig: { thinkingConfig } }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ error: data.error?.message || `Gemini HTTP ${r.status}`, steps });
    const content = data.candidates?.[0]?.content;
    if (!content?.parts) return res.status(502).json({ error: `Empty answer (${data.candidates?.[0]?.finishReason || 'no candidate'})`, steps });

    contents.push(content); // keep the whole turn: Gemini 3+ needs its thought signatures back
    const calls = content.parts.filter((p) => p.functionCall).map((p) => p.functionCall);
    if (!calls.length) {
      return res.json({ text: content.parts.filter((p) => p.text && !p.thought).map((p) => p.text).join(''), steps });
    }
    contents.push({
      role: 'user',
      parts: calls.map((fc) => {
        const result = runTool(fc.name, fc.args || {});
        steps.push(stepOf(fc.name, fc.args || {}, result));
        return { functionResponse: { name: fc.name, ...(fc.id && { id: fc.id }), response: { result } } };
      }),
    });
  }
  res.status(502).json({ error: 'Agent stopped after 6 steps', steps });
}
