#!/bin/bash
# PARTIAL type-check of supabase/functions/bk-payments/index.ts with tsc. NOT a Deno check: Deno is not installed here and npm is blocked,
# so Deno's own types and the real supabase-js types are replaced by the labelled shims in this folder. It catches type errors in the entry
# file's own code; it does not prove the function runs. core.mjs is JavaScript and is covered by its node tests, not by this check.
# Exit 0 = PASS, 1 = type error, 2 = SKIPPED (no tsc). Set TSC=/path/to/tsc if tsc is not on PATH.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; SRC="$D/../../supabase/functions/bk-payments"
TSC="${TSC:-$(command -v tsc || true)}"
[ -n "$TSC" ] && [ -x "$TSC" ] || { echo "SKIPPED: tsc not found (set TSC=/path/to/tsc)"; exit 2; }
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
cp "$SRC/index.ts" "$SRC/core.mjs" "$D/deno-shim.d.ts" "$D/npm-shim.d.ts" "$W/"
cd "$W" && "$TSC" --noEmit --strict --allowJs --checkJs false --target es2022 --module es2022 --moduleResolution bundler --lib es2022,dom --skipLibCheck deno-shim.d.ts npm-shim.d.ts index.ts || exit 1
echo "EDGE TYPECHECK (partial, shims for Deno and supabase-js): PASS"
