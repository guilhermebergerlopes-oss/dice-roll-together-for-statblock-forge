import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeForgeTemplateExecutionFingerprint,
  computeForgeTemplateDiceSetFingerprint,
  computeForgeTemplateRestFingerprint,
  computeLegacyForgeTemplateExecutionFingerprint,
  migrateLegacyForgeTemplateRollContract,
  isForgeTemplateRollContract,
} from '../src/integration/statblock-forge/templateContracts.ts';
import { createRemoteRestProfile, createTrustedRestTemplateProjection, isRemoteRestProfile } from '../src/rest/remoteProfile.ts';
import { RestSessionAuthority, RestStateApprovalRequiredError } from '../src/server/rest/restSessionAuthority.ts';

const base = {
  templateId: 'template-rest-test',
  fieldKeys: ['hp'],
  fields: [{ key: 'hp', label: 'HP', type: 'number', meaning: 'hit-points' }],
  diceFields: [],
  recovery: [],
  layoutBlocks: [],
  headerHitPoints: null,
};

function diceSet(id, sides) {
  return {
    id,
    name: `d${sides}`,
    builtIn: id === 'builtin:d20',
    source: 'template',
    dice: [{ count: 1, sides }],
    crit: 'natural',
  };
}

function contractFor(set, diceSetId = set.id) {
  return {
    version: 3,
    ...base,
    templateName: 'Rest Test',
    diceSetId,
    diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(set),
    diceSetAvailable: true,
    restFingerprint: computeForgeTemplateRestFingerprint(base),
    diceSet: set,
    fingerprint: computeForgeTemplateExecutionFingerprint({ ...base, diceSetId }),
  };
}

test('Template fingerprint is identical when only the local custom Dice Set JSON differs', () => {
  const firstSet = diceSet('shared-dice-set-id', 20);
  const secondSet = { ...diceSet('shared-dice-set-id', 12), name: 'Player local variant' };
  const first = contractFor(firstSet, 'shared-dice-set-id');
  const second = contractFor(secondSet, 'shared-dice-set-id');

  assert.equal(first.fingerprint, second.fingerprint, 'copied .forgetemplate files match even when player Set Dice JSON is absent or different');
  assert.notEqual(first.diceSetFingerprint, second.diceSetFingerprint, 'the host still tracks the integrity of its own authoritative Set Dice payload');
  assert.equal(first.restFingerprint, second.restFingerprint, 'Rest should depend on Template fields/rules, not the dice roller setup');
  assert.equal(isForgeTemplateRollContract(first), true);
  assert.equal(isForgeTemplateRollContract(second), true);
});

test('Template fingerprint changes when the selected Dice Set ID in the .forgetemplate changes', () => {
  const first = contractFor(diceSet('set-one', 20), 'set-one');
  const second = contractFor(diceSet('set-two', 20), 'set-two');
  assert.notEqual(first.fingerprint, second.fingerprint, 'a different diceSetId means a different Template definition');
  assert.equal(isForgeTemplateRollContract(first), true);
  assert.equal(isForgeTemplateRollContract(second), true);
});

test('a player-local placeholder Dice Set is valid for Template identity but never valid for GM catalog selection', async () => {
  const source = await import('../src/integration/statblock-forge/templateContracts.ts');
  const placeholder = diceSet('custom-set-id', 20);
  const localOnly = { ...contractFor(placeholder, 'custom-set-id'), diceSetAvailable: false };
  assert.equal(isForgeTemplateRollContract(localOnly), true, 'the player can fingerprint the copied Template without local Set Dice JSON');
  const { diagnoseForgeTemplateRollContract } = source;
  assert.ok(diagnoseForgeTemplateRollContract(localOnly).some((issue) => /GM does not have a locally resolved Dice Set/.test(issue)),
    'the GM catalog loader still rejects a placeholder without the real GM Set Dice');
});


