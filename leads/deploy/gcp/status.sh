#!/usr/bin/env bash
# Hourly (alphacall-status.timer): write docs/status.md and push only that file.
set -euo pipefail
cd "$(dirname "$0")/../.."
uv run python deploy/gcp/status.py
git add docs/status.md
if git diff --cached --quiet -- docs/status.md; then echo "status: unchanged"; exit 0; fi
git commit -q --only docs/status.md -m "status: $(date -u +'%F %H:%M') UTC

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -q origin HEAD:claude/cool-ptolemy-d0rlkh
echo "status pushed $(date -u +%FT%TZ)"
