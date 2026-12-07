# Privacy notice and booking terms: the generator, and everything that needs YOUR approval

I am not a lawyer. I wrote no legal conclusions. The generator below states **facts about how the software works** (true of the code) and prints **the business owner's own words verbatim** for every legal choice. A qualified lawyer where the business operates should review the result before it is published.

## How a client's pages get built (free, offline, tested 9/9)
1. Copy `legal/example-business.EXAMPLE.json` to `legal/<slug>.json` and fill it in **with the business owner**. (`node scripts/build_business_legal.mjs --check-example` lists every field.)
2. `node scripts/build_business_legal.mjs legal/<slug>.json --draft` writes marked, `noindex` drafts to `legal/_drafts/` for review (git-ignored). Never link a draft.
3. When the owner (and their lawyer) approve the words, the **owner** sets `"approved": true`, `approved_by`, `approved_on`, `reviewed_by`, `reviewed_on`. I never set these.
4. `node scripts/build_business_legal.mjs legal/<slug>.json` builds `legal/<slug>/privacy.html` and `terms.html` **only if every required fact is present and approved**; otherwise it lists what is missing and writes nothing. Commit them to `salon-booking`; they go live only after the merge and deploy you approve.
5. In Manage business, Settings, enter the printed Privacy link and Terms link and the notice version.
Deposit and email paragraphs appear only if the business says it uses them. Owner text is HTML-escaped (cannot inject markup).

## OWNER DECISION list (nothing below is decided for you)
**Per client business:** legal name; contact email and address; how long booking records are kept; the customer-rights text for where they operate (printed verbatim); governing law/courts text; cancellation and no-show policy; whether they email customers and which provider; whether they take deposits and the deposit **refund policy**; who reviewed the text and who approved it; who is the merchant of record for deposits.
**SiteSpring itself:**
- `privacy.html` line 10 and `terms.html` section 5 both say "This website does not take payments". That stays true of the inquiry site, but the booking platform can take deposits for clients. **Proposed change (NOT applied):** keep the sentence for the inquiry form and add after it, in your words, a statement of whether SiteSpring itself takes any payment through the booking system and how client booking data is handled (SiteSpring as service provider for each business). I will not draft the legal wording; give me the text or have your lawyer supply it, and I will insert it.
- The processor list in SiteSpring's privacy page (Supabase, GitHub Pages, email provider, PayPal) once those are live.
- Agreement between SiteSpring and each business (data ownership, hosting role, deletion on cancellation): lawyer.
- Whether the closed demo salon `lumen-lace` stays closed (recommended) or is deleted.
**Not decided by software:** whether any of the above satisfies a particular state, GDPR or other law. That is for a lawyer.
