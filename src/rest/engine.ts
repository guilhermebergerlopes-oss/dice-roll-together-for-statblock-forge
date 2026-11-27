import {
  combineForgeRestSpendFormula,
  evaluateFilledForgeRestFormula,
  evaluateForgeRestFormula,
  fillForgeCounterRegainFormula,
  fillForgeRestFormula,
  type RestFormulaRoller,
} from './formula.ts';
import {
  validateRestChoicePicks,
  type RestButton,
  type RestChoicePick,
  type RestRule,
  type RestTarget,
} from './model.ts';

export const FORGE_RESOURCE_VALUES_KEY = '__forgeResourceValues';

export interface RestFieldDefinition extends Record<string, unknown> {
  key: string;
  label?: string;
  type: string;
  counterRows?: unknown[];
  tracks?: { counts?: 'down' | 'up'; max?: string };
  /** True when this Number/Rating Field has a configured formula that must not fall back to raw input. */
  numericFormulaConfigured?: true;
}

export interface RestTemplateDefinition {
  fields: RestFieldDefinition[];
  recovery?: unknown[];
  layout?: { blocks?: Array<Record<string, unknown>> };
  header?: Record<string, unknown>;
}

export type RestNumericResolver = (fieldKey: string, data: Record<string, unknown>) => number | null;

export interface RestCounterChange {
  field: string;
  label: string;
  row: number;
  from: number;
  to: number;
}

export interface RestResourceChange {
  field: string;
  label: string;
  from: number;
  to: number;
  max: number;
  direction: 'down' | 'up';
}

export type RestSkipReason =
  | 'unknown-field'
  | 'invalid-resource-track'
  | 'invalid-resource-value'
  | 'invalid-counter-value'
  | 'invalid-formula'
  | 'missing-reference'
  | 'invalid-reference-value'
  | 'dice-roll-unavailable'
  | 'roll-failed'
  | 'unsupported-operation'
  | 'unknown-action'
  | 'for-other-character';

export interface RestSkippedRule {
  ref: string;
  field: string;
  label: string;
  reason: RestSkipReason;
  /** Exact formula reference that could not be resolved, when applicable. */
  reference?: string;
}

export interface RestFormulaRollRecord {
  formula: string;
  label: string;
  total: number;
}

export interface RestCalculationResult {
  data: Record<string, unknown>;
  counterChanges: RestCounterChange[];
  resourceChanges: RestResourceChange[];
  formulaRolls: RestFormulaRollRecord[];
  skipped: RestSkippedRule[];
}

interface CounterRow {
  originalIndex: number;
  displayIndex: number;
  name: string;
  max: number;
  used: number;
  reset: string | null;
  regain: string | null;
  raw: Record<string, unknown>;
}

interface TrackedResourceDefinition {
  field: RestFieldDefinition;
  maxField: RestFieldDefinition;
  direction: 'down' | 'up';
}

