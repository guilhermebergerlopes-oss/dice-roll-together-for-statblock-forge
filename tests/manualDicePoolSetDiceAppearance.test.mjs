import test from 'node:test';
import assert from 'node:assert/strict';
import { applyManualDicePoolSetDiceAppearance, buildManualDicePoolFormula } from '../src/core/formula/dicePool.ts';
import { rollForgeFormula, rollForgeFormulaWithDiceSet } from '../src/core/formula/roller.ts';
import { LocalSessionServer } from '../src/server/localSessionServer.ts';
import {
  computeForgeTemplateDiceSetFingerprint,
  computeForgeTemplateExecutionFingerprint,
  computeForgeTemplateRestFingerprint,
} from '../src/integration/statblock-forge/templateContracts.ts';

const templateBase = {
  templateId: 'mobile-hope-fear-test',
  diceSetId: 'daggerheart-hope-fear-test',
  fieldKeys: [],
  fields: [],
  diceFields: [],
  recovery: [],
  layoutBlocks: [],
  headerHitPoints: null,
};
const diceSet = {
  id: 'daggerheart-hope-fear-test',
  name: 'Hope & Fear',
  builtIn: false,
  source: 'template',
  dice: [
    { count: 1, sides: 12, name: 'Hope', colour: '#e6c34a' },
    { count: 1, sides: 12, name: 'Fear', colour: '#8b5cf6' },
  ],
  crit: 'none',
};
const contract = {
  version: 3,
  ...templateBase,
  templateName: 'Daggerheart Character Sheet',
  diceSet,
  diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(diceSet),
  diceSetAvailable: true,
  restFingerprint: computeForgeTemplateRestFingerprint(templateBase),
  fingerprint: computeForgeTemplateExecutionFingerprint(templateBase),
};

test('manual pool splits same-sided Dice Set groups and preserves each name and colour', () => {
  const formula = buildManualDicePoolFormula({ 12: 2 }, 0, {}, diceSet.dice);
  assert.equal(formula, '1d12+1d12');
  const result = rollForgeFormulaWithDiceSet(formula, diceSet, () => 0);
  assert.deepEqual(result.rolls.map(({ name, colour }) => ({ name, colour })), [
    { name: 'Hope', colour: '#e6c34a' },
    { name: 'Fear', colour: '#8b5cf6' },
  ]);
});

test('manual pool Keep/Drop runs once across same-sided Hope and Fear while preserving their appearances', () => {
  const cases = [
    { mode: 'keep', end: 'highest', formula: '2d12kh1', dropped: [true, false], total: 12 },
    { mode: 'keep', end: 'lowest', formula: '2d12kl1', dropped: [false, true], total: 1 },
    { mode: 'drop', end: 'highest', formula: '2d12dh1', dropped: [false, true], total: 1 },
    { mode: 'drop', end: 'lowest', formula: '2d12dl1', dropped: [true, false], total: 12 },
  ];

  for (const scenario of cases) {
    const options = {
      targetDie: 12,
      keepDrop: { mode: scenario.mode, end: scenario.end, count: 1 },
    };
    const formula = buildManualDicePoolFormula({ 12: 2 }, 0, options, diceSet.dice);
    assert.equal(formula, scenario.formula, `${scenario.mode} ${scenario.end} must remain one combined Keep/Drop operation`);

    let dieIndex = 0;
    const raw = rollForgeFormula(formula, (max) => max === 12 ? ([0, 11][dieIndex++] ?? 0) : 0);
    const decorated = applyManualDicePoolSetDiceAppearance(raw, diceSet);
    assert.deepEqual(decorated.rolls.map(({ name, colour, dropped }) => ({ name, colour, dropped: Boolean(dropped) })), [
      { name: 'Hope', colour: '#e6c34a', dropped: scenario.dropped[0] },
      { name: 'Fear', colour: '#8b5cf6', dropped: scenario.dropped[1] },
    ]);
    assert.equal(decorated.total, scenario.total);
  }
});