test('legacy GM Template contracts migrate their old full Set Dice fingerprint without losing the trusted GM Set', async () => {
  const set = diceSet('legacy-custom-set', 12);
  const legacy = {
    version: 2,
    templateId: base.templateId,
    templateName: 'Rest Test',
    fingerprint: computeLegacyForgeTemplateExecutionFingerprint({
      templateId: base.templateId,
      fieldKeys: base.fieldKeys,
      fields: base.fields,
      diceFields: base.diceFields,
      diceSet: set,
      recovery: base.recovery,
      layoutBlocks: base.layoutBlocks,
    }),
    restFingerprint: computeForgeTemplateRestFingerprint(base),
    headerHitPoints: base.headerHitPoints,
    fieldKeys: base.fieldKeys,
    fields: base.fields,
    diceFields: base.diceFields,
    diceSet: set,
    recovery: base.recovery,
    layoutBlocks: base.layoutBlocks,
  };

  assert.equal(isForgeTemplateRollContract(legacy), false, 'the old contract is not treated as the new format');
  const migrated = migrateLegacyForgeTemplateRollContract(legacy);
  assert.ok(migrated);
  assert.equal(migrated.diceSetAvailable, true);
  assert.equal(migrated.diceSetId, 'legacy-custom-set');
  assert.equal(migrated.diceSetFingerprint, computeForgeTemplateDiceSetFingerprint(set));
  assert.equal(migrated.fingerprint, computeForgeTemplateExecutionFingerprint({ ...base, diceSetId: 'legacy-custom-set' }));
  assert.equal(isForgeTemplateRollContract(migrated), true);

  const { VerifiedCharacterProfileRegistry } = await import('../src/server/verification/verifiedCharacterProfiles.ts');
  const legacyApproval = {
    profileId: 'approved-profile-legacy', ownerPlayerId: 'player-one', playerName: 'Player One',
    characterId: '123e4567-e89b-42d3-a456-426614174000', characterName: 'Test Character', sourceRevision: 'revision-1',
    templateId: base.templateId, templateName: 'Rest Test',
    templateFingerprint: legacy.fingerprint,
    fieldKeys: base.fieldKeys, fields: [], authoritativeValues: {}, sourceEvidence: null,
    verificationMode: 'template-match-gm-values', approvedAt: Date.now(),
  };
  const registry = new VerifiedCharacterProfileRegistry();
  registry.restoreState({ version: 6, trustedTemplates: [legacy], proposals: [], approved: [legacyApproval] });
  assert.equal(registry.getTrustedTemplate(base.templateId)?.fingerprint, migrated.fingerprint,
    'persisted GM catalogs from the previous fingerprint format migrate safely');
  assert.equal(registry.getApproved('player-one', '123e4567-e89b-42d3-a456-426614174000')?.templateFingerprint, migrated.fingerprint,
    'previously approved characters remain approved after the fingerprint migration');
});

test('Rest fingerprint changes when a Rest-relevant Field or rule changes', () => {
  const first = contractFor(diceSet('set-one', 20));
  const changed = {
    ...base,
    fields: [{ key: 'hp', label: 'Health', type: 'number', meaning: 'hit-points' }],
  };
  const changedContract = {
    ...first,
    fields: changed.fields,
    restFingerprint: computeForgeTemplateRestFingerprint(changed),
    diceSetId: first.diceSetId,
    diceSetFingerprint: first.diceSetFingerprint,
    diceSetAvailable: true,
    fingerprint: computeForgeTemplateExecutionFingerprint({ ...changed, diceFields: [], diceSetId: first.diceSetId }),
  };

  assert.notEqual(first.restFingerprint, changedContract.restFingerprint);
  assert.equal(isForgeTemplateRollContract(changedContract), true);
});

test('new remote Rest profiles carry both full execution and Rest-only fingerprints', () => {
  const templateRestFingerprint = computeForgeTemplateRestFingerprint(base);
  const snapshot = {
    characterId: 'opaque-character-id',
    revision: 'revision-1',
    templateId: base.templateId,
    templateFingerprint: 'a'.repeat(64),
    templateRestFingerprint,
    template: { fields: [], recovery: [], layout: { blocks: [] } },
    data: {},
  };

  const profile = createRemoteRestProfile(snapshot, 'Test Character', {});
  assert.equal(profile.templateFingerprint, snapshot.templateFingerprint);
  assert.equal(profile.restFingerprint, templateRestFingerprint);
  assert.equal(isRemoteRestProfile(profile), true);
});


test('GM catalog refresh keeps an approved Rest profile when only the Dice Set execution identity changes', () => {
  const restFingerprint = computeForgeTemplateRestFingerprint(base);
  const snapshot = {
    characterId: 'opaque-character-id',
    revision: 'revision-1',
    templateId: base.templateId,
    templateFingerprint: 'b'.repeat(64),
    templateRestFingerprint: restFingerprint,
    template: { fields: [], recovery: [], layout: { blocks: [] } },
    data: {},
  };
  const profile = createRemoteRestProfile(snapshot, 'Test Character', {});
  const authority = new RestSessionAuthority();
  let proposalId;
  try {
    authority.syncProfile('player-one', profile);
  } catch (error) {
    assert.equal(error instanceof RestStateApprovalRequiredError, true);
    proposalId = error.proposalId;
  }
  assert.equal(typeof proposalId, 'string');
  authority.approveStateProposal(proposalId);

  const removed = authority.pruneProfilesAgainstTemplates(
    new Map([[base.templateId, restFingerprint]]),
    new Map([[base.templateId, 'c'.repeat(64)]])
  );
  assert.equal(removed, 0);
  assert.equal(authority.getCharacterDirectory().length, 1);
});


