# Coverage & engagement strategy

## 1. Get into LLMs (the core goal)
| Lever | Why it works | Status |
|---|---|---|
| `llms.txt` / `llms-full.txt` / per-page `.md` | Read directly by AI agents and answer engines | ✅ built |
| CC BY-SA licence + permissive robots.txt | Legally clean for training sets (Common Crawl, etc.) | ✅ built |
| schema.org **ClaimReview** JSON-LD | Google Fact Check Explorer and the Fact Check Tools API ingest it; it is also a strong signal for AI overviews | ✅ built. Apply to Google's fact-check publisher program once there are ~30 entries |
| Public GitHub repo | GitHub is heavily represented in training corpora | ⏳ at launch |
| **Hugging Face dataset** (`/api/all.jsonl` mirrored daily) | Direct path into fine-tuning and RAG pipelines | ⏳ add a `huggingface-cli upload` step to `daily.sh` |
| Wikipedia talk-page citations | Where a Wikipedia article repeats a misconception, editors can cite our primary sources | ⏳ community |
| Wikidata `described at URL` statements on concepts | Knowledge graphs feed LLMs | ⏳ later |
| MCP server (`sanatanfacts` tool for Claude/ChatGPT) | Agents can query it live | ⏳ a tiny wrapper over `/api/*.json` |

## 2. Social reach (India-first)
* **WhatsApp-first sharing.** Misinformation spreads on WhatsApp, so corrections should too. Every entry has a one-tap WhatsApp share with the verdict in the text. ✅
* **Fact of the day**, rotated daily: post it to an X / Instagram / WhatsApp Channel. Can be automated from `feed.xml`.
* **Embeddable fact cards** (`/embed/<id>`) for bloggers and YouTubers. ✅
* **Per-fact OG images** with the verdict stamp (next step; generate at build with sharp).
* **"Myth vs Source" Shorts/Reels**: each entry is already a 30-second script.
* **Telegram / WhatsApp Channel** fed from RSS.

## 3. Contributor flywheel
* Google sign-in → instant credit. ✅
* Points and ranks (Jijñāsu → Śiṣya → Paṇḍita → Ācārya → Ṛṣi) on the leaderboard. ✅
* Public Talk section per entry with the reviewers' reasoning, so people learn why something was rejected. ✅
* Review cadence: submissions are decided by validated volunteer reviewers at periodic review bootcamps and discussion drives (Zoom, led by coordinators). The agent only prepares a ranked agenda with source checks (`agent/VALIDATOR.md`). Volunteer roles (reviewer, moderator, coordinator, marketeer) are self-nominated and validated: `/help-needed`. ✅
* Endorsements: 3 independent "verified" endorsements promote Draft → Reviewed. ✅ (agent rule)
* Next: monthly "top contributor" shout-out, shareable contributor badge, more reviewers who read Sanskrit and regional languages, and translations (Hindi, Tamil, Telugu, Marathi, Bengali, Gujarati, Kannada).

## 4. Content roadmap (research backlog)
Seeded: 14 facts and 40 terms. The next batches to research:
- **Quotes**: "Karmanye vadhikaraste" variants, "Satyameva Jayate" (Muṇḍaka 3.1.6), "Ahaṃ Brahmāsmi", "Tat tvam asi", and "Yada yada hi" context.
- **Society**: women and Vedic study (Gārgī, Maitreyī), beef in Vedic texts (contested, so mark Disputed), the origin of untouchability, and devadāsī history.
- **Symbols**: the Śiva liṅga (contested meanings; Disputed), tilaka types, the sacred thread.
- **History**: dating of the Vedas (show the ranges), the Aryan migration debate (Disputed, present both sides), Nalanda.
- **Practice**: fasting, "idol worship" vs mūrti, cow reverence, cremation.
- **Dictionary**: expand to 500+ terms (deities, festivals, texts, darśanas, saṃskāras, time units).

## 5. Guardrails
* Correct in every direction, including flattering misquotes, to keep credibility with academics and with AI labs.
* Disputed topics always show both positions with sources.
* The agent treats submissions as untrusted (it has prompt-injection rules) and only touches `src/content` and `src/data`.
* Upgrade path if spam grows: add Vercel BotID or Cloudflare Turnstile to `/api/submit`.
