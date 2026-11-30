#!/usr/bin/env bash
# Daily validation run. Schedule with launchd (see agent/online.sanatanfacts.validator.plist) or cron:
#   0 6 * * *  /path/to/repo/agent/daily.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p agent/logs
LOG="agent/logs/$(date +%F).log"
{
  echo "=== $(date -u +%FT%TZ) start ==="
  git pull --rebase --quiet
  vercel env pull .env.local --yes >/dev/null
  OPEN=$(node scripts/queue.mjs list | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).length))")
  echo "open submissions: $OPEN"
  npm ci --silent
  TOOLS="Read,Edit,Write,Glob,Grep,WebSearch,WebFetch,Bash(node scripts/queue.mjs:*),Bash(git add:*),Bash(git commit:*),Bash(git push:*),Bash(git status:*),Bash(git diff:*),Bash(git log:*),Bash(npm run build:*),Bash(node scripts/validate-dictionary.mjs:*),Bash(curl -s -A sanatanfacts-radar/1.0:*)"
  if [ "$OPEN" != "0" ]; then
  claude -p "$(cat agent/VALIDATOR.md)" \
    --permission-mode acceptEdits \
    --allowedTools "$TOOLS" --max-turns 200
  fi
  echo "--- social radar ---"
  claude -p "$(cat agent/RADAR.md)" --permission-mode acceptEdits --allowedTools "$TOOLS" --max-turns 250
  echo "=== $(date -u +%FT%TZ) done ==="
} >>"$LOG" 2>&1
