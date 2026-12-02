// Search queries (#128), shared by every search box. DOM-free.
//
// A query is words separated by spaces; every word must match, ignoring case. A plain word matches
// anywhere in the text ("0805" finds R_0805_2012Metric). A word with a wildcard, * (any run of
// characters) or ? (exactly one), matches a whole word of the text: "74HC*" finds 74HC595 but not
// SN74HC00, "R?" finds R1 but not R10, "*0805*" finds R_0805_2012Metric. "*" alone matches all.

/** The tip each search box shows. */
export const SEARCH_TIP = 'Words must all match; * matches any characters, ? one.';

/** Does this query word have a wildcard? */
export const hasWildcard = (word) => /[*?]/.test(word);

/** A wildcard word as a regular expression matching a whole word (case ignored). */
export function globRegex(word) {
  const body = String(word).split('').map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\/-]/g, '\\$&'))).join('');
  return new RegExp(`^${body}$`, 'i');
}

/** The query's words, lower case. */
export const queryWords = (query) => String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);

/**
 * A test for one query word against a text: a plain word anywhere in it, a wildcard word against
 * each of its words (split at spaces). `whole` (a list) instead tests the wildcard against those
 * strings, and plain words with `plain(text, word)` (default: contains).
 */
function wordTest(word, plain) {
  if (!hasWildcard(word)) return (text) => plain(text, word);
  const re = globRegex(word);
  return (text, tokens) => tokens.some((t) => re.test(t));
}

/**
 * A matcher for `query`: (text) -> true when every word matches. `plain(text, word)` decides what a
 * plain word needs (default: the text contains it). An empty query matches everything.
 */
export function searchMatcher(query, { plain = (text, w) => text.includes(w) } = {}) {
  const tests = queryWords(query).map((w) => wordTest(w, plain));
  if (!tests.length) return () => true;
  return (text) => {
    const t = String(text ?? '').toLowerCase(), tokens = t.split(/\s+/).filter(Boolean);
    return tests.every((f) => f(t, tokens));
  };
}

/** Does `text` match `query`? (A one-off; build a matcher for many texts.) */
export const matchesQuery = (text, query) => searchMatcher(query)(text);
