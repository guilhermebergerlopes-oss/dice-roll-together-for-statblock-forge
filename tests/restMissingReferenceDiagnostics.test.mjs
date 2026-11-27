import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RestTransactionCoordinator,
  InMemoryRestStateRepository,
  RestTransactionError,
} from '../src/rest/transaction.ts';
import { calculateForgeRest } from '../src/rest/engine.ts';

function makeSnapshot({ formula, referenceField, referenceFormulaConfigured = false, referenceValue = 2 } = {}) {
  const fields = [
    { key: 'hit_points', label: 'Hit Points', type: 'number', tracks: { counts: 'down', max: 'hp_max' } },
    { key: 'hp_max', label: 'HP Maximum', type: 'number' },
    { key: 'stress', label: 'Stress', type: 'number', tracks: { counts: 'up', max: 'stress_max' } },
    { key: 'stress_max', label: 'Stress Maximum', type: 'number' },
  ];
  if (referenceField) {
    fields.push({
      key: referenceField,
      label: referenceField,
      type: 'number',
      ...(referenceFormulaConfigured ? { numericFormulaConfigured: true } : {}),
    });
  }
  const button = {
    id: 'rest',
    name: 'Rest',
    rules: [
      { target: { kind: 'resource', field: 'hit_points' }, does: 'amount', formula },
      { target: { kind: 'resource', field: 'stress' }, does: 'amount', formula },
    ],
  };
  return {
    characterId: 'character-1',
    revision: 'revision-1',
    template: { fields, recovery: [button] },
    data: {
      hit_points: 2,
      hp_max: 6,
      stress: 3,
      stress_max: 6,
      ...(referenceField ? { [referenceField]: referenceValue } : {}),
    },
  };
}

test('Rest rejection names the exact missing formula reference for each affected Resource', async () => {
  const snapshot = makeSnapshot({ formula: '@missing_recovery_value' });
  const repository = new InMemoryRestStateRepository();
  repository.seed(snapshot);
  const coordinator = new RestTransactionCoordinator(repository);

  await assert.rejects(
    coordinator.execute({
      actorId: 'player-1',
      characterId: snapshot.characterId,
      buttonId: 'rest',
      idempotencyKey: 'rest-test-1',
    }),
    (error) => {
      assert.equal(error instanceof RestTransactionError, true);
      assert.match(error.message, /hit_points: missing-reference \(missing_recovery_value\)/);
      assert.match(error.message, /stress: missing-reference \(missing_recovery_value\)/);
      return true;
    },
  );
});

test('a known Number Field with an unresolved display formula is reported as an invalid value, not a missing Field', () => {
  const snapshot = makeSnapshot({
    formula: '@derived_value',
    referenceField: 'derived_value',
    referenceFormulaConfigured: true,
    referenceValue: 9,
  });
  const result = calculateForgeRest({
    template: snapshot.template,
    data: snapshot.data,
    button: snapshot.template.recovery[0],
    resolveNumericField: () => null,
  });

  assert.deepEqual(
    result.skipped.map(({ field, reason, reference }) => ({ field, reason, reference })),
    [
      { field: 'hit_points', reason: 'invalid-reference-value', reference: 'derived_value' },
      { field: 'stress', reason: 'invalid-reference-value', reference: 'derived_value' },
    ],
  );
});

test('a Number Field without a formula can use its stored numeric value when no resolver value is available', () => {
  const snapshot = makeSnapshot({
    formula: '@recovery_bonus',
    referenceField: 'recovery_bonus',
    referenceValue: 2,
  });
  const result = calculateForgeRest({
    template: snapshot.template,
    data: snapshot.data,
    button: snapshot.template.recovery[0],
    resolveNumericField: () => null,
  });

  assert.deepEqual(result.skipped, []);
  assert.deepEqual(
    result.resourceChanges.map(({ field, from, to }) => ({ field, from, to })),
    [
      { field: 'hit_points', from: 2, to: 4 },
      { field: 'stress', from: 3, to: 1 },
    ],
  );
});

test('Rest uses the displayed formula value supplied by Forge instead of a stale raw Tier input', () => {
  const snapshot = makeSnapshot({
    formula: '@tier',
    referenceField: 'tier',
    referenceFormulaConfigured: true,
    referenceValue: 10,
  });
  const result = calculateForgeRest({
    template: snapshot.template,
    data: snapshot.data,
    button: snapshot.template.recovery[0],
    resolveNumericField: (fieldKey) => fieldKey === 'tier' ? 1 : null,
  });

  assert.deepEqual(result.skipped, []);
  assert.deepEqual(
    result.resourceChanges.map(({ field, from, to }) => ({ field, from, to })),
    [
      { field: 'hit_points', from: 2, to: 3 },
      { field: 'stress', from: 3, to: 2 },
    ],
  );
});
