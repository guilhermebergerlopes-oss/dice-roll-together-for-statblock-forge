import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterVerificationProposal } from '../src/integration/statblock-forge/verifiedProfileAdapter.ts';
import { VerifiedCharacterProfileRegistry } from '../src/server/verification/verifiedCharacterProfiles.ts';
import {
  computeForgeTemplateExecutionFingerprint,
  computeForgeTemplateDiceSetFingerprint,
  computeForgeTemplateRestFingerprint,
} from '../src/integration/statblock-forge/templateContracts.ts';
import { createCharacterVerificationSourceProof } from '../src/security/characterVerificationChallenge.ts';

const characterAlias = '123e4567-e89b-42d3-a456-426614174000';
const fingerprint = 'a'.repeat(64);
const templateId = 'generic-rpg-sheet';
const formula = '1d20 + {strength} + {proficiency}';
const references = ['strength', 'proficiency'];
const diceSet = {
  id: 'builtin:d20', name: 'Default d20', builtIn: true, source: 'default-d20',
  dice: [{ count: 1, sides: 20 }], crit: 'natural',
};
const fields = [
  { key: 'strength', label: 'Strength', type: 'number' },
  { key: 'proficiency', label: 'Proficiency', type: 'number' },
  { key: 'attack', label: 'Attack', type: 'dice', diceFormula: formula },
];

function makeContract() {
  const contract = {
    version: 3,
    templateId,
    templateName: 'Generic RPG Sheet',
    fingerprint: '',
    diceSetId: null,
    diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(diceSet),
    diceSetAvailable: true,
    restFingerprint: '',
    headerHitPoints: null,
    fieldKeys: fields.map((field) => field.key),
    fields,
    diceFields: [{ fieldKey: 'attack', label: 'Attack', formula, references }],
    diceSet,
    recovery: [],
    layoutBlocks: [],
  };
  contract.fingerprint = computeForgeTemplateExecutionFingerprint({
    templateId, diceSetId: null, fieldKeys: contract.fieldKeys, fields: contract.fields,
    diceFields: contract.diceFields, recovery: [], layoutBlocks: [],
  });
  contract.restFingerprint = computeForgeTemplateRestFingerprint({
    templateId, fieldKeys: contract.fieldKeys, fields: contract.fields, recovery: [],
    layoutBlocks: [], headerHitPoints: null,
  });
  return contract;
}

function makeProfile(challenge, contract, referenceValues) {
  const core = {
    version: 3,
    characterId: characterAlias,
    characterName: 'Generic Hero',
    sourceRevision: 'revision-1',
    templateId: contract.templateId,
    templateFingerprint: contract.fingerprint,
    referenceValues,
  };
  return { ...core, sourceProof: createCharacterVerificationSourceProof(core, challenge) };
}

test('player approval proposal accepts partial local candidates and leaves unresolved references for the GM', async () => {
  const contract = makeContract();
  const api = {
    listCharacters: async () => [{ id: 'characters/hero.md', name: 'Generic Hero' }],
    readCharacter: async () => ({ revision: 'revision-1', templateId, templateFingerprint: contract.fingerprint }),
    getTemplateRollContract: async () => contract,
    collectDiceFieldReferenceCandidates: async (_characterId, fieldKey) => ({
      characterId: 'characters/hero.md', fieldKey, label: 'Attack', originalFormula: formula,
      references, referenceValues: { strength: 3 }, templateId, templateFingerprint: contract.fingerprint,
    }),
  };
  const now = Date.now();
  const challenge = { challengeId: '123e4567-e89b-42d3-a456-426614174001', nonce: 'b'.repeat(64), issuedAt: now, expiresAt: now + 60_000 };
  const proposal = await createCharacterVerificationProposal(api, 'characters/hero.md', characterAlias, challenge);
  assert.deepEqual(proposal.referenceValues, { strength: 3 });
  assert.equal(Object.hasOwn(proposal.referenceValues, 'proficiency'), false);
});

test('GM may receive partial candidates but cannot approve until every Template reference has an authoritative value', () => {
  const registry = new VerifiedCharacterProfileRegistry();
  const contract = makeContract();
  registry.syncTrustedTemplates([contract]);
  const ownerPlayerId = 'player-1';
  const now = Date.now();
  const challenge = registry.issueChallenge(ownerPlayerId, now);
  const proposal = makeProfile(challenge, contract, { strength: 3 });
  const pending = registry.propose(ownerPlayerId, 'Player', proposal);
  assert.deepEqual(pending.candidateValues, { strength: 3 });
  assert.throws(() => registry.approve(pending.proposalId, { strength: 3 }), /exactly one safe integer value for every Field/i);
  const approved = registry.approve(pending.proposalId, { strength: 3, proficiency: 2 });
  assert.deepEqual(approved.authoritativeValues, { strength: 3, proficiency: 2 });
});

test('partial candidates survive host persistence, while unrelated candidate keys are rejected', () => {
  const registry = new VerifiedCharacterProfileRegistry();
  const contract = makeContract();
  registry.syncTrustedTemplates([contract]);
  const ownerPlayerId = 'player-2';
  const now = Date.now();
  const challenge = registry.issueChallenge(ownerPlayerId, now);
  registry.propose(ownerPlayerId, 'Player', makeProfile(challenge, contract, { strength: 4 }));
  const state = registry.exportState();
  const restored = new VerifiedCharacterProfileRegistry();
  restored.restoreState(state);
  assert.equal(restored.listProposals().length, 1);
  assert.deepEqual(restored.listProposals()[0].candidateValues, { strength: 4 });

  const nextOwner = 'player-3';
  const nextChallenge = restored.issueChallenge(nextOwner, now);
  assert.throws(() => restored.propose(nextOwner, 'Player', makeProfile(nextChallenge, contract, { unrelated: 9 })), /unsupported or unrelated references/i);
});
