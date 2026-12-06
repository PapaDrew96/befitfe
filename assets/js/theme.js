(function (window, document) {
  'use strict';

  var KEY = 'befit_theme';
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function normalize(value) {
    return value === 'dark' || value === 'system' ? value : 'light';
  }

  function read() {
    try { return normalize(window.localStorage.getItem(KEY)); }
    catch (error) { return 'light'; }
  }

  var preference = read();

  function syncControls() {
    document.querySelectorAll('[data-theme-select]').forEach(function (select) {
      select.value = preference;
    });
  }

  function apply() {
    var dark = preference === 'dark' || (preference === 'system' && media && media.matches);
    root.setAttribute('data-bs-theme', dark ? 'dark' : 'light');
    root.setAttribute('data-theme-preference', preference);
    var themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = dark ? '#15171b' : '#db5726';
    syncControls();
  }

  function setPreference(value) {
    preference = normalize(value);
    try { window.localStorage.setItem(KEY, preference); } catch (error) { /* Session-only fallback. */ }
    apply();
  }

  // Run synchronously in the head, before styles and first paint.
  apply();

  document.addEventListener('DOMContentLoaded', syncControls);
  document.addEventListener('change', function (event) {
    if (event.target.matches('[data-theme-select]')) setPreference(event.target.value);
  });

  if (media) {
    var systemChanged = function () { if (preference === 'system') apply(); };
    if (media.addEventListener) media.addEventListener('change', systemChanged);
    else if (media.addListener) media.addListener(systemChanged);
  }

  window.addEventListener('storage', function (event) {
    if (event.key === KEY || event.key === null) {
      preference = read();
      apply();
    }
  });

  window.BefitTheme = Object.freeze({
    getPreference: function () { return preference; },
    setPreference: setPreference,
    syncControls: syncControls
  });
})(window, document);
