# CV Fit: AI career agent for business students

Paste a CV and get the 3 best-fit internships from 300 real job posts in Vietnam, with a match score, skill gaps and CV edits.

- `index.html`: the web page.
- `api/chat.js`: the agent. Gemini (function calling) uses two tools, `search_jobs` and `get_job`, over the job data and then writes the answer.
- `api/_jobs.js`: 300 entry-level business jobs taken from the [VietJobs dataset](https://huggingface.co/datasets/dinhieufam/VietJobs) (TopCV 2025, MIT license).
- `check.mjs`: offline self-check (`node check.mjs`), no API key needed.

## Deploy on Vercel
1. Import this repo at https://vercel.com/new (Framework preset: Other, no build command).
2. Add the environment variable `GEMINI_API_KEY` (free key from https://aistudio.google.com/apikey). Optional: `GEMINI_MODEL` (default `gemini-3.8-flash`).
3. Deploy.

The page does not store CVs. Job data is a 2025 snapshot.
