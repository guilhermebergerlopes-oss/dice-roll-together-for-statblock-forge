import { readRestButtons } from './model.ts';
import type { RestCharacterSnapshot } from './transaction.ts';
import type { RestTemplateDefinition, RestFieldDefinition } from './engine.ts';

export interface RemoteRestProfile {
  version: 2;
  templateId: string;
  /** Full Forge execution identity, retained for roll/session compatibility. */
  templateFingerprint: string;
  /** Rest-only identity validated against the GM's trusted Template contract. */
  restFingerprint?: string;
  characterId: string;
  characterName: string;
  snapshot: RestCharacterSnapshot;
  numericFields: Record<string, number | null>;
}

/** Legacy alpha profile accepted only while recovering an already-prepared Rest transaction. */
export interface LegacyRemoteRestProfileV1 {
  version: 1;
  characterId: string;
  characterName: string;
  snapshot: RestCharacterSnapshot;
  numericFields: Record<string, number | null>;
}

export type PersistedRemoteRestProfile = RemoteRestProfile | LegacyRemoteRestProfileV1;

const MAX_PROFILE_BYTES = 8 * 1024;
const MAX_PROFILE_FIELDS = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function addReferencePath(path: string, fields: readonly RestFieldDefinition[], keys: Set<string>): void {
  const exact = fields.find((field) => field.key === path);
  if (exact) {
    keys.add(exact.key);
    return;
  }
  const root = path.split('.')[0];
  if (root) keys.add(root);
}

function formulaReferences(source: string, fields: readonly RestFieldDefinition[], keys: Set<string>): void {
  let cursor = 0;
  while (cursor < source.length) {
    if (source[cursor] === '[') {
      const close = source.indexOf(']', cursor + 1);
      cursor = close < 0 ? source.length : close + 1;
      continue;
    }
    if (source[cursor] === '{') {
      const close = source.indexOf('}', cursor + 1);
      if (close < 0) break;
      const path = source.slice(cursor + 1, close);
      if (/^[A-Za-z_](?:[\w-]*\w)?(?:\.\w(?:[\w-]*\w)?)*$/.test(path)) addReferencePath(path, fields, keys);
      cursor = close + 1;
      continue;
    }
    if (source[cursor] === '@') {
      const match = /^@([A-Za-z_](?:[\w-]*\w)?(?:\.\w(?:[\w-]*\w)?)*)/.exec(source.slice(cursor));
      if (match?.[1]) {
        addReferencePath(match[1], fields, keys);
        cursor += match[0].length;
        continue;
      }
    }
    cursor += 1;
  }
}

function walkRules(rules: readonly unknown[], fields: readonly RestFieldDefinition[], keys: Set<string>, resourceKeys: Set<string>): void {
  for (const item of rules) {
    if (!isRecord(item) || !isRecord(item.target)) continue;
    const target = item.target;
    if (typeof target.field === 'string') {
      keys.add(target.field);
      if (target.kind === 'resource') resourceKeys.add(target.field);
    }
    if (isRecord(item.from) && typeof item.from.field === 'string') {
      keys.add(item.from.field);
      if (item.from.kind === 'resource') resourceKeys.add(item.from.field);
    }
    if (typeof item.formula === 'string') formulaReferences(item.formula, fields, keys);
    if (typeof item.each === 'string') formulaReferences(item.each, fields, keys);
    if (isRecord(item.to) && typeof item.to.field === 'string') keys.add(item.to.field);
  }
}

function filterTrackBlocks(blocks: readonly Record<string, unknown>[], resourceKeys: ReadonlySet<string>): Record<string, unknown>[] {
  const result: Record<string, unknown>[] = [];
  for (const block of blocks) {
    const children = Array.isArray(block.blocks)
      ? filterTrackBlocks(block.blocks.filter(isRecord), resourceKeys)
      : [];
    if ((block.type === 'track' && typeof block.field === 'string' && resourceKeys.has(block.field)) || children.length > 0) {
      result.push({
        ...(block.type === 'track' ? { type: 'track', field: block.field, counts: block.counts, resource: block.resource } : {}),
        ...(children.length > 0 ? { blocks: children } : {}),
      });
    }
  }
  return result;
}


export interface TrustedRestTemplateProjection {
  /** Fields required by the GM-approved Rest rules, reduced to engine-relevant properties. */
  fields: RestFieldDefinition[];
  /** Every Field key referenced by Rest formulas/rules, including formula-only roots. */
  dependencyKeys: string[];
  /** Fields whose live Resource values may be included in the private profile. */
  resourceKeys: string[];
  recovery: unknown[];
  layoutBlocks: Record<string, unknown>[];
  headerHitPoints?: Record<string, unknown>;
}

