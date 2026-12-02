/**
 * Splitter — paint the theme before the first frame.
 *
 * This runs as a classic script in <head>, before CSS, so the page never flashes the wrong
 * scheme. It only touches the document element and localStorage; if either is unavailable it
 * stays quiet and the CSS prefers-color-scheme fallback carries the page.
 */
(function () {
  var KEY = 'splitter:theme';
  var MODES = ['system', 'light', 'dark'];
  var LABELS = {
    system: 'Theme: system. Switch to light.',
    light: 'Theme: light. Switch to dark.',
    dark: 'Theme: dark. Switch to system.'
  };

  function read() {
    try {
      var value = localStorage.getItem(KEY);
      return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
    } catch (_error) {
      return 'system';
    }
  }

  function write(mode) {
    try {
      localStorage.setItem(KEY, mode);
    } catch (_error) {
      /* A private window may refuse storage; the in-memory choice still stands for this tab. */
    }
  }

  function apply(mode) {
    var root = document.documentElement;
    if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode);
    else root.removeAttribute('data-theme');
    var button = document.getElementById('theme-toggle');
    if (button) {
      button.setAttribute('aria-label', LABELS[mode]);
      button.setAttribute('data-theme-mode', mode);
      var text = button.querySelector('[data-theme-label]');
      if (text) text.textContent = mode;
    }
  }

  var mode = read();
  apply(mode);

  document.addEventListener('DOMContentLoaded', function () {
    apply(mode);
    var button = document.getElementById('theme-toggle');
    if (!button) return;
    button.addEventListener('click', function () {
      var current = read();
      var next = MODES[(MODES.indexOf(current) + 1) % MODES.length];
      mode = next;
      write(next);
      apply(next);
    });
  });
})();
