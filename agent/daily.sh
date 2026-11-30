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
  OPEN=$(gh issue list --label submission --state open --json number --jq 'length')
  echo "open submissions: $OPEN"
  if [ "$OPEN" = "0" ]; then echo "nothing to do"; exit 0; fi
  npm ci --silent
  claude -p "$(cat agent/VALIDATOR.md)" \
    --permission-mode acceptEdits \
    --allowedTools "Read,Edit,Write,Glob,Grep,WebSearch,WebFetch,Bash(gh issue list:*),Bash(gh issue view:*),Bash(gh issue comment:*),Bash(gh issue edit:*),Bash(gh issue close:*),Bash(git add:*),Bash(git commit:*),Bash(git push:*),Bash(git status:*),Bash(git diff:*),Bash(git log:*),Bash(npm run build:*)" \
    --max-turns 200
  echo "=== $(date -u +%FT%TZ) done ==="
} >>"$LOG" 2>&1
