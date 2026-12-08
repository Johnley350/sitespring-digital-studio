// SEO Tools: checks one page's basic search and sharing settings. It reads the HTML you paste or the fields you type; it never fetches a web address.
import { escapeHtml, wordCount } from './shared.mjs';

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

function decode(value) {
  return String(value ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => (name.toLowerCase() in NAMED_ENTITIES ? NAMED_ENTITIES[name.toLowerCase()] : m));
}

function stripTags(value) {
  return decode(String(value ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// Value of one attribute inside one tag, e.g. attr('<meta name="x" content="y">', 'content') gives 'y'.
function attr(tag, name) {
  const m = String(tag).match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  return m ? decode(m[2] ?? m[3] ?? '') : null;
}

function findMeta(src, key, value) {
  const re = new RegExp(`<meta\\b[^>]*\\b${key}\\s*=\\s*["']${value}["'][^>]*>`, 'i');
  const m = src.match(re);
  return m ? m[0] : null;
}

export function extract(html) {
  const src = String(html ?? '');
  // Each tag pattern stops at the next opening tag of its kind, so unclosed tags cannot make the search slow (it was quadratic).
  const titleMatch = src.match(/<title\b[^>]*>((?:(?!<title\b|<\/title>)[\s\S])*)<\/title>/i);
  const descTag = findMeta(src, 'name', 'description');
  const h1s = [...src.matchAll(/<h1\b[^>]*>((?:(?!<h1\b|<\/h1>)[\s\S])*)<\/h1>/gi)].map((m) => stripTags(m[1]));
  const htmlTag = src.match(/<html\b[^>]*>/i);
  const canonical = /<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/i.test(src);
  const viewport = findMeta(src, 'name', 'viewport') !== null;
  const ogTitleTag = findMeta(src, 'property', 'og:title');
  const ogDescTag = findMeta(src, 'property', 'og:description');
  const ogImageTag = findMeta(src, 'property', 'og:image');
  const robots = findMeta(src, 'name', 'robots');
  const images = [...src.matchAll(/<img\b[^>]*>/gi)].map((m) => ({ alt: attr(m[0], 'alt') }));
  const body = src
    .replace(/<head\b(?:(?!<head\b|<\/head>)[\s\S])*<\/head>/gi, ' ')
    .replace(/<(script|style|noscript)\b(?:(?!<\1\b|<\/\1>)[\s\S])*<\/\1>/gi, ' ');
  const bodyText = stripTags(body);
  return {
    title: titleMatch ? stripTags(titleMatch[1]) : '',
    description: descTag ? (attr(descTag, 'content') ?? '').trim() : '',
    h1s,
    lang: htmlTag ? (attr(htmlTag[0], 'lang') ?? '') : '',
    viewport,
    canonical,
    ogTitle: ogTitleTag ? (attr(ogTitleTag, 'content') ?? '').trim() : '',
    ogDescription: ogDescTag ? (attr(ogDescTag, 'content') ?? '').trim() : '',
    images,
    bodyText,
    wordCount: wordCount(bodyText),
    noindex: /noindex/i.test(robots ? (attr(robots, 'content') ?? '') : ''),
    ogImage: ogImageTag ? (attr(ogImageTag, 'content') ?? '').trim() : '',
    h2Count: [...src.matchAll(/<h2\b[^>]*>/gi)].length,
  };
}

// Lower-case words of a text with punctuation removed, as one padded string for whole-word matching.
function wordsOf(value) {
  return ` ${String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;
}

// How many times the keyword phrase appears as whole words in the text.
export function keywordCount(text, keyword) {
  const phrase = wordsOf(keyword).trim();
  return phrase ? wordsOf(text).split(` ${phrase} `).length - 1 : 0;
}

function cutAt(value, max) {
  if (value.length <= max) return value;
  const head = value.slice(0, max - 1);
  const at = head.lastIndexOf(' ');
  return `${(at > max * 0.6 ? head.slice(0, at) : head).trimEnd()}…`;
}

// What the page looks like in a search result: a title cut to about 60 characters and a description to about 160.
export function serpPreview(title, description) {
  const t = String(title ?? '').trim();
  const d = String(description ?? '').trim();
  return {
    title: cutAt(t || 'Untitled page', 60),
    description: cutAt(d || 'No description. Search engines will write one from the page text.', 160),
    titleCut: t.length > 60,
    descriptionCut: d.length > 160,
  };
}

function check(id, label, status, detail, advice) {
  return { id, label, status, detail, advice };
}

// status: 'pass' | 'warn' | 'fail'. Score: pass = 1, warn = 0.5, fail = 0, over the checks that could be made.
export function auditPage(input) {
  const manual = input || {};
  const fromHtml = typeof manual.html === 'string' && manual.html.trim() !== '';
  const page = fromHtml
    ? extract(manual.html)
    : {
        title: String(manual.title ?? '').trim(),
        description: String(manual.description ?? '').trim(),
        h1s: manual.h1 ? [String(manual.h1).trim()] : [],
        lang: null, viewport: null, canonical: null, ogTitle: null, ogDescription: null,
        images: null, bodyText: String(manual.bodyText ?? '').trim(), wordCount: wordCount(manual.bodyText ?? ''),
        noindex: null, ogImage: null, h2Count: null,
      };
  const keyword = String(manual.keyword ?? '').trim().toLowerCase();
  const checks = [];

  const t = page.title;
  checks.push(!t
    ? check('title', 'Page title', 'fail', 'No title.', 'Write a title of 30 to 60 characters that names the service and the place.')
    : check('title', 'Page title', t.length < 30 || t.length > 60 ? 'warn' : 'pass', `${t.length} characters.`, 'Aim for 30 to 60 characters.'));

  const d = page.description;
  checks.push(!d
    ? check('description', 'Meta description', 'fail', 'No description.', 'Write 70 to 160 characters that say what the page offers.')
    : check('description', 'Meta description', d.length < 70 || d.length > 160 ? 'warn' : 'pass', `${d.length} characters.`, 'Aim for 70 to 160 characters.'));

  const h1Count = page.h1s.length;
  checks.push(h1Count === 0
    ? check('h1', 'Main heading (H1)', 'fail', 'No H1 heading.', 'Use exactly one H1 that matches the page topic.')
    : check('h1', 'Main heading (H1)', h1Count > 1 ? 'warn' : 'pass', `${h1Count} H1 heading${h1Count === 1 ? '' : 's'}.`, 'Use exactly one H1 per page.'));

  if (keyword) {
    const inText = (value) => String(value ?? '').toLowerCase().includes(keyword);
    const intro = page.bodyText.split(/\s+/).slice(0, 100).join(' ');
    checks.push(inText(t)
      ? check('kw-title', 'Keyword in title', 'pass', `"${keyword}" is in the title.`, '')
      : check('kw-title', 'Keyword in title', 'warn', `"${keyword}" is not in the title.`, 'Use the main keyword near the start of the title.'));
    checks.push(inText(d)
      ? check('kw-description', 'Keyword in description', 'pass', `"${keyword}" is in the description.`, '')
      : check('kw-description', 'Keyword in description', 'warn', `"${keyword}" is not in the description.`, 'Mention the keyword once, naturally.'));
    checks.push(page.h1s.some((h) => inText(h))
      ? check('kw-h1', 'Keyword in H1', 'pass', `"${keyword}" is in the H1.`, '')
      : check('kw-h1', 'Keyword in H1', 'warn', `"${keyword}" is not in the H1.`, 'Use the keyword in the main heading.'));
    checks.push(inText(intro)
      ? check('kw-intro', 'Keyword near the start', 'pass', 'The keyword appears in the first 100 words.', '')
      : check('kw-intro', 'Keyword near the start', 'warn', 'The keyword is not in the first 100 words.', 'Mention the keyword early in the text.'));
    if (page.wordCount >= 50) {
      const occurrences = keywordCount(page.bodyText, keyword);
      const density = Math.round((occurrences / page.wordCount) * 1000) / 10;
      checks.push(occurrences === 0
        ? check('kw-density', 'Keyword use in the text', 'warn', 'The keyword does not appear in the text.', 'Use the keyword a few times in the body text, naturally.')
        : check('kw-density', 'Keyword use in the text', density > 3 ? 'warn' : 'pass',
          `Used ${occurrences} time${occurrences === 1 ? '' : 's'} in ${page.wordCount} words (${density}%).`,
          density > 3 ? 'That is more than natural writing needs. Use related terms instead of repeating it.' : ''));
    }
  }

  // Checks that need the page HTML are left out, not marked as passed, when only the fields were entered.
  if (page.images !== null) {
    const missing = page.images.filter((i) => i.alt === null || i.alt.trim() === '').length;
    checks.push(page.images.length === 0
      ? check('alt', 'Image descriptions (alt text)', 'pass', 'No images on this page.', '')
      : check('alt', 'Image descriptions (alt text)', missing ? 'warn' : 'pass', missing ? `${missing} of ${page.images.length} images have no alt text.` : `All ${page.images.length} images have alt text.`, 'Describe each meaningful image in its alt text.'));
  }

  checks.push(page.wordCount < 300
    ? check('words', 'Text length', 'warn', `${page.wordCount} words.`, 'Pages that rank well usually have at least 300 words of useful text.')
    : check('words', 'Text length', 'pass', `${page.wordCount} words.`, ''));

  if (page.viewport !== null) {
    checks.push(page.viewport
      ? check('viewport', 'Mobile viewport', 'pass', 'Viewport meta tag is present.', '')
      : check('viewport', 'Mobile viewport', 'fail', 'No viewport meta tag.', 'Add <meta name="viewport" content="width=device-width,initial-scale=1">.'));
    checks.push(page.lang
      ? check('lang', 'Page language', 'pass', `Language is "${page.lang}".`, '')
      : check('lang', 'Page language', 'warn', 'No lang attribute on <html>.', 'Set the language, for example <html lang="en">.'));
    checks.push(page.canonical
      ? check('canonical', 'Canonical link', 'pass', 'Canonical link is present.', '')
      : check('canonical', 'Canonical link', 'warn', 'No canonical link.', 'Add a canonical link to the preferred address of the page.'));
    checks.push(page.ogTitle && page.ogDescription
      ? check('og', 'Social sharing tags', 'pass', 'Open Graph title and description are present.', '')
      : check('og', 'Social sharing tags', 'warn', 'Open Graph title or description is missing.', 'Add og:title and og:description so links preview well.'));
    checks.push(page.noindex
      ? check('noindex', 'Search indexing', 'fail', 'The page asks search engines not to list it (noindex).', 'Remove the noindex robots setting if the page should appear in search.')
      : check('noindex', 'Search indexing', 'pass', 'Search engines may list the page.', ''));
    checks.push(page.ogImage
      ? check('og-image', 'Share image', 'pass', 'A share image (og:image) is set.', '')
      : check('og-image', 'Share image', 'warn', 'No og:image.', 'Add a 1200 × 630 image so shared links show a picture.'));
    checks.push(page.h2Count > 0
      ? check('h2', 'Subheadings (H2)', 'pass', `${page.h2Count} H2 heading${page.h2Count === 1 ? '' : 's'}.`, '')
      : check('h2', 'Subheadings (H2)', 'warn', 'No H2 subheadings.', 'Use H2 headings to break the page into clear sections.'));
  }

  const points = checks.reduce((sum, c) => sum + (c.status === 'pass' ? 1 : c.status === 'warn' ? 0.5 : 0), 0);
  const score = Math.round((points / checks.length) * 100);
  const summary = { pass: 0, warn: 0, fail: 0 };
  for (const c of checks) summary[c.status] += 1;
  return { score, summary, checks, source: fromHtml ? 'html' : 'fields', keyword, serp: serpPreview(page.title, page.description) };
}

export function reportHtml(result, meta = {}) {
  const rows = result.checks.map((c) =>
    `<tr class="${c.status}"><td>${escapeHtml(c.label)}</td><td>${escapeHtml(c.status === 'pass' ? 'Pass' : c.status === 'warn' ? 'Improve' : 'Fix')}</td><td>${escapeHtml(c.detail)}</td><td>${escapeHtml(c.advice)}</td></tr>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SEO report${meta.name ? ' for ' + escapeHtml(meta.name) : ''}</title>
<style>
body{font-family:Arial,sans-serif;color:#0f172a;margin:0;padding:24px;line-height:1.5}
h1{font-size:1.6rem;margin:0 0 4px}.score{font-size:2.4rem;font-weight:800;color:#2563eb}
table{border-collapse:collapse;width:100%;margin-top:16px;font-size:.95rem}td,th{border-bottom:1px solid #0002;padding:8px;text-align:left;vertical-align:top}
tr.fail td:nth-child(2){color:#b91c1c;font-weight:700}tr.warn td:nth-child(2){color:#92400e;font-weight:700}tr.pass td:nth-child(2){color:#166534;font-weight:700}
</style></head><body>
<h1>SEO report${meta.name ? ' for ' + escapeHtml(meta.name) : ''}</h1>
<div class="score">${result.score}/100</div>
<p>${result.summary.pass} passed, ${result.summary.warn} to improve, ${result.summary.fail} to fix.${result.keyword ? ' Keyword: ' + escapeHtml(result.keyword) + '.' : ''}</p>
<table><thead><tr><th>Check</th><th>Result</th><th>Found</th><th>What to do</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>
`;
}