test('manual pool keeps the GM Set Dice group order even when face sizes are not sorted', () => {
  const reversed = {
    ...diceSet,
    dice: [
      { count: 1, sides: 12, name: 'Hope' },
      { count: 1, sides: 6, name: 'Fear' },
    ],
  };
  assert.equal(buildManualDicePoolFormula({ 6: 1, 12: 1 }, 0, {}, reversed.dice), '1d12+1d6');
});

test('the GM custom-pool path uses trusted Set Dice groups when building the host roll', async () => {
  const server = new LocalSessionServer(() => undefined, null, async () => null);
  try {
    await server.start({ port: 0, bindAddress: '127.0.0.1' });
    await server.syncTrustedTemplateContracts([contract]);
    const entry = await server.rollManualDicePoolAsGM({
      requestId: 'gm-hope-fear-request',
      characterId: 'gm',
      characterName: 'GM',
      label: 'Hope and Fear',
      dicePool: { 12: 2 },
      options: { targetDie: 12, keepDrop: { mode: 'keep', end: 'highest', count: 1 } },
      templateId: contract.templateId,
      visibility: 'public',
    });
    assert.equal(entry.formula, '2d12kh1');
    assert.deepEqual(entry.result.rolls.map((die) => die.name), ['Hope', 'Fear']);
    assert.equal(entry.result.rolls.filter((die) => die.dropped).length, 1);
  } finally {
    await server.stop();
  }
});

test('Atlas-resolved custom pools receive per-die Set Dice identity after a combined Keep/Drop term', async () => {
  const atlasRequests = [];
  const atlasExecutor = async (request) => {
    atlasRequests.push(request);
    // Simulate the result returned by Atlas without any named die metadata.
    return rollForgeFormula(request.formula, (max) => max === 12 ? 0 : 0);
  };
  const server = new LocalSessionServer(() => undefined, null, atlasExecutor);
  try {
    await server.start({ port: 0, bindAddress: '127.0.0.1' });
    await server.syncTrustedTemplateContracts([contract]);
    const entry = await server.rollManualDicePoolAsGM({
      requestId: 'gm-atlas-hope-fear-keep-drop',
      characterId: 'gm',
      characterName: 'GM',
      label: 'Hope and Fear',
      dicePool: { 12: 2 },
      options: { targetDie: 12, keepDrop: { mode: 'keep', end: 'highest', count: 1 } },
      templateId: contract.templateId,
      visibility: 'public',
    });
    assert.equal(atlasRequests.length, 1);
    assert.equal(atlasRequests[0].formula, '2d12kh1');
    assert.deepEqual(entry.result.rolls.map((die) => die.name), ['Hope', 'Fear']);
    assert.deepEqual(entry.result.rolls.map((die) => die.colour), ['#e6c34a', '#8b5cf6']);
    assert.equal(entry.result.rolls.filter((die) => die.dropped).length, 1);
  } finally {
    await server.stop();
  }
});

test('the mobile player request path rebuilds its pool with the GM-authoritative Set Dice groups', async () => {
  const received = [];
  const peer = { sendJson: (message) => received.push(message) };
  const server = new LocalSessionServer(() => undefined, null, async () => null);
  try {
    await server.start({ port: 0, bindAddress: '127.0.0.1' });
    await server.syncTrustedTemplateContracts([contract]);
    server.players.set('player-1', {
      playerId: 'player-1', displayName: 'Mobile Player', online: true,
      connectedAt: Date.now(), lastSeenAt: Date.now(), tokenHash: '', peer,
      rollTimes: [], processedRollRequestIds: new Set(), restTimes: [],
    });
    await server.handleDicePoolRequest(peer, 'mobile-hope-fear-request', {
      characterId: 'mobile-character',
      characterName: 'Mobile Character',
      label: 'Hope and Fear',
      dicePool: { 12: 2 },
      modifier: 0,
      options: { targetDie: 12, keepDrop: { mode: 'keep', end: 'highest', count: 1 } },
      templateId: contract.templateId,
      templateFingerprint: contract.fingerprint,
      visibility: 'public',
    });

    const result = received.find((message) => message.type === 'roll.result')?.payload.entry;
    assert.ok(result, 'the host returns a roll result to the mobile player');
    assert.equal(result.formula, '2d12kh1');
    assert.deepEqual(result.result.rolls.map((die) => die.name), ['Hope', 'Fear']);
    assert.equal(result.result.rolls.filter((die) => die.dropped).length, 1);
  } finally {
    await server.stop();
  }
});


