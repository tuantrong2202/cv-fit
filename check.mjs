// Offline self-check: tools + agent loop with a fake Gemini. Run: node check.mjs
import assert from 'node:assert';
import handler, { searchJobs, getJob } from './api/chat.js';

const fin = searchJobs({ keywords: ['kế toán', 'accounting', 'excel', 'misa'], field: 'Finance, Accounting & Banking', city: 'Hà Nội' });
assert(fin.jobs.length > 0 && fin.jobs.every((j) => j.field.startsWith('Finance')));
assert(fin.jobs.every((j) => /ha noi|ha dong|hà nội|hà đông/.test(j.location)), 'city alias');
assert.equal(getJob({ job_id: 'j001' }).job_title, 'Management Trainee');
assert(getJob({ job_id: 'J999' }).error);
assert.equal(searchJobs({ keywords: ['zzzz'] }).jobs.length, 0);

process.env.GEMINI_API_KEY = 'test'; // chat mode goes through the free-source chain (_llm.js), here Gemini's OpenAI-compatible endpoint
const sent = [];
const ok = (message) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message }] }) });
const replies = [
  ok({ content: null, tool_calls: [{ id: 'c1', type: 'function', extra_content: { google: { thought_signature: 'sig1' } },
    function: { name: 'search_jobs', arguments: '{"keywords":["kế toán"]}' } }] }),
  ok({ content: '## Your profile\nok' }),
];
globalThis.fetch = async (_u, o) => { sent.push(JSON.parse(o.body)); return replies.shift(); };
let out; const res = { status() { return this; }, json(b) { out = b; } };
await handler({ method: 'POST', body: { messages: [{ role: 'user', text: 'Match my CV: accounting' }] } }, res);
assert.equal(out.text, '## Your profile\nok');
assert.equal(out.steps[0].tool, 'search_jobs');
assert(out.by.includes('gemini'), 'says which source answered');
assert.equal(sent[1].messages[2].tool_calls[0].extra_content.google.thought_signature, 'sig1', 'signature sent back');
assert(sent[0].messages[0].content.includes('You are CV Fit, an AI career agent'), 'default system prompt');
assert(JSON.parse(sent[1].messages[3].content).jobs.length > 0, 'tool result sent back');
console.log('ok', fin.total_matched, 'finance jobs in Hanoi matched;', fin.jobs.slice(0, 3).map((j) => j.job_id + ' ' + j.job_title).join(' | '));

// Retry on 503 then succeed.
const seq = [{ ok: false, status: 503, json: async () => ({ error: { message: 'high demand' } }) }, ok({ content: 'hello' })];
globalThis.fetch = async () => seq.shift();
await handler({ method: 'POST', body: { messages: [{ role: 'user', text: 'Hi' }] } }, res);
assert.equal(out.text, 'hello', 'retried after 503');
console.log('ok retry');
replies.push(ok({ content: 'ok' }));
globalThis.fetch = async (_u, o) => { sent.push(JSON.parse(o.body)); return replies.shift(); };
await handler({ method: 'POST', body: { mode: 'followup', messages: [{ role: 'user', text: 'CV... QUESTION: jobs in Da Nang?' }] } }, res);
assert(sent.at(-1).messages[0].content.includes("CV Fit's AI assistant") && sent.at(-1).tools, 'followup mode: agent prompt + tools');
console.log('ok followup agent');

// ---- CV Studio ----
const { parseCV, cvText, docxXML, cvHTML, buildPrompt } = await import('./cv.js');
const cv = parseCV(`# Nguyễn Văn A
a@x.com | Hà Nội
## Education
### Foreign Trade University | Hanoi
BBA | 2023 – 2027
- GPA **3.6**/4 & dean's list
## Skills & Interests
**Languages:** English <IELTS 6.5>`);
assert.equal(cv.name, 'Nguyễn Văn A');
assert.deepEqual(cv.header, ['a@x.com | Hà Nội']);
assert.deepEqual(cv.sections[0].items[0].head, ['Foreign Trade University', 'Hanoi']);
assert.deepEqual(cv.sections[0].items[0].sub, ['BBA', '2023 – 2027']);
assert.equal(cv.sections[0].items[0].bullets.length, 1);
assert.equal(cv.sections[1].items[0].text, '**Languages:** English <IELTS 6.5>');
assert(cvText(cv).includes('- GPA 3.6/4 & dean\'s list'));
const xml = docxXML(cv, 'harvard');
assert(xml.includes('&lt;IELTS 6.5&gt;') && xml.includes('&amp; dean') && !xml.includes('<IELTS'), 'docx escapes text');
assert(cvHTML(cv).includes('&lt;IELTS 6.5&gt;') && cvHTML(cv).includes('<b>3.6</b>'), 'html escapes text, keeps bold');
assert(buildPrompt('x', 'English').includes('Never invent facts'));

