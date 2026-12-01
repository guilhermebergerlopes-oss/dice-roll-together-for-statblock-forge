import { sha256Hex } from '../../platform/portableCrypto.ts';
import { isPostRollDieGroups, isPostRollRules, type PostRollDieGroupDefinition, type PostRollRule } from '../../core/formula/postRoll.ts';

export const FORGE_GENERIC_ROLL_LINK_FIELD_KEY = '__forge_roll_link__';

export interface ForgeTemplateDiceFieldContract {
  fieldKey: string;
  label: string;
  formula: string;
  references: string[];
  postRollRules?: PostRollRule[];
  postRollGroups?: PostRollDieGroupDefinition[];
}

export interface ForgeTemplateDiceGroupContract {
  count: number;
  sides: number;
  name?: string;
  colour?: string;
}

export type ForgeTemplateAdvantageRuleContract =
  | { kind: 'keep'; tensOnly?: true }
  | { kind: 'number'; value: number }
  | { kind: 'die'; sides: number; name?: string; colour?: string };

export interface ForgeTemplateDiceSetContract {
  id: string;
  name: string;
  builtIn: boolean;
  source: 'template' | 'default-d20';
  dice: ForgeTemplateDiceGroupContract[];
  crit: 'natural' | 'roll-under' | 'doubles' | 'high-total' | 'none';
  explode?: { dice: 'default' | 'all'; repeats: boolean; highFaces: number; lowFaces: number };
  advantage?: ForgeTemplateAdvantageRuleContract;
  disadvantage?: ForgeTemplateAdvantageRuleContract;
}

/**
 * Execution-relevant Template snapshot supplied by the local Forge API. On player
 * clients, diceSet may be a non-executable placeholder when custom JSON is absent;
 * only GM contracts with diceSetAvailable=true can enter the trusted host catalog.
 */