function projectRestField(field: RestFieldDefinition): RestFieldDefinition {
  const result: RestFieldDefinition = { key: field.key, type: field.type };
  if (typeof field.label === 'string') result.label = field.label;
  if (field.meaning !== undefined) result.meaning = field.meaning;
  if ((field.type === 'number' || field.type === 'rating')
    && typeof field.formula === 'string' && field.formula.trim()) result.numericFormulaConfigured = true;
  if (isRecord(field.tracks)) {
    const tracks: NonNullable<RestFieldDefinition['tracks']> = {};
    if (field.tracks.counts === 'down' || field.tracks.counts === 'up') tracks.counts = field.tracks.counts;
    if (typeof field.tracks.max === 'string') tracks.max = field.tracks.max;
    if (Object.keys(tracks).length > 0) result.tracks = tracks;
  }
  if (Array.isArray(field.counterRows)) {
    result.counterRows = field.counterRows.filter(isRecord).map((row) => ({
      ...(typeof row.name === 'string' ? { name: row.name } : {}),
      ...(typeof row.max === 'number' && Number.isInteger(row.max) ? { max: row.max } : {}),
      ...(typeof row.regain === 'string' ? { regain: row.regain } : {}),
    }));
  }
  return result;
}

/**
 * Projects a trusted GM Template to the same minimal Rest contract sent by players.
 * Never persist full Forge Field/UI/layout objects in a remote Rest profile: those
 * objects can be much larger than the privacy-bounded client snapshot.
 */
export function createTrustedRestTemplateProjection(input: {
  fields: readonly RestFieldDefinition[];
  recovery: readonly unknown[];
  layoutBlocks: readonly Record<string, unknown>[];
  headerHitPoints: Record<string, unknown> | null;
}): TrustedRestTemplateProjection {
  const parsed = readRestButtons(input.recovery);
  if (parsed.issues.length > 0) throw new Error('The GM Template contains invalid Rest definitions.');

  const keys = new Set<string>();
  const resourceKeys = new Set<string>();
  walkRules(parsed.buttons.flatMap((button) => [
    ...button.rules,
    ...(button.choices ?? []).flatMap((choice) => choice.actions.flatMap((action) => action.rules)),
  ]), input.fields, keys, resourceKeys);

  for (const field of input.fields) {
    if (!keys.has(field.key) || !Array.isArray(field.counterRows)) continue;
    for (const row of field.counterRows) {
      if (isRecord(row) && typeof row.regain === 'string') formulaReferences(row.regain, input.fields, keys);
    }
  }
  for (const field of input.fields) {
    if (resourceKeys.has(field.key) && isRecord(field.tracks) && typeof field.tracks.max === 'string') {
      keys.add(field.tracks.max);
    }
  }

  const selectedFields = input.fields.filter((field) => keys.has(field.key));
  if (selectedFields.length > MAX_PROFILE_FIELDS) throw new Error('This Rest configuration references too many Fields to share safely.');
  const hpField = selectedFields.find((field) => field.meaning === 'hit-points' || field.key === 'hp');
  let headerHitPoints: Record<string, unknown> | undefined;
  if (hpField && input.headerHitPoints) {
    const projected: Record<string, unknown> = {};
    if (input.headerHitPoints.counts === 'down' || input.headerHitPoints.counts === 'up') projected.counts = input.headerHitPoints.counts;
    if (typeof input.headerHitPoints.resource === 'boolean') projected.resource = input.headerHitPoints.resource;
    if (Object.keys(projected).length > 0) headerHitPoints = projected;
  }

  return {
    fields: selectedFields.map(projectRestField),
    dependencyKeys: [...keys],
    resourceKeys: [...resourceKeys],
    recovery: structuredClone(parsed.buttons),
    layoutBlocks: filterTrackBlocks(input.layoutBlocks, resourceKeys),
    ...(headerHitPoints ? { headerHitPoints } : {}),
  };
}

function getNestedValue(data: Record<string, unknown>, key: string): unknown {
  if (Object.prototype.hasOwnProperty.call(data, key)) return data[key];
  let current: unknown = data;
  for (const segment of key.split('.')) {
    if (Array.isArray(current) && /^\d+$/.test(segment)) current = current[Number(segment)];
    else if (isRecord(current) && Object.prototype.hasOwnProperty.call(current, segment)) current = current[segment];
    else return undefined;
  }
  return current;
}

/**
 * Builds a privacy-minimized snapshot for the GM host. It includes only the Rest definition,
 * Fields referenced by Rest rules/formulas, the tracked Resource/Counter values, and numeric
 * values needed to resolve those formulas. Other character fields and unrelated frontmatter
 * are not sent over the network.
 */
