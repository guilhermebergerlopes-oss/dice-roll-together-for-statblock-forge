import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');

test('the dedicated dice-pool tab is available only to a connected player', () => {
  assert.match(source, /const isConnectedPlayer = playerSnapshot\.state === 'connected' && playerSnapshot\.role === 'player';/);
  assert.match(source, /\.\.\.\(isConnectedPlayer \? \[\{ id: 'dice-pool' as const, label: t\('Build a dice pool', this\.language\) \}\] : \[\]\)/);
});

test('the dice-pool tab renders the builder separately from the Session view', () => {
  assert.match(source, /else if \(this\.activeTab === 'dice-pool'\) await this\.renderPlayerRollCard\(content, 'pool'\);/);
  assert.match(source, /\(this\.activeTab === 'dice-pool' && !isConnectedPlayer\)\) this\.activeTab = 'session';/);
  assert.match(source, /if \(section === 'session'\) \{[\s\S]*?root\.append\(verificationCard\);[\s\S]*?root\.append\(approvedCard\);[\s\S]*?return;\s*\}\s*\n\s*const card = makePanel\(t\('Build a dice pool'/);
});