export interface ForgeTemplateRollContract {
  version: 3;
  templateId: string;
  templateName: string;
  /** Hash of the Template definition and selected Dice Set ID, excluding the custom Set Dice JSON payload. */
  fingerprint: string;
  /** Raw Template diceSetId. Null means the collection/default d20 selection. */
  diceSetId: string | null;
  /** Integrity digest of the GM-resolved Dice Set payload; not used to compare player Template copies. */
  diceSetFingerprint: string;
  /** False only for a player-local placeholder when its Vault does not contain the GM's custom Set Dice JSON. */
  diceSetAvailable: boolean;
  /** Rest-only identity; deliberately excludes Dice Set configuration. */
  restFingerprint: string;
  headerHitPoints: Record<string, unknown> | null;
  fieldKeys: string[];
  fields: Array<Record<string, unknown>>;
  diceFields: ForgeTemplateDiceFieldContract[];
  diceSet: ForgeTemplateDiceSetContract;
  recovery: unknown[];
  layoutBlocks: Array<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
    && !/[\u0000-\u001f\u007f]/.test(value);
}
function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (isRecord(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
  return value;
}

export function isForgeTemplateDiceSet(value: unknown): value is ForgeTemplateDiceSetContract {
  if (!isRecord(value) || !boundedText(value.id, 128) || !boundedText(value.name, 40)
    || typeof value.builtIn !== 'boolean' || (value.source !== 'template' && value.source !== 'default-d20')
    || !Array.isArray(value.dice) || value.dice.length < 1 || value.dice.length > 6
    || !['natural', 'roll-under', 'doubles', 'high-total', 'none'].includes(String(value.crit))) return false;
  let count = 0;
  for (const group of value.dice) {
    if (!isRecord(group) || !Number.isInteger(group.count) || Number(group.count) < 1 || Number(group.count) > 20
      || !Number.isInteger(group.sides) || Number(group.sides) < 2 || Number(group.sides) > 999
      || (group.name !== undefined && !boundedText(group.name, 40))
      || (group.colour !== undefined && (typeof group.colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(group.colour)))) return false;
    count += Number(group.count);
  }
  if (count > 20) return false;
  if (value.explode !== undefined) {
    const e = value.explode;
    if (!isRecord(e) || (e.dice !== 'default' && e.dice !== 'all') || typeof e.repeats !== 'boolean'
      || !Number.isInteger(e.highFaces) || Number(e.highFaces) < 1 || Number(e.highFaces) > 99
      || !Number.isInteger(e.lowFaces) || Number(e.lowFaces) < 0 || Number(e.lowFaces) > 99) return false;
  }
  for (const key of ['advantage', 'disadvantage'] as const) {
    const rule = value[key];
    if (rule === undefined) continue;
    if (!isRecord(rule)) return false;
    if (rule.kind === 'keep') {
      if (rule.tensOnly !== undefined && rule.tensOnly !== true) return false;
    } else if (rule.kind === 'number') {
      if (!Number.isInteger(rule.value) || Number(rule.value) < 1 || Number(rule.value) > 99) return false;
    } else if (rule.kind === 'die') {
      if (!Number.isInteger(rule.sides) || Number(rule.sides) < 2 || Number(rule.sides) > 999
        || (rule.name !== undefined && !boundedText(rule.name, 40))
        || (rule.colour !== undefined && (typeof rule.colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(rule.colour)))) return false;
    } else return false;
  }
  return true;
}

export function computeForgeTemplateExecutionFingerprint(input: {
  templateId: string;
  diceSetId: string | null;
  fieldKeys: string[];
  fields: Array<Record<string, unknown>>;
  diceFields: Array<{ fieldKey: string; label: string; formula: string; references: string[]; postRollRules?: PostRollRule[]; postRollGroups?: PostRollDieGroupDefinition[] }>;
  recovery: unknown[];
  layoutBlocks: Array<Record<string, unknown>>;
}): string {
  // The selected Set Dice ID is part of Template identity, but the JSON behind
  // that ID is GM-authoritative. Players need the same .forgetemplate, not a
  // local copy of the GM's custom Set Dice JSON.
  const payload = {
    templateId: input.templateId,
    diceSetId: input.diceSetId,
    fieldKeys: input.fieldKeys,
    fields: input.fields,
    diceFields: input.diceFields,
    recovery: input.recovery,
    layoutBlocks: input.layoutBlocks,
  };
  return sha256Hex(JSON.stringify(stableValue(payload)));
}

export function computeForgeTemplateDiceSetFingerprint(diceSet: ForgeTemplateDiceSetContract): string {
  return sha256Hex(JSON.stringify(stableValue(diceSet)));
}

/** Previous v2 execution identity, retained only to safely migrate persisted GM catalogs. */
export function computeLegacyForgeTemplateExecutionFingerprint(input: {
  templateId: string;
  fieldKeys: string[];
  fields: Array<Record<string, unknown>>;
  diceFields: Array<{ fieldKey: string; label: string; formula: string; references: string[] }>;
  diceSet: ForgeTemplateDiceSetContract;
  recovery: unknown[];
  layoutBlocks: Array<Record<string, unknown>>;
}): string {
  const payload = {
    templateId: input.templateId,
    fieldKeys: input.fieldKeys,
    fields: input.fields,
    diceFields: input.diceFields,
    diceSet: input.diceSet,
    recovery: input.recovery,
    layoutBlocks: input.layoutBlocks,
  };
  return sha256Hex(JSON.stringify(stableValue(payload)));
}

/**
 * Rest compatibility is independent from the Template's dice roller configuration.
 * The Template execution fingerprint includes the selected Dice Set ID, while a
 * separate Set Dice digest protects the GM-resolved configuration payload.
 */
export function computeForgeTemplateRestFingerprint(input: {
  templateId: string;
  fieldKeys: string[];
  fields: Array<Record<string, unknown>>;
  recovery: unknown[];
  layoutBlocks: Array<Record<string, unknown>>;
  headerHitPoints: Record<string, unknown> | null;
}): string {
  const payload = {
    templateId: input.templateId,
    fieldKeys: input.fieldKeys,
    fields: input.fields,
    recovery: input.recovery,
    layoutBlocks: input.layoutBlocks,
    headerHitPoints: input.headerHitPoints,
  };
  return sha256Hex(JSON.stringify(stableValue(payload)));
}


/** Returns actionable reasons when a Forge API response is not a valid v3 contract. */
export function diagnoseForgeTemplateRollContract(value: unknown): string[] {
  const issues: string[] = [];
  if (!isRecord(value)) return ['The Forge API returned no contract object.'];
  if (value.version !== 3) issues.push(`Contract version is ${String(value.version)}; expected version 3.`);
  if (!boundedText(value.templateId, 128)) issues.push('Template ID is missing or invalid.');
  if (!boundedText(value.templateName, 120)) issues.push('Template name is missing or invalid.');
  if (typeof value.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.fingerprint)) issues.push('Execution fingerprint is missing or is not a 64-character SHA-256 digest.');
  if (typeof value.restFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.restFingerprint)) issues.push('Rest fingerprint is missing or is not a 64-character SHA-256 digest.');
  if (value.diceSetId !== null && !boundedText(value.diceSetId, 128)) issues.push('Template Dice Set ID is missing or invalid.');
  if (typeof value.diceSetFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.diceSetFingerprint)) issues.push('Dice Set integrity fingerprint is missing or invalid.');
  if (value.diceSetAvailable !== true) issues.push('The GM does not have a locally resolved Dice Set for this Template. The GM must install or repair the referenced custom Set Dice JSON.');
  if (value.headerHitPoints !== null && !isRecord(value.headerHitPoints)) issues.push('Rest hit-point header configuration is malformed.');
  if (!Array.isArray(value.fieldKeys) || value.fieldKeys.length > 128) issues.push('Field key list is missing or exceeds 128 entries.');
  else {
    if (value.fieldKeys.some((key) => !boundedText(key, 100))) issues.push('One or more Field keys are invalid or too long.');
    if (new Set(value.fieldKeys).size !== value.fieldKeys.length) issues.push('Field key list contains duplicates.');
  }
  if (!Array.isArray(value.fields) || value.fields.length > 128 || !value.fields.every(isRecord)) issues.push('Field definitions are missing, malformed or exceed 128 entries.');
  if (!Array.isArray(value.diceFields) || value.diceFields.length > 64) issues.push('Dice Formula list is missing or exceeds 64 entries.');
  if (!isForgeTemplateDiceSet(value.diceSet)) issues.push('Dice Set profile is missing or invalid (check its ID, dice groups, critical mode, explosions and advantage rules).');
  if (!Array.isArray(value.recovery) || value.recovery.length > 6) issues.push('Rest definitions are missing or exceed six buttons.');
  if (!Array.isArray(value.layoutBlocks) || value.layoutBlocks.length > 128 || !value.layoutBlocks.every(isRecord)) issues.push('Execution layout block list is malformed or exceeds 128 entries.');
  if (Array.isArray(value.diceFields)) {
    const seen = new Set<string>();
    for (const item of value.diceFields) {
      if (!isRecord(item) || !boundedText(item.fieldKey, 100) || !boundedText(item.label, 80)
        || typeof item.formula !== 'string' || item.formula.length < 1 || item.formula.length > 5000
        || !Array.isArray(item.references) || item.references.length > 80
        || item.references.some((ref) => !boundedText(ref, 120))
        || ((item.postRollGroups !== undefined && !isPostRollDieGroups(item.postRollGroups))
          || (item.postRollRules !== undefined && !isPostRollRules(item.postRollRules, item.postRollGroups ?? [])))) {
        issues.push('One or more executable Dice Fields are malformed or exceed their limits.');
        break;
      }
      if (seen.has(item.fieldKey)) {
        issues.push(`Executable Dice Field "${item.fieldKey}" is duplicated.`);
        break;
      }
      seen.add(item.fieldKey);
    }
  }
  if (issues.length === 0) {
    try {
      const expected = computeForgeTemplateExecutionFingerprint({
        templateId: value.templateId as string,
        fieldKeys: value.fieldKeys as string[],
        fields: value.fields as Array<Record<string, unknown>>,
        diceSetId: value.diceSetId as string | null,
        diceFields: value.diceFields as Array<{ fieldKey: string; label: string; formula: string; references: string[]; postRollRules?: PostRollRule[]; postRollGroups?: PostRollDieGroupDefinition[] }>,
        recovery: value.recovery as unknown[],
        layoutBlocks: value.layoutBlocks as Array<Record<string, unknown>>,
      });
      if (value.fingerprint !== expected) issues.push('SHA-256 Template execution fingerprint does not match the returned .forgetemplate contents.');
      if (value.diceSetFingerprint !== computeForgeTemplateDiceSetFingerprint(value.diceSet as ForgeTemplateDiceSetContract)) issues.push('SHA-256 Dice Set integrity fingerprint does not match the GM-resolved Set Dice contents.');
      const expectedDiceSetId = value.diceSetId === null ? 'builtin:d20' : value.diceSetId;
      const expectedDiceSetSource = value.diceSetId === null ? 'default-d20' : 'template';
      const set = value.diceSet as ForgeTemplateDiceSetContract;
      if (set.id !== expectedDiceSetId || set.source !== expectedDiceSetSource) issues.push('The resolved Dice Set does not match the Dice Set ID selected in the Template.');
      const expectedRest = computeForgeTemplateRestFingerprint({
        templateId: value.templateId as string,
        fieldKeys: value.fieldKeys as string[],
        fields: value.fields as Array<Record<string, unknown>>,
        recovery: value.recovery as unknown[],
        layoutBlocks: value.layoutBlocks as Array<Record<string, unknown>>,
        headerHitPoints: value.headerHitPoints as Record<string, unknown> | null,
      });
      if (value.restFingerprint !== expectedRest) issues.push('SHA-256 Rest fingerprint does not match the Rest-relevant Template contents.');
    } catch {
      issues.push('The execution fingerprint could not be recomputed from the returned contract.');
    }
  }
  if (issues.length === 0) {
    const size = new TextEncoder().encode(JSON.stringify(value)).length;
    if (size > 512 * 1024) issues.push(`Contract size is ${size} bytes; maximum is 524288 bytes.`);
  }
  return issues;
}

