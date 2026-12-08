// Invoice split arithmetic for the Founder dashboard (admin.html): a draft invoice becomes a deposit invoice and a balance invoice.
// Works in the browser (exposes window.SiteSpringInvoiceSplit) and in Node (module.exports). Amounts are whole cents, never floats.
// Rule: the deposit is the total times the percentage, rounded to the nearest cent (a half cent rounds up). The balance is the rest, so the two always add up.
// Refuses (throws) when the percentage is not a whole number from 1 to 99, when the total is not a positive whole number of cents,
// or when the deposit or the balance would be less than one cent.
(function (root) {
  'use strict';
  function splitAmounts(totalCents, depositPercent) {
    var pct = depositPercent === undefined ? 25 : depositPercent;
    if (!Number.isSafeInteger(pct) || pct < 1 || pct > 99) throw new Error('deposit percentage must be a whole number from 1 to 99');
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0) throw new Error('invoice total must be a positive whole number of cents');
    var deposit = Math.round(totalCents * pct / 100);
    var balance = totalCents - deposit;
    if (deposit < 1 || balance < 1) throw new Error('invoice is too small to split into a deposit and a balance');
    return { totalCents: totalCents, depositPercent: pct, depositCents: deposit, balanceCents: balance };
  }
  var api = { splitAmounts: splitAmounts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SiteSpringInvoiceSplit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
