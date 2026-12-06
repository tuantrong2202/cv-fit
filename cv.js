// CV Studio: read CV files, CV Markdown <-> templates (Harvard, Modern, Compact), export PDF / DOCX / HTML / MD / TXT.
// Page-side module, no DOM at import time (check.mjs imports it in Node).
//
// CV Markdown, the one format everything goes through:
//   # Full Name
//   email | phone | city | linkedin.com/in/...        (lines before the first ## = header)
//   ## Education
//   ### Foreign Trade University | Hanoi, Vietnam      (entry: left | right)
//   Bachelor of Accounting | 09/2023 – 06/2027        (first plain line after ### = sub-line, italic)
//   - GPA 3.5/4.0, **Dean's list** 2024                (bullets; **bold** works anywhere)
//   **Languages:** English (IELTS 6.5)                 (plain lines = paragraphs)

export const TEMPLATES = { harvard: 'Harvard (classic)', modern: 'Modern', compact: 'Compact' };

export const CV_FORMAT = `CV Markdown format:
# Full Name
contact line: items separated by " | " (email | phone | city | linkedin URL)
## Section title   (Harvard order: Education, Experience, Leadership & Activities, Projects, Skills & Interests)
### Organization | City
Role or degree | MM/YYYY – MM/YYYY
- Bullet starting with a strong action verb, past tense for finished roles
**Label:** text   (for skills, languages, interests)`;

export const BLANK = `# Your Name
email@example.com | 09xx xxx xxx | Hanoi, Vietnam | linkedin.com/in/your-name
## Education
### Foreign Trade University | Hanoi, Vietnam
Bachelor of Business Administration | 09/2023 – 06/2027
- GPA: 3.x/4.0. Relevant coursework: ...
## Experience
### Company Name | City
Intern, Department | MM/YYYY – MM/YYYY
- Action verb + what you did + result (number if you have one)
## Leadership & Activities
### Club or Organization | City
Role | MM/YYYY – Present
- Action verb + what you did + result
## Skills & Interests
**Technical:** Excel (VLOOKUP, PivotTable), ...
**Languages:** English (IELTS x.x), Vietnamese (native)
**Interests:** ...`;

const RULES = `Never invent facts: every number, task, skill, tool, certificate, date and claim must come from the material given. You may reword, merge, reorder and cut.
- One bullet per fact in the source: never more bullets than the source has facts for that role.
- No added results, purposes or qualities: no "100% accuracy", "to ensure…", "to inform…", "high-volume", "advanced", "comprehensive", "streamlined", "collaborated with…" unless the source says so. A plain true bullet beats an impressive false one.
- Keep the student's own numbers exactly (40 members, 100 items, IELTS 6.5).
- Missing details (name, university, dates, contact) become placeholders the student fills in, e.g. "email | phone | city | linkedin.com/in/...".`;

export const buildPrompt = (raw, lang) => `You turn a student's CV into a clean one-page CV in the Harvard style.
${CV_FORMAT}

Rules: ${RULES} Write the CV in ${lang === 'keep' ? 'the same language as the source' : lang}. About 350-600 words.

Reply with only JSON: {"cv": "<the CV Markdown>", "notes": ["<short note on what you fixed or what is missing>", ...]} (2-5 notes).

SOURCE CV:
${raw.slice(0, 40000)}`;

export const tailorPrompt = (cv, jd, extra, lang) => `You tailor a student's CV to one job, honestly.
${CV_FORMAT}

Rules: ${RULES}
Make real, visible changes, all of them true:
- Move what the job asks for up: e.g. Skills right after Education when the job lists tools the student has; the most relevant role or project first inside a section; the most relevant bullet first inside a role.
- Reword bullets with the job's own keywords where they describe what the student really did (e.g. "reconciled" for cash checking, "bookkeeping" for keeping an income and expense book). Translate the job's Vietnamese terms into the CV's language.
- Add a first section "## Summary" (1-2 lines, aimed at this job, only true facts).
- Never copy a skill, tool or language from the job into the CV unless the CV or profile text already shows it: a missing one goes to "gaps". Keep the source's level ("used in class" stays "coursework", not "proficient").
- Drop or shorten what does not help this job, to keep one page.
- fit_after scores the CV you return, not the student's potential: if you changed little, it stays close to fit_before. Facts from EXTRA PROFILE TEXT (the student's own LinkedIn, Facebook or portfolio) may be added only if they clearly describe the student. Write in ${lang === 'keep' ? 'the language of the CV' : lang}.

Reply with only JSON: {"cv": "<tailored CV Markdown>", "fit_before": 0-100, "fit_after": 0-100, "changes": ["<what you changed and why>", ...], "gaps": ["<requirement the CV does not show> → <how to close it in 1-4 weeks>", ...]}

CV:
${cv.slice(0, 30000)}

JOB DESCRIPTION:
${jd.slice(0, 20000)}

EXTRA PROFILE TEXT:
${(extra || '(none)').slice(0, 15000)}`;