export function createRemoteRestProfile(
  snapshot: RestCharacterSnapshot,
  characterName: string,
  resolvedNumericFields: Readonly<Record<string, number | null>>,
): RemoteRestProfile {
  if (!snapshot || typeof snapshot.characterId !== 'string' || typeof snapshot.revision !== 'string'
    || typeof snapshot.templateId !== 'string' || !snapshot.templateId.trim()
    || typeof snapshot.templateFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(snapshot.templateFingerprint)
    || !isRecord(snapshot.data) || !snapshot.template || !Array.isArray(snapshot.template.fields)) {
    throw new Error('The Forge Rest snapshot is invalid.');
  }
  if (typeof snapshot.templateRestFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(snapshot.templateRestFingerprint)) {
    throw new Error('The installed Statblock Forge API does not expose the Rest-only Template fingerprint. Update Statblock Forge to the matching integration release, then reload the character.');
  }
  const parsed = readRestButtons(snapshot.template.recovery);
  if (parsed.issues.length > 0) throw new Error('The Forge Template contains invalid Rest definitions and cannot be shared.');

  const projection = createTrustedRestTemplateProjection({
    fields: snapshot.template.fields,
    recovery: snapshot.template.recovery ?? [],
    layoutBlocks: snapshot.template.layout?.blocks ?? [],
    headerHitPoints: isRecord(snapshot.template.header?.hitPoints) ? snapshot.template.header.hitPoints : null,
  });

  const data: Record<string, unknown> = {};
  for (const key of projection.dependencyKeys) {
    const value = getNestedValue(snapshot.data, key);
    if (value !== undefined) data[key] = structuredClone(value);
  }
  const rawResourceValues = snapshot.data.__forgeResourceValues;
  if (isRecord(rawResourceValues)) {
    const values: Record<string, unknown> = {};
    for (const key of projection.resourceKeys) {
      if (Object.prototype.hasOwnProperty.call(rawResourceValues, key)) values[key] = rawResourceValues[key];
    }
    if (Object.keys(values).length > 0) data.__forgeResourceValues = values;
  }

  const numericFields: Record<string, number | null> = {};
  for (const field of projection.fields) {
    if (field.type !== 'number' && field.type !== 'rating') continue;
    const value = resolvedNumericFields[field.key];
    numericFields[field.key] = typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000_000 ? value : null;
  }

  const template: RestTemplateDefinition = {
    fields: projection.fields,
    recovery: projection.recovery,
    ...(projection.layoutBlocks.length > 0 ? { layout: { blocks: projection.layoutBlocks } } : {}),
    ...(projection.headerHitPoints ? { header: { hitPoints: projection.headerHitPoints } } : {}),
  };

  const profile: RemoteRestProfile = {
    version: 2,
    templateId: snapshot.templateId,
    templateFingerprint: snapshot.templateFingerprint,
    restFingerprint: snapshot.templateRestFingerprint,
    characterId: snapshot.characterId,
    characterName: (characterName.trim() || snapshot.characterId).slice(0, 80),
    snapshot: {
      characterId: snapshot.characterId,
      revision: snapshot.revision,
      template,
      data,
    },
    numericFields,
  };
  if (new TextEncoder().encode(JSON.stringify(profile)).length > MAX_PROFILE_BYTES) {
    throw new Error('The Rest data required for this character exceeds the network profile limit (8 KB).');
  }
  return profile;
}

function isRemoteRestProfileBase(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2)
    || typeof value.characterId !== 'string'
    || value.characterId.length < 1 || value.characterId.length > 2048
    || typeof value.characterName !== 'string' || value.characterName.length < 1 || value.characterName.length > 80
    || !isRecord(value.snapshot) || !isRecord(value.numericFields)) return false;
  const snapshot = value.snapshot;
  if (snapshot.characterId !== value.characterId || typeof snapshot.revision !== 'string'
    || snapshot.revision.length < 1 || snapshot.revision.length > 128
    || !isRecord(snapshot.data) || !isRecord(snapshot.template)
    || !Array.isArray(snapshot.template.fields) || snapshot.template.fields.length > MAX_PROFILE_FIELDS) return false;
  if (value.version === 2 && (typeof value.templateFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.templateFingerprint))) return false;
  if (value.restFingerprint !== undefined && (typeof value.restFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.restFingerprint))) return false;
  if (Object.keys(value.numericFields).length > MAX_PROFILE_FIELDS
    || Object.values(value.numericFields).some((item) => item !== null && (typeof item !== 'number' || !Number.isFinite(item) || Math.abs(item) > 1_000_000_000))) return false;
  const parsed = readRestButtons(snapshot.template.recovery);
  if (parsed.issues.length > 0) return false;
  return new TextEncoder().encode(JSON.stringify(value)).length <= MAX_PROFILE_BYTES;
}

/** Structurally validates v2 profiles; the session host separately requires a Rest-only fingerprint for new network syncs. */
export function isRemoteRestProfile(value: unknown): value is RemoteRestProfile {
  return isRemoteRestProfileBase(value) && value.version === 2
    && typeof value.templateId === 'string' && value.templateId.trim().length > 0
    && typeof value.templateFingerprint === 'string' && /^[a-f0-9]{64}$/.test(value.templateFingerprint);
}

/**
 * Host persistence may contain older v1 profiles or v2 profiles without the Rest-only
 * fingerprint. They remain readable for recovery; new network Rest synchronization requires
 * the additional Rest fingerprint checked by the session host.
 */
export function isPersistedRemoteRestProfile(value: unknown): value is PersistedRemoteRestProfile {
  if (!isRemoteRestProfileBase(value)) return false;
  if (value.version === 2) return isRemoteRestProfile(value);
  return value.version === 1;
}
