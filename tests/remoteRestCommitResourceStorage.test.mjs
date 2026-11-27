import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRemoteRestCommit } from '../src/integration/statblock-forge/remoteRestCommit.ts';

function makeRequest({ fields, currentData, nextData, resourceChanges }) {
  const characterId = 'daggerheart-character-1';
  const idempotencyKey = 'rest-commit-1';
  const event = {
    id: idempotencyKey,
    type: 'rest.completed',
    characterId,
    actorId: 'gm-1',
    buttonId: 'short-rest',
    buttonName: 'Short Rest',
    picks: [],
    spends: {},
    counterChanges: [],
    resourceChanges,
    formulaRolls: [],
    skipped: [],
    createdAt: '2026-11-27T12:00:00.000Z',
  };
  const snapshot = {
    characterId,
    revision: 'revision-1',
    templateId: 'daggerheart-character-sheet-uk7yht',
    templateFingerprint: 'a'.repeat(64),
    templateRestFingerprint: 'b'.repeat(64),
    template: { fields, recovery: [], layout: { blocks: [] } },
    data: structuredClone(currentData),
  };
  const request = {
    idempotencyKey,
    characterId,
    expectedRevision: snapshot.revision,
    nextData: structuredClone(nextData),
    event,
  };
  return { snapshot, request };
}

function createApi(initialSnapshot) {
  let snapshot = structuredClone(initialSnapshot);
  let committedRequest = null;
  const refreshedCharacterIds = [];
  const api = {
    async readCharacter() { return structuredClone(snapshot); },
    async findRestReceipt() { return null; },
    async resolveRestNumericFields() { return {}; },
    async refreshCharacter(characterId) { refreshedCharacterIds.push(characterId); },
    async commitRest(request) {
      committedRequest = structuredClone(request);
      snapshot = {
        ...snapshot,
        revision: 'revision-2',
        data: structuredClone(request.nextData),
      };
      return {
        idempotencyKey: request.idempotencyKey,
        characterId: request.characterId,
        revision: snapshot.revision,
        event: structuredClone(request.event),
        committedAt: '2026-11-27T12:00:01.000Z',
      };
    },
  };
  return { api, getSnapshot: () => snapshot, getCommittedRequest: () => committedRequest, getRefreshedCharacterIds: () => refreshedCharacterIds };
}

test('remote Rest commit updates self-tracked HP and Stress through __forgeResourceValues, preserving Field maxima', async () => {
  const fields = [
    { key: 'level', label: 'Level', type: 'rating' },
    { key: 'hit_points', label: 'Hit Points', type: 'number', tracks: { counts: 'down' } },
    { key: 'stress', label: 'Stress', type: 'number', tracks: { counts: 'up' } },
  ];
  const currentData = {
    level: 1,
    hit_points: 6,
    stress: 6,
    __forgeResourceValues: { hit_points: 2, stress: 4 },
  };
  const nextData = {
    ...currentData,
    __forgeResourceValues: { hit_points: 4, stress: 3 },
  };
  const { snapshot, request } = makeRequest({
    fields,
    currentData,
    nextData,
    resourceChanges: [
      { field: 'hit_points', label: 'Hit Points', from: 2, to: 4, max: 6, direction: 'down' },
      { field: 'stress', label: 'Stress', from: 4, to: 3, max: 6, direction: 'up' },
    ],
  });
  const { api, getSnapshot, getCommittedRequest, getRefreshedCharacterIds } = createApi(snapshot);

  const result = await applyRemoteRestCommit(api, request, 'Daggerheart Character');

  assert.deepEqual(getSnapshot().data, nextData);
  assert.deepEqual(getCommittedRequest().nextData, nextData);
  assert.equal(getSnapshot().data.hit_points, 6, 'the top-level Field remains the maximum');
  assert.equal(getSnapshot().data.stress, 6, 'the top-level Field remains the maximum');
  assert.deepEqual(getSnapshot().data.__forgeResourceValues, { hit_points: 4, stress: 3 });
  assert.equal(result.receipt.revision, 'revision-2');
  assert.deepEqual(getRefreshedCharacterIds(), [request.characterId], 'the open Forge sheet is refreshed after the durable write');
});

test('remote Rest commit still updates a Resource Field directly when tracks.max points to another Number Field', async () => {
  const fields = [
    { key: 'hit_points', label: 'Hit Points', type: 'number', tracks: { counts: 'down', max: 'hit_points_max' } },
    { key: 'hit_points_max', label: 'Hit Points Maximum', type: 'number' },
  ];
  const currentData = { hit_points: 2, hit_points_max: 6, __forgeResourceValues: {} };
  const nextData = { hit_points: 4, hit_points_max: 6, __forgeResourceValues: {} };
  const { snapshot, request } = makeRequest({
    fields,
    currentData,
    nextData,
    resourceChanges: [
      { field: 'hit_points', label: 'Hit Points', from: 2, to: 4, max: 6, direction: 'down' },
    ],
  });
  const { api, getSnapshot } = createApi(snapshot);

  await applyRemoteRestCommit(api, request, 'Test Character');

  assert.equal(getSnapshot().data.hit_points, 4);
  assert.equal(getSnapshot().data.hit_points_max, 6);
  assert.deepEqual(getSnapshot().data.__forgeResourceValues, {});
});


test('remote Rest retry refreshes the local Forge sheet when a durable receipt already exists', async () => {
  const fields = [{ key: 'stress', label: 'Stress', type: 'number', tracks: { counts: 'up' } }];
  const currentData = { stress: 6, __forgeResourceValues: { stress: 3 } };
  const nextData = { stress: 6, __forgeResourceValues: { stress: 4 } };
  const { snapshot, request } = makeRequest({
    fields, currentData, nextData,
    resourceChanges: [{ field: 'stress', label: 'Stress', from: 3, to: 4, max: 6, direction: 'up' }],
  });
  const committedSnapshot = { ...snapshot, revision: 'revision-2', data: structuredClone(nextData) };
  const receipt = { idempotencyKey: request.idempotencyKey, characterId: request.characterId, revision: 'revision-2', event: structuredClone(request.event), committedAt: '2026-11-27T12:00:01.000Z' };
  const refreshed = [];
  const api = {
    async readCharacter() { return structuredClone(committedSnapshot); },
    async findRestReceipt() { return structuredClone(receipt); },
    async resolveRestNumericFields() { return {}; },
    async refreshCharacter(characterId) { refreshed.push(characterId); },
    async commitRest() { throw new Error('an existing receipt must prevent a duplicate write'); },
  };

  const result = await applyRemoteRestCommit(api, request, 'Daggerheart Character');
  assert.equal(result.receipt.revision, 'revision-2');
  assert.deepEqual(refreshed, [request.characterId]);
});
