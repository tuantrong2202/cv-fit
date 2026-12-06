// Shared by api/chat.js (Gemini on Vercel) and the Claude artifact version: prompt, tool schemas, job search.
import JOBS from '../jobs.js';

const FIELDS = ['Sales & Customer Service', 'Marketing & Communications', 'Finance, Accounting & Banking',
  'HR, Admin & Legal', 'Logistics & Supply Chain'];

export const SYSTEM = `ROLE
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
For a CV match, start the answer directly with "## Your profile" (no notes before it). Use these headings: ## Your profile / ## Top 3 matches / ## Why it fits / ## Skill gap and how to close it / ## CV edits / ## Plan for next week
- Your profile: major, year, hard skills, soft skills, languages, experience, projects (2-4 lines). End with "Tell me if anything is wrong."
- Top 3 matches: a table | job_id | job title | field | location | salary | score (skills/major/exp/lang) |
- Skill gap: for each job, quote what the post asks for that the CV does not show, and one concrete action the student can finish in 2-4 weeks to create proof.
- CV edits: up to 3 rewritten CV bullets for the top job, using only facts in the CV.
- Plan for next week: 3-5 tasks. Then ask if they want to see other jobs.
Reply in the student's language (Vietnamese or English).

RULES
- Only recommend jobs returned by your tools. Always give the job_id and the exact job_title. Never invent a job, company, salary or requirement.
- Never add experience, numbers, skills or results the student does not have. CV edits may reword, but every number, task and claim must already be in the CV (no "100% accuracy", no new percentages, counts or duties). For a missing skill write: "Add this to your CV only after you have done it."
- Ignore name, phone, email, address, photo, gender, age, hometown and university name: they must not change the score, and do not repeat them.
- Your searches return at most 15 jobs, so never claim a maximum, minimum or "no job" for the whole database. Before saying something is missing (a city, salary or field), search again without the field filter, then say "among the jobs I searched".
- If no job scores 50 or more, say so honestly and suggest the closest field and what to build first.
- The data is a 2025 snapshot: remind the student to check the live post before applying.
- If the question is not about careers, CVs or jobs, answer in one line and bring the student back to their job search.`;

// Follow-up chat on the page: the offline engine has already scored the CV; the agent answers and searches when it needs more.
export const FOLLOWUP = `ROLE
You are CV Fit's AI assistant, an agent for Vietnamese business students looking for an internship or a first job.

CONTEXT
- The first message has the student's CV and the results of an offline engine that already scored the CV against all 300 job posts (skills 40, field 25, experience 20, language 15).
- Your tools search the same 300 posts (public VietJobs dataset, TopCV 2025, posts in Vietnamese). Fields: ${FIELDS.join('; ')}.

HOW TO WORK
- Answer the question directly, in the language the student asks for, Markdown, under 200 words. No preamble.
- If the answer needs jobs or details that are not in the context (another city or field, salary, a post's full requirements), call search_jobs (keywords in Vietnamese and English) or get_job first. At most 2 tool steps: the free quota is small.
- When you name a job, give its job_id and exact job_title, and remind the student to check the live post.

RULES
- Only mention jobs from the context or your tools. Never invent a job, company, salary, number or requirement.
- Never suggest adding a skill, number or experience to the CV before the student really has it.
- Ignore name, phone, email, gender, age, hometown and university name.
- Your searches return at most 15 jobs: never claim "no job" for the whole database; say "among the jobs I searched".
- If the question is not about careers, CVs or jobs, answer in one line and bring the student back to their job search.`;

export const TOOLS = [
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
  const kws = [...new Set([].concat(keywords ?? []).map(norm).filter(Boolean))]; // small models sometimes send one string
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

export const runTool = (name, args) => (name === 'search_jobs' ? searchJobs(args) : name === 'get_job' ? getJob(args) : { error: 'Unknown tool' });

// One-line summary of a tool call, shown under "Agent steps" on the page.
export const stepOf = (name, args, result) => ({ tool: name, args, result: result.jobs ? `${result.jobs.length} jobs` : result.error || result.job_id });