const { pageText, default: fetchHandler } = await import('./api/fetch.js');
assert.equal(pageText('<html><body><script>x=1</script><h1>Kế toán</h1><p>Excel &amp; MISA</p></body></html>'), 'Kế toán\nExcel & MISA');
const ld = pageText('<script type="application/ld+json">{"@type":"JobPosting","title":"Thực tập kế toán","description":"&lt;p&gt;Lập chứng từ&lt;/p&gt;"}</script><body>menu</body>');
assert(ld.startsWith('Thực tập kế toán') && ld.includes('Lập chứng từ') && !ld.includes('menu'), 'JobPosting JSON-LD wins');
let fo; const fres = { status(c) { this.c = c; return this; }, json(b) { fo = b; } };
await fetchHandler({ query: { job: 'j134' } }, fres);
assert(fo.text.startsWith('Kế toán viên thực tập (J134)'));
await fetchHandler({ query: { url: 'http://127.0.0.1/admin' } }, fres);
assert.equal(fres.c, 400, 'private host blocked');

// Prompt (JSON) mode of /api/chat, with a photo
globalThis.fetch = async (_u, o) => { sent.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"cv":"# A"}' }] } }] }) }; };
await handler({ method: 'POST', body: { prompt: 'Build', image: { mime: 'image/png', data: 'AAAA' } } }, res);
assert.deepEqual(out.data, { cv: '# A' });
const last = sent.at(-1);
assert(last.contents[0].parts[1].inline_data && last.generationConfig.responseMimeType === 'application/json' && !last.tools);
// Text-only prompt: the free-source chain answers (fenced JSON is fine); a non-JSON answer falls back to native Gemini.
globalThis.fetch = async (u) => ok({ content: 'Here:\n```json\n{"cv":"# B"}\n```' });
await handler({ method: 'POST', body: { prompt: 'Build' } }, res);
assert.deepEqual(out.data, { cv: '# B' }, 'text prompt via chain'); assert(out.by.includes('gemini'));
const urls = [];
globalThis.fetch = async (u) => { urls.push(u); return u.includes('/chat/completions') ? ok({ content: 'sorry, no JSON' })
  : { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"cv":"# C"}' }] } }] }) }; };
await handler({ method: 'POST', body: { prompt: 'Build' } }, res);
assert.deepEqual(out.data, { cv: '# C' }, 'non-JSON answer falls back to Gemini'); assert(out.tried.includes('no JSON'));
assert(urls.at(-1).includes(':generateContent'));
console.log('ok cv studio');

// ---- offline engine (no AI) ----
const E = await import('./engine.js');
const { toMD } = await import('./cv.js');
const ACC = `Third-year student, Accounting & Auditing, Hanoi.
Skills: Excel (VLOOKUP, SUMIFS, PivotTable); MISA accounting software (used in class); English: IELTS 6.5.
Experience:
- Treasurer, Finance Club (09/2025 – now): keep the club's income and expense book for 40 members; prepare a monthly report.
- Part-time cashier, a coffee shop (06/2025 – 08/2025): count cash at the end of each shift.
Soft skills: careful, honest.`;
const WEAK = `Second-year student, International Business, Hanoi.
Skills: Microsoft Word and PowerPoint; English: B2.
Wants: an internship in Logistics & Supply Chain.`;
assert(E.concepts('Thành thạo Excel, phần mềm kế toán MISA').has('accsw') && E.concepts('Thành thạo Excel').has('office'), 'VI terms + implied concept');
assert(E.concepts('keep the income and expense book').has('accounting'), 'EN term maps to the same concept');
assert(!E.concepts('Có kỷ luật cao').has('legal') && !E.concepts('Hà Nội, khó khăn').has('warehouse'), 'no false hits on short Vietnamese syllables');
const acc = E.matchJobs(ACC);
assert.equal(Object.entries(acc.cv.fieldP).sort((a, b) => b[1] - a[1])[0][0], 'Finance, Accounting & Banking', 'NB picks the field');
assert(acc.jobs[0].job.field.startsWith('Finance') && acc.jobs[0].total >= 80, 'accounting CV -> finance job on top');
assert.equal(acc.cv.langs.en.label, 'IELTS 6.5');
assert(acc.cv.months >= 10 && acc.cv.entries >= 2, 'date ranges counted');
const weak = E.matchJobs(WEAK, { field: 'Logistics & Supply Chain' });
assert(weak.jobs.every((r) => r.job.field === 'Logistics & Supply Chain') && weak.jobs[0].total < acc.jobs[0].total, 'weak CV scores lower');
assert(!weak.cv.concepts.has('logistics'), 'a wish line is not a skill');
assert(E.matchJobs(ACC, { city: 'HCM' }).jobs.every((r) => r.job.location.includes('hồ chí minh')), 'city alias');
const md = E.parseRawCV(ACC);
const p = (await import('./cv.js')).parseCV(md);
assert(p.sections.some((s) => s.title === 'Leadership & Activities' && s.items[0].head[0] === 'Finance Club'), 'club role -> Activities');
assert(md.includes('Part-time cashier | 06/2025 – 08/2025') && md.includes('**Languages:** English: IELTS 6.5') && md.includes('[University name]'));
assert.equal(toMD(p), md, 'toMD is the inverse of parseCV');
const jd = E.jdProfile('Thực tập sinh xuất nhập khẩu\nYêu cầu: Tiếng Anh giao tiếp tốt. Có 6 tháng kinh nghiệm là lợi thế.\nMô tả: chuẩn bị chứng từ xuất nhập khẩu');
assert(jd.concepts.has('xnk') && jd.langs.includes('en') && jd.need === 0 && jd.field === 'Logistics & Supply Chain', 'JD read without AI; "lợi thế" = optional');
const tl = E.tailorOffline(md, (await import('./cv.js')).jobText(E.getJob('J134')));
assert(tl.md.startsWith('# Your Name') && /## Summary\nAccounting & Auditing student\. Relevant to this job: /.test(tl.md), 'summary from CV facts');
assert(tl.md.indexOf('## Skills') < tl.md.indexOf('## Experience'), 'skills moved up');
for (const w of ['40 members', 'IELTS 6.5', 'Treasurer']) assert(tl.md.includes(w), 'tailoring keeps the facts: ' + w);
console.log('ok engine', acc.jobs[0].total, acc.jobs[0].job.job_id, '| weak', weak.jobs[0].total, '| J134 fit', tl.total);

// ---- free AI sources in order (api/_llm.js) ----
const { makeChat, providersFromEnv, resetCooldown } = await import('./api/_llm.js');
const P = [{ name: 'a', url: 'https://a.test/v1', key: 'k', model: 'ma' }, { name: 'b', url: 'https://b.test/v1', key: 'k', model: 'mb' }];
const okMsg = (content, tool_calls) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content, tool_calls } }] }) });
const fail = (status) => ({ ok: false, status, headers: new Headers({ 'retry-after': '120' }), json: async () => ({ error: { message: 'nope' } }) });
let hits = [];
globalThis.fetch = async (u) => { hits.push(new URL(u).host); return u.startsWith('https://a.') ? fail(429) : okMsg('from b'); };
const ch = makeChat(P);
let got = await ch({ messages: [] });
assert.equal(got.provider, 'b', '429 -> next source');
await ch({ messages: [] });
assert.deepEqual(hits, ['a.test', 'b.test', 'b.test'], 'a source out of quota is skipped while it cools down');
resetCooldown(); hits = [];
globalThis.fetch = async (u) => { hits.push(new URL(u).host); if (u.startsWith('https://a.')) throw Object.assign(new Error('t'), { name: 'TimeoutError' }); return okMsg('b'); };
assert.equal((await ch({ messages: [] })).provider, 'b', 'timeout -> next source');
globalThis.fetch = async (u) => (u.startsWith('https://a.') ? okMsg('  ') : fail(400));
await assert.rejects(ch({ messages: [] }), (e) => e.allOut && /a: empty answer; b: 400/.test(e.message), 'empty answer and 400 skipped; all out');
resetCooldown();
assert.deepEqual(providersFromEnv({ GROQ_API_KEY: 'x', OPENROUTER_API_KEY: 'y', LLM_BASE_URL: 'http://localhost:11434/v1', LLM_MODEL: 'qwen3:8b' }).map((p) => p.name), ['custom', 'openrouter'], 'order; groq needs a model');
console.log('ok free sources');