export function isForgeTemplateRollContract(value: unknown): value is ForgeTemplateRollContract {
  if (!isRecord(value) || value.version !== 3
    || !boundedText(value.templateId, 128) || !boundedText(value.templateName, 120)
    || typeof value.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.fingerprint)
    || typeof value.restFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.restFingerprint)
    || (value.diceSetId !== null && !boundedText(value.diceSetId, 128))
    || typeof value.diceSetFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.diceSetFingerprint)
    || typeof value.diceSetAvailable !== 'boolean'
    || (value.headerHitPoints !== null && !isRecord(value.headerHitPoints))
    || !Array.isArray(value.fieldKeys) || value.fieldKeys.length > 128
    || value.fieldKeys.some((key) => !boundedText(key, 100))
    || new Set(value.fieldKeys).size !== value.fieldKeys.length
    || !Array.isArray(value.fields) || value.fields.length > 128 || !value.fields.every(isRecord)
    || !Array.isArray(value.diceFields) || value.diceFields.length > 64
    || !isForgeTemplateDiceSet(value.diceSet)
    || !Array.isArray(value.recovery) || value.recovery.length > 6
    || !Array.isArray(value.layoutBlocks) || value.layoutBlocks.length > 128
    || !value.layoutBlocks.every(isRecord)) return false;
  const diceKeys = new Set<string>();
  for (const item of value.diceFields) {
    if (!isRecord(item) || !boundedText(item.fieldKey, 100) || !boundedText(item.label, 80)
      || typeof item.formula !== 'string' || item.formula.length < 1 || item.formula.length > 5000
      || !Array.isArray(item.references) || item.references.length > 80
      || item.references.some((ref) => !boundedText(ref, 120))
      || ((item.postRollGroups !== undefined && !isPostRollDieGroups(item.postRollGroups))
        || (item.postRollRules !== undefined && !isPostRollRules(item.postRollRules, item.postRollGroups ?? []))) || diceKeys.has(item.fieldKey)) return false;
    diceKeys.add(item.fieldKey);
  }
  const size = new TextEncoder().encode(JSON.stringify(value)).length;
  if (size > 512 * 1024) return false;
  const executionMatches = value.fingerprint === computeForgeTemplateExecutionFingerprint({
    templateId: value.templateId,
    diceSetId: value.diceSetId as string | null,
    fieldKeys: value.fieldKeys as string[],
    fields: value.fields as Array<Record<string, unknown>>,
    diceFields: value.diceFields as Array<{ fieldKey: string; label: string; formula: string; references: string[]; postRollRules?: PostRollRule[]; postRollGroups?: PostRollDieGroupDefinition[] }>,
    recovery: value.recovery,
    layoutBlocks: value.layoutBlocks as Array<Record<string, unknown>>,
  });
  const diceSetMatches = value.diceSetFingerprint === computeForgeTemplateDiceSetFingerprint(value.diceSet as ForgeTemplateDiceSetContract)
    && value.diceSet.id === (value.diceSetId === null ? 'builtin:d20' : value.diceSetId)
    && value.diceSet.source === (value.diceSetId === null ? 'default-d20' : 'template');
  const restMatches = value.restFingerprint === computeForgeTemplateRestFingerprint({
    templateId: value.templateId,
    fieldKeys: value.fieldKeys as string[],
    fields: value.fields as Array<Record<string, unknown>>,
    recovery: value.recovery,
    layoutBlocks: value.layoutBlocks as Array<Record<string, unknown>>,
    headerHitPoints: value.headerHitPoints as Record<string, unknown> | null,
  });
  return executionMatches && diceSetMatches && restMatches;
}

