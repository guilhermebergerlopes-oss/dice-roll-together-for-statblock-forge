import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { VerifiedCharacterProfileRegistry } from '../src/server/verification/verifiedCharacterProfiles.ts';
import {
  computeForgeTemplateExecutionFingerprint,
  computeForgeTemplateDiceSetFingerprint,
  computeForgeTemplateRestFingerprint,
} from '../src/integration/statblock-forge/templateContracts.ts';

const templateBase = {
  templateId: 'daggerheart-character-sheet-uk7yht',
  fieldKeys: ['level'],
  fields: [{ key: 'level', label: 'Level', type: 'number' }],
  diceSetId: 'trusted-catalog-test',
  diceFields: [],
  recovery: [],
  layoutBlocks: [],
  headerHitPoints: null,
};
const diceSet = {
  id: 'trusted-catalog-test',
  name: 'Test Set',
  builtIn: false,
  source: 'template',
  dice: [{ count: 1, sides: 20 }],
  crit: 'natural',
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

function proposalInput() {
  return {
    version: 3,
    characterId: '123e4567-e89b-42d3-a456-426614174000',
    characterName: 'Test Character',
    sourceRevision: 'revision-1',
    templateId: contract.templateId,
    templateFingerprint: contract.fingerprint,
    referenceValues: {},
    sourceProof: {
      challengeId: 'challenge-1',
      nonce: 'a'.repeat(64),
      issuedAt: Date.now(),
      digest: 'b'.repeat(64),
    },
  };
}

test('missing-template rejection explains that installed Templates must also be in the active trusted session catalog', () => {
  const registry = new VerifiedCharacterProfileRegistry();
  assert.throws(
    () => registry.propose('player-one', 'Player One', proposalInput()),
    /not in the GM's active trusted session catalog.*may be installed but not selected.*apply the catalog/,
  );
});

test('refreshing the trusted Template catalog adds the exact Template ID used by a player character', () => {
  const registry = new VerifiedCharacterProfileRegistry();
  const result = registry.syncTrustedTemplates([contract]);
  assert.deepEqual(result, { added: 1, updated: 0, removed: 0, revokedProfiles: 0 });
  assert.equal(registry.getTrustedTemplate(templateBase.templateId)?.fingerprint, contract.fingerprint);
  assert.equal(registry.getTrustedTemplate('another-template-id'), null);
});

test('refreshing only the GM Dice Set JSON updates the authoritative set without changing the Template fingerprint', () => {
  const registry = new VerifiedCharacterProfileRegistry();
  registry.syncTrustedTemplates([contract]);
  const revisedSet = { ...diceSet, dice: [{ count: 2, sides: 10 }] };
  const revisedContract = {
    ...contract,
    diceSet: revisedSet,
    diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(revisedSet),
    fingerprint: computeForgeTemplateExecutionFingerprint({ ...templateBase, diceSetId: 'trusted-catalog-test' }),
  };
  const result = registry.syncTrustedTemplates([revisedContract]);
  assert.deepEqual(result, { added: 0, updated: 1, removed: 0, revokedProfiles: 0 });
  assert.equal(registry.getTrustedTemplate(templateBase.templateId)?.diceSet.dice[0].sides, 10,
    'future rolls use the GM-updated Dice Set payload');
  assert.equal(registry.getTrustedTemplate(templateBase.templateId)?.fingerprint, contract.fingerprint,
    'the Template identity remains unchanged');
});

test('refreshing a catalog with an unchanged Template preserves the trusted contract', () => {
  const registry = new VerifiedCharacterProfileRegistry();
  registry.syncTrustedTemplates([contract]);
  const result = registry.syncTrustedTemplates([structuredClone(contract)]);
  assert.deepEqual(result, { added: 0, updated: 0, removed: 0, revokedProfiles: 0 });
  assert.equal(registry.listTrustedTemplates().length, 1);
});

const viewSource = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');

test('active GM session exposes live Template selection and applies it to the trusted host catalog', () => {
  assert.match(viewSource, /root\.append\(this\.renderTemplateSelection\(true\)\)/);
  assert.match(viewSource, /this\.options\.syncTrustedTemplates\(selectedTemplateIds\)/);
  assert.match(viewSource, /Apply & refresh trusted Templates/);
  assert.match(viewSource, /Refresh Template list/);
  assert.match(viewSource, /Reset to active trusted list/);
});
