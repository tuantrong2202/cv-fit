// Multi-agent flow. Each agent has one job, its own prompt and its own tools; the offline engine (engine.js) does the
// counting and scoring, the AI agents plan, explain and write. Agents share one `state` (small JSON), not the chat.
//   match:  analyst (engine) -> matcher (AI + tools) -> coach (AI) -> reviewer (code)
//   ask:    analyst (engine) -> router (code) -> scout (jobs) or mentor (career) -> reviewer (code)
//   tailor: writer (AI) -> reviewer (code) -> writer again once if the reviewer found invented facts -> reviewer
// Only the matcher, coach, scout, mentor and writer call the AI: 2-3 calls per request, to stay inside free quotas.
import * as E from '../engine.js';
import { jobText, tailorPrompt } from '../cv.js';
import { searchJobs } from './_tools.js';
import { cleanText } from './_llm.js';

// ---------- tools (run on the server, over the 300 posts; the CV comes from ctx, never from the model) ----------
const fieldEnum = { type: 'string', enum: E.FIELDS };
const TOOL_DEFS = {
  match_jobs: { description: "Rank the 300 posts for the student's CV with the offline engine (score /100: skills 40, field 25, experience 20, language 15).",
    parameters: { type: 'object', properties: { field: fieldEnum, city: { type: 'string', description: 'e.g. "Hà Nội", "HCM", "Đà Nẵng"' }, limit: { type: 'integer', description: 'default 5, max 10' } } } },
  search_jobs: { description: 'Keyword search over the 300 posts (Vietnamese and English keywords). Returns at most 15.',
    parameters: { type: 'object', properties: { keywords: { type: 'array', items: { type: 'string' } }, field: fieldEnum, city: { type: 'string' } }, required: ['keywords'] } },
  get_job: { description: 'Full text of one post (requirements, description, salary) by job_id such as "J123".',
    parameters: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'] } },
  score_job: { description: "The offline engine's score of the student's CV for one job_id, with the skills the CV shows, the ones it lacks and a 1-4 week action for each gap.",
    parameters: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'] } },
};
const tool = (name) => ({ type: 'function', function: { name, ...TOOL_DEFS[name] } });

const ranked = (ctx, o = {}) => { // cached per request: matching 300 posts takes a few ms, but agents ask often
  const k = `${o.field || ''}|${o.city || ''}`;
  return ((ctx.cache ||= {})[k] ||= E.matchJobs(ctx.cv, o));
};
const row = (r) => `${r.job.job_id} ${r.job.job_title} (${r.job.field}, ${r.job.location}, ${r.job.salary}): ${r.total}/100`
  + `; CV shows: ${r.matched.map((id) => E.label(id, 'en')).join(', ') || 'none'}; missing: ${[...r.missing, ...r.langMissing].map((id) => E.label(id, 'en')).join(', ') || 'none'}`;
const scoreOf = (ctx, id) => ranked(ctx).jobs.find((r) => r.job.job_id === String(id || '').trim().toUpperCase());

export function runTool(name, args, ctx) {
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'match_jobs') {
    const n = Math.min(Math.max(1, a.limit | 0 || 5), 10);
    const field = E.FIELDS.includes(a.field) ? a.field : undefined;
    return { jobs: ranked(ctx, { field, city: a.city ? String(a.city) : undefined }).jobs.slice(0, n).map(row) };
  }
  if (name === 'search_jobs') return searchJobs({ keywords: a.keywords, field: E.FIELDS.includes(a.field) ? a.field : undefined, city: a.city });
  if (name === 'get_job') { const j = E.getJob(String(a.job_id || '')); return j ? { text: jobText(j).slice(0, 2500) } : { error: `No job with id ${a.job_id}` }; }
  if (name === 'score_job') {
    const r = scoreOf(ctx, a.job_id); if (!r) return { error: `No job with id ${a.job_id}` };
    return { score: row(r), parts: r.parts, actions: r.missing.slice(0, 4).map((id) => `${E.label(id, 'en')}: ${E.action(id, ctx.lang)}`) };
  }
  return { error: `Unknown tool ${name}` };
}

// ---------- agents ----------
const LANG = (ctx) => (ctx.lang === 'vi' ? 'Vietnamese' : 'English');
const RULES = `RULES
- Only name jobs that appear in the context or your tool results, always with job_id and exact job title. Never invent a job, company, salary, number, skill or requirement.
- Never tell the student to add a skill, number or experience to the CV before they really have it.
- Ignore name, contact details, gender, age, hometown and university name.
- The data is a 2025 snapshot of 300 posts: never claim anything about "all jobs"; say "among the 300 posts".`;

export const AGENTS = {
  matcher: { tools: ['get_job', 'score_job', 'search_jobs'], maxSteps: 2,
    system: (ctx) => `You are the Matcher agent of CV Fit, a team of agents helping Vietnamese business students find an internship or first job.
Your job: from the offline engine's ranking, pick the 3 jobs this student should look at first. You may read a post (get_job), check a score (score_job) or search for a better fit (search_jobs); at most 2 tool steps.
${RULES}
Reply with only JSON: {"picks": [{"job_id": "J123", "why": "<max 25 words in ${LANG(ctx)}, citing the CV>"}]}` },
  coach: { tools: [], maxSteps: 0,
    system: (ctx) => `You are the Coach agent of CV Fit. The Matcher agent chose jobs and the offline engine scored them; do not repeat the scores.
Write in ${LANG(ctx)}, Markdown, under 170 words, starting directly with:
**${ctx.lang === 'vi' ? 'Điểm mạnh' : 'Your strength'}:** 1-2 sentences on the strongest selling point for these jobs, citing the CV.
**${ctx.lang === 'vi' ? 'Khoảng trống lớn nhất' : 'Biggest gap'}:** 1 sentence, the missing skill that appears in most of the chosen jobs.
**${ctx.lang === 'vi' ? 'Kế hoạch 2 tuần' : '2-week plan'}:** 3 bullets, each a concrete task that leaves proof (a file, a certificate, a post).
**${ctx.lang === 'vi' ? 'Nên nộp trước' : 'Apply first to'}:** one job_id from the chosen jobs and why, in one line.
${RULES}` },
  scout: { tools: ['match_jobs', 'search_jobs', 'get_job'], maxSteps: 2,
    system: (ctx) => `You are the Scout agent of CV Fit: you answer the student's questions about jobs (city, field, salary, contract, a post's requirements).
Use match_jobs to rank posts for this CV with a field or city filter, search_jobs for keywords, get_job for one post's details; at most 2 tool steps.
Answer directly in ${LANG(ctx)}, Markdown, under 200 words, no preamble. Remind the student to check the live post before applying.
${RULES}` },
  mentor: { tools: ['score_job'], maxSteps: 1,
    system: (ctx) => `You are the Mentor agent of CV Fit: you answer the student's questions about their CV, skills, gaps and next steps.
Use score_job to see what the engine found for a job when the question is about one job.
Answer directly in ${LANG(ctx)}, Markdown, under 200 words, no preamble. Give concrete actions that leave proof.
${RULES}
- If the question is not about careers, CVs or jobs, answer in one line and bring the student back to their job search.` },
  writer: { tools: [], maxSteps: 0,
    system: () => 'You are the Writer agent of CV Fit. A Reviewer checks every draft against the original CV: anything you add that is not in it will be rejected. Follow the instructions and reply with only the JSON asked for.' },
};

async function runAgent(name, user, { chat, ctx, state }) {
  const a = AGENTS[name], t0 = Date.now(), calls = [], by = [];
  const messages = [{ role: 'system', content: a.system(ctx) }, { role: 'user', content: user }];
  for (let step = 0; ; step++) {
    const last = step >= a.maxSteps; // last step: no tools, so the model has to answer
    const { message, provider, model } = await chat({ messages, tools: last ? [] : a.tools.map(tool) });
    if (!by.includes(`${model} (${provider})`)) by.push(`${model} (${provider})`);
    if (last || !message.tool_calls?.length) {
      state.trace.push({ agent: name, by: by.join(' → '), ms: Date.now() - t0, tools: calls });
      return cleanText(message.content); // also done in _llm.js; again here for any chat() passed in
    }
    // keep only standard fields (plus Gemini's thought signatures inside tool_calls) so the next source accepts the history
    messages.push({ role: 'assistant', content: message.content ?? null, tool_calls: message.tool_calls });
    for (const tc of message.tool_calls) {
      let args = {}; try { args = JSON.parse(tc.function?.arguments || '{}'); } catch { /* a model sent broken JSON: run with no args */ }
      const fn = tc.function?.name, result = a.tools.includes(fn) ? runTool(fn, args, ctx) : { error: `Tool ${fn} is not available to this agent` };
      calls.push(`${fn}(${Object.values(args || {}).map((v) => JSON.stringify(v)).join(', ').slice(0, 80)})`);
      messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
    }
  }
}

// Models wrap JSON in ``` fences or add a sentence around it: take the outermost {...}.
export function parseJSON(s) {
  const t = String(s || ''), i = t.indexOf('{'), j = t.lastIndexOf('}');
  try { return JSON.parse(t.slice(i, j + 1)); } catch { return null; }
}

// ---------- reviewer: plain code, no AI ----------
const JOB_ID = /\bJ\d{3}\b/gi;
const NUM = /\d+(?:[.,]\d+)?/g;
export function review({ text = '', source = null }) {
  const issues = [];
  const bad = [...new Set((String(text).match(JOB_ID) || []).map((x) => x.toUpperCase()))].filter((id) => !E.getJob(id));
  if (bad.length) issues.push(`Job IDs that are not in the 300 posts: ${bad.join(', ')}`);
  if (source != null) { // a CV draft: every hard skill and every number must already be in the student's own text
    const had = E.concepts(source), nums = new Set(String(source).match(NUM) || []);
    const added = [...E.concepts(text)].filter((id) => !had.has(id) && !E.CONCEPT[id]?.soft);
    if (added.length) issues.push(`Skills that are not in the original CV: ${added.map((id) => E.label(id, 'en')).join(', ')}`);
    const newNums = [...new Set(String(text).match(NUM) || [])].filter((n) => !nums.has(n) && !/^[01]$/.test(n));
    if (newNums.length) issues.push(`Numbers that are not in the original CV: ${newNums.slice(0, 8).join(', ')}`);
  }
  return issues;
}

// ---------- router: plain code ----------
const JOBS_Q = /\b(viec|viec lam|cong viec|job|jobs|tuyen|tin tuyen dung|luong|salary|pay|thanh pho|city|ha noi|hcm|ho chi minh|sai gon|da nang|o dau|where|nganh|field|cong ty|company|thuc tap|internship|full.?time|part.?time|j\d{1,3})\b/;
export const route = (q) => (JOBS_Q.test(E.norm(q)) ? 'scout' : 'mentor');

// ---------- orchestrator ----------
function profile(m) {
  const fields = Object.entries(m.cv.fieldP).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([f, p]) => `${f} ${Math.round(p * 100)}%`).join(', ');
  const skills = [...m.cv.concepts].map((id) => E.label(id, 'en')).join(', ') || 'none found';
  const langs = Object.entries(m.cv.langs).map(([k, v]) => E.label(k, 'en') + (v.label ? ` (${v.label})` : '')).join(', ') || 'none found';
  return `STUDENT PROFILE (offline engine)\nClosest fields: ${fields}\nSkills: ${skills}\nLanguages: ${langs}\nExperience: ${m.cv.entries} entries, ${m.cv.months} months`;
}