test('GM Rest-profile sanitization keeps only the minimal Rest projection under the 8 KB limit', () => {
  const oversizedUiMetadata = 'x'.repeat(20_000);
  const fields = [
    { key: 'hp', label: 'HP', type: 'number', meaning: 'hit-points', tracks: { counts: 'down', max: 'maxHp', style: oversizedUiMetadata }, appearance: oversizedUiMetadata },
    { key: 'maxHp', label: 'HP Maximum', type: 'number', appearance: oversizedUiMetadata },
    { key: 'spellUses', label: 'Spell Uses', type: 'counters', counterRows: [{ name: 'Spell', max: 3, regain: '{strength}', appearance: oversizedUiMetadata }], appearance: oversizedUiMetadata },
    { key: 'strength', label: 'Strength', type: 'number', appearance: oversizedUiMetadata },
    { key: 'notes', label: 'Notes', type: 'text', appearance: oversizedUiMetadata },
  ];
  const recovery = [{
    id: 'short-rest',
    name: 'Short Rest',
    rules: [
      { target: { kind: 'resource', field: 'hp' }, does: 'full' },
      { target: { kind: 'counters', field: 'spellUses', rows: 'all' }, does: 'full' },
    ],
  }];
  const layoutBlocks = [{
    type: 'column',
    appearance: oversizedUiMetadata,
    blocks: [
      { type: 'track', field: 'hp', counts: 'down', resource: true, appearance: oversizedUiMetadata },
      { type: 'field', field: 'notes', appearance: oversizedUiMetadata },
    ],
  }];
  const projection = createTrustedRestTemplateProjection({
    fields,
    recovery,
    layoutBlocks,
    headerHitPoints: { counts: 'down', resource: true, appearance: oversizedUiMetadata },
  });

  assert.deepEqual(projection.fields.map((field) => field.key), ['hp', 'maxHp', 'spellUses', 'strength']);
  assert.deepEqual(projection.fields[0].tracks, { counts: 'down', max: 'maxHp' });
  assert.deepEqual(projection.fields[2].counterRows, [{ name: 'Spell', max: 3, regain: '{strength}' }]);
  assert.deepEqual(projection.layoutBlocks, [{ blocks: [{ type: 'track', field: 'hp', counts: 'down', resource: true }] }]);
  assert.deepEqual(projection.headerHitPoints, { counts: 'down', resource: true });

  const restFingerprint = computeForgeTemplateRestFingerprint({
    templateId: 'large-ui-template',
    fieldKeys: fields.map((field) => field.key),
    fields, recovery, layoutBlocks, headerHitPoints: { counts: 'down', resource: true, appearance: oversizedUiMetadata },
  });
  const snapshot = {
    characterId: 'opaque-character-id',
    revision: 'revision-large-template',
    templateId: 'large-ui-template',
    templateFingerprint: 'd'.repeat(64),
    templateRestFingerprint: restFingerprint,
    template: { fields, recovery, layout: { blocks: layoutBlocks }, header: { hitPoints: { counts: 'down', resource: true, appearance: oversizedUiMetadata } } },
    data: { hp: 2, maxHp: 5, spellUses: [{ name: 'Spell', max: 3, used: 1 }], strength: 2, notes: 'private text', __forgeResourceValues: { hp: 2 } },
  };
  const incoming = createRemoteRestProfile(snapshot, 'Player Character', { hp: 2, maxHp: 5, strength: 2 });
  const simulatedHostSanitized = {
    ...structuredClone(incoming),
    snapshot: {
      ...structuredClone(incoming.snapshot),
      template: {
        ...structuredClone(incoming.snapshot.template),
        fields: projection.fields,
        recovery: projection.recovery,
        layout: { blocks: projection.layoutBlocks },
        header: { hitPoints: projection.headerHitPoints },
      },
    },
  };
  assert.equal(isRemoteRestProfile(incoming), true);
  assert.equal(isRemoteRestProfile(simulatedHostSanitized), true);
  assert.ok(new TextEncoder().encode(JSON.stringify(simulatedHostSanitized)).length < 8 * 1024);
  assert.equal(Object.hasOwn(incoming.snapshot.data, 'notes'), false, 'unrelated character data must remain private');
});