// ---- agent team (api/_agents.js) with a scripted model ----
const A = await import('./api/_agents.js');
assert.equal(A.route('Làm sao để tự tin khi phỏng vấn?'), 'mentor', '"tự tin" is not a job question');
assert.equal(A.route('Có tin tuyển dụng kế toán không?'), 'scout');
{ // /api/health is locked without the right token
  const { default: health } = await import('./api/health.js');
  const res = { code: 0, status(c) { this.code = c; return this; }, json() { return this; } };
  delete process.env.HEALTH_TOKEN; await health({ query: {} }, res); assert.equal(res.code, 404, 'no HEALTH_TOKEN -> 404');
  process.env.HEALTH_TOKEN = 's3'; await health({ query: { token: 'x' } }, res); assert.equal(res.code, 404, 'wrong token -> 404');
  delete process.env.HEALTH_TOKEN;
}
const call = (name, args, id = 'c1') => [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }];
const scripted = (replies, log = []) => async (req) => { log.push(req); const r = replies.shift(); return { message: { role: 'assistant', ...r }, provider: 'fake', model: 'm' }; };
let log = [];
let st = await A.orchestrate({ goal: 'match', cv: ACC, lang: 'en' }, { chat: scripted([
  { tool_calls: call('score_job', { job_id: 'J134' }) },
  { content: '```json\n{"picks":[{"job_id":"J134","why":"Treasurer keeps the book"},{"job_id":"J999","why":"x"}]}\n```' },
  { content: '**Your strength:** bookkeeping. **Apply first to:** J134, then J777.' },
], log) });
assert.deepEqual(st.trace.map((s) => s.agent), ['analyst', 'matcher', 'coach', 'reviewer']);
assert.deepEqual(st.picks.map((p) => p.job_id), ['J134'], 'invented job dropped from picks');
assert(st.trace[1].tools[0].startsWith('score_job') && JSON.parse(log[1].messages.at(-1).content).score.startsWith('J134'), 'matcher used a tool');
assert.equal(log[2].tools.length, 0, 'coach has no tools');
assert(st.issues[0].includes('J777') && st.trace.at(-1).ok === false, 'reviewer flags an invented job id');
st = await A.orchestrate({ goal: 'ask', cv: ACC, lang: 'vi', question: 'Có việc kế toán ở Đà Nẵng không?' }, { chat: scripted([
  { tool_calls: call('match_jobs', { city: 'Đà Nẵng', field: 'Finance, Accounting & Banking' }) }, { content: 'Có J134.' }], log = []) });
