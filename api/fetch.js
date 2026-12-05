// Read a link for CV Studio: a job post URL -> plain text, or ?job=J134 -> that post from the dataset.
// LinkedIn profiles and Facebook need a login, so they come back flagged `walled`: the page then asks the student to paste or upload instead.
import { getJob } from './_tools.js';
import { jobText } from '../cv.js';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', bull: '•', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decode = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(parseInt(e.slice(1).replace(/^x/i, '0x'))) : ENT[e.toLowerCase()] ?? m));
const strip = (h) => decode(h.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|section|ul|ol)>/gi, '\n').replace(/<li[^>]*>/gi, '- ').replace(/<[^>]+>/g, ' '))
  .replace(/[ \t ]+/g, ' ').replace(/ ?\n[\s]*/g, '\n').trim();

export function pageText(html) {
  // Most job boards (TopCV, LinkedIn jobs, VietnamWorks, Indeed) embed a schema.org JobPosting: use it when present.
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const all = [JSON.parse(m[1])].flat().flatMap((o) => o['@graph'] || o);
      const jp = all.find((o) => o['@type'] === 'JobPosting');
      if (jp) return [jp.title, jp.hiringOrganization?.name, strip(decode(String(jp.description || ''))),
        jp.skills && `Skills: ${strip(String(jp.skills))}`, jp.qualifications && `Qualifications: ${strip(String(jp.qualifications))}`].filter(Boolean).join('\n');
    } catch { /* not JSON, try the next block */ }
  }
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const body = html.match(/<body[\s\S]*<\/body>/i)?.[0] || html;
  return [title && decode(title.trim()), strip(body)].filter(Boolean).join('\n');
}

export default async function handler(req, res) {
  const { url, job } = req.query || {};
  if (job) {
    const j = getJob({ job_id: job });
    return j.error ? res.status(404).json({ error: j.error }) : res.json({ text: jobText(j) });
  }
  let u;
  try { u = new URL(String(url)); } catch { return res.status(400).json({ error: 'Not a valid link' }); }
  // ponytail: hostname check only (no DNS / redirect re-check); resolve and check the IP if this leaves the class demo
  if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(u.hostname) || /\.(local|internal)$/i.test(u.hostname)) {
    return res.status(400).json({ error: 'This link is not allowed' });
  }
  const loginOnly = /(^|\.)linkedin\.com$/i.test(u.hostname) && !u.pathname.startsWith('/jobs') || /(^|\.)(facebook|fb|instagram)\.com$/i.test(u.hostname);
  try {
    const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; CVFitBot/1.0; student project)', 'accept-language': 'en,vi;q=0.8' }, signal: AbortSignal.timeout(10000) });
    const text = pageText((await r.text()).slice(0, 3e6)).slice(0, 15000);
    // Every site's menu says "Sign in", so only a login-only site, an error page or an almost empty page counts as walled.
    const walled = loginOnly || !r.ok || text.length < 300;
    res.json({ text, walled, status: r.status });
  } catch (e) {
    res.status(502).json({ error: `Could not read the link (${e.name === 'TimeoutError' ? 'timed out' : e.message})`, walled: loginOnly });
  }
}
