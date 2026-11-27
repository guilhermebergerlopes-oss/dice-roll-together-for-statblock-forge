import type { RemoteRestProfile } from '../../rest/remoteProfile.ts';
import { createRemoteRestProfile } from '../../rest/remoteProfile.ts';
import type { RestCommitRequest, RestCharacterSnapshot, RestTransactionReceipt } from '../../rest/transaction.ts';
import type { StatblockForgeRollApiV3 } from './contracts.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clone<T>(value: T): T { return structuredClone(value); }

async function refreshCommittedCharacter(api: StatblockForgeRollApiV3, characterId: string): Promise<void> {
  if (typeof api.refreshCharacter !== 'function') return;
  try {
    await api.refreshCharacter(characterId);
  } catch {
    // The note and durable receipt are already committed. A presentation refresh must not
    // turn a successful write into a failed acknowledgement or invite a duplicate Rest.
  }
}

function whole(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000_000;
}


function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

function resourceValue(data: Record<string, unknown>, fieldKey: string): unknown {
  const tracked = isRecord(data.__forgeResourceValues) ? data.__forgeResourceValues[fieldKey] : undefined;
  return tracked ?? data[fieldKey];
}

/**
 * Mirrors Forge's forgeTrackedResourceDefinitionsFor() rule: a Resource with no valid
 * numeric tracks.max is self-tracked. Its Field value is the maximum; its current value
 * lives in __forgeResourceValues. Only a valid, different Number Field stores current
 * directly on the Resource Field.
 */
function isSelfTrackedResourceField(
  field: { key: string; type: string; tracks?: { max?: string } },
  fields: Map<string, { key: string; type: string }>,
): boolean {
  const configuredMaxKey = isRecord(field.tracks) && typeof field.tracks.max === 'string'
    ? field.tracks.max
    : null;
  const maxField = configuredMaxKey ? fields.get(configuredMaxKey) : undefined;
  return !maxField || maxField.type !== 'number' || maxField.key === field.key;
}

function receiptMatchesPreparedPatch(receipt: RestTransactionReceipt, request: RestCommitRequest, current: RestCharacterSnapshot): boolean {
  if (receipt.idempotencyKey !== request.idempotencyKey || receipt.characterId !== request.characterId
    || receipt.event.id !== request.event.id || receipt.event.characterId !== request.event.characterId
    || stableJson(receipt.event) !== stableJson(request.event)) return false;

  for (const change of request.event.resourceChanges) {
    const expected = resourceValue(request.nextData, change.field);
    const actual = resourceValue(current.data, change.field);
    if (!whole(expected) || !whole(actual) || expected !== change.to || actual !== change.to) return false;
  }
  for (const change of request.event.counterChanges) {
    const currentRows = current.data[change.field];
    const expectedRows = request.nextData[change.field];
    if (!Array.isArray(currentRows) || !Array.isArray(expectedRows)) return false;
    const currentVisible = currentRows.filter((item) => isRecord(item) && whole(item.max) && item.max > 0);
    const expectedVisible = expectedRows.filter((item) => isRecord(item) && whole(item.max) && item.max > 0);
    const currentRow = currentVisible[change.row];
    const expectedRow = expectedVisible[change.row];
    if (!isRecord(currentRow) || !isRecord(expectedRow)
      || !whole(currentRow.max) || !whole(currentRow.used)
      || !whole(expectedRow.max) || !whole(expectedRow.used)
      || currentRow.max - currentRow.used !== change.to
      || expectedRow.max - expectedRow.used !== change.to) return false;
  }
  return true;
}

async function makeUpdatedProfile(
  api: StatblockForgeRollApiV3,
  request: RestCommitRequest,
  snapshot: RestCharacterSnapshot,
  characterName: string,
): Promise<RemoteRestProfile> {
  // Prefer Forge's displayed values. If that read fails, only plain Number/Rating
  // Fields may fall back to their stored values; a formula-backed Field (such as
  // Daggerheart Tier) has no authoritative editable input for Rest.
  const numericFields = await api.resolveRestNumericFields(request.characterId, snapshot).catch(() => {
    const fallback: Record<string, number | null> = {};
    for (const field of snapshot.template.fields) {
      if (field.type !== 'number' && field.type !== 'rating') continue;
      const hasFormula = typeof field.formula === 'string' && field.formula.trim().length > 0;
      const value = hasFormula ? null : snapshot.data[field.key];
      fallback[field.key] = typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000_000 ? value : null;
    }
    return fallback;
  });
  return createRemoteRestProfile(snapshot, characterName, numericFields);
}

