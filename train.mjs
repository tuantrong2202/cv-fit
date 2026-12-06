// Measures the offline engine on the 300 posts. Run: node train.mjs
// 1) Naive Bayes field classifier, 5-fold cross-validation (train on 240 posts, test on 60, five times).
// 2) Skill lexicon coverage: share of posts whose technical_skills map to at least one concept.
import JOBS from './jobs.js';
import { trainNB, classify, concepts, FIELDS, IDF } from './engine.js';

const doc = (j) => [j.job_title, j.technical_skills, j.qualifications, j.requirements, j.description].join('\n');
const shuffled = JOBS.map((j, i) => [j, (i * 7919) % 300]).sort((a, b) => a[1] - b[1]).map((x) => x[0]); // fixed order, no randomness
let right = 0; const confusion = Object.fromEntries(FIELDS.map((f) => [f, Object.fromEntries(FIELDS.map((g) => [g, 0]))]));
for (let k = 0; k < 5; k++) {
  const test = shuffled.filter((_, i) => i % 5 === k), nb = trainNB(shuffled.filter((_, i) => i % 5 !== k));
  for (const j of test) {
    const p = classify(nb, doc(j)), guess = FIELDS.reduce((a, b) => (p[a] >= p[b] ? a : b));
    confusion[j.field][guess]++; if (guess === j.field) right++;
  }
}
console.log(`Field classifier, 5-fold CV accuracy: ${right}/300 = ${(right / 3).toFixed(1)}%`);
console.table(Object.fromEntries(FIELDS.map((f) => [f.split(' ')[0], Object.fromEntries(FIELDS.map((g) => [g.split(' ')[0], confusion[f][g]]))])));
const covered = JOBS.filter((j) => concepts(j.technical_skills).size).length;
console.log(`Skill lexicon: ${covered}/300 posts (${(covered / 3).toFixed(0)}%) have technical_skills mapped to at least one concept`);
const top = Object.entries(IDF).sort((a, b) => a[1] - b[1]).slice(0, 8).map(([id, w]) => `${id} ${w.toFixed(2)}`).join(', ');
console.log(`Most common concepts (lowest IDF weight): ${top}`);
const miss = JOBS.filter((j) => !concepts(j.technical_skills).size && j.technical_skills).map((j) => j.technical_skills).slice(0, 12);
console.log('Unmapped technical_skills (sample):', miss);