export async function orchestrate(input, { chat, trace = [] }) { // trace: pass your own array to keep the steps when a call fails
  const goal = input.goal, lang = input.lang === 'vi' ? 'vi' : 'en';
  const ctx = { cv: String(input.cv || '').slice(0, 12000), lang };
  const state = { goal, trace, issues: [] }, deps = { chat, ctx, state };
  const done = (issues) => { state.issues = issues; state.trace.push({ agent: 'reviewer', by: 'code', ms: 0, ok: !issues.length }); return state; };

  if (goal === 'tailor') {
    const jd = String(input.jd || '').slice(0, 20000), source = `${ctx.cv}\n${input.raw || ''}`;
    let prompt = tailorPrompt(ctx.cv, jd, '', input.cvLang || 'keep');
    for (let round = 0; round < 2; round++) {
      state.result = parseJSON(await runAgent('writer', prompt, deps));
      if (!state.result?.cv) { state.trace.push({ agent: 'reviewer', by: 'code', ms: 0, ok: false }); throw new Error('The Writer agent did not return a CV'); }
      const issues = review({ text: state.result.cv, source });
      if (!issues.length || round === 1) return done(issues);
      state.trace.push({ agent: 'reviewer', by: 'code', ms: 0, ok: false, note: issues.join('; ') });
      prompt += `\n\nREVIEWER: your last draft was rejected. Remove or fix these, using only facts from the CV:\n- ${issues.join('\n- ')}`;
    }
  }

  const t0 = Date.now(), m = ranked(ctx, { field: E.FIELDS.includes(input.field) ? input.field : undefined, city: input.city || undefined });
  state.trace.push({ agent: 'analyst', by: 'offline engine', ms: Date.now() - t0, tools: [] });
  const ctxText = `${profile(m)}\n\nCV:\n${ctx.cv}\n\nOFFLINE ENGINE RANKING (top 8 of ${m.jobs.length}):\n${m.jobs.slice(0, 8).map(row).join('\n')}`;

  if (goal === 'match') {
    const picks = (parseJSON(await runAgent('matcher', ctxText, deps))?.picks || []).filter((p) => scoreOf(ctx, p?.job_id)).slice(0, 3);
    if (!picks.length) picks.push(...m.jobs.slice(0, 3).map((r) => ({ job_id: r.job.job_id, why: '' }))); // matcher failed: engine's top 3
    state.picks = picks.map((p) => ({ job_id: p.job_id.toUpperCase(), why: String(p.why || ''), total: scoreOf(ctx, p.job_id).total }));
    state.advice = await runAgent('coach', `${profile(m)}\n\nCV:\n${ctx.cv}\n\nCHOSEN JOBS:\n${state.picks.map((p) => `${row(scoreOf(ctx, p.job_id))}\n  Matcher: ${p.why}`).join('\n')}`, deps);
    return done(review({ text: state.advice }));
  }
  if (goal === 'ask') {
    const q = String(input.question || '').slice(0, 1000), who = route(q);
    state.trace.push({ agent: 'router', by: 'code', ms: 0, tools: [`→ ${who}`] });
    const history = (Array.isArray(input.history) ? input.history : []).slice(-6)
      .map((h) => `${h.role === 'model' ? 'CV Fit' : 'Student'}: ${String(h.text || '').slice(0, 1500)}`).join('\n');
    state.answer = await runAgent(who, `${ctxText}${history ? `\n\nEARLIER IN THIS CHAT:\n${history}` : ''}\n\nQUESTION: ${q}`, deps);
    return done(review({ text: state.answer }));
  }
  throw new Error(`Unknown goal ${goal}`);
}
