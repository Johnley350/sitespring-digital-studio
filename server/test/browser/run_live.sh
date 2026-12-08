#!/usr/bin/env bash
# Runs the browser tests against a live SiteSpring site, using its Founder account. Run it on your own computer:
#   bash server/test/browser/run_live.sh https://sitespring-yourname.duckdns.org you@example.com
# If the project folder is not at hand, the script downloads it first. The Founder password is typed hidden and is not stored.
# Needs: python3 (3.10+), ffmpeg (for the Cinematic Studio test), and internet access. The first run installs Chromium (about 150 MB).
set -euo pipefail

SITE="${1:-}"
FOUNDER_EMAIL="${2:-}"
[[ "$SITE" =~ ^https?:// ]] || { echo "Usage: bash server/test/browser/run_live.sh https://YOUR-ADDRESS you@example.com"; exit 1; }
[ -n "$FOUNDER_EMAIL" ] || { echo "Give the Founder's email as the second argument."; exit 1; }
command -v ffmpeg >/dev/null || { echo "ffmpeg is needed for the Cinematic Studio test. Install it (macOS: brew install ffmpeg; Ubuntu: sudo apt install ffmpeg), then run this again."; exit 1; }
command -v python3 >/dev/null || { echo "python3 is needed. Install Python 3.10 or newer, then run this again."; exit 1; }

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
TMP=""
if [ ! -f "$ROOT/server/test/browser/video_creator.py" ]; then
  TMP="$(mktemp -d)"
  echo "Downloading the test files..."
  curl -fsSL https://github.com/Johnley350/sitespring-digital-studio/archive/refs/heads/workspace-server.tar.gz | tar -xz -C "$TMP" --strip-components=1
  ROOT="$TMP"
fi

# Playwright runs the browser. It is installed once, in a folder of its own, unless the computer already has it.
if python3 -c 'import playwright' 2>/dev/null; then
  PY=python3
else
  VENV="$HOME/.sitespring-live-tests"
  if [ ! -x "$VENV/bin/python" ]; then python3 -m venv "$VENV"; fi
  PY="$VENV/bin/python"
  "$PY" -c 'import playwright' 2>/dev/null || "$VENV/bin/pip" install -q playwright
  "$PY" -m playwright install chromium
fi

read -rsp "Founder password (typed hidden): " FOUNDER_PASSWORD
echo
[ -n "$FOUNDER_PASSWORD" ] || { echo "No password given."; exit 1; }

export SITESPRING_HOSTED_URL="${SITE%/}" SITESPRING_FOUNDER_EMAIL="$FOUNDER_EMAIL" SITESPRING_FOUNDER_PASSWORD="$FOUNDER_PASSWORD"
cd "$ROOT"
status=0
for suite in platform_app homepage_inquiry video_creator; do
  echo
  echo "== $suite =="
  "$PY" "server/test/browser/$suite.py" || status=1
done
echo
if [ "$status" -eq 0 ]; then
  echo "ALL LIVE TESTS PASSED on ${SITE%/}"
else
  echo "Some checks failed. Copy the lines that start with FAIL and send them."
fi
[ -z "$TMP" ] || rm -rf "$TMP"
exit "$status"
