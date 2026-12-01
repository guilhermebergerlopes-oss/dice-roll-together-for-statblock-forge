import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePostRollRules } from '../src/core/formula/postRoll.ts';
import { isSharedRollLogEntry, RollLogStore } from '../src/roll-log/model.ts';
import { isPersistedHostStateV1 } from '../src/server/persistence.ts';
import {
  computeForgeTemplateDiceSetFingerprint,
  computeForgeTemplateExecutionFingerprint,
  computeForgeTemplateRestFingerprint,
  computeLegacyForgeTemplateExecutionFingerprint,
  isForgeTemplateRollContract,
  migrateLegacyForgeTemplateRollContract,
} from '../src/integration/statblock-forge/templateContracts.ts';

const die = (value) => ({ die: 'd10', value, max: 10 });
const rules = [
  {
    id: 'classify', type: 'critical-outcomes',
    criticalSuccessWhen: { operator: '=', value: 10 },
    successWhen: { operator: '>=', value: 7 },
    failureWhen: { operator: '<=', value: 3 },
    criticalFailureWhen: { operator: '=', value: 1 },
    criticalSuccessesPerDie: 2, successesPerDie: 1,
    failurePenaltyPerDie: 1, criticalFailurePenaltyPerDie: 2,
  },
  {
    id: 'convert', type: 'result-modifier', targetRuleId: 'classify',
    operation: 'convert-outcomes', fromOutcome: 'success', toOutcome: 'critical-success',
    count: 1, priority: 10,
  },
  { id: 'boost', type: 'result-modifier', targetRuleId: 'classify', operation: 'add', value: 2 },
];

function rollEntry(postRoll) {
  const rolls = [die(10), die(8), die(2), die(1)];
  return {
    eventId: 'event-1', requestId: 'request-1', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Character', label: 'Test Roll', formula: '4d10',
    result: { formula: '4d10', rolls, modifiers: 0, total: 21, ...(postRoll ? { postRoll } : {}) },
    visibility: 'public', createdAt: 1_700_000_000_000,
  };
}

function baseHostState(rollLog) {
  return {
    schemaVersion: 1,
    savedAt: 1_700_000_000_000,
    resumeAvailable: true,
    players: [{
      playerId: 'player-1', displayName: 'Player', connectedAt: 1_700_000_000_000,
      lastSeenAt: 1_700_000_000_000, tokenHash: 'a'.repeat(64), processedRollRequestIds: ['request-1'],
    }],
    rollLog,
    restAuthority: { version: 4, profiles: [], stateProposals: [], forOthersGrants: [], forOthersPending: [], pending: [], completed: [], log: [] },
  };
}

test('legacy shared Roll Log entries without Post-Roll metadata remain readable', () => {
  const entry = rollEntry(undefined);
  assert.equal(isSharedRollLogEntry(entry), true);
  const store = new RollLogStore();
  store.restore([entry]);
  assert.deepEqual(store.list(), [entry]);
  assert.equal(isPersistedHostStateV1(baseHostState([entry])), true);
});

test('Post-Roll classifications, protections, priorities and modifier audit survive host persistence', () => {
  const postRoll = evaluatePostRollRules([die(10), die(8), die(2), die(1)], rules);
  const entry = rollEntry(postRoll);
  assert.equal(postRoll.rules[0].dieTrace[1].baseOutcome, 'success');
  assert.equal(postRoll.rules[0].dieTrace[1].classificationPriority, 10);
  assert.equal(postRoll.rules[0].modifications.length, 2);
  assert.equal(isSharedRollLogEntry(entry), true);

  const serialized = JSON.parse(JSON.stringify(entry));
  const store = new RollLogStore();
  store.restore([serialized]);
  assert.deepEqual(store.list(), [serialized]);
  assert.equal(isPersistedHostStateV1(baseHostState([serialized])), true);
});

test('host persistence rejects corrupted Post-Roll modifier audit and priority metadata', () => {
  const postRoll = evaluatePostRollRules([die(10), die(8), die(2), die(1)], rules);
  const entry = rollEntry(postRoll);
  const badOperation = structuredClone(entry);
  badOperation.result.postRoll.rules[0].modifications[0].operation = 'execute-arbitrary-code';
  assert.equal(isSharedRollLogEntry(badOperation), false);
  const badPriority = structuredClone(entry);
  badPriority.result.postRoll.rules[0].dieTrace[1].classificationPriority = 1000;
  assert.equal(isSharedRollLogEntry(badPriority), false);
  assert.equal(isPersistedHostStateV1(baseHostState([badOperation])), false);
});

