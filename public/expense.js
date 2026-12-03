/**
 * Splitter — expense input, money formatting and the split the sheet will save.
 *
 * The preview and the saved record come from the same `splitFor` call, so they cannot drift. All
 * amounts are integer paise; the rupee text is parsed once, here, and never with a float.
 */

import { allocate, custom, equal, percent, shares, subset } from './calc.js';

export const MAX_PAISE = 1_000_000_000; /* 10,000,000.00 in every supported currency */
export const DESCRIPTION_MAX = 120;
export const NOTE_MAX = 500;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

const CURRENCY_LOCALE = {
  INR: 'en-IN',
  EUR: 'en-IE',
  USD: 'en-US',
  GBP: 'en-GB'
};

/* Indian grouping (1,00,00,000) and the western form (10,000,000) are both accepted for INR. */
const GROUPED_INDIAN = /^\d{1,3}(?:,\d{2})*,\d{3}$/;
const GROUPED_WESTERN = /^\d{1,3}(?:,\d{3})+$/;

function currencyCode(currency) {
  const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  return Object.hasOwn(CURRENCY_LOCALE, code) ? code : 'INR';
}

function validGrouping(whole, code) {
  if (code === 'INR') {
    return GROUPED_INDIAN.test(whole) || GROUPED_WESTERN.test(whole);
  }
  return GROUPED_WESTERN.test(whole);
}

/**
 * Split an amount string into its whole and fraction digits, or null when the separators are
 * ambiguous. A comma is a decimal separator only in EUR, only when it is the single comma and
 * has one or two trailing digits; everywhere else a comma groups thousands.
 */
function amountParts(input, code) {
  const clean = input.trim();
  const commas = [...clean].filter((character) => character === ',').length;
  const dots = [...clean].filter((character) => character === '.').length;

  /* European form: dots group, the last comma is the decimal (1.234.567,89). */
  if (code === 'EUR' && commas > 0 && dots > 0) {
    const lastComma = clean.lastIndexOf(',');
    const lastDot = clean.lastIndexOf('.');
    if (lastComma > lastDot) {
      const whole = clean.slice(0, lastComma).replace(/\./g, '');
      const fraction = clean.slice(lastComma + 1);
      if (/^\d+$/.test(whole) && /^\d{1,2}$/.test(fraction)) return { whole, fraction };
      return null;
    }
  }

  if (dots > 1) return null;

  /* A lone dot with three trailing digits is grouping in EUR (1.234), not a three-decimal price. */
  if (code === 'EUR' && dots === 1 && commas === 0) {
    const [whole, fraction] = clean.split('.');
    if (/^\d+$/.test(whole) && /^\d{3}$/.test(fraction)) return { whole: `${whole}${fraction}`, fraction: '' };
  }

  if (code === 'EUR' && dots === 0 && commas === 1) {
    const [whole, fraction] = clean.split(',');
    if (/^\d+$/.test(whole) && /^\d{1,2}$/.test(fraction)) return { whole, fraction };
  }

  let whole;
  let fraction = '';
  if (dots === 1) {
    [whole, fraction] = clean.split('.');
    if (!/^\d*$/.test(fraction) || fraction.length > 2) return null;
  } else {
    whole = clean;
  }

  if (!/^\d+$/.test(whole) && !validGrouping(whole, code)) return null;
  return { whole, fraction };
}

function paiseFrom({ whole, fraction }) {
  return Number(whole.replace(/,/g, '')) * 100 + Number(fraction.padEnd(2, '0'));
}

/**
 * Read an amount of money the way a person types it, into paise.
 *
 * The group currency decides the separators: INR, USD and GBP treat commas as grouping, while
 * EUR also accepts a single comma with one or two trailing digits as its decimal point. At most
 * two decimals are accepted; zero and anything above the maximum are refused here, before a
 * request can exist.
 *
 * @returns {{ok: true, paise: number} | {ok: false, message: string}}
 */
export function parseAmount(input, currency = 'INR') {
  const code = currencyCode(currency);
  if (typeof input !== 'string' || input.trim() === '') {
    return { ok: false, message: 'Enter an amount.' };
  }

  const parts = amountParts(input, code);
  if (!parts) {
    return { ok: false, message: 'Enter an amount with at most two decimals.' };
  }

  const paise = paiseFrom(parts);
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    return { ok: false, message: 'The amount must be more than zero.' };
  }
  if (paise > MAX_PAISE) {
    return { ok: false, message: `The amount can be at most ${formatPaise(MAX_PAISE, code)}.` };
  }
  return { ok: true, paise };
}

/**
 * An amount inside an exact split. Empty and zero mean "not part of this split", so this reader
 * allows them; every other rule is the same as the expense amount.
 */
export function parseCustomAmount(input, currency = 'INR') {
  const code = currencyCode(currency);
  if (typeof input !== 'string' || input.trim() === '') return { ok: true, paise: 0 };

  const parts = amountParts(input, code);
  if (!parts) {
    return { ok: false, message: 'Enter each amount with at most two decimals.' };
  }

  const paise = paiseFrom(parts);
  if (!Number.isSafeInteger(paise) || paise > MAX_PAISE) {
    return { ok: false, message: `Each amount must be at most ${formatPaise(MAX_PAISE, code)}.` };
  }
  return { ok: true, paise };
}

