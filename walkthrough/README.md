# End-to-end walkthrough video

Records the whole Sanatan Facts flow on the live site with demo people, as one narrated video (about 9 minutes) in Andy's cloned voice.
Not part of the site build.

## The cast

Every demo person signs in with a real emailed code at `demo-<name>@sanatanfacts.online`. Their mail lands in
the private demo inbox (`/api/demo/inbox`), not in anyone's mailbox, and the role banner marks them **Demo account**.

| Person | Role | Banner |
|---|---|---|
| Asha Iyer | Contributor, later Reviewer | grey → blue |
| Sunil Rao | Contributor (earlier posts) | grey |
| Ravi Menon, Meera Joshi, Kiran Desai | Reviewers | blue |
| Dev Kulkarni | Moderator | orange |
| Lata Nair | Administrator | purple |
| Gopal Bhat, Uma Pillai | Data stewards (clean up) | teal |
| RankBoost Digital | Sends a spam pitch | grey |

## Chapters

The narration is `script.json`, one list of lines per scene, in English (it doubles as the subtitles).

1. Why Sanatan Facts exists · 2. Reading comfortably · 3. Search, four ways (a word, a typo, Devanagari, a question)
4. Anatomy of an entry · 5. "Is this correct?" · 6. One contribution, start to finish
7. Asha joins with an emailed code · 8. Asha adds a source · 9. Other ways to send (email, WhatsApp soon)
10. Meera votes · 11. Ravi signs off on the desk (first in, first out) · 12. Accepted, emailed, credited
13. Dev holds and confirms spam · 14. Help needed · 15. Asha nominates herself · 16. Lata approves
17. Asha's banner turns blue · 18. Clarifications · 19. Why it matters for AI · 20. Digital Nalanda · 21. Close

Everything typed on camera is typed the way people type: small letters, short, the odd spelling mistake
(`TYPED` in `record.mjs`).

The super admin's own screens are not recorded: the super admin is a real account, so no script signs in as it.

## Run it

Video first, then words fitted to it, then voice. Needs Node 24, ffmpeg, the voice clone
(`~/Workspace/voice-clone`) and a `vercel env pull` file outside the repo. `SF_DEMO_KEY` (a file holding
`DEMO_INBOX_KEY`) is optional: without it the demo inbox is read straight from Redis.

```bash
cd walkthrough && npm i
export SF_ENV=/path/to/.env.prod
node prepare.mjs     # roles, sign-ins (about 5 minutes: 3 sign-ins a minute), seed posts
node record.mjs      # 1. every scene at a natural pace; waits (page loads, emails) are cut → out/walkthrough.mp4, out/lines.json
python3 frames.py    # 2. each line's window, word budget and a contact sheet out/frames/<id>.jpg: fit script.json to them
~/Workspace/voice-clone/.venv/bin/python voice.py   # 3. the narration: out/voice/*.wav (about 20 minutes)
python3 mix.py       # voice + quiet music over the video → out/walkthrough-voiced.mp4 and .vtt
node cleanup.mjs     # purges every demo person and their data
```

`record.mjs` gives each line a beat from its word count, so the video follows the story without long pauses.
`frames.py` prints how many words fit each beat at Andy's pace (about 2 a second); write each line to fit and to
name what is on screen then. If a clip still runs long, `mix.py` holds that frame for the difference.

`node record.mjs joins contributes` re-records only those scenes. A scene that fails leaves `out/fail-<scene>.png`.

## Voice

`voice.py` writes Sanskrit words and Indian names in Devanagari for the clone (सनातन Facts, कर्म, आशा …), as in the
earlier voice-overs; the subtitles keep the English spelling. Change a line in `script.json` and rerun `voice.py`:
only changed lines are rendered again (`--only <id> …` for specific ones).
