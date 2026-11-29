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

test('Mobile DRT workspace reserves 320px of scrollable clearance below Obsidian bottom controls', async () => {
  const styles = await read('../styles.css');
  assert.match(styles, /--drt-mobile-bottom-clearance: 320px/);
  assert.match(styles, /padding: 12px 12px calc\(var\(--drt-mobile-bottom-clearance\) \+ env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(styles, /scroll-padding-bottom: calc\(var\(--drt-mobile-bottom-clearance\) \+ env\(safe-area-inset-bottom, 0px\)\)/);
});


test('character approval action has dedicated mobile scroll clearance', async () => {
  const styles = await read('../styles.css');
  const view = await read('../src/views/DiceTogetherView.ts');
  assert.match(view, /drt-submit-character-approval/);
  assert.match(styles, /\.drt-submit-character-approval \{ scroll-margin-bottom: 320px; \}/);
  assert.match(styles, /drt-submit-character-approval \{ margin-bottom: 12px; scroll-margin-bottom: calc\(320px \+ env\(safe-area-inset-bottom, 0px\)\); \}/);
});