/** An amount for the screen; the stored value stays in paise. */
export function formatPaise(paise, currency = 'INR') {
  const code = currencyCode(currency);
  return new Intl.NumberFormat(CURRENCY_LOCALE[code], {
    style: 'currency',
    currency: code,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(paise / 100);
}

/** The associated data that binds a sealed expense to its group and record id. */
export function expenseAad(groupId, id) {
  return `sp1:rec:${groupId}/kind:expense/id:${id}`;
}

/** A settlement has its own label, so it cannot be opened as an expense or the other way round. */
export function settlementAad(groupId, id) {
  return `sp1:rec:${groupId}/kind:settlement/id:${id}`;
}

/** A description as it will be stored, counted by code point like the group name. */
export function validateDescription(input) {
  if (typeof input !== 'string') return { ok: false, message: 'Enter a description.' };
  const value = input.trim();
  const length = [...value].length;
  if (length === 0) return { ok: false, message: 'Enter a description.' };
  if (length > DESCRIPTION_MAX) {
    return { ok: false, message: `A description can be at most ${DESCRIPTION_MAX} characters.` };
  }
  return { ok: true, value, length };
}

export function validateNote(input) {
  if (typeof input !== 'string') return { ok: true, value: '' };
  const value = input.trim();
  if ([...value].length > NOTE_MAX) {
    return { ok: false, message: `A note can be at most ${NOTE_MAX} characters.` };
  }
  return { ok: true, value };
}

export function validateDate(input) {
  if (typeof input !== 'string' || !DATE.test(input)) {
    return { ok: false, message: 'Choose a date.' };
  }
  return { ok: true, value: input };
}

export function validateTime(input) {
  if (typeof input !== 'string' || !TIME.test(input)) {
    return { ok: false, message: 'Choose a time.' };
  }
  return { ok: true, value: input };
}

/**
 * Percentages that add to exactly 100 by the engine's own remainder rule, in tenths of a point.
 *
 * The default keeps the sheet usable when someone switches to percentages: the sum is always
 * 100.0, so the preview is always a split rather than a refusal.
 */
/** One share each: the sheet's starting point for the shares mode. */
export function defaultShares(memberIds) {
  return Object.fromEntries(memberIds.map((id) => [id, 1]));
}

export function defaultPercentages(memberIds) {
  const tenths = allocate(
    1_000,
    Object.fromEntries(memberIds.map((id) => [id, 1]))
  );
  const percentages = {};
  for (const [id, value] of Object.entries(tenths)) percentages[id] = value / 10;
  return percentages;
}

/**
 * The one map the preview renders and the record stores.
 *
 * @returns {{ok: true, shares: Record<string, number>} | {ok: false, message: string}}
 */
export function splitFor({
  mode,
  amountPaise,
  memberIds = [],
  chosenIds = [],
  percentages = {},
  shareWeights = {},
  amounts = {},
  currency = 'INR'
}) {
  try {
    if (mode === 'equal') {
      return { ok: true, shares: equal(amountPaise, memberIds) };
    }
    if (mode === 'chosen') {
      if (chosenIds.length === 0) {
        return { ok: false, message: 'Choose at least one person to share this expense.' };
      }
      return { ok: true, shares: subset(amountPaise, chosenIds) };
    }
    if (mode === 'percent') {
      try {
        return { ok: true, shares: percent(amountPaise, percentages) };
      } catch (error) {
        return {
          ok: false,
          message:
            error instanceof Error && /total 100/.test(error.message)
              ? 'Percentages must total 100 %.'
              : 'The percentages could not be used. Check them and try again.'
        };
      }
    }
    if (mode === 'shares') {
      try {
        return { ok: true, shares: shares(amountPaise, shareWeights) };
      } catch {
        return { ok: false, message: 'At least one person needs a share above zero.' };
      }
    }
    if (mode === 'custom') {
      const entries = Object.values(amounts);
      if (entries.some((value) => !Number.isSafeInteger(value) || value < 0)) {
        return { ok: false, message: 'Enter an amount for each person, or leave it empty.' };
      }
      const sum = entries.reduce((total, value) => total + value, 0);
      if (sum !== amountPaise) {
        const delta = sum - amountPaise;
        return {
          ok: false,
          message:
            delta < 0
              ? `Short by ${formatPaise(-delta, currency)}`
              : `Over by ${formatPaise(delta, currency)}`
        };
      }
      try {
        return { ok: true, shares: custom(amountPaise, amounts) };
      } catch {
        return { ok: false, message: 'The amounts could not be used. Check them and try again.' };
      }
    }
    return { ok: false, message: 'Choose how to split this expense.' };
  } catch {
    return { ok: false, message: 'Choose at least one person to share this expense.' };
  }
}

/**
 * Plain text for a settle-up summary. It names the people and amounts, never the group code or
 * invite link, so it is safe to paste into a chat.
 */
export function settleUpSummaryText({ groupName, currency, transfers, names }) {
  const title = typeof groupName === 'string' && groupName.trim() ? groupName.trim() : 'Group';
  const code = currencyCode(currency);
  const labelFor = (id) => {
    if (names && typeof names.get === 'function') return names.get(id) || 'Someone';
    return names?.[id] || 'Someone';
  };
  const lines = [`Settle up — ${title}`];
  if (!Array.isArray(transfers) || transfers.length === 0) {
    lines.push('Everyone is settled.');
    return lines.join('\n');
  }
  for (const transfer of transfers) {
    lines.push(
      `${labelFor(transfer.from)} pays ${labelFor(transfer.to)} ${formatPaise(transfer.amountPaise, code)}`
    );
  }
  return lines.join('\n');
}