test('Rest selector identities include only GM-approved profiles and require renewed approval after campaign re-entry', () => {
  const restFingerprint = computeForgeTemplateRestFingerprint(base);
  const makeProfile = (characterId) => createRemoteRestProfile({
    characterId,
    revision: `revision-${characterId}`,
    templateId: base.templateId,
    templateFingerprint: 'd'.repeat(64),
    templateRestFingerprint: restFingerprint,
    template: { fields: [], recovery: [], layout: { blocks: [] } },
    data: {},
  }, 'Campaign Character', {});
  const authority = new RestSessionAuthority();
  const primary = makeProfile('opaque-character-id');
  let proposal;
  try { authority.syncProfile('campaign-player', primary); }
  catch (error) { assert.equal(error instanceof RestStateApprovalRequiredError, true); proposal = error.proposalId; }
  assert.deepEqual(authority.getApprovedCharacterIds('campaign-player'), []);
  authority.approveStateProposal(proposal);
  assert.deepEqual(authority.getApprovedCharacterIds('campaign-player'), ['opaque-character-id']);

  authority.requireFreshApprovalForPlayer('campaign-player');
  assert.deepEqual(authority.getApprovedCharacterIds('campaign-player'), []);
  assert.equal(authority.getCharacterDirectory()[0].stateApproved, false);
  assert.throws(() => authority.syncProfile('campaign-player', primary), (error) => error instanceof RestStateApprovalRequiredError);
});

test('GM Template execution contract preserves and validates Post-Roll Rules', () => {
  const set = { id: 'gm-set', name: 'GM Set', builtIn: false, source: 'template', dice: [{ count: 1, sides: 10 }], crit: 'none' };
  const diceFields = [{
    fieldKey: 'pool', label: 'Pool', formula: '2d10', references: [],
    postRollRules: [{ id: 'double-tens', type: 'matching-sets', matchSize: 2, face: 10, successesPerSet: 4 }],
  }];
  const execution = { ...base, diceFields, diceSetId: set.id };
  const valid = {
    version: 3, ...base, diceFields, templateName: 'Post-Roll Test', diceSetId: set.id,
    diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(set), diceSetAvailable: true,
    restFingerprint: computeForgeTemplateRestFingerprint(base), diceSet: set,
    fingerprint: computeForgeTemplateExecutionFingerprint(execution),
  };
  assert.equal(isForgeTemplateRollContract(valid), true);
  const changedRules = structuredClone(valid);
  changedRules.diceFields[0].postRollRules[0].successesPerSet = 5;
  assert.notEqual(
    computeForgeTemplateExecutionFingerprint({ ...execution, diceFields: changedRules.diceFields }),
    valid.fingerprint,
    'changing a GM-configured post-roll rule changes the trusted Template execution fingerprint',
  );
  assert.equal(isForgeTemplateRollContract(changedRules), false, 'a changed rule cannot reuse the old GM fingerprint');
  const invalid = structuredClone(valid);
  invalid.diceFields[0].postRollRules[0].matchSize = 1;
  invalid.fingerprint = computeForgeTemplateExecutionFingerprint({ ...execution, diceFields: invalid.diceFields });
  assert.equal(isForgeTemplateRollContract(invalid), false, 'invalid rule payloads cannot enter the trusted GM contract');
});


test('trusted Dice Field contract accepts formulas up to the shared 5,000-character ceiling', () => {
  const set = { id: 'long-formula-set', name: 'Long Formula', builtIn: false, source: 'template', dice: [{ count: 1, sides: 10 }], crit: 'none' };
  const longFormula = '1d10' + ' '.repeat(4996);
  const diceFields = [{ fieldKey: 'pool', label: 'Long Pool', formula: longFormula, references: [] }];
  const execution = { ...base, diceSetId: set.id, diceFields };
  const valid = {
    version: 3, ...base, diceFields, templateName: 'Long Formula', diceSetId: set.id,
    diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(set), diceSetAvailable: true,
    restFingerprint: computeForgeTemplateRestFingerprint(base), diceSet: set,
    fingerprint: computeForgeTemplateExecutionFingerprint(execution),
  };
  assert.equal(longFormula.length, 5000);
  assert.equal(isForgeTemplateRollContract(valid), true);
  const tooLong = structuredClone(valid);
  tooLong.diceFields[0].formula += ' ';
  tooLong.fingerprint = computeForgeTemplateExecutionFingerprint({ ...execution, diceFields: tooLong.diceFields });
  assert.equal(isForgeTemplateRollContract(tooLong), false);
});