assert.equal(st.trace[1].tools[0], '→ scout');
assert(log[0].tools.some((x) => x.function.name === 'match_jobs') && st.answer === 'Có J134.' && !st.issues.length);
st = await A.orchestrate({ goal: 'ask', cv: ACC, lang: 'en', question: 'What should I learn first?' }, { chat: scripted([{ content: '<think>hmm</think>Learn Power BI.' }]) });
assert(st.trace[1].tools[0] === '→ mentor' && st.answer === 'Learn Power BI.', 'mentor; reasoning tags removed');
st = await A.orchestrate({ goal: 'tailor', cv: md, raw: ACC, jd: 'Kế toán viên thực tập', lang: 'en' }, { chat: scripted([
  { content: '{"cv":"# Your Name\\n## Skills\\n- Excel, Power BI, SAP\\n- Grew sales 95%","changes":[]}' },
  { content: '{"cv":"# Your Name\\n## Skills\\n- Excel, MISA","changes":["moved skills up"]}' }], log = []) });
assert.deepEqual(st.trace.map((s) => s.agent), ['writer', 'reviewer', 'writer', 'reviewer']);
assert(st.trace[1].note.includes('Data analysis') && st.trace[1].note.includes('95') && log[1].messages[1].content.includes('REVIEWER'), 'reviewer sends invented facts back');
assert(!st.issues.length && st.result.cv.includes('MISA'), 'second draft passes');
assert(A.runTool('search_jobs', { keywords: 'kế toán' }, {}).jobs.length > 0 && A.runTool('get_job', null, {}).error, 'tools survive sloppy args');
const { default: agentsHandler } = await import('./api/agents.js');
for (const k of ['OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'LLM_BASE_URL']) delete process.env[k];
await agentsHandler({ method: 'POST', body: { goal: 'ask', cv: 'x', question: 'hi' } }, fres);
assert.equal(fres.c, 500, 'no source configured');
process.env.OPENROUTER_API_KEY = 't';
globalThis.fetch = async () => fail(429);
await agentsHandler({ method: 'POST', body: { goal: 'ask', cv: ACC, question: 'hi' } }, fres);
assert(fres.c === 503 && fo.allOut && fo.trace.some((s) => s.agent === 'router'), 'all sources out: 503 with the steps so far');
console.log('ok agent team');

// ---- same reasoning level and same clean answers for every source ----
{
  const L = await import('./api/_llm.js');
  L.resetCooldown();
  const bodies = [];
  const ps = [{ name: 'openrouter', url: 'https://o/v1', key: 'k', model: 'm1' }, { name: 'gemini', url: 'https://g/v1', key: 'k', model: 'm2' }];
  let n = 0;
  globalThis.fetch = async (u, o) => { const b = JSON.parse(o.body); bodies.push(b);
    if (n++ === 0) return { ok: false, status: 400, headers: { get: () => null }, json: async () => ({ error: { message: 'unknown field reasoning' } }) };
    if (u.startsWith('https://o')) return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '<think>plan</think>Mình sẽ採점 (chấm điểm)  CV.', reasoning: 'x' } }] }) }; };
  const r = await L.makeChat(ps)({ messages: [{ role: 'user', content: 'hi' }], reasoning: 'off' });
  assert.deepEqual(bodies[0].reasoning, { enabled: false }, 'openrouter: reasoning off');
  assert.equal(bodies[0].temperature, 0.3);
  assert(!('reasoning' in bodies[1]) && !('temperature' in bodies[1]), '400 -> same source again without our fields');
  assert.equal(bodies[2].reasoning_effort, 'minimal', 'gemini: off = minimal');
  assert.equal(r.message.content, 'Mình sẽ (chấm điểm) CV.', 'think tags, CJK and double spaces removed');
  assert(!('reasoning' in r.message), 'same message shape for every model');
  assert.equal(L.geminiThinking('high'), 'high');
  assert.equal(L.defaultReasoning({}), 'low');
  assert.equal(L.defaultReasoning({ LLM_REASONING: 'off' }), 'off');
  console.log('ok one reasoning level, clean answers');
}
{
  const L = await import('./api/_llm.js'); L.resetCooldown();
  const bodies = [];
  globalThis.fetch = async (_u, o) => { const b = JSON.parse(o.body); bodies.push(b);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: bodies.length === 1 ? '<think>long plan…</think>' : 'CV ok' } }] }) }; };
  const r = await L.makeChat([{ name: 'openrouter', url: 'https://o/v1', key: 'k', model: 'm' }])({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(r.message.content, 'CV ok'); assert.equal(r.reasoning, 'model default');
  assert(bodies[0].reasoning && !bodies[1].reasoning, 'empty answer -> same source again without reasoning fields');
  const { readJSON } = await import('./api/chat.js');
  assert.deepEqual(readJSON('```json\n{"cv":"# A\nline 2"}\n```'), { cv: '# A\nline 2' }, 'raw line break inside a JSON string');
  console.log('ok empty answer retried, loose JSON read');
}
