/**
 * Splitter — apply the chosen theme before the page settles on one.
 *
 * The design lane owns the visual tokens; this module only records the choice the page reads.
 * It must stay dependency-free and safe to run on a first visit, when storage may be blocked.
 */

const STORAGE_KEY = 'splitter-theme';

function chosenTheme() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    /* Storage can be denied; the system preference is still a good answer. */
  }
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

document.documentElement.dataset.theme = chosenTheme();
