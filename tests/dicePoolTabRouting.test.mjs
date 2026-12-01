import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
const server = await readFile(new URL('../src/server/localSessionServer.ts', import.meta.url), 'utf8');

test('the dedicated dice-pool tab is available to connected players and an active desktop GM host', () => {
  assert.match(source, /const isConnectedPlayer = playerSnapshot\.state === 'connected' && playerSnapshot\.role === 'player';/);
  assert.match(source, /const isRunningGmHost = !this\.options\.isMobile && this\.sessionMode === 'host' && hostSnapshot\.running;/);
  assert.match(source, /const canBuildDicePool = isConnectedPlayer \|\| isRunningGmHost;/);
  assert.match(source, /\.\.\.\(canBuildDicePool \? \[\{ id: 'dice-pool' as const, label: t\('Build a dice pool', this\.language\) \}\] : \[\]\)/);
});

test('the dice-pool tab is guarded by the active role and remains separate from the Session view', () => {
  assert.match(source, /else if \(this\.activeTab === 'dice-pool'\) await this\.renderPlayerRollCard\(content, 'pool'\);/);
  assert.match(source, /if \(section === 'pool' && !isConnectedPlayer && !isGmHost\) return;/);
  assert.ok(source.includes("if (section === 'session') {"));
  assert.ok(source.includes("const card = makePanel(\n      t('Build a dice pool'"));
});

test('GM custom pools execute directly on the host; player pools continue through the player request channel', () => {
  assert.match(source, /if \(isGmHost\) \{\s*const rollEntry = await this\.options\.hostServer\.rollManualDicePoolAsGM\(/);
  assert.match(source, /const rollEntry = await this\.options\.playerClient\.requestDicePoolRollAndWait\(/);
  assert.match(source, /presentSharedRollResultInForge\(api, rollEntry\)/);
  assert.match(server, /async rollManualDicePoolAsGM\(/);
  assert.match(server, /presentation: 'custom-dice-pool'/);
});

test('the GM loads Set Dice from the host trusted Template catalog, not from the player channel', () => {
  assert.match(source, /isGmHost\s*\? this\.options\.hostServer\.getTrustedTemplateContracts\(\)\.find\([\s\S]*?\.diceSet/);
  assert.match(source, /: await this\.options\.playerClient\.requestTemplateDiceSet\(identity\.templateId\)/);
});

test('GM custom rolls offer only Public and GM Only visibility', () => {
  assert.match(source, /isGmHost\s*\? \[option\('gm-only', t\('GM only', this\.language\)\)\]/);
  assert.match(source, /if \(isGmHost && this\.rollVisibility === 'private'\) this\.rollVisibility = 'gm-only';/);
});
