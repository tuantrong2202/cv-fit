// POST /api/agents: runs the multi-agent flow (api/_agents.js) over the free AI sources in api/_llm.js.
// Body: { goal: 'match' | 'ask' | 'tailor', cv, lang: 'vi' | 'en', field?, city?, question?, history?, jd?, raw?, cvLang? }
import { orchestrate } from './_agents.js';
import { makeChat, providersFromEnv } from './_llm.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = req.body || {};
  if (!['match', 'ask', 'tailor'].includes(b.goal) || typeof b.cv !== 'string' || !b.cv.trim()) return res.status(400).json({ error: 'goal and cv required' });
  const providers = providersFromEnv();
  if (!providers.length) return res.status(500).json({ error: 'No AI source configured: set OPENROUTER_API_KEY, GEMINI_API_KEY, GROQ_API_KEY or LLM_BASE_URL' });
  const trace = [];
  try {
    const state = await orchestrate(b, { chat: makeChat(providers), trace });
    res.json(state);
  } catch (e) {
    res.status(e.allOut ? 503 : 502).json({ error: e.message, allOut: !!e.allOut, trace });
  }
}
