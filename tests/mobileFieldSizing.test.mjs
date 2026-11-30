import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');

test('Mobile workspace disables WebView text inflation and normalizes the rem base', () => {
  assert.match(view, /root\.classList\.toggle\('is-mobile', this\.options\.isMobile\)/);
  assert.match(css, /\.drt-workspace\.is-mobile\s*\{[^}]*font-size:\s*16px;[^}]*-webkit-text-size-adjust:\s*none;[^}]*text-size-adjust:\s*none;/);
});

test('Mobile bottom clearance applies to every DRT tab and viewport orientation', () => {
  const mobileRoot = css.match(/\.drt-workspace\.is-mobile\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(mobileRoot, /--drt-mobile-bottom-clearance:\s*560px;/);
  assert.match(mobileRoot, /padding-bottom:\s*12px\s*!important;/);
  assert.match(mobileRoot, /scroll-padding-bottom:\s*calc\(var\(--drt-mobile-bottom-clearance\)\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\);/);
  assert.match(css, /\.drt-workspace\.is-mobile \.drt-submit-character-approval,[\s\S]*?\.drt-workspace\.is-mobile \.drt-roll-dice-submit\s*\{\s*scroll-margin-bottom:\s*calc\(var\(--drt-mobile-bottom-clearance\)/);
  assert.match(css, /\.drt-workspace\.is-mobile \.drt-content::after\s*\{[\s\S]*?height:\s*calc\(var\(--drt-mobile-bottom-clearance\)/);
});

test('Mobile controls keep Desktop CSS metrics on all mobile screen widths', () => {
  assert.match(css, /\.drt-workspace\.is-mobile \.drt-input,[\s\S]*?\.drt-workspace\.is-mobile \.drt-select\s*\{[^}]*width:\s*100%;[^}]*height:\s*37px;[^}]*min-height:\s*37px;[^}]*padding:\s*8px 10px;[^}]*font-size:\s*14\.4px;[^}]*line-height:\s*19px;/);
  assert.match(css, /\.drt-workspace\.is-mobile input\.drt-input\[type="number"\]\s*\{\s*max-width:\s*220px;/);
  assert.match(css, /\.drt-workspace\.is-mobile textarea\.drt-input\s*\{[^}]*min-height:\s*76px;[^}]*font-size:\s*12\.8px;[^}]*line-height:\s*18\.56px;/);
  assert.match(css, /\.drt-workspace\.is-mobile \.drt-field-label\s*\{[^}]*font-size:\s*12\.8px;[^}]*line-height:\s*16px;/);
});
