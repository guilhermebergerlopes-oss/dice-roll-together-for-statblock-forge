import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');

test('all Mobile tabs receive a bottom spacer after their actual content flow', () => {
  assert.match(css, /--drt-mobile-bottom-clearance:\s*560px/);
  assert.match(css, /\.drt-workspace\.is-mobile\s+\.drt-content::after\s*\{[^}]*display:\s*block;[^}]*grid-column:\s*1\s*\/\s*-1;[^}]*height:\s*calc\(var\(--drt-mobile-bottom-clearance\)\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)/);
  assert.match(css, /\.drt-workspace\.is-mobile\s+\.drt-roll-dice-submit\s*\{?[^}]*scroll-margin-bottom:/);
  assert.match(view, /'drt-button drt-button-primary drt-roll-dice-submit'/);
});

test('the connected Session tab still marks its Mobile state without changing Desktop', () => {
  assert.match(view, /root\.classList\.toggle\('is-session-connected',\s*this\.options\.isMobile\s*&&\s*this\.activeTab\s*===\s*'session'\s*&&\s*isConnectedPlayer\)/);
  assert.match(css, /\.drt-workspace\.is-mobile\s+\.drt-content::after/);
  assert.doesNotMatch(css, /\.drt-workspace\.is-session-connected\s*\{/);
});
