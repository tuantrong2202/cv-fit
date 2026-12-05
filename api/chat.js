// CV Fit agent: Gemini + 2 tools (search_jobs, get_job) over 300 real job posts.
// Vercel serverless function. Needs env GEMINI_API_KEY; optional GEMINI_MODEL.
import JOBS from './_jobs.js';

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const FIELDS = ['Sales & Customer Service', 'Marketing & Communications', 'Finance, Accounting & Banking',
  'HR, Admin & Legal', 'Logistics & Supply Chain'];

const SYSTEM = `ROLE
You are CV Fit, an AI career agent for Vietnamese business students (3rd-4th year and fresh graduates) looking for an internship or a first job.

CONTEXT
- You can only see jobs through your tools. The database has 300 real entry-level job posts in Vietnam (public VietJobs dataset, collected from TopCV in 2025). Fields: ${FIELDS.join('; ')}.
- Job posts are written in Vietnamese.

HOW TO WORK (you are an agent: plan, call tools, check, then answer)
1. Read the CV. Decide which 1-2 fields fit best.
2. Call search_jobs once or twice (once per likely field; you may call them in parallel). Use 5-10 keywords in BOTH Vietnamese and English (e.g. "kế toán", "accounting", "excel", "misa", "tiếng anh").
3. Call get_job for your best 3 candidates (in parallel, in one step) to read the full requirements before scoring. Keep tool use to 3 steps or fewer: the free API quota is small.
4. Score each of the top 3 jobs from 0 to 100 and show the breakdown: required skills 40, major and qualifications 25, experience and projects 20, language requirements 15.

FORMAT (Markdown, under 450 words unless asked)
Use these headings: ## Your profile / ## Top 3 matches / ## Why it fits / ## Skill gap and how to close it / ## CV edits / ## Plan for next week
- Your profile: major, year, hard skills, soft skills, languages, experience, projects (2-4 lines). End with "Tell me if anything is wrong."
- Top 3 matches: a table | job_id | job title | field | location | salary | score (skills/major/exp/lang) |
- Skill gap: for each job, quote what the post asks for that the CV does not show, and one concrete action the student can finish in 2-4 weeks to create proof.
- CV edits: up to 3 rewritten CV bullets for the top job, using only facts in the CV.
- Plan for next week: 3-5 tasks. Then ask if they want to see other jobs.
Reply in the student's language (Vietnamese or English).

RULES
- Only recommend jobs returned by your tools. Always give the job_id and the exact job_title. Never invent a job, company, salary or requirement.
- Never add experience, numbers, skills or results the student does not have. For a missing skill write: "Add this to your CV only after you have done it."
- Ignore name, phone, email, address, photo, gender, age, hometown and university name: they must not change the score, and do not repeat them.
- If no job scores 50 or more, say so honestly and suggest the closest field and what to build first.
- The data is a 2025 snapshot: remind the student to check the live post before applying.
- If the question is not about careers, CVs or jobs, answer in one line and bring the student back to their job search.`;

const TOOLS = [
  {
    name: 'search_jobs',
    description: 'Search the 300 job posts. Returns up to `limit` jobs ranked by how many keywords they contain.',
    parameters: {
      type: 'object',
      properties: {
        keywords: { type: 'array', items: { type: 'string' }, description: 'Skills, job words, tools; Vietnamese and English.' },
        field: { type: 'string', enum: FIELDS, description: 'Optional field filter.' },
        city: { type: 'string', description: 'Optional city, e.g. "Hà Nội", "Hồ Chí Minh", "Đà Nẵng".' },
        limit: { type: 'integer', description: 'Max results, default 10, max 15.' },
      },
      required: ['keywords'],
    },
  },
  {
    name: 'get_job',
    description: 'Get the full post (requirements, description, skills, salary) for one job_id such as "J123".',
    parameters: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'] },
  },
];

const norm = (s) => String(s || '').toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const CITY_ALIAS = { 'ha noi': ['ha noi', 'ha dong'], 'hanoi': ['ha noi', 'ha dong'], 'hcm': ['ho chi minh'],
  'tp hcm': ['ho chi minh'], 'sai gon': ['ho chi minh'], 'ho chi minh city': ['ho chi minh'] };
const INDEX = JOBS.map((j) => ({
  job: j,
  title: norm(j.job_title),
  text: norm([j.job_title, j.technical_skills, j.soft_skills, j.languages_required, j.qualifications,
    j.requirements, j.description].join(' ')),
  loc: norm(j.location),
}));

export function searchJobs({ keywords = [], field, city, limit = 10 } = {}) {
  const kws = [...new Set(keywords.map(norm).filter(Boolean))];
  const cities = city ? (CITY_ALIAS[norm(city)] || [norm(city)]) : null;
  const hits = INDEX
    .filter((x) => !field || x.job.field === field)
    .filter((x) => !cities || cities.some((c) => x.loc.includes(c)))
    .map((x) => ({ x, score: kws.reduce((s, k) => s + (x.title.includes(k) ? 2 : 0) + (x.text.includes(k) ? 1 : 0), 0) }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score);
  const n = Math.min(Math.max(1, limit | 0 || 10), 15);
  return {
    total_matched: hits.length,
    jobs: hits.slice(0, n).map(({ x: { job: j }, score }) => ({
      job_id: j.job_id, job_title: j.job_title, field: j.field, location: j.location, contract_type: j.contract_type,
      experience_required: j.experience_required, salary: j.salary, technical_skills: j.technical_skills,
      languages_required: j.languages_required, keyword_hits: score,
    })),
  };
}

export function getJob({ job_id } = {}) {
  return JOBS.find((j) => j.job_id === String(job_id).toUpperCase().trim()) || { error: `No job with id ${job_id}` };
}

const run = (name, args) => (name === 'search_jobs' ? searchJobs(args) : name === 'get_job' ? getJob(args) : { error: 'Unknown tool' });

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
  const messages = req.body?.messages;
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'messages required' });

  // Stateless: the page sends the visible chat each time. Cap size so one visitor cannot burn the quota.
  const contents = messages.slice(-10).map((m) => ({
    role: m.role === 'model' ? 'model' : 'user',
    parts: [{ text: String(m.text || '').slice(0, 8000) }],
  }));
  const steps = [];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

  for (let i = 0; i < 6; i++) {
    const r = await gemini(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents, tools: [{ functionDeclarations: TOOLS }],
        generationConfig: { thinkingConfig: { thinkingLevel: process.env.GEMINI_THINKING || 'low' } } }),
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
        const result = run(fc.name, fc.args || {});
        steps.push({ tool: fc.name, args: fc.args || {}, result: result.jobs ? `${result.jobs.length} jobs` : result.error || result.job_id });
        return { functionResponse: { name: fc.name, ...(fc.id && { id: fc.id }), response: { result } } };
      }),
    });
  }
  res.status(502).json({ error: 'Agent stopped after 6 steps', steps });
}
