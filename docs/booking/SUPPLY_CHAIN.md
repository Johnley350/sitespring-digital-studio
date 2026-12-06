# Self-hosting the Supabase login library

**Status: NOT yet done. `admin.html`, `portal.html` and `index.html` still load the library from jsDelivr (version-pinned, no integrity hash).** The tool to fix this is built and tested but must be run on a computer with internet access (the build sandbox cannot reach the npm registry, and a hash cannot be invented).

## Why
These pages hold your admin and client sessions. A script loaded from a third party runs with full access to the page, so a compromise of that CDN or package would expose sessions. Hosting the exact, verified file from this repository removes that dependency and lets the CSP drop `https://cdn.jsdelivr.net`.

## Do this once, before merging `salon-booking` to `main`
```
node scripts/vendor-supabase-js.mjs       # needs internet + Node 18+
node scripts/vendor-supabase-js.mjs --check
```
What it does:
1. Reads the npm registry metadata for `@supabase/supabase-js@2.45.4` and downloads the tarball.
2. Verifies the tarball's SHA-512 equals the integrity value the registry publishes for that version. A mismatch stops everything before any file changes.
3. Extracts the browser build into `vendor/supabase-js/2.45.4/supabase.js` (with `LICENSE` and a `SOURCE.txt` recording the source, verified integrity and the file's SHA-256/384).
4. Points `admin.html`, `index.html` and `portal.html` at the local file and removes jsDelivr from their CSP.

Then: run the whole test suite, open `admin.html` and `portal.html` once in a real browser to confirm sign-in works, and commit `vendor/` plus the three pages.

`--check` (offline) verifies the vendored file still matches `SOURCE.txt` and that no page loads jsDelivr; run it in review or CI whenever those files change. To upgrade the library later set `SUPABASE_JS_VERSION=x.y.z` and re-run.

## What was tested
- `test/vendor_script.test.mjs` (4/4, local fake registry): good download, tampered download (aborts, nothing changed), unreachable registry (clear error, nothing changed), `--check` catches a modified file and a page still using jsDelivr.
- With the tool applied to a copy of the repo (library replaced by the test stub), the admin, portal, CRM, PayPal and public-site browser suites all passed, proving the pages and the stricter CSP work with a local script.
- **Not tested:** the real library bytes. After running the tool, load the pages once in a real browser.
