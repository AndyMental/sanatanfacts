# End-to-end walkthrough video

Records the whole Sanatan Facts flow on the live site with demo people, as one video with a narration script.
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

## Scenes

1. A visitor reads an entry (no account)
2. Asha joins with an emailed code
3. Asha adds a source to Gītā 2.47 and gets a receipt
4. Meera votes on it while it waits for review
5. Ravi signs it off on the volunteer desk (first in, first out)
6. Two more reviewers agree: accepted, emailed, credited
7. Dev confirms a held spam pitch and blocks the sender
8. Asha nominates herself as a reviewer
9. Lata approves the nomination
10. Asha's banner turns blue: same person, new role

The super admin's own screens are not recorded: the super admin is a real account, so no script signs in as it.

## Run it

Needs Node 24, ffmpeg, and two files outside the repo: a `vercel env pull` file and the demo inbox key.

```bash
cd walkthrough && npm i
export SF_ENV=/path/to/.env.prod SF_DEMO_KEY=/path/to/demo-key
node prepare.mjs     # roles, sign-ins (about 5 minutes: 3 sign-ins a minute), seed posts
node record.mjs      # all scenes → out/walkthrough.mp4, out/narration.srt, out/NARRATION.md
node cleanup.mjs     # purges every demo person and their data
```

`node record.mjs 3 5` re-records only those scenes (the narration files are written on full runs only).
A scene that fails leaves `out/fail-<n>.png`.

## Voice-over

Each scene waits as long as its narration line takes at about 2.5 words a second. `out/NARRATION.md` lists
every line with its start time, and `out/narration.srt` has the same as subtitles. Record the lines (or
generate them with a cloned voice), then lay them over `walkthrough.mp4` at those times.
