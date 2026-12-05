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
assert(sent[1].contents[2].parts[0].functionResponse.response.result.jobs.length > 0);
console.log('ok', fin.total_matched, 'finance jobs in Hanoi matched;', fin.jobs.slice(0, 3).map((j) => j.job_id + ' ' + j.job_title).join(' | '));

// Retry on 503 then succeed.
const seq = [{ ok: false, status: 503, json: async () => ({ error: { message: 'high demand' } }) },
  { ok: true, status: 200, json: async () => ({ candidates: [{ content: { role: 'model', parts: [{ text: 'hello' }] } }] }) }];
globalThis.fetch = async () => seq.shift();
await handler({ method: 'POST', body: { messages: [{ role: 'user', text: 'Hi' }] } }, res);
assert.equal(out.text, 'hello', 'retried after 503');
console.log('ok retry');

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
