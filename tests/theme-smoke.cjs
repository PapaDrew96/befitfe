/* No browser or API required: exercise the standalone theme controller. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../assets/js/theme.js'), 'utf8');

function run(initial, systemDark, storageUnavailable = false) {
  const attrs = {};
  const storage = new Map(initial ? [['befit_theme', initial]] : []);
  const listeners = {}, windowListeners = {};
  let mediaListener;
  const controls = [{ value: '', matches: selector => selector === '[data-theme-select]' }];
  const meta = { content: '' };
  const media = { matches: systemDark, addEventListener: (name, fn) => { mediaListener = fn; } };
  const document = {
    documentElement: { setAttribute: (key, value) => { attrs[key] = value; } },
    querySelector: () => meta,
    querySelectorAll: () => controls,
    addEventListener: (event, fn) => { listeners[event] = fn; }
  };
  const window = {
    matchMedia: () => media,
    localStorage: {
      getItem: key => { if (storageUnavailable) throw new Error('unavailable'); return storage.get(key); },
      setItem: (key, value) => { if (storageUnavailable) throw new Error('unavailable'); storage.set(key, value); }
    },
    addEventListener: (event, fn) => { windowListeners[event] = fn; }
  };
  vm.runInNewContext(source, { window, document });
  return { attrs, controls, meta, storage, listeners, windowListeners, media, window, changeSystem: dark => { media.matches = dark; mediaListener(); } };
}

const app = run(undefined, true);
assert.equal(app.attrs['data-bs-theme'], 'light', 'Existing users start in light mode');
assert.equal(app.controls[0].value, 'light');
app.controls[0].value = 'dark';
app.listeners.change({ target: app.controls[0] });
assert.equal(app.attrs['data-bs-theme'], 'dark');
assert.equal(app.storage.get('befit_theme'), 'dark');
assert.equal(app.meta.content, '#15171b');
assert.equal(run('dark', false).attrs['data-bs-theme'], 'dark', 'Dark persists after reload');
app.changeSystem(false);
assert.equal(app.attrs['data-bs-theme'], 'dark', 'Explicit dark ignores system');
app.window.BefitTheme.setPreference('system');
assert.equal(app.attrs['data-bs-theme'], 'light');
app.changeSystem(true);
assert.equal(app.attrs['data-bs-theme'], 'dark');
assert.equal(app.attrs['data-theme-preference'], 'system');
app.controls.push({ value: '' });
app.window.BefitTheme.syncControls();
assert.equal(app.controls[1].value, 'system', 'Dynamically rendered profile control is synchronized');
app.storage.set('befit_theme', 'light');
app.windowListeners.storage({ key: 'befit_theme' });
assert.equal(app.attrs['data-bs-theme'], 'light', 'Cross-tab preference changes propagate');
assert.equal(app.controls[1].value, 'light');
assert.equal(run('invalid', true).attrs['data-bs-theme'], 'light');
const unavailable = run(undefined, true, true);
unavailable.window.BefitTheme.setPreference('dark');
assert.equal(unavailable.attrs['data-bs-theme'], 'dark', 'Session-only fallback if storage is blocked');
console.log('PASS: default, toggle, persistence, system changes, profile sync, cross-tab sync, invalid values, storage fallback.');
