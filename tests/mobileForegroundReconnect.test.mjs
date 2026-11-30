import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Supabase mobile player transport reconnects after app foreground instead of closing the player protocol socket', async () => {
  const transport = await read('../src/cloud/supabaseRoomTransport.ts');
  assert.match(transport, /document\.addEventListener\('visibilitychange', this\.handleVisibilityChange\)/);
  assert.match(transport, /window\.addEventListener\('pageshow', this\.handleNetworkWake\)/);
  assert.match(transport, /window\.addEventListener\('blur', this\.handleWindowBlur\)/);
  assert.match(transport, /this\.forceRealtimeReconnect\(\)/);
  assert.match(transport, /Math\.min\(30_000, 1_000 \* \(2 \*\* Math\.min\(this\.reconnectAttempt, 5\)\)\)/);
  assert.match(transport, /await this\.openRealtimeConnection\(true\)/);
  assert.match(transport, /this\.client\.listRoomEvents\(this\.invite\)/);
  assert.doesNotMatch(transport, /socket\.close\(1011, 'Supabase Realtime disconnected/);
});

test('Mobile DRT reserves 560px after tab content so custom roll controls clear Obsidian bottom controls', async () => {
  const styles = await read('../styles.css');
  assert.match(styles, /--drt-mobile-bottom-clearance: 560px/);
  assert.match(styles, /padding-bottom: 12px !important/);
  assert.match(styles, /\.drt-workspace\.is-mobile \.drt-content::after/);
  assert.match(styles, /scroll-padding-bottom: calc\(var\(--drt-mobile-bottom-clearance\) \+ env\(safe-area-inset-bottom, 0px\)\)/);
});


test('character approval action has dedicated mobile scroll clearance', async () => {
  const styles = await read('../styles.css');
  const view = await read('../src/views/DiceTogetherView.ts');
  assert.match(view, /drt-submit-character-approval/);
  assert.match(styles, /\.drt-workspace\.is-mobile \.drt-submit-character-approval,[\s\S]*?\.drt-workspace\.is-mobile \.drt-roll-dice-submit \{ scroll-margin-bottom: calc\(var\(--drt-mobile-bottom-clearance\)/);
  assert.match(styles, /drt-submit-character-approval \{ margin-bottom: 12px; \}/);
});
