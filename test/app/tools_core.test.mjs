// Unit tests for the pure logic of the six SiteSpring tools. Run: node --test test/app/tools_core.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrastRatio, relativeLuminance, slugify, escapeHtml, mixHex, wordCount } from '../../app/js/tools/core/shared.mjs';
import * as site from '../../app/js/tools/core/website-builder.core.mjs';
import * as logo from '../../app/js/tools/core/logo-maker.core.mjs';
import * as design from '../../app/js/tools/core/website-design.core.mjs';
import * as brand from '../../app/js/tools/core/brand-kit.core.mjs';
import * as seo from '../../app/js/tools/core/seo-tools.core.mjs';
import * as social from '../../app/js/tools/core/social-media-design.core.mjs';

test('shared: contrast and escaping', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21);
  assert.equal(Math.round(contrastRatio('#777777', '#777777') * 10) / 10, 1);
  assert.ok(relativeLuminance('#ffffff') > relativeLuminance('#000000'));
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(slugify('Ana Pérez — Logo #1!'), 'ana-perez-logo-1');
  assert.equal(slugify('!!!'), 'file');
  assert.equal(mixHex('#102030', '#ffffff', 0), '#102030');
  assert.equal(mixHex('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(wordCount('Fast, friendly web-design in 2026!'), 5);
});

// ---- Website Builder ----
test('website builder: escapes every user value and never emits a script tag', () => {
  const html = site.buildSiteHtml({ business: '<script>alert(1)</script>', headline: '<img src=x onerror=alert(1)>', about: '<b>x</b>' });
  assert.ok(!/<script/i.test(html.replace(/<style>[\s\S]*?<\/style>/, '')), 'no script element');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
});

test('website builder: only valid email addresses become mailto links; phone becomes tel', () => {
  const ok = site.buildSiteHtml({ email: 'ada@example.com', phone: '+1 (555) 010-0199' });
  assert.ok(ok.includes('href="mailto:ada@example.com"'));
  assert.ok(ok.includes('href="tel:+15550100199"'));
  const bad = site.buildSiteHtml({ email: 'javascript:alert(1)' });
  assert.ok(!bad.includes('mailto:'));
  assert.ok(!bad.includes('javascript:'));
});

test('website builder: caps services at six, ignores invalid colours and empty items', () => {
  const services = Array.from({ length: 9 }, (_, i) => ({ title: `S${i}`, text: 'x' }));
  services.push({ title: '', text: '' });
  const d = site.normalize({ services, primary: 'red', ink: '#123456' });
  assert.equal(d.services.length, 6);
  assert.equal(d.primary, site.DEFAULTS.primary);
  assert.equal(d.ink, '#123456');
  assert.equal(site.normalize({}).business, 'Your Business');
});