/**
 * Safely migrates a previously persisted v2 host contract whose old fingerprint
 * included the complete local Dice Set JSON. The old digest is verified first.
 */
export function migrateLegacyForgeTemplateRollContract(value: unknown): ForgeTemplateRollContract | null {
  if (!isRecord(value) || value.version !== 2
    || !boundedText(value.templateId, 128) || !boundedText(value.templateName, 120)
    || typeof value.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.fingerprint)
    || typeof value.restFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.restFingerprint)
    || (value.headerHitPoints !== null && !isRecord(value.headerHitPoints))
    || !Array.isArray(value.fieldKeys) || value.fieldKeys.length > 128
    || value.fieldKeys.some((key) => !boundedText(key, 100)) || new Set(value.fieldKeys).size !== value.fieldKeys.length
    || !Array.isArray(value.fields) || value.fields.length > 128 || !value.fields.every(isRecord)
    || !Array.isArray(value.diceFields) || value.diceFields.length > 64
    || !isForgeTemplateDiceSet(value.diceSet)
    || !Array.isArray(value.recovery) || value.recovery.length > 6
    || !Array.isArray(value.layoutBlocks) || value.layoutBlocks.length > 128
    || !value.layoutBlocks.every(isRecord)) return null;
  const diceKeys = new Set<string>();
  for (const item of value.diceFields) {
    if (!isRecord(item) || !boundedText(item.fieldKey, 100) || !boundedText(item.label, 80)
      || typeof item.formula !== 'string' || item.formula.length < 1 || item.formula.length > 5000
      || !Array.isArray(item.references) || item.references.length > 80
      || item.references.some((ref) => !boundedText(ref, 120)) || diceKeys.has(item.fieldKey)) return null;
    diceKeys.add(item.fieldKey);
  }
  const oldExpected = computeLegacyForgeTemplateExecutionFingerprint({
    templateId: value.templateId,
    fieldKeys: value.fieldKeys as string[],
    fields: value.fields as Array<Record<string, unknown>>,
    diceFields: value.diceFields as Array<{ fieldKey: string; label: string; formula: string; references: string[]; postRollRules?: PostRollRule[]; postRollGroups?: PostRollDieGroupDefinition[] }>,
    diceSet: value.diceSet as ForgeTemplateDiceSetContract,
    recovery: value.recovery as unknown[],
    layoutBlocks: value.layoutBlocks as Array<Record<string, unknown>>,
  });
  const restExpected = computeForgeTemplateRestFingerprint({
    templateId: value.templateId,
    fieldKeys: value.fieldKeys as string[],
    fields: value.fields as Array<Record<string, unknown>>,
    recovery: value.recovery as unknown[],
    layoutBlocks: value.layoutBlocks as Array<Record<string, unknown>>,
    headerHitPoints: value.headerHitPoints as Record<string, unknown> | null,
  });
  if (value.fingerprint !== oldExpected || value.restFingerprint !== restExpected) return null;
  const diceSet = value.diceSet as ForgeTemplateDiceSetContract;
  const diceSetId = diceSet.source === 'template' ? diceSet.id : null;
  return {
    ...value,
    version: 3,
    diceSetId,
    diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(diceSet),
    diceSetAvailable: true,
    fingerprint: computeForgeTemplateExecutionFingerprint({
      templateId: value.templateId,
      diceSetId,
      fieldKeys: value.fieldKeys as string[],
      fields: value.fields as Array<Record<string, unknown>>,
      diceFields: value.diceFields as Array<{ fieldKey: string; label: string; formula: string; references: string[]; postRollRules?: PostRollRule[]; postRollGroups?: PostRollDieGroupDefinition[] }>,
      recovery: value.recovery as unknown[],
      layoutBlocks: value.layoutBlocks as Array<Record<string, unknown>>,
    }),
  } as ForgeTemplateRollContract;
}