interface EffectiveResource {
  field: RestFieldDefinition;
  max: number;
  current: number;
  direction: 'down' | 'up';
  selfTracked: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function whole(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null;
  if (typeof value === 'string' && /^\s*[+-]?\d{1,15}\s*$/.test(value)) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function finite(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function cloneData(data: Record<string, unknown>): Record<string, unknown> {
  return structuredClone(data);
}

function resourceValueMap(data: Record<string, unknown>): Record<string, number> | null {
  const raw = data[FORGE_RESOURCE_VALUES_KEY];
  if (raw === undefined) return {};
  if (!isRecord(raw)) return null;
  for (const [key, value] of Object.entries(raw)) {
    if (!key || typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return null;
  }
  return raw as Record<string, number>;
}

function flattenBlocks(blocks: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return blocks.flatMap((block) => [
    block,
    ...(Array.isArray(block.blocks)
      ? flattenBlocks(block.blocks.filter(isRecord))
      : []),
  ]);
}

function trackedResourceDefinitions(template: RestTemplateDefinition): TrackedResourceDefinition[] {
  const numberFields = template.fields.filter((field) => field.type === 'number');
  const numberByKey = new Map(numberFields.map((field) => [field.key, field]));
  const unbound = new Map<string, 'down' | 'up'>();
  const blocks = flattenBlocks(Array.isArray(template.layout?.blocks) ? template.layout.blocks : []);

  for (const block of blocks) {
    if (block.type !== 'track' || block.resource || typeof block.field !== 'string' || unbound.has(block.field)) continue;
    if (block.counts === 'down' || block.counts === 'up') unbound.set(block.field, block.counts);
  }

  const hitPoints = isRecord(template.header?.hitPoints) ? template.header.hitPoints : null;
  const hpField = numberFields.find((field) => field.meaning === 'hit-points')
    ?? numberFields.find((field) => field.key === 'hp');
  if (hitPoints && !hitPoints.resource && hpField && !unbound.has(hpField.key)
    && (hitPoints.counts === 'down' || hitPoints.counts === 'up')) {
    unbound.set(hpField.key, hitPoints.counts);
  }

  return numberFields.flatMap((field) => {
    const tracks = isRecord(field.tracks) ? field.tracks : null;
    const direction = tracks?.counts === 'down' || tracks?.counts === 'up'
      ? tracks.counts
      : unbound.get(field.key);
    if (!direction) return [];
    const configuredMax = typeof tracks?.max === 'string' ? numberByKey.get(tracks.max) : undefined;
    return [{ field, maxField: configuredMax ?? field, direction }];
  });
}

function numericValue(
  fieldKey: string,
  data: Record<string, unknown>,
  template: RestTemplateDefinition,
  resolver?: RestNumericResolver,
): number | null {
  const field = template.fields.find((candidate) => candidate.key === fieldKey);
  if (field && (field.type === 'number' || field.type === 'rating') && resolver) {
    const resolved = resolver(fieldKey, data);
    if (resolved !== null && Number.isFinite(resolved)) return resolved;
    // Forge displays a configured Number/Rating Formula result instead of the stale raw
    // input. For a Field without a formula, however, its stored numeric value remains valid
    // when a privacy-minimized remote profile has no separately resolved numeric snapshot.
    if (field.numericFormulaConfigured === true) return null;
  }
  return finite(data[fieldKey]);
}

function effectiveResource(
  data: Record<string, unknown>,
  maxSnapshot: Record<string, unknown>,
  definition: TrackedResourceDefinition,
  template: RestTemplateDefinition,
  resolver?: RestNumericResolver,
): EffectiveResource | null {
  const maxValue = numericValue(definition.maxField.key, maxSnapshot, template, resolver);
  if (maxValue === null || !Number.isFinite(maxValue)) return null;
  const max = Math.max(0, Math.floor(maxValue));
  if (max < 1 || !Number.isSafeInteger(max)) return null;

  const selfTracked = definition.maxField.key === definition.field.key;
  let current: number | null;
  if (selfTracked) {
    const resourceValues = resourceValueMap(data);
    if (!resourceValues) return null;
    const raw = resourceValues[definition.field.key];
    current = raw === undefined
      ? (definition.direction === 'down' ? max : 0)
      : whole(raw);
  } else {
    const raw = data[definition.field.key];
    current = raw === undefined || raw === null
      ? (definition.direction === 'down' ? max : 0)
      : finite(raw);
  }
  if (current === null) return null;
  return {
    field: definition.field,
    max,
    current: Math.max(0, Math.min(max, current)),
    direction: definition.direction,
    selfTracked,
  };
}

function writeResourceCurrent(data: Record<string, unknown>, resource: EffectiveResource, value: number): void {
  const next = Math.max(0, Math.min(resource.max, value));
  if (resource.selfTracked) {
    const raw = resourceValueMap(data);
    if (!raw) throw new Error('Invalid Forge tracked Resource storage.');
    const values = { ...raw, [resource.field.key]: next };
    data[FORGE_RESOURCE_VALUES_KEY] = values;
    return;
  }
  data[resource.field.key] = typeof data[resource.field.key] === 'string' ? String(next) : next;
}

function isValidCounterRegain(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  return fillForgeCounterRegainFormula(value, () => 1).ok;
}

function parseCounterRow(value: unknown, index: number, preset: boolean): Omit<CounterRow, 'displayIndex'> | null {
  if (!isRecord(value) || (value.name !== undefined && typeof value.name !== 'string')
    || !Number.isInteger(value.max) || Number(value.max) < 0) return null;
  const max = Number(value.max);
  const name = typeof value.name === 'string' ? value.name : '';
  const used = preset || value.used === undefined ? 0 : value.used;
  if (!Number.isInteger(used) || Number(used) < 0 || Number(used) > max) return null;
  if (value.reset !== undefined && value.reset !== null && typeof value.reset !== 'string') return null;
  if (value.regain !== undefined && value.regain !== null && typeof value.regain !== 'string') return null;

  let regain: string | null;
  if (preset) regain = isValidCounterRegain(value.regain) ? value.regain : null;
  else if (value.regain === undefined || value.regain === null) regain = null;
  else if (isValidCounterRegain(value.regain)) regain = value.regain;
  else return null;

  const raw: Record<string, unknown> = { ...value, used };
  if (preset) {
    raw.reset = null;
    if (regain === null) delete raw.regain;
    else raw.regain = regain;
  }
  return {
    originalIndex: index,
    name,
    max,
    used: Number(used),
    reset: preset ? null : typeof value.reset === 'string' ? value.reset : null,
    regain,
    raw,
  };
}

/**
 * Merges per-statblock Counter rows with Template presets in row order. Hidden max=0 rows
 * retain their original indices for formula references but are excluded from recovery totals.
 */
function effectiveCounterRows(rawValue: unknown, field: RestFieldDefinition): CounterRow[] | null {
  const empty = rawValue === undefined || rawValue === null || (Array.isArray(rawValue) && rawValue.length === 0);
  if (!empty && !Array.isArray(rawValue)) return null;
  const ownValues = empty ? [] : rawValue as unknown[];
  const own = ownValues.map((value, index) => parseCounterRow(value, index, false));
  // The Forge Counter renderer ignores non-record preset entries before resolving rows.
  const presets = (Array.isArray(field.counterRows) ? field.counterRows : [])
    .filter(isRecord)
    .map((value, index) => parseCounterRow(value, index, true));
  if (own.some((row) => row === null) || presets.some((row) => row === null)) return null;

  const validPresets = presets as Array<Omit<CounterRow, 'displayIndex'>>;
  const rows = (own as Array<Omit<CounterRow, 'displayIndex'>>).map((row) => ({ ...row, raw: { ...row.raw } }));

  // Template presets own names. Stored rows own current use counts and Rest assignments.
  rows.forEach((row, index) => {
    const preset = validPresets[index];
    if (!preset) return;
    row.name = preset.name;
    row.raw.name = preset.name;
  });

  const namesPreset = (row: Omit<CounterRow, 'displayIndex'>): boolean => validPresets.some((preset) =>
    preset.name.trim().toLowerCase() === row.name.trim().toLowerCase());
  const holds = (preset: Omit<CounterRow, 'displayIndex'>, index: number): boolean =>
    rows.some((row) => row.name.trim().toLowerCase() === preset.name.trim().toLowerCase())
    || (rows[index] !== undefined && !namesPreset(rows[index]!));

  validPresets.forEach((preset, index) => {
    if (preset.max <= 0 || holds(preset, index)) return;
    const originalIndex = rows.length;
    rows.push({ ...preset, originalIndex, raw: { ...preset.raw } });
  });

  let displayIndex = 0;
  return rows.map((row) => ({
    ...row,
    displayIndex: row.max > 0 ? displayIndex++ : -1,
  }));
}

function counterField(template: RestTemplateDefinition, key: string): RestFieldDefinition | undefined {
  return template.fields.find((field) => field.key === key && field.type === 'counters');
}

function counterRowsForTarget(
  rows: readonly CounterRow[],
  filter: 'all' | readonly string[],
): CounterRow[] {
  return rows.filter((row) => row.max > 0 && (filter === 'all' || (row.reset !== null && filter.includes(row.reset))));
}

function normalizedCounterProperty(value: string): string {
  return value.toLowerCase().replace(/[_-]/g, '');
}

function counterReferenceValue(rows: readonly CounterRow[], path: readonly string[]): number | undefined {
  if (path.length === 1 || (path.length === 2 && normalizedCounterProperty(path[0] ?? '') === 'total')) {
    const property = normalizedCounterProperty(path.length === 1 ? path[0]! : path[1]!);
    const visible = rows.filter((row) => row.max > 0);
    const max = visible.reduce((sum, row) => sum + row.max, 0);
    const used = visible.reduce((sum, row) => sum + row.used, 0);
    const remaining = Math.max(0, max - used);
    if (property === 'count') return visible.length;
    if (property === 'max') return max;
    if (property === 'used' || property === 'spent') return used;
    if (property === 'remaining' || property === 'current' || property === 'available') return remaining;
    if (property === 'percent' || property === 'remainingpercent' || property === 'currentpercent' || property === 'availablepercent') {
      return max > 0 ? remaining / max * 100 : undefined;
    }
    if (property === 'usedpercent' || property === 'spentpercent') return max > 0 ? used / max * 100 : undefined;
    if (property === 'isfull') return Number(max > 0 && used === 0);
    if (property === 'isempty') return Number(max > 0 && remaining === 0);
    return undefined;
  }

  if (path.length !== 2 || !/^\d+$/.test(path[0] ?? '')) return undefined;
  const index = Number(path[0]);
  const row = rows.find((item) => item.originalIndex === index);
  if (!row) return undefined;
  const property = normalizedCounterProperty(path[1]!);
  if (property === 'max') return row.max;
  if (property === 'used' || property === 'spent') return row.used;
  if (property === 'remaining' || property === 'current' || property === 'available') return Math.max(0, row.max - row.used);
  if (property === 'percent' || property === 'remainingpercent' || property === 'currentpercent' || property === 'availablepercent') {
    return row.max > 0 ? Math.max(0, row.max - row.used) / row.max * 100 : undefined;
  }
  if (property === 'usedpercent' || property === 'spentpercent') return row.max > 0 ? row.used / row.max * 100 : undefined;
  if (property === 'isfull') return row.max > 0 ? Number(row.used === 0) : undefined;
  if (property === 'isempty') return row.max > 0 ? Number(row.used === row.max) : undefined;
  return undefined;
}

function nestedPath(data: Record<string, unknown>, path: string): unknown {
  if (Object.prototype.hasOwnProperty.call(data, path)) return data[path];
  let value: unknown = data;
  for (const segment of path.split('.')) {
    if (Array.isArray(value) && /^\d+$/.test(segment)) value = value[Number(segment)];
    else if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, segment)) value = value[segment];
    else return undefined;
  }
  return value;
}

function createFormulaLookup(
  template: RestTemplateDefinition,
  data: Record<string, unknown>,
  resolver?: RestNumericResolver,
): (path: string) => unknown {
  return (path) => {
    const [root, ...segments] = path.split('.');
    const field = template.fields.find((candidate) => candidate.key === root);
    if (field?.type === 'counters' && segments.length > 0) {
      const rows = effectiveCounterRows(data[field.key], field);
      return rows ? counterReferenceValue(rows, segments) : undefined;
    }
    const exactField = template.fields.find((candidate) => candidate.key === path);
    if (exactField && (exactField.type === 'number' || exactField.type === 'rating')) {
      // Preserve a known-but-unavailable numeric Field as null. The formula filler
      // reports it as an invalid value, rather than a missing Field reference.
      const resolved = numericValue(path, data, template, resolver);
      return resolved ?? Number.NaN;
    }
    const value = nestedPath(data, path);
    return typeof value === 'boolean' ? Number(value) : value;
  };
}

function cloneCounterRowsForWrite(rows: readonly CounterRow[]): Array<Record<string, unknown>> {
  const highest = rows.reduce((max, row) => Math.max(max, row.originalIndex), -1);
  const result: Array<Record<string, unknown>> = Array.from({ length: highest + 1 }, () => ({}));
  for (const row of rows) result[row.originalIndex] = { ...row.raw, name: row.name, max: row.max, used: row.used };
  return result;
}

function counterChangesFor(
  changes: Map<string, RestCounterChange>,
  field: RestFieldDefinition,
  before: readonly CounterRow[],
  after: readonly CounterRow[],
): void {
  for (const row of after) {
    if (row.max <= 0) continue;
    const old = before.find((candidate) => candidate.originalIndex === row.originalIndex);
    const from = old ? Math.max(0, old.max - old.used) : Math.max(0, row.max - row.used);
    const to = Math.max(0, row.max - row.used);
    if (from === to) continue;
    const key = `${field.key}:${row.displayIndex}`;
    const previous = changes.get(key);
    const label = after.filter((item) => item.max > 0).length > 1
      ? `${field.label || field.key} ${row.name}`
      : row.name || field.label || field.key;
    if (previous) previous.to = to;
    else changes.set(key, { field: field.key, label, row: row.displayIndex, from, to });
  }
}

function ruleField(rule: RestRule): string {
  return rule.target.field;
}

function skipRule(
  skipped: RestSkippedRule[],
  ref: string,
  field: string,
  label: string,
  reason: RestSkipReason,
  reference?: string,
): void {
  skipped.push({ ref, field, label, reason, ...(reference ? { reference } : {}) });
}

function evaluateRest(
  source: string,
  template: RestTemplateDefinition,
  formulaData: Record<string, unknown>,
  label: string,
  options: { roll?: RestFormulaRoller; resolveNumericField?: RestNumericResolver },
): { value: number } | { reason: RestSkipReason; reference?: string } {
  const result = evaluateForgeRestFormula(
    source,
    createFormulaLookup(template, formulaData, options.resolveNumericField),
    label,
    { roll: options.roll },
  );
  if ('value' in result) return result;
  if (result.reason === 'missing-reference') return { reason: 'missing-reference', ...(result.field ? { reference: result.field } : {}) };
  if (result.reason === 'not-whole') return { reason: 'invalid-reference-value', ...(result.field ? { reference: result.field } : {}) };
  if (result.reason === 'dice-roll-unavailable') return { reason: 'dice-roll-unavailable' };
  if (result.reason === 'roll-failed') return { reason: 'roll-failed' };
  return { reason: 'invalid-formula' };
}

function resourceSpendable(resource: EffectiveResource): number {
  return resource.direction === 'down'
    ? Math.max(0, resource.current)
    : Math.max(0, resource.max - resource.current);
}

function addResourceChange(
  changes: Map<string, RestResourceChange>,
  resource: EffectiveResource,
  from: number,
  to: number,
): void {
  if (from === to) return;
  const existing = changes.get(resource.field.key);
  if (existing) existing.to = to;
  else changes.set(resource.field.key, {
    field: resource.field.key,
    label: resource.field.label || resource.field.key,
    from,
    to,
    max: resource.max,
    direction: resource.direction,
  });
}

function selectedCounterRows(rows: readonly CounterRow[], filter: 'all' | readonly string[]): CounterRow[] {
  return rows.filter((row) => row.max > 0 && (filter === 'all' || (row.reset !== null && filter.includes(row.reset))));
}

function counterSpendable(rows: readonly CounterRow[], filter: 'all' | readonly string[]): number {
  return selectedCounterRows(rows, filter).reduce((sum, row) => sum + Math.max(0, row.max - row.used), 0);
}

function spendCounterSource(
  data: Record<string, unknown>,
  field: RestFieldDefinition,
  filter: 'all' | readonly string[],
  units: number,
  changes: Map<string, RestCounterChange>,
): number {
  const before = effectiveCounterRows(data[field.key], field);
  if (!before) return 0;
  let remaining = units;
  const updates = new Map<number, number>();
  for (const row of selectedCounterRows(before, filter)) {
    if (remaining <= 0) break;
    const spent = Math.min(remaining, Math.max(0, row.max - row.used));
    if (spent <= 0) continue;
    remaining -= spent;
    updates.set(row.originalIndex, row.used + spent);
  }
  if (updates.size === 0) return 0;
  const after = before.map((row) => {
    const used = updates.get(row.originalIndex);
    return used === undefined ? row : { ...row, used, raw: { ...row.raw, used } };
  });
  data[field.key] = cloneCounterRowsForWrite(after);
  counterChangesFor(changes, field, before, after);
  return units - remaining;
}

function spendResourceSource(
  data: Record<string, unknown>,
  formulaData: Record<string, unknown>,
  template: RestTemplateDefinition,
  fieldKey: string,
  units: number,
  definitions: readonly TrackedResourceDefinition[],
  numericResolver: RestNumericResolver | undefined,
  changes: Map<string, RestResourceChange>,
): number {
  const definition = definitions.find((candidate) => candidate.field.key === fieldKey);
  if (!definition) return 0;
  const resource = effectiveResource(data, formulaData, definition, template, numericResolver);
  if (!resource) return 0;
  const spent = Math.min(Math.max(0, Math.trunc(units)), resourceSpendable(resource));
  if (spent <= 0) return 0;
  const next = resource.direction === 'down' ? resource.current - spent : resource.current + spent;
  writeResourceCurrent(data, resource, next);
  addResourceChange(changes, resource, resource.current, Math.max(0, Math.min(resource.max, next)));
  return spent;
}

function spendSource(input: {
  data: Record<string, unknown>;
  formulaData: Record<string, unknown>;
  template: RestTemplateDefinition;
  source: RestTarget;
  units: number;
  definitions: readonly TrackedResourceDefinition[];
  numericResolver?: RestNumericResolver;
  counterChanges: Map<string, RestCounterChange>;
  resourceChanges: Map<string, RestResourceChange>;
}): number {
  if (input.source.kind === 'resource') {
    return spendResourceSource(
      input.data, input.formulaData, input.template, input.source.field, input.units,
      input.definitions, input.numericResolver, input.resourceChanges,
    );
  }
  const field = counterField(input.template, input.source.field);
  return field
    ? spendCounterSource(input.data, field, input.source.rows, input.units, input.counterChanges)
    : 0;
}

function requestedSpendUnits(spends: Readonly<Record<string, number>> | undefined, ref: string, most?: number, available = 0): number {
  const requested = spends?.[ref] ?? 0;
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > 1_000_000) {
    throw new Error(`Invalid spend amount for ${ref}.`);
  }
  return Math.min(requested, available, most ?? Number.POSITIVE_INFINITY);
}

function evaluateSpendEach(
  source: string,
  units: number,
  template: RestTemplateDefinition,
  formulaData: Record<string, unknown>,
  label: string,
  options: { roll?: RestFormulaRoller; resolveNumericField?: RestNumericResolver },
): { value: number } | { reason: RestSkipReason; reference?: string } {
  const filled = fillForgeRestFormula(source, createFormulaLookup(template, formulaData, options.resolveNumericField));
  if (!filled.ok) {
    const reference = 'field' in filled.problem ? filled.problem.field : undefined;
    if (filled.problem.kind === 'missing-reference') return { reason: 'missing-reference', ...(reference ? { reference } : {}) };
    if (filled.problem.kind === 'not-whole') return { reason: 'invalid-reference-value', ...(reference ? { reference } : {}) };
    return { reason: 'invalid-formula' };
  }
  const combined = combineForgeRestSpendFormula(filled, units);
  if (!combined.ok) return { reason: 'invalid-formula' };
  const result = evaluateFilledForgeRestFormula(combined, label, { roll: options.roll });
  if ('value' in result) return result;
  if (result.reason === 'roll-failed') return { reason: 'roll-failed' };
  if (result.reason === 'dice-roll-unavailable') return { reason: 'dice-roll-unavailable' };
  return { reason: 'invalid-formula' };
}

function applyResourceRule(input: {
  data: Record<string, unknown>;
  formulaData: Record<string, unknown>;
  template: RestTemplateDefinition;
  rule: RestRule;
  button: RestButton;
  ref: string;
  definitions: readonly TrackedResourceDefinition[];
  numericResolver?: RestNumericResolver;
  roll?: RestFormulaRoller;
  spends: Readonly<Record<string, number>>;
  counterChanges: Map<string, RestCounterChange>;
  changes: Map<string, RestResourceChange>;
  skipped: RestSkippedRule[];
}): void {
  const { data, formulaData, template, rule, button, ref, definitions, numericResolver, roll, spends, counterChanges, changes, skipped } = input;
  if (rule.target.kind !== 'resource') {
    skipRule(skipped, ref, ruleField(rule), ruleField(rule), 'unsupported-operation');
    return;
  }
  const definition = definitions.find((item) => item.field.key === rule.target.field);
  if (!definition) {
    const exists = template.fields.some((field) => field.key === rule.target.field);
    skipRule(skipped, ref, rule.target.field, rule.target.field, exists ? 'invalid-resource-track' : 'unknown-field');
    return;
  }
  let resource = effectiveResource(data, formulaData, definition, template, numericResolver);
  if (!resource) {
    skipRule(skipped, ref, rule.target.field, definition.field.label || rule.target.field, 'invalid-resource-value');
    return;
  }

  let next = resource.current;
  if (rule.does === 'full') {
    next = resource.direction === 'down' ? resource.max : 0;
  } else if (rule.does === 'amount') {
    const result = evaluateRest(rule.formula, template, formulaData, `${definition.field.label || rule.target.field} (${button.name})`, { roll, resolveNumericField: numericResolver });
    if (!('value' in result)) {
      skipRule(skipped, ref, rule.target.field, definition.field.label || rule.target.field, result.reason, result.reference);
      return;
    }
    const gain = Math.max(0, rule.min ?? 0, result.value);
    next = resource.direction === 'down' ? resource.current + gain : resource.current - gain;
  } else if (rule.does === 'share') {
    const share = rule.round === 'down' ? Math.floor(rule.share * resource.max) : Math.ceil(rule.share * resource.max);
    const gain = Math.max(rule.min ?? 0, share);
    next = resource.direction === 'down' ? resource.current + gain : resource.current - gain;
  } else if (rule.does === 'set') {
    const rawTo = typeof rule.to === 'number' ? rule.to : numericValue(rule.to.field, formulaData, template, numericResolver);
    const to = whole(rawTo);
    if (to === null) {
      skipRule(skipped, ref, definition.field.key, definition.field.label || definition.field.key, 'invalid-reference-value', typeof rule.to === 'object' ? rule.to.field : undefined);
      return;
    }
    next = to;
  } else if (rule.does === 'spend') {
    let available = 0;
    const sourceField = rule.from.field;
    if (rule.from.kind === 'counters') {
      const source = counterField(template, rule.from.field);
      const rows = source ? effectiveCounterRows(data[source.key], source) : null;
      if (!source || !rows) {
        skipRule(skipped, ref, rule.from.field, source?.label || rule.from.field, source ? 'invalid-counter-value' : 'unknown-field');
        return;
      }
      available = counterSpendable(rows, rule.from.rows);
    } else {
      const sourceDefinition = definitions.find((candidate) => candidate.field.key === rule.from.field);
      const source = sourceDefinition ? effectiveResource(data, formulaData, sourceDefinition, template, numericResolver) : null;
      if (!sourceDefinition || !source) {
        const exists = template.fields.some((field) => field.key === rule.from.field);
        skipRule(skipped, ref, rule.from.field, sourceDefinition?.field.label || rule.from.field, exists ? 'invalid-resource-track' : 'unknown-field');
        return;
      }
      available = resourceSpendable(source);
    }
    const units = requestedSpendUnits(spends, ref, rule.most, available);
    if (units <= 0) return;
    const sourceLabel = rule.from.kind === 'counters'
      ? counterField(template, rule.from.field)?.label || sourceField
      : definitions.find((candidate) => candidate.field.key === rule.from.field)?.field.label || sourceField;
    const outcome = evaluateSpendEach(rule.each, units, template, formulaData, `${sourceLabel} (${button.name})`, { roll, resolveNumericField: numericResolver });
    if (!('value' in outcome)) {
      skipRule(skipped, ref, definition.field.key, definition.field.label || definition.field.key, outcome.reason, outcome.reference);
      return;
    }
    const spent = spendSource({
      data, formulaData, template, source: rule.from, units, definitions,
      numericResolver, counterChanges, resourceChanges: changes,
    });
    if (spent <= 0) return;
    const refreshed = effectiveResource(data, formulaData, definition, template, numericResolver);
    if (refreshed) resource = refreshed;
    const gain = Math.max(0, outcome.value);
    next = resource.direction === 'down' ? resource.current + gain : resource.current - gain;
  } else {
    skipRule(skipped, ref, definition.field.key, definition.field.label || definition.field.key, 'unsupported-operation');
    return;
  }

  const clamped = Math.max(0, Math.min(resource.max, next));
  writeResourceCurrent(data, resource, clamped);
  addResourceChange(changes, resource, resource.current, clamped);
}

function applyCounterRule(input: {
  data: Record<string, unknown>;
  formulaData: Record<string, unknown>;
  template: RestTemplateDefinition;
  rule: RestRule;
  button: RestButton;
  ref: string;
  numericResolver?: RestNumericResolver;
  roll?: RestFormulaRoller;
  spends: Readonly<Record<string, number>>;
  definitions: readonly TrackedResourceDefinition[];
  resourceChanges: Map<string, RestResourceChange>;
  changes: Map<string, RestCounterChange>;
  skipped: RestSkippedRule[];
}): void {
  const { data, formulaData, template, rule, button, ref, numericResolver, roll, spends, definitions, resourceChanges, changes, skipped } = input;
  if (rule.target.kind !== 'counters') {
    skipRule(skipped, ref, ruleField(rule), ruleField(rule), 'unsupported-operation');
    return;
  }
  const field = counterField(template, rule.target.field);
  if (!field) {
    skipRule(skipped, ref, rule.target.field, rule.target.field, 'unknown-field');
    return;
  }
  const rows = effectiveCounterRows(data[field.key], field);
  if (!rows) {
    skipRule(skipped, ref, field.key, field.label || field.key, 'invalid-counter-value');
    return;
  }
  const selected = counterRowsForTarget(rows, rule.target.rows);
  const nextUsed = new Map<number, number>();

  if (rule.does === 'full') {
    for (const row of selected) {
      if (row.used <= 0) continue;
      if (!row.regain) {
        nextUsed.set(row.originalIndex, 0);
        continue;
      }
      const outcome = evaluateRest(row.regain, template, formulaData, `${row.name} (${button.name})`, { roll, resolveNumericField: numericResolver });
      if (!('value' in outcome)) {
        skipRule(skipped, ref, field.key, row.name || field.label || field.key, outcome.reason, outcome.reference);
        return;
      }
      nextUsed.set(row.originalIndex, Math.max(0, row.used - Math.max(0, outcome.value)));
    }
  } else if (rule.does === 'amount') {
    // Forge calculates/rolls one amount for the Counter Field, then applies it to every selected row.
    const outcome = evaluateRest(rule.formula, template, formulaData, `${field.label || field.key} (${button.name})`, { roll, resolveNumericField: numericResolver });
    if (!('value' in outcome)) {
      skipRule(skipped, ref, field.key, field.label || field.key, outcome.reason, outcome.reference);
      return;
    }
    const gain = Math.max(0, rule.min ?? 0, outcome.value);
    for (const row of selected) nextUsed.set(row.originalIndex, Math.max(0, row.used - gain));
  } else if (rule.does === 'share') {
    for (const row of selected) {
      const share = rule.round === 'down' ? Math.floor(rule.share * row.max) : Math.ceil(rule.share * row.max);
      const gain = Math.max(rule.min ?? 0, share);
      nextUsed.set(row.originalIndex, Math.max(0, Math.min(row.max, row.used - gain)));
    }
  } else if (rule.does === 'set') {
    const rawTo = typeof rule.to === 'number' ? rule.to : numericValue(rule.to.field, formulaData, template, numericResolver);
    const to = whole(rawTo);
    if (to === null) {
      skipRule(skipped, ref, field.key, field.label || field.key, 'invalid-reference-value', typeof rule.to === 'object' ? rule.to.field : undefined);
      return;
    }
    for (const row of selected) {
      const remaining = Math.max(0, Math.min(row.max, to));
      nextUsed.set(row.originalIndex, row.max - remaining);
    }
  } else if (rule.does === 'spend') {
    let available = 0;
    const sourceField = rule.from.field;
    if (rule.from.kind === 'counters') {
      const source = counterField(template, rule.from.field);
      const sourceRows = source ? effectiveCounterRows(data[source.key], source) : null;
      if (!source || !sourceRows) {
        skipRule(skipped, ref, rule.from.field, source?.label || rule.from.field, source ? 'invalid-counter-value' : 'unknown-field');
        return;
      }
      available = counterSpendable(sourceRows, rule.from.rows);
    } else {
      const sourceDefinition = definitions.find((candidate) => candidate.field.key === rule.from.field);
      const source = sourceDefinition ? effectiveResource(data, formulaData, sourceDefinition, template, numericResolver) : null;
      if (!sourceDefinition || !source) {
        const exists = template.fields.some((candidate) => candidate.key === rule.from.field);
        skipRule(skipped, ref, rule.from.field, sourceDefinition?.field.label || rule.from.field, exists ? 'invalid-resource-track' : 'unknown-field');
        return;
      }
      available = resourceSpendable(source);
    }
    const units = requestedSpendUnits(spends, ref, rule.most, available);
    if (units <= 0) return;
    const sourceLabel = rule.from.kind === 'counters'
      ? counterField(template, rule.from.field)?.label || sourceField
      : definitions.find((candidate) => candidate.field.key === rule.from.field)?.field.label || sourceField;
    const outcome = evaluateSpendEach(rule.each, units, template, formulaData, `${sourceLabel} (${button.name})`, { roll, resolveNumericField: numericResolver });
    if (!('value' in outcome)) {
      skipRule(skipped, ref, field.key, field.label || field.key, outcome.reason, outcome.reference);
      return;
    }
    const spent = spendSource({
      data, formulaData, template, source: rule.from, units, definitions,
      numericResolver, counterChanges: changes, resourceChanges,
    });
    if (spent <= 0) return;
    const refreshed = effectiveCounterRows(data[field.key], field);
    if (!refreshed) {
      skipRule(skipped, ref, field.key, field.label || field.key, 'invalid-counter-value');
      return;
    }
    for (const row of counterRowsForTarget(refreshed, rule.target.rows)) {
      nextUsed.set(row.originalIndex, Math.max(0, row.used - Math.max(0, outcome.value)));
    }
  } else {
    skipRule(skipped, ref, field.key, field.label || field.key, 'unsupported-operation');
    return;
  }

  if (nextUsed.size === 0) return;
  const beforeRows = rows;
  const nextRows = rows.map((row) => {
    const used = nextUsed.get(row.originalIndex);
    if (used === undefined) return row;
    return { ...row, used, raw: { ...row.raw, used } };
  });
  data[field.key] = cloneCounterRowsForWrite(nextRows);
  counterChangesFor(changes, field, beforeRows, nextRows);
}

/**
 * Calculates the Forge-compatible Rest operations: full, amount, share, set and spend.
 * The input is never mutated. Spend quantities are keyed by the same stable rule references
 * shown in the Rest chooser (always:index or pick:pickIndex:index).
 */
export function calculateForgeRest(input: {
  template: RestTemplateDefinition;
  data: Record<string, unknown>;
  button: RestButton;
  picks?: readonly RestChoicePick[];
  roll?: RestFormulaRoller;
  resolveNumericField?: RestNumericResolver;
  spends?: Readonly<Record<string, number>>;
}): RestCalculationResult {
  const data = cloneData(input.data);
  const formulaData = cloneData(input.data);
  const counterChanges = new Map<string, RestCounterChange>();
  const resourceChanges = new Map<string, RestResourceChange>();
  const skipped: RestSkippedRule[] = [];
  const formulaRolls: RestFormulaRollRecord[] = [];
  const roll: RestFormulaRoller | undefined = input.roll
    ? (formula, label) => {
      const total = input.roll!(formula, label);
      if (typeof total === 'number' && Number.isSafeInteger(total)) formulaRolls.push({ formula, label, total });
      return total;
    }
    : undefined;
  const definitions = trackedResourceDefinitions(input.template);
  const picks = input.picks ?? [];
  const spends = input.spends ?? {};
  if (!isRecord(spends) || Object.values(spends).some((value) => !Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 1_000_000)) {
    throw new Error('Rest spend selections must be non-negative safe integers.');
  }

  if (!validateRestChoicePicks(input.button.choices ?? [], picks)) {
    throw new Error('Rest choices are invalid or no longer match the current Template.');
  }

  const applyRules = (rules: readonly RestRule[], prefix: string): void => {
    rules.forEach((rule, index) => {
      const ref = `${prefix}:${index}`;
      if (rule.target.kind === 'resource') {
        applyResourceRule({
          data, formulaData, template: input.template, rule, button: input.button, ref,
          definitions, numericResolver: input.resolveNumericField, roll, spends,
          counterChanges, changes: resourceChanges, skipped,
        });
      } else {
        applyCounterRule({
          data, formulaData, template: input.template, rule, button: input.button, ref,
          numericResolver: input.resolveNumericField, roll, spends, definitions,
          resourceChanges, changes: counterChanges, skipped,
        });
      }
    });
  };

  applyRules(input.button.rules, 'always');
  picks.forEach((pick, pickIndex) => {
    const choice = input.button.choices?.find((candidate) => candidate.id === pick.choice);
    const action = choice?.actions.find((candidate) => candidate.id === pick.action);
    if (!action) {
      skipRule(skipped, `pick:${pickIndex}`, '', '', 'unknown-action');
      return;
    }
    if (pick.forOther === true && action.forOthers === true) {
      skipRule(skipped, `pick:${pickIndex}`, '', action.name, 'for-other-character');
      return;
    }
    applyRules(action.rules, `pick:${pickIndex}`);
  });

  return {
    data,
    counterChanges: [...counterChanges.values()].filter((change) => change.from !== change.to),
    resourceChanges: [...resourceChanges.values()].filter((change) => change.from !== change.to),
    formulaRolls,
    skipped,
  };
}

/** A Rest request may not commit if any rule was skipped, except intentional for-other picks. */
export function restCalculationHasBlockingSkips(result: RestCalculationResult): boolean {
  return result.skipped.some((item) => item.reason !== 'for-other-character');
}
