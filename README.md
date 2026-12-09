# CV Fit: career assistant for business students

Add a CV, pick one goal, read the result: the 3 best-fit internships from 300 real job posts in Vietnam (score, skills you have and lack, how to close each gap), a Harvard-style CV, or your CV tailored to one job post. Vietnamese and English UI.

Hybrid AI: the core runs **without AI**, in the browser; an LLM is used only for light, user-triggered tasks.

| Part | AI? |
|---|---|
| Matching, scoring, skill gaps (`engine.js`) | No: skill lexicon (~60 concepts, Vietnamese + English terms), TF-IDF weights and a Naive Bayes field classifier learned from the 300 posts |
| Reading a job post: job ID, link (`api/fetch.js`), pasted text | No |
| Building a CV, tailoring it to a job, exports PDF / Word / HTML / MD / TXT (`cv.js`) | No |
| Coach note, follow-up questions, "Rewrite with AI" for a job | Yes: the agent team (`api/agents.js`), 2-3 calls each, on free AI sources |
| "Rewrite wording with AI" without a job, reading a photo or scanned CV | Yes, one call each (`api/chat.js` prompt mode; Claude when opened as a Claude artifact) |

- `jobs.js`: 300 entry-level business jobs from the [VietJobs dataset](https://huggingface.co/datasets/dinhieufam/VietJobs) (TopCV 2025, MIT license).
- `train.mjs`: measures the engine (`node train.mjs`): field classifier 78% accuracy in 5-fold cross-validation, skill lexicon covers 73% of the posts' skill lists.
- `check.mjs`: offline self-check (`node check.mjs`), no API key needed.
- `api/chat.js` prompt mode (CV Studio): text-only prompts go through the free-source chain first (OpenRouter, then Gemini); a CV photo, or an answer that is not JSON, goes to Gemini (60 s cap per call). Its chat mode (tools `search_jobs`, `get_job`) runs on the same free-source chain as the agent team: OpenRouter first, then Gemini. Coach notes, follow-up questions and AI tailoring go to the agent team below.
- `api/health.js`: open `/api/health?token=<HEALTH_TOKEN>` (set `HEALTH_TOKEN` on Vercel; without it the endpoint answers 404, since each call spends free quota) to see whether each AI source answers right now (status, time, error; never the keys). `&try=gemini-3.5-flash-lite,...` also times other Gemini models.

## Agent team (`api/agents.js`)
On the web, the AI part is a small team of agents. Each has one job, its own prompt and its own tools; the offline engine is their toolbox, so the scores are computed, not guessed.

| Flow | Agents |
|---|---|
| Find jobs (after matching) | CV analyst (engine) → Matcher (AI; tools `get_job`, `score_job`, `search_jobs`) → Coach (AI) → Reviewer (code) |
| Follow-up question | CV analyst (engine) → Router (code) → Scout (jobs; `match_jobs`, `search_jobs`, `get_job`) or Mentor (CV and skills; `score_job`) → Reviewer (code) |
| AI rewrite for a job | Writer (AI) → Reviewer (code) → Writer again once if the Reviewer found invented skills, numbers or job IDs → Reviewer |

The Reviewer is plain code: it rejects job IDs that are not in the 300 posts, and skills or numbers that are not in the student's own CV. The page shows every step under "What the agents did". A request uses 2-3 AI calls.

**Free AI sources, in order** (`api/_llm.js`, OpenAI-style `/chat/completions`): a source that is out of quota (429), down, too slow or refuses the request is skipped and the next one answers; one out of quota is skipped for a while. One account per provider, used within its own free limits.

| Env vars | Source |
|---|---|
| `LLM_BASE_URL`, `LLM_MODEL` (optional `LLM_API_KEY`) | Any OpenAI-compatible server, e.g. Ollama on your laptop: `http://localhost:11434/v1`, `qwen3:8b` |
| `OPENROUTER_API_KEY` (optional `OPENROUTER_MODEL`, default `nvidia/nemotron-3.5-super-vl:free`) | OpenRouter free models |
| `GEMINI_API_KEY` (optional `GEMINI_MODEL`, default `gemini-3.5-flash`) | Gemini, through its OpenAI-compatible endpoint |
| `HEALTH_TOKEN` (optional) | Unlocks `/api/health?token=...`; unset = the endpoint is off (404) |
| `LLM_REASONING` (optional: `off`, `low`, `medium`, `high`; default `low`) | One reasoning level for every source, sent the way each API wants it (OpenRouter `reasoning`, Gemini `reasoning_effort`, where `off` = `minimal`). CV Studio always uses `off`. A source that rejects the field is asked again without it. Every answer is cleaned the same way: no `<think>` text, no stray Chinese/Japanese/Korean characters |
| `GROQ_API_KEY`, `GROQ_MODEL` | Groq |

When every source is out, the page says so and the offline results keep working. Opened as a Claude artifact, the page keeps the single agent that runs on Claude.

## Deploy on Vercel
1. Import this repo at https://vercel.com/new (Framework preset: Other, no build command).
2. Optional, for the AI extras: add one or more free sources from the table above, e.g. `OPENROUTER_API_KEY` (https://openrouter.ai/keys) and `GEMINI_API_KEY` (https://aistudio.google.com/apikey).
3. Deploy.

Working on this with others: see [CONTRIBUTING.md](CONTRIBUTING.md).

Scoring runs in the browser and does not send the CV anywhere. The AI features (agents, chat, CV Studio) send the CV text to outside AI sources (OpenRouter, Google Gemini, Groq); free models may log prompts, so the page says this in the footer and under every AI answer. The app itself does not store CVs. Job data is a 2025 snapshot.
