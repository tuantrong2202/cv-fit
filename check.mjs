// Offline self-check: tools + agent loop with a fake Gemini. Run: node check.mjs
import assert from 'node:assert';
import handler, { searchJobs, getJob } from './api/chat.js';

const fin = searchJobs({ keywords: ['kế toán', 'accounting', 'excel', 'misa'], field: 'Finance, Accounting & Banking', city: 'Hà Nội' });
assert(fin.jobs.length > 0 && fin.jobs.every((j) => j.field.startsWith('Finance')));
assert(fin.jobs.every((j) => /ha noi|ha dong|hà nội|hà đông/.test(j.location)), 'city alias');
assert.equal(getJob({ job_id: 'j001' }).job_title, 'Management Trainee');
assert(getJob({ job_id: 'J999' }).error);
assert.equal(searchJobs({ keywords: ['zzzz'] }).jobs.length, 0);

process.env.GEMINI_API_KEY = 'test';
const sent = [];
const replies = [
  { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'search_jobs', args: { keywords: ['kế toán'] } }, thoughtSignature: 'sig1' }] } }] },
  { candidates: [{ content: { role: 'model', parts: [{ text: '## Your profile\nok' }] } }] },
];
globalThis.fetch = async (_u, o) => { sent.push(JSON.parse(o.body)); return { ok: true, json: async () => replies.shift() }; };
let out; const res = { status() { return this; }, json(b) { out = b; } };
await handler({ method: 'POST', body: { messages: [{ role: 'user', text: 'Match my CV: accounting' }] } }, res);
assert.equal(out.text, '## Your profile\nok');
assert.equal(out.steps[0].tool, 'search_jobs');
assert.equal(sent[1].contents[1].parts[0].thoughtSignature, 'sig1', 'signature sent back');
assert(sent[0].systemInstruction.parts[0].text.includes('You are CV Fit, an AI career agent'), 'default system prompt');
assert(sent[1].contents[2].parts[0].functionResponse.response.result.jobs.length > 0);
console.log('ok', fin.total_matched, 'finance jobs in Hanoi matched;', fin.jobs.slice(0, 3).map((j) => j.job_id + ' ' + j.job_title).join(' | '));

// Retry on 503 then succeed.
const seq = [{ ok: false, status: 503, json: async () => ({ error: { message: 'high demand' } }) },
  { ok: true, status: 200, json: async () => ({ candidates: [{ content: { role: 'model', parts: [{ text: 'hello' }] } }] }) }];
globalThis.fetch = async () => seq.shift();
await handler({ method: 'POST', body: { messages: [{ role: 'user', text: 'Hi' }] } }, res);
assert.equal(out.text, 'hello', 'retried after 503');
console.log('ok retry');
replies.push({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] } }] });
globalThis.fetch = async (_u, o) => { sent.push(JSON.parse(o.body)); return { ok: true, json: async () => replies.shift() }; };
await handler({ method: 'POST', body: { mode: 'followup', messages: [{ role: 'user', text: 'CV... QUESTION: jobs in Da Nang?' }] } }, res);
assert(sent.at(-1).systemInstruction.parts[0].text.includes("CV Fit's AI assistant") && sent.at(-1).tools, 'followup mode: agent prompt + tools');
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
assert.deepEqual(out, { data: { cv: '# A' } });
const last = sent.at(-1);
assert(last.contents[0].parts[1].inline_data && last.generationConfig.responseMimeType === 'application/json' && !last.tools);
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
