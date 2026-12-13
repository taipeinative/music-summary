const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
const ui = read('js/portal-ui.js');

// WCAG relative luminance and contrast for #rrggbb colors.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b = '#ffffff') => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const mixBlack = (hex, share) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * share).toString(16).padStart(2, '0')).join('')}`;

function themeRunner(preferences) {
  const classes = new Set();
  const properties = {};
  const context = vm.createContext({
    portalPreferences: preferences,
    document: { documentElement: { classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) }, style: { setProperty: (name, value) => { properties[name] = value; } } } },
    $: () => ({ classList: { toggle() {} } })
  });
  const colors = ui.slice(ui.indexOf('const portalColors'), ui.indexOf('\n', ui.indexOf('const portalColors')));
  const start = ui.indexOf('function portalTheme()');
  vm.runInContext(`${colors.replace('const ', 'var ')}\n${ui.slice(start, ui.indexOf('\n}\n', start) + 3)}`, context);
  return { run: () => vm.runInContext('portalTheme()', context), classes, properties, colors: vm.runInContext('portalColors', context) };
}

test('High contrast darkens every theme color to at least 7:1 and marks the page', () => {
  const preferences = { theme: 'orange', highContrast: false, pinned: false };
  const theme = themeRunner(preferences);
  theme.run();
  assert.equal(theme.properties['--primary'], '#b96516', 'Normal theme is unchanged');
  assert.ok(!theme.classes.has('high-contrast'));
  preferences.highContrast = true;
  theme.run();
  assert.ok(theme.classes.has('high-contrast'));
  assert.equal(theme.properties['--primary'], 'color-mix(in srgb, #b96516 65%, black)');
  assert.equal(theme.properties['--primary-dark'], theme.properties['--primary']);
  for (const [name, color] of Object.entries(theme.colors)) {
    assert.ok(contrast(mixBlack(color, 0.65)) >= 7, `${name} reaches 7:1 in high contrast`);
  }
  preferences.highContrast = 'yes';
  theme.run();
  assert.ok(!theme.classes.has('high-contrast'), 'Only true turns it on');
});

test('Settings offers High contrast, saved like the other switches', () => {
  assert.match(ui, /<\/div><\/div><label>High contrast<input id="portal-high-contrast" type="checkbox" \$\{portalPreferences\.highContrast \? 'checked' : ''\}><\/label><label>Keep navigation expanded/, 'Right after Theme color');
  assert.match(ui, /\[\['portal-high-contrast', 'highContrast'\], \['portal-pinned', 'pinned'\]/, 'Change saves the preference and reapplies the theme');
});

test('High contrast CSS: dark tokens, no light grey text left outside the --text-soft token, visible focus', () => {
  const portal = read('portal.css');
  const rule = portal.match(/html\.high-contrast \{([^}]*)\}/)[1];
  const token = (name) => rule.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))[1];
  assert.equal(token('text-main'), '#000000');
  for (const name of ['text-muted', 'text-soft']) assert.ok(contrast(token(name)) >= 7, `${name} reaches 7:1`);
  assert.ok(contrast(token('border')) >= 4.5, 'Borders stand out');
  assert.match(portal, /html\.high-contrast :focus-visible \{ outline: 3px solid #000000 !important;/);
  // Grey text under 7:1 must go through --text-soft (its normal color as the fallback), so high contrast can darken it.
  for (const file of ['styles.css', 'portal.css']) {
    const css = read(file);
    const loose = [...css.matchAll(/(?:^|[^-a-z])color:\s*(#[0-9a-f]{3,6})\b/gim)].map((m) => m[1].toLowerCase())
      .map((hex) => (hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex))
      .filter((hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return Math.max(r, g, b) - Math.min(r, g, b) < 40 && contrast(hex) < 7 && contrast(hex) > 1.2; });
    assert.deepEqual(loose, [], `${file}: grey text colors without the token`);
    assert.ok(css.includes('color: var(--text-soft, #'), `${file} uses the token`);
  }
});

test('High contrast status notices: dark text on their tints, matching borders, no hardcoded status colors left', () => {
  const portal = read('portal.css');
  const rules = [...portal.matchAll(/html\.high-contrast \{([^}]*)\}/g)].map((m) => m[1]).join(';');
  const token = (name) => rules.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))[1];
  const styles = read('styles.css');
  // Every tinted notice background the stylesheets use, with the status text drawn on it.
  const tints = { danger: ['#fff5f5'], success: ['#ebfbee'], warning: ['#fff9db', '#fff8e6', '#fdf0d5'] };
  for (const [status, backgrounds] of Object.entries(tints)) {
    for (const name of [status, `${status}-text`, `${status}-border`]) assert.equal(token(name), token(status), `${name} matches ${status}`);
    for (const background of backgrounds) {
      assert.ok(styles.includes(background) || portal.includes(background), `${background} is still a notice background`);
      assert.ok(contrast(token(status), background) >= 7, `${status} text reaches 7:1 on ${background}`);
    }
  }
  assert.ok(contrast('#ffffff', token('danger')) >= 7, 'White text on a danger fill');
  assert.match(portal, /html\.high-contrast \.preview-status \{ border: 1px solid currentColor; \}/, 'Status banners get a border');
  // Status text and border colors go through the tokens, with the normal color as the fallback.
  for (const css of [styles, portal]) {
    const bare = css.replace(/var\(--[a-z-]+, #[0-9a-f]{3,6}\)/gi, '');
    for (const hex of ['#8a5a00', '#8a5300', '#23835e', '#c4323f', '#ffc9c9', '#ffd6d6', '#ffec99', '#69db7c']) assert.ok(!bare.toLowerCase().includes(hex), `${hex} only as a token fallback`);
  }
  assert.ok(styles.includes('border: 1px solid var(--danger-border, #ffc9c9);'));
  assert.ok(styles.includes('color: var(--warning-text, #8a5a00);'));
});
