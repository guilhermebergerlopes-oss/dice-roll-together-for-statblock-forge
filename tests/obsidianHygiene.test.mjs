import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const main = await readFile(new URL('../main.ts', import.meta.url), 'utf8');
const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

test('clipboard fallback uses an Obsidian DOM helper and a CSS class', () => {
  assert.match(main, /document\.body\.createEl\('textarea',\s*\{\s*cls:\s*'drt-clipboard-fallback'\s*\}\)/);
  assert.match(styles, /\.drt-clipboard-fallback\s*\{/);
  assert.doesNotMatch(main, /textarea\.style\.[\w$]+\s*=/);
});

test('plugin unload preserves workspace leaves', () => {
  const start = main.indexOf('override onunload(): void');
  assert.notEqual(start, -1);
  const end = main.indexOf('\n  }', start);
  const onunload = main.slice(start, end);
  assert.doesNotMatch(onunload, /detachLeavesOfType/);
});

test('settings section titles use Obsidian Setting headings', () => {
  for (const title of ['Dice Roll Together', 'Online sessions — guided setup', 'Advanced connection']) {
    assert.match(main, new RegExp(`new Setting\\(containerEl\\)\\.setName\\('${title.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}'\\)\\.setHeading\\(\\)`));
  }
  assert.doesNotMatch(main, /containerEl\.createEl\('h[1-6]'/);
});