test('private Dice Field rolls restore Hope and Fear per die before the GM receives the result', async () => {
  const diceFieldBase = {
    ...templateBase,
    templateId: 'private-hope-fear-field-test',
    fieldKeys: ['hope_fear_roll'],
    fields: [{ key: 'hope_fear_roll', label: 'Hope and Fear', type: 'dice' }],
    diceFields: [{ fieldKey: 'hope_fear_roll', label: 'Hope and Fear', formula: '2d12', references: [] }],
  };
  const diceFieldContract = {
    version: 3,
    ...diceFieldBase,
    templateName: 'Daggerheart Character Sheet',
    diceSet,
    diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(diceSet),
    diceSetAvailable: true,
    restFingerprint: computeForgeTemplateRestFingerprint(diceFieldBase),
    fingerprint: computeForgeTemplateExecutionFingerprint(diceFieldBase),
  };
  const received = [];
  const peer = { sendJson: (message) => received.push(message) };
  let atlasCalls = 0;
  const server = new LocalSessionServer(() => undefined, null, async () => { atlasCalls += 1; return null; });
  try {
    await server.start({ port: 0, bindAddress: '127.0.0.1' });
    await server.syncTrustedTemplateContracts([diceFieldContract]);
    server.players.set('player-private-1', {
      playerId: 'player-private-1', displayName: 'Mobile Player', online: true,
      connectedAt: Date.now(), lastSeenAt: Date.now(), tokenHash: '', peer,
      rollTimes: [], processedRollRequestIds: new Set(), restTimes: [],
    });

    await server.handleVerifiedDiceFieldRoll(peer, 'private-hope-fear-field-roll', {
      characterId: '123e4567-e89b-42d3-a456-426614174000',
      characterName: 'Daggerheart Hero',
      fieldKey: 'hope_fear_roll',
      sourceRevision: 'rev-1',
      templateId: diceFieldContract.templateId,
      templateFingerprint: diceFieldContract.fingerprint,
      referenceValues: {},
      visibility: 'private',
    });

    const entry = received.find((message) => message.type === 'roll.result')?.payload.entry;
    assert.ok(entry, 'the private roll result must be returned to its requester and retained for the GM');
    assert.equal(atlasCalls, 0, 'private results must remain on the host-local roller');
    assert.deepEqual(entry.result.rolls.map((die) => ({ name: die.name, colour: die.colour })), [
      { name: 'Hope', colour: '#e6c34a' },
      { name: 'Fear', colour: '#8b5cf6' },
    ]);
  } finally {
    await server.stop();
  }
});


test('GM-only manual custom rolls keep Hope and Fear separate when the local host rolls', async () => {
  const server = new LocalSessionServer(() => undefined, null, async () => null);
  try {
    await server.start({ port: 0, bindAddress: '127.0.0.1' });
    await server.syncTrustedTemplateContracts([contract]);
    const entry = await server.rollManualDicePoolAsGM({
      requestId: 'gm-only-hope-fear-request',
      characterId: 'gm',
      characterName: 'GM',
      label: 'Private Hope and Fear',
      dicePool: { 12: 2 },
      modifier: 0,
      options: {},
      templateId: contract.templateId,
      visibility: 'gm-only',
    });
    assert.equal(entry.visibility, 'gm-only');
    assert.deepEqual(entry.result.rolls.map((die) => die.name), ['Hope', 'Fear']);
  } finally {
    await server.stop();
  }
});
