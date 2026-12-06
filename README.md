# CV Fit: career assistant for business students

Add a CV, pick one goal, read the result: the 3 best-fit internships from 300 real job posts in Vietnam (score, skills you have and lack, how to close each gap), a Harvard-style CV, or your CV tailored to one job post. Vietnamese and English UI.

Hybrid AI: the core runs **without AI**, in the browser; an LLM is used only for light, user-triggered tasks.

| Part | AI? |
|---|---|
| Matching, scoring, skill gaps (`engine.js`) | No: skill lexicon (~60 concepts, Vietnamese + English terms), TF-IDF weights and a Naive Bayes field classifier learned from the 300 posts |
| Reading a job post: job ID, link (`api/fetch.js`), pasted text | No |
| Building a CV, tailoring it to a job, exports PDF / Word / HTML / MD / TXT (`cv.js`) | No |
| Follow-up questions, "Rewrite wording with AI", reading a photo or scanned CV | Yes, one call each (`api/chat.js` prompt mode; Claude when opened as a Claude artifact) |

- `jobs.js`: 300 entry-level business jobs from the [VietJobs dataset](https://huggingface.co/datasets/dinhieufam/VietJobs) (TopCV 2025, MIT license).
- `train.mjs`: measures the engine (`node train.mjs`): field classifier 78% accuracy in 5-fold cross-validation, skill lexicon covers 73% of the posts' skill lists.
- `check.mjs`: offline self-check (`node check.mjs`), no API key needed.
- `api/chat.js` also keeps the original Gemini agent loop (tools `search_jobs`, `get_job`): the page uses it for follow-up questions (`mode: "followup"`).

## Deploy on Vercel
1. Import this repo at https://vercel.com/new (Framework preset: Other, no build command).
2. Optional, for the AI extras: add `GEMINI_API_KEY` (free key from https://aistudio.google.com/apikey) and `GEMINI_MODEL`.
3. Deploy.

Working on this with others: see [CONTRIBUTING.md](CONTRIBUTING.md).

The page does not store CVs on a server. Job data is a 2025 snapshot.