// ---- Logo Maker ----
test('logo maker: SVG size follows the layout and the name is escaped', () => {
  const horizontal = logo.buildLogoSvg({ name: 'Ada & <Bo>' });
  assert.ok(horizontal.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="760" height="240"'));
  assert.ok(horizontal.includes('Ada &amp; &lt;Bo&gt;'));
  assert.ok(!horizontal.includes('<Bo>'));
  const stacked = logo.buildLogoSvg({ name: 'Ada', layout: 'stacked' });
  assert.ok(stacked.includes('width="480" height="380"'));
});

test('logo maker: font is limited to the list; shapes draw in the primary colour', () => {
  assert.equal(logo.normalize({ font: 'url(evil)' }).font, 'Georgia');
  assert.equal(logo.normalize({ shape: 'star' }).shape, 'rounded');
  for (const shape of ['rounded', 'circle', 'shield', 'hexagon']) {
    const svg = logo.buildLogoSvg({ shape, primary: '#123abc' });
    assert.ok(svg.includes('#123abc'), shape);
  }
  const none = logo.buildLogoSvg({ shape: 'none' });
  assert.ok(!/<circle|<rect|<polygon|<path/.test(none));
});

test('logo maker: initials come from the name unless typed', () => {
  assert.equal(logo.initialsOf('Ada Lovelace'), 'AL');
  assert.equal(logo.initialsOf('Brightline'), 'BR');
  assert.equal(logo.initialsOf(''), 'SS');
  assert.equal(logo.initialsOf('Ada Lovelace', 'xy'), 'XY');
});

// ---- Website Design ----
test('website design: tokens carry the chosen values; invalid values fall back', () => {
  const css = design.tokensCss({ primary: '#2563eb', spacing: 'roomy', headingFont: 'Comic Sans' });
  assert.ok(css.includes('--color-primary: #2563eb;'));
  assert.ok(css.includes('--space-unit: 8px;'));
  assert.ok(css.includes('--font-heading: "Georgia", serif;'));
  assert.equal(design.normalize({ baseSize: 100, radius: -5, spacing: 'huge' }).baseSize, 20);
  assert.equal(design.normalize({ baseSize: 100, radius: -5, spacing: 'huge' }).radius, 0);
  assert.equal(design.normalize({ spacing: 'huge' }).spacing, 'comfortable');
});

test('website design: contrast pairs flag low-contrast text', () => {
  const pairs = design.contrastPairs({ ink: '#dddddd', background: '#ffffff' });
  const body = pairs.find((p) => p.name === 'Body text on background');
  assert.equal(body.pass, false);
  assert.equal(body.level, 'Fails');
  const good = design.contrastPairs({}).find((p) => p.name === 'Body text on background');
  assert.equal(good.pass, true);
  const guide = design.styleGuideHtml({});
  assert.ok(guide.includes('Colour contrast') && !/<script/i.test(guide));
});

// ---- Brand Kit ----
test('brand kit: ten-step scales where the 500 step is the colour itself', () => {
  const steps = brand.scale('#2563eb');
  assert.equal(steps.length, 10);
  assert.equal(steps.find((s) => s.name === '500').hex, '#2563eb');
  const lum = (name) => relativeLuminance(steps.find((s) => s.name === name).hex);
  assert.ok(lum('50') > lum('500') && lum('500') > lum('900'));
});

test('brand kit: tokens, voice list and guide escape user text', () => {
  const t = brand.brandTokens({ name: 'Acme', voice: 'Warm, direct\nplayful', headingFont: 'Georgia' });
  assert.deepEqual(t.voice, ['Warm', 'direct', 'playful']);
  assert.equal(t.fonts.heading, 'Georgia');
  assert.equal(t.colors.primary['500'], brand.normalize({}).primary);
  const guide = brand.brandGuideHtml({ name: '<i>Acme</i>', doNots: '<script>x</script>' });
  assert.ok(!guide.includes('<i>Acme</i>') && guide.includes('&lt;i&gt;Acme&lt;/i&gt;'));
  assert.ok(!guide.includes('<script>x'));
  assert.ok(JSON.parse(brand.brandJson({})).name);
});

// ---- SEO Tools ----
const SAMPLE = `<!doctype html><html lang="en"><head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Logo design studio for small businesses in Ohio</title>
<meta name="description" content="We design logos, websites and brand kits for small businesses. Start with a clear quote and a simple timeline.">
<link rel="canonical" href="https://example.com/logo">
<meta property="og:title" content="Logo design studio">
<meta property="og:description" content="Logos for small businesses">
</head><body>
<h1>Logo design for small businesses</h1>
<img src="a.png" alt="Logo sample">
<img src="b.png">
<script>var hidden = "not visible text";</script>
<p>${'word '.repeat(320)}</p>
</body></html>`;

test('seo: extract reads the basic page settings and counts images without alt text', () => {
  const e = seo.extract(SAMPLE);
  assert.equal(e.title, 'Logo design studio for small businesses in Ohio');
  assert.ok(e.description.startsWith('We design logos'));
  assert.deepEqual(e.h1s, ['Logo design for small businesses']);
  assert.equal(e.lang, 'en');
  assert.equal(e.viewport, true);
  assert.equal(e.canonical, true);
  assert.equal(e.ogTitle, 'Logo design studio');
  assert.equal(e.images.filter((i) => !i.alt).length, 1);
  assert.ok(!e.bodyText.includes('not visible text'), 'script text is not body text');
  assert.ok(e.wordCount >= 320);
});

test('seo: a good page scores well and gets the keyword checks', () => {
  const r = seo.auditPage({ html: SAMPLE, keyword: 'logo design' });
  assert.equal(r.checks.find((c) => c.id === 'title').status, 'pass');
  assert.equal(r.checks.find((c) => c.id === 'description').status, 'pass');
  assert.equal(r.checks.find((c) => c.id === 'h1').status, 'pass');
  assert.equal(r.checks.find((c) => c.id === 'kw-title').status, 'pass');
  assert.equal(r.checks.find((c) => c.id === 'alt').status, 'warn');
  assert.ok(r.score >= 70 && r.score < 100, `score ${r.score}`);
});

test('seo: an empty page fails the essentials; fields-only mode leaves HTML checks out', () => {
  const empty = seo.auditPage({});
  assert.equal(empty.checks.find((c) => c.id === 'title').status, 'fail');
  assert.equal(empty.checks.find((c) => c.id === 'h1').status, 'fail');
  assert.ok(empty.score < 20);
  const fields = seo.auditPage({ title: 'Short', description: 'Brief', h1: 'Hello' });
  assert.equal(fields.checks.find((c) => c.id === 'title').status, 'warn');
  assert.equal(fields.checks.find((c) => c.id === 'viewport'), undefined, 'no unchecked item is shown as a pass');
  assert.equal(fields.checks.find((c) => c.id === 'alt'), undefined);
});

test('seo: report escapes the page title and lists every check', () => {
  const r = seo.auditPage({ title: '<b>T</b>' });
  const html = seo.reportHtml(r, { name: '<i>Site</i>' });
  assert.ok(html.includes('&lt;i&gt;Site&lt;/i&gt;'));
  assert.ok(html.includes('&lt;b&gt;T&lt;/b&gt;') || !html.includes('<b>T</b>'));
  assert.equal((html.match(/<tr class=/g) || []).length, r.checks.length);
});

// ---- Social Media Design ----
test('social: word wrap keeps every line within the width', () => {
  const measure = (s) => s.length * 10;
  const lines = social.wrapText('one two three four five six seven', 60, measure);
  assert.ok(lines.length > 1);
  for (const line of lines) assert.ok(measure(line) <= 60 || !line.includes(' '), line);
  assert.deepEqual(social.wrapText('', 60, measure), []);
});

test('social: every post item sits inside its canvas for each format', () => {
  const measure = (s, size) => s.length * size * 0.55;
  for (const format of Object.keys(social.FORMATS)) {
    const post = social.layoutPost({ format, headline: 'A long headline that should wrap across several lines '.repeat(3), body: 'Body text '.repeat(20), handle: '@acme' }, measure);
    const { width, height } = social.FORMATS[format];
    assert.equal(post.width, width);
    assert.equal(post.height, height);
    assert.ok(post.items.length > 2);
    for (const item of post.items) {
      assert.ok(item.x >= 0 && item.x <= width, `${format} x ${item.x}`);
      assert.ok(item.y >= 0 && item.y <= height, `${format} y ${item.y}`);
    }
  }
  assert.equal(social.normalize({ format: 'poster' }).format, 'square');
  assert.equal(social.layoutPost({ background: 'solid' }, measure).background.kind, 'solid');
});