const diceSet = {
  id: 'custom-set-1', name: 'Custom Set', builtIn: false, source: 'template',
  dice: [{ count: 1, sides: 10, name: 'd10', colour: '#123456' }], crit: 'natural',
};
const fieldKeys = ['attack'];
const fields = [{ key: 'attack', label: 'Attack', type: 'dice', diceFormula: '4d10' }];
const diceFields = [{ fieldKey: 'attack', label: 'Attack', formula: '4d10', references: [], postRollRules: rules,
  postRollGroups: [{ id: 'high', name: 'High Dice', filter: { minValue: 8 } }] }];
const recovery = [];
const layoutBlocks = [];

function makeContract({ includePostRoll = true } = {}) {
  const contractDiceFields = includePostRoll ? structuredClone(diceFields) : [{ fieldKey: 'attack', label: 'Attack', formula: '4d10', references: [] }];
  const contract = {
    version: 3,
    templateId: 'template-compatibility',
    templateName: 'Compatibility Template',
    fingerprint: '',
    diceSetId: diceSet.id,
    diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(diceSet),
    diceSetAvailable: true,
    restFingerprint: '',
    headerHitPoints: null,
    fieldKeys,
    fields,
    diceFields: contractDiceFields,
    diceSet,
    recovery,
    layoutBlocks,
  };
  contract.fingerprint = computeForgeTemplateExecutionFingerprint({
    templateId: contract.templateId, diceSetId: contract.diceSetId,
    fieldKeys, fields, diceFields: contractDiceFields, recovery, layoutBlocks,
  });
  contract.restFingerprint = computeForgeTemplateRestFingerprint({
    templateId: contract.templateId, fieldKeys, fields, recovery, layoutBlocks, headerHitPoints: null,
  });
  return contract;
}

test('trusted Template contracts preserve advanced Post-Roll rules and bind them to the fingerprint', () => {
  const contract = makeContract();
  assert.equal(isForgeTemplateRollContract(contract), true);
  assert.deepEqual(contract.diceFields[0].postRollRules, rules);
  const tampered = structuredClone(contract);
  tampered.diceFields[0].postRollRules[1].toOutcome = 'failure';
  assert.equal(isForgeTemplateRollContract(tampered), false, 'a changed rule must not match the original GM fingerprint');
});

test('legacy v3 Template contracts without Post-Roll configuration remain compatible', () => {
  const legacy = makeContract({ includePostRoll: false });
  assert.equal('postRollRules' in legacy.diceFields[0], false);
  assert.equal('postRollGroups' in legacy.diceFields[0], false);
  assert.equal(isForgeTemplateRollContract(legacy), true);
});

test('legacy v2 host Template contracts migrate without inventing Post-Roll data', () => {
  const v2 = {
    version: 2,
    templateId: 'template-compatibility',
    templateName: 'Compatibility Template',
    fingerprint: '',
    restFingerprint: '',
    headerHitPoints: null,
    fieldKeys,
    fields,
    diceFields: [{ fieldKey: 'attack', label: 'Attack', formula: '4d10', references: [] }],
    diceSet,
    recovery,
    layoutBlocks,
  };
  v2.fingerprint = computeLegacyForgeTemplateExecutionFingerprint({
    templateId: v2.templateId, fieldKeys, fields, diceFields: v2.diceFields, diceSet, recovery, layoutBlocks,
  });
  v2.restFingerprint = computeForgeTemplateRestFingerprint({
    templateId: v2.templateId, fieldKeys, fields, recovery, layoutBlocks, headerHitPoints: null,
  });
  const migrated = migrateLegacyForgeTemplateRollContract(v2);
  assert.ok(migrated);
  assert.equal(migrated.version, 3);
  assert.equal(isForgeTemplateRollContract(migrated), true);
  assert.equal('postRollRules' in migrated.diceFields[0], false);
});
