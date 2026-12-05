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
