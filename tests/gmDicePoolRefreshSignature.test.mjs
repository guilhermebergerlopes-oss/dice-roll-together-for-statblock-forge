import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildGmDicePoolRefreshSignature } from '../src/views/gmDicePoolRefreshSignature.ts';

const base = {
  sessionMode: 'host',
  isMobile: false,
  language: 'en',
  hostRunning: true,
  sessionId: 'session-1',
  forgeAvailable: true,
  trustedTemplates: [
    { templateId: 'template-b', fingerprint: 'fp-b', diceSetFingerprint: 'dice-b', diceSetAvailable: true },
    { templateId: 'template-a', fingerprint: 'fp-a', diceSetFingerprint: 'dice-a', diceSetAvailable: true },
  ],
};

test('GM dice-pool refresh signature ignores volatile host traffic and sorts trusted Templates', () => {
  const first = buildGmDicePoolRefreshSignature(base);
  const second = buildGmDicePoolRefreshSignature({ ...base, trustedTemplates: [...base.trustedTemplates].reverse() });
  assert.equal(first, second);
});

test('GM dice-pool refresh signature changes for session lifecycle, Forge, language, and trusted catalog changes', () => {
  const baseline = buildGmDicePoolRefreshSignature(base);
  assert.notEqual(buildGmDicePoolRefreshSignature({ ...base, hostRunning: false }), baseline);
  assert.notEqual(buildGmDicePoolRefreshSignature({ ...base, sessionId: 'session-2' }), baseline);
  assert.notEqual(buildGmDicePoolRefreshSignature({ ...base, forgeAvailable: false }), baseline);
  assert.notEqual(buildGmDicePoolRefreshSignature({ ...base, language: 'pt-BR' }), baseline);
  assert.notEqual(buildGmDicePoolRefreshSignature({
    ...base,
    trustedTemplates: [{ ...base.trustedTemplates[0], diceSetFingerprint: 'updated-dice' }],
  }), baseline);
});

test('the GM dice-pool tab compares its semantic signature even for forced host events', async () => {
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /if \(this\.activeTab === 'dice-pool' && !this\.options\.isMobile && this\.sessionMode === 'host'\)[\s\S]*?buildGmDicePoolRefreshSignature\(/);
  assert.match(source, /const preserveGmDicePoolForm = this\.activeTab === 'dice-pool'[\s\S]*?if \(signature === this\.lastUiSignature && \(!force \|\| preserveGmDicePoolForm\)\) return;/);
});
