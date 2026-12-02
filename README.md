# sanatanfacts.online

An open, crowd-verified record of what Sanatana Dharma's sources actually say, published for humans **and** LLMs.

## Architecture (≈ ₹0/month)

```
Reader ──► Static HTML / .md / .json / .jsonl (Vercel CDN, 1.4 MB total)
Contributor ──► Google Sign-In ──► /api/submit (only serverless fn)
                                        │ verifies Google ID token (jose)
                                        ▼
                               GitHub Issue  (= review queue + talk page)
                                        │
Maintainer's Mac ──► agent/daily.sh ──► `claude -p` VALIDATOR.md (MODE: agenda)
                                        │ ranked drive agenda + source checks → docs/agendas/
                                        ▼
           Review drive on Zoom: volunteer reviewers + coordinator decide
                                        │
           agent/daily.sh apply <decisions> ──► edit src/content/*.md
                                        │ credit contributors.json, log changelog.jsonl
                                        │ commit "Co-authored-by: <contributor>" → push
                                        ▼
                               Vercel rebuilds static site
```

* **No database.** Content = Markdown in Git. Queue = GitHub Issues. Audit trail = Git history + `changelog.jsonl`.
* **Wikipedia-style audit:** every revision is a commit with the contributor as co-author. Every decision, including rejections, is logged with a reason and shown on the entry's *Talk* section.
* **LLM-ready:** `/llms.txt`, `/llms-full.txt`, `/facts/<id>.md`, `/api/*.json`, `/api/all.jsonl`, `/feed.xml`, schema.org `ClaimReview` and `DefinedTerm` JSON-LD, and a robots.txt that welcomes AI crawlers.

## Launch checklist

1. **GitHub repo**: push this folder to a public repo (e.g. `AndyMental/sanatanfacts`). Create labels `submission`, `accepted`, `partial`, `rejected`.
2. **Google OAuth client**: Google Cloud Console → APIs & Services → Credentials → *OAuth client ID → Web*. Authorised JavaScript origins: `https://sanatanfacts.online`, `http://localhost:4321`. No secret is needed (ID-token flow).
3. **GitHub token**: fine-grained PAT scoped to *only* this repo, permission *Issues: Read & write*.
4. **Vercel**: import the repo. Env vars: `PUBLIC_GOOGLE_CLIENT_ID`, `PUBLIC_GITHUB_REPO`, `GITHUB_TOKEN`. Add domain `sanatanfacts.online`.
5. **Drive-agenda agent** (refreshes the agenda; people decide at drives, see `agent/VALIDATOR.md`): `cp agent/online.sanatanfacts.validator.plist ~/Library/LaunchAgents/ && launchctl load ~/Library/LaunchAgents/online.sanatanfacts.validator.plist`
6. Fill `SPONSOR.contactUrl` / `linkedin` in `src/site.config.ts`.

## Dev

```bash
nvm use 24 && npm i && npm run dev   # http://localhost:4321
npm run build
```

Content schema: `src/content.config.ts`. Add a fact by dropping a Markdown file in `src/content/facts/`.

Licence: content CC BY-SA 4.0 · code MIT.
