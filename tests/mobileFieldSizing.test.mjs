import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');

test('Mobile workspace disables WebView text inflation for stable field sizing', () => {
  assert.match(view, /root\.classList\.toggle\('is-mobile', this\.options\.isMobile\)/);
  assert.match(css, /\.drt-workspace\.is-mobile\s*\{[^}]*-webkit-text-size-adjust:\s*none;[^}]*text-size-adjust:\s*none;/);
});

test('Mobile DRT fields keep Desktop control metrics and fill the available panel width', () => {
  assert.match(css, /\.drt-workspace\.is-mobile \.drt-field > \.drt-input,[\s\S]*?input\.drt-input\[type="number"\],[\s\S]*?textarea\.drt-input\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*none;[^}]*min-height:\s*37px;[^}]*padding:\s*8px 10px;[^}]*font-size:\s*0\.9rem;/);
  assert.match(css, /\.drt-workspace\.is-mobile input\.drt-input\[type="number"\]\s*\{\s*max-width:\s*220px;/);
  assert.match(css, /\.drt-workspace\.is-mobile textarea\.drt-input\s*\{[^}]*min-height:\s*76px;[^}]*font-size:\s*0\.8rem;/);
});