function mergeRestChangesIntoLocalSnapshot(
  current: RestCharacterSnapshot,
  request: RestCommitRequest,
): Record<string, unknown> {
  if (request.characterId !== current.characterId || request.event.characterId !== current.characterId
    || request.event.type !== 'rest.completed' || request.event.id !== request.idempotencyKey) {
    throw new Error('The remote Rest commit does not match the currently selected Forge character.');
  }
  if (!isRecord(current.data) || !isRecord(request.nextData)) throw new Error('The local Forge character data is invalid.');

  const fields = new Map(current.template.fields.map((field) => [field.key, field]));
  for (const key of Object.keys(request.nextData)) {
    if (key !== '__forgeResourceValues' && !fields.has(key)) {
      throw new Error(`The remote Rest commit contains an unknown Field: ${key}.`);
    }
  }

  const nextData = clone(current.data);
  const changedResourceFields = new Set<string>();
  for (const change of request.event.resourceChanges) {
    if (!change || typeof change.field !== 'string' || !whole(change.from) || !whole(change.to) || !whole(change.max)) {
      throw new Error('The remote Rest commit contains an invalid Resource change.');
    }
    const field = fields.get(change.field);
    if (!field || field.type !== 'number' || change.to > change.max || change.from > change.max) {
      throw new Error(`The remote Rest commit targets an invalid Resource Field: ${change.field}.`);
    }
    changedResourceFields.add(change.field);
    const isSelfTracked = isSelfTrackedResourceField(field, fields);
    if (!isSelfTracked && Object.prototype.hasOwnProperty.call(request.nextData, change.field)) {
      const nextValue = request.nextData[change.field];
      if (!whole(Number(nextValue)) || Number(nextValue) !== change.to) {
        throw new Error(`The remote Rest Resource result does not match Field ${change.field}.`);
      }
      nextData[change.field] = clone(nextValue);
    } else if (!isRecord(request.nextData.__forgeResourceValues)
      || !Object.prototype.hasOwnProperty.call(request.nextData.__forgeResourceValues, change.field)) {
      throw new Error(`The remote Rest commit omitted the updated value for Resource ${change.field}.`);
    }
  }

  const sourceResourceValues = request.nextData.__forgeResourceValues;
  if (sourceResourceValues !== undefined && !isRecord(sourceResourceValues)) {
    throw new Error('The remote Rest tracked Resource map is invalid.');
  }
  if (changedResourceFields.size > 0 && isRecord(sourceResourceValues)) {
    const currentResourceValues = isRecord(current.data.__forgeResourceValues)
      ? clone(current.data.__forgeResourceValues)
      : {};
    for (const fieldKey of changedResourceFields) {
      if (!Object.prototype.hasOwnProperty.call(sourceResourceValues, fieldKey)) continue;
      const nextValue = sourceResourceValues[fieldKey];
      const change = request.event.resourceChanges.find((item) => item.field === fieldKey);
      if (!change || !whole(nextValue) || nextValue !== change.to) {
        throw new Error(`The remote Rest tracked Resource result does not match Field ${fieldKey}.`);
      }
      const field = fields.get(fieldKey);
      if (field && !isSelfTrackedResourceField(field, fields) && Object.prototype.hasOwnProperty.call(request.nextData, fieldKey)) {
        throw new Error(`The remote Rest tracked Resource map unexpectedly overrides Field ${fieldKey}.`);
      }
      currentResourceValues[fieldKey] = nextValue;
    }
    nextData.__forgeResourceValues = currentResourceValues;
  }

  for (const change of request.event.counterChanges) {
    if (!change || typeof change.field !== 'string' || !Number.isSafeInteger(change.row)
      || change.row < 0 || !whole(change.from) || !whole(change.to)) {
      throw new Error('The remote Rest commit contains an invalid Counter change.');
    }
    const field = fields.get(change.field);
    const rows = request.nextData[change.field];
    if (!field || field.type !== 'counters' || !Array.isArray(rows)) {
      throw new Error(`The remote Rest commit targets an invalid Counter Field: ${change.field}.`);
    }
    const visibleRows = rows.filter((item) => isRecord(item) && whole(item.max) && item.max > 0);
    const row = visibleRows[change.row];
    if (!isRecord(row) || !whole(row.max) || !whole(row.used) || row.max - row.used !== change.to) {
      throw new Error(`The remote Rest Counter result does not match Field ${change.field}, row ${change.row}.`);
    }
    nextData[change.field] = clone(rows);
  }

  // The host sends a privacy-minimized projection. Only Fields explicitly listed in its
  // Resource/Counter changes are merged; all other local Forge fields/frontmatter survive.
  return nextData;
}