// ---------- parse ----------
const split = (s) => { const [l, ...r] = s.split(' | '); return [l.trim(), r.join(' | ').trim()]; };

export function parseCV(md) {
  const cv = { name: '', header: [], sections: [] };
  let sec = null, entry = null, m;
  for (const raw of String(md).split('\n')) {
    const t = raw.trim();
    if (!t) continue;
    if ((m = t.match(/^#\s+(.+)/))) cv.name = m[1];
    else if ((m = t.match(/^##\s+(.+)/))) { sec = { title: m[1], items: [] }; cv.sections.push(sec); entry = null; }
    else if ((m = t.match(/^###\s+(.+)/))) {
      if (!sec) { sec = { title: '', items: [] }; cv.sections.push(sec); }
      entry = { head: split(m[1]), sub: null, bullets: [] }; sec.items.push(entry);
    }
    else if (!sec) cv.header.push(t);
    else if ((m = t.match(/^[-*•]\s+(.+)/))) { if (entry) entry.bullets.push(m[1]); else sec.items.push({ text: m[1], bullet: true }); }
    else if (entry && !entry.sub && !entry.bullets.length) entry.sub = split(t);
    else { entry = null; sec.items.push({ text: t }); }
  }
  return cv;
}

// "**a** b" -> [{t:'a', b:true}, {t:' b', b:false}]
export const runs = (s) => String(s).split(/\*\*(.+?)\*\*/g).map((t, i) => ({ t, b: i % 2 === 1 })).filter((r) => r.t);
const plain = (s) => String(s).replace(/\*\*(.+?)\*\*/g, '$1');

// ---------- HTML (preview + .html export) ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inl = (s) => runs(s).map((r) => (r.b ? `<b>${esc(r.t)}</b>` : esc(r.t))).join('');

export const CV_CSS = `
.cv{--f:"Times New Roman",Tinos,Georgia,serif;--fs:11pt;--acc:#000;font:var(--fs)/1.35 var(--f);color:#111;background:#fff;padding:0.7in 0.75in;max-width:8.5in;margin:auto;text-align:left}
.cv-modern{--f:Inter,Calibri,Arial,sans-serif;--fs:10pt;--acc:#0b3d22}.cv-compact{--f:Arial,Helvetica,sans-serif;--fs:9.5pt;--acc:#222;padding:0.5in 0.6in;line-height:1.25}
.cv h1{margin:0;font-size:1.9em;text-align:center;letter-spacing:.02em}.cv-modern h1,.cv-compact h1{text-align:left;color:var(--acc)}
.cv .hd{text-align:center;margin:.2em 0 .4em}.cv-modern .hd,.cv-compact .hd{text-align:left}
.cv h2{font-size:1em;text-transform:uppercase;letter-spacing:.04em;margin:1em 0 .35em;padding-bottom:.1em;border-bottom:1px solid var(--acc);color:var(--acc)}
.cv-harvard h2{text-align:center}
.cv .row{display:flex;justify-content:space-between;gap:1em}.cv .row span:last-child{text-align:right;white-space:nowrap}
.cv .sub{font-style:italic}.cv ul{margin:.15em 0 .45em;padding-left:1.3em}.cv li{margin:.05em 0}.cv p{margin:.15em 0}`;

export function cvHTML(cv, tpl = 'harvard') {
  const body = cv.sections.map((s) => (s.title ? `<h2>${inl(s.title)}</h2>` : '') + s.items.map((it) => {
    if (it.head) return `<div class="row"><b>${inl(it.head[0])}</b><span>${inl(it.head[1])}</span></div>`
      + (it.sub ? `<div class="row sub"><span>${inl(it.sub[0])}</span><span>${inl(it.sub[1])}</span></div>` : '')
      + (it.bullets.length ? `<ul>${it.bullets.map((b) => `<li>${inl(b)}</li>`).join('')}</ul>` : '');
    return it.bullet ? `<ul><li>${inl(it.text)}</li></ul>` : `<p>${inl(it.text)}</p>`;
  }).join('')).join('');
  return `<article class="cv cv-${tpl}"><h1>${inl(cv.name)}</h1>${cv.header.map((h) => `<div class="hd">${inl(h)}</div>`).join('')}${body}</article>`;
}

export const htmlFile = (cv, tpl) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(plain(cv.name))} CV</title><style>body{margin:0;background:#eee}${CV_CSS}@media print{body{background:#fff}.cv{padding:0}}</style></head><body>${cvHTML(cv, tpl)}</body></html>`;

// ---------- TXT ----------
export function cvText(cv) {
  const out = [plain(cv.name).toUpperCase(), ...cv.header.map(plain)];
  for (const s of cv.sections) {
    if (s.title) out.push('', plain(s.title).toUpperCase());
    for (const it of s.items) {
      if (it.head) {
        out.push(plain(it.head.filter(Boolean).join(', ')));
        if (it.sub) out.push(plain(it.sub.filter(Boolean).join(', ')));
        it.bullets.forEach((b) => out.push('- ' + plain(b)));
      } else out.push((it.bullet ? '- ' : '') + plain(it.text));
    }
  }
  return out.join('\n') + '\n';
}

// ---------- DOCX (hand-written WordprocessingML, zipped by JSZip) ----------
const x = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const FONT = { harvard: ['Times New Roman', 22], modern: ['Calibri', 21], compact: ['Arial', 19] };

export function docxXML(cv, tpl = 'harvard') {
  const [font, sz] = FONT[tpl] || FONT.harvard;
  const acc = tpl === 'modern' ? '0B3D22' : '000000';
  const W = 10080; // text width in twips: 8.5in page - 2 x 0.75in margins
  const r = (s, { b, i, size, color } = {}) => runs(s).map((p) => `<w:r><w:rPr>${b || p.b ? '<w:b/>' : ''}${i ? '<w:i/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}<w:sz w:val="${size || sz}"/></w:rPr><w:t xml:space="preserve">${x(p.t)}</w:t></w:r>`).join('');
  const p = (inner, { jc, tab, after = 0, before = 0, border, ind } = {}) => `<w:p><w:pPr>${tab ? `<w:tabs><w:tab w:val="right" w:pos="${W}"/></w:tabs>` : ''}${border ? `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${acc}"/></w:pBdr>` : ''}<w:spacing w:before="${before}" w:after="${after}"/>${ind ? '<w:ind w:left="360" w:hanging="220"/>' : ''}${jc ? `<w:jc w:val="${jc}"/>` : ''}</w:pPr>${inner}</w:p>`;
  const tabbed = (l, rt, o) => r(l, o) + (rt ? `<w:r><w:tab/></w:r>${r(rt, { i: o.i })}` : '');
  const center = tpl === 'harvard' ? 'center' : null;
  const body = [p(r(cv.name, { b: true, size: sz * 2, color: acc }), { jc: center }), ...cv.header.map((h) => p(r(h), { jc: center }))];
  for (const s of cv.sections) {
    if (s.title) body.push(p(r(s.title.toUpperCase(), { b: true, color: acc }), { jc: center, border: true, before: 200, after: 80 }));
    for (const it of s.items) {
      if (it.head) {
        body.push(p(tabbed(it.head[0], it.head[1], { b: true }), { tab: true, before: 60 }));
        if (it.sub) body.push(p(tabbed(it.sub[0], it.sub[1], { i: true }), { tab: true }));
        it.bullets.forEach((b) => body.push(p(r('• ' + b), { ind: true })));
      } else body.push(p(r((it.bullet ? '• ' : '') + it.text), { ind: it.bullet }));
    }
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1008" w:right="1080" w:bottom="1008" w:left="1080" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`
    .replace(/<w:rPr>/g, `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>`);
}

export async function cvDocx(cv, tpl) {
  await need('JSZip', 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', docxXML(cv, tpl));
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

// ---------- PDF (pdfmake, real selectable text; Roboto covers Vietnamese) ----------
export async function cvPdf(cv, tpl = 'harvard') {
  await need('pdfMake', 'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/pdfmake.min.js');
  await need('pdfMake.vfs', 'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.10/vfs_fonts.min.js');
  const size = { harvard: 10.5, modern: 10, compact: 9 }[tpl] || 10.5;
  const acc = tpl === 'modern' ? '#0b3d22' : '#000000';
  const center = tpl === 'harvard' ? 'center' : 'left';
  const t = (s, o = {}) => ({ text: runs(s).map((r) => ({ text: r.t, bold: r.b || undefined })), ...o });
  const row = (pair, o) => ({ columns: [t(pair[0], o), t(pair[1], { ...o, alignment: 'right', width: 'auto' })], columnGap: 12 });
  const content = [t(cv.name, { fontSize: size * 2, bold: true, color: acc, alignment: center }), ...cv.header.map((h) => t(h, { alignment: center }))];
  for (const s of cv.sections) {
    if (s.title) content.push(t(s.title.toUpperCase(), { bold: true, color: acc, alignment: center, margin: [0, 9, 0, 1] }),
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 504, y2: 0, lineWidth: 0.7, lineColor: acc }], margin: [0, 0, 0, 3] });
    for (const it of s.items) {
      if (it.head) {
        content.push(row(it.head, { bold: true, margin: [0, 3, 0, 0] }));
        if (it.sub) content.push(row(it.sub, { italics: true }));
        if (it.bullets.length) content.push({ ul: it.bullets.map((b) => t(b)), margin: [6, 1, 0, 1] });
      } else content.push(it.bullet ? { ul: [t(it.text)], margin: [6, 0, 0, 0] } : t(it.text, { margin: [0, 1, 0, 1] }));
    }
  }
  const doc = pdfMake.createPdf({ pageSize: 'LETTER', pageMargins: [54, 46, 54, 46], content, defaultStyle: { fontSize: size, lineHeight: 1.15 }, info: { title: plain(cv.name) + ' CV' } });
  return new Promise((ok) => doc.getBlob(ok));
}

// ---------- read a CV file into text ----------
const loaded = {};
export function need(globalPath, src) {
  if (globalPath.split('.').reduce((o, k) => o?.[k], globalThis)) return Promise.resolve();
  return loaded[src] ||= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => { delete loaded[src]; fail(new Error('Could not load ' + src.split('/').pop())); };
    document.head.append(s);
  });
}

export async function readFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (['txt', 'md', 'markdown', 'csv'].includes(ext)) return { text: await file.text() };
  if (ext === 'html' || ext === 'htm') return { text: new DOMParser().parseFromString(await file.text(), 'text/html').body.innerText };
  if (ext === 'docx') {
    await need('mammoth', 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.8.0/mammoth.browser.min.js');
    return { text: (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value };
  }
  if (ext === 'pdf') {
    // worker script first: pdf.js then runs in the page, no cross-origin Worker needed
    await need('pdfjsWorker', 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js');
    await need('pdfjsLib', 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let i = 1; i <= Math.min(pdf.numPages, 10); i++) {
      const items = (await (await pdf.getPage(i)).getTextContent()).items;
      let line = '', y = null; const lines = [];
      for (const it of items) { // new line when the baseline moves
        if (y !== null && Math.abs(it.transform[5] - y) > 2) { lines.push(line); line = ''; }
        line += it.str; y = it.transform[5]; if (it.hasEOL) { lines.push(line); line = ''; y = null; }
      }
      lines.push(line); pages.push(lines.map((l) => l.trim()).filter(Boolean).join('\n'));
    }
    const text = pages.join('\n\n');
    return text.replace(/\s/g, '').length > 80 ? { text } : { text: '', scanned: true };
  }
  if (/^(png|jpe?g|webp)$/.test(ext)) return { text: '', image: file };
  if (ext === 'doc') throw new Error('Old .doc files are not supported: open it in Word and save as .docx or PDF');
  throw new Error(`Unsupported file type .${ext}: use PDF, DOCX, TXT, MD or an image`);
}

// Job post from the dataset as plain JD text
export const jobText = (j) => [`${j.job_title} (${j.job_id}), ${j.field}, ${j.location}`, `Contract: ${j.contract_type}. Experience: ${j.experience_required}. Salary: ${j.salary}`,
  `Description: ${j.description}`, `Requirements: ${j.requirements}`, `Technical skills: ${j.technical_skills}`, `Soft skills: ${j.soft_skills}`,
  j.languages_required && `Languages: ${j.languages_required}`, j.qualifications && `Qualifications: ${j.qualifications}`].filter(Boolean).join('\n');

// CV object -> CV Markdown (inverse of parseCV)
export function toMD(cv) {
  const out = [`# ${cv.name}`, ...cv.header];
  for (const s of cv.sections) {
    if (s.title) out.push('', `## ${s.title}`);
    for (const it of s.items) {
      if (!it.head) { out.push((it.bullet ? '- ' : '') + it.text); continue; }
      let [hl, hr] = it.head, sub = it.sub && (it.sub[0] || it.sub[1]) ? [...it.sub] : null;
      if (sub && !sub[0]) { if (!hr) { hr = sub[1]; sub = null; } else sub = [sub[1], '']; }
      out.push(`### ${hr ? `${hl} | ${hr}` : hl}`);
      if (sub) out.push(sub[1] ? `${sub[0]} | ${sub[1]}` : sub[0]);
      it.bullets.forEach((b) => out.push('- ' + b));
    }
  }
  return out.join('\n');
}