export interface ApplyRemoteRestResult {
  receipt: RestTransactionReceipt;
  updatedSnapshot: RestCharacterSnapshot;
  updatedProfile: RemoteRestProfile;
}

/**
 * Applies a host-prepared Rest patch to the player's full local Forge character. The host never
 * receives unrelated character fields, and the local commit never replaces them with the small
 * remote projection.
 */
export async function applyRemoteRestCommit(
  api: StatblockForgeRollApiV3,
  request: RestCommitRequest,
  characterName: string,
): Promise<ApplyRemoteRestResult> {
  const current = await api.readCharacter(request.characterId);
  if (!current) throw new Error('The selected local Forge character no longer exists.');
  // A coordinated For Others Rest may have been durably committed on this device while
  // its acknowledgement was lost. Check the Forge receipt before rejecting the now-newer
  // revision, and never apply the same patch a second time.
  const priorReceipt = await api.findRestReceipt(request.idempotencyKey).catch(() => null);
  if (priorReceipt) {
    if (!receiptMatchesPreparedPatch(priorReceipt, request, current)) {
      throw new Error('A Forge receipt already exists for this Rest, but the character no longer matches its prepared result. Ask the GM to review this character before retrying.');
    }
    const updatedProfile = await makeUpdatedProfile(api, request, current, characterName);
    await refreshCommittedCharacter(api, request.characterId);
    return { receipt: priorReceipt, updatedSnapshot: current, updatedProfile };
  }
  if (current.revision !== request.expectedRevision) {
    throw new Error('The local Forge character changed after its Rest profile was synchronized. Reload the character and review the Rest again.');
  }
  const nextData = mergeRestChangesIntoLocalSnapshot(current, request);

  // Preflight the exact post-Rest snapshot before the durable Forge write. This catches an
  // oversized/invalid follow-up profile before changing the player's character locally.
  const previewSnapshot: RestCharacterSnapshot = { ...clone(current), data: clone(nextData) };
  const previewProfile = await makeUpdatedProfile(api, request, previewSnapshot, characterName);

  let receipt: RestTransactionReceipt;
  try {
    receipt = await api.commitRest({ ...request, nextData });
  } catch (error) {
    // Recover a response lost after the durable Forge write without executing the Rest again.
    const existing = await api.findRestReceipt(request.idempotencyKey).catch(() => null);
    if (!existing) throw error;
    receipt = existing;
  }

  const storedSnapshot = await api.readCharacter(request.characterId).catch(() => null);
  let updatedSnapshot: RestCharacterSnapshot;
  if (storedSnapshot) {
    updatedSnapshot = storedSnapshot;
  } else {
    // The atomic commit receipt proves the write completed. Construct a local snapshot from the
    // revision and merged data; a later profile sync will refresh any computed display values.
    updatedSnapshot = { ...clone(previewSnapshot), revision: receipt.revision };
  }
  let updatedProfile: RemoteRestProfile;
  try {
    updatedProfile = await makeUpdatedProfile(api, request, updatedSnapshot, characterName);
  } catch {
    // The preflight already proved that the projected state is valid and within network limits.
    // Use it with the durable revision instead of reporting a failed commit after the write.
    updatedProfile = clone(previewProfile);
    updatedProfile.snapshot.revision = updatedSnapshot.revision;
  }
  await refreshCommittedCharacter(api, request.characterId);
  return { receipt, updatedSnapshot, updatedProfile };
}
