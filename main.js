"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// main.ts
var main_exports = {};
__export(main_exports, {
  default: () => DiceRollTogetherPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian2 = require("obsidian");

// src/views/DiceTogetherView.ts
var import_node_crypto5 = require("node:crypto");
var import_obsidian = require("obsidian");

// src/integration/statblock-forge/templateContracts.ts
var import_node_crypto = require("node:crypto");
var FORGE_GENERIC_ROLL_LINK_FIELD_KEY = "__forge_roll_link__";
function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function boundedText(value, max) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}
function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (isRecord(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
  return value;
}
function isForgeTemplateDiceSet(value) {
  if (!isRecord(value) || !boundedText(value.id, 128) || !boundedText(value.name, 40) || typeof value.builtIn !== "boolean" || value.source !== "template" && value.source !== "default-d20" || !Array.isArray(value.dice) || value.dice.length < 1 || value.dice.length > 6 || !["natural", "roll-under", "doubles", "high-total", "none"].includes(String(value.crit))) return false;
  let count = 0;
  for (const group of value.dice) {
    if (!isRecord(group) || !Number.isInteger(group.count) || Number(group.count) < 1 || Number(group.count) > 20 || !Number.isInteger(group.sides) || Number(group.sides) < 2 || Number(group.sides) > 999 || group.name !== void 0 && !boundedText(group.name, 40) || group.colour !== void 0 && (typeof group.colour !== "string" || !/^#[0-9a-f]{6}$/i.test(group.colour))) return false;
    count += Number(group.count);
  }
  if (count > 20) return false;
  if (value.explode !== void 0) {
    const e = value.explode;
    if (!isRecord(e) || e.dice !== "default" && e.dice !== "all" || typeof e.repeats !== "boolean" || !Number.isInteger(e.highFaces) || Number(e.highFaces) < 1 || Number(e.highFaces) > 99 || !Number.isInteger(e.lowFaces) || Number(e.lowFaces) < 0 || Number(e.lowFaces) > 99) return false;
  }
  for (const key of ["advantage", "disadvantage"]) {
    const rule = value[key];
    if (rule === void 0) continue;
    if (!isRecord(rule)) return false;
    if (rule.kind === "keep") {
      if (rule.tensOnly !== void 0 && rule.tensOnly !== true) return false;
    } else if (rule.kind === "number") {
      if (!Number.isInteger(rule.value) || Number(rule.value) < 1 || Number(rule.value) > 99) return false;
    } else if (rule.kind === "die") {
      if (!Number.isInteger(rule.sides) || Number(rule.sides) < 2 || Number(rule.sides) > 999 || rule.name !== void 0 && !boundedText(rule.name, 40) || rule.colour !== void 0 && (typeof rule.colour !== "string" || !/^#[0-9a-f]{6}$/i.test(rule.colour))) return false;
    } else return false;
  }
  return true;
}
function computeForgeTemplateExecutionFingerprint(input) {
  const payload = {
    templateId: input.templateId,
    diceSetId: input.diceSetId,
    fieldKeys: input.fieldKeys,
    fields: input.fields,
    diceFields: input.diceFields,
    recovery: input.recovery,
    layoutBlocks: input.layoutBlocks
  };
  return (0, import_node_crypto.createHash)("sha256").update(JSON.stringify(stableValue(payload)), "utf8").digest("hex");
}
function computeForgeTemplateDiceSetFingerprint(diceSet) {
  return (0, import_node_crypto.createHash)("sha256").update(JSON.stringify(stableValue(diceSet)), "utf8").digest("hex");
}
function computeLegacyForgeTemplateExecutionFingerprint(input) {
  const payload = {
    templateId: input.templateId,
    fieldKeys: input.fieldKeys,
    fields: input.fields,
    diceFields: input.diceFields,
    diceSet: input.diceSet,
    recovery: input.recovery,
    layoutBlocks: input.layoutBlocks
  };
  return (0, import_node_crypto.createHash)("sha256").update(JSON.stringify(stableValue(payload)), "utf8").digest("hex");
}
function computeForgeTemplateRestFingerprint(input) {
  const payload = {
    templateId: input.templateId,
    fieldKeys: input.fieldKeys,
    fields: input.fields,
    recovery: input.recovery,
    layoutBlocks: input.layoutBlocks,
    headerHitPoints: input.headerHitPoints
  };
  return (0, import_node_crypto.createHash)("sha256").update(JSON.stringify(stableValue(payload)), "utf8").digest("hex");
}
function diagnoseForgeTemplateRollContract(value) {
  const issues = [];
  if (!isRecord(value)) return ["The Forge API returned no contract object."];
  if (value.version !== 3) issues.push(`Contract version is ${String(value.version)}; expected version 3.`);
  if (!boundedText(value.templateId, 128)) issues.push("Template ID is missing or invalid.");
  if (!boundedText(value.templateName, 120)) issues.push("Template name is missing or invalid.");
  if (typeof value.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.fingerprint)) issues.push("Execution fingerprint is missing or is not a 64-character SHA-256 digest.");
  if (typeof value.restFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.restFingerprint)) issues.push("Rest fingerprint is missing or is not a 64-character SHA-256 digest.");
  if (value.diceSetId !== null && !boundedText(value.diceSetId, 128)) issues.push("Template Dice Set ID is missing or invalid.");
  if (typeof value.diceSetFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.diceSetFingerprint)) issues.push("Dice Set integrity fingerprint is missing or invalid.");
  if (value.diceSetAvailable !== true) issues.push("The GM does not have a locally resolved Dice Set for this Template. The GM must install or repair the referenced custom Set Dice JSON.");
  if (value.headerHitPoints !== null && !isRecord(value.headerHitPoints)) issues.push("Rest hit-point header configuration is malformed.");
  if (!Array.isArray(value.fieldKeys) || value.fieldKeys.length > 128) issues.push("Field key list is missing or exceeds 128 entries.");
  else {
    if (value.fieldKeys.some((key) => !boundedText(key, 100))) issues.push("One or more Field keys are invalid or too long.");
    if (new Set(value.fieldKeys).size !== value.fieldKeys.length) issues.push("Field key list contains duplicates.");
  }
  if (!Array.isArray(value.fields) || value.fields.length > 128 || !value.fields.every(isRecord)) issues.push("Field definitions are missing, malformed or exceed 128 entries.");
  if (!Array.isArray(value.diceFields) || value.diceFields.length > 64) issues.push("Dice Formula list is missing or exceeds 64 entries.");
  if (!isForgeTemplateDiceSet(value.diceSet)) issues.push("Dice Set profile is missing or invalid (check its ID, dice groups, critical mode, explosions and advantage rules).");
  if (!Array.isArray(value.recovery) || value.recovery.length > 6) issues.push("Rest definitions are missing or exceed six buttons.");
  if (!Array.isArray(value.layoutBlocks) || value.layoutBlocks.length > 128 || !value.layoutBlocks.every(isRecord)) issues.push("Execution layout block list is malformed or exceeds 128 entries.");
  if (Array.isArray(value.diceFields)) {
    const seen = /* @__PURE__ */ new Set();
    for (const item of value.diceFields) {
      if (!isRecord(item) || !boundedText(item.fieldKey, 100) || !boundedText(item.label, 80) || typeof item.formula !== "string" || item.formula.length < 1 || item.formula.length > 500 || !Array.isArray(item.references) || item.references.length > 80 || item.references.some((ref) => !boundedText(ref, 120))) {
        issues.push("One or more executable Dice Fields are malformed or exceed their limits.");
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
        templateId: value.templateId,
        fieldKeys: value.fieldKeys,
        fields: value.fields,
        diceSetId: value.diceSetId,
        diceFields: value.diceFields,
        recovery: value.recovery,
        layoutBlocks: value.layoutBlocks
      });
      if (value.fingerprint !== expected) issues.push("SHA-256 Template execution fingerprint does not match the returned .forgetemplate contents.");
      if (value.diceSetFingerprint !== computeForgeTemplateDiceSetFingerprint(value.diceSet)) issues.push("SHA-256 Dice Set integrity fingerprint does not match the GM-resolved Set Dice contents.");
      const expectedDiceSetId = value.diceSetId === null ? "builtin:d20" : value.diceSetId;
      const expectedDiceSetSource = value.diceSetId === null ? "default-d20" : "template";
      const set2 = value.diceSet;
      if (set2.id !== expectedDiceSetId || set2.source !== expectedDiceSetSource) issues.push("The resolved Dice Set does not match the Dice Set ID selected in the Template.");
      const expectedRest = computeForgeTemplateRestFingerprint({
        templateId: value.templateId,
        fieldKeys: value.fieldKeys,
        fields: value.fields,
        recovery: value.recovery,
        layoutBlocks: value.layoutBlocks,
        headerHitPoints: value.headerHitPoints
      });
      if (value.restFingerprint !== expectedRest) issues.push("SHA-256 Rest fingerprint does not match the Rest-relevant Template contents.");
    } catch {
      issues.push("The execution fingerprint could not be recomputed from the returned contract.");
    }
  }
  if (issues.length === 0) {
    const size = new TextEncoder().encode(JSON.stringify(value)).length;
    if (size > 512 * 1024) issues.push(`Contract size is ${size} bytes; maximum is 524288 bytes.`);
  }
  return issues;
}
function isForgeTemplateRollContract(value) {
  if (!isRecord(value) || value.version !== 3 || !boundedText(value.templateId, 128) || !boundedText(value.templateName, 120) || typeof value.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.fingerprint) || typeof value.restFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.restFingerprint) || value.diceSetId !== null && !boundedText(value.diceSetId, 128) || typeof value.diceSetFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.diceSetFingerprint) || typeof value.diceSetAvailable !== "boolean" || value.headerHitPoints !== null && !isRecord(value.headerHitPoints) || !Array.isArray(value.fieldKeys) || value.fieldKeys.length > 128 || value.fieldKeys.some((key) => !boundedText(key, 100)) || new Set(value.fieldKeys).size !== value.fieldKeys.length || !Array.isArray(value.fields) || value.fields.length > 128 || !value.fields.every(isRecord) || !Array.isArray(value.diceFields) || value.diceFields.length > 64 || !isForgeTemplateDiceSet(value.diceSet) || !Array.isArray(value.recovery) || value.recovery.length > 6 || !Array.isArray(value.layoutBlocks) || value.layoutBlocks.length > 128 || !value.layoutBlocks.every(isRecord)) return false;
  const diceKeys = /* @__PURE__ */ new Set();
  for (const item of value.diceFields) {
    if (!isRecord(item) || !boundedText(item.fieldKey, 100) || !boundedText(item.label, 80) || typeof item.formula !== "string" || item.formula.length < 1 || item.formula.length > 500 || !Array.isArray(item.references) || item.references.length > 80 || item.references.some((ref) => !boundedText(ref, 120)) || diceKeys.has(item.fieldKey)) return false;
    diceKeys.add(item.fieldKey);
  }
  const size = new TextEncoder().encode(JSON.stringify(value)).length;
  if (size > 512 * 1024) return false;
  const executionMatches = value.fingerprint === computeForgeTemplateExecutionFingerprint({
    templateId: value.templateId,
    diceSetId: value.diceSetId,
    fieldKeys: value.fieldKeys,
    fields: value.fields,
    diceFields: value.diceFields,
    recovery: value.recovery,
    layoutBlocks: value.layoutBlocks
  });
  const diceSetMatches = value.diceSetFingerprint === computeForgeTemplateDiceSetFingerprint(value.diceSet) && value.diceSet.id === (value.diceSetId === null ? "builtin:d20" : value.diceSetId) && value.diceSet.source === (value.diceSetId === null ? "default-d20" : "template");
  const restMatches = value.restFingerprint === computeForgeTemplateRestFingerprint({
    templateId: value.templateId,
    fieldKeys: value.fieldKeys,
    fields: value.fields,
    recovery: value.recovery,
    layoutBlocks: value.layoutBlocks,
    headerHitPoints: value.headerHitPoints
  });
  return executionMatches && diceSetMatches && restMatches;
}
function migrateLegacyForgeTemplateRollContract(value) {
  if (!isRecord(value) || value.version !== 2 || !boundedText(value.templateId, 128) || !boundedText(value.templateName, 120) || typeof value.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.fingerprint) || typeof value.restFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.restFingerprint) || value.headerHitPoints !== null && !isRecord(value.headerHitPoints) || !Array.isArray(value.fieldKeys) || value.fieldKeys.length > 128 || value.fieldKeys.some((key) => !boundedText(key, 100)) || new Set(value.fieldKeys).size !== value.fieldKeys.length || !Array.isArray(value.fields) || value.fields.length > 128 || !value.fields.every(isRecord) || !Array.isArray(value.diceFields) || value.diceFields.length > 64 || !isForgeTemplateDiceSet(value.diceSet) || !Array.isArray(value.recovery) || value.recovery.length > 6 || !Array.isArray(value.layoutBlocks) || value.layoutBlocks.length > 128 || !value.layoutBlocks.every(isRecord)) return null;
  const diceKeys = /* @__PURE__ */ new Set();
  for (const item of value.diceFields) {
    if (!isRecord(item) || !boundedText(item.fieldKey, 100) || !boundedText(item.label, 80) || typeof item.formula !== "string" || item.formula.length < 1 || item.formula.length > 500 || !Array.isArray(item.references) || item.references.length > 80 || item.references.some((ref) => !boundedText(ref, 120)) || diceKeys.has(item.fieldKey)) return null;
    diceKeys.add(item.fieldKey);
  }
  const oldExpected = computeLegacyForgeTemplateExecutionFingerprint({
    templateId: value.templateId,
    fieldKeys: value.fieldKeys,
    fields: value.fields,
    diceFields: value.diceFields,
    diceSet: value.diceSet,
    recovery: value.recovery,
    layoutBlocks: value.layoutBlocks
  });
  const restExpected = computeForgeTemplateRestFingerprint({
    templateId: value.templateId,
    fieldKeys: value.fieldKeys,
    fields: value.fields,
    recovery: value.recovery,
    layoutBlocks: value.layoutBlocks,
    headerHitPoints: value.headerHitPoints
  });
  if (value.fingerprint !== oldExpected || value.restFingerprint !== restExpected) return null;
  const diceSet = value.diceSet;
  const diceSetId = diceSet.source === "template" ? diceSet.id : null;
  return {
    ...value,
    version: 3,
    diceSetId,
    diceSetFingerprint: computeForgeTemplateDiceSetFingerprint(diceSet),
    diceSetAvailable: true,
    fingerprint: computeForgeTemplateExecutionFingerprint({
      templateId: value.templateId,
      diceSetId,
      fieldKeys: value.fieldKeys,
      fields: value.fields,
      diceFields: value.diceFields,
      recovery: value.recovery,
      layoutBlocks: value.layoutBlocks
    })
  };
}

// src/integration/statblock-forge/contracts.ts
var STATBLOCK_FORGE_PLUGIN_ID = "statblock-forge";
var STATBLOCK_FORGE_API_NAME = "dice-roll-together";
var STATBLOCK_FORGE_API_VERSION = 3;
function isCompatibleForgeApi(value) {
  if (!value || typeof value !== "object") return false;
  const api = value;
  return api.apiVersion === STATBLOCK_FORGE_API_VERSION && typeof api.listTemplateRollContracts === "function" && typeof api.getTemplateRollContract === "function" && typeof api.listCharacters === "function" && typeof api.prepareDiceFieldRoll === "function" && typeof api.resolveRestNumericFields === "function" && typeof api.readCharacter === "function" && typeof api.findRestReceipt === "function" && typeof api.commitRest === "function";
}

// src/rest/model.ts
var REST_LIMITS = Object.freeze({
  buttons: 6,
  rulesPerButton: 16,
  choicesPerButton: 8,
  actionsPerChoice: 8,
  picksPerChoice: 6,
  nameLength: 100,
  actionTextLength: 400,
  formulaLength: 100,
  number: 1e6
});
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isShortText(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= REST_LIMITS.nameLength;
}
function isOptionalWhole(value, minimum) {
  return value === void 0 || Number.isSafeInteger(value) && Number(value) >= minimum && Number(value) <= REST_LIMITS.number;
}
function isTarget(value) {
  if (!isRecord2(value) || !isShortText(value.field)) return false;
  if (value.kind === "resource") return true;
  if (value.kind !== "counters") return false;
  if (value.rows === "all") return true;
  return Array.isArray(value.rows) && value.rows.every(isShortText) && new Set(value.rows).size === value.rows.length && value.rows.length <= REST_LIMITS.buttons;
}
function isRule(value) {
  if (!isRecord2(value) || !isTarget(value.target) || typeof value.does !== "string") return false;
  switch (value.does) {
    case "full":
      return true;
    case "amount":
      return typeof value.formula === "string" && value.formula.trim().length > 0 && value.formula.length <= REST_LIMITS.formulaLength && isOptionalWhole(value.min, 0);
    case "share":
      return (value.share === 0.25 || value.share === 0.5) && (value.round === "down" || value.round === "up") && isOptionalWhole(value.min, 0);
    case "set":
      return Number.isSafeInteger(value.to) && Number(value.to) >= 0 && Number(value.to) <= REST_LIMITS.number || isRecord2(value.to) && isShortText(value.to.field);
    case "spend":
      return isTarget(value.from) && typeof value.each === "string" && value.each.trim().length > 0 && value.each.length <= REST_LIMITS.formulaLength && isOptionalWhole(value.most, 1);
    default:
      return false;
  }
}
function parseRuleArray(value, path, issues) {
  if (!Array.isArray(value)) {
    issues.push({ path, code: "rules-not-array", message: "Rules must be an array." });
    return [];
  }
  if (value.length > REST_LIMITS.rulesPerButton) {
    issues.push({ path, code: "too-many-rules", message: `A maximum of ${REST_LIMITS.rulesPerButton} rules is supported.` });
  }
  return value.slice(0, REST_LIMITS.rulesPerButton).flatMap((rule, index) => {
    if (!isRule(rule)) {
      issues.push({ path: `${path}[${index}]`, code: "invalid-rule", message: "This recovery rule is not supported." });
      return [];
    }
    return [structuredClone(rule)];
  });
}
function readRestButtons(raw) {
  const issues = [];
  if (!Array.isArray(raw)) return { buttons: [], issues };
  if (raw.length > REST_LIMITS.buttons) {
    issues.push({ path: "recovery", code: "too-many-buttons", message: `A maximum of ${REST_LIMITS.buttons} Rest buttons is supported.` });
  }
  const seenButtons = /* @__PURE__ */ new Set();
  const buttons = [];
  raw.slice(0, REST_LIMITS.buttons).forEach((candidate, buttonIndex) => {
    const path = `recovery[${buttonIndex}]`;
    if (!isRecord2(candidate) || !isShortText(candidate.id) || !isShortText(candidate.name)) {
      issues.push({ path, code: "invalid-button", message: "Rest button requires a stable ID and a name." });
      return;
    }
    if (seenButtons.has(candidate.id)) {
      issues.push({ path, code: "duplicate-button-id", message: "Rest button IDs must be unique." });
      return;
    }
    seenButtons.add(candidate.id);
    const rules = parseRuleArray(candidate.rules, `${path}.rules`, issues);
    const button2 = { id: candidate.id, name: candidate.name.trim(), rules };
    if (Array.isArray(candidate.choices)) {
      if (candidate.choices.length > REST_LIMITS.choicesPerButton) {
        issues.push({ path: `${path}.choices`, code: "too-many-choices", message: `A maximum of ${REST_LIMITS.choicesPerButton} choice steps is supported.` });
      }
      const choiceIds = /* @__PURE__ */ new Set();
      button2.choices = candidate.choices.slice(0, REST_LIMITS.choicesPerButton).flatMap((rawChoice, choiceIndex) => {
        const choicePath = `${path}.choices[${choiceIndex}]`;
        if (!isRecord2(rawChoice) || !isShortText(rawChoice.id) || !isShortText(rawChoice.prompt) || !Number.isInteger(rawChoice.min) || Number(rawChoice.min) < 0 || Number(rawChoice.min) > REST_LIMITS.picksPerChoice || !Number.isInteger(rawChoice.max) || Number(rawChoice.max) < 1 || Number(rawChoice.max) > REST_LIMITS.picksPerChoice || !Array.isArray(rawChoice.actions) || Number(rawChoice.min) > Number(rawChoice.max)) {
          issues.push({ path: choicePath, code: "invalid-choice", message: "Choice step has invalid identifiers, prompt or pick limits." });
          return [];
        }
        if (choiceIds.has(rawChoice.id)) {
          issues.push({ path: choicePath, code: "duplicate-choice-id", message: "Choice IDs must be unique within a Rest button." });
          return [];
        }
        choiceIds.add(rawChoice.id);
        if (rawChoice.actions.length === 0 || rawChoice.actions.length > REST_LIMITS.actionsPerChoice) {
          issues.push({ path: `${choicePath}.actions`, code: "invalid-action-count", message: `A choice must contain 1 to ${REST_LIMITS.actionsPerChoice} actions.` });
          return [];
        }
        const actionIds = /* @__PURE__ */ new Set();
        const actions = rawChoice.actions.flatMap((rawAction, actionIndex) => {
          const actionPath = `${choicePath}.actions[${actionIndex}]`;
          if (!isRecord2(rawAction) || !isShortText(rawAction.id) || !isShortText(rawAction.name) || !Array.isArray(rawAction.rules)) {
            issues.push({ path: actionPath, code: "invalid-action", message: "Action requires a stable ID, name and rules array." });
            return [];
          }
          if (actionIds.has(rawAction.id)) {
            issues.push({ path: actionPath, code: "duplicate-action-id", message: "Action IDs must be unique within a choice." });
            return [];
          }
          actionIds.add(rawAction.id);
          if (rawAction.text !== void 0 && (typeof rawAction.text !== "string" || rawAction.text.length > REST_LIMITS.actionTextLength)) {
            issues.push({ path: `${actionPath}.text`, code: "invalid-action-text", message: "Action description is too long." });
            return [];
          }
          return [{
            id: rawAction.id,
            name: rawAction.name.trim(),
            ...typeof rawAction.text === "string" && rawAction.text.trim() ? { text: rawAction.text.trim() } : {},
            rules: parseRuleArray(rawAction.rules, `${actionPath}.rules`, issues),
            ...rawAction.forOthers === true ? { forOthers: true } : {}
          }];
        });
        const repeat = rawChoice.repeat === true;
        if (!repeat && Number(rawChoice.min) > actions.length) {
          issues.push({ path: choicePath, code: "min-exceeds-actions", message: "Minimum picks exceeds the number of distinct actions." });
          return [];
        }
        return [{
          id: rawChoice.id,
          prompt: rawChoice.prompt.trim(),
          min: Number(rawChoice.min),
          max: repeat ? Number(rawChoice.max) : Math.min(Number(rawChoice.max), actions.length),
          ...repeat ? { repeat: true } : {},
          actions
        }];
      });
      if (button2.choices.length === 0) delete button2.choices;
    }
    buttons.push(button2);
  });
  return { buttons, issues };
}
function validateRestChoicePicks(choices, picks) {
  const byId = new Map(choices.map((choice) => [choice.id, choice]));
  const selected = /* @__PURE__ */ new Map();
  for (const pick of picks) {
    const choice = byId.get(pick.choice);
    const action = choice?.actions.find((item) => item.id === pick.action);
    if (!choice || !action || pick.forOther === true && action.forOthers !== true) return false;
    if (pick.targetCharacterId !== void 0 && (pick.forOther !== true || typeof pick.targetCharacterId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pick.targetCharacterId))) return false;
    const list = selected.get(choice.id) ?? [];
    list.push(action.id);
    selected.set(choice.id, list);
  }
  return choices.every((choice) => {
    const chosen = selected.get(choice.id) ?? [];
    if (chosen.length < choice.min || chosen.length > choice.max) return false;
    return choice.repeat === true || new Set(chosen).size === chosen.length;
  });
}

// src/rest/workspace.ts
var import_node_crypto3 = require("node:crypto");

// src/core/formula/arithmetic.ts
function evaluateIntegerArithmetic(source, maximum = 1e9) {
  const clean = source.replace(/[\s\r\n]+/g, "");
  if (!clean || clean.length > 120) return null;
  const tokens = clean.match(/\d+(?:\.\d+)?|[()+*/%\-]/g) ?? [];
  if (tokens.join("") !== clean) return null;
  let cursor = 0;
  const primary = () => {
    const token = tokens[cursor];
    if (token === "+" || token === "-") {
      cursor += 1;
      const next = primary();
      return next === null ? null : token === "-" ? -next : next;
    }
    if (token === "(") {
      cursor += 1;
      const value2 = expression();
      if (tokens[cursor] !== ")") return null;
      cursor += 1;
      return value2;
    }
    if (!token || !/^\d+(?:\.\d+)?$/.test(token)) return null;
    cursor += 1;
    const value = Number(token);
    return Number.isFinite(value) ? value : null;
  };
  const product = () => {
    let value = primary();
    while (value !== null && ["*", "/", "%"].includes(tokens[cursor] ?? "")) {
      const operator = tokens[cursor++];
      const right = primary();
      if (right === null || (operator === "/" || operator === "%") && right === 0) return null;
      value = operator === "*" ? value * right : operator === "/" ? value / right : value % right;
      if (!Number.isFinite(value) || Math.abs(value) > maximum) return null;
    }
    return value;
  };
  const expression = () => {
    let value = product();
    while (value !== null && ["+", "-"].includes(tokens[cursor] ?? "")) {
      const operator = tokens[cursor++];
      const right = product();
      if (right === null) return null;
      value = operator === "+" ? value + right : value - right;
      if (!Number.isFinite(value) || Math.abs(value) > maximum) return null;
    }
    return value;
  };
  const result = expression();
  return cursor === tokens.length && result !== null && Number.isSafeInteger(result) && Math.abs(result) <= maximum ? result : null;
}
function normalizeDynamicDiceExpressions(source) {
  let text = source.replace(/[\r\n]+/g, " ");
  const modifierNames = ["kh", "kl", "dh", "dl", "ro", "rr", "xo", "cs", "cf", "k", "h", "l", "r", "x"];
  let output = "";
  let cursor = 0;
  while (cursor < text.length) {
    const modifier = modifierNames.find((name) => text.slice(cursor, cursor + name.length).toLowerCase() === name && (cursor === 0 || !/[A-Za-z]/.test(text[cursor - 1] ?? "")));
    if (!modifier) {
      output += text[cursor++];
      continue;
    }
    let open = cursor + modifier.length;
    while (/[ \t]/.test(text[open] ?? "")) open += 1;
    const comparator = /^(?:>=|<=|>|<|=)/.exec(text.slice(open))?.[0] ?? "";
    if (comparator) {
      open += comparator.length;
      while (/[ \t]/.test(text[open] ?? "")) open += 1;
    }
    if (text[open] !== "(") {
      output += text.slice(cursor, open);
      cursor = open;
      continue;
    }
    const close = findMatchingParen(text, open);
    if (close < 0) return null;
    const value = evaluateIntegerArithmetic(text.slice(open + 1, close));
    if (value === null || value < 0 || value > 999) return null;
    output += `${modifier}${comparator}${value}`;
    cursor = close + 1;
  }
  text = output;
  output = "";
  cursor = 0;
  while (cursor < text.length) {
    if (text[cursor] !== "(") {
      output += text[cursor++];
      continue;
    }
    const close = findMatchingParen(text, cursor);
    if (close < 0) {
      output += text[cursor++];
      continue;
    }
    let after = close + 1;
    while (/[ \t]/.test(text[after] ?? "")) after += 1;
    if (!/[dD]/.test(text[after] ?? "")) {
      output += text.slice(cursor, close + 1);
      cursor = close + 1;
      continue;
    }
    const count = evaluateIntegerArithmetic(text.slice(cursor + 1, close), 999);
    if (count === null || count < 0) return null;
    output += String(count);
    cursor = close + 1;
  }
  return output;
}
function findMatchingParen(source, open) {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "(") depth += 1;
    else if (source[index] === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

// src/core/formula/types.ts
var FORGE_FORMULA_LIMITS = Object.freeze({
  characters: 100,
  completed: 160,
  terms: 20,
  dice: 100,
  faces: 1e3,
  depth: 8,
  total: 1e9,
  explosionsPerDie: 10
});

// src/core/formula/parser.ts
function normalizeForgeDiceText(source) {
  return source.replace(/[\u2212\u2013]/g, "-").replace(/×/g, "*").replace(/\+[ \t]*-/g, "-").replace(/([0-9)])\s+(?=[dD]\s*(?:\d|%|[fF]))/g, "$1").replace(/([dD])\s+(?=\d|%|[fF])/g, "$1");
}
function splitWrittenAdvantage(source) {
  const match = /(?:^|[ \t]+)(adv|dis)[ \t]*$/i.exec(source);
  if (!match) return { formula: source, requestedAdvantage: null };
  return {
    formula: source.slice(0, match.index).trimEnd(),
    requestedAdvantage: match[1].toLowerCase() === "adv" ? "advantage" : "disadvantage"
  };
}
var Reader = class {
  cursor = 0;
  depth = 0;
  text;
  terms = [];
  constructor(text) {
    this.text = text;
  }
  read() {
    this.skipWhitespace();
    const result = this.expression();
    this.skipWhitespace();
    if (this.cursor !== this.text.length) throw new ParseFailure("syntax");
    return result;
  }
  expression() {
    let node2;
    const sign2 = this.take("+", "-");
    if (sign2) this.skipWhitespace();
    const first = this.product();
    node2 = sign2 === "-" ? { kind: "negate", operand: first } : first;
    for (let op = this.take("+", "-"); op; op = this.take("+", "-")) {
      this.skipWhitespace();
      node2 = { kind: "operation", operator: op, left: node2, right: this.product() };
    }
    return node2;
  }
  product() {
    let node2 = this.factor();
    for (let op = this.take("*", "/"); op; op = this.take("*", "/")) {
      this.skipWhitespace();
      const right = this.factor();
      if (op === "/" && right.kind === "term" && right.term.kind === "constant" && right.term.value === 0) {
        throw new ParseFailure("syntax");
      }
      node2 = { kind: "operation", operator: op, left: node2, right };
    }
    return node2;
  }
  factor() {
    if (this.text[this.cursor] === "(") {
      const counted = this.readCountedDice();
      if (counted) return counted;
      this.cursor += 1;
      if (++this.depth > FORGE_FORMULA_LIMITS.depth) throw new ParseFailure("depth");
      this.skipWhitespace();
      const inner = this.expression();
      this.skipWhitespace();
      if (this.text[this.cursor] !== ")") throw new ParseFailure("syntax");
      this.cursor += 1;
      this.depth -= 1;
      this.skipWhitespace();
      return inner;
    }
    const term = this.readTerm();
    this.terms.push(term);
    this.skipWhitespace();
    return { kind: "term", term };
  }
  readCountedDice() {
    const start = this.cursor;
    let nesting = 0;
    let close = -1;
    for (let index = start; index < this.text.length; index += 1) {
      if (this.text[index] === "(") nesting += 1;
      else if (this.text[index] === ")") {
        nesting -= 1;
        if (nesting === 0) {
          close = index;
          break;
        }
      }
    }
    if (close < 0) return null;
    let diceStart = close + 1;
    while (/[ \t]/.test(this.text[diceStart] ?? "")) diceStart += 1;
    if (!/[dD]/.test(this.text[diceStart] ?? "")) return null;
    const countText = this.text.slice(start + 1, close);
    const count = evaluateIntegerArithmetic(countText, 999);
    if (count === null || count < 0 || count > 999) throw new ParseFailure("dice");
    this.cursor = diceStart;
    const term = this.readTerm(count);
    if (term.kind !== "dice") throw new ParseFailure("syntax");
    this.terms.push(term);
    this.skipWhitespace();
    return { kind: "term", term };
  }
  readTerm(forcedCount) {
    const rest = this.text.slice(this.cursor);
    const diceMatch = /^(\d{0,3})[dD](?:(\d{1,4})|(%)|([fF]))/.exec(rest);
    if (diceMatch) {
      this.cursor += diceMatch[0].length;
      const fate = Boolean(diceMatch[4]);
      const faces = fate ? 1 : diceMatch[3] ? 100 : Number(diceMatch[2]);
      const count = forcedCount ?? Number(diceMatch[1] || "1");
      const term2 = { kind: "dice", count, faces, ...fate ? { fate: true } : {} };
      const reroll = this.match(/^r([or]?)(?:(<=|>=|<|>)?(\d{1,4}))?/);
      if (reroll) {
        const kind = reroll[1] ?? "";
        term2.reroll = {
          when: { operator: reroll[2] ?? "=", value: reroll[3] === void 0 ? 1 : Number(reroll[3]) },
          limit: kind === "r" ? FORGE_FORMULA_LIMITS.explosionsPerDie : 1
        };
      }
      const bang = this.match(/^!{1,2}(i|\d{1,2})?/);
      const explode = bang ?? this.match(/^x(o?)(?:(>=|>)(\d{1,4}))?/);
      if (explode) {
        if (explode[0].startsWith("!")) {
          const limitToken = explode[1];
          term2.explode = {
            when: { operator: ">=", value: faces },
            limit: limitToken === "i" ? FORGE_FORMULA_LIMITS.explosionsPerDie : Number(limitToken ?? "1")
          };
        } else {
          const once = explode[1] === "o";
          const operator = explode[2] ?? ">=";
          const target = explode[3] === void 0 ? faces : Number(explode[3]) + (operator === ">" ? 1 : 0);
          term2.explode = { when: { operator: ">=", value: target }, limit: once ? 1 : FORGE_FORMULA_LIMITS.explosionsPerDie };
        }
      }
      const keep = this.match(/^([kd])([hl]?)(\d{1,3})?/);
      if (keep) {
        const isKeep = keep[1] === "k";
        const direction = keep[2] ?? "";
        term2.keep = {
          mode: isKeep ? "keep" : "drop",
          end: direction === "h" || direction === "" && isKeep ? "highest" : "lowest",
          count: Number(keep[3] ?? "1")
        };
      }
      const tally = this.match(/^(?:c([sf])(>=|<=|>|<|=)|(>=|<=))(\d{1,4})/);
      if (tally) {
        const letter = tally[1];
        const bare = tally[3];
        term2.tally = {
          counts: letter === "f" || bare === "<=" ? "failures" : "successes",
          when: { operator: tally[2] ?? bare, value: Number(tally[4]) }
        };
      }
      const label2 = this.match(/^\[([\p{L}\p{N} '\-]{1,24})\]/u);
      if (label2) term2.label = label2[1];
      return term2;
    }
    if (forcedCount !== void 0) throw new ParseFailure("syntax");
    const constantMatch = /^(\d{1,4})/.exec(rest);
    if (!constantMatch) throw new ParseFailure("syntax");
    this.cursor += constantMatch[0].length;
    const term = { kind: "constant", value: Number(constantMatch[1]) };
    const label = this.match(/^\[([\p{L}\p{N} '\-]{1,24})\]/u);
    if (label) term.label = label[1];
    return term;
  }
  match(pattern) {
    const found = pattern.exec(this.text.slice(this.cursor));
    if (found) this.cursor += found[0].length;
    return found;
  }
  take(...characters) {
    const found = characters.find((character) => this.text[this.cursor] === character);
    if (!found) return null;
    this.cursor += 1;
    return found;
  }
  skipWhitespace() {
    while (/[ \t\r\n]/.test(this.text[this.cursor] ?? "")) this.cursor += 1;
  }
};
var ParseFailure = class extends Error {
  code;
  constructor(code) {
    super(code);
    this.code = code;
  }
};
function flattenTerms(node2) {
  if (node2.kind === "term") return [node2.term];
  if (node2.kind === "negate") return flattenTerms(node2.operand);
  return [...flattenTerms(node2.left), ...flattenTerms(node2.right)];
}
function isLinear(node2) {
  if (node2.kind === "term") return !(node2.term.kind === "dice" && node2.term.tally);
  if (node2.kind === "negate") return isLinear(node2.operand);
  return (node2.operator === "+" || node2.operator === "-") && isLinear(node2.left) && isLinear(node2.right);
}
function maxMagnitude(node2) {
  if (node2.kind === "term") {
    const term = node2.term;
    if (term.kind === "constant") return term.value;
    const perDie = term.fate ? 1 : term.tally ? 1 : term.faces;
    return term.count * perDie * (1 + FORGE_FORMULA_LIMITS.explosionsPerDie);
  }
  if (node2.kind === "negate") return maxMagnitude(node2.operand);
  const left = maxMagnitude(node2.left);
  const right = maxMagnitude(node2.right);
  switch (node2.operator) {
    case "+":
    case "-":
      return left + right;
    case "*":
      return left * right;
    case "/":
      return left * Math.max(1, right);
  }
}
function meetsComparison(face, condition) {
  switch (condition.operator) {
    case "=":
      return face === condition.value;
    case "<":
      return face < condition.value;
    case "<=":
      return face <= condition.value;
    case ">":
      return face > condition.value;
    case ">=":
      return face >= condition.value;
  }
}
function validateTerms(terms) {
  if (terms.length > FORGE_FORMULA_LIMITS.terms) return fail("terms");
  const dice = terms.filter((term) => term.kind === "dice");
  if (dice.reduce((sum, term) => sum + term.count, 0) > FORGE_FORMULA_LIMITS.dice) return fail("dice");
  for (const term of dice) {
    if (term.count > 999 || term.count < 0) return fail("dice");
    if (!term.fate && (term.faces < 2 || term.faces > FORGE_FORMULA_LIMITS.faces)) return fail("faces");
    if (term.fate && (term.explode || term.reroll)) return fail("modifier");
    if (term.explode) {
      const threshold = term.explode.when.value;
      const explodingFaces = term.faces - threshold + 1;
      if (term.fate || explodingFaces >= term.faces) return fail("modifier");
    }
    if (term.reroll) {
      const possibleFaces = term.fate ? [-1, 0, 1] : Array.from({ length: term.faces }, (_, index) => index + 1);
      if (possibleFaces.every((face) => meetsComparison(face, term.reroll.when))) return fail("modifier");
    }
    if (term.keep && (term.keep.count < 1 || term.keep.count > term.count)) return fail("modifier");
    if (term.explode && (term.explode.limit < 1 || term.explode.limit > FORGE_FORMULA_LIMITS.explosionsPerDie)) return fail("modifier");
  }
  return null;
}
function fail(code) {
  const messages = {
    syntax: "Invalid dice formula syntax.",
    length: "Formula exceeds the allowed character limit.",
    terms: "Formula contains too many terms.",
    dice: "Formula contains too many dice.",
    faces: "Die faces are outside the supported range.",
    depth: "Formula nesting is too deep.",
    modifier: "A dice modifier is invalid for this term.",
    total: "Formula can exceed the maximum supported total."
  };
  return { ok: false, code, message: messages[code] };
}
function parseFormulaText(formula, requestedAdvantage) {
  if (formula.length > FORGE_FORMULA_LIMITS.characters) return fail("length");
  try {
    const reader = new Reader(formula);
    const expression = reader.read();
    const terms = flattenTerms(expression);
    const issue = validateTerms(terms);
    if (issue) return issue;
    if (maxMagnitude(expression) > FORGE_FORMULA_LIMITS.total) return fail("total");
    const result = {
      ok: true,
      source: formula,
      expression,
      terms,
      linear: isLinear(expression),
      requestedAdvantage
    };
    return result;
  } catch (error) {
    return error instanceof ParseFailure ? fail(error.code) : fail("syntax");
  }
}
function parseForgeRawFormula(source) {
  if (typeof source !== "string" || !source.trim()) return fail("syntax");
  return parseFormulaText(source.trim(), null);
}
function parseForgeDiceFormula(source) {
  if (typeof source !== "string" || !source.trim()) return fail("syntax");
  const normalizedText = normalizeForgeDiceText(source.trim());
  const written = splitWrittenAdvantage(normalizedText);
  const normalized = normalizeDynamicDiceExpressions(written.formula);
  if (normalized === null) return fail("modifier");
  return parseFormulaText(normalized.trim(), written.requestedAdvantage);
}

// src/core/formula/roller.ts
var import_node_crypto2 = require("node:crypto");

// src/core/formula/diceSets.ts
var BUILTIN_DICE_SETS = Object.freeze([
  { id: "builtin:d20", name: "d20", builtIn: true, source: "default-d20", dice: [{ count: 1, sides: 20 }], crit: "natural", advantage: { kind: "keep" }, disadvantage: { kind: "keep" } },
  { id: "builtin:d20-roll-under", name: "d20 roll-under", builtIn: true, source: "template", dice: [{ count: 1, sides: 20 }], crit: "roll-under", advantage: { kind: "keep" }, disadvantage: { kind: "keep" } },
  { id: "builtin:d100-roll-under", name: "d100 roll-under", builtIn: true, source: "template", dice: [{ count: 1, sides: 100 }], crit: "roll-under", advantage: { kind: "keep" }, disadvantage: { kind: "keep" } },
  { id: "builtin:d10-exploding", name: "d10 exploding", builtIn: true, source: "template", dice: [{ count: 1, sides: 10 }], crit: "natural", explode: { dice: "default", repeats: false, highFaces: 1, lowFaces: 1 } },
  { id: "builtin:power-roll", name: "Power roll", builtIn: true, source: "template", dice: [{ count: 2, sides: 10 }], crit: "high-total", advantage: { kind: "number", value: 2 }, disadvantage: { kind: "number", value: 2 } }
]);
function isRecord3(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function validateDiceSetProfile(value) {
  if (!isRecord3(value) || typeof value.id !== "string" || typeof value.name !== "string" || typeof value.builtIn !== "boolean" || value.source !== "template" && value.source !== "default-d20" || !Array.isArray(value.dice) || value.dice.length < 1 || value.dice.length > 6 || !["natural", "roll-under", "doubles", "high-total", "none"].includes(String(value.crit))) {
    throw new Error("The GM Template has an invalid Dice Set profile.");
  }
  let total = 0;
  for (const group of value.dice) {
    if (!isRecord3(group) || !Number.isSafeInteger(group.count) || Number(group.count) < 1 || Number(group.count) > 20 || !Number.isSafeInteger(group.sides) || Number(group.sides) < 2 || Number(group.sides) > 999 || group.name !== void 0 && (typeof group.name !== "string" || group.name.length > 40) || group.colour !== void 0 && (typeof group.colour !== "string" || !/^#[0-9a-f]{6}$/i.test(group.colour))) {
      throw new Error("The GM Template Dice Set contains an invalid dice group.");
    }
    total += Number(group.count);
  }
  if (total > 20) throw new Error("The GM Template Dice Set exceeds the 20-dice set limit.");
  if (value.explode !== void 0) {
    const e = value.explode;
    if (!isRecord3(e) || !["default", "all"].includes(String(e.dice)) || typeof e.repeats !== "boolean" || !Number.isSafeInteger(e.highFaces) || Number(e.highFaces) < 1 || Number(e.highFaces) > 99 || !Number.isSafeInteger(e.lowFaces) || Number(e.lowFaces) < 0 || Number(e.lowFaces) > 99) {
      throw new Error("The GM Template Dice Set has an invalid explosion rule.");
    }
  }
  for (const side of ["advantage", "disadvantage"]) {
    const rule = value[side];
    if (rule !== void 0 && !validAdvantageRule(rule)) throw new Error(`The GM Template Dice Set has an invalid ${side} rule.`);
  }
  return structuredClone(value);
}
function validAdvantageRule(value) {
  if (!isRecord3(value)) return false;
  if (value.kind === "keep") return value.tensOnly === void 0 || value.tensOnly === true;
  if (value.kind === "number") return Number.isSafeInteger(value.value) && Number(value.value) >= 1 && Number(value.value) <= 99;
  return value.kind === "die" && Number.isSafeInteger(value.sides) && Number(value.sides) >= 2 && Number(value.sides) <= 999 && (value.name === void 0 || typeof value.name === "string" && value.name.length <= 40) && (value.colour === void 0 || typeof value.colour === "string" && /^#[0-9a-f]{6}$/i.test(value.colour));
}

// src/core/formula/roller.ts
var secureRandom = (maximum) => (0, import_node_crypto2.randomInt)(0, maximum);
function meets(value, condition) {
  switch (condition.operator) {
    case "=":
      return value === condition.value;
    case "<":
      return value < condition.value;
    case "<=":
      return value <= condition.value;
    case ">":
      return value > condition.value;
    case ">=":
      return value >= condition.value;
  }
}
function sumDie(die, termNegative = false) {
  return die.negative === true !== termNegative ? -die.value : die.value;
}
function termNegativity(expression) {
  const result = /* @__PURE__ */ new Map();
  const visit = (node2, negative) => {
    if (node2.kind === "term") {
      result.set(node2.term, negative);
      return;
    }
    if (node2.kind === "negate") {
      visit(node2.operand, !negative);
      return;
    }
    visit(node2.left, negative);
    visit(node2.right, node2.operator === "-" ? !negative : negative);
  };
  visit(expression, false);
  return result;
}
function rollTerm(term, random, options = {}) {
  const dice = [];
  const sides = term.fate ? 3 : term.faces;
  const termNegative = options.termNegative === true;
  const dieName = term.fate ? "dF" : `d${term.faces}`;
  const baseLook = {
    ...term.label ? { label: term.label } : {},
    ...term.name ? { name: term.name } : options.look?.name ? { name: options.look.name } : {},
    ...term.colour ? { colour: term.colour } : options.look?.colour ? { colour: options.look.colour } : {},
    ...term.advantage ? { advantage: true } : {},
    ...termNegative ? { negative: true } : {}
  };
  for (let index = 0; index < term.count; index += 1) {
    const first = dice.find((die) => !die.rerolled && !die.exploded);
    if (term.sharedUnits && term.faces === 100 && first && index === term.count - 1) {
      const tens = random(10) * 10;
      const units = first.value % 10;
      dice.push({ die: dieName, value: tens + units || 100, max: 100, sharedUnits: true, ...baseLook });
      continue;
    }
    let value = term.fate ? random(3) - 1 : random(sides) + 1;
    if (term.reroll) {
      let rerolls = 0;
      while (rerolls < term.reroll.limit && meets(value, term.reroll.when)) {
        dice.push({ die: dieName, value, max: term.faces, ...term.fate ? { min: -1 } : {}, rerolled: true, ...baseLook });
        value = term.fate ? random(3) - 1 : random(sides) + 1;
        rerolls += 1;
      }
    }
    const base = { die: dieName, value, max: term.faces, ...term.fate ? { min: -1 } : {}, ...baseLook };
    dice.push(base);
    const explicit = term.explode;
    const defaultApplies = !explicit && options.defaultExplosion && (options.defaultExplosionCount === void 0 || index < options.defaultExplosionCount);
    if (explicit) {
      let previous = value;
      let count = 0;
      while (count < explicit.limit && meets(previous, explicit.when)) {
        previous = term.fate ? random(3) - 1 : random(sides) + 1;
        dice.push({ die: dieName, value: previous, max: term.faces, ...term.fate ? { min: -1 } : {}, exploded: true, ...baseLook });
        count += 1;
      }
    } else if (defaultApplies && !term.fate) {
      const rule = options.defaultExplosion;
      const high = Math.max(0, Math.min(rule.highFaces, term.faces - 1));
      const low = Math.max(0, Math.min(rule.lowFaces, term.faces - 1 - high));
      const startsHigh = value > term.faces - high;
      const startsLow = !startsHigh && value <= low;
      if (startsHigh || startsLow) {
        const negative = termNegative !== startsLow;
        const { negative: _parentNegative, ...explosionLook } = baseLook;
        let previous = value;
        const limit = rule.repeats ? 10 : 1;
        for (let count = 0; count < limit && (count === 0 || previous > term.faces - high); count += 1) {
          previous = random(sides) + 1;
          dice.push({
            die: dieName,
            value: previous,
            max: term.faces,
            exploded: true,
            ...explosionLook,
            ...negative ? { negative: true } : {}
          });
        }
      }
    }
  }
  if (term.keep) {
    const eligible = dice.map((die, index) => ({ die, index })).filter(({ die }) => !die.rerolled);
    if (term.keep.chains) {
      const units = [];
      for (const item of eligible) {
        const last = units[units.length - 1];
        if (item.die.exploded && last) {
          last.indices.push(item.index);
          last.value += sumDie(item.die, termNegative);
        } else units.push({ indices: [item.index], value: sumDie(item.die, termNegative) });
      }
      const ranked = [...units].sort((a, b) => {
        const difference = term.keep.end === "highest" ? b.value - a.value : a.value - b.value;
        return difference;
      });
      const selected = new Set(ranked.slice(0, term.keep.count));
      for (const unit of units) if (selected.has(unit) !== (term.keep.mode === "keep")) {
        for (const index of unit.indices) dice[index] = { ...dice[index], dropped: true };
      }
    } else {
      const sorted = [...eligible].sort((a, b) => {
        const aValue = sumDie(a.die, termNegative);
        const bValue = sumDie(b.die, termNegative);
        const difference = term.keep.end === "highest" ? bValue - aValue : aValue - bValue;
        return difference || a.index - b.index;
      });
      const selected = new Set(sorted.slice(0, term.keep.count).map(({ index }) => index));
      for (const { index } of eligible) {
        const keep = term.keep.mode === "keep";
        if (selected.has(index) !== keep) dice[index] = { ...dice[index], dropped: true };
      }
    }
  }
  if (term.tally) {
    let value = 0;
    dice.forEach((die, index) => {
      if (die.rerolled || die.dropped || !meets(die.value, term.tally.when)) return;
      dice[index] = { ...die, ...term.tally.counts === "successes" ? { success: true } : { failure: true } };
      value += sumDie(die, termNegative) < 0 ? -1 : 1;
    });
    return { dice, value };
  }
  return { dice, value: dice.reduce((sum, die) => sum + (die.rerolled || die.dropped ? 0 : sumDie(die, termNegative)), 0) };
}
function gcd(left, right) {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) [a, b] = [b, a % b];
  return a || 1n;
}
function fraction(top, bottom = 1n) {
  if (bottom === 0n || top === 0n) return { top: 0n, bottom: 1n };
  const sign2 = bottom < 0n ? -1n : 1n;
  const common = gcd(top, bottom);
  return { top: top * sign2 / common, bottom: bottom * sign2 / common };
}
function operate(operator, left, right) {
  switch (operator) {
    case "+":
      return fraction(left.top * right.bottom + right.top * left.bottom, left.bottom * right.bottom);
    case "-":
      return fraction(left.top * right.bottom - right.top * left.bottom, left.bottom * right.bottom);
    case "*":
      return fraction(left.top * right.top, left.bottom * right.bottom);
    case "/":
      return right.top === 0n ? fraction(0n) : fraction(left.top * right.bottom, left.bottom * right.top);
  }
}
function evaluate(node2, values) {
  if (node2.kind === "term") {
    const value = node2.term.kind === "constant" ? node2.term.value : values.get(node2.term) ?? 0;
    return fraction(BigInt(value));
  }
  if (node2.kind === "negate") {
    const value = evaluate(node2.operand, values);
    return { top: -value.top, bottom: value.bottom };
  }
  return operate(node2.operator, evaluate(node2.left, values), evaluate(node2.right, values));
}
function rollWithOptions(parsed, random, options = {}) {
  const values = /* @__PURE__ */ new Map();
  const rolls = [];
  const set2 = options.set;
  const remaining = /* @__PURE__ */ new Map();
  const termSigns = termNegativity(parsed.expression);
  const explosionDice = options.explosionDice ?? set2?.dice ?? [];
  if (set2?.explode?.dice === "default") for (const group of explosionDice) remaining.set(group.sides, (remaining.get(group.sides) ?? 0) + group.count);
  let diceTermIndex = 0;
  for (const term of parsed.terms) {
    if (term.kind === "constant") continue;
    const termNegative = termSigns.get(term) === true;
    let defaultExplosionCount = 0;
    const look = options.looks?.[diceTermIndex++];
    if (set2?.explode && !term.fate) {
      if (set2.explode.dice === "all") {
        defaultExplosionCount = term.count;
      } else if (!termNegative && !term.advantage) {
        const left = remaining.get(term.faces) ?? 0;
        defaultExplosionCount = Math.min(term.count, left);
        remaining.set(term.faces, left - defaultExplosionCount);
      }
    }
    const result2 = rollTerm(term, random, {
      ...set2?.explode ? { defaultExplosion: { ...set2.explode } } : {},
      defaultExplosionCount,
      ...look ? { look } : {},
      termNegative
    });
    values.set(term, result2.value);
    rolls.push(...result2.dice);
  }
  const exact = evaluate(parsed.expression, values);
  const totalBigInt = exact.top / exact.bottom;
  if (totalBigInt > 1000000000n || totalBigInt < -1000000000n) throw new Error("Rolled total exceeds the supported range.");
  const total = Number(totalBigInt);
  const modifiers = parsed.linear ? parsed.terms.reduce((sum, term) => term.kind === "constant" ? sum + signedConstant(term, parsed.expression) : sum, 0) : 0;
  const result = {
    formula: parsed.source,
    rolls,
    total,
    modifiers,
    linear: parsed.linear,
    requestedAdvantage: parsed.requestedAdvantage
  };
  if (set2) {
    result.diceSet = { id: set2.id, name: set2.name };
    result.crit = critOf(rolls, set2);
  }
  if (options.advantage) result.advantage = options.advantage;
  return result;
}
function signedConstant(term, node2, sign2 = 1) {
  if (node2.kind === "term") return node2.term === term ? sign2 * term.value : 0;
  if (node2.kind === "negate") return signedConstant(term, node2.operand, -sign2);
  if (node2.operator === "+" || node2.operator === "-") {
    return signedConstant(term, node2.left, sign2) + signedConstant(term, node2.right, node2.operator === "-" ? -sign2 : sign2);
  }
  return 0;
}
function withAdvantage(parsed, set2, side) {
  const rule = set2[side];
  if (!rule) throw new Error(`The selected Forge Dice Set does not define ${side}.`);
  const negativeTerms = termNegativity(parsed.expression);
  const eligible = parsed.terms.filter((term) => term.kind === "dice" && negativeTerms.get(term) !== true && !term.fate && !term.keep && !term.tally && !term.advantage);
  const available = /* @__PURE__ */ new Map();
  for (const term of eligible) available.set(term.faces, (available.get(term.faces) ?? 0) + term.count);
  for (const group of set2.dice) {
    const held = available.get(group.sides) ?? 0;
    if (held < group.count) throw new Error(`The formula does not contain the default ${group.count}d${group.sides} required by the ${set2.name} Dice Set for ${side}.`);
    available.set(group.sides, held - group.count);
  }
  const target = eligible.find((term) => term.faces === set2.dice[0].sides);
  if (!target) throw new Error(`The formula cannot apply ${side} using the ${set2.name} Dice Set.`);
  if (rule.kind === "keep") {
    const keepsHighest = side === "advantage" !== (set2.crit === "roll-under");
    const changed = {
      ...target,
      count: target.count + 1,
      keep: { mode: "keep", end: keepsHighest ? "highest" : "lowest", count: target.count, chains: true },
      ...rule.tensOnly === true && target.faces === 100 && target.count === 1 ? { sharedUnits: true } : {}
    };
    return replaceTermInParsed(parsed, target, changed);
  }
  const subtract = side === "disadvantage" !== (rule.kind === "number" && rule.value < 0);
  if (rule.kind === "number") {
    const added2 = { kind: "constant", value: Math.abs(rule.value) };
    return { ...parsed, source: parsed.source, terms: [...parsed.terms, added2], expression: { kind: "operation", operator: subtract ? "-" : "+", left: parsed.expression, right: { kind: "term", term: added2 } } };
  }
  const added = { kind: "dice", count: 1, faces: rule.sides, advantage: true, ...rule.name ? { name: rule.name } : {}, ...rule.colour ? { colour: rule.colour } : {} };
  return { ...parsed, terms: [...parsed.terms, added], expression: { kind: "operation", operator: subtract ? "-" : "+", left: parsed.expression, right: { kind: "term", term: added } } };
}
function replaceNode(node2, from, to) {
  if (node2.kind === "term") return node2.term === from ? { kind: "term", term: to } : node2;
  if (node2.kind === "negate") return { kind: "negate", operand: replaceNode(node2.operand, from, to) };
  return { ...node2, left: replaceNode(node2.left, from, to), right: replaceNode(node2.right, from, to) };
}
function replaceTermInParsed(parsed, from, to) {
  return { ...parsed, terms: parsed.terms.map((term) => term === from ? to : term), expression: replaceNode(parsed.expression, from, to) };
}
function critOf(rolls, set2) {
  if (set2.crit === "none") return null;
  const taken = /* @__PURE__ */ new Set();
  const defaults = [];
  for (const group of set2.dice) for (let n = 0; n < group.count; n += 1) {
    const index = rolls.findIndex((die, i) => !taken.has(i) && !die.negative && !die.exploded && !die.rerolled && !die.dropped && !die.advantage && die.max === group.sides);
    if (index < 0) return null;
    taken.add(index);
    defaults.push(rolls[index]);
  }
  if (!defaults.length || !rolls.every((die) => defaults.includes(die) || die.exploded || die.rerolled || die.dropped || die.advantage)) return null;
  const extreme = (best, worst) => {
    if (defaults.some(best)) return "high";
    return defaults.some(worst) ? "low" : null;
  };
  switch (set2.crit) {
    case "natural":
      return extreme((die) => die.value === die.max, (die) => die.value === 1);
    case "roll-under":
      return extreme((die) => die.value === 1, (die) => die.value === die.max);
    case "doubles":
      return defaults.length >= 2 && defaults.every((die) => die.value === defaults[0].value) ? "high" : null;
    case "high-total":
      return defaults.reduce((sum, die) => sum + die.value, 0) >= defaults.reduce((sum, die) => sum + die.max, 0) - 1 ? "high" : null;
  }
}
function rollParsedFormula(parsed, random = secureRandom) {
  return rollWithOptions(parsed, random);
}
function rollForgeFormula(source, random = secureRandom) {
  const parsed = parseForgeDiceFormula(source);
  if (!parsed.ok) throw new Error(parsed.message);
  return rollParsedFormula(parsed, random);
}
function completeWithDefaultDice(parsed, set2) {
  const diceTerms = parsed.terms.filter((term) => term.kind === "dice");
  if (diceTerms.length > 0) {
    const signs = termNegativity(parsed.expression);
    const looks = Array.from({ length: diceTerms.length }, () => void 0);
    const assigned = /* @__PURE__ */ new Set();
    for (const group of set2.dice) {
      let remaining = group.count;
      for (let index = 0; index < diceTerms.length && remaining > 0; index += 1) {
        const term = diceTerms[index];
        if (assigned.has(index) || term.faces !== group.sides || term.fate || term.keep || term.tally || term.advantage || signs.get(term) === true) continue;
        looks[index] = { ...group.name ? { name: group.name } : {}, ...group.colour ? { colour: group.colour } : {} };
        assigned.add(index);
        remaining -= term.count;
      }
    }
    return { parsed, looks };
  }
  const defaultFormula = set2.dice.map((group) => `${group.count}d${group.sides}`).join("+");
  if (!defaultFormula) throw new Error("The selected Forge Dice Set has no default dice.");
  const modifier = parsed.source.replace(/\s+(?![^[]*\])/g, "");
  const completed = modifier === "" ? defaultFormula : /^[+-]/.test(modifier) ? `${defaultFormula}${modifier}` : `${defaultFormula}+${modifier}`;
  const completedParse = parseForgeDiceFormula(completed);
  if (!completedParse.ok) throw new Error(completedParse.message);
  return {
    parsed: { ...completedParse, requestedAdvantage: parsed.requestedAdvantage },
    looks: set2.dice.map((die) => ({ ...die.name ? { name: die.name } : {}, ...die.colour ? { colour: die.colour } : {} }))
  };
}
function completeForgeFormulaWithDiceSet(source, rawSet) {
  const set2 = validateDiceSetProfile(rawSet);
  const parsed = parseForgeDiceFormula(source);
  if (!parsed.ok) throw new Error(parsed.message);
  const completed = completeWithDefaultDice(parsed, set2).parsed;
  const suffix = parsed.requestedAdvantage === "advantage" ? " adv" : parsed.requestedAdvantage === "disadvantage" ? " dis" : "";
  return `${completed.source}${suffix}`;
}
function rollForgeFormulaWithDiceSet(source, rawSet, random = secureRandom) {
  const set2 = validateDiceSetProfile(rawSet);
  const parsed = parseForgeDiceFormula(source);
  if (!parsed.ok) throw new Error(parsed.message);
  const completed = completeWithDefaultDice(parsed, set2);
  const side = completed.parsed.requestedAdvantage;
  const prepared = side ? withAdvantage(completed.parsed, set2, side) : completed.parsed;
  const explosionDice = [...set2.dice.map((group) => ({ ...group }))];
  if (side && set2[side]?.kind === "keep" && explosionDice[0]) explosionDice[0] = { ...explosionDice[0], count: explosionDice[0].count + 1 };
  return rollWithOptions(prepared, random, {
    set: set2,
    looks: completed.looks,
    explosionDice,
    ...side ? { advantage: side } : {}
  });
}

// src/rest/remoteProfile.ts
var MAX_PROFILE_BYTES = 8 * 1024;
var MAX_PROFILE_FIELDS = 120;
function isRecord4(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function addReferencePath(path, fields, keys) {
  const exact = fields.find((field) => field.key === path);
  if (exact) {
    keys.add(exact.key);
    return;
  }
  const root = path.split(".")[0];
  if (root) keys.add(root);
}
function formulaReferences(source, fields, keys) {
  let cursor = 0;
  while (cursor < source.length) {
    if (source[cursor] === "[") {
      const close = source.indexOf("]", cursor + 1);
      cursor = close < 0 ? source.length : close + 1;
      continue;
    }
    if (source[cursor] === "{") {
      const close = source.indexOf("}", cursor + 1);
      if (close < 0) break;
      const path = source.slice(cursor + 1, close);
      if (/^[A-Za-z_](?:[\w-]*\w)?(?:\.\w(?:[\w-]*\w)?)*$/.test(path)) addReferencePath(path, fields, keys);
      cursor = close + 1;
      continue;
    }
    if (source[cursor] === "@") {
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
function walkRules(rules, fields, keys, resourceKeys) {
  for (const item of rules) {
    if (!isRecord4(item) || !isRecord4(item.target)) continue;
    const target = item.target;
    if (typeof target.field === "string") {
      keys.add(target.field);
      if (target.kind === "resource") resourceKeys.add(target.field);
    }
    if (isRecord4(item.from) && typeof item.from.field === "string") {
      keys.add(item.from.field);
      if (item.from.kind === "resource") resourceKeys.add(item.from.field);
    }
    if (typeof item.formula === "string") formulaReferences(item.formula, fields, keys);
    if (typeof item.each === "string") formulaReferences(item.each, fields, keys);
    if (isRecord4(item.to) && typeof item.to.field === "string") keys.add(item.to.field);
  }
}
function filterTrackBlocks(blocks, resourceKeys) {
  const result = [];
  for (const block of blocks) {
    const children = Array.isArray(block.blocks) ? filterTrackBlocks(block.blocks.filter(isRecord4), resourceKeys) : [];
    if (block.type === "track" && typeof block.field === "string" && resourceKeys.has(block.field) || children.length > 0) {
      result.push({
        ...block.type === "track" ? { type: "track", field: block.field, counts: block.counts, resource: block.resource } : {},
        ...children.length > 0 ? { blocks: children } : {}
      });
    }
  }
  return result;
}
function projectRestField(field) {
  const result = { key: field.key, type: field.type };
  if (typeof field.label === "string") result.label = field.label;
  if (field.meaning !== void 0) result.meaning = field.meaning;
  if ((field.type === "number" || field.type === "rating") && typeof field.formula === "string" && field.formula.trim()) result.numericFormulaConfigured = true;
  if (isRecord4(field.tracks)) {
    const tracks = {};
    if (field.tracks.counts === "down" || field.tracks.counts === "up") tracks.counts = field.tracks.counts;
    if (typeof field.tracks.max === "string") tracks.max = field.tracks.max;
    if (Object.keys(tracks).length > 0) result.tracks = tracks;
  }
  if (Array.isArray(field.counterRows)) {
    result.counterRows = field.counterRows.filter(isRecord4).map((row) => ({
      ...typeof row.name === "string" ? { name: row.name } : {},
      ...typeof row.max === "number" && Number.isInteger(row.max) ? { max: row.max } : {},
      ...typeof row.regain === "string" ? { regain: row.regain } : {}
    }));
  }
  return result;
}
function createTrustedRestTemplateProjection(input) {
  const parsed = readRestButtons(input.recovery);
  if (parsed.issues.length > 0) throw new Error("The GM Template contains invalid Rest definitions.");
  const keys = /* @__PURE__ */ new Set();
  const resourceKeys = /* @__PURE__ */ new Set();
  walkRules(parsed.buttons.flatMap((button2) => [
    ...button2.rules,
    ...(button2.choices ?? []).flatMap((choice) => choice.actions.flatMap((action) => action.rules))
  ]), input.fields, keys, resourceKeys);
  for (const field of input.fields) {
    if (!keys.has(field.key) || !Array.isArray(field.counterRows)) continue;
    for (const row of field.counterRows) {
      if (isRecord4(row) && typeof row.regain === "string") formulaReferences(row.regain, input.fields, keys);
    }
  }
  for (const field of input.fields) {
    if (resourceKeys.has(field.key) && isRecord4(field.tracks) && typeof field.tracks.max === "string") {
      keys.add(field.tracks.max);
    }
  }
  const selectedFields = input.fields.filter((field) => keys.has(field.key));
  if (selectedFields.length > MAX_PROFILE_FIELDS) throw new Error("This Rest configuration references too many Fields to share safely.");
  const hpField = selectedFields.find((field) => field.meaning === "hit-points" || field.key === "hp");
  let headerHitPoints;
  if (hpField && input.headerHitPoints) {
    const projected = {};
    if (input.headerHitPoints.counts === "down" || input.headerHitPoints.counts === "up") projected.counts = input.headerHitPoints.counts;
    if (typeof input.headerHitPoints.resource === "boolean") projected.resource = input.headerHitPoints.resource;
    if (Object.keys(projected).length > 0) headerHitPoints = projected;
  }
  return {
    fields: selectedFields.map(projectRestField),
    dependencyKeys: [...keys],
    resourceKeys: [...resourceKeys],
    recovery: structuredClone(parsed.buttons),
    layoutBlocks: filterTrackBlocks(input.layoutBlocks, resourceKeys),
    ...headerHitPoints ? { headerHitPoints } : {}
  };
}
function getNestedValue(data, key) {
  if (Object.prototype.hasOwnProperty.call(data, key)) return data[key];
  let current = data;
  for (const segment of key.split(".")) {
    if (Array.isArray(current) && /^\d+$/.test(segment)) current = current[Number(segment)];
    else if (isRecord4(current) && Object.prototype.hasOwnProperty.call(current, segment)) current = current[segment];
    else return void 0;
  }
  return current;
}
function createRemoteRestProfile(snapshot, characterName, resolvedNumericFields) {
  if (!snapshot || typeof snapshot.characterId !== "string" || typeof snapshot.revision !== "string" || typeof snapshot.templateId !== "string" || !snapshot.templateId.trim() || typeof snapshot.templateFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(snapshot.templateFingerprint) || !isRecord4(snapshot.data) || !snapshot.template || !Array.isArray(snapshot.template.fields)) {
    throw new Error("The Forge Rest snapshot is invalid.");
  }
  if (typeof snapshot.templateRestFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(snapshot.templateRestFingerprint)) {
    throw new Error("The installed Statblock Forge API does not expose the Rest-only Template fingerprint. Update Statblock Forge to the matching integration release, then reload the character.");
  }
  const parsed = readRestButtons(snapshot.template.recovery);
  if (parsed.issues.length > 0) throw new Error("The Forge Template contains invalid Rest definitions and cannot be shared.");
  const projection = createTrustedRestTemplateProjection({
    fields: snapshot.template.fields,
    recovery: snapshot.template.recovery ?? [],
    layoutBlocks: snapshot.template.layout?.blocks ?? [],
    headerHitPoints: isRecord4(snapshot.template.header?.hitPoints) ? snapshot.template.header.hitPoints : null
  });
  const data = {};
  for (const key of projection.dependencyKeys) {
    const value = getNestedValue(snapshot.data, key);
    if (value !== void 0) data[key] = structuredClone(value);
  }
  const rawResourceValues = snapshot.data.__forgeResourceValues;
  if (isRecord4(rawResourceValues)) {
    const values = {};
    for (const key of projection.resourceKeys) {
      if (Object.prototype.hasOwnProperty.call(rawResourceValues, key)) values[key] = rawResourceValues[key];
    }
    if (Object.keys(values).length > 0) data.__forgeResourceValues = values;
  }
  const numericFields = {};
  for (const field of projection.fields) {
    if (field.type !== "number" && field.type !== "rating") continue;
    const value = resolvedNumericFields[field.key];
    numericFields[field.key] = typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e9 ? value : null;
  }
  const template = {
    fields: projection.fields,
    recovery: projection.recovery,
    ...projection.layoutBlocks.length > 0 ? { layout: { blocks: projection.layoutBlocks } } : {},
    ...projection.headerHitPoints ? { header: { hitPoints: projection.headerHitPoints } } : {}
  };
  const profile = {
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
      data
    },
    numericFields
  };
  if (new TextEncoder().encode(JSON.stringify(profile)).length > MAX_PROFILE_BYTES) {
    throw new Error("The Rest data required for this character exceeds the network profile limit (8 KB).");
  }
  return profile;
}
function isRemoteRestProfileBase(value) {
  if (!isRecord4(value) || value.version !== 1 && value.version !== 2 || typeof value.characterId !== "string" || value.characterId.length < 1 || value.characterId.length > 2048 || typeof value.characterName !== "string" || value.characterName.length < 1 || value.characterName.length > 80 || !isRecord4(value.snapshot) || !isRecord4(value.numericFields)) return false;
  const snapshot = value.snapshot;
  if (snapshot.characterId !== value.characterId || typeof snapshot.revision !== "string" || snapshot.revision.length < 1 || snapshot.revision.length > 128 || !isRecord4(snapshot.data) || !isRecord4(snapshot.template) || !Array.isArray(snapshot.template.fields) || snapshot.template.fields.length > MAX_PROFILE_FIELDS) return false;
  if (value.version === 2 && (typeof value.templateFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.templateFingerprint))) return false;
  if (value.restFingerprint !== void 0 && (typeof value.restFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.restFingerprint))) return false;
  if (Object.keys(value.numericFields).length > MAX_PROFILE_FIELDS || Object.values(value.numericFields).some((item) => item !== null && (typeof item !== "number" || !Number.isFinite(item) || Math.abs(item) > 1e9))) return false;
  const parsed = readRestButtons(snapshot.template.recovery);
  if (parsed.issues.length > 0) return false;
  return new TextEncoder().encode(JSON.stringify(value)).length <= MAX_PROFILE_BYTES;
}
function isRemoteRestProfile(value) {
  return isRemoteRestProfileBase(value) && value.version === 2 && typeof value.templateId === "string" && value.templateId.trim().length > 0 && typeof value.templateFingerprint === "string" && /^[a-f0-9]{64}$/.test(value.templateFingerprint);
}
function isPersistedRemoteRestProfile(value) {
  if (!isRemoteRestProfileBase(value)) return false;
  if (value.version === 2) return isRemoteRestProfile(value);
  return value.version === 1;
}

// src/rest/formula.ts
var FORGE_REST_FORMULA_LIMITS = Object.freeze({
  sourceCharacters: 100,
  diceCount: 999,
  constantMagnitude: 9999
});
var AT_REFERENCE = /^@([A-Za-z_](?:[\w-]*\w)?(?:\.\w(?:[\w-]*\w)?)*)/;
var DICE_AFTER = /^[ \t]*[dD](?:\d|%|[fF](?![A-Za-z]))/;
var SPACES = /^[ \t]*/;
function wholeNumber(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
  if (typeof value !== "string" || !/^\s*[+-]?\d{1,15}\s*$/.test(value)) return null;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}
function referenceAt(text, offset) {
  if (text[offset] === "{") {
    const close = text.indexOf("}", offset + 1);
    if (close < 0) return null;
    const path = text.slice(offset + 1, close);
    return /^[A-Za-z_](?:[\w-]*\w)?(?:\.\w(?:[\w-]*\w)?)*$/.test(path) ? { path, end: close + 1, explicit: true } : null;
  }
  if (text[offset] !== "@") return null;
  const match = AT_REFERENCE.exec(text.slice(offset));
  return match?.[1] ? { path: match[1], end: offset + match[0].length, explicit: false } : null;
}
function readReference(text, offset, lookup) {
  const ref = referenceAt(text, offset);
  if (!ref) return null;
  const wholeValue = lookup(ref.path);
  if (wholeValue !== void 0 && wholeValue !== null) return { path: ref.path, value: wholeValue, end: ref.end };
  if (ref.explicit) return { missing: ref.path, end: ref.end };
  for (let split = ref.path.length - 1; split > 0; split -= 1) {
    const field = ref.path.slice(0, split);
    if (field.endsWith(".") || field.endsWith("-")) continue;
    const after = ref.path[split];
    if (after !== "d" && after !== "D") continue;
    if (!DICE_AFTER.test(text.slice(offset + 1 + split))) continue;
    const value = lookup(field);
    if (value !== void 0 && value !== null) return { path: field, value, end: offset + 1 + split };
  }
  return { missing: ref.path, end: ref.end };
}
function fillForgeRestFormula(source, lookup) {
  if (typeof source !== "string" || !source.trim()) return { ok: false, problem: { kind: "syntax" } };
  if (source.length > FORGE_REST_FORMULA_LIMITS.sourceCharacters) return { ok: false, problem: { kind: "limits" } };
  const text = source.trim();
  let formula = "";
  let cursor = 0;
  while (cursor < text.length) {
    const character = text[cursor];
    if (character === "[") {
      const close = text.indexOf("]", cursor);
      const end = close < 0 ? text.length : close + 1;
      formula += text.slice(cursor, end);
      cursor = end;
      continue;
    }
    const reference = readReference(text, cursor, lookup);
    if (!reference) {
      formula += character;
      cursor += 1;
      continue;
    }
    if ("missing" in reference) return { ok: false, problem: { kind: "missing-reference", field: reference.missing } };
    const value = wholeNumber(reference.value);
    if (value === null) return { ok: false, problem: { kind: "not-whole", field: reference.path } };
    const suffix = text.slice(reference.end);
    const isDiceCount = DICE_AFTER.test(suffix);
    if (isDiceCount) {
      if (value < 0 || value > FORGE_REST_FORMULA_LIMITS.diceCount) return { ok: false, problem: { kind: "limits" } };
      formula += String(value);
      cursor = reference.end + (SPACES.exec(suffix)?.[0].length ?? 0);
    } else {
      if (Math.abs(value) > FORGE_REST_FORMULA_LIMITS.constantMagnitude) return { ok: false, problem: { kind: "limits" } };
      formula += `(${value})`;
      cursor = reference.end;
    }
  }
  const parsed = parseForgeRawFormula(formula);
  if (!parsed.ok) {
    return {
      ok: false,
      problem: ["length", "terms", "dice", "faces", "depth", "total", "modifier"].includes(parsed.code) ? { kind: "limits", code: parsed.code } : { kind: "syntax" }
    };
  }
  return {
    ok: true,
    source: text,
    formula: parsed.source,
    parsed,
    containsDice: parsed.terms.some((term) => term.kind === "dice")
  };
}
function fillForgeCounterRegainFormula(source, lookup) {
  const filled = fillForgeRestFormula(source, lookup);
  if (!filled.ok) return filled;
  return filled.containsDice ? filled : { ok: false, problem: { kind: "requires-dice" } };
}
function evaluateFilledForgeRestFormula(filled, label, options = {}) {
  if (!filled.containsDice) {
    try {
      return { value: rollParsedFormula(filled.parsed, options.random).total };
    } catch {
      return { reason: "syntax" };
    }
  }
  if (options.roll) {
    const result = options.roll(filled.formula, label);
    return typeof result === "number" && Number.isSafeInteger(result) ? { value: result } : { reason: "roll-failed" };
  }
  try {
    return { value: rollParsedFormula(filled.parsed, options.random).total };
  } catch {
    return { reason: "roll-failed" };
  }
}
function evaluateForgeRestFormula(source, lookup, label, options = {}) {
  const filled = fillForgeRestFormula(source, lookup);
  if (!filled.ok) return {
    reason: filled.problem.kind,
    ..."field" in filled.problem && filled.problem.field ? { field: filled.problem.field } : {}
  };
  return evaluateFilledForgeRestFormula(filled, label, options);
}
function serializeScaledTerm(term, units) {
  if (term.kind === "constant") {
    const value = term.value * units;
    const label = term.label ? `[${term.label}]` : "";
    if (!Number.isSafeInteger(value)) return null;
    return Math.abs(value) <= 9999 ? `${value}${label}` : `${units}*${term.value}${label}`;
  }
  const count = term.count * units;
  if (!Number.isSafeInteger(count) || count < 0 || count > 999) return null;
  const sides = term.fate ? "F" : term.faces === 100 ? "%" : String(term.faces);
  const countText = count === 1 ? "" : String(count);
  let result = `${countText}d${sides}`;
  if (term.reroll) {
    const { operator, value } = term.reroll.when;
    const comparison = operator === "=" ? "" : operator;
    result += `${term.reroll.limit > 1 ? "rr" : "r"}${comparison}${value === 1 && operator === "=" ? "" : value}`;
  }
  if (term.explode) {
    const { value } = term.explode.when;
    const atMaximum = value === term.faces;
    if (atMaximum) result += term.explode.limit > 1 ? term.explode.limit >= 10 ? "!i" : `!${term.explode.limit}` : "!";
    else result += `${term.explode.limit === 1 ? "xo" : "x"}>=${value}`;
  }
  if (term.keep) {
    const direction = term.keep.end === "highest" ? "h" : "l";
    result += `${term.keep.mode === "keep" ? "k" : "d"}${direction}${term.keep.count}`;
  }
  if (term.tally) {
    const prefix = term.tally.counts === "successes" ? "cs" : "cf";
    const { operator, value } = term.tally.when;
    result += `${prefix}${operator}${value}`;
  }
  if (term.label) result += `[${term.label}]`;
  return result;
}
function serializeScaledNode(node2, units) {
  if (node2.kind === "term") return serializeScaledTerm(node2.term, units);
  if (node2.kind === "negate") {
    const operand = serializeScaledNode(node2.operand, units);
    return operand === null ? null : `-(${operand})`;
  }
  const left = serializeScaledNode(node2.left, units);
  const right = serializeScaledNode(node2.right, units);
  return left === null || right === null ? null : `(${left})${node2.operator}(${right})`;
}
function combineForgeRestSpendFormula(unit, units) {
  if (!Number.isSafeInteger(units) || units < 1 || units > 1e6) return { ok: false, problem: { kind: "limits" } };
  if (units === 1) return unit;
  const canScaleLinearly = unit.parsed.linear && !unit.parsed.terms.some((term) => term.kind === "dice" && term.keep !== void 0);
  let candidate = unit.containsDice ? null : `${units}*(${unit.formula})`;
  if (candidate === null && canScaleLinearly) candidate = serializeScaledNode(unit.parsed.expression, units);
  if (candidate === null) {
    const termCount = unit.parsed.terms.length * units;
    const diceCount = unit.parsed.terms.reduce((sum, term) => sum + (term.kind === "dice" ? term.count : 0), 0) * units;
    if (termCount > 20 || diceCount > 100) return { ok: false, problem: { kind: "limits" } };
    const requiredLength = units * (unit.formula.length + 2) + (units - 1);
    if (requiredLength > 100) return { ok: false, problem: { kind: "limits" } };
    candidate = Array.from({ length: units }, () => `(${unit.formula})`).join("+");
  }
  const checked = fillForgeRestFormula(candidate, () => void 0);
  return checked;
}

// src/rest/engine.ts
var FORGE_RESOURCE_VALUES_KEY = "__forgeResourceValues";
function isRecord5(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function whole(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
  if (typeof value === "string" && /^\s*[+-]?\d{1,15}\s*$/.test(value)) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}
function finite(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
function cloneData(data) {
  return structuredClone(data);
}
function resourceValueMap(data) {
  const raw = data[FORGE_RESOURCE_VALUES_KEY];
  if (raw === void 0) return {};
  if (!isRecord5(raw)) return null;
  for (const [key, value] of Object.entries(raw)) {
    if (!key || typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  }
  return raw;
}
function flattenBlocks(blocks) {
  return blocks.flatMap((block) => [
    block,
    ...Array.isArray(block.blocks) ? flattenBlocks(block.blocks.filter(isRecord5)) : []
  ]);
}
function trackedResourceDefinitions(template) {
  const numberFields = template.fields.filter((field) => field.type === "number");
  const numberByKey = new Map(numberFields.map((field) => [field.key, field]));
  const unbound = /* @__PURE__ */ new Map();
  const blocks = flattenBlocks(Array.isArray(template.layout?.blocks) ? template.layout.blocks : []);
  for (const block of blocks) {
    if (block.type !== "track" || block.resource || typeof block.field !== "string" || unbound.has(block.field)) continue;
    if (block.counts === "down" || block.counts === "up") unbound.set(block.field, block.counts);
  }
  const hitPoints = isRecord5(template.header?.hitPoints) ? template.header.hitPoints : null;
  const hpField = numberFields.find((field) => field.meaning === "hit-points") ?? numberFields.find((field) => field.key === "hp");
  if (hitPoints && !hitPoints.resource && hpField && !unbound.has(hpField.key) && (hitPoints.counts === "down" || hitPoints.counts === "up")) {
    unbound.set(hpField.key, hitPoints.counts);
  }
  return numberFields.flatMap((field) => {
    const tracks = isRecord5(field.tracks) ? field.tracks : null;
    const direction = tracks?.counts === "down" || tracks?.counts === "up" ? tracks.counts : unbound.get(field.key);
    if (!direction) return [];
    const configuredMax = typeof tracks?.max === "string" ? numberByKey.get(tracks.max) : void 0;
    return [{ field, maxField: configuredMax ?? field, direction }];
  });
}
function numericValue(fieldKey, data, template, resolver) {
  const field = template.fields.find((candidate) => candidate.key === fieldKey);
  if (field && (field.type === "number" || field.type === "rating") && resolver) {
    const resolved = resolver(fieldKey, data);
    if (resolved !== null && Number.isFinite(resolved)) return resolved;
    if (field.numericFormulaConfigured === true) return null;
  }
  return finite(data[fieldKey]);
}
function effectiveResource(data, maxSnapshot, definition, template, resolver) {
  const maxValue = numericValue(definition.maxField.key, maxSnapshot, template, resolver);
  if (maxValue === null || !Number.isFinite(maxValue)) return null;
  const max = Math.max(0, Math.floor(maxValue));
  if (max < 1 || !Number.isSafeInteger(max)) return null;
  const selfTracked = definition.maxField.key === definition.field.key;
  let current;
  if (selfTracked) {
    const resourceValues = resourceValueMap(data);
    if (!resourceValues) return null;
    const raw = resourceValues[definition.field.key];
    current = raw === void 0 ? definition.direction === "down" ? max : 0 : whole(raw);
  } else {
    const raw = data[definition.field.key];
    current = raw === void 0 || raw === null ? definition.direction === "down" ? max : 0 : finite(raw);
  }
  if (current === null) return null;
  return {
    field: definition.field,
    max,
    current: Math.max(0, Math.min(max, current)),
    direction: definition.direction,
    selfTracked
  };
}
function writeResourceCurrent(data, resource, value) {
  const next = Math.max(0, Math.min(resource.max, value));
  if (resource.selfTracked) {
    const raw = resourceValueMap(data);
    if (!raw) throw new Error("Invalid Forge tracked Resource storage.");
    const values = { ...raw, [resource.field.key]: next };
    data[FORGE_RESOURCE_VALUES_KEY] = values;
    return;
  }
  data[resource.field.key] = typeof data[resource.field.key] === "string" ? String(next) : next;
}
function isValidCounterRegain(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  return fillForgeCounterRegainFormula(value, () => 1).ok;
}
function parseCounterRow(value, index, preset) {
  if (!isRecord5(value) || value.name !== void 0 && typeof value.name !== "string" || !Number.isInteger(value.max) || Number(value.max) < 0) return null;
  const max = Number(value.max);
  const name = typeof value.name === "string" ? value.name : "";
  const used = preset || value.used === void 0 ? 0 : value.used;
  if (!Number.isInteger(used) || Number(used) < 0 || Number(used) > max) return null;
  if (value.reset !== void 0 && value.reset !== null && typeof value.reset !== "string") return null;
  if (value.regain !== void 0 && value.regain !== null && typeof value.regain !== "string") return null;
  let regain;
  if (preset) regain = isValidCounterRegain(value.regain) ? value.regain : null;
  else if (value.regain === void 0 || value.regain === null) regain = null;
  else if (isValidCounterRegain(value.regain)) regain = value.regain;
  else return null;
  const raw = { ...value, used };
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
    reset: preset ? null : typeof value.reset === "string" ? value.reset : null,
    regain,
    raw
  };
}
function effectiveCounterRows(rawValue, field) {
  const empty = rawValue === void 0 || rawValue === null || Array.isArray(rawValue) && rawValue.length === 0;
  if (!empty && !Array.isArray(rawValue)) return null;
  const ownValues = empty ? [] : rawValue;
  const own = ownValues.map((value, index) => parseCounterRow(value, index, false));
  const presets = (Array.isArray(field.counterRows) ? field.counterRows : []).filter(isRecord5).map((value, index) => parseCounterRow(value, index, true));
  if (own.some((row) => row === null) || presets.some((row) => row === null)) return null;
  const validPresets = presets;
  const rows = own.map((row) => ({ ...row, raw: { ...row.raw } }));
  rows.forEach((row, index) => {
    const preset = validPresets[index];
    if (!preset) return;
    row.name = preset.name;
    row.raw.name = preset.name;
  });
  const namesPreset = (row) => validPresets.some((preset) => preset.name.trim().toLowerCase() === row.name.trim().toLowerCase());
  const holds = (preset, index) => rows.some((row) => row.name.trim().toLowerCase() === preset.name.trim().toLowerCase()) || rows[index] !== void 0 && !namesPreset(rows[index]);
  validPresets.forEach((preset, index) => {
    if (preset.max <= 0 || holds(preset, index)) return;
    const originalIndex = rows.length;
    rows.push({ ...preset, originalIndex, raw: { ...preset.raw } });
  });
  let displayIndex = 0;
  return rows.map((row) => ({
    ...row,
    displayIndex: row.max > 0 ? displayIndex++ : -1
  }));
}
function counterField(template, key) {
  return template.fields.find((field) => field.key === key && field.type === "counters");
}
function counterRowsForTarget(rows, filter) {
  return rows.filter((row) => row.max > 0 && (filter === "all" || row.reset !== null && filter.includes(row.reset)));
}
function normalizedCounterProperty(value) {
  return value.toLowerCase().replace(/[_-]/g, "");
}
function counterReferenceValue(rows, path) {
  if (path.length === 1 || path.length === 2 && normalizedCounterProperty(path[0] ?? "") === "total") {
    const property2 = normalizedCounterProperty(path.length === 1 ? path[0] : path[1]);
    const visible = rows.filter((row2) => row2.max > 0);
    const max = visible.reduce((sum, row2) => sum + row2.max, 0);
    const used = visible.reduce((sum, row2) => sum + row2.used, 0);
    const remaining = Math.max(0, max - used);
    if (property2 === "count") return visible.length;
    if (property2 === "max") return max;
    if (property2 === "used" || property2 === "spent") return used;
    if (property2 === "remaining" || property2 === "current" || property2 === "available") return remaining;
    if (property2 === "percent" || property2 === "remainingpercent" || property2 === "currentpercent" || property2 === "availablepercent") {
      return max > 0 ? remaining / max * 100 : void 0;
    }
    if (property2 === "usedpercent" || property2 === "spentpercent") return max > 0 ? used / max * 100 : void 0;
    if (property2 === "isfull") return Number(max > 0 && used === 0);
    if (property2 === "isempty") return Number(max > 0 && remaining === 0);
    return void 0;
  }
  if (path.length !== 2 || !/^\d+$/.test(path[0] ?? "")) return void 0;
  const index = Number(path[0]);
  const row = rows.find((item) => item.originalIndex === index);
  if (!row) return void 0;
  const property = normalizedCounterProperty(path[1]);
  if (property === "max") return row.max;
  if (property === "used" || property === "spent") return row.used;
  if (property === "remaining" || property === "current" || property === "available") return Math.max(0, row.max - row.used);
  if (property === "percent" || property === "remainingpercent" || property === "currentpercent" || property === "availablepercent") {
    return row.max > 0 ? Math.max(0, row.max - row.used) / row.max * 100 : void 0;
  }
  if (property === "usedpercent" || property === "spentpercent") return row.max > 0 ? row.used / row.max * 100 : void 0;
  if (property === "isfull") return row.max > 0 ? Number(row.used === 0) : void 0;
  if (property === "isempty") return row.max > 0 ? Number(row.used === row.max) : void 0;
  return void 0;
}
function nestedPath(data, path) {
  if (Object.prototype.hasOwnProperty.call(data, path)) return data[path];
  let value = data;
  for (const segment of path.split(".")) {
    if (Array.isArray(value) && /^\d+$/.test(segment)) value = value[Number(segment)];
    else if (isRecord5(value) && Object.prototype.hasOwnProperty.call(value, segment)) value = value[segment];
    else return void 0;
  }
  return value;
}
function createFormulaLookup(template, data, resolver) {
  return (path) => {
    const [root, ...segments] = path.split(".");
    const field = template.fields.find((candidate) => candidate.key === root);
    if (field?.type === "counters" && segments.length > 0) {
      const rows = effectiveCounterRows(data[field.key], field);
      return rows ? counterReferenceValue(rows, segments) : void 0;
    }
    const exactField = template.fields.find((candidate) => candidate.key === path);
    if (exactField && (exactField.type === "number" || exactField.type === "rating")) {
      const resolved = numericValue(path, data, template, resolver);
      return resolved ?? Number.NaN;
    }
    const value = nestedPath(data, path);
    return typeof value === "boolean" ? Number(value) : value;
  };
}
function cloneCounterRowsForWrite(rows) {
  const highest = rows.reduce((max, row) => Math.max(max, row.originalIndex), -1);
  const result = Array.from({ length: highest + 1 }, () => ({}));
  for (const row of rows) result[row.originalIndex] = { ...row.raw, name: row.name, max: row.max, used: row.used };
  return result;
}
function counterChangesFor(changes, field, before, after) {
  for (const row of after) {
    if (row.max <= 0) continue;
    const old = before.find((candidate) => candidate.originalIndex === row.originalIndex);
    const from = old ? Math.max(0, old.max - old.used) : Math.max(0, row.max - row.used);
    const to = Math.max(0, row.max - row.used);
    if (from === to) continue;
    const key = `${field.key}:${row.displayIndex}`;
    const previous = changes.get(key);
    const label = after.filter((item) => item.max > 0).length > 1 ? `${field.label || field.key} ${row.name}` : row.name || field.label || field.key;
    if (previous) previous.to = to;
    else changes.set(key, { field: field.key, label, row: row.displayIndex, from, to });
  }
}
function ruleField(rule) {
  return rule.target.field;
}
function skipRule(skipped, ref, field, label, reason, reference) {
  skipped.push({ ref, field, label, reason, ...reference ? { reference } : {} });
}
function evaluateRest(source, template, formulaData, label, options) {
  const result = evaluateForgeRestFormula(
    source,
    createFormulaLookup(template, formulaData, options.resolveNumericField),
    label,
    { roll: options.roll }
  );
  if ("value" in result) return result;
  if (result.reason === "missing-reference") return { reason: "missing-reference", ...result.field ? { reference: result.field } : {} };
  if (result.reason === "not-whole") return { reason: "invalid-reference-value", ...result.field ? { reference: result.field } : {} };
  if (result.reason === "dice-roll-unavailable") return { reason: "dice-roll-unavailable" };
  if (result.reason === "roll-failed") return { reason: "roll-failed" };
  return { reason: "invalid-formula" };
}
function resourceSpendable(resource) {
  return resource.direction === "down" ? Math.max(0, resource.current) : Math.max(0, resource.max - resource.current);
}
function addResourceChange(changes, resource, from, to) {
  if (from === to) return;
  const existing = changes.get(resource.field.key);
  if (existing) existing.to = to;
  else changes.set(resource.field.key, {
    field: resource.field.key,
    label: resource.field.label || resource.field.key,
    from,
    to,
    max: resource.max,
    direction: resource.direction
  });
}
function selectedCounterRows(rows, filter) {
  return rows.filter((row) => row.max > 0 && (filter === "all" || row.reset !== null && filter.includes(row.reset)));
}
function counterSpendable(rows, filter) {
  return selectedCounterRows(rows, filter).reduce((sum, row) => sum + Math.max(0, row.max - row.used), 0);
}
function spendCounterSource(data, field, filter, units, changes) {
  const before = effectiveCounterRows(data[field.key], field);
  if (!before) return 0;
  let remaining = units;
  const updates = /* @__PURE__ */ new Map();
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
    return used === void 0 ? row : { ...row, used, raw: { ...row.raw, used } };
  });
  data[field.key] = cloneCounterRowsForWrite(after);
  counterChangesFor(changes, field, before, after);
  return units - remaining;
}
function spendResourceSource(data, formulaData, template, fieldKey, units, definitions, numericResolver, changes) {
  const definition = definitions.find((candidate) => candidate.field.key === fieldKey);
  if (!definition) return 0;
  const resource = effectiveResource(data, formulaData, definition, template, numericResolver);
  if (!resource) return 0;
  const spent = Math.min(Math.max(0, Math.trunc(units)), resourceSpendable(resource));
  if (spent <= 0) return 0;
  const next = resource.direction === "down" ? resource.current - spent : resource.current + spent;
  writeResourceCurrent(data, resource, next);
  addResourceChange(changes, resource, resource.current, Math.max(0, Math.min(resource.max, next)));
  return spent;
}
function spendSource(input) {
  if (input.source.kind === "resource") {
    return spendResourceSource(
      input.data,
      input.formulaData,
      input.template,
      input.source.field,
      input.units,
      input.definitions,
      input.numericResolver,
      input.resourceChanges
    );
  }
  const field = counterField(input.template, input.source.field);
  return field ? spendCounterSource(input.data, field, input.source.rows, input.units, input.counterChanges) : 0;
}
function requestedSpendUnits(spends, ref, most, available = 0) {
  const requested = spends?.[ref] ?? 0;
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > 1e6) {
    throw new Error(`Invalid spend amount for ${ref}.`);
  }
  return Math.min(requested, available, most ?? Number.POSITIVE_INFINITY);
}
function evaluateSpendEach(source, units, template, formulaData, label, options) {
  const filled = fillForgeRestFormula(source, createFormulaLookup(template, formulaData, options.resolveNumericField));
  if (!filled.ok) {
    const reference = "field" in filled.problem ? filled.problem.field : void 0;
    if (filled.problem.kind === "missing-reference") return { reason: "missing-reference", ...reference ? { reference } : {} };
    if (filled.problem.kind === "not-whole") return { reason: "invalid-reference-value", ...reference ? { reference } : {} };
    return { reason: "invalid-formula" };
  }
  const combined = combineForgeRestSpendFormula(filled, units);
  if (!combined.ok) return { reason: "invalid-formula" };
  const result = evaluateFilledForgeRestFormula(combined, label, { roll: options.roll });
  if ("value" in result) return result;
  if (result.reason === "roll-failed") return { reason: "roll-failed" };
  if (result.reason === "dice-roll-unavailable") return { reason: "dice-roll-unavailable" };
  return { reason: "invalid-formula" };
}
function applyResourceRule(input) {
  const { data, formulaData, template, rule, button: button2, ref, definitions, numericResolver, roll, spends, counterChanges, changes, skipped } = input;
  if (rule.target.kind !== "resource") {
    skipRule(skipped, ref, ruleField(rule), ruleField(rule), "unsupported-operation");
    return;
  }
  const definition = definitions.find((item) => item.field.key === rule.target.field);
  if (!definition) {
    const exists = template.fields.some((field) => field.key === rule.target.field);
    skipRule(skipped, ref, rule.target.field, rule.target.field, exists ? "invalid-resource-track" : "unknown-field");
    return;
  }
  let resource = effectiveResource(data, formulaData, definition, template, numericResolver);
  if (!resource) {
    skipRule(skipped, ref, rule.target.field, definition.field.label || rule.target.field, "invalid-resource-value");
    return;
  }
  let next = resource.current;
  if (rule.does === "full") {
    next = resource.direction === "down" ? resource.max : 0;
  } else if (rule.does === "amount") {
    const result = evaluateRest(rule.formula, template, formulaData, `${definition.field.label || rule.target.field} (${button2.name})`, { roll, resolveNumericField: numericResolver });
    if (!("value" in result)) {
      skipRule(skipped, ref, rule.target.field, definition.field.label || rule.target.field, result.reason, result.reference);
      return;
    }
    const gain = Math.max(0, rule.min ?? 0, result.value);
    next = resource.direction === "down" ? resource.current + gain : resource.current - gain;
  } else if (rule.does === "share") {
    const share = rule.round === "down" ? Math.floor(rule.share * resource.max) : Math.ceil(rule.share * resource.max);
    const gain = Math.max(rule.min ?? 0, share);
    next = resource.direction === "down" ? resource.current + gain : resource.current - gain;
  } else if (rule.does === "set") {
    const rawTo = typeof rule.to === "number" ? rule.to : numericValue(rule.to.field, formulaData, template, numericResolver);
    const to = whole(rawTo);
    if (to === null) {
      skipRule(skipped, ref, definition.field.key, definition.field.label || definition.field.key, "invalid-reference-value", typeof rule.to === "object" ? rule.to.field : void 0);
      return;
    }
    next = to;
  } else if (rule.does === "spend") {
    let available = 0;
    const sourceField = rule.from.field;
    if (rule.from.kind === "counters") {
      const source = counterField(template, rule.from.field);
      const rows = source ? effectiveCounterRows(data[source.key], source) : null;
      if (!source || !rows) {
        skipRule(skipped, ref, rule.from.field, source?.label || rule.from.field, source ? "invalid-counter-value" : "unknown-field");
        return;
      }
      available = counterSpendable(rows, rule.from.rows);
    } else {
      const sourceDefinition = definitions.find((candidate) => candidate.field.key === rule.from.field);
      const source = sourceDefinition ? effectiveResource(data, formulaData, sourceDefinition, template, numericResolver) : null;
      if (!sourceDefinition || !source) {
        const exists = template.fields.some((field) => field.key === rule.from.field);
        skipRule(skipped, ref, rule.from.field, sourceDefinition?.field.label || rule.from.field, exists ? "invalid-resource-track" : "unknown-field");
        return;
      }
      available = resourceSpendable(source);
    }
    const units = requestedSpendUnits(spends, ref, rule.most, available);
    if (units <= 0) return;
    const sourceLabel = rule.from.kind === "counters" ? counterField(template, rule.from.field)?.label || sourceField : definitions.find((candidate) => candidate.field.key === rule.from.field)?.field.label || sourceField;
    const outcome = evaluateSpendEach(rule.each, units, template, formulaData, `${sourceLabel} (${button2.name})`, { roll, resolveNumericField: numericResolver });
    if (!("value" in outcome)) {
      skipRule(skipped, ref, definition.field.key, definition.field.label || definition.field.key, outcome.reason, outcome.reference);
      return;
    }
    const spent = spendSource({
      data,
      formulaData,
      template,
      source: rule.from,
      units,
      definitions,
      numericResolver,
      counterChanges,
      resourceChanges: changes
    });
    if (spent <= 0) return;
    const refreshed = effectiveResource(data, formulaData, definition, template, numericResolver);
    if (refreshed) resource = refreshed;
    const gain = Math.max(0, outcome.value);
    next = resource.direction === "down" ? resource.current + gain : resource.current - gain;
  } else {
    skipRule(skipped, ref, definition.field.key, definition.field.label || definition.field.key, "unsupported-operation");
    return;
  }
  const clamped = Math.max(0, Math.min(resource.max, next));
  writeResourceCurrent(data, resource, clamped);
  addResourceChange(changes, resource, resource.current, clamped);
}
function applyCounterRule(input) {
  const { data, formulaData, template, rule, button: button2, ref, numericResolver, roll, spends, definitions, resourceChanges, changes, skipped } = input;
  if (rule.target.kind !== "counters") {
    skipRule(skipped, ref, ruleField(rule), ruleField(rule), "unsupported-operation");
    return;
  }
  const field = counterField(template, rule.target.field);
  if (!field) {
    skipRule(skipped, ref, rule.target.field, rule.target.field, "unknown-field");
    return;
  }
  const rows = effectiveCounterRows(data[field.key], field);
  if (!rows) {
    skipRule(skipped, ref, field.key, field.label || field.key, "invalid-counter-value");
    return;
  }
  const selected = counterRowsForTarget(rows, rule.target.rows);
  const nextUsed = /* @__PURE__ */ new Map();
  if (rule.does === "full") {
    for (const row of selected) {
      if (row.used <= 0) continue;
      if (!row.regain) {
        nextUsed.set(row.originalIndex, 0);
        continue;
      }
      const outcome = evaluateRest(row.regain, template, formulaData, `${row.name} (${button2.name})`, { roll, resolveNumericField: numericResolver });
      if (!("value" in outcome)) {
        skipRule(skipped, ref, field.key, row.name || field.label || field.key, outcome.reason, outcome.reference);
        return;
      }
      nextUsed.set(row.originalIndex, Math.max(0, row.used - Math.max(0, outcome.value)));
    }
  } else if (rule.does === "amount") {
    const outcome = evaluateRest(rule.formula, template, formulaData, `${field.label || field.key} (${button2.name})`, { roll, resolveNumericField: numericResolver });
    if (!("value" in outcome)) {
      skipRule(skipped, ref, field.key, field.label || field.key, outcome.reason, outcome.reference);
      return;
    }
    const gain = Math.max(0, rule.min ?? 0, outcome.value);
    for (const row of selected) nextUsed.set(row.originalIndex, Math.max(0, row.used - gain));
  } else if (rule.does === "share") {
    for (const row of selected) {
      const share = rule.round === "down" ? Math.floor(rule.share * row.max) : Math.ceil(rule.share * row.max);
      const gain = Math.max(rule.min ?? 0, share);
      nextUsed.set(row.originalIndex, Math.max(0, Math.min(row.max, row.used - gain)));
    }
  } else if (rule.does === "set") {
    const rawTo = typeof rule.to === "number" ? rule.to : numericValue(rule.to.field, formulaData, template, numericResolver);
    const to = whole(rawTo);
    if (to === null) {
      skipRule(skipped, ref, field.key, field.label || field.key, "invalid-reference-value", typeof rule.to === "object" ? rule.to.field : void 0);
      return;
    }
    for (const row of selected) {
      const remaining = Math.max(0, Math.min(row.max, to));
      nextUsed.set(row.originalIndex, row.max - remaining);
    }
  } else if (rule.does === "spend") {
    let available = 0;
    const sourceField = rule.from.field;
    if (rule.from.kind === "counters") {
      const source = counterField(template, rule.from.field);
      const sourceRows = source ? effectiveCounterRows(data[source.key], source) : null;
      if (!source || !sourceRows) {
        skipRule(skipped, ref, rule.from.field, source?.label || rule.from.field, source ? "invalid-counter-value" : "unknown-field");
        return;
      }
      available = counterSpendable(sourceRows, rule.from.rows);
    } else {
      const sourceDefinition = definitions.find((candidate) => candidate.field.key === rule.from.field);
      const source = sourceDefinition ? effectiveResource(data, formulaData, sourceDefinition, template, numericResolver) : null;
      if (!sourceDefinition || !source) {
        const exists = template.fields.some((candidate) => candidate.key === rule.from.field);
        skipRule(skipped, ref, rule.from.field, sourceDefinition?.field.label || rule.from.field, exists ? "invalid-resource-track" : "unknown-field");
        return;
      }
      available = resourceSpendable(source);
    }
    const units = requestedSpendUnits(spends, ref, rule.most, available);
    if (units <= 0) return;
    const sourceLabel = rule.from.kind === "counters" ? counterField(template, rule.from.field)?.label || sourceField : definitions.find((candidate) => candidate.field.key === rule.from.field)?.field.label || sourceField;
    const outcome = evaluateSpendEach(rule.each, units, template, formulaData, `${sourceLabel} (${button2.name})`, { roll, resolveNumericField: numericResolver });
    if (!("value" in outcome)) {
      skipRule(skipped, ref, field.key, field.label || field.key, outcome.reason, outcome.reference);
      return;
    }
    const spent = spendSource({
      data,
      formulaData,
      template,
      source: rule.from,
      units,
      definitions,
      numericResolver,
      counterChanges: changes,
      resourceChanges
    });
    if (spent <= 0) return;
    const refreshed = effectiveCounterRows(data[field.key], field);
    if (!refreshed) {
      skipRule(skipped, ref, field.key, field.label || field.key, "invalid-counter-value");
      return;
    }
    for (const row of counterRowsForTarget(refreshed, rule.target.rows)) {
      nextUsed.set(row.originalIndex, Math.max(0, row.used - Math.max(0, outcome.value)));
    }
  } else {
    skipRule(skipped, ref, field.key, field.label || field.key, "unsupported-operation");
    return;
  }
  if (nextUsed.size === 0) return;
  const beforeRows = rows;
  const nextRows = rows.map((row) => {
    const used = nextUsed.get(row.originalIndex);
    if (used === void 0) return row;
    return { ...row, used, raw: { ...row.raw, used } };
  });
  data[field.key] = cloneCounterRowsForWrite(nextRows);
  counterChangesFor(changes, field, beforeRows, nextRows);
}
function calculateForgeRest(input) {
  const data = cloneData(input.data);
  const formulaData = cloneData(input.data);
  const counterChanges = /* @__PURE__ */ new Map();
  const resourceChanges = /* @__PURE__ */ new Map();
  const skipped = [];
  const formulaRolls = [];
  const roll = input.roll ? (formula, label) => {
    const total = input.roll(formula, label);
    if (typeof total === "number" && Number.isSafeInteger(total)) formulaRolls.push({ formula, label, total });
    return total;
  } : void 0;
  const definitions = trackedResourceDefinitions(input.template);
  const picks = input.picks ?? [];
  const spends = input.spends ?? {};
  if (!isRecord5(spends) || Object.values(spends).some((value) => !Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 1e6)) {
    throw new Error("Rest spend selections must be non-negative safe integers.");
  }
  if (!validateRestChoicePicks(input.button.choices ?? [], picks)) {
    throw new Error("Rest choices are invalid or no longer match the current Template.");
  }
  const applyRules = (rules, prefix) => {
    rules.forEach((rule, index) => {
      const ref = `${prefix}:${index}`;
      if (rule.target.kind === "resource") {
        applyResourceRule({
          data,
          formulaData,
          template: input.template,
          rule,
          button: input.button,
          ref,
          definitions,
          numericResolver: input.resolveNumericField,
          roll,
          spends,
          counterChanges,
          changes: resourceChanges,
          skipped
        });
      } else {
        applyCounterRule({
          data,
          formulaData,
          template: input.template,
          rule,
          button: input.button,
          ref,
          numericResolver: input.resolveNumericField,
          roll,
          spends,
          definitions,
          resourceChanges,
          changes: counterChanges,
          skipped
        });
      }
    });
  };
  applyRules(input.button.rules, "always");
  picks.forEach((pick, pickIndex) => {
    const choice = input.button.choices?.find((candidate) => candidate.id === pick.choice);
    const action = choice?.actions.find((candidate) => candidate.id === pick.action);
    if (!action) {
      skipRule(skipped, `pick:${pickIndex}`, "", "", "unknown-action");
      return;
    }
    if (pick.forOther === true && action.forOthers === true) {
      skipRule(skipped, `pick:${pickIndex}`, "", action.name, "for-other-character");
      return;
    }
    applyRules(action.rules, `pick:${pickIndex}`);
  });
  return {
    data,
    counterChanges: [...counterChanges.values()].filter((change) => change.from !== change.to),
    resourceChanges: [...resourceChanges.values()].filter((change) => change.from !== change.to),
    formulaRolls,
    skipped
  };
}
function restCalculationHasBlockingSkips(result) {
  return result.skipped.some((item) => item.reason !== "for-other-character");
}

// src/rest/transaction.ts
var RestTransactionError = class extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "RestTransactionError";
  }
};
function clone(value) {
  return structuredClone(value);
}
function canonicalSpends(spends) {
  return Object.fromEntries(Object.entries(spends ?? {}).sort(([left], [right]) => left.localeCompare(right)));
}
function validRequestText(value, maximum = 128) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum;
}
var RestTransactionCoordinator = class {
  characterTails = /* @__PURE__ */ new Map();
  repository;
  options;
  constructor(repository, options = {}) {
    this.repository = repository;
    this.options = options;
  }
  async execute(request) {
    if (!validRequestText(request.actorId, 128) || !validRequestText(request.characterId, 256) || !validRequestText(request.buttonId, 128) || !validRequestText(request.idempotencyKey, 128)) {
      throw new RestTransactionError("invalid-request", "The Rest request is missing a valid identifier.");
    }
    const suppliedSpends = request.spends ?? {};
    if (!suppliedSpends || typeof suppliedSpends !== "object" || Array.isArray(suppliedSpends) || Object.entries(suppliedSpends).some(([key, value]) => !validRequestText(key, 96) || !Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 1e6)) {
      throw new RestTransactionError("invalid-request", "Spend selections must contain valid rule references and non-negative whole amounts.");
    }
    const spends = canonicalSpends(suppliedSpends);
    if (this.options.authorize && !await this.options.authorize(request.actorId, request.characterId)) {
      throw new RestTransactionError("not-authorized", "The actor is not allowed to rest this character.");
    }
    const existing = await this.repository.findRestReceipt(request.idempotencyKey);
    if (existing) {
      if (!this.receiptMatchesRequest(existing, request)) {
        throw new RestTransactionError("invalid-request", "This idempotency key was already used for a different Rest request.");
      }
      return { receipt: existing, calculation: this.calculationFromEvent(existing.event), replayed: true };
    }
    return this.withCharacterLock(request.characterId, async () => {
      const repeated = await this.repository.findRestReceipt(request.idempotencyKey);
      if (repeated) {
        if (!this.receiptMatchesRequest(repeated, request)) {
          throw new RestTransactionError("invalid-request", "This idempotency key was already used for a different Rest request.");
        }
        return { receipt: repeated, calculation: this.calculationFromEvent(repeated.event), replayed: true };
      }
      if (this.options.authorize && !await this.options.authorize(request.actorId, request.characterId)) {
        throw new RestTransactionError("not-authorized", "The actor is not allowed to rest this character.");
      }
      const snapshot = await this.repository.readCharacter(request.characterId);
      if (!snapshot) throw new RestTransactionError("character-not-found", "The selected character does not exist on the host.");
      const parsed = readRestButtons(snapshot.template.recovery);
      if (parsed.issues.length > 0) {
        throw new RestTransactionError("invalid-rest-definition", "The character Template contains invalid Rest definitions.");
      }
      const button2 = parsed.buttons.find((candidate) => candidate.id === request.buttonId);
      if (!button2) throw new RestTransactionError("rest-button-not-found", "The selected Rest button no longer exists.");
      let calculation;
      try {
        calculation = calculateForgeRest({
          template: snapshot.template,
          data: snapshot.data,
          button: button2,
          picks: request.picks ?? [],
          spends,
          roll: this.options.roll,
          resolveNumericField: this.options.resolveNumericField
        });
      } catch (error) {
        throw new RestTransactionError(
          "calculation-failed",
          error instanceof Error ? error.message : "The Rest calculation failed."
        );
      }
      if (restCalculationHasBlockingSkips(calculation)) {
        const reasons = [...new Set(calculation.skipped.filter((skip) => skip.reason !== "for-other-character").map((skip) => `${skip.field || skip.ref}: ${skip.reason}${skip.reference ? ` (${skip.reference})` : ""}`))];
        const unsupported = calculation.skipped.some((skip) => skip.reason === "unsupported-operation");
        throw new RestTransactionError(
          unsupported ? "rule-not-supported" : "calculation-failed",
          `No changes were committed. ${reasons.join("; ")}`
        );
      }
      const now = (this.options.now ?? (() => /* @__PURE__ */ new Date()))();
      const createdAt = now.toISOString();
      const event = {
        id: request.idempotencyKey,
        type: "rest.completed",
        characterId: request.characterId,
        actorId: request.actorId,
        buttonId: button2.id,
        buttonName: button2.name,
        picks: clone([...request.picks ?? []]),
        spends: clone({ ...spends }),
        counterChanges: clone(calculation.counterChanges),
        resourceChanges: clone(calculation.resourceChanges),
        formulaRolls: clone(calculation.formulaRolls),
        skipped: clone(calculation.skipped),
        createdAt
      };
      let receipt;
      try {
        receipt = await this.repository.commitRest({
          idempotencyKey: request.idempotencyKey,
          characterId: request.characterId,
          expectedRevision: snapshot.revision,
          nextData: calculation.data,
          event
        });
      } catch (error) {
        if (error instanceof RestStateConflictError) {
          throw new RestTransactionError("state-conflict", "The character changed during Rest. Reopen the Rest chooser and try again.");
        }
        throw error;
      }
      return {
        receipt,
        calculation: {
          counterChanges: calculation.counterChanges,
          resourceChanges: calculation.resourceChanges,
          formulaRolls: calculation.formulaRolls,
          skipped: calculation.skipped
        },
        replayed: false
      };
    });
  }
  receiptMatchesRequest(receipt, request) {
    const picks = [...request.picks ?? []];
    return receipt.characterId === request.characterId && receipt.event.actorId === request.actorId && receipt.event.buttonId === request.buttonId && JSON.stringify(receipt.event.picks) === JSON.stringify(picks) && JSON.stringify(canonicalSpends(receipt.event.spends)) === JSON.stringify(canonicalSpends(request.spends));
  }
  calculationFromEvent(event) {
    return {
      counterChanges: clone(event.counterChanges),
      resourceChanges: clone(event.resourceChanges),
      formulaRolls: clone(event.formulaRolls),
      skipped: clone(event.skipped)
    };
  }
  async withCharacterLock(characterId, action) {
    const previous = this.characterTails.get(characterId) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.characterTails.set(characterId, tail);
    await previous;
    try {
      return await action();
    } finally {
      release();
      if (this.characterTails.get(characterId) === tail) this.characterTails.delete(characterId);
    }
  }
};
var RestStateConflictError = class extends Error {
  constructor() {
    super("Rest character revision conflict.");
    this.name = "RestStateConflictError";
  }
};
var InMemoryRestStateRepository = class {
  characters = /* @__PURE__ */ new Map();
  receipts = /* @__PURE__ */ new Map();
  revisionCounter = 0;
  seed(snapshot) {
    this.characters.set(snapshot.characterId, clone(snapshot));
  }
  async readCharacter(characterId) {
    const snapshot = this.characters.get(characterId);
    return snapshot ? clone(snapshot) : null;
  }
  async findRestReceipt(idempotencyKey) {
    const receipt = this.receipts.get(idempotencyKey);
    return receipt ? clone(receipt) : null;
  }
  async commitRest(request) {
    const existing = this.receipts.get(request.idempotencyKey);
    if (existing) {
      const sameIntent = existing.characterId === request.characterId && existing.event.actorId === request.event.actorId && existing.event.buttonId === request.event.buttonId && JSON.stringify(existing.event.picks) === JSON.stringify(request.event.picks) && JSON.stringify(canonicalSpends(existing.event.spends)) === JSON.stringify(canonicalSpends(request.event.spends));
      if (!sameIntent) throw new Error("Idempotency key belongs to another Rest request.");
      return clone(existing);
    }
    const current = this.characters.get(request.characterId);
    if (!current) throw new Error("Character not found during Rest commit.");
    if (current.revision !== request.expectedRevision) throw new RestStateConflictError();
    const revision = `rest-${++this.revisionCounter}`;
    const receipt = {
      idempotencyKey: request.idempotencyKey,
      characterId: request.characterId,
      revision,
      event: clone(request.event),
      committedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.characters.set(request.characterId, {
      ...current,
      revision,
      data: clone(request.nextData)
    });
    this.receipts.set(request.idempotencyKey, receipt);
    return clone(receipt);
  }
};

// src/rest/workspace.ts
var RestWorkspaceService = class {
  forge;
  constructor(forge) {
    this.forge = forge;
  }
  async listCharacters() {
    const characters = await this.forge.listCharacters();
    return characters.filter((character) => Boolean(character) && typeof character.id === "string" && character.id.length > 0 && typeof character.name === "string" && character.name.length > 0).map((character) => ({
      id: character.id,
      name: character.name,
      ...character.sourcePath ? { sourcePath: character.sourcePath } : {}
    }));
  }
  async loadCharacter(characterId) {
    const snapshot = await this.forge.readCharacter(characterId);
    if (!snapshot) throw new Error("The selected character is no longer available in Statblock Forge.");
    const parsed = readRestButtons(snapshot.template.recovery);
    return { snapshot, buttons: parsed.buttons, issues: parsed.issues };
  }
  async createRemoteProfile(characterId, characterName) {
    const snapshot = await this.forge.readCharacter(characterId);
    if (!snapshot) throw new Error("The selected character is no longer available in Statblock Forge.");
    const numericFields = await this.forge.resolveRestNumericFields(characterId, snapshot);
    const latest = await this.forge.readCharacter(characterId);
    if (!latest || latest.revision !== snapshot.revision) {
      throw new RestTransactionError("state-conflict", "The character changed while its Rest profile was being prepared. Reload it and try again.");
    }
    return createRemoteRestProfile(snapshot, characterName, numericFields);
  }
  async execute(request) {
    const sourceSnapshot = await this.forge.readCharacter(request.characterId);
    if (!sourceSnapshot) throw new Error("The selected character is no longer available in Statblock Forge.");
    const numericValues = await this.forge.resolveRestNumericFields(request.characterId, sourceSnapshot);
    const guardedRepository = {
      readCharacter: async (characterId) => {
        const current = await this.forge.readCharacter(characterId);
        if (current && characterId === request.characterId && current.revision !== sourceSnapshot.revision) {
          throw new RestTransactionError("state-conflict", "The character changed while Rest values were being prepared. Reload the character and review the Rest again.");
        }
        return current;
      },
      findRestReceipt: (idempotencyKey) => this.forge.findRestReceipt(idempotencyKey),
      commitRest: (commit) => this.forge.commitRest(commit)
    };
    const coordinator = new RestTransactionCoordinator(guardedRepository, {
      authorize: this.forge.authorizeRest ? (actorId, characterId) => this.forge.authorizeRest(actorId, characterId) : void 0,
      resolveNumericField: (fieldKey) => {
        const value = numericValues[fieldKey];
        return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e9 ? value : null;
      },
      roll: (formula) => {
        const parsed = parseForgeRawFormula(formula);
        if (!parsed.ok) return null;
        try {
          return rollParsedFormula(parsed).total;
        } catch {
          return null;
        }
      }
    });
    const transactionRequest = {
      actorId: request.actorId,
      characterId: request.characterId,
      buttonId: request.buttonId,
      idempotencyKey: request.idempotencyKey ?? (0, import_node_crypto3.randomUUID)(),
      picks: request.picks,
      spends: request.spends
    };
    let result;
    try {
      result = await coordinator.execute(transactionRequest);
    } catch (error) {
      const receipt = await this.forge.findRestReceipt(transactionRequest.idempotencyKey).catch(() => null);
      if (!receipt) throw error;
      result = await coordinator.execute(transactionRequest);
    }
    let updatedSnapshot = null;
    try {
      updatedSnapshot = await this.forge.readCharacter(request.characterId);
    } catch {
    }
    return { ...result, updatedSnapshot };
  }
};

// src/i18n.ts
var strings = {
  "Host online through Supabase": { en: "Host online through Supabase", "pt-BR": "Hospedar online pelo Supabase" },
  "Supabase provides private real-time communication and persistent session history. Your computer remains the authority for rolls and Rest. Configure the Project URL, public key and database SQL in Settings first.": { en: "Supabase provides private real-time communication and persistent session history. Your computer remains the authority for rolls and Rest. Configure the Project URL, public key and database SQL in Settings first.", "pt-BR": "O Supabase fornece comunica\xE7\xE3o privada em tempo real e hist\xF3rico persistente. Seu computador continua sendo a autoridade das rolagens e dos descansos. Configure primeiro a URL do projeto, a chave p\xFAblica e o SQL do banco nas Configura\xE7\xF5es." },
  "Configure Supabase Project URL and publishable key in Obsidian Settings before starting an online session.": { en: "Configure Supabase Project URL and publishable key in Obsidian Settings before starting an online session.", "pt-BR": "Configure a URL do projeto Supabase e a chave public\xE1vel nas Configura\xE7\xF5es do Obsidian antes de iniciar uma sess\xE3o online." },
  "GM display name": { en: "GM display name", "pt-BR": "Nome do GM" },
  "Start online session": { en: "Start online session", "pt-BR": "Iniciar sess\xE3o online" },
  "Supabase online session active": { en: "Supabase online session active", "pt-BR": "Sess\xE3o online do Supabase ativa" },
  "Supabase transport connected": { en: "Supabase transport connected", "pt-BR": "Conex\xE3o com o Supabase ativa" },
  "Supabase transport disconnected": { en: "Supabase transport disconnected", "pt-BR": "Conex\xE3o com o Supabase desconectada" },
  "Session invitation": { en: "Session invitation", "pt-BR": "Convite da sess\xE3o" },
  "This invitation contains a room access token and encryption secret. Send it privately to players. You can revoke it by stopping this host.": { en: "This invitation contains a room access token and encryption secret. Send it privately to players. You can revoke it by stopping this host.", "pt-BR": "Este convite cont\xE9m um token de acesso \xE0 sala e um segredo de criptografia. Envie-o em particular aos jogadores. Voc\xEA pode revog\xE1-lo encerrando este host." },
  "Copy full session invitation": { en: "Copy full session invitation", "pt-BR": "Copiar convite completo da sess\xE3o" },
  "Join online through Supabase": { en: "Join online through Supabase", "pt-BR": "Entrar online pelo Supabase" },
  "Campaign code": { en: "Campaign code", "pt-BR": "C\xF3digo de campanha" },
  "Standard invitation": { en: "Standard invitation", "pt-BR": "Convite padr\xE3o" },
  "Connected to GM session": { en: "Connected to GM session", "pt-BR": "Conectado \xE0 sess\xE3o do GM" },
  "You are connected. Connection options are hidden until you disconnect.": { en: "You are connected. Connection options are hidden until you disconnect.", "pt-BR": "Voc\xEA est\xE1 conectado. As op\xE7\xF5es de conex\xE3o ficar\xE3o ocultas at\xE9 voc\xEA se desconectar." },
  "Campaign player entry active": { en: "Campaign player entry active", "pt-BR": "V\xEDnculo com a campanha ativo" },
  "Use the player entry code generated by the GM. It includes the connection details and restores your campaign identity. First-time campaign entry still requires GM approval of a character sheet.": { en: "Use the player entry code generated by the GM. It includes the connection details and restores your campaign identity. First-time campaign entry still requires GM approval of a character sheet.", "pt-BR": "Use o c\xF3digo de entrada de jogador gerado pelo GM. Ele inclui os dados de conex\xE3o e restaura sua identidade na campanha. A primeira entrada ainda exige a aprova\xE7\xE3o de uma ficha pelo GM." },
  "Use the complete invitation or the server details supplied by the GM. Campaign entry codes are not used here.": { en: "Use the complete invitation or the server details supplied by the GM. Campaign entry codes are not used here.", "pt-BR": "Use o convite completo ou os dados do servidor fornecidos pelo GM. C\xF3digos de entrada de campanha n\xE3o s\xE3o usados aqui." },
  "Connection rejected": { en: "Connection rejected", "pt-BR": "Conex\xE3o rejeitada" },
  "Choose how to connect, then enter the invitation details provided by the GM.": { en: "Choose how to connect, then enter the invitation details provided by the GM.", "pt-BR": "Escolha como conectar e informe os dados do convite fornecido pelo GM." },
  "Paste the complete invitation from the GM": { en: "Paste the complete invitation from the GM", "pt-BR": "Cole o convite completo enviado pelo GM" },
  "Paste the full obsidian:// invitation or the complete JSON supplied by the GM. It already contains the project address and public key; you do not need your own Supabase account or settings. Treat it like a password and do not post it publicly.": { en: "Paste the full obsidian:// invitation or the complete JSON supplied by the GM. It already contains the project address and public key; you do not need your own Supabase account or settings. Treat it like a password and do not post it publicly.", "pt-BR": "Cole o convite obsidian:// completo ou o JSON inteiro enviado pelo GM. Ele j\xE1 cont\xE9m o endere\xE7o do projeto e a chave p\xFAblica; voc\xEA n\xE3o precisa criar uma conta Supabase nem configurar suas pr\xF3prias chaves. Trate-o como uma senha e n\xE3o o publique." },
  "Paste the full invitation provided by the GM.": { en: "Paste the full invitation provided by the GM.", "pt-BR": "Cole o convite completo fornecido pelo GM." },
  "Enter your display name.": { en: "Enter your display name.", "pt-BR": "Informe seu nome de exibi\xE7\xE3o." },
  "Configure Supabase in plugin Settings before starting an online session.": { en: "Configure Supabase in plugin Settings before starting an online session.", "pt-BR": "Configure o Supabase nas Configura\xE7\xF5es do plugin antes de iniciar uma sess\xE3o online." },
  "Create a separate invitation for each player. The invitation expires in 10 minutes.": { en: "Create a separate invitation for each player. The invitation expires in 10 minutes.", "pt-BR": "Crie um convite separado para cada jogador. O convite expira em 10 minutos." },
  "The GM must first accept your answer. Ask the GM to confirm that it is accepted before connecting.": { en: "The GM must first accept your answer. Ask the GM to confirm that it is accepted before connecting.", "pt-BR": "Primeiro, o GM precisa aceitar sua resposta. Pe\xE7a que ele confirme a aceita\xE7\xE3o antes de conectar." },
  "1. Create one invitation for each player. Send the entire code privately.": { en: "1. Create one invitation for each player. Send the entire code privately.", "pt-BR": "1. Crie um convite para cada jogador. Envie o c\xF3digo completo em privado." },
  "Create invitation for one player": { en: "Create invitation for one player", "pt-BR": "Criar convite para um jogador" },
  "GM \u2192 Player: full invitation code": { en: "GM \u2192 Player: full invitation code", "pt-BR": "GM \u2192 Jogador: c\xF3digo completo do convite" },
  "Copy GM invitation": { en: "Copy GM invitation", "pt-BR": "Copiar convite do GM" },
  "2. Paste the answer code returned by that player.": { en: "2. Paste the answer code returned by that player.", "pt-BR": "2. Cole o c\xF3digo de resposta que aquele jogador enviou de volta." },
  "Player \u2192 GM: answer code": { en: "Player \u2192 GM: answer code", "pt-BR": "Jogador \u2192 GM: c\xF3digo de resposta" },
  "Accept this player's answer": { en: "Accept this player's answer", "pt-BR": "Aceitar a resposta deste jogador" },
  "You need the entire long invitation copied by the GM. Do not paste the short session code or the TLS fingerprint here.": { en: "You need the entire long invitation copied by the GM. Do not paste the short session code or the TLS fingerprint here.", "pt-BR": "Voc\xEA precisa do convite longo completo copiado pelo GM. N\xE3o cole aqui o c\xF3digo curto da sess\xE3o nem o fingerprint TLS." },
  "2. Prepare your answer, copy it, and send it back to the GM.": { en: "2. Prepare your answer, copy it, and send it back to the GM.", "pt-BR": "2. Prepare sua resposta, copie-a e envie-a de volta ao GM." },
  "Your answer to send to the GM": { en: "Your answer to send to the GM", "pt-BR": "Sua resposta para enviar ao GM" },
  "After the GM accepts your answer, verify the GM fingerprint below and connect.": { en: "After the GM accepts your answer, verify the GM fingerprint below and connect.", "pt-BR": "Depois que o GM aceitar sua resposta, confira o fingerprint do GM abaixo e conecte-se." },
  "The GM fingerprint is separate: ask the GM to open Session \u2192 Host a session and click Copy fingerprint.": { en: "The GM fingerprint is separate: ask the GM to open Session \u2192 Host a session and click Copy fingerprint.", "pt-BR": "O fingerprint do GM \xE9 separado: pe\xE7a para o GM abrir Sess\xE3o \u2192 Hospedar sess\xE3o e clicar em Copiar fingerprint." },
  "Connect after the GM accepts": { en: "Connect after the GM accepts", "pt-BR": "Conectar ap\xF3s o GM aceitar" },
  "Prepare my answer": { en: "Prepare my answer", "pt-BR": "Preparar minha resposta" },
  "Paste the player answer code": { en: "Paste the player answer code", "pt-BR": "Cole o c\xF3digo de resposta do jogador" },
  "Accept player answer": { en: "Accept player answer", "pt-BR": "Aceitar resposta do jogador" },
  "Prepare an answer, send it back to the GM, and wait for the GM to accept it. Then connect. The GM fingerprint must be verified through a separate trusted channel.": { en: "Prepare an answer, send it back to the GM, and wait for the GM to accept it. Then connect. The GM fingerprint must be verified through a separate trusted channel.", "pt-BR": "Prepare uma resposta, envie-a ao GM e aguarde a aceita\xE7\xE3o. Depois, conecte-se. O fingerprint do GM deve ser verificado por um canal confi\xE1vel separado." },
  "Copy answer for the GM": { en: "Copy answer for the GM", "pt-BR": "Copiar resposta para o GM" },
  "Join through a remote relay (different networks)": { en: "Join through a remote relay (different networks)", "pt-BR": "Entrar por relay remoto (redes diferentes)" },
  "Dice Roll Together": { en: "Dice Roll Together", "pt-BR": "Dice Roll Together" },
  "A dedicated shared dice and Rest workspace for Statblock Forge.": { en: "A dedicated shared dice and Rest workspace for Statblock Forge.", "pt-BR": "Um espa\xE7o independente para rolagens e descansos compartilhados do Statblock Forge." },
  "Session": { en: "Session", "pt-BR": "Sess\xE3o" },
  "Rest": { en: "Rest", "pt-BR": "Descanso" },
  "Roll Log": { en: "Roll Log", "pt-BR": "Registro de rolagens" },
  "GM-verified Field values": { en: "GM-verified Field values", "pt-BR": "Valores de Fields verificados pelo GM" },
  "Enter the character-specific values checked against a trusted source. Formula definitions come from the exact matching GM Template.": { en: "Enter the character-specific values checked against a trusted source. Formula definitions come from the exact matching GM Template.", "pt-BR": "Informe os valores espec\xEDficos do personagem conferidos em uma fonte confi\xE1vel. As f\xF3rmulas v\xEAm do Template correspondente no computador do GM." },
  "Verified value": { en: "Verified value", "pt-BR": "Valor verificado" },
  "verified values": { en: "verified values", "pt-BR": "valores verificados" },
  "I checked the character-specific reference values against a trusted character source.": { en: "I checked the character-specific reference values against a trusted character source.", "pt-BR": "Conferi os valores espec\xEDficos do personagem em uma fonte confi\xE1vel." },
  "Leave blank to use the saved address": { en: "Leave blank to use the saved address", "pt-BR": "Deixe vazio para usar o endere\xE7o salvo" },
  "New SHA-256 fingerprint if the GM restarted the host": { en: "New SHA-256 fingerprint if the GM restarted the host", "pt-BR": "Novo fingerprint SHA-256 se o GM reiniciou o servidor" },
  "Updated server address (optional)": { en: "Updated server address (optional)", "pt-BR": "Novo endere\xE7o do servidor (opcional)" },
  "Updated TLS certificate fingerprint (optional)": { en: "Updated TLS certificate fingerprint (optional)", "pt-BR": "Novo fingerprint do certificado TLS (opcional)" },
  "After a GM host restart, verify the new fingerprint through a trusted separate channel. The previous certificate is intentionally not trusted automatically.": { en: "After a GM host restart, verify the new fingerprint through a trusted separate channel. The previous certificate is intentionally not trusted automatically.", "pt-BR": "Ap\xF3s o GM reiniciar o servidor, verifique o novo fingerprint por um canal confi\xE1vel separado. O certificado anterior n\xE3o \xE9 aceito automaticamente." },
  "TLS certificate fingerprint (SHA-256)": { en: "TLS certificate fingerprint (SHA-256)", "pt-BR": "Fingerprint do certificado TLS (SHA-256)" },
  "Copy fingerprint": { en: "Copy fingerprint", "pt-BR": "Copiar fingerprint" },
  "The host uses TLS. Players must verify the SHA-256 certificate fingerprint out of band before connecting.": { en: "The host uses TLS. Players must verify the SHA-256 certificate fingerprint out of band before connecting.", "pt-BR": "O servidor usa TLS. Os jogadores precisam verificar o fingerprint SHA-256 do certificado por um canal confi\xE1vel separado antes de conectar." },
  "Verify this fingerprint with the GM through a separate trusted channel. A matching fingerprint is required for wss://.": { en: "Verify this fingerprint with the GM through a separate trusted channel. A matching fingerprint is required for wss://.", "pt-BR": "Verifique este fingerprint com o GM por um canal confi\xE1vel separado. Um fingerprint correspondente \xE9 obrigat\xF3rio para wss://." },
  "Keep the same host TLS identity across restarts (encrypted)": { en: "Keep the same host TLS identity across restarts (encrypted)", "pt-BR": "Manter a mesma identidade TLS do host entre reinicializa\xE7\xF5es (criptografada)" },
  "GM-local host identity passphrase (12+ characters)": { en: "GM-local host identity passphrase (12+ characters)", "pt-BR": "Senha local da identidade do host (12+ caracteres)" },
  "Host TLS identity unlock passphrase": { en: "Host TLS identity unlock passphrase", "pt-BR": "Senha para desbloquear a identidade TLS do host" },
  "Confirm host identity passphrase": { en: "Confirm host identity passphrase", "pt-BR": "Confirme a senha da identidade do host" },
  "A saved encrypted identity exists. Enter the same passphrase to reuse its certificate and keep the player fingerprint stable across restarts.": { en: "A saved encrypted identity exists. Enter the same passphrase to reuse its certificate and keep the player fingerprint stable across restarts.", "pt-BR": "J\xE1 existe uma identidade criptografada. Informe a mesma senha para reutilizar o certificado e manter o fingerprint dos jogadores entre reinicializa\xE7\xF5es." },
  "The first start creates a certificate and encrypts its private key locally. The passphrase never leaves this computer. If you lose it, you must rotate the identity and players must verify a new fingerprint.": { en: "The first start creates a certificate and encrypts its private key locally. The passphrase never leaves this computer. If you lose it, you must rotate the identity and players must verify a new fingerprint.", "pt-BR": "Na primeira inicializa\xE7\xE3o, um certificado ser\xE1 criado e sua chave privada ser\xE1 criptografada localmente. A senha nunca sai deste computador. Se perd\xEA-la, ser\xE1 necess\xE1rio trocar a identidade e os jogadores dever\xE3o verificar um novo fingerprint." },
  "Rotate saved host TLS identity": { en: "Rotate saved host TLS identity", "pt-BR": "Trocar identidade TLS salva do host" },
  "Rotate host identity": { en: "Rotate host identity", "pt-BR": "Trocar identidade do host" },
  "Persistent encrypted TLS identity is active. Players can keep the same verified fingerprint after a host restart.": { en: "Persistent encrypted TLS identity is active. Players can keep the same verified fingerprint after a host restart.", "pt-BR": "A identidade TLS criptografada e persistente est\xE1 ativa. Os jogadores podem manter o mesmo fingerprint verificado ap\xF3s reiniciar o host." },
  "Ephemeral TLS identity is active. Its fingerprint changes whenever the host restarts.": { en: "Ephemeral TLS identity is active. Its fingerprint changes whenever the host restarts.", "pt-BR": "A identidade TLS tempor\xE1ria est\xE1 ativa. Seu fingerprint muda sempre que o host \xE9 reiniciado." },
  "Host identity rotated. Start the host and share this new fingerprint with players through a separate trusted channel.": { en: "Host identity rotated. Start the host and share this new fingerprint with players through a separate trusted channel.", "pt-BR": "A identidade do host foi trocada. Inicie o host e compartilhe este novo fingerprint com os jogadores por um canal confi\xE1vel separado." },
  "Copy new fingerprint": { en: "Copy new fingerprint", "pt-BR": "Copiar novo fingerprint" },
  "The host uses TLS. Players must verify the SHA-256 certificate fingerprint out of band before connecting. Turn off persistence only when you intentionally want a new certificate on every start.": { en: "The host uses TLS. Players must verify the SHA-256 certificate fingerprint out of band before connecting. Turn off persistence only when you intentionally want a new certificate on every start.", "pt-BR": "O host usa TLS. Os jogadores devem verificar o fingerprint SHA-256 do certificado por um canal confi\xE1vel separado antes de conectar. Desative a persist\xEAncia somente quando desejar intencionalmente um novo certificado a cada inicializa\xE7\xE3o." },
  "GM session host": { en: "GM session host", "pt-BR": "Servidor da sess\xE3o do GM" },
  "The local HTTP/WebSocket server is the next implementation milestone.": { en: "The local HTTP/WebSocket server is the next implementation milestone.", "pt-BR": "O servidor HTTP/WebSocket local ser\xE1 a pr\xF3xima etapa de implementa\xE7\xE3o." },
  "The host will run on the GM computer. Players will connect using the address and invitation code shown here.": { en: "The host will run on the GM computer. Players will connect using the address and invitation code shown here.", "pt-BR": "O servidor ser\xE1 executado no computador do GM. Os jogadores se conectar\xE3o usando o endere\xE7o e o c\xF3digo de convite exibidos aqui." },
  "Server not implemented yet": { en: "Server not implemented yet", "pt-BR": "Servidor ainda n\xE3o implementado" },
  "Rest execution receipts already contain formula rolls and Resource/Counter changes. They will be added to the same event timeline.": { en: "Rest execution receipts already contain formula rolls and Resource/Counter changes. They will be added to the same event timeline.", "pt-BR": "Os recibos de descanso j\xE1 cont\xEAm rolagens de f\xF3rmulas e altera\xE7\xF5es de Resources/Counters. Eles ser\xE3o adicionados \xE0 mesma linha do tempo de eventos." },
  "Statblock Forge connection": { en: "Statblock Forge connection", "pt-BR": "Conex\xE3o com Statblock Forge" },
  "The installed Statblock Forge version does not expose the Dice Roll Together integration API yet.": { en: "The installed Statblock Forge version does not expose the Dice Roll Together integration API yet.", "pt-BR": "A vers\xE3o instalada do Statblock Forge ainda n\xE3o disponibiliza a API de integra\xE7\xE3o com Dice Roll Together." },
  "Required plugin ID": { en: "Required plugin ID", "pt-BR": "ID do plugin necess\xE1rio" },
  "Required API": { en: "Required API", "pt-BR": "API necess\xE1ria" },
  "The Rest interface is ready for the versioned API contract, but it will not read or change character files until Forge exposes that API.": { en: "The Rest interface is ready for the versioned API contract, but it will not read or change character files until Forge exposes that API.", "pt-BR": "A interface de descanso est\xE1 preparada para o contrato de API versionado, mas n\xE3o ler\xE1 nem modificar\xE1 fichas at\xE9 que o Forge disponibilize essa API." },
  "Loading characters from Statblock Forge\u2026": { en: "Loading characters from Statblock Forge\u2026", "pt-BR": "Carregando personagens do Statblock Forge\u2026" },
  "No Forge statblocks found": { en: "No Forge statblocks found", "pt-BR": "Nenhum statblock do Forge encontrado" },
  "Create or open a Statblock Forge character, then return here to perform a Rest.": { en: "Create or open a Statblock Forge character, then return here to perform a Rest.", "pt-BR": "Crie ou abra um personagem do Statblock Forge e volte aqui para realizar um descanso." },
  "Rest character": { en: "Rest character", "pt-BR": "Personagem do descanso" },
  "Choose which local character will receive the Rest changes.": { en: "Choose which local character will receive the Rest changes.", "pt-BR": "Escolha qual personagem local receber\xE1 as altera\xE7\xF5es do descanso." },
  "Character": { en: "Character", "pt-BR": "Personagem" },
  "Loading Rest options\u2026": { en: "Loading Rest options\u2026", "pt-BR": "Carregando op\xE7\xF5es de descanso\u2026" },
  "Invalid Rest configuration": { en: "Invalid Rest configuration", "pt-BR": "Configura\xE7\xE3o de descanso inv\xE1lida" },
  "The Forge Template has unsupported or invalid Rest definitions. No changes can be made.": { en: "The Forge Template has unsupported or invalid Rest definitions. No changes can be made.", "pt-BR": "O Template do Forge cont\xE9m defini\xE7\xF5es de descanso inv\xE1lidas ou n\xE3o suportadas. Nenhuma altera\xE7\xE3o poder\xE1 ser feita." },
  "No Rest buttons configured": { en: "No Rest buttons configured", "pt-BR": "Nenhum bot\xE3o de descanso configurado" },
  "This character Template does not define any Rest buttons.": { en: "This character Template does not define any Rest buttons.", "pt-BR": "O Template deste personagem n\xE3o define bot\xF5es de descanso." },
  "Choose a Rest": { en: "Choose a Rest", "pt-BR": "Escolha um descanso" },
  "The available options come directly from this character\u2019s Forge Template.": { en: "The available options come directly from this character\u2019s Forge Template.", "pt-BR": "As op\xE7\xF5es dispon\xEDveis v\xEAm diretamente do Template Forge deste personagem." },
  "Rest type": { en: "Rest type", "pt-BR": "Tipo de descanso" },
  "Automatic rules": { en: "Automatic rules", "pt-BR": "Regras autom\xE1ticas" },
  "These rules are always applied when this Rest is confirmed.": { en: "These rules are always applied when this Rest is confirmed.", "pt-BR": "Estas regras ser\xE3o sempre aplicadas quando o descanso for confirmado." },
  "Select": { en: "Select", "pt-BR": "Selecione" },
  "selected": { en: "selected", "pt-BR": "selecionadas" },
  "Add": { en: "Add", "pt-BR": "Adicionar" },
  "For another character": { en: "For another character", "pt-BR": "Para outro personagem" },
  "For another character (not applied automatically)": { en: "For another character (not applied automatically)", "pt-BR": "Para outro personagem (n\xE3o aplicado automaticamente)" },
  "For Others permissions": { en: "For Others permissions", "pt-BR": "Permiss\xF5es de a\xE7\xF5es para outros personagens" },
  "Network Rest: the GM host calculates against its approved Rest ledger. Only Rest-related Fields are shared. For Others recipients require GM permission; this alpha records the selected target but does not update the target sheet.": { en: "Network Rest: the GM host calculates against its approved Rest ledger. Only Rest-related Fields are shared. For Others recipients require GM permission; this alpha records the selected target but does not update the target sheet.", "pt-BR": "Rest em rede: o host do GM calcula usando seu estado aprovado de Resources e Counters. Somente os Fields relacionados ao descanso s\xE3o compartilhados. Destinat\xE1rios de a\xE7\xF5es For Others exigem autoriza\xE7\xE3o do GM; nesta alpha, o alvo selecionado \xE9 registrado, mas a ficha do destinat\xE1rio ainda n\xE3o \xE9 alterada." },
  "Authorize a source character to designate a specific other player character for a Template action marked May be taken for another character. Both characters must have approved Rest states and use the same matching Template. The recipient applies a prepared local patch only after the GM has authorized this exact source-to-recipient pair.": { en: "Authorize a source character to designate a specific other player character for a Template action marked May be taken for another character. Both characters must have approved Rest states and use the same matching Template. The recipient applies a prepared local patch only after the GM has authorized this exact source-to-recipient pair.", "pt-BR": "Autorize um personagem de origem a indicar outro personagem de jogador para uma a\xE7\xE3o do Template marcada como May be taken for another character. Ambos precisam ter estados de Rest aprovados e usar o mesmo Template correspondente. O destinat\xE1rio recebe e aplica uma altera\xE7\xE3o local preparada somente depois que o GM autoriza explicitamente esse par de personagens." },
  "No approved source characters with For Others actions are available.": { en: "No approved source characters with For Others actions are available.", "pt-BR": "N\xE3o h\xE1 personagens de origem aprovados com a\xE7\xF5es For Others dispon\xEDveis." },
  "Source character": { en: "Source character", "pt-BR": "Personagem de origem" },
  "Authorized target": { en: "Authorized target", "pt-BR": "Destinat\xE1rio autorizado" },
  "No compatible approved target characters": { en: "No compatible approved target characters", "pt-BR": "Nenhum personagem destinat\xE1rio aprovado e compat\xEDvel" },
  "Authorize target": { en: "Authorize target", "pt-BR": "Autorizar destinat\xE1rio" },
  "Active permissions": { en: "Active permissions", "pt-BR": "Permiss\xF5es ativas" },
  "Recipient character (GM-authorized)": { en: "Recipient character (GM-authorized)", "pt-BR": "Personagem destinat\xE1rio (autorizado pelo GM)" },
  "Loading authorized targets\u2026": { en: "Loading authorized targets\u2026", "pt-BR": "Carregando destinat\xE1rios autorizados\u2026" },
  "Select authorized target": { en: "Select authorized target", "pt-BR": "Selecione um destinat\xE1rio autorizado" },
  "The GM has not authorized any compatible target characters for this source character.": { en: "The GM has not authorized any compatible target characters for this source character.", "pt-BR": "O GM ainda n\xE3o autorizou personagens destinat\xE1rios compat\xEDveis para este personagem de origem." },
  "Refresh targets": { en: "Refresh targets", "pt-BR": "Atualizar destinat\xE1rios" },
  "Forge records this as intended for another character; local Rest does not edit another sheet.": { en: "Forge records this as intended for another character; local Rest does not edit another sheet.", "pt-BR": "O Forge registra a inten\xE7\xE3o de afetar outro personagem; o Rest local n\xE3o edita outra ficha." },
  "Choose a GM-authorized target for every For Others action.": { en: "Choose a GM-authorized target for every For Others action.", "pt-BR": "Escolha um destinat\xE1rio autorizado pelo GM para cada a\xE7\xE3o For Others." },
  "target-side application is not enabled in this alpha": { en: "target-side application is not enabled in this alpha", "pt-BR": "a aplica\xE7\xE3o na ficha destinat\xE1ria ainda n\xE3o est\xE1 habilitada nesta alpha" },
  "Spend resources": { en: "Spend resources", "pt-BR": "Gastar recursos" },
  "Choose how many units to spend for each selected Spend rule. The engine checks the available balance and rule maximum before committing.": { en: "Choose how many units to spend for each selected Spend rule. The engine checks the available balance and rule maximum before committing.", "pt-BR": "Escolha quantas unidades gastar em cada regra Spend selecionada. O motor verifica o saldo dispon\xEDvel e o limite da regra antes de confirmar." },
  "Review Rest": { en: "Review Rest", "pt-BR": "Revisar descanso" },
  "Complete the required choices before reviewing this Rest.": { en: "Complete the required choices before reviewing this Rest.", "pt-BR": "Complete as escolhas obrigat\xF3rias antes de revisar este descanso." },
  "Review the rules and choices before applying changes to this character.": { en: "Review the rules and choices before applying changes to this character.", "pt-BR": "Revise as regras e escolhas antes de aplicar altera\xE7\xF5es a este personagem." },
  "Selected spending": { en: "Selected spending", "pt-BR": "Gastos selecionados" },
  "Dice formulas are rolled only after confirmation. The character state is committed atomically against its current revision.": { en: "Dice formulas are rolled only after confirmation. The character state is committed atomically against its current revision.", "pt-BR": "As f\xF3rmulas de dados s\xE3o roladas somente ap\xF3s a confirma\xE7\xE3o. O estado do personagem \xE9 salvo atomicamente usando sua revis\xE3o atual." },
  "Back": { en: "Back", "pt-BR": "Voltar" },
  "Applying\u2026": { en: "Applying\u2026", "pt-BR": "Aplicando\u2026" },
  "Confirm and execute Rest": { en: "Confirm and execute Rest", "pt-BR": "Confirmar e executar descanso" },
  "Rest completed": { en: "Rest completed", "pt-BR": "Descanso conclu\xEDdo" },
  "This request was already committed. The original receipt was returned; no duplicate changes were applied.": { en: "This request was already committed. The original receipt was returned; no duplicate changes were applied.", "pt-BR": "Esta solicita\xE7\xE3o j\xE1 havia sido confirmada. O recibo original foi retornado; nenhuma altera\xE7\xE3o duplicada foi aplicada." },
  "The character state was committed successfully.": { en: "The character state was committed successfully.", "pt-BR": "O estado do personagem foi salvo com sucesso." },
  "Resource changes": { en: "Resource changes", "pt-BR": "Altera\xE7\xF5es de Resources" },
  "Counter changes": { en: "Counter changes", "pt-BR": "Altera\xE7\xF5es de Counters" },
  "Formula rolls": { en: "Formula rolls", "pt-BR": "Rolagens de f\xF3rmulas" },
  "row": { en: "row", "pt-BR": "linha" },
  "This Rest produced no Resource or Counter changes.": { en: "This Rest produced no Resource or Counter changes.", "pt-BR": "Este descanso n\xE3o produziu altera\xE7\xF5es em Resources ou Counters." },
  "Not applied": { en: "Not applied", "pt-BR": "N\xE3o aplicado" },
  "for another character; no automatic transfer": { en: "for another character; no automatic transfer", "pt-BR": "para outro personagem; sem transfer\xEAncia autom\xE1tica" },
  "Perform another Rest": { en: "Perform another Rest", "pt-BR": "Realizar outro descanso" },
  "Could not load Rest": { en: "Could not load Rest", "pt-BR": "N\xE3o foi poss\xEDvel carregar o descanso" },
  "The selected character is no longer available in Statblock Forge.": { en: "The selected character is no longer available in Statblock Forge.", "pt-BR": "O personagem selecionado n\xE3o est\xE1 mais dispon\xEDvel no Statblock Forge." },
  "Rest was committed, but the character could not be reloaded from Statblock Forge.": { en: "Rest was committed, but the character could not be reloaded from Statblock Forge.", "pt-BR": "O descanso foi confirmado, mas n\xE3o foi poss\xEDvel recarregar o personagem do Statblock Forge." },
  "Host a session": { en: "Host a session", "pt-BR": "Hospedar sess\xE3o" },
  "Join a session": { en: "Join a session", "pt-BR": "Entrar em uma sess\xE3o" },
  "Run the session server directly on this computer. Players connect over your trusted local network.": { en: "Run the session server directly on this computer. Players connect over your trusted local network.", "pt-BR": "Execute o servidor da sess\xE3o diretamente neste computador. Os jogadores se conectam pela sua rede local confi\xE1vel." },
  "Host running": { en: "Host running", "pt-BR": "Servidor ativo" },
  "Host stopped": { en: "Host stopped", "pt-BR": "Servidor parado" },
  "Port (0 = automatic)": { en: "Port (0 = automatic)", "pt-BR": "Porta (0 = autom\xE1tica)" },
  "This alpha uses unencrypted WebSocket on the local network. Do not expose this port to the public internet.": { en: "The host uses pinned TLS/WSS. Keep the relay optional and do not expose the GM listener directly when relay mode is enabled.", "pt-BR": "O host usa TLS/WSS com fingerprint fixado. O relay \xE9 opcional; n\xE3o exponha diretamente a porta do GM quando o modo relay estiver ativo." },
  "Start local host": { en: "Start local host", "pt-BR": "Iniciar servidor local" },
  "Session code": { en: "Session code", "pt-BR": "C\xF3digo da sess\xE3o" },
  "Copy": { en: "Copy", "pt-BR": "Copiar" },
  "Copy invite": { en: "Copy invite", "pt-BR": "Copiar convite" },
  "players in session": { en: "players in session", "pt-BR": "jogadores na sess\xE3o" },
  "Stop host": { en: "Stop host", "pt-BR": "Encerrar servidor" },
  "Join requests": { en: "Join requests", "pt-BR": "Solicita\xE7\xF5es de entrada" },
  "Approve each participant before they can enter the session.": { en: "Approve each participant before they can enter the session.", "pt-BR": "Aprove cada participante antes que ele entre na sess\xE3o." },
  "No pending requests.": { en: "No pending requests.", "pt-BR": "Nenhuma solicita\xE7\xE3o pendente." },
  "Approve": { en: "Approve", "pt-BR": "Aprovar" },
  "Reject": { en: "Reject", "pt-BR": "Recusar" },
  "Players": { en: "Players", "pt-BR": "Jogadores" },
  "No players have joined yet.": { en: "No players have joined yet.", "pt-BR": "Nenhum jogador entrou ainda." },
  "Recovered host data": { en: "Recovered host data", "pt-BR": "Dados anteriores do servidor recuperados" },
  "Previous Roll Log entries, approved players, Rest profiles and pending Rest confirmations were restored. The invitation code is new. Players can reconnect with their current in-memory token or request approval again.": { en: "Previous Roll Log entries, approved players, Rest profiles and pending Rest confirmations were restored. The invitation code is new. Players can reconnect with their current in-memory token or request approval again.", "pt-BR": "Entradas anteriores do Roll Log, jogadores aprovados, perfis de descanso e confirma\xE7\xF5es pendentes foram recuperados. O c\xF3digo de convite \xE9 novo. Os jogadores podem reconectar com o token ainda ativo na mem\xF3ria ou solicitar aprova\xE7\xE3o novamente." },
  "Remove player": { en: "Remove player", "pt-BR": "Remover jogador" },
  "Removing a player revokes their reconnection token and cancels their pending Rest operations. Their existing log entries remain.": { en: "Removing a player revokes their reconnection token and cancels their pending Rest operations. Their existing log entries remain.", "pt-BR": "Remover um jogador revoga seu token de reconex\xE3o e cancela opera\xE7\xF5es de descanso pendentes. As entradas existentes no registro permanecem." },
  "Saved host data could not be restored. The data was not overwritten.": { en: "Saved host data could not be restored. The data was not overwritten.", "pt-BR": "Os dados salvos do servidor n\xE3o puderam ser recuperados. Eles n\xE3o foram sobrescritos." },
  "Online": { en: "Online", "pt-BR": "Conectado" },
  "Offline": { en: "Offline", "pt-BR": "Desconectado" },
  "Join a GM session": { en: "Join a GM session", "pt-BR": "Entrar na sess\xE3o do GM" },
  "Enter the address and invitation code provided by the GM.": { en: "Enter the address and invitation code provided by the GM.", "pt-BR": "Informe o endere\xE7o e o c\xF3digo de convite fornecidos pelo GM." },
  "Server address": { en: "Server address", "pt-BR": "Endere\xE7o do servidor" },
  "Display name": { en: "Display name", "pt-BR": "Nome de exibi\xE7\xE3o" },
  "Your display name": { en: "Your display name", "pt-BR": "Seu nome de exibi\xE7\xE3o" },
  "Connection status": { en: "Connection status", "pt-BR": "Estado da conex\xE3o" },
  "disconnected": { en: "Disconnected", "pt-BR": "Desconectado" },
  "connecting": { en: "Connecting\u2026", "pt-BR": "Conectando\u2026" },
  "pending": { en: "Waiting for GM approval", "pt-BR": "Aguardando aprova\xE7\xE3o do GM" },
  "connected": { en: "Connected", "pt-BR": "Conectado" },
  "rejected": { en: "Rejected", "pt-BR": "Recusado" },
  "Player ID": { en: "Player ID", "pt-BR": "ID do jogador" },
  "A temporary reconnection token is active for this plugin session.": { en: "A temporary reconnection token is active for this plugin session.", "pt-BR": "Um token tempor\xE1rio de reconex\xE3o est\xE1 ativo nesta sess\xE3o do plugin." },
  "Connect to GM": { en: "Connect to GM", "pt-BR": "Conectar ao GM" },
  "Reconnect": { en: "Reconnect", "pt-BR": "Reconectar" },
  "Remember this connection on this device (encrypted)": { en: "Remember this connection on this device (encrypted)", "pt-BR": "Lembrar esta conex\xE3o neste dispositivo (criptografada)" },
  "At least 12 characters": { en: "At least 12 characters", "pt-BR": "Pelo menos 12 caracteres" },
  "Local unlock passphrase": { en: "Local unlock passphrase", "pt-BR": "Senha local para desbloqueio" },
  "The passphrase is used only on this computer to encrypt the rotated reconnect token. It is never sent over the network or saved.": { en: "The passphrase is used only on this computer to encrypt the rotated reconnect token. It is never sent over the network or saved.", "pt-BR": "A senha \xE9 usada apenas neste computador para criptografar o token de reconex\xE3o atualizado. Ela nunca \xE9 enviada pela rede nem armazenada." },
  "Saved encrypted connection": { en: "Saved encrypted connection", "pt-BR": "Conex\xE3o criptografada salva" },
  "Unlock the saved credential to resume your previous player identity. The GM must still have the same session available.": { en: "Unlock the saved credential to resume your previous player identity. The GM must still have the same session available.", "pt-BR": "Desbloqueie a credencial salva para recuperar sua identidade de jogador. O GM ainda precisa ter a mesma sess\xE3o dispon\xEDvel." },
  "Unlock and reconnect": { en: "Unlock and reconnect", "pt-BR": "Desbloquear e reconectar" },
  "Forget saved connection": { en: "Forget saved connection", "pt-BR": "Esquecer conex\xE3o salva" },
  "Use a local unlock passphrase with at least 12 characters.": { en: "Use a local unlock passphrase with at least 12 characters.", "pt-BR": "Use uma senha local de desbloqueio com pelo menos 12 caracteres." },
  "No reconnection token is available.": { en: "No reconnection token is available.", "pt-BR": "N\xE3o h\xE1 um token de reconex\xE3o dispon\xEDvel." },
  "Disconnect": { en: "Disconnect", "pt-BR": "Desconectar" },
  "Could not access the clipboard.": { en: "Could not access the clipboard.", "pt-BR": "N\xE3o foi poss\xEDvel acessar a \xE1rea de transfer\xEAncia." },
  "The host runs on this computer and shares a LAN invitation code.": { en: "The host runs on this computer and shares a LAN invitation code.", "pt-BR": "O servidor \xE9 executado neste computador e compartilha um c\xF3digo de convite pela LAN." },
  "Character verification requests": { en: "Character verification requests", "pt-BR": "Solicita\xE7\xF5es de verifica\xE7\xE3o de personagem" },
  "GM Template matching": { en: "GM Template matching", "pt-BR": "Correspond\xEAncia do Template do GM" },
  "Only formulas from unique .forgetemplate files in the GM Vault are trusted. Player profiles must match both Template ID and execution fingerprint.": { en: "Only formulas from unique .forgetemplate files in the GM Vault are trusted. Player profiles must match both Template ID and execution fingerprint.", "pt-BR": "Somente f\xF3rmulas de arquivos .forgetemplate \xFAnicos no Vault do GM s\xE3o confi\xE1veis. Os perfis dos jogadores devem corresponder tanto ao ID do Template quanto ao fingerprint de execu\xE7\xE3o." },
  "trusted local Templates": { en: "trusted local Templates", "pt-BR": "Templates locais confi\xE1veis" },
  "Template formulas are not individually approved.": { en: "Template formulas are not individually approved.", "pt-BR": "As f\xF3rmulas do Template n\xE3o s\xE3o aprovadas individualmente." },
  "Refresh trusted Templates": { en: "Refresh trusted Templates", "pt-BR": "Atualizar Templates confi\xE1veis" },
  "The server compares the player Template ID and execution fingerprint with a unique Template installed in the GM Vault. Formula definitions are read from the GM copy; review only the character reference values. A fresh one-use challenge helps reject replayed or altered snapshots, but it does not prove that player-provided character values are truthful.": { en: "The server compares the player Template ID and execution fingerprint with a unique Template installed in the GM Vault. Formula definitions are read from the GM copy; review only the character reference values. A fresh one-use challenge helps reject replayed or altered snapshots, but it does not prove that player-provided character values are truthful.", "pt-BR": "O servidor compara o ID e o fingerprint do Template do jogador com um Template \xFAnico instalado no Vault do GM. As defini\xE7\xF5es das f\xF3rmulas v\xEAm da c\xF3pia do GM; revise somente os valores de refer\xEAncia do personagem. Um desafio novo e de uso \xFAnico ajuda a rejeitar snapshots repetidos ou alterados, mas n\xE3o prova que os valores do personagem enviados pelo jogador s\xE3o verdadeiros." },
  "Only the opaque character alias, Template ID/fingerprint and required numeric reference values are sent. Formula definitions are loaded from the matching Template on the GM computer; the full statblock stays local. A fresh one-use challenge binds this snapshot to the current request and blocks replay, but it cannot prove that values supplied by this client are truthful.": { en: "Only the opaque character alias, Template ID/fingerprint and required numeric reference values are sent. Formula definitions are loaded from the matching Template on the GM computer; the full statblock stays local. A fresh one-use challenge binds this snapshot to the current request and blocks replay, but it cannot prove that values supplied by this client are truthful.", "pt-BR": "Somente o apelido opaco do personagem, o ID/fingerprint do Template e os valores de refer\xEAncia num\xE9ricos necess\xE1rios s\xE3o enviados. As defini\xE7\xF5es das f\xF3rmulas s\xE3o carregadas do Template correspondente no computador do GM; a ficha completa permanece local. Um desafio novo e de uso \xFAnico vincula este snapshot \xE0 solicita\xE7\xE3o atual e bloqueia a repeti\xE7\xE3o de solicita\xE7\xF5es antigas, mas n\xE3o prova que os valores enviados por este cliente s\xE3o verdadeiros." },
  "Fresh snapshot checked": { en: "Fresh snapshot checked", "pt-BR": "Snapshot recente verificado" },
  "Digest": { en: "Digest", "pt-BR": "Digest" },
  "Matched Template": { en: "Matched Template", "pt-BR": "Template correspondente" },
  "Template": { en: "Template", "pt-BR": "Template" },
  "Formula loaded from the GM Template": { en: "Formula loaded from the GM Template", "pt-BR": "F\xF3rmula carregada do Template do GM" },
  "Character reference values": { en: "Character reference values", "pt-BR": "Valores de refer\xEAncia do personagem" },
  "Candidate values are provided by the player. Confirm or replace them using a trusted character sheet. The GM Template supplies all formulas.": { en: "Candidate values are provided by the player. Confirm or replace them using a trusted character sheet. The GM Template supplies all formulas.", "pt-BR": "Os valores candidatos s\xE3o enviados pelo jogador. Confirme-os ou substitua-os usando uma ficha confi\xE1vel. Todas as f\xF3rmulas v\xEAm do Template do GM." },
  "Some values could not be resolved automatically on the player computer. Fill every blank value from the trusted character sheet before approving.": { en: "Some values could not be resolved automatically on the player computer. Fill every blank value from the trusted character sheet before approving.", "pt-BR": "Alguns valores n\xE3o puderam ser resolvidos automaticamente no computador do jogador. Preencha todos os campos vazios usando a ficha confi\xE1vel antes de aprovar." },
  "These Dice Fields do not reference character numeric values; a matching GM Template is sufficient for formula verification.": { en: "These Dice Fields do not reference character numeric values; a matching GM Template is sufficient for formula verification.", "pt-BR": "Estes Dice Fields n\xE3o fazem refer\xEAncia a valores num\xE9ricos do personagem; um Template correspondente no GM \xE9 suficiente para verificar as f\xF3rmulas." },
  "I confirm these character values. The formulas are taken from the matching GM Template.": { en: "I confirm these character values. The formulas are taken from the matching GM Template.", "pt-BR": "Confirmo estes valores do personagem. As f\xF3rmulas s\xE3o obtidas do Template correspondente no GM." },
  "Approve matching Template": { en: "Approve matching Template", "pt-BR": "Aprovar Template correspondente" },
  "Match character Template with GM": { en: "Match character Template with GM", "pt-BR": "Comparar Template do personagem com o do GM" },
  "Review the resolved Dice Field formulas and approve only character profiles whose values you trust.": { en: "Review the resolved Dice Field formulas and approve only character profiles whose values you trust.", "pt-BR": "Revise as f\xF3rmulas resolvidas dos Dice Fields e aprove somente perfis cujos valores voc\xEA considera confi\xE1veis." },
  "These are player-submitted formula snapshots. Approval restricts rolls to the reviewed formulas, but it does not independently prove the character attributes or values on the player computer.": { en: "These are player-submitted formula snapshots. Approval restricts rolls to the reviewed formulas, but it does not independently prove the character attributes or values on the player computer.", "pt-BR": "Estes s\xE3o snapshots de f\xF3rmulas enviados pelos jogadores. A aprova\xE7\xE3o restringe as rolagens \xE0s f\xF3rmulas revisadas, mas n\xE3o comprova independentemente os atributos ou valores da ficha no computador do jogador." },
  "No character profiles are awaiting review.": { en: "No character profiles are awaiting review.", "pt-BR": "Nenhum perfil de personagem aguarda revis\xE3o." },
  "Source revision": { en: "Source revision", "pt-BR": "Revis\xE3o de origem" },
  "Original": { en: "Original", "pt-BR": "Original" },
  "Approve profile": { en: "Approve profile", "pt-BR": "Aprovar perfil" },
  "Approved profiles": { en: "Approved profiles", "pt-BR": "Perfis aprovados" },
  "Revoke": { en: "Revoke", "pt-BR": "Revogar" },
  "Dice Fields": { en: "Dice Fields", "pt-BR": "Dice Fields" },
  "Verify a character with the GM": { en: "Verify a character with the GM", "pt-BR": "Verificar personagem com o GM" },
  "Only resolved Dice Fields are sent. The full statblock and unrelated character data remain on this computer. The GM reviews the submitted formula snapshot; the client cannot cryptographically prove its own source values.": { en: "Only resolved Dice Fields are sent. The full statblock and unrelated character data remain on this computer. The GM reviews the submitted formula snapshot; the client cannot cryptographically prove its own source values.", "pt-BR": "Somente os Dice Fields resolvidos s\xE3o enviados. A ficha completa e os dados n\xE3o relacionados permanecem neste computador. O GM revisa o snapshot de f\xF3rmulas enviado; o cliente n\xE3o consegue provar criptograficamente os valores de origem." },
  "Submit Dice Fields for GM approval": { en: "Submit Dice Fields for GM approval", "pt-BR": "Enviar Dice Fields para aprova\xE7\xE3o do GM" },
  "Connect Statblock Forge 0.6.0 or newer to submit a character profile.": { en: "Connect Statblock Forge 0.6.0 or newer to submit a character profile.", "pt-BR": "Conecte o Statblock Forge 0.6.0 ou superior para enviar um perfil de personagem." },
  "GM-approved Dice Fields": { en: "GM-approved Dice Fields", "pt-BR": "Dice Fields aprovados pelo GM" },
  "Dice Field": { en: "Dice Field", "pt-BR": "Dice Field" },
  "Roll approved Field": { en: "Roll approved Field", "pt-BR": "Rolar Field aprovado" },
  "Character name or alias": { en: "Character name or alias", "pt-BR": "Nome ou apelido do personagem" },
  "Build a dice pool": { en: "Build a dice pool", "pt-BR": "Montar pool de dados" },
  "Click dice to build a pool. Configure Forge-compatible modifiers below; the GM host builds and rolls the expression.": { en: "Click dice to build a pool. Configure Forge-compatible modifiers below; the GM host builds and rolls the expression.", "pt-BR": "Clique nos dados para montar uma pool. Configure os modificadores compat\xEDveis com o Forge abaixo; o host do GM monta e realiza a rolagem." },
  "Add dice": { en: "Add dice", "pt-BR": "Adicionar dados" },
  "Dice pool": { en: "Dice pool", "pt-BR": "Pool de dados" },
  "Dice": { en: "Dice", "pt-BR": "Dados" },
  "No dice selected": { en: "No dice selected", "pt-BR": "Nenhum dado selecionado" },
  "Invalid modifier": { en: "Invalid modifier", "pt-BR": "Modificador inv\xE1lido" },
  "Clear pool": { en: "Clear pool", "pt-BR": "Limpar pool" },
  "Modifier": { en: "Modifier", "pt-BR": "Modificador" },
  "Roll dice": { en: "Roll dice", "pt-BR": "Rolar dados" },
  "Waiting for the GM\u2026": { en: "Waiting for the GM\u2026", "pt-BR": "Aguardando o GM\u2026" },
  "Your roll was sent to the GM. The result will appear automatically. Please do not click again.": { en: "Your roll was sent to the GM. The result will appear automatically. Please do not click again.", "pt-BR": "Sua rolagem foi enviada ao GM. O resultado aparecer\xE1 automaticamente. N\xE3o clique novamente." },
  "Statblock Forge is not connected. Enter a display name or alias (never a local Vault path) for this dice-pool roll.": { en: "Statblock Forge is not connected. Enter a display name or alias (never a local Vault path) for this dice-pool roll.", "pt-BR": "O Statblock Forge n\xE3o est\xE1 conectado. Informe um nome ou apelido (nunca um caminho local do Vault) para esta rolagem de dados." },
  "A dice pool can contain at most 20 dice.": { en: "A dice pool can contain at most 20 dice.", "pt-BR": "Uma pool pode conter no m\xE1ximo 20 dados." },
  "Choose a target die in the pool.": { en: "Choose a target die in the pool.", "pt-BR": "Escolha um dado da pool para receber os modificadores." },
  "Advantage / Disadvantage": { en: "Advantage / Disadvantage", "pt-BR": "Vantagem / Desvantagem" },
  "Load the GM Set Dice profile to enable any supported advantage rules.": { en: "Load the GM Set Dice profile to enable any supported advantage rules.", "pt-BR": "Carregue o perfil Set Dice do GM para habilitar as regras de vantagem/desvantagem compat\xEDveis." },
  "Advantage and disadvantage use the selected Forge character Template\u2019s Set Dice rules (keep, numeric edge/bane or bonus die).": { en: "Advantage and disadvantage use the selected Forge character Template\u2019s Set Dice rules (keep, numeric edge/bane or bonus die).", "pt-BR": "Vantagem e desvantagem usam as regras de Set Dice do Template do personagem Forge selecionado (manter resultado, b\xF4nus/penalidade num\xE9rica ou dado extra)." },
  "Normal roll": { en: "Normal roll", "pt-BR": "Rolagem normal" },
  "Advantage (Set Dice)": { en: "Advantage (Set Dice)", "pt-BR": "Vantagem (Set Dice)" },
  "Load Set Dice pool": { en: "Load Set Dice pool", "pt-BR": "Carregar pool do Set Dice" },
  "Load Set Dice pool from GM": { en: "Load Set Dice pool from GM", "pt-BR": "Carregar pool do Set Dice do GM" },
  "Update Statblock Forge to 0.5.23 or later to load the GM Set Dice without a local copy.": { en: "Update Statblock Forge to 0.5.23 or later to load the GM Set Dice without a local copy.", "pt-BR": "Atualize o Statblock Forge para a vers\xE3o 0.5.23 ou posterior para carregar o Set Dice do GM sem uma c\xF3pia local." },
  "The Set Dice profile is loaded securely from the GM's session-approved Template. You do not need the custom Set Dice file in your Vault.": { en: "The Set Dice profile is loaded securely from the GM's session-approved Template. You do not need the custom Set Dice file in your Vault.", "pt-BR": "O perfil Set Dice \xE9 carregado com seguran\xE7a do Template aprovado pelo GM para a sess\xE3o. Voc\xEA n\xE3o precisa ter o arquivo Set Dice personalizado no seu Vault." },
  "The selected Forge character does not expose a valid Template identity.": { en: "The selected Forge character does not expose a valid Template identity.", "pt-BR": "O personagem selecionado do Forge n\xE3o fornece uma identidade de Template v\xE1lida." },
  "Set Dice": { en: "Set Dice", "pt-BR": "Set Dice" },
  "Set Dice pool not loaded": { en: "Set Dice pool not loaded", "pt-BR": "Pool do Set Dice n\xE3o carregada" },
  "Select a Forge character to load its Set Dice.": { en: "Select a Forge character to load its Set Dice.", "pt-BR": "Selecione um personagem do Forge para carregar seu Set Dice." },
  "Forge could not read the selected character.": { en: "Forge could not read the selected character.", "pt-BR": "O Forge n\xE3o conseguiu ler o personagem selecionado." },
  "The selected character Template contract is missing or does not match its current fingerprint.": { en: "The selected character Template contract is missing or does not match its current fingerprint.", "pt-BR": "O contrato do Template do personagem est\xE1 ausente ou n\xE3o corresponde \xE0 impress\xE3o digital atual." },
  "does not define the selected advantage rule.": { en: "does not define the selected advantage rule.", "pt-BR": "n\xE3o define a regra de vantagem/desvantagem selecionada." },
  "The selected Set Dice exceeds the manual pool limit.": { en: "The selected Set Dice exceeds the manual pool limit.", "pt-BR": "O Set Dice selecionado excede o limite da pool manual." },
  "Disadvantage (Set Dice)": { en: "Disadvantage (Set Dice)", "pt-BR": "Desvantagem (Set Dice)" },
  "Advantage and disadvantage use the selected Forge character Template\u2019s Set Dice rules (keep, numeric edge/bane or bonus die). The pool must contain all default dice groups from that Set Dice, such as 1d20 or 2d10. The GM resolves the rule from the session-approved Template.": { en: "Advantage and disadvantage use the selected Forge character Template\u2019s Set Dice rules (keep, numeric edge/bane or bonus die). The pool must contain all default dice groups from that Set Dice, such as 1d20 or 2d10. The GM resolves the rule from the session-approved Template.", "pt-BR": "Vantagem e desvantagem usam as regras Set Dice do Template do personagem selecionado no Forge (manter resultado, b\xF4nus/penalidade num\xE9rica ou dado adicional). A pool precisa conter todos os grupos de dados padr\xE3o desse Set Dice, como 1d20 ou 2d10. O GM resolve a regra pelo Template permitido na sess\xE3o." },
  "Advanced dice modifiers": { en: "Advanced dice modifiers", "pt-BR": "Modificadores avan\xE7ados de dados" },
  "Apply modifiers to": { en: "Apply modifiers to", "pt-BR": "Aplicar modificadores a" },
  "Dice group label": { en: "Dice group label", "pt-BR": "R\xF3tulo do grupo de dados" },
  "e.g. fire": { en: "e.g. fire", "pt-BR": "ex.: fogo" },
  "No keep/drop": { en: "No keep/drop", "pt-BR": "Sem manter/descartar" },
  "Keep highest": { en: "Keep highest", "pt-BR": "Manter os maiores" },
  "Keep lowest": { en: "Keep lowest", "pt-BR": "Manter os menores" },
  "Drop highest": { en: "Drop highest", "pt-BR": "Descartar os maiores" },
  "Drop lowest": { en: "Drop lowest", "pt-BR": "Descartar os menores" },
  "Keep / Drop": { en: "Keep / Drop", "pt-BR": "Manter / Descartar" },
  "Keep / Drop count": { en: "Keep / Drop count", "pt-BR": "Quantidade para manter / descartar" },
  "No reroll": { en: "No reroll", "pt-BR": "Sem rerrolagem" },
  "Reroll once": { en: "Reroll once", "pt-BR": "Rerrolar uma vez" },
  "Reroll repeatedly": { en: "Reroll repeatedly", "pt-BR": "Rerrolar repetidamente" },
  "Reroll": { en: "Reroll", "pt-BR": "Rerrolagem" },
  "Reroll comparison": { en: "Reroll comparison", "pt-BR": "Compara\xE7\xE3o da rerrolagem" },
  "Reroll threshold": { en: "Reroll threshold", "pt-BR": "Valor da rerrolagem" },
  "No explosion": { en: "No explosion", "pt-BR": "Sem explos\xE3o" },
  "Explode once": { en: "Explode once", "pt-BR": "Explodir uma vez" },
  "Explode repeatedly": { en: "Explode repeatedly", "pt-BR": "Explodir repetidamente" },
  "Exploding dice": { en: "Exploding dice", "pt-BR": "Dados explosivos" },
  "Explosion comparison": { en: "Explosion comparison", "pt-BR": "Compara\xE7\xE3o da explos\xE3o" },
  "Explosion threshold": { en: "Explosion threshold", "pt-BR": "Valor da explos\xE3o" },
  "No tally": { en: "No tally", "pt-BR": "Sem contagem" },
  "Count successes": { en: "Count successes", "pt-BR": "Contar sucessos" },
  "Count failures": { en: "Count failures", "pt-BR": "Contar falhas" },
  "Success / Failure tally": { en: "Success / Failure tally", "pt-BR": "Contagem de sucessos / falhas" },
  "Tally comparison": { en: "Tally comparison", "pt-BR": "Compara\xE7\xE3o da contagem" },
  "Tally threshold": { en: "Tally threshold", "pt-BR": "Valor-alvo da contagem" },
  "No total arithmetic": { en: "No total arithmetic", "pt-BR": "Sem opera\xE7\xE3o no total" },
  "Multiply total": { en: "Multiply total", "pt-BR": "Multiplicar o total" },
  "Divide total": { en: "Divide total", "pt-BR": "Dividir o total" },
  "Total arithmetic": { en: "Total arithmetic", "pt-BR": "Opera\xE7\xE3o no total" },
  "Multiplier / divisor": { en: "Multiplier / divisor", "pt-BR": "Multiplicador / divisor" },
  "Forge character": { en: "Forge character", "pt-BR": "Personagem do Forge" },
  "Roll label": { en: "Roll label", "pt-BR": "Nome da rolagem" },
  "Visibility": { en: "Visibility", "pt-BR": "Visibilidade" },
  "Public": { en: "Public", "pt-BR": "P\xFAblica" },
  "Private (you and GM)": { en: "Private (you and GM)", "pt-BR": "Privada (voc\xEA e o GM)" },
  "GM only": { en: "GM only", "pt-BR": "Somente GM" },
  "Host view: includes public, private and GM-only rolls.": { en: "Host view: includes public, private and GM-only rolls.", "pt-BR": "Vis\xE3o do host: inclui rolagens p\xFAblicas, privadas e somente do GM." },
  "Player view: includes public rolls and your own private rolls. GM-only rolls are not sent to players.": { en: "Player view: includes public rolls and your own private rolls. GM-only rolls are not sent to players.", "pt-BR": "Vis\xE3o do jogador: inclui rolagens p\xFAblicas e suas pr\xF3prias rolagens privadas. Rolagens somente do GM n\xE3o s\xE3o enviadas aos jogadores." },
  "No rolls have been recorded in this session yet.": { en: "No rolls have been recorded in this session yet.", "pt-BR": "Nenhuma rolagem foi registrada nesta sess\xE3o." },
  "Authoritative Rest state": { en: "Authoritative Rest state", "pt-BR": "Estado autoritativo de Rest" },
  "The host keeps the approved Resource and Counter values as the source of truth. Review the initial values or any out-of-band changes before allowing network Rest.": { en: "The host keeps the approved Resource and Counter values as the source of truth. Review the initial values or any out-of-band changes before allowing network Rest.", "pt-BR": "O host mant\xE9m os valores aprovados de Resources e Counters como fonte da verdade. Revise os valores iniciais ou altera\xE7\xF5es externas antes de permitir Rest pela rede." },
  "No Rest states are awaiting approval.": { en: "No Rest states are awaiting approval.", "pt-BR": "Nenhum estado de Rest aguarda aprova\xE7\xE3o." },
  "Initial Rest state": { en: "Initial Rest state", "pt-BR": "Estado inicial de Rest" },
  "Rest state changed": { en: "Rest state changed", "pt-BR": "Estado de Rest alterado" },
  "Counters": { en: "Counters", "pt-BR": "Counters" },
  "Counter row": { en: "Counter row", "pt-BR": "Linha de Counter" },
  "remaining": { en: "remaining", "pt-BR": "restantes" },
  "used": { en: "used", "pt-BR": "usados" },
  "Current": { en: "Current", "pt-BR": "Atual" },
  "Maximum": { en: "Maximum", "pt-BR": "M\xE1ximo" },
  "Counts up": { en: "Counts up", "pt-BR": "Contagem crescente" },
  "Counts down": { en: "Counts down", "pt-BR": "Contagem decrescente" },
  "Value": { en: "Value", "pt-BR": "Valor" },
  "No tracked Resources or Counter rows were found in this Rest profile.": { en: "No tracked Resources or Counter rows were found in this Rest profile.", "pt-BR": "Nenhum Resource rastreado ou linha de Counter foi encontrado neste perfil de Rest." },
  "Rest formula reference values": { en: "Rest formula reference values", "pt-BR": "Valores de refer\xEAncia das f\xF3rmulas de Rest" },
  "None": { en: "None", "pt-BR": "Nenhum" },
  "Compare these values with the player character sheet. After approval, the host will calculate future Rest operations from its own ledger. Changes made locally outside a host Rest require a new review.": { en: "Compare these values with the player character sheet. After approval, the host will calculate future Rest operations from its own ledger. Changes made locally outside a host Rest require a new review.", "pt-BR": "Compare estes valores com a ficha do jogador. Ap\xF3s a aprova\xE7\xE3o, o host calcular\xE1 os pr\xF3ximos descansos usando seu pr\xF3prio registro. Altera\xE7\xF5es locais fora de um Rest executado pelo host exigem nova revis\xE3o." },
  "I checked these initial Resource, Counter and numeric reference values against the character sheet.": { en: "I checked these initial Resource, Counter and numeric reference values against the character sheet.", "pt-BR": "Conferi estes valores iniciais de Resources, Counters e refer\xEAncias num\xE9ricas com a ficha do personagem." },
  "Approve authoritative Rest state": { en: "Approve authoritative Rest state", "pt-BR": "Aprovar estado autoritativo de Rest" },
  "The GM must approve this character\u2019s initial Rest Resources and Counters before network Rest can be used.": { en: "The GM must approve this character\u2019s initial Rest Resources and Counters before network Rest can be used.", "pt-BR": "O GM precisa aprovar os Resources e Counters iniciais deste personagem antes de usar Rest pela rede." },
  "The character\u2019s Resources, Counters or Rest reference values differ from the GM-approved state. The GM must review the changes.": { en: "The character\u2019s Resources, Counters or Rest reference values differ from the GM-approved state. The GM must review the changes.", "pt-BR": "Os Resources, Counters ou valores de refer\xEAncia de Rest diferem do estado aprovado pelo GM. O GM precisa revisar as altera\xE7\xF5es." },
  "Enable optional remote relay": { en: "Enable optional remote relay", "pt-BR": "Ativar relay remoto opcional" },
  "Relay WSS address": { en: "Relay WSS address", "pt-BR": "Endere\xE7o WSS do relay" },
  "Relay room ID": { en: "Relay room ID", "pt-BR": "ID da sala do relay" },
  "GM agent token": { en: "GM agent token", "pt-BR": "Token do agente do GM" },
  "Player invite token": { en: "Player invite token", "pt-BR": "Token de convite do jogador" },
  "Create a room on your separately hosted relay service first. The relay only forwards encrypted tunnel bytes; it does not host the game session. Room tokens stay in memory and are not saved in plugin settings.": { en: "Create a room on your separately hosted relay service first. The relay only forwards encrypted tunnel bytes; it does not host the game session. Room tokens stay in memory and are not saved in plugin settings.", "pt-BR": "Primeiro crie uma sala no servi\xE7o de relay hospedado separadamente. O relay encaminha apenas bytes do t\xFAnel criptografado; n\xE3o hospeda a sess\xE3o do jogo. Os tokens ficam na mem\xF3ria e n\xE3o s\xE3o salvos nas configura\xE7\xF5es do plugin." },
  "Relay mode is active. The GM listener is bound to loopback only; players must use the remote relay invite. No inbound router port is required.": { en: "Relay mode is active. The GM listener is bound to loopback only; players must use the remote relay invite. No inbound router port is required.", "pt-BR": "O modo relay est\xE1 ativo. O servidor do GM aceita conex\xF5es somente pelo loopback; jogadores devem usar o convite remoto do relay. N\xE3o \xE9 necess\xE1rio abrir uma porta de entrada no roteador." },
  "Copy remote player invite": { en: "Copy remote player invite", "pt-BR": "Copiar convite remoto do jogador" },
  "The relay ticket is a secret. The GM host fingerprint remains a separate trust check and must be verified out of band.": { en: "The relay ticket is a secret. The GM host fingerprint remains a separate trust check and must be verified out of band.", "pt-BR": "O ticket do relay \xE9 secreto. O fingerprint do host do GM continua sendo uma verifica\xE7\xE3o de confian\xE7a separada e deve ser conferido por outro canal." },
  "The relay connection details are retained only in plugin memory. Keep the invite and fingerprint available to reconnect after restarting Obsidian.": { en: "The relay connection details are retained only in plugin memory. Keep the invite and fingerprint available to reconnect after restarting Obsidian.", "pt-BR": "Os dados da conex\xE3o relay ficam somente na mem\xF3ria do plugin. Guarde o convite e o fingerprint para reconectar ap\xF3s reiniciar o Obsidian." },
  "Relay mode is active": { en: "Relay mode is active", "pt-BR": "Modo relay ativo" },
  "Diagnosis": { en: "Diagnosis", "pt-BR": "Diagn\xF3stico" },
  "Candidate paths": { en: "Candidate paths", "pt-BR": "Tipos de candidatos" },
  "Selected path": { en: "Selected path", "pt-BR": "Caminho selecionado" },
  "Candidate errors": { en: "Candidate errors", "pt-BR": "Erros de candidatos" },
  "preparing": { en: "Preparing connection", "pt-BR": "Preparando conex\xE3o" },
  "checking": { en: "Checking network paths", "pt-BR": "Verificando caminhos de rede" },
  "connected-direct": { en: "Connected directly", "pt-BR": "Conectado diretamente" },
  "connected-relayed": { en: "Connected through a relay candidate", "pt-BR": "Conectado por candidato relay" },
  "temporarily-disconnected": { en: "Temporarily disconnected", "pt-BR": "Desconectado temporariamente" },
  "failed-restricted-network": { en: "Network restricts direct connectivity", "pt-BR": "A rede restringe conex\xF5es diretas" },
  "failed-no-compatible-pair": { en: "No compatible candidate pair", "pt-BR": "Nenhum par de candidatos compat\xEDvel" },
  "closed": { en: "Connection closed", "pt-BR": "Conex\xE3o encerrada" },
  "Switch to optional relay": { en: "Switch to optional relay", "pt-BR": "Alternar para relay opcional" },
  "Enter the relay address, room ID and player token supplied by the GM. The GM fingerprint remains independently verified.": { en: "Enter the relay address, room ID and player token supplied by the GM. The GM fingerprint remains independently verified.", "pt-BR": "Informe o endere\xE7o do relay, o ID da sala e o token de jogador fornecidos pelo GM. O fingerprint do GM continua sendo verificado separadamente." },
  "Choose session Templates": { en: "Choose session Templates", "pt-BR": "Escolha os Templates da sess\xE3o" },
  "Manage trusted Templates": { en: "Manage trusted Templates", "pt-BR": "Gerenciar Templates confi\xE1veis" },
  "Select the .forgetemplate files trusted by this active session. Apply changes to update the GM catalog. Changing a Template fingerprint or removing a Template revokes affected character and Rest approvals.": { en: "Select the .forgetemplate files trusted by this active session. Apply changes to update the GM catalog. Changing a Template fingerprint or removing a Template revokes affected character and Rest approvals.", "pt-BR": "Selecione os arquivos .forgetemplate confi\xE1veis para esta sess\xE3o ativa. Aplique as altera\xE7\xF5es para atualizar o cat\xE1logo do GM. Alterar o fingerprint ou remover um Template revoga as aprova\xE7\xF5es de personagens e Rest afetadas." },
  "Apply & refresh trusted Templates": { en: "Apply & refresh trusted Templates", "pt-BR": "Aplicar e atualizar Templates confi\xE1veis" },
  "Applying trusted Template catalog\u2026": { en: "Applying trusted Template catalog\u2026", "pt-BR": "Aplicando cat\xE1logo de Templates confi\xE1veis\u2026" },
  "Reset to active trusted list": { en: "Reset to active trusted list", "pt-BR": "Restaurar lista confi\xE1vel ativa" },
  "Start the GM host before refreshing the trusted Template catalog.": { en: "Start the GM host before refreshing the trusted Template catalog.", "pt-BR": "Inicie o servidor do GM antes de atualizar o cat\xE1logo de Templates confi\xE1veis." },
  "Select between 1 and 32 Templates before applying the trusted catalog.": { en: "Select between 1 and 32 Templates before applying the trusted catalog.", "pt-BR": "Selecione entre 1 e 32 Templates antes de aplicar o cat\xE1logo confi\xE1vel." },
  "Trusted Template catalog refreshed.": { en: "Trusted Template catalog refreshed.", "pt-BR": "Cat\xE1logo de Templates confi\xE1veis atualizado." },
  "Added": { en: "Added", "pt-BR": "Adicionados" },
  "Updated": { en: "Updated", "pt-BR": "Atualizados" },
  "Removed": { en: "Removed", "pt-BR": "Removidos" },
  "Character approvals revoked": { en: "Character approvals revoked", "pt-BR": "Aprova\xE7\xF5es de ficha revogadas" },
  "Rest profiles removed": { en: "Rest profiles removed", "pt-BR": "Perfis de Rest removidos" },
  "No longer available in the GM Vault \u2014 uncheck to remove": { en: "No longer available in the GM Vault \u2014 uncheck to remove", "pt-BR": "N\xE3o est\xE1 mais dispon\xEDvel no Vault do GM \u2014 desmarque para remover" },
  "Only Templates in the active trusted catalog can be used by players. Players need the same .forgetemplate and selected Dice Set ID; the GM's custom Set Dice JSON is authoritative and is supplied by the host.": { en: "Only Templates in the active trusted catalog can be used by players. Players need the same .forgetemplate and selected Dice Set ID; the GM's custom Set Dice JSON is authoritative and is supplied by the host.", "pt-BR": "Os jogadores s\xF3 podem usar Templates no cat\xE1logo confi\xE1vel da sess\xE3o ativa. Eles precisam do mesmo arquivo .forgetemplate e do mesmo ID de Dice Set; o JSON personalizado de dados do GM \xE9 a configura\xE7\xE3o autoritativa e \xE9 fornecido pelo host." },
  "Configured Dice Formulas": { en: "Configured Dice Formulas", "pt-BR": "F\xF3rmulas de dados configuradas" },
  "Select only the .forgetemplate files that players may use in this session. Full execution contracts are fetched only for selected Templates.": { en: "Select only the .forgetemplate files that players may use in this session. Full execution contracts are fetched only for selected Templates.", "pt-BR": "Selecione apenas os arquivos .forgetemplate que os jogadores poder\xE3o usar nesta sess\xE3o. Os contratos completos s\xE3o carregados somente para os Templates selecionados." },
  "Templates selected": { en: "Templates selected", "pt-BR": "Templates selecionados" },
  "Refresh Template list": { en: "Refresh Template list", "pt-BR": "Atualizar lista de Templates" },
  "Select all available": { en: "Select all available", "pt-BR": "Selecionar todos os dispon\xEDveis" },
  "Clear selection": { en: "Clear selection", "pt-BR": "Limpar sele\xE7\xE3o" },
  "Loading Template metadata\u2026": { en: "Loading Template metadata\u2026", "pt-BR": "Carregando informa\xE7\xF5es dos Templates\u2026" },
  "Load the Template list to choose which Templates are available in this session.": { en: "Load the Template list to choose which Templates are available in this session.", "pt-BR": "Carregue a lista de Templates para escolher quais estar\xE3o dispon\xEDveis nesta sess\xE3o." },
  "No .forgetemplate files were found in the GM Vault.": { en: "No .forgetemplate files were found in the GM Vault.", "pt-BR": "Nenhum arquivo .forgetemplate foi encontrado no Vault do GM." },
  "Invalid or unreadable Template \u2014 unavailable": { en: "Invalid or unreadable Template \u2014 unavailable", "pt-BR": "Template inv\xE1lido ou ileg\xEDvel \u2014 indispon\xEDvel" },
  "Duplicate Template ID \u2014 resolve in the GM Vault": { en: "Duplicate Template ID \u2014 resolve in the GM Vault", "pt-BR": "ID de Template duplicado \u2014 corrija no Vault do GM" },
  "Duplicate Template IDs cannot be selected. A session can include at most 32 Templates and 2 MB of execution contracts.": { en: "Duplicate Template IDs cannot be selected. A session can include at most 32 Templates and 2 MB of execution contracts.", "pt-BR": "IDs de Template duplicados n\xE3o podem ser selecionados. Uma sess\xE3o aceita no m\xE1ximo 32 Templates e 2 MB de contratos de execu\xE7\xE3o." },
  "Choose at least one Template before starting the session.": { en: "Choose at least one Template before starting the session.", "pt-BR": "Escolha pelo menos um Template antes de iniciar a sess\xE3o." },
  "Install Statblock Forge 0.6.0 or newer to choose session Templates.": { en: "Install Statblock Forge 0.6.0 or newer to choose session Templates.", "pt-BR": "Instale o Statblock Forge 0.6.0 ou superior para escolher os Templates da sess\xE3o." },
  "Templates enabled for this session": { en: "Templates enabled for this session", "pt-BR": "Templates habilitados para esta sess\xE3o" },
  "Template formulas are loaded from the GM copy, not individually approved.": { en: "Template formulas are loaded from the GM copy, not individually approved.", "pt-BR": "As f\xF3rmulas dos Templates s\xE3o carregadas da c\xF3pia do GM, sem aprova\xE7\xE3o individual." },
  "Ready": { en: "Ready", "pt-BR": "Pronto" },
  "Copy regular relay fallback details": { en: "Copy regular relay fallback details", "pt-BR": "Copiar dados do relay como alternativa" },
  "This invite contains a reusable room-level player token. Share it only with trusted participants; anyone holding it can request to join until the room expires or is revoked. The GM TLS fingerprint is deliberately separate and must be shared through a second trusted channel.": { en: "This invite contains a reusable room-level player token. Share it only with trusted participants; anyone holding it can request to join until the room expires or is revoked. The GM TLS fingerprint is deliberately separate and must be shared through a second trusted channel.", "pt-BR": "Este convite cont\xE9m um token de jogador reutiliz\xE1vel no n\xEDvel da sala. Compartilhe-o apenas com participantes confi\xE1veis; quem o possuir poder\xE1 solicitar entrada at\xE9 a sala expirar ou ser revogada. O fingerprint TLS do GM fica separado intencionalmente e deve ser compartilhado por um segundo canal confi\xE1vel." },
  "Load invitation details": { en: "Load invitation details", "pt-BR": "Carregar dados do convite" },
  "Automatic invitation loaded. Relay room and player credentials are ready.": { en: "Automatic invitation loaded. Relay room and player credentials are ready.", "pt-BR": "Convite autom\xE1tico carregado. A sala do relay e as credenciais do jogador est\xE3o prontas." },
  "Advanced: enter relay details manually": { en: "Advanced: enter relay details manually", "pt-BR": "Avan\xE7ado: inserir dados do relay manualmente" },
  "The invitation contains a private player token. Do not post it publicly. The GM TLS fingerprint is not included; ask the GM to send it separately and verify it through a trusted channel.": { en: "The invitation contains a private player token. Do not post it publicly. The GM TLS fingerprint is not included; ask the GM to send it separately and verify it through a trusted channel.", "pt-BR": "O convite cont\xE9m um token privado de jogador. N\xE3o o publique. O fingerprint TLS do GM n\xE3o est\xE1 inclu\xEDdo; pe\xE7a ao GM que o envie separadamente e verifique-o por um canal confi\xE1vel." },
  "Recovery & synchronization": { en: "Recovery & synchronization", "pt-BR": "Recupera\xE7\xE3o e sincroniza\xE7\xE3o" },
  "Inspect pending Rest commits and cloud events. Retrying only resends prepared operations with the same idempotency keys; it does not calculate them again.": { en: "Inspect pending Rest commits and cloud events. Retrying only resends prepared operations with the same idempotency keys; it does not calculate them again.", "pt-BR": "Consulte confirma\xE7\xF5es de Descanso e eventos na nuvem pendentes. Repetir apenas reenvia opera\xE7\xF5es j\xE1 preparadas com as mesmas chaves de idempot\xEAncia; n\xE3o recalcula os resultados." },
  "No pending Rest operations.": { en: "No pending Rest operations.", "pt-BR": "Nenhuma opera\xE7\xE3o de Descanso pendente." },
  "Pending Rest operations": { en: "Pending Rest operations", "pt-BR": "Opera\xE7\xF5es de Descanso pendentes" },
  "Unknown character": { en: "Unknown character", "pt-BR": "Personagem desconhecido" },
  "Source committed locally": { en: "Source committed locally", "pt-BR": "Origem gravada localmente" },
  "Source awaiting local commit": { en: "Source awaiting local commit", "pt-BR": "Origem aguardando grava\xE7\xE3o local" },
  "Target committed locally": { en: "Target committed locally", "pt-BR": "Destino gravado localmente" },
  "Target awaiting local commit": { en: "Target awaiting local commit", "pt-BR": "Destino aguardando grava\xE7\xE3o local" },
  "Retry prepared Rest delivery": { en: "Retry prepared Rest delivery", "pt-BR": "Reenviar opera\xE7\xE3o de Descanso preparada" },
  "Prepared Rest delivery retry sent": { en: "Prepared Rest delivery retry sent", "pt-BR": "Reenvio da opera\xE7\xE3o preparada enviado" },
  "Waiting for reconnect": { en: "Waiting for reconnect", "pt-BR": "Aguardando reconex\xE3o" },
  "Blocked": { en: "Blocked", "pt-BR": "Bloqueadas" },
  "Retrying resends the same prepared Resource/Counter patch. It never rerolls formulas. The Forge receipt makes replay idempotent; offline players receive pending operations when they reconnect.": { en: "Retrying resends the same prepared Resource/Counter patch. It never rerolls formulas. The Forge receipt makes replay idempotent; offline players receive pending operations when they reconnect.", "pt-BR": "O reenvio transmite o mesmo ajuste de Resource/Counter j\xE1 preparado. Ele nunca rola as f\xF3rmulas novamente. O recibo do Forge impede aplica\xE7\xE3o duplicada; jogadores offline recebem as opera\xE7\xF5es pendentes ao reconectar." },
  "Cloud synchronization": { en: "Cloud synchronization", "pt-BR": "Sincroniza\xE7\xE3o na nuvem" },
  "Cloud events waiting to sync": { en: "Cloud events waiting to sync", "pt-BR": "eventos na nuvem aguardando sincroniza\xE7\xE3o" },
  "with previous failures": { en: "with previous failures", "pt-BR": "com falhas anteriores" },
  "Last synchronization error": { en: "Last synchronization error", "pt-BR": "\xDAltimo erro de sincroniza\xE7\xE3o" },
  "Retry cloud synchronization": { en: "Retry cloud synchronization", "pt-BR": "Tentar sincronizar novamente" },
  "Cloud synchronization retry finished.": { en: "Cloud synchronization retry finished.", "pt-BR": "Tentativa de sincroniza\xE7\xE3o na nuvem conclu\xEDda." },
  "Oldest pending event": { en: "Oldest pending event", "pt-BR": "Evento pendente mais antigo" },
  "No pending recovery work.": { en: "No pending recovery work.", "pt-BR": "Nenhuma recupera\xE7\xE3o pendente." },
  "Campaigns": { en: "Campaigns", "pt-BR": "Campanhas" },
  "Create a campaign": { en: "Create a campaign", "pt-BR": "Criar campanha" },
  "Campaigns keep their own player roster, preselected Templates and separate dice log on the GM computer.": { en: "Campaigns keep their own player roster, preselected Templates and separate dice log on the GM computer.", "pt-BR": "Cada campanha mant\xE9m sua pr\xF3pria lista de jogadores, Templates pr\xE9-selecionados e registro de rolagens no computador do GM." },
  "Campaign name": { en: "Campaign name", "pt-BR": "Nome da campanha" },
  "Create campaign": { en: "Create campaign", "pt-BR": "Criar campanha" },
  "Campaign library": { en: "Campaign library", "pt-BR": "Biblioteca de campanhas" },
  "players": { en: "players", "pt-BR": "jogadores" },
  "rolls": { en: "rolls", "pt-BR": "rolagens" },
  "Selected campaign": { en: "Selected campaign", "pt-BR": "Campanha selecionada" },
  "Select campaign": { en: "Select campaign", "pt-BR": "Selecionar campanha" },
  "Stop the current host before switching campaigns.": { en: "Stop the current host before switching campaigns.", "pt-BR": "Encerre o servidor atual antes de trocar de campanha." },
  "Campaign settings": { en: "Campaign settings", "pt-BR": "Configura\xE7\xF5es da campanha" },
  "Choose the Templates enabled when hosting this campaign and maintain its player roster.": { en: "Choose the Templates enabled when hosting this campaign and maintain its player roster.", "pt-BR": "Escolha os Templates habilitados ao hospedar esta campanha e gerencie sua lista de jogadores." },
  "Preconfigured Templates": { en: "Preconfigured Templates", "pt-BR": "Templates pr\xE9-configurados" },
  "Unavailable": { en: "Unavailable", "pt-BR": "Indispon\xEDvel" },
  "Campaign players": { en: "Campaign players", "pt-BR": "Jogadores da campanha" },
  "No players have been added to this campaign yet.": { en: "No players have been added to this campaign yet.", "pt-BR": "Nenhum jogador foi adicionado a esta campanha." },
  "Linked to a session player": { en: "Linked to a session player", "pt-BR": "Vinculado a um jogador da sess\xE3o" },
  "Player display name": { en: "Player display name", "pt-BR": "Nome de exibi\xE7\xE3o do jogador" },
  "Add player": { en: "Add player", "pt-BR": "Adicionar jogador" },
  "Add player to campaign": { en: "Add player to campaign", "pt-BR": "Adicionar jogador \xE0 campanha" },
  "Add connected session players": { en: "Add connected session players", "pt-BR": "Adicionar jogadores conectados" },
  "Campaign entry codes identify returning players and authorize their admission; ordinary session invitations still require GM approval.": { en: "Campaign entry codes authorize player admission only. They do not approve a character sheet; each campaign character must be submitted for separate GM review.", "pt-BR": "Os c\xF3digos de campanha autorizam apenas a entrada do jogador. Eles n\xE3o aprovam fichas; cada personagem precisa ser enviado separadamente para revis\xE3o do GM." },
  "Use campaign for next session": { en: "Use campaign for next session", "pt-BR": "Usar campanha na pr\xF3xima sess\xE3o" },
  "Stop the current host before changing the campaign for a new session.": { en: "Stop the current host before changing the campaign for a new session.", "pt-BR": "Encerre o servidor atual antes de trocar de campanha para uma nova sess\xE3o." },
  "Delete campaign": { en: "Delete campaign", "pt-BR": "Excluir campanha" },
  "Delete campaign confirmation": { en: 'Delete campaign "{campaign}"?\n\nThis permanently deletes its player roster, preconfigured Templates and campaign Roll Log from this Vault. This action cannot be undone.', "pt-BR": 'Excluir a campanha "{campaign}"?\n\nIsso apagar\xE1 permanentemente a lista de jogadores, os Templates pr\xE9-configurados e o Roll Log da campanha neste Vault. Esta a\xE7\xE3o n\xE3o pode ser desfeita.' },
  "Stop the current host before deleting a campaign.": { en: "Stop the current host before deleting a campaign.", "pt-BR": "Encerre o servidor atual antes de excluir uma campanha." },
  "No campaigns have been created yet.": { en: "No campaigns have been created yet.", "pt-BR": "Nenhuma campanha foi criada ainda." },
  "Generate return code": { en: "Generate return code", "pt-BR": "Gerar c\xF3digo de retorno" },
  "Regenerate return code": { en: "Regenerate return code", "pt-BR": "Gerar novo c\xF3digo de retorno" },
  "Copy return code": { en: "Copy return code", "pt-BR": "Copiar c\xF3digo de retorno" },
  "Generate campaign entry code": { en: "Generate campaign entry code", "pt-BR": "Gerar c\xF3digo de entrada da campanha" },
  "Regenerate campaign entry code": { en: "Regenerate campaign entry code", "pt-BR": "Gerar novo c\xF3digo de entrada" },
  "Copy campaign entry code": { en: "Copy campaign entry code", "pt-BR": "Copiar c\xF3digo de entrada" },
  "Join with a campaign code": { en: "Join with a campaign code", "pt-BR": "Entrar com c\xF3digo da campanha" },
  "Paste the complete code generated for your player entry. It includes the connection details and restores your campaign identity. First-time campaign entry requires separate GM approval of a character sheet; later returns preserve that approval.": { en: "Paste the complete code generated for your player entry. It includes the connection details and restores your campaign identity. First-time campaign entry requires separate GM approval of a character sheet; later returns preserve that approval.", "pt-BR": "Cole o c\xF3digo completo gerado para seu cadastro de jogador. Ele inclui os dados de conex\xE3o e restaura sua identidade na campanha. Na primeira entrada, o GM precisa aprovar uma ficha; retornos posteriores preservam essa aprova\xE7\xE3o." },
  "Campaign entry code": { en: "Campaign entry code", "pt-BR": "C\xF3digo de entrada da campanha" },
  "This code replaces the ordinary session invitation for this campaign player. Treat it like a password. The GM can regenerate it to invalidate the previous code.": { en: "This code replaces the ordinary session invitation for this campaign player. Treat it like a password. The GM can regenerate it to invalidate the previous code.", "pt-BR": "Este c\xF3digo substitui o convite normal da sess\xE3o para este jogador. Trate-o como uma senha. O GM pode gerar outro para invalidar o anterior." },
  "Connecting with campaign code\u2026": { en: "Connecting with campaign code\u2026", "pt-BR": "Conectando com c\xF3digo da campanha\u2026" },
  "Join campaign": { en: "Join campaign", "pt-BR": "Entrar na campanha" },
  "Or connect with a standard invitation": { en: "Or connect with a standard invitation", "pt-BR": "Ou conectar com um convite tradicional" },
  "Campaign identity restored": { en: "Campaign identity restored", "pt-BR": "Identidade da campanha restaurada" },
  "Generate a fresh code for each hosted session. The code restores this roster entry and replaces the normal invitation and manual approval.": { en: "Generate a fresh code for each hosted session. It bypasses only player-admission approval. A first-time campaign entry still requires GM approval of a character sheet; later returns preserve that campaign approval.", "pt-BR": "Gere um novo c\xF3digo para cada sess\xE3o hospedada. Ele dispensa apenas a aprova\xE7\xE3o de entrada do jogador. Na primeira entrada na campanha, a ficha ainda precisa ser aprovada pelo GM; retornos posteriores preservam essa aprova\xE7\xE3o." },
  "Rejoin an existing campaign": { en: "Rejoin an existing campaign", "pt-BR": "Voltar a uma campanha existente" },
  "Campaign return code attaches your player to the campaign roster. First-time campaign entry requires GM approval of a character sheet; later returns preserve that approval unless it is revoked.": { en: "Campaign return code attaches your player to the campaign roster. First-time campaign entry requires GM approval of a character sheet; later returns preserve that approval unless it is revoked.", "pt-BR": "O c\xF3digo vincula seu jogador \xE0 lista da campanha. Na primeira entrada, o GM precisa aprovar uma ficha; retornos posteriores preservam essa aprova\xE7\xE3o, a menos que ela seja revogada." },
  "Characters awaiting GM approval": { en: "Characters awaiting GM approval", "pt-BR": "Personagens aguardando aprova\xE7\xE3o do GM" },
  "Only characters with both a GM-approved character sheet and a GM-approved Rest state appear in the Rest selector. Submit the character sheet first, then request approval for its Resources, Counters and Rest references.": { en: "Only characters with both a GM-approved character sheet and a GM-approved Rest state appear in the Rest selector. Submit the character sheet first, then request approval for its Resources, Counters and Rest references.", "pt-BR": "Somente personagens com ficha e estado de Rest aprovados pelo GM aparecem na sele\xE7\xE3o. Envie primeiro a ficha e depois solicite a aprova\xE7\xE3o de seus Resources, Counters e refer\xEAncias de descanso." },
  "Submit character sheet for GM approval": { en: "Submit character sheet for GM approval", "pt-BR": "Enviar ficha para aprova\xE7\xE3o do GM" },
  "Character sheet submitted; waiting for GM approval.": { en: "Character sheet submitted; waiting for GM approval.", "pt-BR": "Ficha enviada; aguardando aprova\xE7\xE3o do GM." },
  "The GM approved this character sheet.": { en: "The GM approved this character sheet.", "pt-BR": "O GM aprovou esta ficha." },
  "Request GM Rest approval": { en: "Request GM Rest approval", "pt-BR": "Solicitar aprova\xE7\xE3o do Rest ao GM" },
  "This character is not available in the current Rest approval list. Refresh its Rest approval.": { en: "This character is not available in the current Rest approval list. Refresh its Rest approval.", "pt-BR": "Este personagem n\xE3o est\xE1 dispon\xEDvel na lista atual de aprova\xE7\xF5es de Rest. Atualize sua aprova\xE7\xE3o de Rest." },
  "A character needs both a GM-approved Template/Fields profile and an approved Rest state for its current Resources, Counters and Rest references before it can be selected.": { en: "A character needs both a GM-approved Template/Fields profile and an approved Rest state for its current Resources, Counters and Rest references before it can be selected.", "pt-BR": "Um personagem precisa ter o perfil de Template/Fields e o estado de Rest aprovados pelo GM, incluindo Resources, Counters e refer\xEAncias atuais de descanso, antes de aparecer na sele\xE7\xE3o." },
  "Campaign return code": { en: "Campaign return code", "pt-BR": "C\xF3digo de retorno da campanha" },
  "Rejoin campaign": { en: "Rejoin campaign", "pt-BR": "Voltar \xE0 campanha" },
  "Checking code\u2026": { en: "Checking code\u2026", "pt-BR": "Verificando c\xF3digo\u2026" },
  "Campaign return confirmed": { en: "Campaign return confirmed", "pt-BR": "Retorno \xE0 campanha confirmado" },
  "Connect to the GM session first, then enter the reusable return code the GM generated for your campaign roster entry. This does not replace the normal session invitation or GM session approval.": { en: "Connect to the GM session first, then enter the reusable return code the GM generated for your campaign roster entry. This does not replace the normal session invitation or GM session approval.", "pt-BR": "Entre primeiro na sess\xE3o do GM e depois informe o c\xF3digo reutiliz\xE1vel que ele gerou para seu cadastro na campanha. Esse c\xF3digo n\xE3o substitui o convite normal da sess\xE3o nem a aprova\xE7\xE3o do GM para entrar." },
  "Campaign log": { en: "Campaign log", "pt-BR": "Registro da campanha" },
  "GM": { en: "GM", "pt-BR": "GM" },
  "Participant": { en: "Participant", "pt-BR": "Participante" },
  "All participants": { en: "All participants", "pt-BR": "Todos os participantes" },
  "Sort by time": { en: "Sort by time", "pt-BR": "Ordenar por hor\xE1rio" },
  "Newest first": { en: "Newest first", "pt-BR": "Mais recentes primeiro" },
  "Oldest first": { en: "Oldest first", "pt-BR": "Mais antigas primeiro" },
  "No log entries match these filters.": { en: "No log entries match these filters.", "pt-BR": "Nenhuma entrada do registro corresponde a esses filtros." },
  "Show formula": { en: "Show formula", "pt-BR": "Mostrar f\xF3rmula" },
  "No rolls have been recorded for this campaign yet.": { en: "No rolls have been recorded for this campaign yet.", "pt-BR": "Ainda n\xE3o h\xE1 rolagens registradas nesta campanha." },
  "Active campaign": { en: "Active campaign", "pt-BR": "Campanha ativa" },
  "Load the Template list to configure this campaign.": { en: "Load the Template list to configure this campaign.", "pt-BR": "Carregue a lista de Templates para configurar esta campanha." },
  "Campaign character approval required": { en: "Campaign character approval required", "pt-BR": "Aprova\xE7\xE3o de ficha exigida pela campanha" },
  "Your campaign invitation restored your player entry, but it does not approve a character sheet. Select a Forge character and submit it for GM review. Campaign dice-pool rolls remain locked until a sheet is approved.": { en: "Your campaign invitation restored your player entry, but it does not approve a character sheet. Select a Forge character and submit it for GM review. Campaign dice-pool rolls remain locked until a sheet is approved.", "pt-BR": "Seu convite restaurou seu cadastro de jogador na campanha, mas n\xE3o aprova uma ficha. Selecione uma ficha do Forge e envie-a para an\xE1lise do GM. As rolagens de pool da campanha permanecem bloqueadas at\xE9 uma ficha ser aprovada." },
  "Submit character for GM approval": { en: "Submit character for GM approval", "pt-BR": "Enviar ficha para aprova\xE7\xE3o do GM" },
  "Go to Session and submit a character sheet for GM approval before using the campaign dice pool.": { en: "Go to Session and submit a character sheet for GM approval before using the campaign dice pool.", "pt-BR": "V\xE1 at\xE9 Sess\xE3o e envie uma ficha para aprova\xE7\xE3o do GM antes de usar a pool de dados da campanha." },
  "Open an approved campaign character": { en: "Open an approved campaign character", "pt-BR": "Abra uma ficha aprovada da campanha" },
  "The GM approved a character sheet, but that character is not currently available in Statblock Forge. Open the approved character locally and return here.": { en: "The GM approved a character sheet, but that character is not currently available in Statblock Forge. Open the approved character locally and return here.", "pt-BR": "O GM aprovou uma ficha, mas esse personagem n\xE3o est\xE1 dispon\xEDvel no Statblock Forge neste momento. Abra a ficha aprovada localmente e volte aqui." },
  "Characters awaiting GM Rest approval": { en: "Characters awaiting GM Rest approval", "pt-BR": "Fichas aguardando aprova\xE7\xE3o de Rest pelo GM" },
  "Only characters whose current Resources, Counters and Rest reference values were approved by the GM appear in the Rest selector. Submit another character below to request approval.": { en: "Only characters whose current Resources, Counters and Rest reference values were approved by the GM appear in the Rest selector. Submit another character below to request approval.", "pt-BR": "Apenas personagens cujos Resources, Counters e valores de refer\xEAncia do Rest foram aprovados pelo GM aparecem na sele\xE7\xE3o de descanso. Envie outra ficha abaixo para solicitar aprova\xE7\xE3o." },
  "No GM-approved characters are available for Rest yet.": { en: "No GM-approved characters are available for Rest yet.", "pt-BR": "Ainda n\xE3o h\xE1 fichas aprovadas pelo GM dispon\xEDveis para Rest." },
  "A character must have its current Resources, Counters and Rest references approved by the GM before it can be selected for Rest.": { en: "A character must have its current Resources, Counters and Rest references approved by the GM before it can be selected for Rest.", "pt-BR": "O GM precisa aprovar os Resources, Counters e refer\xEAncias de Rest atuais da ficha antes que ela possa ser selecionada para descanso." },
  "Request GM approval": { en: "Request GM approval", "pt-BR": "Solicitar aprova\xE7\xE3o do GM" },
  "Preparing approval request\u2026": { en: "Preparing approval request\u2026", "pt-BR": "Preparando solicita\xE7\xE3o de aprova\xE7\xE3o\u2026" },
  "Submitted to GM; waiting for Rest approval.": { en: "Submitted to GM; waiting for Rest approval.", "pt-BR": "Enviado ao GM; aguardando aprova\xE7\xE3o do Rest." },
  "The GM-approved Rest state is already available for this character.": { en: "The GM-approved Rest state is already available for this character.", "pt-BR": "O estado de Rest aprovado pelo GM j\xE1 est\xE1 dispon\xEDvel para esta ficha." },
  "Choose which GM-approved local character will receive the Rest changes.": { en: "Choose which GM-approved local character will receive the Rest changes.", "pt-BR": "Escolha qual ficha local aprovada pelo GM receber\xE1 as altera\xE7\xF5es do Rest." }
};
function t(key, language = "en") {
  return strings[key]?.[language] ?? key;
}

// src/security/opaqueCharacterId.ts
var UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isOpaqueCharacterId(value) {
  return typeof value === "string" && UUID_V4.test(value);
}

// src/security/characterVerificationChallenge.ts
var import_node_crypto4 = require("node:crypto");
var CHALLENGE_TTL_MS = 5 * 60 * 1e3;
var MAX_PENDING_CHALLENGES = 256;
function isRecord6(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord6(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
function profileCore(value) {
  return {
    version: 3,
    characterId: value.characterId,
    characterName: value.characterName,
    sourceRevision: value.sourceRevision,
    templateId: value.templateId,
    templateFingerprint: value.templateFingerprint,
    referenceValues: Object.fromEntries(Object.entries(value.referenceValues).sort(([a], [b]) => a.localeCompare(b)))
  };
}
function challengeCore(challenge) {
  return { challengeId: challenge.challengeId, nonce: challenge.nonce, issuedAt: challenge.issuedAt };
}
function computeCharacterVerificationDigest(profile, challenge) {
  const payload = stableJson({ challenge: challengeCore(challenge), profile: profileCore(profile) });
  return (0, import_node_crypto4.createHash)("sha256").update(payload, "utf8").digest("hex");
}
function createCharacterVerificationSourceProof(profile, challenge, now = Date.now()) {
  if (!isRecord6(challenge) || typeof challenge.challengeId !== "string" || !/^[0-9a-f-]{36}$/i.test(challenge.challengeId) || typeof challenge.nonce !== "string" || !/^[a-f0-9]{64}$/.test(challenge.nonce) || !Number.isFinite(challenge.issuedAt) || !Number.isFinite(challenge.expiresAt) || challenge.expiresAt <= now || challenge.issuedAt > now + 3e4) {
    throw new Error("The GM character-verification challenge is missing or expired. Request a new challenge.");
  }
  return {
    challengeId: challenge.challengeId,
    nonce: challenge.nonce,
    issuedAt: challenge.issuedAt,
    digest: computeCharacterVerificationDigest(profile, challenge)
  };
}
var CharacterVerificationChallengeRegistry = class {
  pending = /* @__PURE__ */ new Map();
  issue(ownerPlayerId, now = Date.now()) {
    if (typeof ownerPlayerId !== "string" || ownerPlayerId.trim().length < 1 || ownerPlayerId.length > 128) {
      throw new Error("A valid connected player is required for a character-verification challenge.");
    }
    if (!Number.isFinite(now)) throw new Error("The challenge clock is invalid.");
    this.prune(now);
    if (!this.pending.has(ownerPlayerId) && this.pending.size >= MAX_PENDING_CHALLENGES) {
      throw new Error("The host has too many pending verification challenges. Try again shortly.");
    }
    const challenge = {
      ownerPlayerId,
      challengeId: (0, import_node_crypto4.randomUUID)(),
      nonce: (0, import_node_crypto4.randomBytes)(32).toString("hex"),
      issuedAt: now,
      expiresAt: now + CHALLENGE_TTL_MS
    };
    this.pending.set(ownerPlayerId, challenge);
    return {
      challengeId: challenge.challengeId,
      nonce: challenge.nonce,
      issuedAt: challenge.issuedAt,
      expiresAt: challenge.expiresAt
    };
  }
  verifyAndConsume(ownerPlayerId, profile, proof, now = Date.now()) {
    const pending = this.pending.get(ownerPlayerId);
    if (!pending) throw new Error("Request a fresh character-verification challenge from the GM before submitting this profile.");
    if (now > pending.expiresAt || now < pending.issuedAt - 3e4) {
      this.pending.delete(ownerPlayerId);
      throw new Error("The character-verification challenge expired. Request a new challenge.");
    }
    if (!isRecord6(proof) || proof.challengeId !== pending.challengeId || proof.nonce !== pending.nonce || proof.issuedAt !== pending.issuedAt || typeof proof.digest !== "string" || !/^[a-f0-9]{64}$/.test(proof.digest)) {
      throw new Error("The character snapshot does not match the latest challenge issued to this player. Request a new challenge.");
    }
    const expected = computeCharacterVerificationDigest(profile, pending);
    const expectedBuffer = Buffer.from(expected, "hex");
    const suppliedBuffer = Buffer.from(proof.digest, "hex");
    if (expectedBuffer.length !== suppliedBuffer.length || !(0, import_node_crypto4.timingSafeEqual)(expectedBuffer, suppliedBuffer)) {
      throw new Error("The character snapshot digest is invalid. Re-read the character in Statblock Forge and submit again.");
    }
    this.pending.delete(ownerPlayerId);
    return { challengeId: pending.challengeId, digest: expected, issuedAt: pending.issuedAt, verifiedAt: now };
  }
  clearPlayer(ownerPlayerId) {
    this.pending.delete(ownerPlayerId);
  }
  clear() {
    this.pending.clear();
  }
  prune(now) {
    for (const [playerId, challenge] of this.pending) {
      if (challenge.expiresAt < now) this.pending.delete(playerId);
    }
  }
};

// src/integration/statblock-forge/verifiedProfileAdapter.ts
async function createCharacterVerificationProposal(api, localCharacterId, publicCharacterId, challenge) {
  if (!isOpaqueCharacterId(publicCharacterId)) throw new Error("A valid opaque character alias is required; local Forge paths cannot be shared.");
  const characters = await api.listCharacters();
  const character = characters.find((item) => item.id === localCharacterId);
  if (!character) throw new Error("The selected Statblock Forge character is no longer available.");
  const snapshot = await api.readCharacter(localCharacterId);
  if (!snapshot) throw new Error("The selected Forge character could not be read.");
  if (!snapshot.templateId || !/^[a-f0-9]{64}$/.test(snapshot.templateFingerprint ?? "")) {
    throw new Error("The linked Forge Template does not expose a valid execution identity. Update Statblock Forge to a release providing public Dice Roll Together API v3.");
  }
  const contract = await api.getTemplateRollContract(snapshot.templateId, { requireDiceSet: false });
  if (!contract || contract.fingerprint !== snapshot.templateFingerprint) {
    throw new Error("The linked Template changed while preparing the profile. Reload the character and try again.");
  }
  if (contract.diceFields.length > 64) throw new Error("This Template has more than 64 Dice Fields. Reduce the Template before submitting it.");
  const referenceValues = {};
  for (const field of contract.diceFields) {
    let prepared;
    if (typeof api.collectDiceFieldReferenceCandidates === "function") {
      prepared = await api.collectDiceFieldReferenceCandidates(localCharacterId, field.fieldKey);
    } else {
      prepared = await api.prepareDiceFieldRoll(localCharacterId, field.fieldKey);
    }
    if (!prepared) throw new Error(`Forge could not read Dice Field ${field.fieldKey}. Reload the character and try again.`);
    if (prepared.templateId !== contract.templateId || prepared.templateFingerprint !== contract.fingerprint) {
      throw new Error("The character Template changed while its Dice Field values were being prepared. Reload and try again.");
    }
    if (prepared.originalFormula.trim() !== field.formula.trim()) {
      throw new Error(`Dice Field ${field.fieldKey} no longer matches its Template definition. Reload the character.`);
    }
    for (const reference of field.references) {
      const value = prepared.referenceValues[reference];
      if (!Number.isSafeInteger(value) || Math.abs(Number(value)) > 1e9) continue;
      const previous = referenceValues[reference];
      if (previous !== void 0 && previous !== value) throw new Error(`Reference ${reference} resolved inconsistently across Dice Fields.`);
      referenceValues[reference] = value;
    }
  }
  const proposalCore = {
    version: 3,
    characterId: publicCharacterId,
    characterName: character.name,
    sourceRevision: snapshot.revision,
    templateId: contract.templateId,
    templateFingerprint: contract.fingerprint,
    referenceValues
  };
  const proposal = {
    ...proposalCore,
    sourceProof: createCharacterVerificationSourceProof(proposalCore, challenge)
  };
  if (new TextEncoder().encode(JSON.stringify(proposal)).length > 8 * 1024) {
    throw new Error("The Template-match profile exceeds the 8 KB verification limit.");
  }
  return proposal;
}

// src/roll-log/model.ts
function getRollLogPrimaryText(entry) {
  const label = entry.label.trim();
  return label ? { kind: "label", text: label } : { kind: "formula", text: entry.formula };
}
var MAX_ENTRIES = 500;
var RollLogStore = class {
  entries = [];
  eventIds = /* @__PURE__ */ new Set();
  add(entry) {
    if (this.eventIds.has(entry.eventId)) return false;
    this.entries.push(structuredClone(entry));
    this.eventIds.add(entry.eventId);
    while (this.entries.length > MAX_ENTRIES) {
      const removed = this.entries.shift();
      if (removed) this.eventIds.delete(removed.eventId);
    }
    return true;
  }
  list() {
    return this.entries.map((entry) => structuredClone(entry));
  }
  remove(eventId) {
    const index = this.entries.findIndex((entry) => entry.eventId === eventId);
    if (index < 0) return false;
    this.entries.splice(index, 1);
    this.eventIds.delete(eventId);
    return true;
  }
  restore(entries) {
    if (entries.length > MAX_ENTRIES || entries.some((entry) => !isSharedRollLogEntry(entry))) {
      throw new Error("Persisted Roll Log data is invalid or exceeds the entry limit.");
    }
    this.clear();
    for (const entry of entries) this.add(entry);
  }
  clear() {
    this.entries.length = 0;
    this.eventIds.clear();
  }
};
function isRollVisibility(value) {
  return value === "public" || value === "private" || value === "gm-only";
}
function isSharedRollLogEntry(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value;
  if (typeof entry.eventId !== "string" || typeof entry.requestId !== "string" || typeof entry.playerId !== "string" || typeof entry.playerName !== "string" || typeof entry.characterId !== "string" || typeof entry.characterName !== "string" || typeof entry.label !== "string" || typeof entry.formula !== "string" || typeof entry.createdAt !== "number" || !Number.isFinite(entry.createdAt) || !isRollVisibility(entry.visibility)) return false;
  if (!entry.result || typeof entry.result !== "object" || Array.isArray(entry.result)) return false;
  const result = entry.result;
  return typeof result.formula === "string" && typeof result.total === "number" && Number.isFinite(result.total) && Array.isArray(result.rolls);
}

// src/roll-log/filters.ts
function getRollLogParticipants(entries, gmLabel = "GM") {
  const participants = /* @__PURE__ */ new Map([
    ["gm", { playerId: "gm", playerName: gmLabel }]
  ]);
  for (const entry of entries) {
    if (typeof entry.playerId !== "string" || !entry.playerId) continue;
    const playerName = entry.playerId === "gm" ? gmLabel : entry.playerName.trim();
    participants.set(entry.playerId, {
      playerId: entry.playerId,
      playerName: playerName || "Player"
    });
  }
  return [...participants.values()].sort((left, right) => {
    if (left.playerId === "gm") return -1;
    if (right.playerId === "gm") return 1;
    return left.playerName.localeCompare(right.playerName);
  });
}
function filterAndSortRollLog(entries, actorFilter, sortOrder) {
  const filtered = entries.filter((entry) => {
    if (actorFilter === "all") return true;
    if (actorFilter === "gm") return entry.playerId === "gm";
    return entry.playerId === actorFilter.slice("player:".length);
  });
  return filtered.map((entry, index) => ({ entry, index })).sort((left, right) => {
    const timeDifference = sortOrder === "newest" ? right.entry.createdAt - left.entry.createdAt : left.entry.createdAt - right.entry.createdAt;
    return timeDifference || left.index - right.index;
  }).map(({ entry }) => entry);
}

// src/core/formula/dicePool.ts
var MANUAL_DIE_TYPES = [4, 6, 8, 10, 12, 20, 100, "%", "F"];
var MAX_MANUAL_POOL_DICE = 20;
var MAX_MANUAL_POOL_MODIFIER = 999;
var COMPARISONS = /* @__PURE__ */ new Set(["=", "<", "<=", ">", ">="]);
function isRecord7(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function dieToken(type) {
  if (type === "F") return "dF";
  if (type === "%") return "d%";
  return `d${type}`;
}
function isManualDieType(value) {
  return value === "F" || value === "%" || typeof value === "number" && Number.isSafeInteger(value) && value >= 2 && value <= 999;
}
function getManualDicePoolTypes(pool) {
  const numeric = Object.keys(pool).filter((key) => /^\d+$/.test(key)).map(Number).filter((faces) => (pool[faces] ?? 0) > 0).sort((a, b) => a - b);
  const result = [...numeric];
  if ((pool["%"] ?? 0) > 0) result.push("%");
  if ((pool.F ?? 0) > 0) result.push("F");
  return result;
}
function normalizeManualDicePool(value) {
  if (!isRecord7(value)) throw new Error("Choose dice for the pool.");
  const normalized = {};
  let total = 0;
  for (const [key, rawCount] of Object.entries(value)) {
    const type = key === "F" || key === "%" ? key : /^\d+$/.test(key) ? Number(key) : null;
    if (type === null || !isManualDieType(type)) throw new Error(`Unsupported die type: ${key === "F" ? "dF" : key === "%" ? "d%" : `d${key}`}.`);
    if (!Number.isSafeInteger(rawCount) || Number(rawCount) < 0 || Number(rawCount) > MAX_MANUAL_POOL_DICE) {
      throw new Error("Each die count must be a whole number from 0 to 20.");
    }
    if (Number(rawCount) > 0) normalized[type] = Number(rawCount);
    total += Number(rawCount);
  }
  if (total < 1) throw new Error("Add at least one die to the pool.");
  if (total > MAX_MANUAL_POOL_DICE) throw new Error(`A dice pool can contain at most ${MAX_MANUAL_POOL_DICE} dice.`);
  return normalized;
}
function numericFaces(type) {
  if (type === "F") return null;
  return type === "%" ? 100 : type;
}
function validateComparison(value) {
  if (typeof value !== "string" || !COMPARISONS.has(value)) throw new Error("Choose a valid comparison operator.");
}
function validateThreshold(value, type, allowZero = false) {
  const max = numericFaces(type);
  if (max === null) throw new Error("Numeric thresholds are not available for Fate dice.");
  if (!Number.isSafeInteger(value) || Number(value) < (allowZero ? 0 : 1) || Number(value) > max) {
    throw new Error(`The threshold for ${dieToken(type)} must be ${allowZero ? "0" : "1"} to ${max}.`);
  }
  return Number(value);
}
function normalizeOptions(value, pool) {
  if (value === void 0 || value === null) return {};
  if (!isRecord7(value)) throw new Error("The dice-pool options are invalid.");
  const allowed = /* @__PURE__ */ new Set(["advantage", "targetDie", "label", "keepDrop", "reroll", "explode", "tally", "arithmetic"]);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error("The dice-pool options contain an unsupported property.");
  const result = {};
  if (value.advantage !== void 0) {
    if (value.advantage !== "advantage" && value.advantage !== "disadvantage") throw new Error("Choose advantage or disadvantage.");
    result.advantage = value.advantage;
  }
  const hasDieModifiers = ["label", "keepDrop", "reroll", "explode", "tally"].some((key) => value[key] !== void 0);
  let targetDie;
  if (hasDieModifiers) {
    if (!isManualDieType(value.targetDie) || !(pool[value.targetDie] ?? 0)) throw new Error("Choose a die in the pool to receive the Forge modifiers.");
    targetDie = value.targetDie;
    result.targetDie = targetDie;
  } else if (value.targetDie !== void 0) {
    if (!isManualDieType(value.targetDie) || !(pool[value.targetDie] ?? 0)) throw new Error("The selected modifier die is not in the pool.");
    result.targetDie = value.targetDie;
    targetDie = value.targetDie;
  }
  if (value.label !== void 0) {
    if (typeof value.label !== "string" || !/^[\p{L}\p{N} '\-]{1,24}$/u.test(value.label.trim())) {
      throw new Error("A dice group label must contain 1 to 24 letters, numbers, spaces, apostrophes or hyphens.");
    }
    result.label = value.label.trim();
  }
  if (value.keepDrop !== void 0) {
    if (!isRecord7(value.keepDrop) || value.keepDrop.mode !== "keep" && value.keepDrop.mode !== "drop" || value.keepDrop.end !== "highest" && value.keepDrop.end !== "lowest" || !Number.isSafeInteger(value.keepDrop.count) || Number(value.keepDrop.count) < 1 || Number(value.keepDrop.count) > MAX_MANUAL_POOL_DICE) {
      throw new Error("Keep/Drop must specify a valid mode, direction and count from 1 to 20.");
    }
    if (Number(value.keepDrop.count) > (pool[targetDie] ?? 0)) throw new Error("Keep/Drop count cannot exceed the number of selected target dice.");
    result.keepDrop = { mode: value.keepDrop.mode, end: value.keepDrop.end, count: Number(value.keepDrop.count) };
  }
  if (value.reroll !== void 0) {
    if (!isRecord7(value.reroll) || value.reroll.mode !== "once" && value.reroll.mode !== "repeat") throw new Error("Choose a valid reroll mode.");
    validateComparison(value.reroll.operator);
    result.reroll = { mode: value.reroll.mode, operator: value.reroll.operator, value: validateThreshold(value.reroll.value, targetDie) };
  }
  if (value.explode !== void 0) {
    if (!isRecord7(value.explode) || value.explode.mode !== "once" && value.explode.mode !== "repeat" || value.explode.operator !== ">" && value.explode.operator !== ">=") throw new Error("Choose a valid explosion mode and comparison.");
    result.explode = { mode: value.explode.mode, operator: value.explode.operator, value: validateThreshold(value.explode.value, targetDie) };
  }
  if (value.tally !== void 0) {
    if (!isRecord7(value.tally) || value.tally.mode !== "successes" && value.tally.mode !== "failures") throw new Error("Choose a valid success/failure tally mode.");
    validateComparison(value.tally.operator);
    result.tally = { mode: value.tally.mode, operator: value.tally.operator, value: validateThreshold(value.tally.value, targetDie, true) };
  }
  if (value.arithmetic !== void 0) {
    if (!isRecord7(value.arithmetic) || value.arithmetic.operator !== "multiply" && value.arithmetic.operator !== "divide" || !Number.isSafeInteger(value.arithmetic.value) || Number(value.arithmetic.value) < 2 || Number(value.arithmetic.value) > 99) {
      throw new Error("The total multiplier/divisor must be a whole number from 2 to 99.");
    }
    result.arithmetic = { operator: value.arithmetic.operator, value: Number(value.arithmetic.value) };
  }
  return result;
}
function buildManualDicePoolFormula(value, modifier = 0, rawOptions) {
  const pool = normalizeManualDicePool(value);
  if (!Number.isSafeInteger(modifier) || Number(modifier) < -MAX_MANUAL_POOL_MODIFIER || Number(modifier) > MAX_MANUAL_POOL_MODIFIER) {
    throw new Error(`The modifier must be a whole number between -${MAX_MANUAL_POOL_MODIFIER} and ${MAX_MANUAL_POOL_MODIFIER}.`);
  }
  const options = normalizeOptions(rawOptions, pool);
  const terms = getManualDicePoolTypes(pool).map((type) => {
    let term = `${pool[type]}${dieToken(type)}`;
    if (options.targetDie === type) {
      if (options.label) term += `[${options.label}]`;
      if (options.reroll) term += `r${options.reroll.mode === "once" ? "o" : "r"}${options.reroll.operator === "=" ? "" : options.reroll.operator}${options.reroll.value}`;
      if (options.explode) term += `x${options.explode.mode === "once" ? "o" : ""}${options.explode.operator}${options.explode.value}`;
      if (options.keepDrop) term += `${options.keepDrop.mode === "keep" ? "k" : "d"}${options.keepDrop.end === "highest" ? "h" : "l"}${options.keepDrop.count}`;
      if (options.tally) term += `c${options.tally.mode === "successes" ? "s" : "f"}${options.tally.operator}${options.tally.value}`;
    }
    return term;
  });
  const bonus = Number(modifier);
  if (bonus > 0) terms.push(String(bonus));
  else if (bonus < 0) terms.push(String(bonus));
  let formula = terms.join("+").replace(/\+\-/g, "-");
  if (options.arithmetic) formula = `(${formula})${options.arithmetic.operator === "multiply" ? "*" : "/"}${options.arithmetic.value}`;
  if (options.advantage) formula += ` ${options.advantage === "advantage" ? "adv" : "dis"}`;
  if (formula.length > 500) throw new Error("The dice-pool options create an expression that is too long.");
  return formula;
}
function normalizeManualDicePoolOptions(value, pool) {
  return normalizeOptions(value, normalizeManualDicePool(pool));
}

// src/core/formula/manualAdvantageSupport.ts
function getManualAdvantageSupport(diceSet) {
  return {
    advantage: Boolean(diceSet?.advantage),
    disadvantage: Boolean(diceSet?.disadvantage)
  };
}
function normalizeManualAdvantageSelection(selection, support) {
  return selection !== "none" && support[selection] ? selection : "none";
}

// src/integration/statblock-forge/templateSelection.ts
var TEMPLATE_DESCRIPTOR_PAGE_SIZE = 100;
var MAX_TEMPLATE_DESCRIPTORS = 5e3;
var MAX_SESSION_TEMPLATE_COUNT = 32;
var MAX_SESSION_TEMPLATE_CONTRACT_BYTES = 2 * 1024 * 1024;
function isDescriptor(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value;
  return typeof item.templateId === "string" && item.templateId.length <= 128 && typeof item.templateName === "string" && item.templateName.trim().length > 0 && item.templateName.length <= 120 && Number.isInteger(item.diceFieldCount) && Number(item.diceFieldCount) >= 0 && Number(item.diceFieldCount) <= 5e3 && typeof item.duplicateId === "boolean" && typeof item.valid === "boolean" && (item.valid ? item.templateId.trim().length > 0 : item.templateId === "");
}
async function listAllTemplateRollContractDescriptors(api) {
  const listDescriptors = api.listTemplateRollContractDescriptors;
  if (typeof listDescriptors !== "function") {
    throw new Error("Session Template selection requires Statblock Forge 0.6.0 or newer. The installed Forge exposes API v3 but not paginated Template descriptors.");
  }
  const result = [];
  let offset = 0;
  let expectedTotal = null;
  while (expectedTotal === null || offset < expectedTotal) {
    const page = await listDescriptors.call(api, { offset, limit: TEMPLATE_DESCRIPTOR_PAGE_SIZE });
    if (!page || page.offset !== offset || page.limit !== TEMPLATE_DESCRIPTOR_PAGE_SIZE || !Number.isInteger(page.total) || page.total < 0 || page.total > MAX_TEMPLATE_DESCRIPTORS || !Array.isArray(page.items) || page.items.length > TEMPLATE_DESCRIPTOR_PAGE_SIZE || !page.items.every(isDescriptor)) {
      throw new Error("Statblock Forge returned an invalid Template descriptor page. Update Forge to 0.6.0 or newer.");
    }
    if (expectedTotal !== null && expectedTotal !== page.total) throw new Error("The Forge Template catalog changed while it was being read. Refresh the list and try again.");
    expectedTotal = page.total;
    if (page.items.length === 0 && offset < expectedTotal) throw new Error("The Forge Template catalog returned an incomplete page. Refresh the list and try again.");
    result.push(...page.items);
    offset += page.items.length;
  }
  return result.sort((a, b) => a.templateName.localeCompare(b.templateName) || a.templateId.localeCompare(b.templateId));
}
async function loadSelectedTemplateContracts(api, selectedTemplateIds) {
  if (!Array.isArray(selectedTemplateIds) || selectedTemplateIds.length < 1 || selectedTemplateIds.length > MAX_SESSION_TEMPLATE_COUNT) {
    throw new Error(`Choose between 1 and ${MAX_SESSION_TEMPLATE_COUNT} Templates for this session.`);
  }
  const ids = [...selectedTemplateIds];
  if (ids.some((id) => typeof id !== "string" || id.trim().length === 0 || id.length > 128) || new Set(ids).size !== ids.length) {
    throw new Error("The selected Template list is invalid or contains duplicate IDs.");
  }
  const descriptors = await listAllTemplateRollContractDescriptors(api);
  const byId = /* @__PURE__ */ new Map();
  for (const descriptor of descriptors.filter((item) => item.valid)) {
    const list = byId.get(descriptor.templateId) ?? [];
    list.push(descriptor);
    byId.set(descriptor.templateId, list);
  }
  const contracts = [];
  let totalBytes = 0;
  for (const templateId of ids) {
    const matches = byId.get(templateId) ?? [];
    if (matches.length === 0) throw new Error(`Template ${templateId} is not present as a valid .forgetemplate in the GM Vault.`);
    if (matches.length !== 1 || matches[0].duplicateId) {
      throw new Error(`Template ${templateId} has a duplicate ID in the GM Vault and cannot be used in this session.`);
    }
    let rawContract;
    try {
      rawContract = await api.getTemplateRollContract(templateId);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Forge failed to build the execution contract for Template "${matches[0].templateName}" (${templateId}): ${detail}`);
    }
    if (!rawContract) {
      throw new Error(`Forge returned no execution contract for Template "${matches[0].templateName}" (${templateId}). Check that the installed Forge version exposes API v3 and that the Template is readable.`);
    }
    const contractIssues = diagnoseForgeTemplateRollContract(rawContract);
    if (contractIssues.length > 0 || !isForgeTemplateRollContract(rawContract)) {
      const detail = contractIssues.length > 0 ? contractIssues.join(" ") : "The contract did not pass API v3 validation.";
      throw new Error(`Forge returned an invalid execution contract for Template "${matches[0].templateName}" (${templateId}): ${detail}`);
    }
    const contract = rawContract;
    if (contract.diceSetAvailable !== true) {
      throw new Error(`The GM must have the custom Set Dice JSON referenced by Template "${contract.templateName}" (${templateId}) installed and valid before enabling it for this session.`);
    }
    if (contract.templateId !== templateId) {
      throw new Error(`Forge returned Template ID "${contract.templateId}" when "${templateId}" was requested. Refresh the Template list and try again.`);
    }
    totalBytes += new TextEncoder().encode(JSON.stringify(contract)).length;
    if (totalBytes > MAX_SESSION_TEMPLATE_CONTRACT_BYTES) {
      throw new Error(`The selected Templates exceed the ${Math.round(MAX_SESSION_TEMPLATE_CONTRACT_BYTES / 1024)} KB session catalog limit. Select fewer or smaller Templates.`);
    }
    contracts.push(contract);
  }
  return contracts;
}

// src/views/liveRefreshScheduler.ts
var LiveRefreshScheduler = class {
  timer = null;
  pending = false;
  callback;
  delayMs;
  schedule;
  cancelScheduled;
  constructor(callback, delayMs = 80, schedule = (callback2, delayMs2) => globalThis.setTimeout(callback2, delayMs2), cancelScheduled = (timer) => globalThis.clearTimeout(timer)) {
    if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 5e3) {
      throw new Error("Live refresh delay must be between 0 and 5000 milliseconds.");
    }
    this.callback = callback;
    this.delayMs = delayMs;
    this.schedule = schedule;
    this.cancelScheduled = cancelScheduled;
  }
  request() {
    this.pending = true;
    if (this.timer !== null) return;
    this.timer = this.schedule(() => {
      this.timer = null;
      if (!this.pending) return;
      this.pending = false;
      this.callback();
    }, this.delayMs);
  }
  flush() {
    if (this.timer !== null) this.cancelScheduled(this.timer);
    this.timer = null;
    if (!this.pending) return;
    this.pending = false;
    this.callback();
  }
  cancel() {
    if (this.timer !== null) this.cancelScheduled(this.timer);
    this.timer = null;
    this.pending = false;
  }
  get isPending() {
    return this.pending;
  }
};

// src/views/restDraftCache.ts
function getOrCreateRestDraft(drafts, characterId, definitionSignature, validButtonIds, create) {
  const current = drafts.get(characterId);
  if (current && current.definitionSignature === definitionSignature && validButtonIds.includes(current.buttonId)) {
    return current;
  }
  const replacement = create();
  drafts.set(characterId, replacement);
  return replacement;
}

// src/views/vaultRefreshSignals.ts
function normalizePath(path) {
  return path.replace(/\\/g, "/").replace(/^\/+/, "").toLocaleLowerCase();
}
function classifyVaultRefresh(paths, kind, activeTab, knownRestCharacterPaths, restCharacterPathsComplete = true) {
  const normalized = paths.filter((path) => typeof path === "string" && path.length > 0).map(normalizePath);
  const templateCatalogChanged = normalized.some((path) => path.endsWith(".forgetemplate"));
  const restDataChanged = activeTab === "rest" && normalized.some((path) => {
    if (path.endsWith(".forgetemplate")) return true;
    if (!path.endsWith(".md")) return false;
    if (kind === "create" || kind === "delete" || kind === "rename") return true;
    return !restCharacterPathsComplete || knownRestCharacterPaths.has(path);
  });
  return { templateCatalogChanged, restDataChanged };
}

// src/ui/rollWaitingOverlay.ts
function showRollWaitingOverlay(title, description) {
  const overlay = document.createElement("div");
  overlay.className = "drt-roll-wait-overlay";
  overlay.setAttribute("role", "presentation");
  const dialog = document.createElement("section");
  dialog.className = "drt-roll-wait-dialog";
  dialog.setAttribute("role", "status");
  dialog.setAttribute("aria-live", "polite");
  dialog.setAttribute("aria-busy", "true");
  dialog.setAttribute("aria-modal", "true");
  dialog.tabIndex = -1;
  const spinner = document.createElement("span");
  spinner.className = "drt-roll-wait-spinner";
  spinner.setAttribute("aria-hidden", "true");
  const heading = document.createElement("h2");
  heading.className = "drt-roll-wait-title";
  heading.textContent = title;
  const message = document.createElement("p");
  message.className = "drt-roll-wait-description";
  message.textContent = description;
  dialog.append(spinner, heading, message);
  overlay.append(dialog);
  const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.append(overlay);
  dialog.focus({ preventScroll: true });
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Tab" || event.key === "Escape") event.preventDefault();
  });
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    overlay.remove();
    if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
  };
}

// src/views/DiceTogetherView.ts
var DICE_TOGETHER_VIEW_TYPE = "dice-roll-together-main-tab";
function infoDisclosure(text, tone = "muted") {
  const details = document.createElement("details");
  details.className = `drt-info-disclosure is-${tone}`;
  const summary = document.createElement("summary");
  summary.className = "drt-info-icon";
  summary.textContent = tone === "warning" ? "!" : "\u24D8";
  summary.setAttribute("aria-label", tone === "warning" ? "Informa\xE7\xE3o importante / Important information" : "Mais informa\xE7\xF5es / More information");
  summary.title = tone === "warning" ? "Informa\xE7\xE3o importante / Important information" : "Mais informa\xE7\xF5es / More information";
  const body = document.createElement("div");
  body.className = "drt-info-popover";
  body.setAttribute("role", "note");
  body.textContent = text;
  details.append(summary, body);
  return details;
}
function node(tag, className, text) {
  if (tag === "p" && text !== void 0) {
    if (className === "drt-muted" && text.length >= 90) {
      return infoDisclosure(text, "muted");
    }
    if (className === "drt-warning" && text.length >= 125) {
      return infoDisclosure(text, "warning");
    }
  }
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== void 0) element.textContent = text;
  return element;
}
function button(text, onClick, className = "drt-button") {
  const element = node("button", className, text);
  element.type = "button";
  element.addEventListener("click", onClick);
  return element;
}
function fieldLabel(label, control) {
  const wrapper = node("label", "drt-field");
  wrapper.append(node("span", "drt-field-label", label), control);
  return wrapper;
}
function option(value, label) {
  const item = node("option", "", label);
  item.value = value;
  return item;
}
function targetName(target) {
  return target.kind === "resource" ? target.field : `${target.field} (${target.rows === "all" ? "all rows" : target.rows.join(", ")})`;
}
function describeRule(rule) {
  const target = targetName(rule.target);
  switch (rule.does) {
    case "full":
      return `Restore ${target} to full`;
    case "amount":
      return `Restore ${target} by ${rule.formula}${rule.min !== void 0 ? ` (minimum ${rule.min})` : ""}`;
    case "share":
      return `Restore ${target} by ${rule.share * 100}% (${rule.round})`;
    case "set":
      return `Set ${target} to ${typeof rule.to === "number" ? rule.to : rule.to.field}`;
    case "spend":
      return `Spend from ${targetName(rule.from)} to restore ${target} (${rule.each} per unit)`;
  }
}
function collectSpendControls(buttonDefinition, picks) {
  const controls = [];
  buttonDefinition.rules.forEach((rule, index) => {
    if (rule.does === "spend") controls.push({ ref: `always:${index}`, rule, label: `Automatic rule ${index + 1}` });
  });
  picks.forEach((pick, pickIndex) => {
    const choice = buttonDefinition.choices?.find((candidate) => candidate.id === pick.choice);
    const action = choice?.actions.find((candidate) => candidate.id === pick.action);
    action?.rules.forEach((rule, ruleIndex) => {
      if (rule.does === "spend") controls.push({ ref: `pick:${pickIndex}:${ruleIndex}`, rule, label: `${action.name} \xB7 rule ${ruleIndex + 1}` });
    });
  });
  return controls;
}
function makePanel(title, description) {
  const panel = node("section", "drt-panel");
  const heading = node("div", "drt-panel-heading");
  heading.append(node("h3", "drt-panel-title", title));
  if (description) heading.append(infoDisclosure(description));
  panel.append(heading);
  return panel;
}
var DiceTogetherView = class extends import_obsidian.ItemView {
  options;
  registeredViewType;
  activeTab = "session";
  sessionMode = "host";
  rollLogActorFilter = "all";
  rollLogSortOrder = "newest";
  hostPort = "8765";
  relayEnabled = false;
  relayUrl = "wss://relay.example.com";
  relayRoomId = "";
  relayAgentToken = "";
  relayPlayerToken = "";
  joinViaRelay = false;
  supabaseOnlineEnabled = false;
  gmDisplayName = "GM";
  joinViaSupabase = false;
  joinMethod = "standard";
  supabaseInviteText = "";
  createdCloudInvite = null;
  playerRelayUrl = "wss://relay.example.com";
  playerRelayRoomId = "";
  playerRelayToken = "";
  playerRelayHostPort = "8765";
  hostError = "";
  templateChoices = [];
  selectedTemplateIds = /* @__PURE__ */ new Set();
  liveTemplateSelectionDirty = false;
  templateSyncLoading = false;
  appliedCampaignTemplateId = null;
  newCampaignName = "";
  newCampaignPlayerName = "";
  issuedCampaignReturnCodes = /* @__PURE__ */ new Map();
  campaignReturnCodeInput = "";
  campaignReturnCodeStatus = "";
  campaignReturnCodeBusy = false;
  playerRollWaiting = false;
  templateChoicesLoaded = false;
  templateChoicesLoading = false;
  templateChoicesAttempted = false;
  templateChoicesError = "";
  hostNotice = "";
  persistHostIdentity = true;
  hostIdentityPassphrase = "";
  hostIdentityPassphraseConfirm = "";
  hostNoticeFingerprint = "";
  joinAddress = "wss://127.0.0.1:8765";
  joinFingerprint = "";
  joinCode = "";
  joinName = "";
  rememberConnection = false;
  resumePassphrase = "";
  savedCredentialPassphrase = "";
  savedResumeHostUrl = "";
  savedResumeFingerprint = "";
  joinError = "";
  joinBusy = false;
  rollError = "";
  characterProfileSubmissions = /* @__PURE__ */ new Map();
  rollCharacterId = "";
  rollCharacterName = "";
  rollLabel = "Roll";
  rollDicePool = {};
  rollSetDiceSides = [];
  rollSetDiceName = "";
  rollTemplateId = "";
  rollSetDiceSessionKey = "";
  rollModifier = 0;
  rollAdvantage = "none";
  rollSetDiceAdvantageSupport = { advantage: false, disadvantage: false };
  rollTargetDie = "";
  rollDiceLabel = "";
  rollKeepDrop = "none";
  rollKeepDropCount = 1;
  rollRerollMode = "none";
  rollRerollOperator = "=";
  rollRerollValue = 1;
  rollExplodeMode = "none";
  rollExplodeOperator = ">=";
  rollExplodeValue = 1;
  rollTallyMode = "none";
  rollTallyOperator = ">=";
  rollTallyValue = 5;
  rollArithmeticMode = "none";
  rollArithmeticValue = 2;
  rollVisibility = "public";
  renderInProgress = false;
  renderQueued = false;
  viewOpen = false;
  eventsBound = false;
  autoRefreshTimer = null;
  lastUiSignature = "";
  autoRefreshPending = false;
  refreshScheduler;
  restDraftsByCharacter = /* @__PURE__ */ new Map();
  restSelectedCharacterId = "";
  restDataRevision = 0;
  restCharacterSourcePaths = /* @__PURE__ */ new Set();
  restCharacterSourcePathsComplete = true;
  focusOutHandler = () => {
    queueMicrotask(() => {
      if (this.autoRefreshPending && !this.isEditingControlFocused()) this.refreshScheduler.request();
    });
  };
  constructor(leaf, options, registeredViewType = DICE_TOGETHER_VIEW_TYPE) {
    super(leaf);
    this.options = options;
    this.registeredViewType = registeredViewType;
    this.refreshScheduler = new LiveRefreshScheduler(() => {
      void this.performAutomaticRefresh();
    }, 80);
    const savedRelayUrl = options.getCustomRelayUrl().trim();
    if (savedRelayUrl) {
      this.relayUrl = savedRelayUrl;
      this.playerRelayUrl = savedRelayUrl;
    }
    const hostRelay = options.getRelayRoomCredentials();
    if (hostRelay) {
      this.relayEnabled = true;
      this.relayUrl = hostRelay.relayUrl;
      this.relayRoomId = hostRelay.roomId;
      this.relayAgentToken = hostRelay.agentToken;
      this.relayPlayerToken = hostRelay.playerToken;
    }
    const playerRelay = options.getRelayPlayerConnection();
    if (playerRelay) {
      this.joinViaRelay = true;
      this.playerRelayUrl = playerRelay.relayUrl;
      this.playerRelayRoomId = playerRelay.roomId;
      this.playerRelayToken = playerRelay.playerToken;
      this.playerRelayHostPort = String(playerRelay.hostPort);
      this.joinFingerprint = playerRelay.hostFingerprint;
    }
  }
  getViewType() {
    return this.registeredViewType;
  }
  getDisplayText() {
    return t("Dice Roll Together", this.language);
  }
  getIcon() {
    return "dice-6";
  }
  get language() {
    return this.options.getLanguage();
  }
  async onOpen() {
    this.viewOpen = true;
    const root = this.containerEl.children[1];
    root.addEventListener("focusout", this.focusOutHandler);
    if (!this.eventsBound) {
      this.eventsBound = true;
      this.registerEvent(this.app.workspace.on("dice-roll-together:session-state-changed", () => {
        this.checkForAutomaticRefresh(true);
      }));
      this.registerEvent(this.app.workspace.on("dice-roll-together:settings-changed", () => {
        this.checkForAutomaticRefresh(true);
      }));
      this.registerEvent(this.app.workspace.on("dice-roll-together:notice", (message) => {
        if (typeof message === "string" && message.trim()) new import_obsidian.Notice(message);
      }));
      const handleVaultChange = (file, kind, oldPath) => {
        const change = classifyVaultRefresh([file.path, oldPath], kind, this.activeTab, this.restCharacterSourcePaths, this.restCharacterSourcePathsComplete);
        if (change.templateCatalogChanged) {
          this.templateChoicesAttempted = false;
          this.templateChoicesLoaded = false;
        }
        if (change.restDataChanged) this.restDataRevision += 1;
        const shouldRefreshSession = change.templateCatalogChanged && this.activeTab === "session" && this.sessionMode === "host" && !this.options.hostServer.running;
        if (shouldRefreshSession || change.restDataChanged) this.checkForAutomaticRefresh(true);
      };
      this.registerEvent(this.app.vault.on("create", (file) => handleVaultChange(file, "create")));
      this.registerEvent(this.app.vault.on("modify", (file) => handleVaultChange(file, "modify")));
      this.registerEvent(this.app.vault.on("delete", (file) => handleVaultChange(file, "delete")));
      this.registerEvent(this.app.vault.on("rename", (file, oldPath) => handleVaultChange(file, "rename", oldPath)));
      this.registerEvent(this.app.metadataCache.on("changed", (file) => handleVaultChange(file, "modify")));
      this.registerEvent(this.app.workspace.on("layout-change", () => this.checkForAutomaticRefresh()));
    }
    if (this.autoRefreshTimer) clearInterval(this.autoRefreshTimer);
    this.autoRefreshTimer = setInterval(() => this.checkForAutomaticRefresh(), 1200);
    await this.render();
    this.lastUiSignature = this.captureUiSignature();
  }
  async onClose() {
    this.viewOpen = false;
    if (this.autoRefreshTimer) clearInterval(this.autoRefreshTimer);
    this.autoRefreshTimer = null;
    this.refreshScheduler.cancel();
    this.autoRefreshPending = false;
    const root = this.containerEl.children[1];
    root?.removeEventListener("focusout", this.focusOutHandler);
  }
  isEditingControlFocused() {
    const root = this.containerEl.children[1];
    const active = root?.ownerDocument.activeElement;
    return Boolean(active && root?.contains(active) && active instanceof HTMLElement && (active.matches("input, textarea, select") || active.isContentEditable));
  }
  captureUiSignature() {
    const player = this.options.playerClient.getSnapshot();
    const playerState = {
      state: player.state,
      role: player.role,
      playerId: player.playerId,
      reason: player.reason,
      notice: player.notice
    };
    if (this.activeTab === "rest") {
      const playerRestEvents = this.options.playerClient.getRestLog();
      const hostRestEvents = this.options.hostServer.getSnapshot().running ? this.options.hostServer.getRestLog() : [];
      return JSON.stringify({
        player: playerState,
        forge: Boolean(this.options.getForgeApi()),
        selectedCharacterId: this.restSelectedCharacterId,
        restDataRevision: this.restDataRevision,
        playerRestEvents: playerRestEvents.map((item) => item.eventId),
        hostRestEvents: hostRestEvents.map((item) => item.eventId)
      });
    }
    if (this.activeTab === "log") {
      const host2 = this.options.hostServer;
      const hostRolls = host2.getRollLog();
      const hostRests = host2.getRestLog();
      const playerRolls = this.options.playerClient.getRollLog();
      const playerRests = this.options.playerClient.getRestLog();
      const activeCampaignId = this.options.getActiveCampaignId();
      const campaignLog = this.options.getCampaigns().find((item) => item.id === activeCampaignId)?.diceLog ?? [];
      return JSON.stringify({
        hostRunning: host2.getSnapshot().running,
        activeCampaignId,
        rollLogActorFilter: this.rollLogActorFilter,
        rollLogSortOrder: this.rollLogSortOrder,
        campaignRolls: campaignLog.map((item) => item.eventId),
        rolls: (host2.getSnapshot().running || hostRolls.length > 0 ? hostRolls : playerRolls).map((item) => item.eventId),
        rests: (host2.getSnapshot().running || hostRests.length > 0 ? hostRests : playerRests).map((item) => item.eventId)
      });
    }
    const host = this.options.hostServer;
    const snapshot = host.getSnapshot();
    const cloud = this.options.getSupabaseOutboxStatus();
    const relay = this.options.getRelayAgentSnapshot();
    const pending = this.options.getPendingRestOperations();
    return JSON.stringify({
      mode: this.sessionMode,
      host: {
        running: snapshot.running,
        sessionId: snapshot.sessionId,
        sessionCode: snapshot.sessionCode,
        port: snapshot.port,
        bindAddress: snapshot.bindAddress,
        addresses: snapshot.addresses.map((item) => [item.address, item.family, item.interfaceName]),
        pending: snapshot.pending.map((item) => [item.requestId, item.displayName, item.requestedAt]),
        players: snapshot.players.map((item) => [item.playerId, item.displayName, item.online, item.connectedAt]),
        persistenceError: snapshot.persistenceError,
        tlsFingerprint: snapshot.tlsFingerprint,
        tlsIdentityPersistent: snapshot.tlsIdentityPersistent
      },
      player: playerState,
      profileProposals: host.getCharacterProfileProposals().map((item) => item.proposalId),
      approvedProfiles: host.getApprovedCharacterProfiles().map((item) => item.profileId),
      restProposals: host.getRestStateProposals().map((item) => item.proposalId),
      restOperations: pending.map((item) => [item.idempotencyKey, item.sourceAcknowledged, item.targetAcknowledged, item.sourceOnline, item.targetOnline, item.sourceFailure, item.targetFailure]),
      grants: host.getForOthersGrants().map((item) => [item.sourceCharacterId, item.targetCharacterId]),
      cloud: [cloud.roomActive, cloud.transportConnected, cloud.pending, cloud.failed, cloud.oldestCreatedAt, cloud.lastError],
      relay: relay ? [relay.status, relay.message, relay.connectedAt, relay.activeStreams] : null,
      inviteFingerprint: (() => {
        const invite = this.options.getSupabaseRoomInvite() ?? "";
        return invite ? (0, import_node_crypto5.createHash)("sha256").update(invite, "utf8").digest("hex") : "";
      })()
    });
  }
  checkForAutomaticRefresh(force = false) {
    if (!this.viewOpen) return;
    const signature = this.captureUiSignature();
    if (!force && signature === this.lastUiSignature) return;
    this.lastUiSignature = signature;
    if (this.activeTab === "rest" && [...this.restDraftsByCharacter.values()].some((draft) => draft.busy)) {
      this.autoRefreshPending = true;
      this.updateRestConnectionIndicator();
      return;
    }
    this.autoRefreshPending = true;
    this.refreshScheduler.request();
  }
  async performAutomaticRefresh() {
    if (!this.viewOpen || !this.autoRefreshPending) return;
    if (this.isEditingControlFocused()) return;
    this.autoRefreshPending = false;
    try {
      await this.render();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[Dice Roll Together] Automatic view refresh failed:", error);
      this.options.notify?.(`The view could not update automatically: ${message}`);
    } finally {
      this.lastUiSignature = this.captureUiSignature();
    }
  }
  updateRestConnectionIndicator() {
    const root = this.containerEl.children[1];
    const indicator = root?.querySelector('[data-drt-live="rest-connection"]');
    if (!indicator) return;
    const snapshot = this.options.playerClient.getSnapshot();
    const label = snapshot.state === "connected" && snapshot.role === "player" ? t("Online Rest \xB7 GM authority active", this.language) : snapshot.state === "connecting" || snapshot.state === "pending" ? t("Connection pending \xB7 local draft preserved", this.language) : t("Offline Rest \xB7 local mode", this.language);
    indicator.setText(label);
  }
  async render() {
    if (!this.viewOpen) return;
    if (this.renderInProgress) {
      this.renderQueued = true;
      return;
    }
    this.renderInProgress = true;
    try {
      do {
        this.renderQueued = false;
        await this.renderOnce();
      } while (this.renderQueued && this.viewOpen);
    } finally {
      this.renderInProgress = false;
      if (this.renderQueued && this.viewOpen) void this.render();
    }
  }
  async renderOnce() {
    const root = this.containerEl.children[1];
    const playerSnapshot = this.options.playerClient.getSnapshot();
    const isConnectedPlayer = playerSnapshot.state === "connected" && playerSnapshot.role === "player";
    const rollSetDiceSessionKey = isConnectedPlayer ? `${playerSnapshot.hostUrl ?? ""}|${playerSnapshot.certificateFingerprint ?? ""}|${playerSnapshot.playerId ?? ""}` : "";
    if (rollSetDiceSessionKey !== this.rollSetDiceSessionKey) {
      this.rollSetDiceSessionKey = rollSetDiceSessionKey;
      this.rollSetDiceName = "";
      this.rollSetDiceSides = [];
      this.rollTemplateId = "";
      this.rollAdvantage = "none";
      this.rollSetDiceAdvantageSupport = { advantage: false, disadvantage: false };
    }
    if (this.activeTab === "campaigns" && (this.sessionMode !== "host" || isConnectedPlayer) || this.activeTab === "dice-pool" && !isConnectedPlayer) this.activeTab = "session";
    root.empty();
    root.addClass("drt-workspace");
    const header = node("div", "drt-header");
    const headerRow = node("div", "drt-header-row");
    headerRow.append(
      node("h2", "drt-title", t("Dice Roll Together", this.language)),
      infoDisclosure(t("A dedicated shared dice and Rest workspace for Statblock Forge.", this.language))
    );
    header.append(headerRow);
    const tabs = node("nav", "drt-tabs");
    const tabDefinitions = [
      { id: "session", label: t("Session", this.language) },
      ...isConnectedPlayer ? [{ id: "dice-pool", label: t("Build a dice pool", this.language) }] : [],
      { id: "rest", label: t("Rest", this.language) },
      ...this.sessionMode === "host" && !(this.options.playerClient.getSnapshot().state === "connected" && this.options.playerClient.getSnapshot().role === "player") ? [{ id: "campaigns", label: t("Campaigns", this.language) }] : [],
      { id: "log", label: t("Roll Log", this.language) }
    ];
    for (const tab of tabDefinitions) {
      const item = button(tab.label, () => {
        this.activeTab = tab.id;
        void this.render();
      }, `drt-tab${this.activeTab === tab.id ? " is-active" : ""}`);
      item.setAttribute("aria-pressed", String(this.activeTab === tab.id));
      tabs.append(item);
    }
    const content = node("div", "drt-content");
    root.append(header, tabs, content);
    if (this.activeTab === "rest") await this.renderRest(content);
    else if (this.activeTab === "session") await this.renderSession(content);
    else if (this.activeTab === "dice-pool") await this.renderPlayerRollCard(content, "pool");
    else if (this.activeTab === "campaigns") this.renderCampaigns(content);
    else this.renderLog(content);
    this.lastUiSignature = this.captureUiSignature();
  }
  async renderSession(root) {
    const playerSnapshot = this.options.playerClient.getSnapshot();
    if (playerSnapshot.state === "connected" && playerSnapshot.role === "player") {
      await this.renderJoinSession(root);
      return;
    }
    const modes = node("nav", "drt-session-modes");
    const hostTab = button(t("Host a session", this.language), () => {
      this.sessionMode = "host";
      void this.render();
    }, `drt-tab${this.sessionMode === "host" ? " is-active" : ""}`);
    const joinTab = button(t("Join a session", this.language), () => {
      this.sessionMode = "join";
      void this.render();
    }, `drt-tab${this.sessionMode === "join" ? " is-active" : ""}`);
    hostTab.setAttribute("aria-pressed", String(this.sessionMode === "host"));
    joinTab.setAttribute("aria-pressed", String(this.sessionMode === "join"));
    modes.append(hostTab, joinTab);
    root.append(modes);
    if (this.sessionMode === "host") this.renderHostSession(root);
    else await this.renderJoinSession(root);
  }
  renderHostSession(root) {
    const snapshot = this.options.hostServer.getSnapshot();
    const activeCampaignId = this.options.getActiveCampaignId();
    const activeCampaign = this.options.getCampaigns().find((item) => item.id === activeCampaignId) ?? null;
    if (snapshot.running && !this.liveTemplateSelectionDirty) {
      this.selectedTemplateIds = new Set(this.options.hostServer.getTrustedTemplateContracts().map((item) => item.templateId));
    } else if (!snapshot.running && activeCampaign && this.appliedCampaignTemplateId !== activeCampaign.id) {
      this.selectedTemplateIds = new Set(activeCampaign.templateIds);
      this.appliedCampaignTemplateId = activeCampaign.id;
    }
    if (!this.templateChoicesAttempted && !this.templateChoicesLoading) void this.loadTemplateChoices();
    const card = makePanel(t("GM session host", this.language), t("Run the session server directly on this computer. Players connect over your trusted local network.", this.language));
    const status = node("div", "drt-inline-status");
    status.append(
      node("span", `drt-status-dot${snapshot.running ? " is-online" : " planned"}`),
      node("strong", "", snapshot.running ? t("Host running", this.language) : t("Host stopped", this.language))
    );
    card.append(status);
    if (activeCampaign) {
      card.append(node("p", "drt-muted", `${t("Active campaign", this.language)}: ${activeCampaign.name} \xB7 ${activeCampaign.templateIds.length} ${t("Templates", this.language)}`));
    }
    if (snapshot.running && this.supabaseOnlineEnabled) {
      const cloud = this.options.getSupabaseOutboxStatus();
      const cloudStatus = node("div", "drt-inline-status");
      cloudStatus.append(
        node("span", `drt-status-dot${cloud.transportConnected ? " is-online" : " planned"}`),
        node("strong", "", cloud.transportConnected ? t("Supabase transport connected", this.language) : t("Supabase transport disconnected", this.language))
      );
      card.append(cloudStatus);
    }
    if (snapshot.recoveredFromDisk) {
      card.append(node("p", "drt-muted", t("Recovered host data", this.language)));
      card.append(node("p", "drt-muted", t("Previous Roll Log entries, approved players, Rest profiles and pending Rest confirmations were restored. The invitation code is new. Players can reconnect with their current in-memory token or request approval again.", this.language)));
    }
    if (snapshot.persistenceError) {
      card.append(node("p", "drt-error-line", `${t("Saved host data could not be restored. The data was not overwritten.", this.language)} ${snapshot.persistenceError}`));
    }
    if (!snapshot.running) {
      const onlineLabel = node("label", "drt-checkbox-field");
      const onlineToggle = node("input", "drt-checkbox");
      onlineToggle.type = "checkbox";
      onlineToggle.checked = this.supabaseOnlineEnabled;
      onlineToggle.addEventListener("change", () => {
        this.supabaseOnlineEnabled = onlineToggle.checked;
        if (this.supabaseOnlineEnabled) this.relayEnabled = false;
        void this.render();
      });
      onlineLabel.append(onlineToggle, node("span", "", t("Host online through Supabase", this.language)));
      card.append(onlineLabel, infoDisclosure(t("Supabase provides private real-time communication and persistent session history. Your computer remains the authority for rolls and Rest. Configure the Project URL, public key and database SQL in Settings first.", this.language)));
      const savedIdentity = this.options.hasSavedHostTlsIdentity();
      if (this.supabaseOnlineEnabled) {
        const gmName = node("input", "drt-input");
        gmName.type = "text";
        gmName.maxLength = 40;
        gmName.value = this.gmDisplayName;
        gmName.placeholder = t("GM display name", this.language);
        gmName.addEventListener("input", () => {
          this.gmDisplayName = gmName.value;
        });
        card.append(fieldLabel(t("GM display name", this.language), gmName));
        if (!this.options.isSupabaseConfigured()) {
          card.append(node("p", "drt-warning", t("Configure Supabase Project URL and publishable key in Obsidian Settings before starting an online session.", this.language)));
        }
      } else {
        const persistLabel = node("label", "drt-checkbox-field");
        const persistToggle = node("input", "drt-checkbox");
        persistToggle.type = "checkbox";
        persistToggle.checked = this.persistHostIdentity;
        persistToggle.addEventListener("change", () => {
          this.persistHostIdentity = persistToggle.checked;
          void this.render();
        });
        persistLabel.append(persistToggle, node("span", "", t("Keep the same host TLS identity across restarts (encrypted)", this.language)));
        card.append(persistLabel);
        if (this.persistHostIdentity) {
          const hostPassphrase = node("input", "drt-input");
          hostPassphrase.type = "password";
          hostPassphrase.autocomplete = savedIdentity ? "current-password" : "new-password";
          hostPassphrase.value = this.hostIdentityPassphrase;
          hostPassphrase.placeholder = t("GM-local host identity passphrase (12+ characters)", this.language);
          hostPassphrase.addEventListener("input", () => {
            this.hostIdentityPassphrase = hostPassphrase.value;
          });
          card.append(fieldLabel(t("Host TLS identity unlock passphrase", this.language), hostPassphrase));
          if (!savedIdentity) {
            const confirm = node("input", "drt-input");
            confirm.type = "password";
            confirm.autocomplete = "new-password";
            confirm.value = this.hostIdentityPassphraseConfirm;
            confirm.placeholder = t("Confirm host identity passphrase", this.language);
            confirm.addEventListener("input", () => {
              this.hostIdentityPassphraseConfirm = confirm.value;
            });
            card.append(fieldLabel(t("Confirm host identity passphrase", this.language), confirm));
          }
          card.append(infoDisclosure(savedIdentity ? t("A saved encrypted identity exists. Enter the same passphrase to reuse its certificate and keep the player fingerprint stable across restarts.", this.language) : t("The first start creates a certificate and encrypts its private key locally. The passphrase never leaves this computer. If you lose it, you must rotate the identity and players must verify a new fingerprint.", this.language)));
          if (savedIdentity) {
            const rotate = button(t("Rotate saved host TLS identity", this.language), () => {
              void this.rotateHostIdentity();
            }, "drt-button drt-button-small");
            rotate.disabled = this.hostIdentityPassphrase.length < 12;
            card.append(rotate);
          }
        } else {
          card.append(infoDisclosure(savedIdentity ? t("Ephemeral mode is selected. The saved identity remains encrypted on this computer but will not be used for this session.", this.language) : t("Ephemeral mode creates a new certificate for this host run. Players must verify its fingerprint again after every restart.", this.language)));
        }
        const port = node("input", "drt-input");
        port.type = "number";
        port.min = "0";
        port.max = "65535";
        port.step = "1";
        port.value = this.hostPort;
        port.addEventListener("input", () => {
          this.hostPort = port.value;
        });
        card.append(fieldLabel(t("Port (0 = automatic)", this.language), port));
        card.append(infoDisclosure(t("The host uses TLS. Players must verify the SHA-256 certificate fingerprint out of band before connecting. Turn off persistence only when you intentionally want a new certificate on every start.", this.language)));
        const relayToggleLabel = node("label", "drt-checkbox-field");
        const relayToggle = node("input", "drt-checkbox");
        relayToggle.type = "checkbox";
        relayToggle.checked = this.relayEnabled;
        relayToggle.addEventListener("change", () => {
          this.relayEnabled = relayToggle.checked;
          void this.render();
        });
        relayToggleLabel.append(relayToggle, node("span", "", t("Enable optional remote relay", this.language)));
        card.append(relayToggleLabel);
        if (this.relayEnabled) {
          const relayUrl = node("input", "drt-input");
          relayUrl.type = "url";
          relayUrl.value = this.relayUrl;
          relayUrl.placeholder = "wss://relay.example.com";
          relayUrl.addEventListener("input", () => {
            this.relayUrl = relayUrl.value;
          });
          relayUrl.addEventListener("change", () => {
            void this.options.saveCustomRelayUrl(this.relayUrl).catch((error) => this.options.notify?.(error instanceof Error ? error.message : String(error)));
          });
          const relayRoom = node("input", "drt-input");
          relayRoom.value = this.relayRoomId;
          relayRoom.placeholder = "32-character room ID";
          relayRoom.autocomplete = "off";
          relayRoom.addEventListener("input", () => {
            this.relayRoomId = relayRoom.value;
          });
          const agentToken = node("input", "drt-input");
          agentToken.type = "password";
          agentToken.value = this.relayAgentToken;
          agentToken.autocomplete = "off";
          agentToken.placeholder = t("GM agent token", this.language);
          agentToken.addEventListener("input", () => {
            this.relayAgentToken = agentToken.value;
          });
          const playerToken = node("input", "drt-input");
          playerToken.type = "password";
          playerToken.value = this.relayPlayerToken;
          playerToken.autocomplete = "off";
          playerToken.placeholder = t("Player invite token", this.language);
          playerToken.addEventListener("input", () => {
            this.relayPlayerToken = playerToken.value;
          });
          card.append(
            fieldLabel(t("Relay WSS address", this.language), relayUrl),
            fieldLabel(t("Relay room ID", this.language), relayRoom),
            fieldLabel(t("GM agent token", this.language), agentToken),
            fieldLabel(t("Player invite token", this.language), playerToken),
            infoDisclosure(t("Create a room on your separately hosted relay service first. The relay only forwards encrypted tunnel bytes; it does not host the game session. Room tokens stay in memory and are not saved in plugin settings.", this.language))
          );
        }
      }
      if (this.supabaseOnlineEnabled && this.options.hasSavedSupabaseHostInvite()) {
        card.append(infoDisclosure(t("A previous online room is saved on this computer. Unlock the local cloud identity in Obsidian Settings before starting; the host will resume that room and retry pending cloud events.", this.language), "step"));
      }
      const start = button(t(this.supabaseOnlineEnabled ? "Start online session" : "Start local host", this.language), () => {
        void this.startHost();
      }, "drt-button drt-button-primary");
      const invalidIdentity = !this.supabaseOnlineEnabled && this.persistHostIdentity && (this.hostIdentityPassphrase.length < 12 || !savedIdentity && this.hostIdentityPassphrase !== this.hostIdentityPassphraseConfirm);
      start.disabled = this.selectedTemplateIds.size === 0 || invalidIdentity || this.supabaseOnlineEnabled && (!this.options.isSupabaseConfigured() || !this.gmDisplayName.trim());
      card.append(start);
    } else {
      const cloudInvite = this.options.getSupabaseRoomInvite();
      if (cloudInvite) {
        card.append(node("div", "drt-inline-status", t("Supabase online session active", this.language)));
        const inviteInput = node("textarea", "drt-input");
        inviteInput.readOnly = true;
        inviteInput.rows = 2;
        inviteInput.value = cloudInvite;
        inviteInput.addEventListener("focus", () => inviteInput.select());
        card.append(fieldLabel(t("First player invitation", this.language), inviteInput));
        card.append(button(t("Copy player invitation", this.language), () => {
          void this.copyText(cloudInvite);
        }, "drt-button drt-button-primary"));
        card.append(button(t("Create individual player invitation", this.language), () => {
          void (async () => {
            try {
              this.createdCloudInvite = await this.options.createSupabasePlayerInvite();
              this.hostError = "";
            } catch (error) {
              this.hostError = error instanceof Error ? error.message : String(error);
            }
            void this.render();
          })();
        }, "drt-button"));
        if (this.createdCloudInvite) {
          const nextInvite = node("textarea", "drt-input");
          nextInvite.readOnly = true;
          nextInvite.rows = 2;
          nextInvite.value = this.createdCloudInvite.uri;
          nextInvite.addEventListener("focus", () => nextInvite.select());
          card.append(fieldLabel(t("New individual invitation", this.language), nextInvite));
          card.append(button(t("Copy new invitation", this.language), () => {
            void this.copyText(this.createdCloudInvite.uri);
          }, "drt-button drt-button-primary"));
          card.append(button(t("Revoke this invitation", this.language), () => {
            void (async () => {
              try {
                await this.options.revokeSupabasePlayerInvite(this.createdCloudInvite.inviteToken);
                this.createdCloudInvite = null;
                this.hostError = "";
              } catch (error) {
                this.hostError = error instanceof Error ? error.message : String(error);
              }
              void this.render();
            })();
          }, "drt-button drt-button-danger drt-button-small"));
        }
        card.append(infoDisclosure(t("Each invitation is random, intended for one player account, expires after 24 hours, and can be revoked individually. The invited player still waits for GM approval. Send invitations privately.", this.language), "warning"));
      } else {
        card.append(node("p", "drt-muted", snapshot.tlsIdentityPersistent ? t("Persistent encrypted TLS identity is active. Players can keep the same verified fingerprint after a host restart.", this.language) : t("Ephemeral TLS identity is active. Its fingerprint changes whenever the host restarts.", this.language)));
        card.append(node("p", "drt-muted", `${t("Session code", this.language)}: ${snapshot.sessionCode ?? ""}`));
        card.append(node("p", "drt-muted", t("Use this code with the server address, or use the optional relay invitation for players outside your network.", this.language)));
        const activeRelay = this.options.getRelayRoomCredentials();
        const remoteRelayActive = activeRelay !== null;
        const addressList = node("div", "drt-address-list");
        const ipv4 = snapshot.addresses.filter((address) => address.family === "IPv4");
        const urls = remoteRelayActive ? [] : ipv4.map((address) => `wss://${address.address}:${snapshot.port}/ws`);
        if (!remoteRelayActive && urls.length === 0 && snapshot.port !== null) urls.push(`wss://127.0.0.1:${snapshot.port}/ws`);
        if (remoteRelayActive) {
          card.append(node("p", "drt-muted", t("Relay mode is active. The GM listener is bound to loopback only; players must use the remote relay invite. No inbound router port is required.", this.language)));
        } else {
          urls.forEach((url) => {
            const row = node("div", "drt-address-row");
            row.append(node("code", "", url));
            row.append(button(t("Copy", this.language), () => {
              void this.copyText(url);
            }, "drt-button drt-button-small"));
            addressList.append(row);
          });
          card.append(addressList);
        }
        if (snapshot.tlsFingerprint) {
          const fingerprint = node("code", "drt-fingerprint", snapshot.tlsFingerprint);
          card.append(fieldLabel(t("TLS certificate fingerprint (SHA-256)", this.language), fingerprint));
          card.append(button(t("Copy fingerprint", this.language), () => {
            void this.copyText(snapshot.tlsFingerprint ?? "");
          }, "drt-button drt-button-small"));
        }
        const relayStatus = this.options.getRelayAgentSnapshot();
        if (relayStatus) {
          const relayLine = node("div", "drt-inline-status");
          relayLine.append(node("span", `drt-status-dot${relayStatus.status === "connected" ? " is-online" : " planned"}`));
          relayLine.append(node("strong", "", `${t("Relay agent", this.language)}: ${relayStatus.status}`));
          card.append(relayLine);
          if (relayStatus.message) card.append(node("p", "drt-muted", relayStatus.message));
        }
        if (remoteRelayActive && activeRelay && snapshot.tlsFingerprint && snapshot.port !== null) {
          card.append(button(t("Copy regular relay fallback details", this.language), () => {
            const invite = [
              `Relay: ${activeRelay.relayUrl}`,
              `Room: ${activeRelay.roomId}`,
              `Player token: ${activeRelay.playerToken}`,
              `GM host port: ${snapshot.port}`,
              `Session code: ${snapshot.sessionCode ?? ""}`,
              "GM TLS SHA-256 fingerprint must be verified and shared separately through a trusted channel."
            ].join("\n");
            void this.copyText(invite);
          }, "drt-button drt-button-small"));
        }
        const codeRow = node("div", "drt-address-row");
        codeRow.append(node("strong", "", snapshot.sessionCode ?? ""));
        if (!remoteRelayActive) {
          codeRow.append(button(t("Copy invite", this.language), () => {
            const invite = `Server: ${urls[0] ?? ""}
Code: ${snapshot.sessionCode ?? ""}`;
            void this.copyText(invite);
          }, "drt-button drt-button-small"));
        }
        card.append(codeRow);
      }
      card.append(node("p", "drt-muted", `${snapshot.players.length} / ${snapshot.maxPlayers} ${t("players in session", this.language)}`));
      card.append(button(t("Stop host", this.language), () => {
        void this.stopHost();
      }, "drt-button drt-button-danger"));
    }
    if (this.hostNotice) card.append(node("p", "drt-muted", this.hostNotice));
    if (this.hostNoticeFingerprint) {
      card.append(node("code", "drt-fingerprint", this.hostNoticeFingerprint));
      card.append(button(t("Copy new fingerprint", this.language), () => {
        void this.copyText(this.hostNoticeFingerprint);
      }, "drt-button drt-button-small"));
    }
    if (this.hostError) card.append(node("p", "drt-error-line", this.hostError));
    root.append(card);
    if (!snapshot.running) {
      root.append(this.renderTemplateSelection());
      return;
    }
    const pendingCard = makePanel(t("Join requests", this.language), t("Approve each participant before they can enter the session.", this.language));
    if (snapshot.pending.length === 0) pendingCard.append(node("p", "drt-muted", t("No pending requests.", this.language)));
    for (const request of snapshot.pending) {
      const row = node("div", "drt-player-row");
      const details = node("div", "drt-player-details");
      details.append(node("strong", "", request.displayName), node("span", "drt-muted", request.remoteAddress));
      const actions = node("div", "drt-actions-row");
      actions.append(
        button(t("Approve", this.language), () => {
          void this.approveJoin(request.requestId);
        }, "drt-button drt-button-primary drt-button-small"),
        button(t("Reject", this.language), () => {
          this.options.hostServer.rejectJoin(request.requestId);
          void this.render();
        }, "drt-button drt-button-small")
      );
      row.append(details, actions);
      pendingCard.append(row);
    }
    root.append(pendingCard);
    const trustedTemplates = this.options.hostServer.getTrustedTemplateContracts();
    const templateCard = makePanel(t("Session Templates", this.language), t("Only Templates in the active trusted catalog can be used by players. Players need the same .forgetemplate and selected Dice Set ID; the GM's custom Set Dice JSON is authoritative and is supplied by the host.", this.language));
    templateCard.append(node("p", "drt-muted", `${trustedTemplates.length} ${t("Templates enabled for this session", this.language)} \xB7 ${t("Template formulas are loaded from the GM copy, not individually approved.", this.language)}`));
    for (const contract of trustedTemplates) {
      templateCard.append(node("div", "drt-player-row", `${contract.templateName} \xB7 ${contract.diceFields.length} Dice Fields \xB7 ${contract.templateId} \xB7 ${contract.fingerprint.slice(0, 12)}`));
    }
    templateCard.append(node("p", "drt-muted", t("Use the controls below to add or remove Templates from the active trusted catalog. Applying a changed Template fingerprint can revoke affected character approvals.", this.language)));
    root.append(templateCard);
    root.append(this.renderTemplateSelection(true));
    const profileProposals = this.options.hostServer.getCharacterProfileProposals();
    const profileCard = makePanel(t("Character verification requests", this.language), t("The server compares the player Template ID and execution fingerprint with a unique Template installed in the GM Vault. Formula definitions are read from the GM copy; review only the character reference values. A fresh one-use challenge helps reject replayed or altered snapshots, but it does not prove that client-provided character values are truthful.", this.language));
    if (profileProposals.length === 0) profileCard.append(node("p", "drt-muted", t("No character profiles are awaiting review.", this.language)));
    for (const proposal of profileProposals) {
      const proposalPanel = node("div", "drt-profile-proposal");
      proposalPanel.append(
        node("strong", "", `${proposal.profile.characterName} \xB7 ${proposal.playerName}`),
        node("p", "drt-muted", `${t("Matched Template", this.language)}: ${proposal.profile.templateId} \xB7 ${proposal.profile.templateFingerprint.slice(0, 16)}\u2026`),
        node("p", "drt-muted", `${t("Template", this.language)}: ${trustedTemplates.find((item) => item.templateId === proposal.profile.templateId)?.templateName ?? proposal.profile.templateId}`),
        node("p", "drt-muted", `${t("Fresh snapshot checked", this.language)}: ${new Date(proposal.sourceEvidence.verifiedAt).toLocaleString()} \xB7 ${t("Digest", this.language)} ${proposal.sourceEvidence.digest.slice(0, 12)}\u2026`)
      );
      const fields = node("ul", "drt-profile-field-list");
      for (const field of proposal.hostFields) {
        const item = node("li", "drt-profile-field-item");
        item.append(node("strong", "", `${field.label} (${field.fieldKey})`));
        item.append(node("span", "drt-muted", t("Formula loaded from the GM Template", this.language)));
        item.append(node("code", "drt-roll-formula", field.hostFormula));
        if (field.references.length > 0) item.append(node("span", "drt-muted", `${t("References", this.language)}: ${field.references.join(", ")}`));
        fields.append(item);
      }
      proposalPanel.append(fields);
      const candidateReferences = [...new Set(proposal.hostFields.flatMap((field) => field.references))].sort();
      const hostValueInputs = /* @__PURE__ */ new Map();
      if (candidateReferences.length > 0) {
        const valuesPanel = makePanel(t("Character reference values", this.language), t("Candidate values are provided by the player. Confirm or replace them using a trusted character sheet. The GM Template supplies all formulas.", this.language));
        if (candidateReferences.some((reference) => proposal.candidateValues[reference] === void 0)) {
          valuesPanel.append(infoDisclosure(t("Some values could not be resolved automatically on the player computer. Fill every blank value from the trusted character sheet before approving.", this.language), "warning"));
        }
        for (const reference of candidateReferences) {
          const input = node("input", "drt-input");
          input.type = "number";
          input.step = "1";
          input.min = "-1000000000";
          input.max = "1000000000";
          input.value = String(proposal.candidateValues[reference] ?? "");
          input.placeholder = `${t("Verified value", this.language)}: ${reference}`;
          hostValueInputs.set(reference, input);
          valuesPanel.append(fieldLabel(reference, input));
          input.addEventListener("input", () => refreshApprovalState());
        }
        proposalPanel.append(valuesPanel);
      } else {
        proposalPanel.append(node("p", "drt-muted", t("These Dice Fields do not reference character numeric values; a matching GM Template is sufficient for formula verification.", this.language)));
      }
      const confirmationLabel = node("label", "drt-checkbox-field");
      const confirmation = node("input", "drt-checkbox");
      confirmation.type = "checkbox";
      confirmationLabel.append(confirmation, node("span", "", t("I confirm these character values. The formulas are taken from the matching GM Template.", this.language)));
      proposalPanel.append(confirmationLabel);
      const actions = node("div", "drt-actions-row");
      const approveButton = button(t("Approve matching Template", this.language), () => {
        const values = Object.fromEntries([...hostValueInputs].map(([key, control]) => [key, Number(control.value)]));
        void this.approveCharacterProfile(proposal.proposalId, values);
      }, "drt-button drt-button-primary drt-button-small");
      const refreshApprovalState = () => {
        const valuesReady = candidateReferences.every((key) => {
          const raw = hostValueInputs.get(key)?.value ?? "";
          const number = Number(raw);
          return raw.trim().length > 0 && Number.isSafeInteger(number) && Math.abs(number) <= 1e9;
        });
        approveButton.disabled = !confirmation.checked || !valuesReady;
      };
      confirmation.addEventListener("change", refreshApprovalState);
      refreshApprovalState();
      actions.append(
        approveButton,
        button(t("Reject", this.language), () => {
          void this.rejectCharacterProfile(proposal.proposalId);
        }, "drt-button drt-button-danger drt-button-small")
      );
      proposalPanel.append(actions);
      profileCard.append(proposalPanel);
    }
    const approvedProfiles = this.options.hostServer.getApprovedCharacterProfiles();
    if (approvedProfiles.length > 0) {
      profileCard.append(node("h4", "drt-subheading", t("Approved profiles", this.language)));
      for (const profile of approvedProfiles) {
        const row = node("div", "drt-player-row");
        row.append(node("div", "drt-player-details", `${profile.characterName} \xB7 ${profile.playerName} \xB7 ${profile.templateName} \xB7 ${profile.fields.length} Dice Fields \xB7 ${Object.keys(profile.authoritativeValues).length} ${t("verified values", this.language)}`));
        row.append(button(t("Revoke", this.language), () => {
          void this.revokeCharacterProfile(profile.ownerPlayerId, profile.characterId);
        }, "drt-button drt-button-danger drt-button-small"));
        profileCard.append(row);
      }
    }
    root.append(profileCard);
    const restStateProposals = this.options.hostServer.getRestStateProposals();
    const restStateCard = makePanel(
      t("Authoritative Rest state", this.language),
      t("The host keeps the approved Resource and Counter values as the source of truth. Review the initial values or any out-of-band changes before allowing network Rest.", this.language)
    );
    if (restStateProposals.length === 0) {
      restStateCard.append(node("p", "drt-muted", t("No Rest states are awaiting approval.", this.language)));
    }
    for (const proposal of restStateProposals) restStateCard.append(this.renderRestStateProposal(proposal));
    root.append(restStateCard);
    this.renderForOthersPermissions(root);
    const playersCard = makePanel(t("Players", this.language));
    if (snapshot.players.length === 0) playersCard.append(node("p", "drt-muted", t("No players have joined yet.", this.language)));
    for (const player of snapshot.players) {
      const row = node("div", "drt-player-row");
      const identity = node("div", "drt-player-details");
      identity.append(
        node("strong", "", player.displayName),
        node("span", `drt-status-badge${player.online ? " available" : " planned"}`, player.online ? t("Online", this.language) : t("Offline", this.language))
      );
      const actions = node("div", "drt-actions-row");
      actions.append(button(t("Remove", this.language), () => {
        const confirmed = typeof window === "undefined" || window.confirm(t("Removing a player revokes their reconnection token and cancels their pending Rest operations. Their existing log entries remain.", this.language));
        if (confirmed) void this.removePlayer(player.playerId);
      }, "drt-button drt-button-small drt-button-danger"));
      row.append(identity, actions);
      playersCard.append(row);
    }
    root.append(playersCard);
    this.renderRecoveryPanel(root);
  }
  renderRecoveryPanel(root) {
    const operations = this.options.getPendingRestOperations();
    const cloud = this.options.getSupabaseOutboxStatus();
    const card = makePanel(
      t("Recovery & synchronization", this.language),
      t("Inspect pending Rest commits and cloud events. Retrying only resends prepared operations with the same idempotency keys; it does not calculate them again.", this.language)
    );
    if (operations.length === 0) {
      card.append(node("p", "drt-muted", t("No pending Rest operations.", this.language)));
    } else {
      card.append(node("strong", "drt-subheading", `${operations.length} ${t("Pending Rest operations", this.language)}`));
      for (const operation of operations) {
        const row = node("div", "drt-player-row");
        const details = node("div", "drt-player-details");
        details.append(node("strong", "", operation.kind === "for-others" ? `${operation.sourceCharacterName} \u2192 ${operation.targetCharacterName ?? t("Unknown character", this.language)}` : operation.sourceCharacterName));
        details.append(node("span", "drt-muted", `${operation.sourcePlayerName}${operation.kind === "for-others" && operation.targetPlayerName ? ` \u2192 ${operation.targetPlayerName}` : ""} \xB7 ${new Date(operation.createdAt).toLocaleString()}`));
        const sourceStatus = operation.sourceAcknowledged ? t("Source committed locally", this.language) : `${t("Source awaiting local commit", this.language)}${operation.sourceOnline ? "" : ` \xB7 ${t("Offline", this.language)}`}`;
        details.append(node("span", "drt-muted", sourceStatus));
        if (operation.kind === "for-others") {
          const targetStatus = operation.targetAcknowledged ? t("Target committed locally", this.language) : `${t("Target awaiting local commit", this.language)}${operation.targetOnline ? "" : ` \xB7 ${t("Offline", this.language)}`}`;
          details.append(node("span", "drt-muted", targetStatus));
        }
        const failures = [operation.sourceFailure, operation.targetFailure].filter((value) => Boolean(value));
        if (failures.length > 0) details.append(infoDisclosure(failures.join(" \xB7 "), "warning"));
        row.append(details);
        card.append(row);
      }
      const retryable = operations.some((operation) => operation.sourceOnline || operation.targetOnline === true);
      const retry = button(t("Retry prepared Rest delivery", this.language), () => {
        try {
          const result = this.options.retryPendingRestDeliveries();
          this.hostNotice = `${t("Prepared Rest delivery retry sent", this.language)}: ${result.sent} \xB7 ${t("Waiting for reconnect", this.language)}: ${result.waiting} \xB7 ${t("Blocked", this.language)}: ${result.blocked}`;
          this.hostError = "";
        } catch (error) {
          this.hostError = error instanceof Error ? error.message : String(error);
        }
        void this.render();
      }, "drt-button drt-button-primary drt-button-small");
      retry.disabled = !retryable;
      card.append(retry, infoDisclosure(t("Retrying resends the same prepared Resource/Counter patch. It never rerolls formulas. The Forge receipt makes replay idempotent; offline players receive pending operations when they reconnect.", this.language)));
    }
    if (cloud.roomActive || cloud.pending > 0) {
      card.append(node("h4", "drt-subheading", t("Cloud synchronization", this.language)));
      card.append(node("div", "drt-inline-status", `${cloud.pending} ${t("Cloud events waiting to sync", this.language)} \xB7 ${cloud.failed} ${t("with previous failures", this.language)}`));
      if (cloud.lastError) card.append(infoDisclosure(`${t("Last synchronization error", this.language)}: ${cloud.lastError}`, "warning"));
      const retryCloud = button(t("Retry cloud synchronization", this.language), () => {
        void this.options.retrySupabaseOutbox().then(() => {
          this.hostNotice = t("Cloud synchronization retry finished.", this.language);
          this.hostError = "";
        }).catch((error) => {
          this.hostError = error instanceof Error ? error.message : String(error);
        }).finally(() => {
          void this.render();
        });
      }, "drt-button drt-button-small");
      retryCloud.disabled = !cloud.roomActive || cloud.pending === 0;
      card.append(retryCloud);
      if (cloud.oldestCreatedAt !== null) card.append(node("span", "drt-muted", `${t("Oldest pending event", this.language)}: ${new Date(cloud.oldestCreatedAt).toLocaleString()}`));
    }
    if (operations.length === 0 && cloud.pending === 0) card.append(node("p", "drt-muted", t("No pending recovery work.", this.language)));
    root.append(card);
  }
  renderForOthersPermissions(root) {
    const directory = this.options.hostServer.getRestCharacterDirectory().filter((entry) => entry.stateApproved);
    const sources = directory.filter((entry) => entry.hasForOthersActions);
    const grants = this.options.hostServer.getForOthersGrants();
    const card = makePanel(
      t("For Others permissions", this.language),
      t("Authorize a source character to designate a specific other player character for a Template action marked May be taken for another character. Both characters must have approved Rest states and use the same matching Template. The recipient applies a prepared local patch only after the GM has authorized this exact source-to-recipient pair.", this.language)
    );
    if (sources.length === 0) {
      card.append(node("p", "drt-muted", t("No approved source characters with For Others actions are available.", this.language)));
      root.append(card);
      return;
    }
    const sourceSelect = node("select", "drt-select");
    sources.forEach((entry) => sourceSelect.append(option(entry.characterId, `${entry.characterName} \xB7 ${entry.playerName}`)));
    const targetSelect = node("select", "drt-select");
    const refreshTargets = () => {
      const selectedSource = sources.find((entry) => entry.characterId === sourceSelect.value);
      targetSelect.empty();
      const candidates = directory.filter((entry) => selectedSource && entry.ownerPlayerId !== selectedSource.ownerPlayerId && entry.characterId !== selectedSource.characterId && entry.templateId === selectedSource.templateId && entry.templateFingerprint === selectedSource.templateFingerprint);
      if (candidates.length === 0) targetSelect.append(option("", t("No compatible approved target characters", this.language)));
      candidates.forEach((entry) => targetSelect.append(option(entry.characterId, `${entry.characterName} \xB7 ${entry.playerName}`)));
    };
    sourceSelect.addEventListener("change", refreshTargets);
    refreshTargets();
    card.append(fieldLabel(t("Source character", this.language), sourceSelect));
    card.append(fieldLabel(t("Authorized target", this.language), targetSelect));
    const grantButton = button(t("Authorize target", this.language), () => {
      void this.options.hostServer.setForOthersPermission(
        sources.find((entry) => entry.characterId === sourceSelect.value)?.ownerPlayerId ?? "",
        sourceSelect.value,
        targetSelect.value,
        true
      ).then(() => this.render()).catch((error) => {
        this.hostError = error instanceof Error ? error.message : String(error);
        void this.render();
      });
    }, "drt-button drt-button-primary drt-button-small");
    grantButton.disabled = !targetSelect.value;
    targetSelect.addEventListener("change", () => {
      grantButton.disabled = !targetSelect.value;
    });
    card.append(grantButton);
    if (grants.length > 0) {
      card.append(node("h4", "drt-subheading", t("Active permissions", this.language)));
      for (const grant of grants) {
        const source = directory.find((entry) => entry.characterId === grant.sourceCharacterId);
        const target = directory.find((entry) => entry.characterId === grant.targetCharacterId);
        const row = node("div", "drt-player-row");
        row.append(node("div", "drt-player-details", `${source?.characterName ?? grant.sourceCharacterId} \u2192 ${target?.characterName ?? grant.targetCharacterId} \xB7 ${target?.playerName ?? t("Player", this.language)}`));
        row.append(button(t("Revoke", this.language), () => {
          void this.options.hostServer.setForOthersPermission(grant.sourcePlayerId, grant.sourceCharacterId, grant.targetCharacterId, false).then(() => this.render()).catch((error) => {
            this.hostError = error instanceof Error ? error.message : String(error);
            void this.render();
          });
        }, "drt-button drt-button-danger drt-button-small"));
        card.append(row);
      }
    }
    root.append(card);
  }
  renderRestStateProposal(proposal) {
    const panel = node("div", "drt-profile-proposal");
    panel.append(
      node("strong", "", `${proposal.profile.characterName} \xB7 ${proposal.playerName}`),
      node("p", "drt-muted", `${proposal.reason === "initial-approval" ? t("Initial Rest state", this.language) : t("Rest state changed", this.language)} \xB7 ${proposal.profile.templateId} \xB7 ${proposal.profile.templateFingerprint.slice(0, 16)}\u2026`)
    );
    const values = node("ul", "drt-profile-field-list");
    const data = proposal.profile.snapshot.data;
    const resourceValues = data.__forgeResourceValues && typeof data.__forgeResourceValues === "object" && !Array.isArray(data.__forgeResourceValues) ? data.__forgeResourceValues : {};
    for (const field of proposal.profile.snapshot.template.fields) {
      if (field.type === "counters" && Array.isArray(data[field.key])) {
        const item = node("li", "drt-profile-field-item");
        item.append(node("strong", "", `${field.label ?? field.key} (${field.key}) \xB7 ${t("Counters", this.language)}`));
        const rows = data[field.key];
        for (const row of rows) {
          if (!row || typeof row !== "object" || Array.isArray(row)) continue;
          const record = row;
          const max = typeof record.max === "number" ? record.max : 0;
          const used = typeof record.used === "number" ? record.used : 0;
          const name = typeof record.name === "string" ? record.name : t("Counter row", this.language);
          item.append(node("span", "drt-muted", `${name}: ${Math.max(0, max - used)} / ${max} ${t("remaining", this.language)} \xB7 ${used} ${t("used", this.language)}`));
        }
        values.append(item);
        continue;
      }
      if (field.type === "number" || field.type === "rating") {
        const current = resourceValues[field.key] ?? data[field.key];
        if (typeof current !== "number" || !Number.isSafeInteger(current)) continue;
        const item = node("li", "drt-profile-field-item");
        const maximum = typeof field.tracks?.max === "string" ? data[field.tracks.max] : void 0;
        item.append(node("strong", "", `${field.label ?? field.key} (${field.key})`));
        item.append(node("span", "drt-muted", typeof maximum === "number" && Number.isSafeInteger(maximum) ? `${t("Current", this.language)}: ${current} \xB7 ${t("Maximum", this.language)}: ${maximum} \xB7 ${field.tracks?.counts === "up" ? t("Counts up", this.language) : t("Counts down", this.language)}` : `${t("Value", this.language)}: ${current}`));
        values.append(item);
      }
    }
    if (values.childElementCount === 0) values.append(node("li", "drt-muted", t("No tracked Resources or Counter rows were found in this Rest profile.", this.language)));
    panel.append(values);
    const refs = node("p", "drt-muted", `${t("Rest formula reference values", this.language)}: ${Object.entries(proposal.profile.numericFields).map(([key, value]) => `${key}=${value ?? "\u2014"}`).join(", ") || t("None", this.language)}`);
    panel.append(refs);
    panel.append(node("p", "drt-warning", t("Compare these values with the player character sheet. After approval, the host will calculate future Rest operations from its own ledger. Changes made locally outside a host Rest require a new review.", this.language)));
    const consent = node("label", "drt-checkbox-field");
    const check = node("input", "drt-checkbox");
    check.type = "checkbox";
    consent.append(check, node("span", "", t("I checked these initial Resource, Counter and numeric reference values against the character sheet.", this.language)));
    panel.append(consent);
    const approve = button(t("Approve authoritative Rest state", this.language), () => {
      void this.approveRestStateProposal(proposal.proposalId);
    }, "drt-button drt-button-primary drt-button-small");
    approve.disabled = true;
    check.addEventListener("change", () => {
      approve.disabled = !check.checked;
    });
    const reject = button(t("Reject", this.language), () => {
      void this.rejectRestStateProposal(proposal.proposalId);
    }, "drt-button drt-button-danger drt-button-small");
    const actions = node("div", "drt-actions-row");
    actions.append(approve, reject);
    panel.append(actions);
    return panel;
  }
  async approveRestStateProposal(proposalId) {
    try {
      await this.options.hostServer.approveRestStateProposal(proposalId);
      this.hostError = "";
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async rejectRestStateProposal(proposalId) {
    try {
      await this.options.hostServer.rejectRestStateProposal(proposalId);
      this.hostError = "";
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async approveJoin(requestId) {
    try {
      await this.options.hostServer.approveJoin(requestId);
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async removePlayer(playerId) {
    try {
      await this.options.hostServer.removePlayer(playerId);
      this.hostError = "";
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
      this.options.notify?.(this.hostError);
    }
    await this.render();
  }
  async approveCharacterProfile(proposalId, authoritativeValues) {
    try {
      await this.options.hostServer.approveCharacterProfile(proposalId, authoritativeValues);
      this.hostError = "";
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async rejectCharacterProfile(proposalId) {
    try {
      await this.options.hostServer.rejectCharacterProfile(proposalId);
      this.hostError = "";
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async revokeCharacterProfile(playerId, characterId) {
    try {
      await this.options.hostServer.revokeCharacterProfile(playerId, characterId);
      this.hostError = "";
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async renderJoinSession(root) {
    const client = this.options.playerClient.getSnapshot();
    const isConnected = client.state === "connected";
    const connectionBusy = this.joinBusy || client.state === "connecting" || client.state === "pending";
    let connectButton = null;
    const updateConnectAvailability = () => {
      if (!connectButton) return;
      const hasName = this.joinName.trim().length > 0;
      const hasSupabaseInvite = this.supabaseInviteText.trim().length > 0;
      const hasRelayDetails = this.playerRelayUrl.trim().length > 0 && this.playerRelayRoomId.trim().length > 0 && this.playerRelayToken.trim().length > 0 && Number.isInteger(Number(this.playerRelayHostPort)) && Number(this.playerRelayHostPort) >= 1 && Number(this.playerRelayHostPort) <= 65535 && this.joinFingerprint.trim().length > 0 && this.joinCode.trim().length === 8;
      const hasDirectDetails = this.joinAddress.trim().length > 0 && this.joinCode.trim().length === 8 && this.joinFingerprint.trim().length > 0;
      const ready = hasName && (this.joinViaSupabase ? hasSupabaseInvite : this.joinViaRelay ? hasRelayDetails : hasDirectDetails);
      connectButton.disabled = connectionBusy || !ready;
      connectButton.setAttribute("aria-disabled", String(connectButton.disabled));
    };
    if (isConnected) {
      const connectedCard = makePanel(t("Connected to GM session", this.language), t("You are connected. Connection options are hidden until you disconnect.", this.language));
      const status = node("div", "drt-inline-status");
      status.append(
        node("span", "drt-status-dot is-online"),
        node("strong", "", `${t("Connection status", this.language)}: ${t(client.state, this.language)}`)
      );
      connectedCard.append(status);
      if (client.hostUrl) connectedCard.append(fieldLabel(t("Server address", this.language), node("code", "drt-fingerprint", client.hostUrl)));
      if (client.certificateFingerprint) connectedCard.append(fieldLabel(t("TLS certificate fingerprint (SHA-256)", this.language), node("code", "drt-fingerprint", client.certificateFingerprint)));
      if (client.playerId) connectedCard.append(fieldLabel(t("Player ID", this.language), node("code", "drt-fingerprint", client.playerId)));
      if (client.notice) connectedCard.append(node("p", "drt-muted", client.notice));
      if (client.campaignRosterMember) connectedCard.append(node("p", "drt-muted", t("Campaign player entry active", this.language)));
      connectedCard.append(button(t("Disconnect", this.language), () => {
        this.options.playerClient.disconnect();
        void this.render();
      }, "drt-button drt-button-danger"));
      root.append(connectedCard);
      await this.renderPlayerRollCard(root);
      return;
    }
    const card = makePanel(t("Join a GM session", this.language), t("Choose one connection method. Only the fields needed for that method will be shown.", this.language));
    const joinModes = node("nav", "drt-session-modes");
    joinModes.setAttribute("role", "tablist");
    const campaignModeButton = button(t("Campaign code", this.language), () => {
      this.joinMethod = "campaign";
      void this.render();
    }, `drt-tab${this.joinMethod === "campaign" ? " is-active" : ""}`);
    campaignModeButton.setAttribute("role", "tab");
    campaignModeButton.setAttribute("aria-selected", String(this.joinMethod === "campaign"));
    campaignModeButton.disabled = connectionBusy;
    const standardModeButton = button(t("Standard invitation", this.language), () => {
      this.joinMethod = "standard";
      void this.render();
    }, `drt-tab${this.joinMethod === "standard" ? " is-active" : ""}`);
    standardModeButton.setAttribute("role", "tab");
    standardModeButton.setAttribute("aria-selected", String(this.joinMethod === "standard"));
    standardModeButton.disabled = connectionBusy;
    joinModes.append(campaignModeButton, standardModeButton);
    card.append(joinModes);
    if (this.joinMethod === "campaign") {
      const campaignCard = makePanel(
        t("Join with a campaign code", this.language),
        t("Use the player entry code generated by the GM. It includes the connection details and restores your campaign identity. First-time campaign entry still requires GM approval of a character sheet.", this.language)
      );
      const campaignInput = node("textarea", "drt-input");
      campaignInput.rows = 3;
      campaignInput.spellcheck = false;
      campaignInput.autocomplete = "off";
      campaignInput.maxLength = 2e4;
      campaignInput.placeholder = "DRTCAMP1\u2026";
      campaignInput.value = this.campaignReturnCodeInput;
      campaignInput.disabled = connectionBusy || this.campaignReturnCodeBusy;
      let campaignJoinButton = null;
      campaignInput.addEventListener("input", () => {
        this.campaignReturnCodeInput = campaignInput.value.trim();
        if (campaignJoinButton) campaignJoinButton.disabled = connectionBusy || !this.campaignReturnCodeInput;
      });
      campaignCard.append(fieldLabel(t("Campaign entry code", this.language), campaignInput));
      campaignCard.append(infoDisclosure(t("This code replaces the ordinary session invitation for this campaign player. Treat it like a password. The GM can regenerate it to invalidate the previous code.", this.language), "warning"));
      campaignJoinButton = button(this.campaignReturnCodeBusy ? t("Connecting with campaign code\u2026", this.language) : t("Join campaign", this.language), () => {
        void (async () => {
          this.campaignReturnCodeBusy = true;
          this.joinBusy = true;
          this.joinError = "";
          await this.render();
          try {
            await this.options.connectViaCampaignCode(this.campaignReturnCodeInput);
            this.campaignReturnCodeInput = "";
            this.campaignReturnCodeStatus = t("Campaign identity restored", this.language);
            this.options.notify?.(this.campaignReturnCodeStatus);
          } catch (error) {
            this.joinError = error instanceof Error ? error.message : String(error);
          } finally {
            this.campaignReturnCodeBusy = false;
            this.joinBusy = false;
            await this.render();
          }
        })();
      }, "drt-button drt-button-primary");
      campaignJoinButton.disabled = connectionBusy || this.campaignReturnCodeBusy || !this.campaignReturnCodeInput.trim();
      campaignCard.append(campaignJoinButton);
      if (this.campaignReturnCodeStatus) campaignCard.append(node("p", this.campaignReturnCodeStatus === t("Campaign identity restored", this.language) ? "drt-success-line" : "drt-error-line", this.campaignReturnCodeStatus));
      card.append(campaignCard);
    } else {
      const standardCard = makePanel(t("Standard invitation", this.language), t("Use the complete invitation or the server details supplied by the GM. Campaign entry codes are not used here.", this.language));
      const supabaseModeLabel = node("label", "drt-checkbox-field");
      const supabaseMode = node("input", "drt-checkbox");
      supabaseMode.type = "checkbox";
      supabaseMode.checked = this.joinViaSupabase;
      supabaseMode.disabled = connectionBusy;
      supabaseMode.addEventListener("change", () => {
        this.joinViaSupabase = supabaseMode.checked;
        if (this.joinViaSupabase) this.joinViaRelay = false;
        void this.render();
      });
      supabaseModeLabel.append(supabaseMode, node("span", "", t("Join online through Supabase", this.language)));
      standardCard.append(supabaseModeLabel);
      const relayModeLabel = node("label", "drt-checkbox-field");
      const relayMode = node("input", "drt-checkbox");
      relayMode.type = "checkbox";
      relayMode.checked = this.joinViaRelay;
      relayMode.disabled = connectionBusy || this.joinViaSupabase;
      relayMode.addEventListener("change", () => {
        this.joinViaRelay = relayMode.checked;
        if (this.joinViaRelay) this.joinViaSupabase = false;
        void this.render();
      });
      relayModeLabel.append(relayMode, node("span", "", t("Join through a remote relay (different networks)", this.language)));
      standardCard.append(relayModeLabel);
      const name = node("input", "drt-input");
      name.type = "text";
      name.maxLength = 40;
      name.placeholder = t("Your display name", this.language);
      name.value = this.joinName;
      name.disabled = connectionBusy;
      name.addEventListener("input", () => {
        this.joinName = name.value;
        updateConnectAvailability();
      });
      if (this.joinViaSupabase) {
        const invite = node("textarea", "drt-input");
        invite.rows = 4;
        invite.spellcheck = false;
        invite.autocomplete = "off";
        invite.placeholder = t("Paste the complete invitation from the GM", this.language);
        invite.value = this.supabaseInviteText;
        invite.disabled = connectionBusy;
        invite.addEventListener("input", () => {
          this.supabaseInviteText = invite.value;
          updateConnectAvailability();
        });
        standardCard.append(fieldLabel(t("Session invitation", this.language), invite));
        standardCard.append(infoDisclosure(t("Paste the full obsidian:// invitation or the complete JSON supplied by the GM. It already contains the project address and public key; you do not need your own Supabase account or settings. Treat it like a password and do not post it publicly.", this.language), "warning"));
      } else if (this.joinViaRelay) {
        const relayUrl = node("input", "drt-input");
        relayUrl.type = "url";
        relayUrl.value = this.playerRelayUrl;
        relayUrl.placeholder = "wss://relay.example.com";
        relayUrl.disabled = connectionBusy;
        relayUrl.addEventListener("input", () => {
          this.playerRelayUrl = relayUrl.value;
          updateConnectAvailability();
        });
        relayUrl.addEventListener("change", () => {
          void this.options.saveCustomRelayUrl(this.playerRelayUrl).catch((error) => this.options.notify?.(error instanceof Error ? error.message : String(error)));
        });
        const relayRoom = node("input", "drt-input");
        relayRoom.value = this.playerRelayRoomId;
        relayRoom.placeholder = "32-character room ID";
        relayRoom.disabled = connectionBusy;
        relayRoom.addEventListener("input", () => {
          this.playerRelayRoomId = relayRoom.value;
          updateConnectAvailability();
        });
        const playerToken = node("input", "drt-input");
        playerToken.type = "password";
        playerToken.value = this.playerRelayToken;
        playerToken.placeholder = t("Player invite token", this.language);
        playerToken.autocomplete = "off";
        playerToken.disabled = connectionBusy;
        playerToken.addEventListener("input", () => {
          this.playerRelayToken = playerToken.value;
          updateConnectAvailability();
        });
        const hostPort = node("input", "drt-input");
        hostPort.type = "number";
        hostPort.min = "1";
        hostPort.max = "65535";
        hostPort.value = this.playerRelayHostPort;
        hostPort.disabled = connectionBusy;
        hostPort.addEventListener("input", () => {
          this.playerRelayHostPort = hostPort.value;
          updateConnectAvailability();
        });
        const code = node("input", "drt-input");
        code.type = "text";
        code.autocomplete = "off";
        code.maxLength = 8;
        code.placeholder = "A1B2C3D4";
        code.value = this.joinCode;
        code.disabled = connectionBusy;
        code.addEventListener("input", () => {
          this.joinCode = code.value.toUpperCase();
          updateConnectAvailability();
        });
        standardCard.append(
          fieldLabel(t("Relay WSS address", this.language), relayUrl),
          fieldLabel(t("Relay room ID", this.language), relayRoom),
          fieldLabel(t("Player invite token", this.language), playerToken),
          fieldLabel(t("GM host port", this.language), hostPort),
          fieldLabel(t("Session code", this.language), code),
          infoDisclosure(t("The relay forwards encrypted tunnel bytes. It does not execute game rules or store character sheets. Verify the GM fingerprint separately.", this.language), "muted")
        );
      } else {
        const address = node("input", "drt-input");
        address.type = "url";
        address.placeholder = "wss://192.168.1.20:8765";
        address.value = this.joinAddress;
        address.disabled = connectionBusy;
        address.addEventListener("input", () => {
          this.joinAddress = address.value;
          updateConnectAvailability();
        });
        const code = node("input", "drt-input");
        code.type = "text";
        code.autocomplete = "off";
        code.maxLength = 8;
        code.placeholder = "A1B2C3D4";
        code.value = this.joinCode;
        code.disabled = connectionBusy;
        code.addEventListener("input", () => {
          this.joinCode = code.value.toUpperCase();
          updateConnectAvailability();
        });
        standardCard.append(fieldLabel(t("Server address", this.language), address), fieldLabel(t("Session code", this.language), code));
      }
      if (!this.joinViaSupabase) {
        const fingerprint = node("input", "drt-input");
        fingerprint.type = "text";
        fingerprint.autocomplete = "off";
        fingerprint.placeholder = "sha256:0123\u2026 (64 hex characters)";
        fingerprint.value = this.joinFingerprint;
        fingerprint.disabled = connectionBusy;
        fingerprint.addEventListener("input", () => {
          this.joinFingerprint = fingerprint.value;
          updateConnectAvailability();
        });
        standardCard.append(fieldLabel(t("TLS certificate fingerprint (SHA-256)", this.language), fingerprint));
        standardCard.append(infoDisclosure(t("Verify the fingerprint with the GM through a separate trusted channel before connecting. This prevents accepting an impersonated host.", this.language)));
      }
      standardCard.append(fieldLabel(t("Your display name", this.language), name));
      if ((client.state === "disconnected" || client.state === "rejected") && !this.joinViaRelay) {
        const rememberLabel = node("label", "drt-checkbox-field");
        const remember = node("input", "drt-checkbox");
        remember.type = "checkbox";
        remember.checked = this.rememberConnection;
        remember.addEventListener("change", () => {
          this.rememberConnection = remember.checked;
          void this.render();
        });
        rememberLabel.append(remember, node("span", "", t("Remember this connection on this device (encrypted)", this.language)));
        standardCard.append(rememberLabel);
        if (this.rememberConnection) {
          const passphrase = node("input", "drt-input");
          passphrase.type = "password";
          passphrase.autocomplete = "new-password";
          passphrase.minLength = 12;
          passphrase.value = this.resumePassphrase;
          passphrase.placeholder = t("At least 12 characters", this.language);
          passphrase.addEventListener("input", () => {
            this.resumePassphrase = passphrase.value;
          });
          standardCard.append(fieldLabel(t("Local unlock passphrase", this.language), passphrase));
          standardCard.append(infoDisclosure(t("The passphrase encrypts the reconnect token on this computer. It is never sent over the network.", this.language)));
        }
        if (this.options.hasSavedResumeCredential()) {
          const saved = makePanel(t("Saved encrypted connection", this.language));
          const unlock = node("input", "drt-input");
          unlock.type = "password";
          unlock.autocomplete = "current-password";
          unlock.value = this.savedCredentialPassphrase;
          unlock.placeholder = t("Local unlock passphrase", this.language);
          unlock.addEventListener("input", () => {
            this.savedCredentialPassphrase = unlock.value;
          });
          saved.append(fieldLabel(t("Local unlock passphrase", this.language), unlock));
          saved.append(button(t("Unlock and reconnect", this.language), () => {
            void this.resumeSavedConnection();
          }, "drt-button drt-button-primary"));
          saved.append(button(t("Forget saved connection", this.language), () => {
            void this.forgetSavedConnection();
          }, "drt-button drt-button-danger drt-button-small"));
          standardCard.append(saved);
        }
      }
      connectButton = button(t("Connect to GM", this.language), () => {
        void this.connectToHost();
      }, "drt-button drt-button-primary");
      standardCard.append(connectButton);
      updateConnectAvailability();
      card.append(standardCard);
    }
    if (client.state === "connecting" || client.state === "pending") {
      card.append(node("div", "drt-inline-status", `${t("Connection status", this.language)}: ${t(client.state, this.language)}`));
      if (client.reason) card.append(node("p", "drt-muted", client.reason));
      if (client.notice) card.append(node("p", "drt-muted", client.notice));
    } else if (client.state === "rejected") {
      card.append(node("p", "drt-error-line", client.reason ?? t("Connection rejected", this.language)));
    }
    if (this.joinError) card.append(node("p", "drt-error-line", this.joinError));
    root.append(card);
  }
  renderCampaignReturnCard(root) {
    const card = makePanel(t("Rejoin an existing campaign", this.language), t("Campaign return code attaches your player to the campaign roster. First-time campaign entry requires GM approval of a character sheet; later returns preserve that approval unless it is revoked.", this.language));
    const input = node("input", "drt-input");
    input.type = "text";
    input.autocomplete = "off";
    input.maxLength = 14;
    input.placeholder = "ABCD-EFGH-JKLM";
    input.value = this.campaignReturnCodeInput;
    input.disabled = this.campaignReturnCodeBusy;
    input.addEventListener("input", () => {
      this.campaignReturnCodeInput = input.value.toUpperCase();
    });
    card.append(fieldLabel(t("Campaign return code", this.language), input));
    const submit = button(this.campaignReturnCodeBusy ? t("Checking code\u2026", this.language) : t("Rejoin campaign", this.language), () => {
      void (async () => {
        this.campaignReturnCodeBusy = true;
        this.campaignReturnCodeStatus = "";
        await this.render();
        try {
          const result = await this.options.playerClient.requestCampaignReturnCode(this.campaignReturnCodeInput);
          this.campaignReturnCodeInput = "";
          this.campaignReturnCodeStatus = t("Campaign return confirmed", this.language) + ` \xB7 ${result.campaignName} \xB7 ${result.playerName}`;
          this.options.notify?.(this.campaignReturnCodeStatus);
        } catch (error) {
          this.campaignReturnCodeStatus = error instanceof Error ? error.message : String(error);
        } finally {
          this.campaignReturnCodeBusy = false;
          await this.render();
        }
      })();
    }, "drt-button drt-button-primary");
    submit.disabled = this.campaignReturnCodeBusy || this.campaignReturnCodeInput.replace(/[^A-Z0-9]/gi, "").length !== 12;
    card.append(submit);
    if (this.campaignReturnCodeStatus) card.append(node("p", this.campaignReturnCodeStatus.startsWith(t("Campaign return confirmed", this.language)) ? "drt-success-line" : "drt-error-line", this.campaignReturnCodeStatus));
    root.append(card);
  }
  async renderPlayerRollCard(root, section = "session") {
    const api = this.options.getForgeApi();
    let characters = [];
    if (api) {
      try {
        characters = await api.listCharacters();
      } catch {
      }
    }
    if (section === "session") {
      const connection2 = this.options.playerClient.getSnapshot();
      const campaignNeedsApproval = connection2.campaignRosterMember && connection2.campaignRequiresCharacterApproval;
      const verifiedProfiles = this.options.playerClient.getVerifiedCharacterProfiles();
      const verificationCard = makePanel(
        t(campaignNeedsApproval ? "Campaign character approval required" : "Verify a character with the GM", this.language),
        t(campaignNeedsApproval ? "Your campaign invitation restored your player entry, but it does not approve a character sheet. Select a Forge character and submit it for GM review. Campaign dice-pool rolls remain locked until a sheet is approved." : "Only the opaque character alias, Template ID/fingerprint and required numeric reference values are sent. Formula definitions are loaded from the matching Template on the GM computer; the full statblock stays local. A fresh one-use challenge binds this snapshot to the current request and blocks replay, but it cannot prove that values supplied by this client are truthful.", this.language)
      );
      if (api && characters.length > 0) {
        const verifyCharacter = node("select", "drt-select");
        characters.forEach((character) => verifyCharacter.append(option(character.id, character.name)));
        if (this.rollCharacterId && characters.some((character) => character.id === this.rollCharacterId)) verifyCharacter.value = this.rollCharacterId;
        else verifyCharacter.value = characters[0].id;
        this.rollCharacterId = verifyCharacter.value;
        verifyCharacter.addEventListener("change", () => {
          this.rollCharacterId = verifyCharacter.value;
        });
        verificationCard.append(fieldLabel(t("Forge character", this.language), verifyCharacter));
        const previousSubmission = this.characterProfileSubmissions.get(verifyCharacter.value);
        if (previousSubmission?.state === "pending" && previousSubmission.characterAlias && verifiedProfiles.some((profile) => profile.characterId === previousSubmission.characterAlias)) {
          this.characterProfileSubmissions.set(verifyCharacter.value, { ...previousSubmission, message: t("The GM approved this character sheet.", this.language) });
        }
        const currentSubmission = this.characterProfileSubmissions.get(verifyCharacter.value);
        const submissionStatus = node("p", currentSubmission?.state === "error" ? "drt-error-line" : currentSubmission?.state === "pending" ? "drt-success-line" : "drt-muted", currentSubmission?.message ?? "");
        if (currentSubmission) verificationCard.append(submissionStatus);
        if (currentSubmission?.state !== "pending") {
          const submitButton = button(currentSubmission?.state === "error" ? t("Submit character for GM approval", this.language) : t(campaignNeedsApproval ? "Submit character for GM approval" : "Match character Template with GM", this.language), () => {
            const localCharacterId = verifyCharacter.value;
            const existing = this.characterProfileSubmissions.get(localCharacterId);
            if (existing?.state === "preparing" || existing?.state === "pending") return;
            this.characterProfileSubmissions.set(localCharacterId, { state: "preparing", message: t("Preparing approval request\u2026", this.language) });
            submissionStatus.textContent = t("Preparing approval request\u2026", this.language);
            submissionStatus.className = "drt-muted";
            submitButton.disabled = true;
            void (async () => {
              try {
                const publicCharacterId = await this.options.getCharacterAlias(localCharacterId);
                const challenge = await this.options.playerClient.requestCharacterVerificationChallenge();
                const proposal = await createCharacterVerificationProposal(api, localCharacterId, publicCharacterId, challenge);
                await this.options.playerClient.proposeCharacterProfileAndWait(proposal);
                this.characterProfileSubmissions.set(localCharacterId, {
                  state: "pending",
                  characterAlias: publicCharacterId,
                  message: t("Character sheet submitted; waiting for GM approval.", this.language)
                });
                this.rollError = "";
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.characterProfileSubmissions.set(localCharacterId, { state: "error", message });
                this.rollError = message;
              }
              await this.render();
            })();
          }, "drt-button drt-button-primary");
          submitButton.disabled = currentSubmission?.state === "preparing";
          verificationCard.append(submitButton);
        }
      } else {
        verificationCard.append(node("p", "drt-warning", t("Connect Statblock Forge 0.6.0 or newer to submit a character profile.", this.language)));
      }
      const playerNotice = this.options.playerClient.getSnapshot().notice;
      if (playerNotice) verificationCard.append(node("p", "drt-muted", playerNotice));
      root.append(verificationCard);
      if (verifiedProfiles.length > 0) {
        const approvedCard = makePanel(t("GM-approved Dice Fields", this.language));
        for (const profile of verifiedProfiles) {
          const profilePanel = node("div", "drt-profile-proposal");
          profilePanel.append(node("strong", "", profile.characterName));
          const fieldSelect = node("select", "drt-select");
          profile.fields.forEach((field) => fieldSelect.append(option(field.fieldKey, `${field.label} (${field.fieldKey})`)));
          const visibilitySelect = node("select", "drt-select");
          visibilitySelect.append(option("public", t("Public", this.language)), option("private", t("Private (you and GM)", this.language)), option("gm-only", t("GM only", this.language)));
          const rollButton = button(t("Roll approved Field", this.language), () => {
            if (this.playerRollWaiting) return;
            void (async () => {
              this.playerRollWaiting = true;
              const closeWaiting = showRollWaitingOverlay(
                t("Waiting for the GM\u2026", this.language),
                t("Your roll was sent to the GM. The result will appear automatically. Please do not click again.", this.language)
              );
              try {
                await this.render();
                await this.options.playerClient.requestVerifiedDiceFieldRollAndWait({
                  characterId: profile.characterId,
                  fieldKey: fieldSelect.value,
                  sourceRevision: profile.sourceRevision,
                  templateId: profile.templateId,
                  templateFingerprint: profile.templateFingerprint,
                  visibility: visibilitySelect.value
                });
                this.rollError = "";
              } catch (error) {
                this.rollError = error instanceof Error ? error.message : String(error);
                this.options.notify?.(this.rollError);
              } finally {
                closeWaiting();
                this.playerRollWaiting = false;
                await this.render();
              }
            })();
          }, "drt-button drt-button-primary");
          profilePanel.append(fieldLabel(t("Dice Field", this.language), fieldSelect), fieldLabel(t("Visibility", this.language), visibilitySelect), rollButton);
          approvedCard.append(profilePanel);
        }
        root.append(approvedCard);
      }
      return;
    }
    const card = makePanel(t("Build a dice pool", this.language), t("Click dice to build a pool. Configure Forge-compatible modifiers below; the GM host builds and rolls the expression.", this.language));
    const connection = this.options.playerClient.getSnapshot();
    if (connection.campaignRosterMember) {
      const approvedProfiles = this.options.playerClient.getVerifiedCharacterProfiles();
      if (approvedProfiles.length === 0) {
        root.append(makePanel(t("Campaign character approval required", this.language), t("Go to Session and submit a character sheet for GM approval before using the campaign dice pool.", this.language)));
        return;
      }
      const approvedAliases = new Set(approvedProfiles.map((profile) => profile.characterId));
      const approvedCharacters = [];
      for (const character of characters) {
        try {
          const alias = await this.options.getCharacterAlias(character.id);
          if (approvedAliases.has(alias)) approvedCharacters.push(character);
        } catch {
        }
      }
      characters = approvedCharacters;
      if (characters.length === 0) {
        root.append(makePanel(t("Open an approved campaign character", this.language), t("The GM approved a character sheet, but that character is not currently available in Statblock Forge. Open the approved character locally and return here.", this.language)));
        return;
      }
    }
    let characterSelect = null;
    let setDiceStatus = null;
    let refreshDiceButtons = () => void 0;
    let refreshAdvantageSelect = () => void 0;
    const characterIdInput = node("input", "drt-input");
    characterIdInput.type = "text";
    characterIdInput.maxLength = 100;
    characterIdInput.placeholder = t("Character name or alias", this.language);
    characterIdInput.value = this.rollCharacterId;
    characterIdInput.addEventListener("input", () => {
      this.rollCharacterId = characterIdInput.value;
      this.rollCharacterName = characterIdInput.value;
    });
    if (characters.length > 0) {
      characterSelect = node("select", "drt-select");
      characters.forEach((character) => characterSelect.append(option(character.id, character.name)));
      if (!this.rollCharacterId || !characters.some((character) => character.id === this.rollCharacterId)) this.rollCharacterId = characters[0].id;
      characterSelect.value = this.rollCharacterId;
      this.rollCharacterName = characters.find((character) => character.id === this.rollCharacterId)?.name ?? "";
      characterSelect.addEventListener("change", () => {
        this.rollCharacterId = characterSelect.value;
        this.rollCharacterName = characters.find((character) => character.id === this.rollCharacterId)?.name ?? "";
        characterIdInput.value = this.rollCharacterId;
        this.rollSetDiceName = "";
        this.rollSetDiceSides = [];
        this.rollTemplateId = "";
        this.rollAdvantage = "none";
        this.rollSetDiceAdvantageSupport = { advantage: false, disadvantage: false };
        refreshAdvantageSelect();
        if (setDiceStatus) setDiceStatus.textContent = t("Set Dice pool not loaded", this.language);
        refreshDiceButtons();
        refreshPool();
      });
      card.append(fieldLabel(t("Forge character", this.language), characterSelect));
    } else {
      card.append(node("p", "drt-warning", t("Statblock Forge is not connected. Enter a display name or alias (never a local Vault path) for this dice-pool roll.", this.language)));
      card.append(fieldLabel(t("Character name or alias", this.language), characterIdInput));
    }
    const picker = node("div", "drt-dice-picker");
    const pickerLabel = node("div", "drt-dice-picker-label", t("Add dice", this.language));
    const pickerButtons = node("div", "drt-dice-picker-buttons");
    const selectedPool = node("div", "drt-dice-pool-list");
    let sendButton = null;
    const poolSummary = node("code", "drt-roll-formula", t("No dice selected", this.language));
    const totalLabel = node("span", "drt-dice-pool-total", `${t("Dice", this.language)}: 0/${MAX_MANUAL_POOL_DICE}`);
    const dieLabel = (type) => type === "F" ? "dF" : type === "%" ? "d%" : `d${type}`;
    const getPoolTotal = () => Object.values(this.rollDicePool).reduce((sum, count) => sum + (count ?? 0), 0);
    const selectedTypes = () => getManualDicePoolTypes(this.rollDicePool);
    const buildOptions = () => {
      const options = {};
      const supportedAdvantage = normalizeManualAdvantageSelection(this.rollAdvantage, this.rollSetDiceAdvantageSupport);
      if (supportedAdvantage !== "none") options.advantage = supportedAdvantage;
      const hasTermModifier = this.rollDiceLabel.trim().length > 0 || this.rollKeepDrop !== "none" || this.rollRerollMode !== "none" || this.rollExplodeMode !== "none" || this.rollTallyMode !== "none";
      if (hasTermModifier) {
        if (!this.rollTargetDie || !(this.rollDicePool[this.rollTargetDie] ?? 0)) throw new Error(t("Choose a target die in the pool.", this.language));
        options.targetDie = this.rollTargetDie;
      }
      if (this.rollDiceLabel.trim()) options.label = this.rollDiceLabel.trim();
      if (this.rollKeepDrop !== "none") options.keepDrop = {
        mode: this.rollKeepDrop.startsWith("k") ? "keep" : "drop",
        end: this.rollKeepDrop.endsWith("h") ? "highest" : "lowest",
        count: this.rollKeepDropCount
      };
      if (this.rollRerollMode !== "none") options.reroll = {
        mode: this.rollRerollMode,
        operator: this.rollRerollOperator,
        value: this.rollRerollValue
      };
      if (this.rollExplodeMode !== "none") options.explode = {
        mode: this.rollExplodeMode,
        operator: this.rollExplodeOperator,
        value: this.rollExplodeValue
      };
      if (this.rollTallyMode !== "none") options.tally = {
        mode: this.rollTallyMode,
        operator: this.rollTallyOperator,
        value: this.rollTallyValue
      };
      if (this.rollArithmeticMode !== "none") options.arithmetic = {
        operator: this.rollArithmeticMode,
        value: this.rollArithmeticValue
      };
      return options;
    };
    const targetDieSelect = node("select", "drt-select");
    refreshDiceButtons = () => {
      pickerButtons.replaceChildren();
      const available = [.../* @__PURE__ */ new Set([...MANUAL_DIE_TYPES, ...this.rollSetDiceSides, ...selectedTypes()])];
      for (const type of available) {
        pickerButtons.append(button(dieLabel(type), () => {
          if (getPoolTotal() >= MAX_MANUAL_POOL_DICE) {
            this.rollError = t("A dice pool can contain at most 20 dice.", this.language);
          } else {
            this.rollDicePool[type] = (this.rollDicePool[type] ?? 0) + 1;
            if (!this.rollTargetDie) this.rollTargetDie = type;
            this.rollError = "";
          }
          refreshTargetOptions();
          refreshPool();
          if (sendButton) sendButton.disabled = getPoolTotal() < 1;
        }, "drt-button drt-die-button"));
      }
    };
    let refreshPool = () => void 0;
    let syncThresholdInputs = () => void 0;
    const refreshTargetOptions = () => {
      const previous = this.rollTargetDie;
      targetDieSelect.replaceChildren(...selectedTypes().map((type) => option(String(type), dieLabel(type))));
      if (!selectedTypes().length) {
        this.rollTargetDie = "";
        targetDieSelect.disabled = true;
      } else {
        if (!this.rollTargetDie || !(this.rollDicePool[this.rollTargetDie] ?? 0)) this.rollTargetDie = selectedTypes()[0];
        targetDieSelect.value = String(this.rollTargetDie);
        targetDieSelect.disabled = false;
      }
      if (previous !== this.rollTargetDie) {
        const max = this.rollTargetDie === "F" || !this.rollTargetDie ? null : this.rollTargetDie === "%" ? 100 : this.rollTargetDie;
        if (this.rollExplodeMode !== "none" && max !== null) this.rollExplodeValue = max;
        syncThresholdInputs();
        refreshPool();
      }
    };
    refreshPool = () => {
      selectedPool.replaceChildren();
      const total = getPoolTotal();
      totalLabel.textContent = `${t("Dice", this.language)}: ${total}/${MAX_MANUAL_POOL_DICE}`;
      const entries = selectedTypes();
      if (entries.length === 0) {
        selectedPool.append(node("p", "drt-muted", t("No dice selected", this.language)));
        poolSummary.textContent = t("No dice selected", this.language);
      } else {
        for (const type of entries) {
          const count = this.rollDicePool[type] ?? 0;
          const row = node("div", "drt-dice-pool-item");
          const name = node("strong", "", `${count} \xD7 ${dieLabel(type)}`);
          const actions = node("div", "drt-dice-pool-actions");
          actions.append(
            button("\u2212", () => {
              this.rollDicePool[type] = Math.max(0, (this.rollDicePool[type] ?? 0) - 1);
              if (!this.rollDicePool[type]) delete this.rollDicePool[type];
              refreshTargetOptions();
              refreshPool();
            }, "drt-icon-button"),
            button("+", () => {
              if (getPoolTotal() < MAX_MANUAL_POOL_DICE) this.rollDicePool[type] = (this.rollDicePool[type] ?? 0) + 1;
              refreshPool();
            }, "drt-icon-button"),
            button("\xD7", () => {
              delete this.rollDicePool[type];
              refreshTargetOptions();
              refreshPool();
            }, "drt-icon-button drt-dice-pool-remove")
          );
          row.append(name, actions);
          selectedPool.append(row);
        }
        try {
          poolSummary.textContent = buildManualDicePoolFormula(this.rollDicePool, this.rollModifier, buildOptions());
        } catch (error) {
          poolSummary.textContent = error instanceof Error ? error.message : t("Invalid modifier", this.language);
        }
      }
      for (const control of Array.from(pickerButtons.querySelectorAll("button"))) {
        control.disabled = total >= MAX_MANUAL_POOL_DICE;
      }
      if (sendButton) sendButton.disabled = total < 1;
    };
    refreshDiceButtons();
    const advantageSelect = node("select", "drt-select");
    const advantageOption = option("advantage", t("Advantage (Set Dice)", this.language));
    const disadvantageOption = option("disadvantage", t("Disadvantage (Set Dice)", this.language));
    advantageSelect.append(option("none", t("Normal roll", this.language)), advantageOption, disadvantageOption);
    refreshAdvantageSelect = () => {
      this.rollAdvantage = normalizeManualAdvantageSelection(this.rollAdvantage, this.rollSetDiceAdvantageSupport);
      advantageOption.disabled = !this.rollSetDiceAdvantageSupport.advantage;
      disadvantageOption.disabled = !this.rollSetDiceAdvantageSupport.disadvantage;
      advantageSelect.value = this.rollAdvantage;
    };
    refreshAdvantageSelect();
    advantageSelect.addEventListener("change", () => {
      this.rollAdvantage = normalizeManualAdvantageSelection(advantageSelect.value, this.rollSetDiceAdvantageSupport);
      advantageSelect.value = this.rollAdvantage;
      refreshPool();
    });
    card.append(fieldLabel(t("Advantage / Disadvantage", this.language), advantageSelect));
    card.append(node("p", "drt-muted", `${t("Advantage and disadvantage use the selected Forge character Template\u2019s Set Dice rules (keep, numeric edge/bane or bonus die).", this.language)} ${t("The Set Dice profile is loaded securely from the GM's session-approved Template. You do not need the custom Set Dice file in your Vault.", this.language)} ${t("Load the GM Set Dice profile to enable any supported advantage rules.", this.language)}`));
    const setDiceRow = node("div", "drt-actions-row");
    setDiceStatus = node("span", "drt-muted", this.rollSetDiceName ? `${t("Set Dice", this.language)}: ${this.rollSetDiceName}` : t("Set Dice pool not loaded", this.language));
    const loadSetDiceButton = button(t("Load Set Dice pool from GM", this.language), () => {
      void (async () => {
        try {
          this.rollAdvantage = "none";
          this.rollSetDiceAdvantageSupport = { advantage: false, disadvantage: false };
          this.rollSetDiceName = "";
          this.rollSetDiceSides = [];
          this.rollTemplateId = "";
          if (setDiceStatus) setDiceStatus.textContent = t("Set Dice pool not loaded", this.language);
          refreshAdvantageSelect();
          refreshPool();
          if (!api || !characterSelect || !characterSelect.value) throw new Error(t("Select a Forge character to load its Set Dice.", this.language));
          if (typeof api.readCharacterTemplateIdentity !== "function") {
            throw new Error(t("Update Statblock Forge to 0.5.23 or later to load the GM Set Dice without a local copy.", this.language));
          }
          const identity = await api.readCharacterTemplateIdentity(characterSelect.value);
          if (!identity?.templateId) throw new Error(t("Forge could not identify the selected character Template.", this.language));
          const diceSet = await this.options.playerClient.requestTemplateDiceSet(identity.templateId);
          this.rollSetDiceAdvantageSupport = getManualAdvantageSupport(diceSet);
          refreshAdvantageSelect();
          const nextPool = {};
          for (const group of diceSet.dice) nextPool[group.sides] = (nextPool[group.sides] ?? 0) + group.count;
          if (Object.values(nextPool).reduce((sum, count) => sum + (count ?? 0), 0) > MAX_MANUAL_POOL_DICE) {
            throw new Error(t("The selected Set Dice exceeds the manual pool limit.", this.language));
          }
          this.rollDicePool = nextPool;
          this.rollSetDiceSides = diceSet.dice.map((group) => group.sides);
          this.rollSetDiceName = diceSet.name;
          this.rollTemplateId = identity.templateId;
          this.rollCharacterId = characterSelect.value;
          this.rollCharacterName = characters.find((character) => character.id === characterSelect.value)?.name ?? this.rollCharacterName;
          setDiceStatus.textContent = `${t("Set Dice", this.language)}: ${this.rollSetDiceName}`;
          this.rollTargetDie = selectedTypes()[0] ?? "";
          this.rollError = "";
          refreshDiceButtons();
          refreshTargetOptions();
          refreshPool();
        } catch (error) {
          this.rollError = error instanceof Error ? error.message : String(error);
          void this.render();
        }
      })();
    }, "drt-button drt-button-small");
    loadSetDiceButton.disabled = !api || !characterSelect;
    setDiceRow.append(loadSetDiceButton, setDiceStatus);
    card.append(setDiceRow);
    const advanced = node("details", "drt-roll-advanced-options");
    advanced.append(node("summary", "", t("Advanced dice modifiers", this.language)));
    advanced.append(fieldLabel(t("Apply modifiers to", this.language), targetDieSelect));
    targetDieSelect.addEventListener("change", () => {
      const value = targetDieSelect.value;
      this.rollTargetDie = selectedTypes().find((type) => String(type) === value) ?? "";
      refreshPool();
    });
    const diceLabelInput = node("input", "drt-input");
    diceLabelInput.type = "text";
    diceLabelInput.maxLength = 24;
    diceLabelInput.value = this.rollDiceLabel;
    diceLabelInput.placeholder = t("e.g. fire", this.language);
    diceLabelInput.addEventListener("input", () => {
      this.rollDiceLabel = diceLabelInput.value;
      refreshPool();
    });
    advanced.append(fieldLabel(t("Dice group label", this.language), diceLabelInput));
    const keepDropSelect = node("select", "drt-select");
    keepDropSelect.append(
      option("none", t("No keep/drop", this.language)),
      option("kh", t("Keep highest", this.language)),
      option("kl", t("Keep lowest", this.language)),
      option("dh", t("Drop highest", this.language)),
      option("dl", t("Drop lowest", this.language))
    );
    keepDropSelect.value = this.rollKeepDrop;
    keepDropSelect.addEventListener("change", () => {
      this.rollKeepDrop = keepDropSelect.value;
      refreshPool();
    });
    const keepDropCountInput = node("input", "drt-input");
    keepDropCountInput.type = "number";
    keepDropCountInput.min = "1";
    keepDropCountInput.max = "20";
    keepDropCountInput.step = "1";
    keepDropCountInput.value = String(this.rollKeepDropCount);
    keepDropCountInput.addEventListener("input", () => {
      this.rollKeepDropCount = Number(keepDropCountInput.value);
      refreshPool();
    });
    advanced.append(fieldLabel(t("Keep / Drop", this.language), keepDropSelect), fieldLabel(t("Keep / Drop count", this.language), keepDropCountInput));
    const rerollModeSelect = node("select", "drt-select");
    rerollModeSelect.append(option("none", t("No reroll", this.language)), option("once", t("Reroll once", this.language)), option("repeat", t("Reroll repeatedly", this.language)));
    rerollModeSelect.value = this.rollRerollMode;
    rerollModeSelect.addEventListener("change", () => {
      this.rollRerollMode = rerollModeSelect.value;
      refreshPool();
    });
    const rerollOperatorSelect = node("select", "drt-select");
    for (const op of ["=", "<", "<=", ">", ">="]) rerollOperatorSelect.append(option(op, op));
    rerollOperatorSelect.value = this.rollRerollOperator;
    rerollOperatorSelect.addEventListener("change", () => {
      this.rollRerollOperator = rerollOperatorSelect.value;
      refreshPool();
    });
    const rerollValueInput = node("input", "drt-input");
    rerollValueInput.type = "number";
    rerollValueInput.min = "1";
    rerollValueInput.max = "100";
    rerollValueInput.step = "1";
    rerollValueInput.value = String(this.rollRerollValue);
    rerollValueInput.addEventListener("input", () => {
      this.rollRerollValue = Number(rerollValueInput.value);
      refreshPool();
    });
    advanced.append(fieldLabel(t("Reroll", this.language), rerollModeSelect), fieldLabel(t("Reroll comparison", this.language), rerollOperatorSelect), fieldLabel(t("Reroll threshold", this.language), rerollValueInput));
    const explodeModeSelect = node("select", "drt-select");
    explodeModeSelect.append(option("none", t("No explosion", this.language)), option("once", t("Explode once", this.language)), option("repeat", t("Explode repeatedly", this.language)));
    explodeModeSelect.value = this.rollExplodeMode;
    explodeModeSelect.addEventListener("change", () => {
      this.rollExplodeMode = explodeModeSelect.value;
      refreshPool();
    });
    const explodeOperatorSelect = node("select", "drt-select");
    explodeOperatorSelect.append(option(">=", ">="), option(">", ">"));
    explodeOperatorSelect.value = this.rollExplodeOperator;
    explodeOperatorSelect.addEventListener("change", () => {
      this.rollExplodeOperator = explodeOperatorSelect.value;
      refreshPool();
    });
    const explodeValueInput = node("input", "drt-input");
    explodeValueInput.type = "number";
    explodeValueInput.min = "1";
    explodeValueInput.max = "100";
    explodeValueInput.step = "1";
    explodeValueInput.value = String(this.rollExplodeValue);
    explodeValueInput.addEventListener("input", () => {
      this.rollExplodeValue = Number(explodeValueInput.value);
      refreshPool();
    });
    advanced.append(fieldLabel(t("Exploding dice", this.language), explodeModeSelect), fieldLabel(t("Explosion comparison", this.language), explodeOperatorSelect), fieldLabel(t("Explosion threshold", this.language), explodeValueInput));
    syncThresholdInputs = () => {
      const fate = this.rollTargetDie === "F";
      const max = this.rollTargetDie === "%" ? 100 : typeof this.rollTargetDie === "number" ? this.rollTargetDie : 100;
      for (const control of [rerollModeSelect, rerollOperatorSelect, rerollValueInput, explodeModeSelect, explodeOperatorSelect, explodeValueInput, tallySelect, tallyOperatorSelect, tallyValueInput]) {
        control.disabled = fate || !this.rollTargetDie;
      }
      if (fate) {
        this.rollRerollMode = "none";
        rerollModeSelect.value = "none";
        this.rollExplodeMode = "none";
        explodeModeSelect.value = "none";
        this.rollTallyMode = "none";
        tallySelect.value = "none";
      }
      rerollValueInput.max = String(max);
      explodeValueInput.max = String(max);
      tallyValueInput.max = String(max);
      if (this.rollRerollValue > max) {
        this.rollRerollValue = max;
        rerollValueInput.value = String(max);
      }
      if (this.rollExplodeValue > max) {
        this.rollExplodeValue = max;
        explodeValueInput.value = String(max);
      }
      if (this.rollTallyValue > max) {
        this.rollTallyValue = max;
        tallyValueInput.value = String(max);
      }
    };
    const tallySelect = node("select", "drt-select");
    tallySelect.append(option("none", t("No tally", this.language)), option("successes", t("Count successes", this.language)), option("failures", t("Count failures", this.language)));
    tallySelect.value = this.rollTallyMode;
    tallySelect.addEventListener("change", () => {
      this.rollTallyMode = tallySelect.value;
      refreshPool();
    });
    const tallyOperatorSelect = node("select", "drt-select");
    for (const op of ["=", "<", "<=", ">", ">="]) tallyOperatorSelect.append(option(op, op));
    tallyOperatorSelect.value = this.rollTallyOperator;
    tallyOperatorSelect.addEventListener("change", () => {
      this.rollTallyOperator = tallyOperatorSelect.value;
      refreshPool();
    });
    const tallyValueInput = node("input", "drt-input");
    tallyValueInput.type = "number";
    tallyValueInput.min = "0";
    tallyValueInput.max = "100";
    tallyValueInput.step = "1";
    tallyValueInput.value = String(this.rollTallyValue);
    tallyValueInput.addEventListener("input", () => {
      this.rollTallyValue = Number(tallyValueInput.value);
      refreshPool();
    });
    advanced.append(fieldLabel(t("Success / Failure tally", this.language), tallySelect), fieldLabel(t("Tally comparison", this.language), tallyOperatorSelect), fieldLabel(t("Tally threshold", this.language), tallyValueInput));
    const arithmeticSelect = node("select", "drt-select");
    arithmeticSelect.append(option("none", t("No total arithmetic", this.language)), option("multiply", t("Multiply total", this.language)), option("divide", t("Divide total", this.language)));
    arithmeticSelect.value = this.rollArithmeticMode;
    arithmeticSelect.addEventListener("change", () => {
      this.rollArithmeticMode = arithmeticSelect.value;
      refreshPool();
    });
    const arithmeticValueInput = node("input", "drt-input");
    arithmeticValueInput.type = "number";
    arithmeticValueInput.min = "2";
    arithmeticValueInput.max = "99";
    arithmeticValueInput.step = "1";
    arithmeticValueInput.value = String(this.rollArithmeticValue);
    arithmeticValueInput.addEventListener("input", () => {
      this.rollArithmeticValue = Number(arithmeticValueInput.value);
      refreshPool();
    });
    advanced.append(fieldLabel(t("Total arithmetic", this.language), arithmeticSelect), fieldLabel(t("Multiplier / divisor", this.language), arithmeticValueInput));
    const clearPool = button(t("Clear pool", this.language), () => {
      this.rollDicePool = {};
      this.rollTargetDie = "";
      this.rollError = "";
      refreshTargetOptions();
      refreshPool();
      if (sendButton) sendButton.disabled = true;
    }, "drt-button drt-button-small");
    picker.append(pickerLabel, pickerButtons, selectedPool, totalLabel, poolSummary, clearPool);
    card.append(picker, advanced);
    const modifierInput = node("input", "drt-input");
    modifierInput.type = "number";
    modifierInput.step = "1";
    modifierInput.min = "-999";
    modifierInput.max = "999";
    modifierInput.value = String(this.rollModifier);
    modifierInput.addEventListener("input", () => {
      this.rollModifier = modifierInput.value === "" ? 0 : Number(modifierInput.value);
      refreshPool();
    });
    card.append(fieldLabel(t("Modifier", this.language), modifierInput));
    const label = node("input", "drt-input");
    label.type = "text";
    label.maxLength = 40;
    label.value = this.rollLabel;
    label.addEventListener("input", () => {
      this.rollLabel = label.value;
    });
    const visibility = node("select", "drt-select");
    visibility.append(
      option("public", t("Public", this.language)),
      option("private", t("Private (you and GM)", this.language)),
      option("gm-only", t("GM only", this.language))
    );
    visibility.value = this.rollVisibility;
    visibility.addEventListener("change", () => {
      this.rollVisibility = visibility.value;
    });
    card.append(fieldLabel(t("Roll label", this.language), label), fieldLabel(t("Visibility", this.language), visibility));
    sendButton = button(t("Roll dice", this.language), () => {
      if (this.playerRollWaiting) return;
      void (async () => {
        this.playerRollWaiting = true;
        const closeWaiting = showRollWaitingOverlay(
          t("Waiting for the GM\u2026", this.language),
          t("Your roll was sent to the GM. The result will appear automatically. Please do not click again.", this.language)
        );
        this.rollError = "";
        try {
          await this.render();
          const selectedLocalId = this.rollCharacterId || characterIdInput.value;
          const isForgeCharacter = characters.some((character) => character.id === selectedLocalId);
          const publicCharacterId = isForgeCharacter ? await this.options.getCharacterAlias(selectedLocalId) : selectedLocalId;
          let templateIdentity;
          if (isForgeCharacter && api) {
            if (typeof api.readCharacterTemplateIdentity === "function") {
              const identity = await api.readCharacterTemplateIdentity(selectedLocalId);
              if (identity?.templateId) {
                templateIdentity = { templateId: identity.templateId };
                this.rollTemplateId = identity.templateId;
              }
            } else if (this.rollTemplateId) {
              templateIdentity = { templateId: this.rollTemplateId };
            }
          }
          const options = buildOptions();
          await this.options.playerClient.requestDicePoolRollAndWait({
            characterId: publicCharacterId,
            characterName: this.rollCharacterName || characterIdInput.value,
            label: label.value,
            dicePool: this.rollDicePool,
            modifier: this.rollModifier,
            options,
            ...templateIdentity ?? {},
            visibility: visibility.value
          }, (requestId) => this.options.onCustomDicePoolRequest(requestId));
        } catch (error) {
          this.rollError = error instanceof Error ? error.message : String(error);
          this.options.notify?.(this.rollError);
        } finally {
          closeWaiting();
          this.playerRollWaiting = false;
          await this.render();
        }
      })();
    }, "drt-button drt-button-primary");
    refreshTargetOptions();
    syncThresholdInputs();
    sendButton.disabled = getPoolTotal() < 1;
    card.append(sendButton);
    if (this.rollError) card.append(node("p", "drt-error-line", this.rollError));
    refreshPool();
    root.append(card);
  }
  renderTemplateSelection(liveHost = false) {
    const panel = makePanel(
      t(liveHost ? "Manage trusted Templates" : "Choose session Templates", this.language),
      t(liveHost ? "Select the .forgetemplate files trusted by this active session. Apply changes to update the GM catalog. Changing a Template fingerprint or removing a Template revokes affected character and Rest approvals." : "Select only the .forgetemplate files that players may use in this session. Full execution contracts are fetched only for selected Templates.", this.language)
    );
    const selectedCount = this.selectedTemplateIds.size;
    panel.append(node("p", "drt-muted", `${selectedCount}/${MAX_SESSION_TEMPLATE_COUNT} ${t("Templates selected", this.language)}`));
    const actions = node("div", "drt-actions-row");
    const refreshList = button(t("Refresh Template list", this.language), () => {
      void this.loadTemplateChoices(true);
    }, "drt-button drt-button-small");
    refreshList.disabled = liveHost && this.templateSyncLoading;
    const selectAll = button(t("Select all available", this.language), () => {
      const candidates = this.templateChoices.filter((item) => item.valid && !item.duplicateId);
      if (candidates.length > MAX_SESSION_TEMPLATE_COUNT) {
        this.hostError = `There are ${candidates.length} valid Templates. Select them manually; a session supports at most ${MAX_SESSION_TEMPLATE_COUNT}.`;
      } else {
        this.selectedTemplateIds = new Set(candidates.map((item) => item.templateId));
        if (liveHost) this.liveTemplateSelectionDirty = true;
        else void this.persistCampaignTemplateSelection();
        this.hostError = "";
      }
      void this.render();
    }, "drt-button drt-button-small");
    selectAll.disabled = liveHost && this.templateSyncLoading;
    const clear = button(t("Clear selection", this.language), () => {
      this.selectedTemplateIds.clear();
      if (liveHost) this.liveTemplateSelectionDirty = true;
      else void this.persistCampaignTemplateSelection();
      void this.render();
    }, "drt-button drt-button-small");
    clear.disabled = liveHost && this.templateSyncLoading;
    actions.append(refreshList, selectAll, clear);
    if (liveHost) {
      const reset = button(t("Reset to active trusted list", this.language), () => {
        this.selectedTemplateIds = new Set(this.options.hostServer.getTrustedTemplateContracts().map((item) => item.templateId));
        this.liveTemplateSelectionDirty = false;
        void this.render();
      }, "drt-button drt-button-small");
      reset.disabled = this.templateSyncLoading;
      actions.append(reset);
    }
    panel.append(actions);
    if (this.templateChoicesLoading) panel.append(node("p", "drt-muted", t("Loading Template metadata\u2026", this.language)));
    else if (this.templateChoicesError) panel.append(node("p", "drt-error-line", this.templateChoicesError));
    else if (!this.templateChoicesLoaded) panel.append(node("p", "drt-muted", t("Load the Template list to choose which Templates are available in this session.", this.language)));
    else if (this.templateChoices.length === 0) panel.append(node("p", "drt-warning", t("No .forgetemplate files were found in the GM Vault.", this.language)));
    for (const descriptor of this.templateChoices) {
      const row = node("label", "drt-checkbox-field");
      const checkbox = node("input", "drt-checkbox");
      checkbox.type = "checkbox";
      checkbox.checked = this.selectedTemplateIds.has(descriptor.templateId) && descriptor.valid && !descriptor.duplicateId;
      checkbox.disabled = this.templateSyncLoading || (checkbox.checked ? false : !descriptor.valid || descriptor.duplicateId || selectedCount >= MAX_SESSION_TEMPLATE_COUNT);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) this.selectedTemplateIds.add(descriptor.templateId);
        else this.selectedTemplateIds.delete(descriptor.templateId);
        if (liveHost) this.liveTemplateSelectionDirty = true;
        else void this.persistCampaignTemplateSelection();
        void this.render();
      });
      const detail = !descriptor.valid ? `${descriptor.templateName} \xB7 ${t("Invalid or unreadable Template \u2014 unavailable", this.language)}` : descriptor.duplicateId ? `${descriptor.templateName} \xB7 ${descriptor.templateId} \xB7 ${t("Duplicate Template ID \u2014 resolve in the GM Vault", this.language)}` : `${descriptor.templateName} \xB7 ${descriptor.diceFieldCount} ${t("Configured Dice Formulas", this.language)} \xB7 ${descriptor.templateId}`;
      row.append(checkbox, node("span", !descriptor.valid || descriptor.duplicateId ? "drt-error-line" : "", detail));
      panel.append(row);
    }
    if (liveHost) {
      const listedIds = new Set(this.templateChoices.map((item) => item.templateId).filter(Boolean));
      for (const missingId of this.selectedTemplateIds) {
        if (listedIds.has(missingId)) continue;
        const row = node("label", "drt-checkbox-field");
        const checkbox = node("input", "drt-checkbox");
        checkbox.type = "checkbox";
        checkbox.checked = true;
        checkbox.disabled = this.templateSyncLoading;
        checkbox.addEventListener("change", () => {
          if (!checkbox.checked) {
            this.selectedTemplateIds.delete(missingId);
            this.liveTemplateSelectionDirty = true;
            void this.render();
          }
        });
        row.append(checkbox, node("span", "drt-error-line", `${missingId} \xB7 ${t("No longer available in the GM Vault \u2014 uncheck to remove", this.language)}`));
        panel.append(row);
      }
    }
    panel.append(node("p", "drt-muted", t("Duplicate Template IDs cannot be selected. A session can include at most 32 Templates and 2 MB of execution contracts.", this.language)));
    if (liveHost) {
      const apply = button(t(this.templateSyncLoading ? "Applying trusted Template catalog\u2026" : "Apply & refresh trusted Templates", this.language), () => {
        void this.applyTrustedTemplateSelection();
      }, "drt-button drt-button-primary");
      apply.disabled = this.templateSyncLoading || this.selectedTemplateIds.size === 0 || this.selectedTemplateIds.size > MAX_SESSION_TEMPLATE_COUNT;
      panel.append(apply);
    }
    return panel;
  }
  async applyTrustedTemplateSelection() {
    if (this.templateSyncLoading) return;
    if (!this.options.hostServer.getSnapshot().running) {
      this.hostError = t("Start the GM host before refreshing the trusted Template catalog.", this.language);
      await this.render();
      return;
    }
    const selectedTemplateIds = [...this.selectedTemplateIds];
    if (selectedTemplateIds.length === 0 || selectedTemplateIds.length > MAX_SESSION_TEMPLATE_COUNT) {
      this.hostError = t("Select between 1 and 32 Templates before applying the trusted catalog.", this.language);
      await this.render();
      return;
    }
    this.templateSyncLoading = true;
    this.hostError = "";
    this.hostNotice = t("Applying trusted Template catalog\u2026", this.language);
    await this.render();
    try {
      const result = await this.options.syncTrustedTemplates(selectedTemplateIds);
      await this.persistCampaignTemplateSelection();
      this.liveTemplateSelectionDirty = false;
      this.hostNotice = `${t("Trusted Template catalog refreshed.", this.language)} ${t("Added", this.language)}: ${result.added}; ${t("Updated", this.language)}: ${result.updated}; ${t("Removed", this.language)}: ${result.removed}; ${t("Character approvals revoked", this.language)}: ${result.revokedProfiles}; ${t("Rest profiles removed", this.language)}: ${result.removedRestProfiles}.`;
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    } finally {
      this.templateSyncLoading = false;
      await this.render();
    }
  }
  async loadTemplateChoices(force = false) {
    if (this.templateChoicesLoading || this.templateChoicesAttempted && !force) return;
    this.templateChoicesLoading = true;
    this.templateChoicesAttempted = true;
    this.templateChoicesError = "";
    this.hostError = "";
    await this.render();
    try {
      const api = this.options.getForgeApi();
      if (!api) throw new Error(t("Install Statblock Forge 0.6.0 or newer to choose session Templates.", this.language));
      const choices = await listAllTemplateRollContractDescriptors(api);
      const validIds = new Set(choices.filter((item) => item.valid && !item.duplicateId).map((item) => item.templateId));
      this.templateChoices = choices;
      this.selectedTemplateIds = new Set([...this.selectedTemplateIds].filter((id) => validIds.has(id)));
      const activeCampaignId = this.options.getActiveCampaignId();
      const activeCampaign = this.options.getCampaigns().find((item) => item.id === activeCampaignId);
      if (activeCampaign && activeCampaign.templateIds.some((id) => !validIds.has(id))) {
        await this.options.saveCampaign({ ...activeCampaign, templateIds: activeCampaign.templateIds.filter((id) => validIds.has(id)) });
      }
      this.templateChoicesLoaded = true;
    } catch (error) {
      this.templateChoicesError = error instanceof Error ? error.message : String(error);
      this.hostError = this.templateChoicesError;
    } finally {
      this.templateChoicesLoading = false;
      await this.render();
    }
  }
  async startHost() {
    this.hostError = "";
    this.hostNotice = "";
    try {
      const port = Number(this.hostPort);
      const selectedTemplateIds = [...this.selectedTemplateIds];
      if (selectedTemplateIds.length === 0) throw new Error(t("Choose at least one Template before starting the session.", this.language));
      if (selectedTemplateIds.length > MAX_SESSION_TEMPLATE_COUNT) throw new Error(`Choose no more than ${MAX_SESSION_TEMPLATE_COUNT} Templates.`);
      const relay = this.relayEnabled ? { relayUrl: this.relayUrl, roomId: this.relayRoomId.trim(), agentToken: this.relayAgentToken.trim(), playerToken: this.relayPlayerToken.trim() } : void 0;
      if (relay && (!relay.relayUrl || !relay.roomId || !relay.agentToken || !relay.playerToken)) throw new Error(t("Complete all relay fields or disable the remote relay option.", this.language));
      const online = this.supabaseOnlineEnabled ? { enabled: true, gmDisplayName: this.gmDisplayName.trim() } : void 0;
      if (online && !this.options.isSupabaseConfigured()) throw new Error(t("Configure Supabase in plugin Settings before starting an online session.", this.language));
      if (online && !online.gmDisplayName) throw new Error(t("Enter a GM display name.", this.language));
      const campaignId = this.options.getActiveCampaignId();
      if (campaignId) await this.persistCampaignTemplateSelection();
      await this.options.startHost(online ? 0 : port, online ? false : this.persistHostIdentity, online ? "" : this.hostIdentityPassphrase, selectedTemplateIds, relay, online, campaignId);
      this.hostIdentityPassphrase = "";
      this.hostIdentityPassphraseConfirm = "";
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async rotateHostIdentity() {
    this.hostError = "";
    this.hostNotice = "";
    try {
      const fingerprint = await this.options.rotateHostTlsIdentity(this.hostIdentityPassphrase);
      this.hostNoticeFingerprint = fingerprint;
      this.hostNotice = t("Host identity rotated. Start the host and share this new fingerprint with players through a separate trusted channel.", this.language);
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async stopHost() {
    this.hostError = "";
    try {
      await this.options.stopHost();
    } catch (error) {
      this.hostError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async connectToHost() {
    this.joinError = "";
    this.joinBusy = true;
    await this.render();
    try {
      if (!this.joinViaRelay && !this.joinViaSupabase && this.rememberConnection && this.resumePassphrase.trim().length < 12) {
        throw new Error(t("Use a local unlock passphrase with at least 12 characters.", this.language));
      }
      if (this.joinViaSupabase) {
        if (!this.supabaseInviteText.trim()) throw new Error(t("Paste the full invitation provided by the GM.", this.language));
        if (!this.joinName.trim()) throw new Error(t("Enter your display name.", this.language));
        this.options.setResumeCredentialProtection(false, "");
        await this.options.connectViaSupabase(this.supabaseInviteText, this.joinName);
      } else if (this.joinViaRelay) {
        this.options.setResumeCredentialProtection(false, "");
        await this.options.connectViaRelay({
          relayUrl: this.playerRelayUrl,
          roomId: this.playerRelayRoomId.trim(),
          playerToken: this.playerRelayToken.trim(),
          hostPort: Number(this.playerRelayHostPort),
          hostFingerprint: this.joinFingerprint.trim(),
          sessionCode: this.joinCode,
          displayName: this.joinName
        });
      } else {
        this.options.setResumeCredentialProtection(this.rememberConnection, this.rememberConnection ? this.resumePassphrase : "");
        await this.options.playerClient.connect({ hostUrl: this.joinAddress, sessionCode: this.joinCode, displayName: this.joinName, certificateFingerprint: this.joinFingerprint });
        this.options.clearRelayPlayerConnection();
      }
    } catch (error) {
      this.joinError = error instanceof Error ? error.message : String(error);
    } finally {
      this.joinBusy = false;
    }
    await this.render();
  }
  async reconnectToHost() {
    this.joinError = "";
    const current = this.options.playerClient.getSnapshot();
    if (!current.hostUrl || !current.resumeToken) {
      this.joinError = t("No reconnection token is available.", this.language);
      await this.render();
      return;
    }
    try {
      if (this.joinViaSupabase) {
        if (!this.supabaseInviteText.trim()) throw new Error(t("Paste the full invitation provided by the GM.", this.language));
        await this.options.resumeViaSupabase(this.supabaseInviteText, current.resumeToken, this.joinName || "Player");
      } else if (this.joinViaRelay) {
        this.options.setResumeCredentialProtection(false, "");
        await this.options.resumeViaRelay({
          relayUrl: this.playerRelayUrl,
          roomId: this.playerRelayRoomId.trim(),
          playerToken: this.playerRelayToken.trim(),
          hostPort: Number(this.playerRelayHostPort),
          hostFingerprint: this.joinFingerprint.trim() || current.certificateFingerprint || "",
          resumeToken: current.resumeToken
        });
      } else {
        if (this.rememberConnection && this.resumePassphrase.trim().length >= 12) this.options.setResumeCredentialProtection(true, this.resumePassphrase);
        await this.options.playerClient.resume(current.hostUrl, current.resumeToken, (this.joinFingerprint.trim() || current.certificateFingerprint) ?? void 0);
        this.options.clearRelayPlayerConnection();
      }
    } catch (error) {
      this.joinError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async resumeSavedConnection() {
    this.joinError = "";
    try {
      if (this.savedCredentialPassphrase.trim().length < 12) throw new Error(t("Use a local unlock passphrase with at least 12 characters.", this.language));
      await this.options.resumeSavedConnection(
        this.savedCredentialPassphrase,
        this.savedResumeHostUrl.trim() || void 0,
        this.savedResumeFingerprint.trim() || void 0
      );
      this.resumePassphrase = this.savedCredentialPassphrase;
      this.rememberConnection = true;
      this.savedCredentialPassphrase = "";
    } catch (error) {
      this.joinError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async forgetSavedConnection() {
    try {
      await this.options.clearSavedResumeCredential();
      this.joinError = "";
    } catch (error) {
      this.joinError = error instanceof Error ? error.message : String(error);
    }
    await this.render();
  }
  async copyText(value) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      this.hostError = t("Could not access the clipboard.", this.language);
      await this.render();
    }
  }
  async persistCampaignTemplateSelection() {
    const campaignId = this.options.getActiveCampaignId();
    if (!campaignId) return;
    const campaign = this.options.getCampaigns().find((item) => item.id === campaignId);
    if (!campaign) return;
    await this.options.saveCampaign({ ...campaign, templateIds: [...this.selectedTemplateIds] });
  }
  renderCampaigns(root) {
    const snapshot = this.options.hostServer.getSnapshot();
    if (!this.templateChoicesAttempted && !this.templateChoicesLoading) void this.loadTemplateChoices();
    const campaigns = this.options.getCampaigns();
    const activeId = this.options.getActiveCampaignId();
    const create = makePanel(t("Create a campaign", this.language), t("Campaigns keep their own player roster, preselected Templates and separate dice log on the GM computer.", this.language));
    const nameInput = node("input", "drt-input");
    nameInput.type = "text";
    nameInput.maxLength = 80;
    nameInput.value = this.newCampaignName;
    nameInput.placeholder = t("Campaign name", this.language);
    nameInput.addEventListener("input", () => {
      this.newCampaignName = nameInput.value;
    });
    create.append(fieldLabel(t("Campaign name", this.language), nameInput));
    create.append(button(t("Create campaign", this.language), () => {
      void (async () => {
        try {
          const campaign2 = await this.options.createCampaign(this.newCampaignName);
          this.newCampaignName = "";
          this.selectedTemplateIds.clear();
          this.appliedCampaignTemplateId = campaign2.id;
          this.hostError = "";
          await this.options.setActiveCampaignId(campaign2.id);
        } catch (error) {
          this.hostError = error instanceof Error ? error.message : String(error);
        }
        await this.render();
      })();
    }, "drt-button drt-button-primary"), "drt-actions-row");
    root.append(create);
    const list = makePanel(t("Campaign library", this.language));
    if (campaigns.length === 0) list.append(node("p", "drt-muted", t("No campaigns have been created yet.", this.language)));
    for (const campaign2 of campaigns) {
      const row = node("div", "drt-campaign-row");
      const summary = node("div", "drt-campaign-summary");
      summary.append(node("strong", "", campaign2.name));
      summary.append(node("span", "drt-muted", `${campaign2.players.length} ${t("players", this.language)} \xB7 ${campaign2.templateIds.length} ${t("Templates", this.language)} \xB7 ${campaign2.diceLog.length} ${t("rolls", this.language)}`));
      row.append(summary);
      const choose = button(activeId === campaign2.id ? t("Selected campaign", this.language) : t("Select campaign", this.language), () => {
        if (snapshot.running && activeId !== campaign2.id) {
          this.hostError = t("Stop the current host before switching campaigns.", this.language);
          void this.render();
          return;
        }
        void (async () => {
          await this.options.setActiveCampaignId(campaign2.id);
          this.appliedCampaignTemplateId = campaign2.id;
          this.selectedTemplateIds = new Set(campaign2.templateIds);
          this.hostError = "";
          await this.render();
        })();
      }, `drt-button drt-button-small${activeId === campaign2.id ? " is-active" : ""}`);
      choose.disabled = snapshot.running && activeId !== campaign2.id;
      row.append(choose);
      list.append(row);
    }
    root.append(list);
    const campaign = campaigns.find((item) => item.id === activeId);
    if (!campaign) return;
    const details = makePanel(`${t("Campaign settings", this.language)} \xB7 ${campaign.name}`, t("Choose the Templates enabled when hosting this campaign and maintain its player roster.", this.language));
    const useButton = button(t("Use campaign for next session", this.language), () => {
      void (async () => {
        if (snapshot.running) {
          this.hostError = t("Stop the current host before changing the campaign for a new session.", this.language);
          await this.render();
          return;
        }
        await this.options.setActiveCampaignId(campaign.id);
        this.selectedTemplateIds = new Set(campaign.templateIds);
        this.appliedCampaignTemplateId = campaign.id;
        this.activeTab = "session";
        this.sessionMode = "host";
        await this.render();
      })();
    }, "drt-button drt-button-primary drt-campaign-use-next");
    useButton.disabled = snapshot.running;
    details.append(useButton);
    const selectedTemplates = node("div", "drt-campaign-template-list");
    if (this.templateChoicesLoading) selectedTemplates.append(node("p", "drt-muted", t("Loading Template metadata\u2026", this.language)));
    else if (this.templateChoicesError) selectedTemplates.append(node("p", "drt-error-line", this.templateChoicesError));
    else if (!this.templateChoicesLoaded) selectedTemplates.append(node("p", "drt-muted", t("Load the Template list to configure this campaign.", this.language)));
    else {
      for (const descriptor of this.templateChoices) {
        const label = node("label", "drt-checkbox-field");
        const check = node("input", "drt-checkbox");
        check.type = "checkbox";
        check.checked = campaign.templateIds.includes(descriptor.templateId);
        check.disabled = !descriptor.valid || descriptor.duplicateId || snapshot.running;
        check.addEventListener("change", () => {
          void (async () => {
            const nextIds = new Set(campaign.templateIds);
            if (check.checked) nextIds.add(descriptor.templateId);
            else nextIds.delete(descriptor.templateId);
            const next = { ...campaign, templateIds: [...nextIds] };
            await this.options.saveCampaign(next);
            this.selectedTemplateIds = new Set(next.templateIds);
            this.appliedCampaignTemplateId = campaign.id;
            await this.render();
          })();
        });
        const text = !descriptor.valid || descriptor.duplicateId ? `${descriptor.templateName} \xB7 ${t("Unavailable", this.language)}` : `${descriptor.templateName} \xB7 ${descriptor.templateId}`;
        label.append(check, node("span", "", text));
        selectedTemplates.append(label);
      }
    }
    details.append(node("h4", "drt-subtitle", t("Preconfigured Templates", this.language)), selectedTemplates);
    details.append(node("h4", "drt-subtitle", t("Campaign players", this.language)));
    const playerList = node("div", "drt-campaign-player-list");
    if (campaign.players.length === 0) playerList.append(node("p", "drt-muted", t("No players have been added to this campaign yet.", this.language)));
    for (const player of campaign.players) {
      const line = node("div", "drt-campaign-row");
      line.append(node("span", "", player.displayName));
      if (player.playerId) line.append(node("span", "drt-muted", t("Linked to a session player", this.language)));
      line.append(button(t(player.returnCodeHash ? "Regenerate campaign entry code" : "Generate campaign entry code", this.language), () => {
        void (async () => {
          try {
            const code = await this.options.issueCampaignReturnCode(campaign.id, player.id);
            this.issuedCampaignReturnCodes.set(player.id, code);
            this.hostError = "";
          } catch (error) {
            this.hostError = error instanceof Error ? error.message : String(error);
          }
          await this.render();
        })();
      }, "drt-button drt-button-small"));
      const issuedCode = this.issuedCampaignReturnCodes.get(player.id);
      if (issuedCode) {
        const codeWrap = node("div", "drt-campaign-return-code");
        const codeText = node("textarea", "drt-input");
        codeText.rows = 3;
        codeText.readOnly = true;
        codeText.value = issuedCode;
        codeWrap.append(codeText);
        codeWrap.append(button(t("Copy campaign entry code", this.language), () => {
          void this.copyText(issuedCode);
        }, "drt-button drt-button-small"));
        codeWrap.append(node("p", "drt-muted", t("Generate a fresh code for each hosted session. The code restores this roster entry and replaces the normal invitation and manual approval.", this.language)));
        line.append(codeWrap);
      }
      line.append(button(t("Remove", this.language), () => {
        void this.options.removeCampaignPlayer(campaign.id, player.id).then(() => this.render());
      }, "drt-button drt-button-small drt-button-danger"));
      playerList.append(line);
    }
    details.append(playerList);
    const addPlayerInput = node("input", "drt-input");
    addPlayerInput.type = "text";
    addPlayerInput.maxLength = 64;
    addPlayerInput.value = this.newCampaignPlayerName;
    addPlayerInput.placeholder = t("Player display name", this.language);
    addPlayerInput.addEventListener("input", () => {
      this.newCampaignPlayerName = addPlayerInput.value;
    });
    details.append(fieldLabel(t("Add player", this.language), addPlayerInput));
    details.append(button(t("Add player to campaign", this.language), () => {
      void (async () => {
        const displayName = this.newCampaignPlayerName.trim();
        if (!displayName) return;
        await this.options.addCampaignPlayer(campaign.id, { id: (0, import_node_crypto5.randomUUID)(), displayName, addedAt: Date.now() });
        this.newCampaignPlayerName = "";
        await this.render();
      })();
    }, "drt-button"));
    const addConnected = button(t("Add connected session players", this.language), () => {
      void (async () => {
        for (const player of snapshot.players) {
          await this.options.addCampaignPlayer(campaign.id, { id: (0, import_node_crypto5.randomUUID)(), playerId: player.playerId, displayName: player.displayName, addedAt: Date.now() });
        }
        await this.render();
      })();
    }, "drt-button drt-button-small");
    addConnected.disabled = snapshot.players.length === 0;
    details.append(addConnected, infoDisclosure(t("Campaign entry codes identify returning players and authorize their admission; ordinary session invitations still require GM approval.", this.language), "warning"));
    if (this.hostError) details.append(node("p", "drt-error-line", this.hostError));
    const footer = node("div", "drt-actions-row");
    footer.append(button(t("Delete campaign", this.language), () => {
      void (async () => {
        if (snapshot.running) {
          this.hostError = t("Stop the current host before deleting a campaign.", this.language);
          await this.render();
          return;
        }
        const confirmationMessage = t("Delete campaign confirmation", this.language).replace("{campaign}", campaign.name);
        const confirmed = typeof window === "undefined" || window.confirm(confirmationMessage);
        if (!confirmed) return;
        await this.options.deleteCampaign(campaign.id);
        this.selectedTemplateIds.clear();
        this.appliedCampaignTemplateId = null;
        await this.render();
      })();
    }, "drt-button drt-button-danger"));
    details.append(footer);
    root.append(details);
  }
  renderLog(root) {
    const hostSnapshot = this.options.hostServer.getSnapshot();
    const hostIsRunning = hostSnapshot.running;
    const activeCampaign = this.options.getCampaigns().find((item) => item.id === this.options.getActiveCampaignId()) ?? null;
    const hostEntries = this.options.hostServer.getRollLog();
    const sessionEntries = hostIsRunning || hostEntries.length > 0 ? hostEntries : this.options.playerClient.getRollLog();
    const entries = activeCampaign && (hostIsRunning || this.sessionMode === "host") ? activeCampaign.diceLog : sessionEntries;
    const restEntries = activeCampaign && (hostIsRunning || this.sessionMode === "host") ? [] : hostIsRunning || this.options.hostServer.getRestLog().length > 0 ? this.options.hostServer.getRestLog() : this.options.playerClient.getRestLog();
    const description = activeCampaign && (hostIsRunning || this.sessionMode === "host") ? `${t("Campaign log", this.language)} \xB7 ${activeCampaign.name}` : hostIsRunning ? t("Host view: includes public, private and GM-only rolls, plus committed Rest events.", this.language) : t("Player view: includes public rolls, your own private rolls and shared Rest events.", this.language);
    const card = makePanel(t("Roll Log", this.language), description);
    const timeline = [
      ...entries.map((entry) => ({ createdAt: entry.createdAt, playerId: entry.playerId, playerName: entry.playerName, kind: "roll", value: entry })),
      ...restEntries.map((entry) => ({ createdAt: entry.createdAt, playerId: entry.playerId, playerName: entry.playerName, kind: "rest", value: entry }))
    ];
    const filters = node("div", "drt-roll-log-filters");
    const participants = getRollLogParticipants(timeline, t("GM", this.language));
    const actorFilterAvailable = this.rollLogActorFilter === "all" || this.rollLogActorFilter === "gm" || participants.some((participant) => this.rollLogActorFilter === `player:${participant.playerId}`);
    if (!actorFilterAvailable) this.rollLogActorFilter = "all";
    const actorSelect = node("select", "drt-select");
    actorSelect.append(option("all", t("All participants", this.language)));
    for (const participant of participants) {
      actorSelect.append(option(participant.playerId === "gm" ? "gm" : `player:${participant.playerId}`, participant.playerName));
    }
    actorSelect.value = this.rollLogActorFilter;
    actorSelect.addEventListener("change", () => {
      this.rollLogActorFilter = actorSelect.value;
      void this.render();
    });
    const sortSelect = node("select", "drt-select");
    sortSelect.append(
      option("newest", t("Newest first", this.language)),
      option("oldest", t("Oldest first", this.language))
    );
    sortSelect.value = this.rollLogSortOrder;
    sortSelect.addEventListener("change", () => {
      this.rollLogSortOrder = sortSelect.value;
      void this.render();
    });
    filters.append(
      fieldLabel(t("Participant", this.language), actorSelect),
      fieldLabel(t("Sort by time", this.language), sortSelect)
    );
    card.append(filters);
    if (timeline.length === 0) card.append(node("p", "drt-muted", activeCampaign ? t("No rolls have been recorded for this campaign yet.", this.language) : t("No rolls or Rest events have been recorded in this session yet.", this.language)));
    const visibleTimeline = filterAndSortRollLog(timeline, this.rollLogActorFilter, this.rollLogSortOrder);
    if (timeline.length > 0 && visibleTimeline.length === 0) {
      card.append(node("p", "drt-muted", t("No log entries match these filters.", this.language)));
    }
    for (const item of visibleTimeline) {
      if (item.kind === "roll") card.append(this.renderRollEntry(item.value));
      else card.append(this.renderRestLogEntry(item.value));
    }
    root.append(card);
  }
  renderRollEntry(entry) {
    const item = node("article", "drt-roll-entry");
    const heading = node("div", "drt-roll-entry-heading");
    const identity = node("div", "drt-roll-entry-identity");
    const primaryText = getRollLogPrimaryText(entry);
    identity.append(node("strong", "", primaryText.kind === "label" ? `${entry.characterName} \xB7 ${primaryText.text}` : entry.characterName));
    identity.append(node("span", "drt-muted", `${entry.playerName} \xB7 ${new Date(entry.createdAt).toLocaleTimeString()}`));
    const total = node("strong", "drt-roll-total", String(entry.result.total));
    heading.append(identity, total);
    item.append(heading);
    const formulaDisclosure = node("details", "drt-roll-formula-disclosure");
    formulaDisclosure.append(
      node("summary", "", t("Show formula", this.language)),
      node("code", "drt-roll-formula", entry.formula)
    );
    item.append(formulaDisclosure);
    const details = entry.result.rolls.map((die) => {
      const flags = [die.rerolled ? "rerolled" : "", die.exploded ? "exploded" : "", die.dropped ? "dropped" : "", die.success ? "success" : "", die.failure ? "failure" : ""].filter(Boolean);
      return `${die.die}: ${die.value}${die.label ? ` [${die.label}]` : ""}${flags.length ? ` (${flags.join(", ")})` : ""}`;
    }).join(" \xB7 ");
    if (details) item.append(node("p", "drt-roll-dice", details));
    const meta = node("div", "drt-roll-entry-meta");
    const visibility = entry.visibility === "gm-only" ? "GM only" : entry.visibility === "private" ? "Private" : "Public";
    meta.append(node("span", "drt-roll-visibility", visibility));
    if (entry.result.modifiers !== 0) meta.append(node("span", "drt-muted", `Modifiers: ${entry.result.modifiers >= 0 ? "+" : ""}${entry.result.modifiers}`));
    item.append(meta);
    return item;
  }
  renderRestLogEntry(entry) {
    const item = node("article", "drt-roll-entry drt-rest-log-entry");
    const heading = node("div", "drt-roll-entry-heading");
    const identity = node("div", "drt-roll-entry-identity");
    identity.append(node("strong", "", `${entry.characterName} \xB7 ${entry.buttonName}`));
    identity.append(node("span", "drt-muted", `${entry.playerName} \xB7 ${new Date(entry.createdAt).toLocaleTimeString()}`));
    heading.append(identity, node("strong", "drt-rest-log-label", t("Rest", this.language)));
    item.append(heading);
    const changes = [];
    entry.calculation.resourceChanges.forEach((change) => changes.push(`${change.label}: ${change.from} \u2192 ${change.to}/${change.max}`));
    entry.calculation.counterChanges.forEach((change) => changes.push(`${change.label}: ${change.from} \u2192 ${change.to}`));
    if (changes.length > 0) {
      const list = node("ul", "drt-change-list");
      changes.forEach((change) => list.append(node("li", "", change)));
      item.append(list);
    } else item.append(node("p", "drt-muted", t("No tracked Resource or Counter values changed.", this.language)));
    entry.calculation.formulaRolls.forEach((roll) => item.append(node("code", "drt-roll-formula", `${roll.label}: ${roll.formula} = ${roll.total}`)));
    if (entry.forOthers) {
      item.append(node("p", "drt-muted", `${t("For Others", this.language)}: ${entry.forOthers.actionNames.join(", ")} \u2192 ${entry.forOthers.targetCharacterName}`));
      const targetChanges = [];
      entry.forOthers.calculation.resourceChanges.forEach((change) => targetChanges.push(`${change.label}: ${change.from} \u2192 ${change.to}/${change.max}`));
      entry.forOthers.calculation.counterChanges.forEach((change) => targetChanges.push(`${change.label}: ${change.from} \u2192 ${change.to}`));
      if (targetChanges.length > 0) {
        const list = node("ul", "drt-change-list");
        targetChanges.forEach((change) => list.append(node("li", "", `${entry.forOthers.targetCharacterName} \u2014 ${change}`)));
        item.append(list);
      }
      entry.forOthers.calculation.formulaRolls.forEach((roll) => item.append(node("code", "drt-roll-formula", `${entry.forOthers.targetCharacterName} \xB7 ${roll.label}: ${roll.formula} = ${roll.total}`)));
    }
    return item;
  }
  async renderRest(root) {
    const api = this.options.getForgeApi();
    if (!api) {
      const unavailable = makePanel(t("Statblock Forge connection", this.language));
      unavailable.append(
        node("p", "drt-warning", t("The installed Statblock Forge version does not expose the Dice Roll Together integration API yet.", this.language)),
        node("p", "drt-muted", `${t("Required plugin ID", this.language)}: ${STATBLOCK_FORGE_PLUGIN_ID}`),
        node("p", "drt-muted", `${t("Required API", this.language)}: ${STATBLOCK_FORGE_API_NAME} v2`),
        node("p", "drt-muted", t("The Rest interface is ready for the versioned API contract, but it will not read or change character files until Forge exposes that API.", this.language))
      );
      root.append(unavailable);
      return;
    }
    const service = new RestWorkspaceService(api);
    const loading = node("p", "drt-muted", t("Loading characters from Statblock Forge\u2026", this.language));
    root.append(loading);
    let characters;
    try {
      characters = await service.listCharacters();
      this.restCharacterSourcePathsComplete = characters.every((character) => Boolean(character.sourcePath));
      this.restCharacterSourcePaths = new Set(characters.map((character) => character.sourcePath?.replace(/\\/g, "/").replace(/^\/+/, "").toLocaleLowerCase()).filter((path) => Boolean(path)));
    } catch (error) {
      root.empty();
      root.append(this.errorPanel(error));
      return;
    }
    root.empty();
    if (characters.length === 0) {
      root.append(makePanel(t("No Forge statblocks found", this.language), t("Create or open a Statblock Forge character, then return here to perform a Rest.", this.language)));
      return;
    }
    const connection = this.options.playerClient.getSnapshot();
    const isConnectedPlayer = connection.state === "connected" && connection.role === "player";
    let eligibleCharacters = characters;
    let charactersAwaitingApproval = [];
    const aliasesByLocalId = /* @__PURE__ */ new Map();
    const verifiedAliases = /* @__PURE__ */ new Set();
    const restApprovedAliases = /* @__PURE__ */ new Set();
    if (isConnectedPlayer) {
      for (const profile of this.options.playerClient.getVerifiedCharacterProfiles()) verifiedAliases.add(profile.characterId);
      for (const characterId of this.options.playerClient.getApprovedRestCharacterIds()) restApprovedAliases.add(characterId);
      for (const character of characters) {
        try {
          aliasesByLocalId.set(character.id, await this.options.getCharacterAlias(character.id));
        } catch {
        }
      }
      eligibleCharacters = characters.filter((character) => {
        const alias = aliasesByLocalId.get(character.id);
        return Boolean(alias && verifiedAliases.has(alias) && restApprovedAliases.has(alias));
      });
      charactersAwaitingApproval = characters.filter((character) => !eligibleCharacters.some((eligible) => eligible.id === character.id));
    }
    const appendApprovalRequests = () => {
      if (!isConnectedPlayer || charactersAwaitingApproval.length === 0) return;
      const approvals = makePanel(
        t("Characters awaiting GM approval", this.language),
        t("Only characters with both a GM-approved character sheet and a GM-approved Rest state appear in the Rest selector. Submit the character sheet first, then request approval for its Resources, Counters and Rest references.", this.language)
      );
      for (const character of charactersAwaitingApproval) {
        const row = node("div", "drt-profile-proposal");
        const status = node("span", "drt-muted", "");
        const alias = aliasesByLocalId.get(character.id);
        const hasSheetApproval = Boolean(alias && verifiedAliases.has(alias));
        const hasRestApproval = Boolean(alias && restApprovedAliases.has(alias));
        row.append(node("strong", "", character.name));
        if (!hasSheetApproval) {
          const submission = this.characterProfileSubmissions.get(character.id);
          if (submission) {
            status.textContent = submission.message;
            status.className = submission.state === "error" ? "drt-error-line" : submission.state === "pending" ? "drt-success-line" : "drt-muted";
          }
          const submitSheet = button(t("Submit character sheet for GM approval", this.language), () => {
            if (this.characterProfileSubmissions.get(character.id)?.state === "preparing" || this.characterProfileSubmissions.get(character.id)?.state === "pending") return;
            this.characterProfileSubmissions.set(character.id, { state: "preparing", message: t("Preparing approval request\u2026", this.language) });
            submitSheet.disabled = true;
            status.textContent = t("Preparing approval request\u2026", this.language);
            void (async () => {
              try {
                const api2 = this.options.getForgeApi();
                if (!api2) throw new Error(t("Connect Statblock Forge 0.6.0 or newer to submit a character profile.", this.language));
                const characterAlias = alias ?? await this.options.getCharacterAlias(character.id);
                const challenge = await this.options.playerClient.requestCharacterVerificationChallenge();
                const proposal = await createCharacterVerificationProposal(api2, character.id, characterAlias, challenge);
                await this.options.playerClient.proposeCharacterProfileAndWait(proposal);
                this.characterProfileSubmissions.set(character.id, { state: "pending", characterAlias, message: t("Character sheet submitted; waiting for GM approval.", this.language) });
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.characterProfileSubmissions.set(character.id, { state: "error", message });
              }
              await this.render();
            })();
          }, "drt-button drt-button-small");
          submitSheet.disabled = submission?.state === "preparing" || submission?.state === "pending";
          row.append(submitSheet, status);
        } else if (!hasRestApproval) {
          const requestRest = button(t("Request GM Rest approval", this.language), () => {
            void (async () => {
              requestRest.disabled = true;
              status.textContent = t("Preparing approval request\u2026", this.language);
              try {
                const profile = await service.createRemoteProfile(character.id, character.name);
                const characterAlias = alias ?? await this.options.getCharacterAlias(character.id);
                await this.options.playerClient.syncRestProfile(profile, characterAlias);
                status.textContent = t("Submitted to GM; waiting for Rest approval.", this.language);
              } catch (error) {
                const code = error && typeof error === "object" && "code" in error ? String(error.code ?? "") : "";
                if (code === "rest-state-approval-required") {
                  status.textContent = t("Submitted to GM; waiting for Rest approval.", this.language);
                  requestRest.disabled = true;
                } else {
                  status.textContent = error instanceof Error ? error.message : String(error);
                  requestRest.disabled = false;
                }
              }
            })();
          }, "drt-button drt-button-small");
          row.append(requestRest, status);
        } else {
          row.append(node("span", "drt-muted", t("This character is not available in the current Rest approval list. Refresh its Rest approval.", this.language)));
          const refreshRest = button(t("Request GM Rest approval", this.language), () => {
            void (async () => {
              refreshRest.disabled = true;
              try {
                const profile = await service.createRemoteProfile(character.id, character.name);
                await this.options.playerClient.syncRestProfile(profile, alias);
                status.textContent = t("Submitted to GM; waiting for Rest approval.", this.language);
              } catch (error) {
                status.textContent = error instanceof Error ? error.message : String(error);
                refreshRest.disabled = false;
              }
            })();
          }, "drt-button drt-button-small");
          row.append(refreshRest, status);
        }
        approvals.append(row);
      }
      root.append(approvals);
    };
    if (eligibleCharacters.length === 0) {
      root.append(makePanel(t("No GM-approved characters are available for Rest yet.", this.language), t("A character needs both a GM-approved Template/Fields profile and an approved Rest state for its current Resources, Counters and Rest references before it can be selected.", this.language)));
      appendApprovalRequests();
      return;
    }
    const select = node("select", "drt-select");
    eligibleCharacters.forEach((character) => select.append(option(character.id, character.name)));
    if (this.restSelectedCharacterId && eligibleCharacters.some((character) => character.id === this.restSelectedCharacterId)) select.value = this.restSelectedCharacterId;
    else {
      this.restSelectedCharacterId = eligibleCharacters[0].id;
      select.value = this.restSelectedCharacterId;
    }
    const selectorPanel = makePanel(t("Rest character", this.language), t("Choose which GM-approved local character will receive the Rest changes.", this.language));
    selectorPanel.append(fieldLabel(t("Character", this.language), select));
    root.append(selectorPanel);
    const restMount = node("div", "drt-rest-mount");
    root.append(restMount);
    let loadSequence = 0;
    const loadSelected = async () => {
      const sequence2 = ++loadSequence;
      restMount.empty();
      restMount.append(node("p", "drt-muted", t("Loading Rest options\u2026", this.language)));
      try {
        const loaded = await service.loadCharacter(select.value);
        if (sequence2 !== loadSequence) return;
        restMount.empty();
        this.renderCharacterRest(restMount, service, eligibleCharacters, select.value, loaded.buttons, loaded.issues);
      } catch (error) {
        if (sequence2 !== loadSequence) return;
        restMount.empty();
        restMount.append(this.errorPanel(error));
      }
    };
    select.addEventListener("change", () => {
      this.restSelectedCharacterId = select.value;
      void loadSelected();
    });
    await loadSelected();
    appendApprovalRequests();
  }
  renderCharacterRest(root, service, characters, characterId, buttons, issues) {
    if (issues.length > 0) {
      const card = makePanel(t("Invalid Rest configuration", this.language), t("The Forge Template has unsupported or invalid Rest definitions. No changes can be made.", this.language));
      issues.forEach((issue) => card.append(node("p", "drt-error-line", `${issue.path}: ${issue.message}`)));
      root.append(card);
      return;
    }
    if (buttons.length === 0) {
      root.append(makePanel(t("No Rest buttons configured", this.language), t("This character Template does not define any Rest buttons.", this.language)));
      return;
    }
    const character = characters.find((item) => item.id === characterId);
    const definitionSignature = JSON.stringify(buttons);
    const state = getOrCreateRestDraft(
      this.restDraftsByCharacter,
      characterId,
      definitionSignature,
      buttons.map((item) => item.id),
      () => ({
        buttonId: buttons[0].id,
        picks: [],
        spends: {},
        reviewing: false,
        busy: false,
        definitionSignature,
        forOthersTargets: [],
        forOthersTargetsLoaded: false,
        forOthersTargetsLoading: false
      })
    );
    const loadForOthersTargets = async () => {
      const connection = this.options.playerClient.getSnapshot();
      if (connection.state !== "connected" || connection.role !== "player") return;
      if (state.forOthersTargetsLoading) return;
      state.forOthersTargetsLoading = true;
      state.forOthersTargetsError = void 0;
      draw();
      try {
        const sourceAlias = await this.options.getCharacterAlias(characterId);
        state.forOthersTargets = await this.options.playerClient.requestForOthersTargets(sourceAlias);
        state.forOthersTargetsLoaded = true;
      } catch (error) {
        state.forOthersTargetsError = error instanceof Error ? error.message : String(error);
      } finally {
        state.forOthersTargetsLoading = false;
        draw();
      }
    };
    const draw = () => {
      root.empty();
      const restSelect = node("select", "drt-select");
      buttons.forEach((restButton) => restSelect.append(option(restButton.id, restButton.name)));
      restSelect.value = state.buttonId;
      restSelect.disabled = state.busy || Boolean(state.result);
      restSelect.addEventListener("change", () => {
        if (!buttons.some((item) => item.id === restSelect.value)) return;
        state.buttonId = restSelect.value;
        state.picks = [];
        state.spends = {};
        state.reviewing = false;
        state.result = void 0;
        state.idempotencyKey = void 0;
        state.networkProfileSynced = false;
        state.networkCharacterId = void 0;
        state.networkExpectedRevision = void 0;
        state.forOthersTargets = [];
        state.forOthersTargetsLoaded = false;
        state.forOthersTargetsError = void 0;
        draw();
      });
      const choosePanel = makePanel(t("Choose a Rest", this.language), t("The available options come directly from this character\u2019s Forge Template.", this.language));
      choosePanel.append(fieldLabel(t("Rest type", this.language), restSelect));
      if (character) choosePanel.append(node("p", "drt-muted", `${t("Character", this.language)}: ${character.name}`));
      root.append(choosePanel);
      const networkState = this.options.playerClient.getSnapshot();
      const connectionIndicator = node("div", "drt-inline-status", networkState.state === "connected" && networkState.role === "player" ? t("Online Rest \xB7 GM authority active", this.language) : networkState.state === "connecting" || networkState.state === "pending" ? t("Connection pending \xB7 local draft preserved", this.language) : t("Offline Rest \xB7 local mode", this.language));
      connectionIndicator.dataset.drtLive = "rest-connection";
      root.append(connectionIndicator);
      if (networkState.state === "connected" && networkState.role === "player") {
        root.append(node("p", "drt-warning", t("Network Rest: the GM host calculates against its approved Rest ledger. Only Rest-related Fields are shared. For Others recipients require GM permission; this alpha records the selected target but does not update the target sheet.", this.language)));
      }
      const buttonDefinition = buttons.find((item) => item.id === state.buttonId);
      const choices = buttonDefinition.choices ?? [];
      if (!state.reviewing && !state.result) {
        this.renderDirectRules(root, buttonDefinition);
        for (const choice of choices) this.renderChoice(root, choice, state, draw, {
          targets: state.forOthersTargets ?? [],
          loading: state.forOthersTargetsLoading === true,
          error: state.forOthersTargetsError,
          load: () => {
            void loadForOthersTargets();
          },
          network: networkState.state === "connected" && networkState.role === "player"
        });
        this.renderSpendInputs(root, buttonDefinition, state, draw);
        const valid = validateRestChoicePicks(choices, state.picks);
        const networkNeedsTarget = networkState.state === "connected" && networkState.role === "player" && state.picks.some((pick) => pick.forOther === true && !pick.targetCharacterId);
        const footer = node("div", "drt-actions-row");
        const review = button(t("Review Rest", this.language), () => {
          state.reviewing = true;
          state.error = void 0;
          draw();
        }, "drt-button drt-button-primary");
        review.disabled = !valid || networkNeedsTarget || state.busy;
        footer.append(review);
        root.append(footer);
        if (!valid) root.append(node("p", "drt-validation-note", t("Complete the required choices before reviewing this Rest.", this.language)));
        else if (networkNeedsTarget) root.append(node("p", "drt-validation-note", t("Choose a GM-authorized target for every For Others action.", this.language)));
      } else if (state.reviewing && !state.result) {
        this.renderReview(root, buttonDefinition, state, draw, async () => {
          state.busy = true;
          state.error = void 0;
          draw();
          try {
            const idempotencyKey = state.idempotencyKey ?? (state.idempotencyKey = (0, import_node_crypto5.randomUUID)());
            const connection = this.options.playerClient.getSnapshot();
            if (connection.state === "connected" && connection.role === "player") {
              if (!state.networkProfileSynced || !state.networkExpectedRevision) {
                const profile = await service.createRemoteProfile(characterId, character?.name ?? characterId);
                const publicCharacterId = await this.options.getCharacterAlias(characterId);
                await this.options.playerClient.syncRestProfile(profile, publicCharacterId);
                state.networkCharacterId = publicCharacterId;
                state.networkExpectedRevision = profile.snapshot.revision;
                state.networkProfileSynced = true;
              }
              const remote = await this.options.playerClient.requestRest({
                characterId: state.networkCharacterId ?? await this.options.getCharacterAlias(characterId),
                restButtonId: state.buttonId,
                picks: state.picks,
                spends: state.spends,
                expectedRevision: state.networkExpectedRevision,
                idempotencyKey
              });
              state.result = {
                receipt: remote.committed.result.receipt,
                calculation: remote.committed.result.calculation,
                replayed: remote.committed.result.replayed,
                updatedSnapshot: remote.updatedSnapshot
              };
            } else {
              if (state.networkProfileSynced) {
                throw new Error("This Rest request was already sent to the GM host. Reconnect to the same session and retry with the retained request ID; it must not be executed locally.");
              }
              const result = await service.execute({
                actorId: "local-player",
                characterId,
                buttonId: state.buttonId,
                picks: state.picks,
                spends: state.spends,
                idempotencyKey
              });
              state.result = result;
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : null;
            if (code === "rest-prepare-rejected" || code === "rest-profile-rejected" || code === "rest-state-approval-required") {
              state.idempotencyKey = void 0;
              state.networkProfileSynced = false;
              state.networkCharacterId = void 0;
              state.networkExpectedRevision = void 0;
            }
            state.error = message;
            state.reviewing = true;
          } finally {
            state.busy = false;
            draw();
            if (this.autoRefreshPending) this.refreshScheduler.request();
          }
        });
      } else if (state.result) {
        this.renderResult(root, state.result, () => {
          state.picks = [];
          state.spends = {};
          state.reviewing = false;
          state.result = void 0;
          state.idempotencyKey = void 0;
          state.networkProfileSynced = false;
          state.networkCharacterId = void 0;
          state.networkExpectedRevision = void 0;
          state.error = void 0;
          draw();
        });
      }
      if (state.error) root.append(node("p", "drt-error-line", state.error));
    };
    draw();
  }
  renderDirectRules(root, buttonDefinition) {
    if (buttonDefinition.rules.length === 0) return;
    const card = makePanel(t("Automatic rules", this.language), t("These rules are always applied when this Rest is confirmed.", this.language));
    const list = node("ul", "drt-rule-list");
    buttonDefinition.rules.forEach((rule) => list.append(node("li", "", describeRule(rule))));
    card.append(list);
    root.append(card);
  }
  renderChoice(root, choice, state, redraw, forOthers) {
    const selected = state.picks.filter((pick) => pick.choice === choice.id);
    const card = makePanel(choice.prompt, `${t("Select", this.language)} ${choice.min}\u2013${choice.max}. ${selected.length} ${t("selected", this.language)}.`);
    const actionList = node("div", "drt-choice-actions");
    choice.actions.forEach((action) => {
      const row = node("div", "drt-choice-action");
      const copy = node("div", "drt-choice-action-copy");
      copy.append(node("strong", "", action.name));
      if (action.text) copy.append(node("p", "drt-muted", action.text));
      const already = selected.some((pick) => pick.action === action.id);
      const canAdd = selected.length < choice.max && (choice.repeat === true || !already) && !state.busy;
      const add = button(t("Add", this.language), () => {
        state.picks.push({ choice: choice.id, action: action.id });
        for (const key of Object.keys(state.spends)) {
          if (key.startsWith("pick:")) delete state.spends[key];
        }
        redraw();
      }, "drt-button drt-button-small");
      add.disabled = !canAdd || Boolean(state.result);
      row.append(copy, add);
      actionList.append(row);
    });
    card.append(actionList);
    if (selected.length > 0) {
      const selectedList = node("div", "drt-selected-picks");
      selected.forEach((pick) => {
        const index = state.picks.indexOf(pick);
        const action = choice.actions.find((item) => item.id === pick.action);
        const row = node("div", "drt-selected-pick");
        row.append(node("span", "", `${action?.name ?? pick.action}${pick.forOther ? ` \xB7 ${t("For another character", this.language)}` : ""}`));
        if (action?.forOthers && !state.result) {
          const forOther = node("input", "drt-checkbox");
          forOther.type = "checkbox";
          forOther.checked = pick.forOther === true;
          forOther.addEventListener("change", () => {
            state.picks[index] = forOther.checked ? { choice: pick.choice, action: pick.action, forOther: true } : { choice: pick.choice, action: pick.action };
            if (forOther.checked && forOthers.network) forOthers.load();
            redraw();
          });
          row.append(fieldLabel(t("For another character", this.language), forOther));
          if (pick.forOther === true && forOthers.network) {
            const targetSelect = node("select", "drt-select");
            targetSelect.append(option("", forOthers.loading ? t("Loading authorized targets\u2026", this.language) : t("Select authorized target", this.language)));
            forOthers.targets.forEach((target) => targetSelect.append(option(target.characterId, `${target.characterName} \xB7 ${target.playerName}`)));
            targetSelect.value = pick.targetCharacterId ?? "";
            targetSelect.disabled = forOthers.loading || state.busy;
            targetSelect.addEventListener("change", () => {
              state.picks[index] = targetSelect.value ? { choice: pick.choice, action: pick.action, forOther: true, targetCharacterId: targetSelect.value } : { choice: pick.choice, action: pick.action, forOther: true };
              redraw();
            });
            row.append(fieldLabel(t("Recipient character (GM-authorized)", this.language), targetSelect));
            if (forOthers.error) row.append(node("p", "drt-error-line", forOthers.error));
            if (!forOthers.loading && forOthers.targets.length === 0) {
              row.append(node("p", "drt-warning", t("The GM has not authorized any compatible target characters for this source character.", this.language)));
              row.append(button(t("Refresh targets", this.language), forOthers.load, "drt-button drt-button-small"));
            }
          } else if (pick.forOther === true) {
            row.append(node("p", "drt-muted", t("Forge records this as intended for another character; local Rest does not edit another sheet.", this.language)));
          }
        }
        const remove = button("\xD7", () => {
          state.picks.splice(index, 1);
          for (const key of Object.keys(state.spends)) {
            if (key.startsWith("pick:")) delete state.spends[key];
          }
          redraw();
        }, "drt-icon-button");
        remove.disabled = state.busy || Boolean(state.result);
        row.append(remove);
        selectedList.append(row);
      });
      card.append(selectedList);
    }
    root.append(card);
  }
  renderSpendInputs(root, buttonDefinition, state, redraw) {
    const controls = collectSpendControls(buttonDefinition, state.picks);
    if (controls.length === 0) return;
    const card = makePanel(t("Spend resources", this.language), t("Choose how many units to spend for each selected Spend rule. The engine checks the available balance and rule maximum before committing.", this.language));
    controls.forEach((control) => {
      const input = node("input", "drt-input");
      input.type = "number";
      input.min = "0";
      input.max = String(control.rule.most ?? 1e6);
      input.step = "1";
      input.value = String(state.spends[control.ref] ?? 0);
      input.disabled = state.busy;
      input.addEventListener("change", () => {
        const value = Number(input.value);
        state.spends[control.ref] = Number.isSafeInteger(value) && value >= 0 ? Math.min(value, control.rule.most ?? 1e6) : 0;
        redraw();
      });
      card.append(fieldLabel(`${control.label}: ${targetName(control.rule.from)} \u2192 ${targetName(control.rule.target)} (each ${control.rule.each})`, input));
    });
    root.append(card);
  }
  renderReview(root, buttonDefinition, state, redraw, confirm) {
    const card = makePanel(t("Review Rest", this.language), t("Review the rules and choices before applying changes to this character.", this.language));
    card.append(node("h4", "drt-subheading", buttonDefinition.name));
    const rules = node("ul", "drt-rule-list");
    buttonDefinition.rules.forEach((rule) => rules.append(node("li", "", describeRule(rule))));
    for (const [pickIndex, pick] of state.picks.entries()) {
      const choice = buttonDefinition.choices?.find((item) => item.id === pick.choice);
      const action = choice?.actions.find((item) => item.id === pick.action);
      if (action) {
        rules.append(node("li", "", `${action.name}${pick.forOther ? ` (${t("for another character", this.language)}${pick.targetCharacterName ? `: ${pick.targetCharacterName}` : ""}; ${t("target-side application is not enabled in this alpha", this.language)})` : ""}`));
        action.rules.forEach((rule) => rules.append(node("li", "drt-nested-rule", describeRule(rule))));
      }
      void pickIndex;
    }
    card.append(rules);
    const spends = Object.entries(state.spends).filter(([, amount]) => amount > 0);
    if (spends.length > 0) {
      card.append(node("h4", "drt-subheading", t("Selected spending", this.language)));
      const spendList = node("ul", "drt-rule-list");
      spends.forEach(([ref, amount]) => spendList.append(node("li", "", `${ref}: ${amount}`)));
      card.append(spendList);
    }
    card.append(node("p", "drt-warning", t("Dice formulas are rolled only after confirmation. The character state is committed atomically against its current revision.", this.language)));
    if (state.idempotencyKey) card.append(node("p", "drt-muted", t("This request ID is retained for safe retries. Do not change the selection while its result is uncertain.", this.language)));
    root.append(card);
    const actions = node("div", "drt-actions-row");
    const back = button(t("Back", this.language), () => {
      state.reviewing = false;
      state.idempotencyKey = void 0;
      redraw();
    }, "drt-button");
    back.disabled = state.busy || Boolean(state.idempotencyKey);
    const confirmButton = button(state.busy ? t("Applying\u2026", this.language) : t("Confirm and execute Rest", this.language), () => {
      void confirm();
    }, "drt-button drt-button-primary");
    confirmButton.disabled = state.busy;
    actions.append(back, confirmButton);
    root.append(actions);
  }
  renderResult(root, result, restart) {
    const card = makePanel(t("Rest completed", this.language), result.replayed ? t("This request was already committed. The original receipt was returned; no duplicate changes were applied.", this.language) : t("The character state was committed successfully.", this.language));
    if (result.calculation.resourceChanges.length > 0) {
      card.append(node("h4", "drt-subheading", t("Resource changes", this.language)));
      const list = node("ul", "drt-change-list");
      result.calculation.resourceChanges.forEach((change) => list.append(node("li", "", `${change.label}: ${change.from} \u2192 ${change.to} / ${change.max}`)));
      card.append(list);
    }
    if (result.calculation.counterChanges.length > 0) {
      card.append(node("h4", "drt-subheading", t("Counter changes", this.language)));
      const list = node("ul", "drt-change-list");
      result.calculation.counterChanges.forEach((change) => list.append(node("li", "", `${change.label} \xB7 ${t("row", this.language)} ${change.row}: ${change.from} \u2192 ${change.to}`)));
      card.append(list);
    }
    if (result.calculation.formulaRolls.length > 0) {
      card.append(node("h4", "drt-subheading", t("Formula rolls", this.language)));
      const list = node("ul", "drt-change-list");
      result.calculation.formulaRolls.forEach((roll) => list.append(node("li", "", `${roll.label}: ${roll.formula} = ${roll.total}`)));
      card.append(list);
    }
    if (!result.updatedSnapshot) card.append(node("p", "drt-warning", t("The Rest transaction was committed, but the latest character state could not be reloaded. Refresh the character before another Rest.", this.language)));
    if (result.calculation.resourceChanges.length + result.calculation.counterChanges.length + result.calculation.formulaRolls.length === 0) {
      card.append(node("p", "drt-muted", t("This Rest produced no Resource or Counter changes.", this.language)));
    }
    if (result.calculation.skipped.length > 0) {
      card.append(node("h4", "drt-subheading", t("Not applied", this.language)));
      result.calculation.skipped.forEach((skip) => card.append(node("p", "drt-muted", `${skip.label}: ${skip.reason}`)));
    }
    const actions = node("div", "drt-actions-row");
    actions.append(button(t("Perform another Rest", this.language), restart, "drt-button drt-button-primary"));
    root.append(card, actions);
  }
  errorPanel(error) {
    const panel = makePanel(t("Could not load Rest", this.language));
    panel.append(node("p", "drt-error-line", error instanceof Error ? error.message : String(error)));
    return panel;
  }
};

// src/server/localSessionServer.ts
var import_node_crypto10 = require("node:crypto");
var import_node_https = require("node:https");
var import_node_os = require("node:os");

// src/server/network/webSocketPeer.ts
var import_node_buffer = require("node:buffer");
var MAX_MESSAGE_BYTES = 128 * 1024;
var textDecoder = new TextDecoder("utf-8", { fatal: true });
var WebSocketPeer = class {
  buffer = import_node_buffer.Buffer.alloc(0);
  fragmented = [];
  fragmentedBytes = 0;
  isClosed = false;
  closeNotified = false;
  messageHandler = null;
  closeHandler = null;
  socket;
  constructor(socket) {
    this.socket = socket;
    socket.on("data", (chunk) => this.consume(chunk));
    socket.on("close", () => this.notifyClose());
    socket.on("end", () => this.notifyClose());
    socket.on("error", () => this.notifyClose());
  }
  onMessage(handler) {
    this.messageHandler = handler;
  }
  acceptInitialData(data) {
    if (data.length > 0) this.consume(data);
  }
  onClose(handler) {
    this.closeHandler = handler;
    if (this.isClosed) this.notifyClose();
  }
  get closed() {
    return this.isClosed || this.socket.destroyed;
  }
  sendJson(value) {
    if (this.closed) return false;
    try {
      return this.sendFrame(1, import_node_buffer.Buffer.from(JSON.stringify(value), "utf8"));
    } catch {
      return false;
    }
  }
  close(code = 1e3, reason = "") {
    if (this.isClosed) return;
    const reasonBytes = import_node_buffer.Buffer.from(reason, "utf8").subarray(0, 100);
    const payload = import_node_buffer.Buffer.allocUnsafe(2 + reasonBytes.length);
    payload.writeUInt16BE(code, 0);
    reasonBytes.copy(payload, 2);
    this.sendFrame(8, payload);
    this.isClosed = true;
    this.socket.end();
    this.notifyClose();
  }
  destroy() {
    if (this.isClosed) return;
    this.isClosed = true;
    this.socket.destroy();
    this.notifyClose();
  }
  consume(chunk) {
    if (this.isClosed) return;
    this.buffer = this.buffer.length === 0 ? chunk : import_node_buffer.Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2 && !this.isClosed) {
      const first = this.buffer[0];
      const second = this.buffer[1];
      const fin = (first & 128) !== 0;
      const reserved = first & 112;
      const opcode = first & 15;
      const masked = (second & 128) !== 0;
      let length = second & 127;
      let offset = 2;
      if (reserved !== 0 || !masked) {
        this.close(1002, "Invalid WebSocket frame");
        return;
      }
      if (opcode >= 8 && !fin) {
        this.close(1002, "Fragmented control frame");
        return;
      }
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        const wideLength = this.buffer.readBigUInt64BE(2);
        if (wideLength > BigInt(MAX_MESSAGE_BYTES)) {
          this.close(1009, "Message too large");
          return;
        }
        length = Number(wideLength);
        offset = 10;
      }
      if (length > MAX_MESSAGE_BYTES || opcode >= 8 && length > 125) {
        this.close(1009, "Message too large");
        return;
      }
      const frameLength = offset + 4 + length;
      if (this.buffer.length < frameLength) {
        if (this.buffer.length > MAX_MESSAGE_BYTES + 14) this.close(1009, "Message too large");
        return;
      }
      const mask = this.buffer.subarray(offset, offset + 4);
      const payload = import_node_buffer.Buffer.from(this.buffer.subarray(offset + 4, frameLength));
      this.buffer = this.buffer.subarray(frameLength);
      for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index % 4];
      this.processFrame(opcode, fin, payload);
    }
  }
  processFrame(opcode, fin, payload) {
    if (opcode === 8) {
      if (!this.isClosed) {
        this.sendFrame(8, payload.subarray(0, 125));
        this.isClosed = true;
        this.socket.end();
      }
      this.notifyClose();
      return;
    }
    if (opcode === 9) {
      this.sendFrame(10, payload);
      return;
    }
    if (opcode === 10) return;
    if (opcode === 2) {
      this.close(1003, "JSON text frames only");
      return;
    }
    if (opcode === 1) {
      if (this.fragmented.length > 0) {
        this.close(1002, "Unexpected data frame");
        return;
      }
      if (fin) this.deliver(payload);
      else {
        this.fragmented = [payload];
        this.fragmentedBytes = payload.length;
      }
      return;
    }
    if (opcode === 0) {
      if (this.fragmented.length === 0) {
        this.close(1002, "Unexpected continuation frame");
        return;
      }
      this.fragmentedBytes += payload.length;
      if (this.fragmentedBytes > MAX_MESSAGE_BYTES) {
        this.close(1009, "Message too large");
        return;
      }
      this.fragmented.push(payload);
      if (fin) {
        const complete = import_node_buffer.Buffer.concat(this.fragmented, this.fragmentedBytes);
        this.fragmented = [];
        this.fragmentedBytes = 0;
        this.deliver(complete);
      }
      return;
    }
    this.close(1002, "Unsupported WebSocket opcode");
  }
  deliver(payload) {
    try {
      this.messageHandler?.(textDecoder.decode(payload));
    } catch {
      this.close(1007, "Invalid UTF-8 or message handler error");
    }
  }
  sendFrame(opcode, payload) {
    if (this.socket.destroyed || !this.socket.writable) return false;
    let header;
    if (payload.length < 126) {
      header = import_node_buffer.Buffer.from([128 | opcode, payload.length]);
    } else if (payload.length <= 65535) {
      header = import_node_buffer.Buffer.allocUnsafe(4);
      header[0] = 128 | opcode;
      header[1] = 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = import_node_buffer.Buffer.allocUnsafe(10);
      header[0] = 128 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    return this.socket.write(import_node_buffer.Buffer.concat([header, payload]));
  }
  notifyClose() {
    if (this.closeNotified) return;
    this.closeNotified = true;
    this.isClosed = true;
    this.closeHandler?.();
  }
};

// src/core/formula/advantage.ts
function applyRequestedAdvantage(formula, requested) {
  const parsed = splitWrittenAdvantage(formula.trim());
  const written = parsed.requestedAdvantage;
  const side = written && requested ? written === requested ? written : null : requested ?? written;
  const suffix = side === "advantage" ? " adv" : side === "disadvantage" ? " dis" : "";
  return `${parsed.formula.trimEnd()}${suffix}`;
}
function isRequestedAdvantage(value) {
  return value === "advantage" || value === "disadvantage";
}

// src/server/protocol/messages.ts
var PROTOCOL_VERSION = 1;

// src/server/rest/restSessionAuthority.ts
var import_node_crypto6 = require("node:crypto");

// src/roll-log/restModel.ts
var MAX_ENTRIES2 = 500;
function isRecord8(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
var RestLogStore = class {
  entries = [];
  eventIds = /* @__PURE__ */ new Set();
  add(entry) {
    if (this.eventIds.has(entry.eventId)) return false;
    this.entries.push(structuredClone(entry));
    this.eventIds.add(entry.eventId);
    while (this.entries.length > MAX_ENTRIES2) {
      const removed = this.entries.shift();
      if (removed) this.eventIds.delete(removed.eventId);
    }
    return true;
  }
  list() {
    return this.entries.map((entry) => structuredClone(entry));
  }
  restore(entries) {
    if (entries.length > MAX_ENTRIES2 || entries.some((entry) => !isSharedRestLogEntry(entry))) {
      throw new Error("Persisted Rest Log data is invalid or exceeds the entry limit.");
    }
    this.clear();
    for (const entry of entries) this.add(entry);
  }
  clear() {
    this.entries.length = 0;
    this.eventIds.clear();
  }
};
function isSharedRestLogEntry(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value;
  if (typeof entry.eventId !== "string" || typeof entry.requestId !== "string" || typeof entry.idempotencyKey !== "string" || typeof entry.playerId !== "string" || typeof entry.playerName !== "string" || typeof entry.characterId !== "string" || typeof entry.characterName !== "string" || typeof entry.buttonId !== "string" || typeof entry.buttonName !== "string" || typeof entry.createdAt !== "number" || !Number.isFinite(entry.createdAt)) return false;
  if (!entry.receipt || typeof entry.receipt !== "object" || !entry.calculation || typeof entry.calculation !== "object") return false;
  const receipt = entry.receipt;
  const calculation = entry.calculation;
  const forOthers = entry.forOthers;
  const forOthersRecord = isRecord8(forOthers) ? forOthers : null;
  const actionNames = forOthersRecord?.actionNames;
  const targetReceipt = forOthersRecord?.targetReceipt;
  const targetCalculation = forOthersRecord?.calculation;
  const forOthersValid = forOthers === void 0 || forOthersRecord !== null && typeof forOthersRecord.targetPlayerId === "string" && typeof forOthersRecord.targetCharacterId === "string" && typeof forOthersRecord.targetCharacterName === "string" && Array.isArray(actionNames) && actionNames.every((name) => typeof name === "string") && isRecord8(targetReceipt) && isRecord8(targetCalculation) && targetReceipt.characterId === forOthersRecord.targetCharacterId && Array.isArray(targetCalculation.resourceChanges) && Array.isArray(targetCalculation.counterChanges) && Array.isArray(targetCalculation.formulaRolls) && Array.isArray(targetCalculation.skipped);
  return forOthersValid && receipt.idempotencyKey === entry.idempotencyKey && receipt.characterId === entry.characterId && Array.isArray(calculation.resourceChanges) && Array.isArray(calculation.counterChanges) && Array.isArray(calculation.formulaRolls) && Array.isArray(calculation.skipped);
}

// src/server/rest/restSessionAuthority.ts
var RestStateApprovalRequiredError = class extends Error {
  proposalId;
  constructor(proposalId, message = "The GM must approve this character's initial Rest Resources and Counters before network Rest can be used.") {
    super(message);
    this.name = "RestStateApprovalRequiredError";
    this.proposalId = proposalId;
  }
};
function clone2(value) {
  return structuredClone(value);
}
function profileKey(playerId, characterId) {
  return `${playerId}\0${characterId}`;
}
function forOthersGrantKey(sourcePlayerId, sourceCharacterId, targetPlayerId, targetCharacterId) {
  return `${sourcePlayerId}\0${sourceCharacterId}\0${targetPlayerId}\0${targetCharacterId}`;
}
function isForOthersGrant(value) {
  if (!isRecord9(value)) return false;
  return validText(value.grantId, 128) && validText(value.sourcePlayerId, 128) && isOpaqueCharacterId(value.sourceCharacterId) && validText(value.targetPlayerId, 128) && isOpaqueCharacterId(value.targetCharacterId) && value.sourcePlayerId !== value.targetPlayerId && value.sourceCharacterId !== value.targetCharacterId && validText(value.templateId, 128) && typeof value.templateFingerprint === "string" && /^[a-f0-9]{64}$/i.test(value.templateFingerprint) && typeof value.grantedAt === "number" && Number.isFinite(value.grantedAt);
}
function validText(value, maximum) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum;
}
function requestFingerprint(request) {
  return JSON.stringify({
    characterId: request.characterId,
    restButtonId: request.restButtonId,
    picks: request.picks,
    spends: Object.fromEntries(Object.entries(request.spends).sort(([a], [b]) => a.localeCompare(b))),
    expectedRevision: request.expectedRevision
  });
}
function isRecord9(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function isRemoteRestRequest(value) {
  if (!isRecord9(value) || !validText(value.characterId, 2048) || !validText(value.restButtonId, 128) || !validText(value.expectedRevision, 128) || !validText(value.idempotencyKey, 128) || !Array.isArray(value.picks) || value.picks.length > 48 || !isRecord9(value.spends)) return false;
  if (Object.keys(value.spends).length > 128 || Object.entries(value.spends).some(([key, amount]) => key.length < 1 || key.length > 96 || !Number.isSafeInteger(amount) || Number(amount) < 0 || Number(amount) > 1e6)) return false;
  return value.picks.every((pick) => isRecord9(pick) && typeof pick.choice === "string" && pick.choice.length > 0 && pick.choice.length <= 100 && typeof pick.action === "string" && pick.action.length > 0 && pick.action.length <= 100 && (pick.forOther === void 0 || pick.forOther === true) && (pick.targetCharacterName === void 0 && pick.targetPlayerName === void 0) && (pick.targetCharacterId === void 0 || pick.forOther === true && isOpaqueCharacterId(pick.targetCharacterId)) && (pick.forOther === true || pick.targetCharacterId === void 0));
}
function isCalculation(value) {
  return isRecord9(value) && Array.isArray(value.resourceChanges) && Array.isArray(value.counterChanges) && Array.isArray(value.formulaRolls) && Array.isArray(value.skipped);
}
function isPreparedRemoteRest(value) {
  if (!isRecord9(value) || !validText(value.requestId, 100) || !validText(value.idempotencyKey, 128) || !validText(value.characterId, 2048) || !validText(value.characterName, 80) || typeof value.replayed !== "boolean" || !isCalculation(value.calculation) || !isRecord9(value.commitRequest)) return false;
  const commit = value.commitRequest;
  return commit.idempotencyKey === value.idempotencyKey && commit.characterId === value.characterId && typeof commit.expectedRevision === "string" && isRecord9(commit.nextData) && isRecord9(commit.event);
}
function isForOthersDelivery(value, role) {
  return isRecord9(value) && validText(value.transactionId, 128) && validText(value.parentIdempotencyKey, 128) && value.participantRole === role && validText(value.participantPlayerId, 128) && validText(value.otherCharacterName, 80) && isPreparedRemoteRest(value.prepared);
}
function isPendingForOthersRest(value) {
  if (!isRecord9(value) || !validText(value.transactionId, 128) || !validText(value.ownerPlayerId, 128) || !validText(value.targetPlayerId, 128) || value.ownerPlayerId === value.targetPlayerId || !validText(value.requestId, 100) || !isRemoteRestRequest(value.request) || !isForOthersDelivery(value.source, "source") || !isForOthersDelivery(value.target, "target") || !isRecord9(value.sourceResult) || !isRestTransactionReceipt(value.sourceResult.receipt) || !isCalculation(value.sourceResult.calculation) || typeof value.sourceResult.replayed !== "boolean" || value.sourceAcknowledgement !== null && !isRemoteRestProfile(value.sourceAcknowledgement) || value.targetAcknowledgement !== null && !isRemoteRestProfile(value.targetAcknowledgement) || value.targetRequired !== true || !Array.isArray(value.targetActionNames) || value.targetActionNames.length > 8 || value.targetActionNames.some((name) => typeof name !== "string" || name.length > 100) || value.sourceFailure !== void 0 && (typeof value.sourceFailure !== "string" || value.sourceFailure.length > 240) || value.targetFailure !== void 0 && (typeof value.targetFailure !== "string" || value.targetFailure.length > 240)) return false;
  const request = value.request;
  const source = value.source;
  const target = value.target;
  return source.transactionId === value.transactionId && target.transactionId === value.transactionId && source.parentIdempotencyKey === request.idempotencyKey && target.parentIdempotencyKey === request.idempotencyKey && source.participantPlayerId === value.ownerPlayerId && target.participantPlayerId === value.targetPlayerId && source.prepared.idempotencyKey === request.idempotencyKey && source.prepared.characterId === request.characterId && target.prepared.idempotencyKey !== request.idempotencyKey && target.prepared.characterId !== request.characterId && request.picks.some((pick) => pick.forOther === true && pick.targetCharacterId === target.prepared.characterId) && value.sourceResult.receipt.idempotencyKey === request.idempotencyKey && value.sourceResult.receipt.characterId === request.characterId;
}
function isRestTransactionReceipt(value) {
  if (!isRecord9(value) || !validText(value.idempotencyKey, 128) || !validText(value.characterId, 2048) || !validText(value.revision, 128) || typeof value.committedAt !== "string" || !Number.isFinite(Date.parse(value.committedAt)) || !isRecord9(value.event)) return false;
  const event = value.event;
  return event.id === value.idempotencyKey && event.type === "rest.completed" && event.characterId === value.characterId && validText(event.actorId, 128) && validText(event.buttonId, 128) && validText(event.buttonName, 100) && Array.isArray(event.picks) && event.picks.length <= 48 && isRecord9(event.spends) && Array.isArray(event.resourceChanges) && Array.isArray(event.counterChanges) && Array.isArray(event.formulaRolls) && Array.isArray(event.skipped) && typeof event.createdAt === "string" && Number.isFinite(Date.parse(event.createdAt));
}
function isCommittedRemoteRest(value) {
  if (!isRecord9(value) || !isSharedRestLogEntry(value.entry) || !isRecord9(value.result) || !isRestTransactionReceipt(value.result.receipt) || !isCalculation(value.result.calculation) || typeof value.result.replayed !== "boolean") return false;
  return value.result.receipt.idempotencyKey === value.entry.idempotencyKey;
}
function stableJson2(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson2).join(",")}]`;
  if (isRecord9(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson2(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function sameJson(left, right) {
  return stableJson2(left) === stableJson2(right);
}
function sameRestState(left, right) {
  return left.version === 2 && left.templateId === right.templateId && left.templateFingerprint === right.templateFingerprint && (left.restFingerprint === void 0 || left.restFingerprint === right.restFingerprint) && sameJson(left.snapshot.data, right.snapshot.data) && sameJson(left.numericFields, right.numericFields);
}
function isRestStateApprovalProposal(value) {
  if (!isRecord9(value) || !validText(value.proposalId, 128) || !validText(value.ownerPlayerId, 128) || !validText(value.playerName, 40) || typeof value.submittedAt !== "number" || !Number.isFinite(value.submittedAt) || value.reason !== "initial-approval" && value.reason !== "state-changed" || !isRemoteRestProfile(value.profile)) return false;
  return true;
}
var RestSessionAuthority = class {
  profiles = /* @__PURE__ */ new Map();
  stateProposals = /* @__PURE__ */ new Map();
  pending = /* @__PURE__ */ new Map();
  forOthersPending = /* @__PURE__ */ new Map();
  completed = /* @__PURE__ */ new Map();
  activeByProfile = /* @__PURE__ */ new Map();
  forOthersGrants = /* @__PURE__ */ new Map();
  log = new RestLogStore();
  /** Returns only minimal metadata for GM permission management; no Field values or Vault paths. */
  getCharacterDirectory() {
    return [...this.profiles.values()].flatMap((owned) => {
      if (owned.profile.version !== 2) return [];
      const parsed = readRestButtons(owned.profile.snapshot.template.recovery);
      const hasForOthersActions = parsed.buttons.some((button2) => button2.choices?.some((choice) => choice.actions.some((action) => action.forOthers === true)));
      return [{
        ownerPlayerId: owned.ownerPlayerId,
        characterId: owned.profile.characterId,
        characterName: owned.profile.characterName,
        templateId: owned.profile.templateId,
        templateFingerprint: owned.profile.templateFingerprint,
        stateApproved: owned.stateApproved,
        hasForOthersActions
      }];
    }).sort((a, b) => a.characterName.localeCompare(b.characterName));
  }
  /** Opaque aliases for this player's characters whose current Rest state was approved by the GM. */
  getApprovedCharacterIds(playerId) {
    if (!validText(playerId, 128)) return [];
    return [...this.profiles.entries()].filter(([, owned]) => owned.ownerPlayerId === playerId && owned.profile.version === 2 && owned.stateApproved).map(([, owned]) => owned.profile.characterId).sort();
  }
  /**
   * Campaign entry codes restore roster identity, not approval of the current character sheet.
   * Require fresh GM review for all idle Rest profiles when a campaign player joins a new host
   * session. Profiles participating in a prepared transaction stay approved until that exact
   * transaction can be recovered and acknowledged.
   */
  requireFreshApprovalForPlayer(playerId) {
    if (!validText(playerId, 128)) throw new Error("The campaign player identity is invalid.");
    for (const [key, owned] of this.profiles) {
      if (owned.ownerPlayerId === playerId && !this.activeByProfile.has(key)) owned.stateApproved = false;
    }
    for (const [proposalId, proposal] of this.stateProposals) {
      if (proposal.ownerPlayerId === playerId) this.stateProposals.delete(proposalId);
    }
    for (const [grantId, grant] of this.forOthersGrants) {
      if (grant.sourcePlayerId === playerId || grant.targetPlayerId === playerId) this.forOthersGrants.delete(grantId);
    }
  }
  listForOthersGrants() {
    return [...this.forOthersGrants.values()].map((grant) => clone2(grant));
  }
  /** GM-only API: grant or revoke one source-character -> beneficiary-character relationship. */
  setForOthersGrant(sourcePlayerId, sourceCharacterId, targetCharacterId, enabled) {
    if (!validText(sourcePlayerId, 128) || !isOpaqueCharacterId(sourceCharacterId) || !isOpaqueCharacterId(targetCharacterId) || sourceCharacterId === targetCharacterId || typeof enabled !== "boolean") {
      throw new Error("The For Others permission request is invalid.");
    }
    if (!enabled) {
      for (const [key2, grant2] of this.forOthersGrants) {
        if (grant2.sourcePlayerId === sourcePlayerId && grant2.sourceCharacterId === sourceCharacterId && grant2.targetCharacterId === targetCharacterId) {
          this.forOthersGrants.delete(key2);
        }
      }
      return null;
    }
    const source = this.profiles.get(profileKey(sourcePlayerId, sourceCharacterId));
    const targetEntry = [...this.profiles.values()].find((owned) => owned.profile.characterId === targetCharacterId);
    if (!source || !source.stateApproved || source.profile.version !== 2) throw new Error("The source character must have an approved Rest state.");
    if (!targetEntry || !targetEntry.stateApproved || targetEntry.profile.version !== 2) throw new Error("The target character must have an approved Rest state.");
    if (targetEntry.ownerPlayerId === sourcePlayerId) throw new Error("For Others permissions must target a character owned by another player.");
    if (source.profile.templateId !== targetEntry.profile.templateId || source.profile.templateFingerprint !== targetEntry.profile.templateFingerprint) {
      throw new Error("For Others currently requires both characters to use the same GM-matched Template and execution fingerprint.");
    }
    const parsed = readRestButtons(source.profile.snapshot.template.recovery);
    if (parsed.issues.length || !parsed.buttons.some((button2) => button2.choices?.some((choice) => choice.actions.some((action) => action.forOthers === true)))) {
      throw new Error("The source Template has no valid Rest action marked May be taken for another character.");
    }
    const key = forOthersGrantKey(sourcePlayerId, sourceCharacterId, targetEntry.ownerPlayerId, targetCharacterId);
    const grant = {
      grantId: (0, import_node_crypto6.randomUUID)(),
      sourcePlayerId,
      sourceCharacterId,
      targetPlayerId: targetEntry.ownerPlayerId,
      targetCharacterId,
      templateId: source.profile.templateId,
      templateFingerprint: source.profile.templateFingerprint,
      grantedAt: Date.now()
    };
    this.forOthersGrants.set(key, grant);
    return clone2(grant);
  }
  /** Only explicitly granted, GM-approved, other-player characters are disclosed to the client. */
  listForOthersTargets(sourcePlayerId, sourceCharacterId) {
    const source = this.profiles.get(profileKey(sourcePlayerId, sourceCharacterId));
    if (!source || !source.stateApproved || source.profile.version !== 2) return [];
    const targets = [];
    for (const grant of this.forOthersGrants.values()) {
      if (grant.sourcePlayerId !== sourcePlayerId || grant.sourceCharacterId !== sourceCharacterId) continue;
      const target = this.profiles.get(profileKey(grant.targetPlayerId, grant.targetCharacterId));
      if (!target || !target.stateApproved || target.profile.version !== 2 || target.profile.templateId !== source.profile.templateId || target.profile.templateFingerprint !== source.profile.templateFingerprint || grant.templateId !== source.profile.templateId || grant.templateFingerprint !== source.profile.templateFingerprint) continue;
      targets.push({ characterId: grant.targetCharacterId, characterName: target.profile.characterName, ownerPlayerId: grant.targetPlayerId });
    }
    return targets.sort((a, b) => a.characterName.localeCompare(b.characterName));
  }
  /** Removes stale profiles when the GM's trusted Template catalog changes. Pending Rest commits block removal. */
  pruneProfilesAgainstTemplates(restFingerprints, executionFingerprints = restFingerprints) {
    const matchesCurrentTemplate = (profile) => {
      if (profile.version !== 2) return false;
      const expected = profile.restFingerprint === void 0 ? executionFingerprints.get(profile.templateId) : restFingerprints.get(profile.templateId);
      const actual = profile.restFingerprint ?? profile.templateFingerprint;
      return expected !== void 0 && expected === actual;
    };
    const stale = [];
    for (const [key, proposal] of this.stateProposals) {
      if (!matchesCurrentTemplate(proposal.profile)) this.stateProposals.delete(key);
    }
    for (const [key, owned] of this.profiles) {
      if (matchesCurrentTemplate(owned.profile)) continue;
      if (this.activeByProfile.has(key)) continue;
      stale.push(key);
    }
    for (const key of stale) this.profiles.delete(key);
    this.pruneForOthersGrants();
    return stale.length;
  }
  pruneForOthersGrants() {
    for (const [key, grant] of this.forOthersGrants) {
      const source = this.profiles.get(profileKey(grant.sourcePlayerId, grant.sourceCharacterId));
      const target = this.profiles.get(profileKey(grant.targetPlayerId, grant.targetCharacterId));
      if (!source?.stateApproved || source.profile.version !== 2 || !target?.stateApproved || target.profile.version !== 2 || source.profile.templateId !== grant.templateId || target.profile.templateId !== grant.templateId || source.profile.templateFingerprint !== grant.templateFingerprint || target.profile.templateFingerprint !== grant.templateFingerprint) this.forOthersGrants.delete(key);
    }
  }
  syncProfile(playerId, profile, playerName = "Player") {
    if (!validText(playerId, 128) || !isRemoteRestProfile(profile) || typeof profile.restFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(profile.restFingerprint)) {
      throw new Error("The Rest profile is invalid or exceeds the supported privacy/size limits.");
    }
    const key = profileKey(playerId, profile.characterId);
    if (this.activeByProfile.has(key)) throw new Error("This character has a Rest awaiting local confirmation. Finish or recover it before syncing another profile revision.");
    const profileAliasCollision = [...this.profiles.entries()].some(([otherKey, owned]) => otherKey !== key && owned.profile.characterId === profile.characterId);
    const proposalAliasCollision = [...this.stateProposals.entries()].some(([otherKey, proposal]) => otherKey !== key && proposal.profile.characterId === profile.characterId);
    if (profileAliasCollision || proposalAliasCollision) throw new Error("This opaque character ID is already claimed by another player profile or pending proposal. Refresh the local character alias before syncing.");
    const existing = this.profiles.get(key);
    if (!existing || !existing.stateApproved) {
      const proposal = this.queueStateProposal(playerId, playerName, profile, existing ? "state-changed" : "initial-approval");
      throw new RestStateApprovalRequiredError(proposal.proposalId);
    }
    if (existing.profile.version !== 2 || existing.profile.templateId !== profile.templateId || existing.profile.templateFingerprint !== profile.templateFingerprint || existing.profile.restFingerprint !== void 0 && existing.profile.restFingerprint !== profile.restFingerprint) {
      const proposal = this.queueStateProposal(playerId, playerName, profile, "state-changed");
      existing.stateApproved = false;
      this.pruneForOthersGrants();
      throw new RestStateApprovalRequiredError(proposal.proposalId, "The Rest Template or character state changed. The GM must review the new state before further Rest actions.");
    }
    if (!sameRestState(existing.profile, profile)) {
      const proposal = this.queueStateProposal(playerId, playerName, profile, "state-changed");
      existing.stateApproved = false;
      this.pruneForOthersGrants();
      throw new RestStateApprovalRequiredError(proposal.proposalId, "The character's Resources, Counters or Rest reference values differ from the GM-approved state. The GM must review the changes.");
    }
    const updatedProfile = {
      ...clone2(existing.profile),
      characterName: profile.characterName,
      restFingerprint: profile.restFingerprint,
      snapshot: { ...clone2(existing.profile.snapshot), revision: profile.snapshot.revision }
    };
    existing.profile = updatedProfile;
    this.stateProposals.delete(key);
    return clone2(updatedProfile);
  }
  queueStateProposal(playerId, playerName, profile, reason) {
    const key = profileKey(playerId, profile.characterId);
    const current = this.stateProposals.get(key);
    if (current && current.profile.snapshot.revision === profile.snapshot.revision && current.profile.templateFingerprint === profile.templateFingerprint && (current.profile.restFingerprint === void 0 || current.profile.restFingerprint === profile.restFingerprint) && sameJson(current.profile.snapshot.data, profile.snapshot.data) && sameJson(current.profile.numericFields, profile.numericFields)) return clone2(current);
    const proposal = {
      proposalId: `rest-state-${(0, import_node_crypto6.randomUUID)()}`,
      ownerPlayerId: playerId,
      playerName: playerName.slice(0, 40),
      submittedAt: Date.now(),
      reason,
      profile: clone2(profile)
    };
    this.stateProposals.set(key, proposal);
    return clone2(proposal);
  }
  listStateProposals() {
    return [...this.stateProposals.values()].map((proposal) => clone2(proposal));
  }
  approveStateProposal(proposalId) {
    const match = [...this.stateProposals.entries()].find(([, proposal2]) => proposal2.proposalId === proposalId);
    if (!match) throw new Error("This Rest state proposal is no longer pending.");
    const [key, proposal] = match;
    if (this.activeByProfile.has(key)) throw new Error("This character has a Rest awaiting confirmation and cannot change its approved state yet.");
    const aliasCollision = [...this.profiles.entries()].some(([otherKey, owned2]) => otherKey !== key && owned2.profile.characterId === proposal.profile.characterId) || [...this.stateProposals.entries()].some(([otherKey, other]) => otherKey !== key && other.profile.characterId === proposal.profile.characterId);
    if (aliasCollision) throw new Error("This opaque character ID is already claimed by another player profile or pending proposal. The GM must ask the player to refresh the local character alias.");
    const owned = this.createOwnedProfile(proposal.ownerPlayerId, proposal.profile, void 0, true);
    this.profiles.set(key, owned);
    this.stateProposals.delete(key);
    this.pruneForOthersGrants();
    return clone2(owned.profile);
  }
  rejectStateProposal(proposalId) {
    const match = [...this.stateProposals.entries()].find(([, proposal]) => proposal.proposalId === proposalId);
    if (!match) return false;
    this.stateProposals.delete(match[0]);
    return true;
  }
  createOwnedProfile(playerId, profile, data, stateApproved = false) {
    const repository = new InMemoryRestStateRepository();
    repository.seed({ ...clone2(profile.snapshot), data: clone2(data ?? profile.snapshot.data) });
    const coordinator = new RestTransactionCoordinator(repository, {
      authorize: async (actorId, characterId) => actorId === playerId && characterId === profile.characterId,
      resolveNumericField: (fieldKey) => {
        const value = profile.numericFields[fieldKey];
        return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e9 ? value : null;
      },
      roll: (formula) => {
        const parsed = parseForgeRawFormula(formula);
        if (!parsed.ok) return null;
        try {
          return rollParsedFormula(parsed).total;
        } catch {
          return null;
        }
      }
    });
    return { ownerPlayerId: playerId, profile: clone2(profile), repository, coordinator, stateApproved };
  }
  async prepare(playerId, requestId, request) {
    if (!validText(playerId, 128) || !validText(requestId, 100) || !validText(request.characterId, 2048) || !validText(request.restButtonId, 128) || !validText(request.expectedRevision, 128) || !validText(request.idempotencyKey, 128) || !Array.isArray(request.picks) || request.picks.length > 48 || !request.spends || typeof request.spends !== "object" || Array.isArray(request.spends)) {
      throw new Error("The Rest request is invalid.");
    }
    const fingerprint = requestFingerprint(request);
    const completed = this.completed.get(request.idempotencyKey);
    if (completed) {
      if (completed.ownerPlayerId !== playerId || completed.fingerprint !== fingerprint) throw new Error("This Rest idempotency key was already used for a different request.");
      return clone2(completed.committed);
    }
    const waiting = this.pending.get(request.idempotencyKey);
    if (waiting) {
      if (waiting.ownerPlayerId !== playerId || requestFingerprint(waiting.request) !== fingerprint) throw new Error("This Rest idempotency key is already awaiting a different operation.");
      waiting.requestId = requestId;
      waiting.prepared = { ...waiting.prepared, requestId };
      return { pending: true, prepared: clone2(waiting.prepared) };
    }
    const waitingForOthers = this.forOthersPending.get(request.idempotencyKey);
    if (waitingForOthers) {
      if (waitingForOthers.ownerPlayerId !== playerId || requestFingerprint(waitingForOthers.request) !== fingerprint) {
        throw new Error("This Rest idempotency key is already awaiting a different coordinated For Others operation.");
      }
      waitingForOthers.requestId = requestId;
      waitingForOthers.source.prepared = { ...waitingForOthers.source.prepared, requestId };
      return this.toPreparedForOthers(waitingForOthers);
    }
    if (request.picks.some((pick) => pick.forOther === true)) {
      return this.prepareForOthers(playerId, requestId, request);
    }
    const key = profileKey(playerId, request.characterId);
    const owned = this.profiles.get(key);
    if (!owned && this.stateProposals.has(key)) {
      throw new Error("The GM must approve this character's initial Resources and Counters before network Rest can be used.");
    }
    if (!owned || owned.ownerPlayerId !== playerId) throw new Error("Sync your own Forge character before requesting its Rest.");
    if (!owned.stateApproved) throw new Error("The GM must approve this character's current Resources and Counters before network Rest can be used.");
    if (owned.profile.version !== 2) throw new Error("This Rest profile predates Template matching. Sync the character again before starting a new Rest.");
    const sourceProfile = owned.profile;
    if (sourceProfile.snapshot.revision !== request.expectedRevision) throw new Error("The character changed after its Rest profile was synced. Reload the Rest screen and try again.");
    if (this.activeByProfile.has(key)) throw new Error("A Rest transaction for this character is already awaiting confirmation.");
    const parsedButtons = readRestButtons(owned.profile.snapshot.template.recovery);
    const selectedButton = parsedButtons.buttons.find((button2) => button2.id === request.restButtonId);
    if (!selectedButton || parsedButtons.issues.length) throw new Error("The selected Rest button is not valid in the approved GM Template.");
    const resolvedPicks = request.picks.map((pick) => {
      if (pick.forOther !== true) return clone2(pick);
      if (!pick.targetCharacterId) throw new Error("Choose a GM-authorized target character for every For Others action.");
      const choice = selectedButton.choices?.find((item) => item.id === pick.choice);
      const action = choice?.actions.find((item) => item.id === pick.action);
      if (!action?.forOthers) throw new Error("The selected action is not marked May be taken for another character in the trusted Template.");
      const target = [...this.profiles.values()].find((item) => item.profile.characterId === pick.targetCharacterId);
      if (!target || !target.stateApproved || target.profile.version !== 2 || target.ownerPlayerId === playerId) throw new Error("The selected target is not another player\u2019s GM-approved character.");
      if (target.profile.templateId !== sourceProfile.templateId || target.profile.templateFingerprint !== sourceProfile.templateFingerprint) {
        throw new Error("The target character no longer matches the source character\u2019s GM-approved Template.");
      }
      const grantKey = forOthersGrantKey(playerId, request.characterId, target.ownerPlayerId, pick.targetCharacterId);
      const grant = this.forOthersGrants.get(grantKey);
      if (!grant || grant.templateFingerprint !== sourceProfile.templateFingerprint) throw new Error("The GM has not authorized this character to receive this For Others action.");
      return { ...clone2(pick), targetCharacterName: target.profile.characterName };
    });
    const result = await owned.coordinator.execute({
      actorId: playerId,
      characterId: request.characterId,
      buttonId: request.restButtonId,
      idempotencyKey: request.idempotencyKey,
      picks: resolvedPicks,
      spends: request.spends
    });
    const after = await owned.repository.readCharacter(request.characterId);
    if (!after) throw new Error("The host could not read the prepared Rest state.");
    const commitRequest = {
      idempotencyKey: request.idempotencyKey,
      characterId: request.characterId,
      expectedRevision: request.expectedRevision,
      nextData: after.data,
      event: result.receipt.event
    };
    const prepared = {
      requestId,
      idempotencyKey: request.idempotencyKey,
      characterId: request.characterId,
      characterName: owned.profile.characterName,
      commitRequest,
      calculation: result.calculation,
      replayed: result.replayed
    };
    if (new TextEncoder().encode(JSON.stringify(prepared)).length > 13 * 1024) {
      throw new Error("The prepared Rest changes are too large to transmit. Reduce the number of affected Resources or Counters.");
    }
    this.pending.set(request.idempotencyKey, {
      ownerPlayerId: playerId,
      requestId,
      request: clone2(request),
      prepared,
      result: { receipt: result.receipt, calculation: result.calculation, replayed: result.replayed }
    });
    this.activeByProfile.set(key, request.idempotencyKey);
    return clone2(prepared);
  }
  toPreparedForOthers(pending) {
    return {
      kind: "for-others",
      transactionId: pending.transactionId,
      requestId: pending.requestId,
      idempotencyKey: pending.request.idempotencyKey,
      source: clone2(pending.source),
      target: clone2(pending.target)
    };
  }
  /**
   * Prepares a two-character Rest operation. The source button's direct rules and ordinary
   * picks run against the source. Each For Others action runs against the recipient's own
   * approved state. Spend rules inside a target action are rejected for now: Forge does not
   * declare a payer policy, so this implementation never guesses which character pays.
   */
  async prepareForOthers(playerId, requestId, request) {
    const sourceKey = profileKey(playerId, request.characterId);
    const source = this.profiles.get(sourceKey);
    if (!source || !source.stateApproved || source.profile.version !== 2) {
      throw new Error("Sync and obtain GM approval for the source character before using For Others.");
    }
    const sourceProfile = source.profile;
    if (sourceProfile.snapshot.revision !== request.expectedRevision) {
      throw new Error("The source character changed after its Rest profile was synchronized. Reload Rest and try again.");
    }
    if (this.activeByProfile.has(sourceKey)) throw new Error("The source character already has a Rest transaction awaiting confirmation.");
    const targetIds = [...new Set(request.picks.filter((pick) => pick.forOther === true).map((pick) => pick.targetCharacterId ?? ""))];
    if (targetIds.length !== 1 || !isOpaqueCharacterId(targetIds[0])) {
      throw new Error("A coordinated For Others Rest must target exactly one approved recipient character. Select one recipient for all For Others actions in this Rest.");
    }
    const targetCharacterId = targetIds[0];
    const targetEntry = [...this.profiles.values()].find((owned) => owned.profile.characterId === targetCharacterId);
    if (!targetEntry || !targetEntry.stateApproved || targetEntry.profile.version !== 2 || targetEntry.ownerPlayerId === playerId) {
      throw new Error("The selected recipient must be another player\u2019s GM-approved character.");
    }
    const targetProfile = targetEntry.profile;
    const targetKey = profileKey(targetEntry.ownerPlayerId, targetCharacterId);
    if (this.activeByProfile.has(targetKey)) throw new Error("The recipient character already has another Rest transaction awaiting confirmation.");
    if (targetProfile.snapshot.revision.length === 0) throw new Error("The recipient character has no valid Forge revision.");
    if (targetProfile.templateId !== sourceProfile.templateId || targetProfile.templateFingerprint !== sourceProfile.templateFingerprint) {
      throw new Error("The recipient no longer matches the source character\u2019s GM-approved Template and execution fingerprint.");
    }
    const sourceParsed = readRestButtons(sourceProfile.snapshot.template.recovery);
    const targetParsed = readRestButtons(targetProfile.snapshot.template.recovery);
    const sourceButton = sourceParsed.buttons.find((button2) => button2.id === request.restButtonId);
    const targetButton = targetParsed.buttons.find((button2) => button2.id === request.restButtonId);
    if (sourceParsed.issues.length || targetParsed.issues.length || !sourceButton || !targetButton) {
      throw new Error("The Rest button is not valid in both GM-matched Templates.");
    }
    const targetPicks = request.picks.filter((pick) => pick.forOther === true);
    const sourcePicks = request.picks.map((pick) => {
      if (pick.forOther !== true) return clone2(pick);
      const choice = sourceButton.choices?.find((item) => item.id === pick.choice);
      const action = choice?.actions.find((item) => item.id === pick.action);
      if (!action?.forOthers) throw new Error("The selected action is not marked May be taken for another character in the trusted Template.");
      const grantKey = forOthersGrantKey(playerId, request.characterId, targetEntry.ownerPlayerId, targetCharacterId);
      const grant = this.forOthersGrants.get(grantKey);
      if (!grant || grant.templateId !== sourceProfile.templateId || grant.templateFingerprint !== sourceProfile.templateFingerprint) {
        throw new Error("The GM has not authorized this character (source/recipient pair).");
      }
      return { ...clone2(pick), targetCharacterName: targetProfile.characterName };
    });
    const selectedTargetActions = targetPicks.map((pick) => {
      const choice = targetButton.choices?.find((item) => item.id === pick.choice);
      const action = choice?.actions.find((item) => item.id === pick.action);
      if (!action?.forOthers) throw new Error("A selected recipient action no longer exists or is not marked For Others in the GM Template.");
      if (action.rules.some((rule) => rule.does === "spend")) {
        throw new Error(`The For Others action \u201C${action.name}\u201D contains Spend rules. Cross-character Spend is disabled until the Template defines an explicit payer; no character was charged.`);
      }
      return { pick, action };
    });
    if (targetPicks.length === 0 || selectedTargetActions.length !== targetPicks.length) {
      throw new Error("Select at least one valid For Others action.");
    }
    const targetActionsByChoice = /* @__PURE__ */ new Map();
    const targetCountsByChoice = /* @__PURE__ */ new Map();
    for (const { pick, action } of selectedTargetActions) {
      const actions = targetActionsByChoice.get(pick.choice) ?? /* @__PURE__ */ new Map();
      actions.set(action.id, clone2(action));
      targetActionsByChoice.set(pick.choice, actions);
      targetCountsByChoice.set(pick.choice, (targetCountsByChoice.get(pick.choice) ?? 0) + 1);
    }
    const syntheticChoices = (targetButton.choices ?? []).flatMap((choice) => {
      const actions = targetActionsByChoice.get(choice.id);
      if (!actions) return [];
      const count = targetCountsByChoice.get(choice.id) ?? 0;
      return [{ ...clone2(choice), min: 0, max: count, repeat: true, actions: [...actions.values()] }];
    });
    const targetOnlyButton = { ...clone2(targetButton), rules: [], choices: syntheticChoices };
    const targetOnlyPicks = targetPicks.map(({ choice, action }) => ({ choice, action }));
    const sourceResult = await source.coordinator.execute({
      actorId: playerId,
      characterId: request.characterId,
      buttonId: request.restButtonId,
      idempotencyKey: request.idempotencyKey,
      picks: sourcePicks,
      spends: request.spends
    });
    try {
      const targetSnapshot = await targetEntry.repository.readCharacter(targetCharacterId);
      if (!targetSnapshot) throw new Error("The host could not load the approved recipient Rest state.");
      const targetCalculation = calculateForgeRest({
        template: targetSnapshot.template,
        data: targetSnapshot.data,
        button: targetOnlyButton,
        picks: targetOnlyPicks,
        spends: {},
        resolveNumericField: (fieldKey) => {
          const value = targetProfile.numericFields[fieldKey];
          return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e9 ? value : null;
        },
        roll: (formula) => {
          const parsed = parseForgeRawFormula(formula);
          if (!parsed.ok) return null;
          try {
            return rollParsedFormula(parsed).total;
          } catch {
            return null;
          }
        }
      });
      if (restCalculationHasBlockingSkips(targetCalculation)) {
        const reasons = [...new Set(targetCalculation.skipped.map((skip) => `${skip.field || skip.ref}: ${skip.reason}${skip.reference ? ` (${skip.reference})` : ""}`))];
        throw new Error(`The recipient\u2019s Rest action could not be calculated: ${reasons.join("; ")}.`);
      }
      const targetIdempotencyKey = (0, import_node_crypto6.randomUUID)();
      const createdAt = (/* @__PURE__ */ new Date()).toISOString();
      const targetEvent = {
        id: targetIdempotencyKey,
        type: "rest.completed",
        characterId: targetCharacterId,
        actorId: playerId,
        buttonId: targetButton.id,
        buttonName: targetButton.name,
        picks: clone2(targetOnlyPicks),
        spends: {},
        counterChanges: clone2(targetCalculation.counterChanges),
        resourceChanges: clone2(targetCalculation.resourceChanges),
        formulaRolls: clone2(targetCalculation.formulaRolls),
        skipped: clone2(targetCalculation.skipped),
        createdAt
      };
      const targetPrepared = {
        requestId: (0, import_node_crypto6.randomUUID)(),
        idempotencyKey: targetIdempotencyKey,
        characterId: targetCharacterId,
        characterName: targetProfile.characterName,
        commitRequest: {
          idempotencyKey: targetIdempotencyKey,
          characterId: targetCharacterId,
          expectedRevision: targetSnapshot.revision,
          nextData: clone2(targetCalculation.data),
          event: targetEvent
        },
        calculation: {
          resourceChanges: clone2(targetCalculation.resourceChanges),
          counterChanges: clone2(targetCalculation.counterChanges),
          formulaRolls: clone2(targetCalculation.formulaRolls),
          skipped: clone2(targetCalculation.skipped)
        },
        replayed: false
      };
      const sourceAfter = await source.repository.readCharacter(request.characterId);
      if (!sourceAfter) throw new Error("The host could not read the prepared source Rest state.");
      const sourcePrepared = {
        requestId,
        idempotencyKey: request.idempotencyKey,
        characterId: request.characterId,
        characterName: sourceProfile.characterName,
        commitRequest: {
          idempotencyKey: request.idempotencyKey,
          characterId: request.characterId,
          expectedRevision: request.expectedRevision,
          nextData: clone2(sourceAfter.data),
          event: sourceResult.receipt.event
        },
        calculation: clone2(sourceResult.calculation),
        replayed: sourceResult.replayed
      };
      const transactionId = (0, import_node_crypto6.randomUUID)();
      const sourceDelivery = {
        transactionId,
        parentIdempotencyKey: request.idempotencyKey,
        participantRole: "source",
        participantPlayerId: playerId,
        otherCharacterName: targetProfile.characterName,
        prepared: sourcePrepared
      };
      const targetDelivery = {
        transactionId,
        parentIdempotencyKey: request.idempotencyKey,
        participantRole: "target",
        participantPlayerId: targetEntry.ownerPlayerId,
        otherCharacterName: sourceProfile.characterName,
        prepared: targetPrepared
      };
      const actionNames = [...new Set(selectedTargetActions.map(({ action }) => action.name))];
      const pending = {
        transactionId,
        ownerPlayerId: playerId,
        targetPlayerId: targetEntry.ownerPlayerId,
        requestId,
        request: clone2(request),
        source: sourceDelivery,
        target: targetDelivery,
        sourceResult: clone2(sourceResult),
        sourceAcknowledgement: null,
        targetAcknowledgement: null,
        targetRequired: true,
        targetActionNames: actionNames
      };
      this.forOthersPending.set(request.idempotencyKey, pending);
      this.activeByProfile.set(sourceKey, request.idempotencyKey);
      this.activeByProfile.set(targetKey, request.idempotencyKey);
      targetEntry.repository.seed({ ...clone2(targetSnapshot), data: clone2(targetCalculation.data) });
      return this.toPreparedForOthers(pending);
    } catch (error) {
      this.resetProfileState(source);
      throw error;
    }
  }
  pendingForOthersDeliveries(playerId) {
    const result = [];
    for (const pending of this.forOthersPending.values()) {
      if (!pending.sourceAcknowledgement && pending.source.participantPlayerId === playerId) result.push(clone2(pending.source));
      if (!pending.targetAcknowledgement && pending.target.participantPlayerId === playerId) result.push(clone2(pending.target));
    }
    return result;
  }
  /** Returns the original request correlation for a still-pending coordinated transaction. */
  getForOthersPendingRequest(parentIdempotencyKey) {
    const pending = this.forOthersPending.get(parentIdempotencyKey);
    return pending ? {
      requestId: pending.requestId,
      ownerPlayerId: pending.ownerPlayerId,
      targetPlayerId: pending.targetPlayerId
    } : null;
  }
  acknowledgeForOthers(playerId, playerName, transactionId, parentIdempotencyKey, participantRole, characterId, success, updatedProfile, reason) {
    const pending = this.forOthersPending.get(parentIdempotencyKey);
    if (!pending || pending.transactionId !== transactionId) throw new Error("The coordinated For Others transaction is no longer pending.");
    const delivery = participantRole === "source" ? pending.source : pending.target;
    if (!delivery || delivery.participantPlayerId !== playerId || delivery.prepared.characterId !== characterId) {
      throw new Error("This For Others acknowledgement does not belong to the connected player and character.");
    }
    if (!success) {
      if (participantRole === "source") pending.sourceFailure = (reason || "The source character could not commit its Rest patch.").slice(0, 240);
      else pending.targetFailure = (reason || "The recipient character could not commit its Rest patch.").slice(0, 240);
      return null;
    }
    const ownedForAcknowledgement = this.profiles.get(profileKey(playerId, characterId));
    const approvedForAcknowledgement = ownedForAcknowledgement?.profile.version === 2 ? ownedForAcknowledgement.profile : null;
    if (!isRemoteRestProfile(updatedProfile) || updatedProfile.characterId !== characterId || updatedProfile.snapshot.revision === delivery.prepared.commitRequest.expectedRevision || !approvedForAcknowledgement || updatedProfile.templateId !== approvedForAcknowledgement.templateId || updatedProfile.templateFingerprint !== approvedForAcknowledgement.templateFingerprint || !sameJson(updatedProfile.snapshot.data, delivery.prepared.commitRequest.nextData)) {
      throw new Error("The player acknowledgement does not match the prepared For Others character patch or a fresh Forge revision.");
    }
    if (participantRole === "source") {
      pending.sourceAcknowledgement = clone2(updatedProfile);
      pending.sourceFailure = void 0;
    } else {
      pending.targetAcknowledgement = clone2(updatedProfile);
      pending.targetFailure = void 0;
    }
    if (!pending.sourceAcknowledgement || !pending.targetAcknowledgement) return null;
    const source = this.profiles.get(profileKey(pending.ownerPlayerId, pending.source.prepared.characterId));
    const target = this.profiles.get(profileKey(pending.targetPlayerId, pending.target.prepared.characterId));
    if (!source || !target || !source.stateApproved || !target.stateApproved) {
      throw new Error("A coordinated For Others participant lost its approved host profile before commit completion. The transaction remains locked for GM recovery.");
    }
    this.installAcknowledgedProfile(source, pending.source.prepared, pending.sourceAcknowledgement);
    this.installAcknowledgedProfile(target, pending.target.prepared, pending.targetAcknowledgement);
    const sourceReceipt = {
      ...clone2(pending.sourceResult.receipt),
      revision: pending.sourceAcknowledgement.snapshot.revision
    };
    const targetReceipt = {
      idempotencyKey: pending.target.prepared.idempotencyKey,
      characterId: pending.target.prepared.characterId,
      revision: pending.targetAcknowledgement.snapshot.revision,
      event: clone2(pending.target.prepared.commitRequest.event),
      committedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const entry = {
      eventId: sourceReceipt.event.id,
      requestId: pending.requestId,
      idempotencyKey: pending.request.idempotencyKey,
      playerId: pending.ownerPlayerId,
      playerName: playerName.slice(0, 40),
      characterId: pending.source.prepared.characterId,
      characterName: pending.source.prepared.characterName,
      buttonId: sourceReceipt.event.buttonId,
      buttonName: sourceReceipt.event.buttonName,
      receipt: sourceReceipt,
      calculation: clone2(pending.sourceResult.calculation),
      forOthers: {
        targetPlayerId: pending.targetPlayerId,
        targetCharacterId: pending.target.prepared.characterId,
        targetCharacterName: pending.target.prepared.characterName,
        actionNames: clone2(pending.targetActionNames),
        targetReceipt,
        calculation: clone2(pending.target.prepared.calculation)
      },
      createdAt: Date.parse(sourceReceipt.event.createdAt)
    };
    const committed = {
      entry,
      result: {
        receipt: sourceReceipt,
        calculation: clone2(pending.sourceResult.calculation),
        replayed: pending.source.prepared.replayed
      }
    };
    this.forOthersPending.delete(parentIdempotencyKey);
    this.activeByProfile.delete(profileKey(pending.ownerPlayerId, pending.source.prepared.characterId));
    this.activeByProfile.delete(profileKey(pending.targetPlayerId, pending.target.prepared.characterId));
    this.completed.set(parentIdempotencyKey, {
      ownerPlayerId: pending.ownerPlayerId,
      fingerprint: requestFingerprint(pending.request),
      committed: clone2(committed)
    });
    while (this.completed.size > 500) {
      const oldest = this.completed.keys().next().value;
      if (!oldest) break;
      this.completed.delete(oldest);
    }
    this.log.add(entry);
    return clone2(committed);
  }
  installAcknowledgedProfile(owned, prepared, updated) {
    const canonicalProfile = clone2(owned.profile);
    canonicalProfile.snapshot.revision = updated.snapshot.revision;
    canonicalProfile.snapshot.data = clone2(prepared.commitRequest.nextData);
    if (canonicalProfile.version === 2) {
      for (const change of prepared.calculation.resourceChanges) {
        const field = canonicalProfile.snapshot.template.fields.find((item) => item.key === change.field);
        if ((field?.type === "number" || field?.type === "rating") && Object.prototype.hasOwnProperty.call(canonicalProfile.numericFields, change.field)) {
          const tracked = isRecord9(canonicalProfile.snapshot.data.__forgeResourceValues) ? canonicalProfile.snapshot.data.__forgeResourceValues[change.field] : void 0;
          const raw = tracked ?? canonicalProfile.snapshot.data[change.field];
          if (typeof raw === "number" && Number.isFinite(raw) && Math.abs(raw) <= 1e9) canonicalProfile.numericFields[change.field] = raw;
        }
      }
    }
    const refreshed = this.createOwnedProfile(owned.ownerPlayerId, canonicalProfile, canonicalProfile.snapshot.data, true);
    owned.profile = refreshed.profile;
    owned.repository = refreshed.repository;
    owned.coordinator = refreshed.coordinator;
    owned.stateApproved = true;
  }
  acknowledge(playerId, playerName, characterId, idempotencyKey, success, updatedProfile, failureReason) {
    const completed = this.completed.get(idempotencyKey);
    if (completed) {
      if (completed.ownerPlayerId !== playerId || completed.committed.entry.characterId !== characterId) {
        throw new Error("This completed Rest transaction belongs to another player or character.");
      }
      if (!success) throw new Error("This Rest transaction was already committed and cannot be rolled back by a repeated acknowledgement.");
      return clone2(completed.committed);
    }
    const pending = this.pending.get(idempotencyKey);
    if (!pending || pending.ownerPlayerId !== playerId || pending.request.characterId !== characterId) {
      throw new Error("No matching Rest transaction is awaiting this player and character confirmation.");
    }
    const profile = this.profiles.get(profileKey(playerId, pending.request.characterId));
    const key = profileKey(playerId, pending.request.characterId);
    if (!success) {
      pending.lastFailure = (failureReason?.trim() || "The player could not persist the Rest changes in its local Statblock Forge.").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 240);
      throw new Error(`${pending.lastFailure} The prepared Rest remains pending; no shared Rest event was published.`);
    }
    if (!isRemoteRestProfile(updatedProfile) || updatedProfile.characterId !== pending.request.characterId || updatedProfile.snapshot.revision === pending.request.expectedRevision || profile?.profile.version === 2 && (updatedProfile.templateId !== profile.profile.templateId || updatedProfile.templateFingerprint !== profile.profile.templateFingerprint) || !sameJson(updatedProfile.snapshot.data, pending.prepared.commitRequest.nextData)) {
      throw new Error("The player acknowledgement does not match the host-prepared Rest state or a fresh Forge revision.");
    }
    this.pending.delete(idempotencyKey);
    this.activeByProfile.delete(key);
    if (profile) {
      const canonicalProfile = clone2(profile.profile);
      canonicalProfile.snapshot.revision = updatedProfile.snapshot.revision;
      canonicalProfile.snapshot.data = clone2(pending.prepared.commitRequest.nextData);
      canonicalProfile.characterName = updatedProfile.characterName;
      if (canonicalProfile.version === 2) {
        for (const change of pending.result.receipt.event.resourceChanges) {
          const field = canonicalProfile.snapshot.template.fields.find((item) => item.key === change.field);
          if ((field?.type === "number" || field?.type === "rating") && Object.prototype.hasOwnProperty.call(canonicalProfile.numericFields, change.field)) {
            const tracked = isRecord9(canonicalProfile.snapshot.data.__forgeResourceValues) ? canonicalProfile.snapshot.data.__forgeResourceValues[change.field] : void 0;
            const raw = tracked ?? canonicalProfile.snapshot.data[change.field];
            if (typeof raw === "number" && Number.isFinite(raw) && Math.abs(raw) <= 1e9) canonicalProfile.numericFields[change.field] = raw;
          }
        }
      }
      const remainedApproved = profile.stateApproved;
      const refreshed = this.createOwnedProfile(playerId, canonicalProfile, canonicalProfile.snapshot.data, remainedApproved);
      profile.profile = refreshed.profile;
      profile.repository = refreshed.repository;
      profile.coordinator = refreshed.coordinator;
      profile.stateApproved = remainedApproved;
    }
    const receipt = {
      ...pending.result.receipt,
      revision: updatedProfile.snapshot.revision
    };
    const entry = {
      eventId: receipt.event.id,
      requestId: pending.requestId,
      idempotencyKey,
      playerId,
      playerName: playerName.slice(0, 40),
      characterId: pending.request.characterId,
      characterName: pending.prepared.characterName,
      buttonId: receipt.event.buttonId,
      buttonName: receipt.event.buttonName,
      receipt,
      calculation: pending.result.calculation,
      createdAt: Date.parse(receipt.event.createdAt)
    };
    const committed = {
      entry,
      result: { ...pending.result, receipt, replayed: pending.prepared.replayed }
    };
    this.completed.set(idempotencyKey, { ownerPlayerId: playerId, fingerprint: requestFingerprint(pending.request), committed: clone2(committed) });
    while (this.completed.size > 500) {
      const oldest = this.completed.keys().next().value;
      if (!oldest) break;
      this.completed.delete(oldest);
    }
    this.log.add(entry);
    return clone2(committed);
  }
  setPlayerName(playerId, displayName) {
    for (const [idempotencyKey, value] of this.completed) {
      if (value.ownerPlayerId !== playerId || value.committed.entry.playerName === displayName) continue;
      value.committed.entry.playerName = displayName;
      this.completed.set(idempotencyKey, value);
    }
  }
  pendingForPlayer(playerId) {
    return [...this.pending.values()].filter((item) => item.ownerPlayerId === playerId).map((item) => clone2(item.prepared));
  }
  /** Summarizes unresolved prepared operations without exposing patches or character data. */
  listPendingOperations() {
    const result = [];
    for (const pending of this.pending.values()) {
      result.push({
        kind: "rest",
        requestId: pending.requestId,
        idempotencyKey: pending.prepared.idempotencyKey,
        transactionId: null,
        createdAt: Date.parse(pending.prepared.commitRequest.event.createdAt) || 0,
        sourcePlayerId: pending.ownerPlayerId,
        sourceCharacterId: pending.prepared.characterId,
        sourceCharacterName: pending.prepared.characterName,
        sourceAcknowledged: false,
        sourceFailure: pending.lastFailure ?? null,
        targetPlayerId: null,
        targetCharacterId: null,
        targetCharacterName: null,
        targetAcknowledged: null,
        targetFailure: null
      });
    }
    for (const pending of this.forOthersPending.values()) {
      result.push({
        kind: "for-others",
        requestId: pending.requestId,
        idempotencyKey: pending.request.idempotencyKey,
        transactionId: pending.transactionId,
        createdAt: Date.parse(pending.source.prepared.commitRequest.event.createdAt) || 0,
        sourcePlayerId: pending.ownerPlayerId,
        sourceCharacterId: pending.source.prepared.characterId,
        sourceCharacterName: pending.source.prepared.characterName,
        sourceAcknowledged: pending.sourceAcknowledgement !== null,
        sourceFailure: pending.sourceFailure ?? null,
        targetPlayerId: pending.targetPlayerId,
        targetCharacterId: pending.target.prepared.characterId,
        targetCharacterName: pending.target.prepared.characterName,
        targetAcknowledged: pending.targetAcknowledgement !== null,
        targetFailure: pending.targetFailure ?? null
      });
    }
    return result.sort((left, right) => left.createdAt - right.createdAt).map((item) => clone2(item));
  }
  getLog() {
    return this.log.list();
  }
  exportState() {
    return {
      version: 4,
      profiles: [...this.profiles.values()].map((owned) => ({ playerId: owned.ownerPlayerId, profile: clone2(owned.profile), stateApproved: owned.stateApproved })),
      stateProposals: [...this.stateProposals.values()].map((proposal) => clone2(proposal)),
      forOthersGrants: this.listForOthersGrants(),
      pending: [...this.pending.values()].map((item) => clone2(item)),
      completed: [...this.completed.entries()].map(([idempotencyKey, value]) => ({ idempotencyKey, ...clone2(value) })),
      forOthersPending: [...this.forOthersPending.values()].map((item) => clone2(item)),
      log: this.log.list()
    };
  }
  restoreState(value) {
    if (!isRecord9(value) || value.version !== 1 && value.version !== 2 && value.version !== 3 && value.version !== 4 || !Array.isArray(value.profiles) || value.version >= 2 && !Array.isArray(value.stateProposals) || value.version >= 3 && !Array.isArray(value.forOthersGrants) || value.version === 4 && !Array.isArray(value.forOthersPending) || !Array.isArray(value.pending) || !Array.isArray(value.completed) || !Array.isArray(value.log) || value.profiles.length > 256 || Array.isArray(value.stateProposals) && value.stateProposals.length > 256 || value.pending.length > 64 || value.completed.length > 500 || Array.isArray(value.forOthersPending) && value.forOthersPending.length > 64 || value.log.length > 500) {
      throw new Error("Persisted Rest authority data is invalid or uses an unsupported schema. It was not discarded.");
    }
    const profiles = /* @__PURE__ */ new Map();
    for (const item of value.profiles) {
      if (!isRecord9(item) || !validText(item.playerId, 128) || !isPersistedRemoteRestProfile(item.profile)) {
        throw new Error("Persisted Rest profile data is invalid. Host recovery was stopped to avoid losing pending operations.");
      }
      const persistedProfile = item.profile;
      const key = profileKey(item.playerId, persistedProfile.characterId);
      const characterAlias = persistedProfile.characterId;
      const aliasCollision = [...profiles.entries()].some(([profileEntryKey, owned]) => profileEntryKey !== key && owned.profile.characterId === characterAlias);
      if (profiles.has(key)) throw new Error("Persisted Rest profiles contain a duplicate player/character pair.");
      if (aliasCollision) throw new Error("Persisted Rest profiles contain a duplicate opaque character alias across players.");
      const stateApproved = value.version >= 2 && item.stateApproved === true;
      profiles.set(key, this.createOwnedProfile(item.playerId, persistedProfile, void 0, stateApproved));
    }
    const stateProposals = /* @__PURE__ */ new Map();
    if (value.version >= 2) {
      for (const proposal of value.stateProposals) {
        if (!isRestStateApprovalProposal(proposal)) throw new Error("Persisted Rest state approval proposal is invalid.");
        const key = profileKey(proposal.ownerPlayerId, proposal.profile.characterId);
        const aliasCollision = [...profiles.entries()].some(([profileEntryKey, owned]) => profileEntryKey !== key && owned.profile.characterId === proposal.profile.characterId) || [...stateProposals.entries()].some(([proposalEntryKey, existing]) => proposalEntryKey !== key && existing.profile.characterId === proposal.profile.characterId);
        if (stateProposals.has(key) || aliasCollision) throw new Error("Persisted Rest state proposals contain a duplicate character alias.");
        stateProposals.set(key, clone2(proposal));
      }
    }
    const grants = /* @__PURE__ */ new Map();
    if (value.version >= 3) {
      for (const rawGrant of value.forOthersGrants) {
        if (!isForOthersGrant(rawGrant)) throw new Error("Persisted For Others grant is invalid.");
        const source = profiles.get(profileKey(rawGrant.sourcePlayerId, rawGrant.sourceCharacterId));
        const target = profiles.get(profileKey(rawGrant.targetPlayerId, rawGrant.targetCharacterId));
        const sourceButtons = source?.profile.version === 2 ? readRestButtons(source.profile.snapshot.template.recovery) : { buttons: [], issues: [{ path: "recovery", code: "missing-source", message: "missing" }] };
        const sourceAllowsForOthers = sourceButtons.issues.length === 0 && sourceButtons.buttons.some((button2) => button2.choices?.some((choice) => choice.actions.some((action) => action.forOthers === true)));
        if (!source?.stateApproved || source.profile.version !== 2 || !target?.stateApproved || target.profile.version !== 2 || source.ownerPlayerId === target.ownerPlayerId || rawGrant.sourceCharacterId === rawGrant.targetCharacterId || !sourceAllowsForOthers || source.profile.templateId !== rawGrant.templateId || target.profile.templateId !== rawGrant.templateId || source.profile.templateFingerprint !== rawGrant.templateFingerprint || target.profile.templateFingerprint !== rawGrant.templateFingerprint) {
          throw new Error("Persisted For Others grant no longer matches its approved character profiles or source Template action.");
        }
        const key = forOthersGrantKey(rawGrant.sourcePlayerId, rawGrant.sourceCharacterId, rawGrant.targetPlayerId, rawGrant.targetCharacterId);
        if (grants.has(key)) throw new Error("Persisted For Others grants contain a duplicate permission.");
        grants.set(key, clone2(rawGrant));
      }
    }
    const pending = /* @__PURE__ */ new Map();
    const activeByProfile = /* @__PURE__ */ new Map();
    for (const item of value.pending) {
      if (!isRecord9(item) || !validText(item.ownerPlayerId, 128) || !validText(item.requestId, 100) || !isRemoteRestRequest(item.request) || !isPreparedRemoteRest(item.prepared) || !isRecord9(item.result) || !isRestTransactionReceipt(item.result.receipt) || !isCalculation(item.result.calculation) || typeof item.result.replayed !== "boolean" || item.lastFailure !== void 0 && (typeof item.lastFailure !== "string" || item.lastFailure.length > 240)) {
        throw new Error("Persisted pending Rest data is invalid. Host recovery was stopped to avoid rerolling a prepared Rest.");
      }
      const request = item.request;
      const prepared = item.prepared;
      if (prepared.idempotencyKey !== request.idempotencyKey || prepared.requestId !== item.requestId || prepared.characterId !== request.characterId || prepared.commitRequest.expectedRevision !== request.expectedRevision || item.result.receipt.idempotencyKey !== request.idempotencyKey) {
        throw new Error("Persisted pending Rest data failed its consistency checks.");
      }
      const key = profileKey(item.ownerPlayerId, request.characterId);
      const owned = profiles.get(key);
      if (!owned || activeByProfile.has(key)) throw new Error("Persisted pending Rest data has no unique matching player profile.");
      owned.repository.seed({ ...clone2(owned.profile.snapshot), data: clone2(prepared.commitRequest.nextData) });
      pending.set(request.idempotencyKey, {
        ownerPlayerId: item.ownerPlayerId,
        requestId: item.requestId,
        request: clone2(request),
        prepared: clone2(prepared),
        result: clone2(item.result),
        ...typeof item.lastFailure === "string" ? { lastFailure: item.lastFailure } : {}
      });
      activeByProfile.set(key, request.idempotencyKey);
    }
    const forOthersPending = /* @__PURE__ */ new Map();
    if (value.version === 4) {
      for (const raw of value.forOthersPending) {
        if (!isPendingForOthersRest(raw)) {
          throw new Error("Persisted coordinated For Others transaction is invalid. Host recovery was stopped to avoid applying only one character patch.");
        }
        const item = clone2(raw);
        const sourceKey = profileKey(item.ownerPlayerId, item.source.prepared.characterId);
        const targetKey = profileKey(item.targetPlayerId, item.target.prepared.characterId);
        const source = profiles.get(sourceKey);
        const target = profiles.get(targetKey);
        const sourceProfile = source?.profile.version === 2 ? source.profile : null;
        const targetProfile = target?.profile.version === 2 ? target.profile : null;
        if (!source?.stateApproved || !target?.stateApproved || !sourceProfile || !targetProfile || sourceKey === targetKey || item.source.prepared.commitRequest.expectedRevision !== item.request.expectedRevision || item.target.prepared.commitRequest.expectedRevision !== targetProfile.snapshot.revision || sourceProfile.templateId !== targetProfile.templateId || sourceProfile.templateFingerprint !== targetProfile.templateFingerprint || activeByProfile.has(sourceKey) || activeByProfile.has(targetKey) || pending.has(item.request.idempotencyKey) || forOthersPending.has(item.request.idempotencyKey)) {
          throw new Error("Persisted coordinated For Others transaction no longer matches two unique approved profiles. Recovery was stopped to prevent a split character state.");
        }
        source.repository.seed({ ...clone2(sourceProfile.snapshot), data: clone2(item.source.prepared.commitRequest.nextData) });
        target.repository.seed({ ...clone2(targetProfile.snapshot), data: clone2(item.target.prepared.commitRequest.nextData) });
        forOthersPending.set(item.request.idempotencyKey, item);
        activeByProfile.set(sourceKey, item.request.idempotencyKey);
        activeByProfile.set(targetKey, item.request.idempotencyKey);
      }
    }
    const completed = /* @__PURE__ */ new Map();
    for (const item of value.completed) {
      if (!isRecord9(item) || !validText(item.idempotencyKey, 128) || !validText(item.ownerPlayerId, 128) || typeof item.fingerprint !== "string" || item.fingerprint.length > 2e4 || !isCommittedRemoteRest(item.committed) || item.committed.entry.idempotencyKey !== item.idempotencyKey) {
        throw new Error("Persisted completed Rest data is invalid.");
      }
      if (completed.has(item.idempotencyKey)) throw new Error("Persisted completed Rest data contains duplicate transaction IDs.");
      completed.set(item.idempotencyKey, {
        ownerPlayerId: item.ownerPlayerId,
        fingerprint: item.fingerprint,
        committed: clone2(item.committed)
      });
    }
    const logEntries = [];
    for (const entry of value.log) {
      if (!isSharedRestLogEntry(entry)) throw new Error("Persisted Rest Log contains an invalid entry.");
      logEntries.push(clone2(entry));
    }
    this.profiles.clear();
    this.stateProposals.clear();
    this.pending.clear();
    this.forOthersPending.clear();
    this.completed.clear();
    this.activeByProfile.clear();
    this.forOthersGrants.clear();
    this.log.clear();
    for (const [key, owned] of profiles) this.profiles.set(key, owned);
    for (const [key, proposal] of stateProposals) this.stateProposals.set(key, proposal);
    for (const [key, operation] of pending) this.pending.set(key, operation);
    for (const [key, operation] of forOthersPending) this.forOthersPending.set(key, operation);
    for (const [key, operation] of completed) this.completed.set(key, operation);
    for (const [key, idempotencyKey] of activeByProfile) this.activeByProfile.set(key, idempotencyKey);
    for (const [key, grant] of grants) this.forOthersGrants.set(key, grant);
    for (const entry of logEntries) this.log.add(entry);
  }
  removePlayer(playerId) {
    if ([...this.forOthersPending.values()].some((item) => item.ownerPlayerId === playerId || item.targetPlayerId === playerId)) {
      throw new Error("This player participates in a coordinated For Others Rest that is not fully committed. Resolve the pending two-character transaction before removing the player.");
    }
    for (const [key, proposal] of this.stateProposals) if (proposal.ownerPlayerId === playerId) this.stateProposals.delete(key);
    for (const [key, owned] of this.profiles) {
      if (owned.ownerPlayerId === playerId) this.profiles.delete(key);
    }
    for (const [idempotencyKey, item] of this.pending) {
      if (item.ownerPlayerId !== playerId) continue;
      this.pending.delete(idempotencyKey);
      this.activeByProfile.delete(profileKey(playerId, item.request.characterId));
    }
    for (const [key, grant] of this.forOthersGrants) {
      if (grant.sourcePlayerId === playerId || grant.targetPlayerId === playerId) this.forOthersGrants.delete(key);
    }
  }
  clearActiveState() {
    this.profiles.clear();
    this.stateProposals.clear();
    this.pending.clear();
    this.forOthersPending.clear();
    this.completed.clear();
    this.activeByProfile.clear();
    this.forOthersGrants.clear();
  }
  clear() {
    this.profiles.clear();
    this.stateProposals.clear();
    this.pending.clear();
    this.forOthersPending.clear();
    this.completed.clear();
    this.activeByProfile.clear();
    this.forOthersGrants.clear();
    this.log.clear();
  }
  resetProfileState(owned) {
    const repository = new InMemoryRestStateRepository();
    repository.seed(clone2(owned.profile.snapshot));
    owned.repository = repository;
    owned.coordinator = new RestTransactionCoordinator(repository, {
      authorize: async (actorId, characterId) => actorId === owned.ownerPlayerId && characterId === owned.profile.characterId,
      resolveNumericField: (fieldKey) => {
        const value = owned.profile.numericFields[fieldKey];
        return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e9 ? value : null;
      },
      roll: (formula) => {
        const parsed = parseForgeRawFormula(formula);
        if (!parsed.ok) return null;
        try {
          return rollParsedFormula(parsed).total;
        } catch {
          return null;
        }
      }
    });
  }
};

// src/server/verification/verifiedCharacterProfiles.ts
var import_node_crypto7 = require("node:crypto");

// src/core/formula/references.ts
var EXPLICIT_AT = /^@([A-Za-z_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?(?:\.[A-Za-z0-9_]+)*)/;
var BRACED_PATH = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
var BARE_RESERVED = /* @__PURE__ */ new Set(["d", "kh", "kl", "dh", "dl", "k", "h", "l", "r", "ro", "rr", "x", "xo", "cs", "cf", "adv", "dis", "true", "false"]);
function resolveForgeReferences(source, resolve, declaredFieldKeys = [], wrapValues = false) {
  const keys = [...new Set(declaredFieldKeys)].filter((key) => /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key) && !BARE_RESERVED.has(key.toLowerCase())).sort((a, b) => b.length - a.length);
  const used = [];
  let result = "";
  let cursor = 0;
  const append = (path) => {
    used.push(path);
    const value = resolve(path);
    if (value === null || value === void 0) return { ok: false, field: path, reason: "missing" };
    const numeric = typeof value === "boolean" ? value ? 1 : 0 : value;
    if (!Number.isSafeInteger(numeric)) return { ok: false, field: path, reason: "not-integer" };
    result += wrapValues ? `(${numeric})` : String(numeric);
    return null;
  };
  while (cursor < source.length) {
    const character = source[cursor] ?? "";
    if (character === "[") {
      const close = source.indexOf("]", cursor);
      const end = close < 0 ? source.length : close + 1;
      result += source.slice(cursor, end);
      cursor = end;
      continue;
    }
    if (character === "{") {
      const close = source.indexOf("}", cursor + 1);
      if (close >= 0) {
        const path = source.slice(cursor + 1, close);
        if (BRACED_PATH.test(path)) {
          const error = append(path);
          if (error) return error;
          cursor = close + 1;
          continue;
        }
      }
      result += character;
      cursor += 1;
      continue;
    }
    if (character === "@") {
      const match = EXPLICIT_AT.exec(source.slice(cursor));
      if (match?.[1]) {
        let path = match[1];
        let consumed = match[0].length;
        if (resolve(path) === void 0) {
          const split = path.match(/^(.+?)(d(?:\d|%|f).*)$/i);
          if (split && resolve(split[1]) !== void 0) {
            path = split[1];
            consumed = 1 + path.length;
          }
        }
        const error = append(path);
        if (error) return error;
        cursor += consumed;
        continue;
      }
    }
    const previous = cursor > 0 ? source[cursor - 1] ?? "" : "";
    if (/[A-Za-z_]/.test(character) && (cursor === 0 || !/[A-Za-z0-9_.-]/.test(previous))) {
      let matched = "";
      for (const key of keys) {
        if (!source.startsWith(key, cursor)) continue;
        const after = source[cursor + key.length] ?? "";
        if (/[A-Za-z0-9_-]/.test(after) || after === "(") continue;
        matched = key;
        break;
      }
      if (matched) {
        let path = matched;
        let end = cursor + matched.length;
        while (source[end] === ".") {
          const segment = /^[A-Za-z0-9_]+/.exec(source.slice(end + 1));
          if (!segment) break;
          path += `.${segment[0]}`;
          end += segment[0].length + 1;
        }
        const error = append(path);
        if (error) return error;
        cursor = end;
        continue;
      }
    }
    result += character;
    cursor += 1;
  }
  result = result.replace(/([0-9)])\s+(?=[dD](?:\d|%|[fF]))/g, "$1");
  return { ok: true, formula: result, references: used };
}

// src/server/verification/verifiedCharacterProfiles.ts
var MAX_FIELDS = 64;
var MAX_PROFILE_BYTES2 = 8 * 1024;
var MAX_PROPOSALS = 64;
var MAX_APPROVED_PROFILES = 128;
var MAX_TRUSTED_TEMPLATES = 256;
var PROFILE_KEY = (playerId, characterId) => `${playerId}\0${characterId}`;
function isRecord10(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function boundedText2(value, maximum) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value);
}
function hasOnlyKeys(value, allowed) {
  const keys = new Set(allowed);
  return Object.keys(value).every((key) => keys.has(key));
}
function isReferenceValues(value, expectedKeys) {
  if (!isRecord10(value) || Object.keys(value).length !== expectedKeys.length) return false;
  const expected = new Set(expectedKeys);
  return Object.entries(value).every(([key, item]) => expected.has(key) && Number.isSafeInteger(item) && Math.abs(Number(item)) <= 1e9);
}
function isReferenceCandidateValues(value, allowedKeys) {
  if (!isRecord10(value) || Object.keys(value).length > allowedKeys.length) return false;
  const allowed = new Set(allowedKeys);
  return Object.entries(value).every(([key, item]) => allowed.has(key) && Number.isSafeInteger(item) && Math.abs(Number(item)) <= 1e9);
}
function candidateMapsMatch(left, right) {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index] && left[key] === right[key]);
}
function validateTemplateDiceFields(contract) {
  if (contract.diceFields.length > MAX_FIELDS) {
    throw new Error("The matching GM Template exceeds the supported Dice Field limit.");
  }
  const fields = [];
  const fieldKeys = new Set(contract.fieldKeys);
  const seen = /* @__PURE__ */ new Set();
  for (const field of contract.diceFields) {
    if (!fieldKeys.has(field.fieldKey) || seen.has(field.fieldKey)) throw new Error("The GM Template contains duplicate or unknown Dice Field keys.");
    seen.add(field.fieldKey);
    const sampleValues = Object.fromEntries(field.references.map((reference) => [reference, 1]));
    const declaredRoots = contract.fieldKeys;
    const resolved = resolveForgeReferences(field.formula, (path) => sampleValues[path], declaredRoots, true);
    const parsed = resolved.ok ? parseForgeDiceFormula(resolved.formula) : null;
    if (!parsed?.ok) {
      throw new Error(`The Dice Field formula in the GM Template is invalid: ${field.label}.`);
    }
    if (parsed.requestedAdvantage && !contract.diceSet[parsed.requestedAdvantage]) {
      throw new Error(`The ${contract.diceSet.name} Dice Set does not define ${parsed.requestedAdvantage} for ${field.label}.`);
    }
    fields.push({ fieldKey: field.fieldKey, label: field.label, hostFormula: field.formula, references: [...field.references] });
  }
  return fields;
}
function isCharacterVerificationProposalInput(value) {
  if (!isRecord10(value) || !hasOnlyKeys(value, ["version", "characterId", "characterName", "sourceRevision", "templateId", "templateFingerprint", "referenceValues", "sourceProof"]) || value.version !== 3 || !isOpaqueCharacterId(value.characterId) || !boundedText2(value.characterName, 80) || !boundedText2(value.sourceRevision, 128) || !boundedText2(value.templateId, 128) || typeof value.templateFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.templateFingerprint) || !isRecord10(value.referenceValues) || Object.keys(value.referenceValues).length > MAX_FIELDS * 4 || Object.entries(value.referenceValues).some(([key, item]) => !boundedText2(key, 120) || !Number.isSafeInteger(item) || Math.abs(Number(item)) > 1e9)) return false;
  const proof = value.sourceProof;
  if (!isRecord10(proof) || !hasOnlyKeys(proof, ["challengeId", "nonce", "issuedAt", "digest"]) || !boundedText2(proof.challengeId, 100) || typeof proof.nonce !== "string" || !/^[a-f0-9]{64}$/.test(proof.nonce) || typeof proof.issuedAt !== "number" || !Number.isFinite(proof.issuedAt) || typeof proof.digest !== "string" || !/^[a-f0-9]{64}$/.test(proof.digest)) return false;
  return new TextEncoder().encode(JSON.stringify(value)).length <= MAX_PROFILE_BYTES2;
}
function isHostField(value) {
  if (!isRecord10(value) || !hasOnlyKeys(value, ["fieldKey", "label", "hostFormula", "references"]) || !boundedText2(value.fieldKey, 100) || !boundedText2(value.label, 80) || typeof value.hostFormula !== "string" || value.hostFormula.length < 1 || value.hostFormula.length > 500 || !Array.isArray(value.references) || value.references.length > 80 || value.references.some((item) => !boundedText2(item, 120))) return false;
  return true;
}
function isProposal(value) {
  if (!isRecord10(value) || !hasOnlyKeys(value, ["proposalId", "ownerPlayerId", "playerName", "submittedAt", "profile", "hostFields", "candidateValues", "sourceEvidence"]) || !boundedText2(value.proposalId, 100) || !boundedText2(value.ownerPlayerId, 128) || !boundedText2(value.playerName, 40) || typeof value.submittedAt !== "number" || !Number.isFinite(value.submittedAt) || !isCharacterVerificationProposalInput(value.profile) || !Array.isArray(value.hostFields) || value.hostFields.length > MAX_FIELDS || !value.hostFields.every(isHostField) || !isRecord10(value.candidateValues) || !isRecord10(value.sourceEvidence) || !hasOnlyKeys(value.sourceEvidence, ["challengeId", "digest", "issuedAt", "verifiedAt"]) || !boundedText2(value.sourceEvidence.challengeId, 100) || typeof value.sourceEvidence.digest !== "string" || !/^[a-f0-9]{64}$/.test(value.sourceEvidence.digest) || typeof value.sourceEvidence.issuedAt !== "number" || !Number.isFinite(value.sourceEvidence.issuedAt) || typeof value.sourceEvidence.verifiedAt !== "number" || !Number.isFinite(value.sourceEvidence.verifiedAt)) return false;
  const references = [...new Set(value.hostFields.flatMap((field) => field.references))].sort();
  return new Set(value.hostFields.map((field) => field.fieldKey)).size === value.hostFields.length && isReferenceCandidateValues(value.candidateValues, references) && candidateMapsMatch(value.profile.referenceValues, value.candidateValues);
}
function isApproved(value) {
  if (!isRecord10(value) || !hasOnlyKeys(value, ["profileId", "ownerPlayerId", "playerName", "characterId", "characterName", "sourceRevision", "templateId", "templateName", "templateFingerprint", "fieldKeys", "fields", "authoritativeValues", "sourceEvidence", "verificationMode", "approvedAt"]) || !boundedText2(value.profileId, 100) || !boundedText2(value.ownerPlayerId, 128) || !boundedText2(value.playerName, 40) || !isOpaqueCharacterId(value.characterId) || !boundedText2(value.characterName, 80) || !boundedText2(value.sourceRevision, 128) || !boundedText2(value.templateId, 128) || !boundedText2(value.templateName, 120) || typeof value.templateFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.templateFingerprint) || !Array.isArray(value.fieldKeys) || value.fieldKeys.length > 128 || value.fieldKeys.some((key) => !boundedText2(key, 100)) || !Array.isArray(value.fields) || value.fields.length > MAX_FIELDS || !value.fields.every(isHostField) || value.sourceEvidence !== void 0 && value.sourceEvidence !== null && (!isRecord10(value.sourceEvidence) || !hasOnlyKeys(value.sourceEvidence, ["challengeId", "digest", "issuedAt", "verifiedAt"]) || !boundedText2(value.sourceEvidence.challengeId, 100) || typeof value.sourceEvidence.digest !== "string" || !/^[a-f0-9]{64}$/.test(value.sourceEvidence.digest) || typeof value.sourceEvidence.issuedAt !== "number" || !Number.isFinite(value.sourceEvidence.issuedAt) || typeof value.sourceEvidence.verifiedAt !== "number" || !Number.isFinite(value.sourceEvidence.verifiedAt)) || value.verificationMode !== "template-match-gm-values" || typeof value.approvedAt !== "number" || !Number.isFinite(value.approvedAt)) return false;
  const fields = value.fields;
  const references = [...new Set(fields.flatMap((field) => field.references))].sort();
  return new Set(fields.map((field) => field.fieldKey)).size === fields.length && new Set(value.fieldKeys).size === value.fieldKeys.length && isReferenceValues(value.authoritativeValues, references);
}
var VerifiedCharacterProfileRegistry = class {
  proposals = /* @__PURE__ */ new Map();
  approved = /* @__PURE__ */ new Map();
  trustedTemplates = /* @__PURE__ */ new Map();
  challenges = new CharacterVerificationChallengeRegistry();
  issueChallenge(ownerPlayerId) {
    return this.challenges.issue(ownerPlayerId);
  }
  syncTrustedTemplates(contracts) {
    if (!Array.isArray(contracts) || contracts.length > MAX_TRUSTED_TEMPLATES || !contracts.every((item) => isForgeTemplateRollContract(item) && item.diceSetAvailable === true)) {
      throw new Error("The GM Statblock Forge returned an invalid or oversized Template contract catalog.");
    }
    const next = /* @__PURE__ */ new Map();
    for (const contract of contracts) {
      if (next.has(contract.templateId)) throw new Error(`The GM Vault contains duplicate Template IDs: ${contract.templateId}.`);
      validateTemplateDiceFields(contract);
      next.set(contract.templateId, structuredClone(contract));
    }
    let added = 0;
    let updated = 0;
    let removed = 0;
    const changedIds = /* @__PURE__ */ new Set();
    for (const [id, contract] of next) {
      const previous = this.trustedTemplates.get(id);
      if (!previous) added += 1;
      else {
        const templateDefinitionChanged = previous.fingerprint !== contract.fingerprint;
        const diceSetChanged = previous.diceSetFingerprint !== contract.diceSetFingerprint;
        if (templateDefinitionChanged || diceSetChanged) updated += 1;
        if (templateDefinitionChanged) changedIds.add(id);
      }
    }
    for (const [id] of this.trustedTemplates) if (!next.has(id)) {
      removed += 1;
      changedIds.add(id);
    }
    let revokedProfiles = 0;
    for (const [key, profile] of this.approved) {
      const current = next.get(profile.templateId);
      if (!current || current.fingerprint !== profile.templateFingerprint || changedIds.has(profile.templateId)) {
        this.approved.delete(key);
        revokedProfiles += 1;
      }
    }
    for (const [id, proposal] of this.proposals) {
      const current = next.get(proposal.profile.templateId);
      if (!current || current.fingerprint !== proposal.profile.templateFingerprint || changedIds.has(proposal.profile.templateId)) {
        this.proposals.delete(id);
      }
    }
    this.trustedTemplates.clear();
    for (const [id, contract] of next) this.trustedTemplates.set(id, contract);
    return { added, updated, removed, revokedProfiles };
  }
  listTrustedTemplates() {
    return [...this.trustedTemplates.values()].map((contract) => structuredClone(contract));
  }
  getTrustedTemplate(templateId) {
    const contract = this.trustedTemplates.get(templateId);
    return contract ? structuredClone(contract) : null;
  }
  propose(ownerPlayerId, playerName, profile) {
    if (!boundedText2(ownerPlayerId, 128) || !boundedText2(playerName, 40) || !isCharacterVerificationProposalInput(profile)) {
      throw new Error("The character verification request is invalid or contains unsupported reference values.");
    }
    const contract = this.trustedTemplates.get(profile.templateId);
    if (!contract) {
      const id = profile.templateId.slice(0, 72);
      throw new Error(`Template ID "${id}" is not in the GM's active trusted session catalog. It may be installed but not selected. Refresh Session Templates, select this ID, and apply the catalog.`);
    }
    if (contract.fingerprint !== profile.templateFingerprint) {
      throw new Error("The Template ID exists on the GM computer, but its execution fingerprint differs. The player and GM must use the same Template version.");
    }
    const hostFields = validateTemplateDiceFields(contract);
    const references = [...new Set(hostFields.flatMap((field) => field.references))].sort();
    if (!isReferenceCandidateValues(profile.referenceValues, references)) {
      throw new Error("The submitted candidate values contain unsupported or unrelated references. Refresh the character profile and try again.");
    }
    if (profile.templateId !== contract.templateId) throw new Error("Template identity mismatch.");
    const sourceEvidence = this.challenges.verifyAndConsume(ownerPlayerId, profile, profile.sourceProof);
    const key = PROFILE_KEY(ownerPlayerId, profile.characterId);
    const replacedProposalIds = [...this.proposals.values()].filter((proposal2) => PROFILE_KEY(proposal2.ownerPlayerId, proposal2.profile.characterId) === key).map((proposal2) => proposal2.proposalId);
    if (replacedProposalIds.length === 0 && this.proposals.size >= MAX_PROPOSALS) {
      throw new Error("The host has too many pending character profile proposals. Resolve existing proposals first.");
    }
    for (const id of replacedProposalIds) this.proposals.delete(id);
    this.approved.delete(key);
    const proposal = {
      proposalId: (0, import_node_crypto7.randomUUID)(),
      ownerPlayerId,
      playerName,
      submittedAt: Date.now(),
      profile: structuredClone(profile),
      hostFields,
      candidateValues: structuredClone(profile.referenceValues),
      sourceEvidence
    };
    this.proposals.set(proposal.proposalId, proposal);
    return structuredClone(proposal);
  }
  approve(proposalId, authoritativeValues = {}) {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) throw new Error("This character profile proposal is no longer pending.");
    const contract = this.trustedTemplates.get(proposal.profile.templateId);
    if (!contract || contract.fingerprint !== proposal.profile.templateFingerprint) {
      throw new Error("The GM Template changed or is no longer installed. Refresh the Template catalog and ask the player to submit again.");
    }
    const references = [...new Set(proposal.hostFields.flatMap((field) => field.references))].sort();
    if (!isReferenceValues(authoritativeValues, references)) {
      throw new Error("Confirm exactly one safe integer value for every Field referenced by the matching GM Template.");
    }
    const key = PROFILE_KEY(proposal.ownerPlayerId, proposal.profile.characterId);
    const approved = {
      profileId: (0, import_node_crypto7.randomUUID)(),
      ownerPlayerId: proposal.ownerPlayerId,
      playerName: proposal.playerName,
      characterId: proposal.profile.characterId,
      characterName: proposal.profile.characterName,
      sourceRevision: proposal.profile.sourceRevision,
      templateId: contract.templateId,
      templateName: contract.templateName,
      templateFingerprint: contract.fingerprint,
      fieldKeys: [...contract.fieldKeys],
      fields: structuredClone(proposal.hostFields),
      authoritativeValues: structuredClone(authoritativeValues),
      sourceEvidence: structuredClone(proposal.sourceEvidence),
      verificationMode: "template-match-gm-values",
      approvedAt: Date.now()
    };
    if (!this.approved.has(key) && this.approved.size >= MAX_APPROVED_PROFILES) {
      throw new Error("The host has reached the approved character profile limit.");
    }
    this.approved.set(key, approved);
    this.proposals.delete(proposalId);
    return structuredClone(approved);
  }
  reject(proposalId) {
    return this.proposals.delete(proposalId);
  }
  revoke(ownerPlayerId, characterId) {
    let removed = this.approved.delete(PROFILE_KEY(ownerPlayerId, characterId));
    for (const [id, proposal] of this.proposals) {
      if (proposal.ownerPlayerId === ownerPlayerId && proposal.profile.characterId === characterId) {
        this.proposals.delete(id);
        removed = true;
      }
    }
    return removed;
  }
  removePlayer(ownerPlayerId) {
    this.challenges.clearPlayer(ownerPlayerId);
    for (const [id, proposal] of this.proposals) if (proposal.ownerPlayerId === ownerPlayerId) this.proposals.delete(id);
    for (const [key, profile] of this.approved) if (profile.ownerPlayerId === ownerPlayerId) this.approved.delete(key);
  }
  getProposal(proposalId) {
    const proposal = this.proposals.get(proposalId);
    return proposal ? structuredClone(proposal) : null;
  }
  listProposals() {
    return [...this.proposals.values()].map((item) => structuredClone(item));
  }
  listApproved(ownerPlayerId) {
    return [...this.approved.values()].filter((profile) => ownerPlayerId === void 0 || profile.ownerPlayerId === ownerPlayerId).map((item) => structuredClone(item));
  }
  getApproved(ownerPlayerId, characterId) {
    const profile = this.approved.get(PROFILE_KEY(ownerPlayerId, characterId));
    return profile ? structuredClone(profile) : null;
  }
  exportState() {
    return { version: 7, trustedTemplates: this.listTrustedTemplates(), proposals: this.listProposals(), approved: this.listApproved() };
  }
  restoreState(value) {
    if (!isPersistedVerifiedCharacterProfiles(value)) throw new Error("Persisted verified character profiles are invalid.");
    this.proposals.clear();
    this.approved.clear();
    this.trustedTemplates.clear();
    this.challenges.clear();
    if (value.version !== 5 && value.version !== 6 && value.version !== 7) {
      return;
    }
    const oldToNewFingerprints = /* @__PURE__ */ new Map();
    for (const stored of value.trustedTemplates) {
      const contract = isForgeTemplateRollContract(stored) ? stored : migrateLegacyForgeTemplateRollContract(stored);
      if (!contract || contract.diceSetAvailable !== true) {
        throw new Error("Persisted trusted Template catalog contains an invalid or unresolved Dice Set contract. Refresh the GM Template catalog.");
      }
      if (this.trustedTemplates.has(contract.templateId)) throw new Error("Persisted trusted Template IDs are duplicated.");
      const oldFingerprint = isForgeTemplateRollContract(stored) ? contract.fingerprint : stored.fingerprint;
      this.trustedTemplates.set(contract.templateId, structuredClone(contract));
      oldToNewFingerprints.set(contract.templateId, { oldFingerprint, newFingerprint: contract.fingerprint });
    }
    const migrateFingerprint = (templateId, fingerprint) => {
      const migration = oldToNewFingerprints.get(templateId);
      if (!migration) return null;
      if (fingerprint === migration.newFingerprint) return fingerprint;
      return fingerprint === migration.oldFingerprint ? migration.newFingerprint : null;
    };
    if (value.version === 6 || value.version === 7) {
      for (const proposal of value.proposals) {
        if (this.proposals.has(proposal.proposalId)) throw new Error("Persisted Template-match proposals are duplicated.");
        const nextFingerprint = migrateFingerprint(proposal.profile.templateId, proposal.profile.templateFingerprint);
        if (!nextFingerprint) continue;
        this.proposals.set(proposal.proposalId, {
          ...structuredClone(proposal),
          profile: { ...structuredClone(proposal.profile), templateFingerprint: nextFingerprint }
        });
      }
    }
    for (const legacyProfile of value.approved) {
      const profile = value.version === 5 ? { ...legacyProfile, sourceEvidence: null } : legacyProfile;
      const nextFingerprint = migrateFingerprint(profile.templateId, profile.templateFingerprint);
      if (!nextFingerprint) continue;
      const key = PROFILE_KEY(profile.ownerPlayerId, profile.characterId);
      if (this.approved.has(key)) throw new Error("Persisted Template-match approvals are duplicated.");
      this.approved.set(key, { ...structuredClone(profile), templateFingerprint: nextFingerprint });
    }
  }
  clear() {
    this.proposals.clear();
    this.approved.clear();
    this.trustedTemplates.clear();
    this.challenges.clear();
  }
};
function resolveApprovedDiceFieldFormula(field, values, declaredFieldKeys = []) {
  const resolved = resolveForgeReferences(field.hostFormula, (path) => values[path], declaredFieldKeys, true);
  if (!resolved.ok) throw new Error(`The value for ${resolved.field} is missing or is not a safe integer.`);
  const parsed = parseForgeDiceFormula(resolved.formula);
  if (!parsed.ok) throw new Error("The matched Template Dice Field is invalid.");
  return resolved.formula;
}
function toPublicApprovedCharacterProfile(profile) {
  return {
    profileId: profile.profileId,
    characterId: profile.characterId,
    characterName: profile.characterName,
    sourceRevision: profile.sourceRevision,
    templateId: profile.templateId,
    templateName: profile.templateName,
    templateFingerprint: profile.templateFingerprint,
    fields: profile.fields.map(({ fieldKey, label }) => ({ fieldKey, label })),
    verificationMode: profile.verificationMode,
    approvedAt: profile.approvedAt
  };
}
function isPublicApprovedCharacterProfile(value) {
  if (!isRecord10(value) || !hasOnlyKeys(value, ["profileId", "characterId", "characterName", "sourceRevision", "templateId", "templateName", "templateFingerprint", "fields", "verificationMode", "approvedAt"]) || !boundedText2(value.profileId, 100) || !isOpaqueCharacterId(value.characterId) || !boundedText2(value.characterName, 80) || !boundedText2(value.sourceRevision, 128) || !boundedText2(value.templateId, 128) || !boundedText2(value.templateName, 120) || typeof value.templateFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.templateFingerprint) || !Array.isArray(value.fields) || value.fields.length > MAX_FIELDS || value.fields.some((field) => !isRecord10(field) || !hasOnlyKeys(field, ["fieldKey", "label"]) || !boundedText2(field.fieldKey, 100) || !boundedText2(field.label, 80)) || value.verificationMode !== "template-match-gm-values" || typeof value.approvedAt !== "number" || !Number.isFinite(value.approvedAt)) return false;
  return new Set(value.fields.map((field) => field.fieldKey)).size === value.fields.length;
}
function isPersistedVerifiedCharacterProfiles(value) {
  if (!isRecord10(value)) return false;
  if (value.version === 1 || value.version === 2 || value.version === 3 || value.version === 4) {
    return Array.isArray(value.proposals) && Array.isArray(value.approved);
  }
  if (value.version !== 5 && value.version !== 6 && value.version !== 7) return false;
  if (!Array.isArray(value.trustedTemplates) || value.trustedTemplates.length > MAX_TRUSTED_TEMPLATES || !Array.isArray(value.proposals) || value.proposals.length > MAX_PROPOSALS || !Array.isArray(value.approved) || value.approved.length > MAX_APPROVED_PROFILES || !value.approved.every(isApproved)) return false;
  if (value.version === 7) {
    if (!value.trustedTemplates.every((item) => isForgeTemplateRollContract(item) && item.diceSetAvailable === true) || !value.proposals.every(isProposal)) return false;
  } else {
    if (!value.trustedTemplates.every((item) => isForgeTemplateRollContract(item) || migrateLegacyForgeTemplateRollContract(item) !== null)) return false;
    if (value.version === 6 && !value.proposals.every(isProposal)) return false;
    if (value.version === 5 && value.proposals.some((item) => !isLegacyV5Proposal(item))) return false;
  }
  const templateIds = value.trustedTemplates.map((item) => item.templateId);
  return new Set(templateIds).size === templateIds.length;
}
function isLegacyV5Proposal(value) {
  if (!isRecord10(value) || !hasOnlyKeys(value, ["proposalId", "ownerPlayerId", "playerName", "submittedAt", "profile", "hostFields", "candidateValues"]) || !boundedText2(value.proposalId, 100) || !boundedText2(value.ownerPlayerId, 128) || !boundedText2(value.playerName, 40) || typeof value.submittedAt !== "number" || !Number.isFinite(value.submittedAt) || !isRecord10(value.profile) || value.profile.version !== 2 || !isOpaqueCharacterId(value.profile.characterId) || !boundedText2(value.profile.characterName, 80) || !boundedText2(value.profile.sourceRevision, 128) || !boundedText2(value.profile.templateId, 128) || typeof value.profile.templateFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(value.profile.templateFingerprint) || !isRecord10(value.profile.referenceValues) || !Array.isArray(value.hostFields) || value.hostFields.length < 1 || value.hostFields.length > MAX_FIELDS || !value.hostFields.every(isHostField) || !isRecord10(value.candidateValues)) return false;
  const references = [...new Set(value.hostFields.flatMap((field) => field.references))].sort();
  return isReferenceValues(value.candidateValues, references);
}

// src/server/persistence.ts
function isRecord11(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function isPersistedHostStateV1(value) {
  if (!isRecord11(value) || value.schemaVersion !== 1 || typeof value.savedAt !== "number" || !Number.isFinite(value.savedAt) || typeof value.resumeAvailable !== "boolean" || !Array.isArray(value.players) || value.players.length > 32 || !Array.isArray(value.rollLog) || value.rollLog.length > 500 || !isRecord11(value.restAuthority)) return false;
  const playerIds = /* @__PURE__ */ new Set();
  const playersValid = value.players.every((item) => {
    if (!isRecord11(item) || typeof item.playerId !== "string" || item.playerId.length < 1 || item.playerId.length > 128 || playerIds.has(item.playerId) || typeof item.displayName !== "string" || item.displayName.length < 1 || item.displayName.length > 40 || typeof item.connectedAt !== "number" || !Number.isFinite(item.connectedAt) || typeof item.lastSeenAt !== "number" || !Number.isFinite(item.lastSeenAt) || typeof item.tokenHash !== "string" || !/^[a-f0-9]{64}$/i.test(item.tokenHash) || !Array.isArray(item.processedRollRequestIds) || item.processedRollRequestIds.length > 500 || item.processedRollRequestIds.some((id) => typeof id !== "string" || id.length < 1 || id.length > 100) || item.campaignRosterId !== void 0 && (typeof item.campaignRosterId !== "string" || !/^[0-9a-f-]{36}$/i.test(item.campaignRosterId))) return false;
    playerIds.add(item.playerId);
    return new Set(item.processedRollRequestIds).size === item.processedRollRequestIds.length;
  });
  const authority = value.restAuthority;
  const authorityShapeValid = (authority.version === 1 || authority.version === 2 || authority.version === 3 || authority.version === 4) && Array.isArray(authority.profiles) && authority.profiles.length <= 256 && (authority.version === 1 || Array.isArray(authority.stateProposals) && authority.stateProposals.length <= 256) && (authority.version < 3 || Array.isArray(authority.forOthersGrants) && authority.forOthersGrants.length <= 512) && (authority.version !== 4 || Array.isArray(authority.forOthersPending) && authority.forOthersPending.length <= 64) && Array.isArray(authority.pending) && authority.pending.length <= 64 && Array.isArray(authority.completed) && authority.completed.length <= 500 && Array.isArray(authority.log) && authority.log.length <= 500;
  const verifiedValid = value.verifiedCharacters === void 0 || isPersistedVerifiedCharacterProfiles(value.verifiedCharacters);
  return playersValid && authorityShapeValid && verifiedValid && value.rollLog.every(isSharedRollLogEntry);
}

// src/security/ephemeralTlsIdentity.ts
var import_node_crypto8 = require("node:crypto");
function lengthBytes(length) {
  if (length < 128) return Buffer.from([length]);
  const bytes = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 255);
    remaining >>>= 8;
  }
  return Buffer.from([128 | bytes.length, ...bytes]);
}
function tlv(tag, content) {
  return Buffer.concat([Buffer.from([tag]), lengthBytes(content.length), content]);
}
function sequence(...parts) {
  return tlv(48, Buffer.concat(parts));
}
function set(...parts) {
  return tlv(49, Buffer.concat(parts));
}
function octetString(value) {
  return tlv(4, value);
}
function bitString(value, unusedBits = 0) {
  return tlv(3, Buffer.concat([Buffer.from([unusedBits]), value]));
}
function utf8(value) {
  return tlv(12, Buffer.from(value, "utf8"));
}
function boolean(value) {
  return tlv(1, Buffer.from([value ? 255 : 0]));
}
function encodeBase128(value) {
  const bytes = [value & 127];
  let rest = Math.floor(value / 128);
  while (rest > 0) {
    bytes.unshift(rest & 127 | 128);
    rest = Math.floor(rest / 128);
  }
  return Buffer.from(bytes);
}
function oid(value) {
  const arcs = value.split(".").map(Number);
  if (arcs.length < 2 || arcs.some((part) => !Number.isSafeInteger(part) || part < 0)) throw new Error("Invalid object identifier.");
  const first = arcs[0];
  const second = arcs[1];
  if (first > 2 || first < 2 && second > 39) throw new Error("Invalid object identifier.");
  const encoded = [encodeBase128(first * 40 + second), ...arcs.slice(2).map(encodeBase128)];
  return tlv(6, Buffer.concat(encoded));
}
function integer(value) {
  let content = value;
  while (content.length > 1 && content[0] === 0 && (content[1] & 128) === 0) content = content.subarray(1);
  if ((content[0] & 128) !== 0) content = Buffer.concat([Buffer.from([0]), content]);
  return tlv(2, content);
}
function utcTime(date) {
  const year = date.getUTCFullYear();
  if (year < 1950 || year >= 2050) throw new Error("TLS certificate validity is outside the UTCTime range.");
  const two = (value2) => String(value2).padStart(2, "0");
  const value = `${two(year % 100)}${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z`;
  return tlv(23, Buffer.from(value, "ascii"));
}
function extension(identifier, valueDer, critical = false) {
  return sequence(oid(identifier), ...critical ? [boolean(true)] : [], octetString(valueDer));
}
function pem(label, der) {
  const base64 = der.toString("base64");
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----
${lines.join("\n")}
-----END ${label}-----
`;
}
function createEphemeralTlsIdentity(now = Date.now()) {
  const { privateKey, publicKey } = (0, import_node_crypto8.generateKeyPairSync)("ec", { namedCurve: "prime256v1" });
  const key = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const publicKeyDer = publicKey.export({ format: "der", type: "spki" });
  const signatureAlgorithm = sequence(oid("1.2.840.10045.4.3.2"));
  const commonName = sequence(set(sequence(oid("2.5.4.3"), utf8("Dice Roll Together Local Host"))));
  const createdAt = now;
  const notBefore = new Date(now - 5 * 6e4);
  const notAfter = new Date(now + 365 * 24 * 60 * 6e4);
  const subjectAltNames = sequence(
    tlv(130, Buffer.from("localhost", "ascii")),
    tlv(135, Buffer.from([127, 0, 0, 1])),
    tlv(135, Buffer.from("00000000000000000000000000000001", "hex"))
  );
  const extensions = sequence(
    extension("2.5.29.19", sequence(), true),
    // CA: false
    extension("2.5.29.15", bitString(Buffer.from([128]), 7), true),
    // digitalSignature
    extension("2.5.29.37", sequence(oid("1.3.6.1.5.5.7.3.1"))),
    // serverAuth
    extension("2.5.29.17", subjectAltNames)
  );
  const serial = (0, import_node_crypto8.randomBytes)(16);
  serial[0] = serial[0] & 127;
  if (serial.every((byte) => byte === 0)) serial[15] = 1;
  const tbs = sequence(
    tlv(160, integer(Buffer.from([2]))),
    integer(serial),
    signatureAlgorithm,
    commonName,
    sequence(utcTime(notBefore), utcTime(notAfter)),
    commonName,
    publicKeyDer,
    tlv(163, extensions)
  );
  const signature = (0, import_node_crypto8.sign)("sha256", tbs, privateKey);
  const certificateDer = sequence(tbs, signatureAlgorithm, bitString(signature));
  const cert = pem("CERTIFICATE", certificateDer);
  return {
    key,
    cert,
    fingerprint: `sha256:${(0, import_node_crypto8.createHash)("sha256").update(certificateDer).digest("hex")}`,
    createdAt,
    expiresAt: notAfter.getTime()
  };
}
function normalizeCertificateFingerprint(value) {
  const normalized = value.trim().toLowerCase().replace(/^sha256:/, "").replace(/:/g, "");
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw new Error("Enter the full SHA-256 certificate fingerprint supplied by the GM.");
  return `sha256:${normalized}`;
}
function isCertificateFingerprint(value) {
  if (typeof value !== "string") return false;
  try {
    normalizeCertificateFingerprint(value);
    return true;
  } catch {
    return false;
  }
}

// src/security/hostTlsIdentityVault.ts
var import_node_crypto9 = require("node:crypto");
var AAD = Buffer.from("dice-roll-together:host-tls-identity:v1", "utf8");
var KEY_BYTES = 32;
var SALT_BYTES = 16;
var IV_BYTES = 12;
var TAG_BYTES = 16;
var SCRYPT_OPTIONS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
var MAX_CIPHERTEXT_BYTES = 24 * 1024;
function isRecord12(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function isBase64Url(value, min, max) {
  return typeof value === "string" && value.length >= min && value.length <= max && /^[A-Za-z0-9_-]+$/.test(value);
}
function isEncryptedHostTlsIdentity(value) {
  return isRecord12(value) && value.version === 1 && isBase64Url(value.salt, 20, 32) && isBase64Url(value.iv, 16, 24) && isBase64Url(value.tag, 20, 24) && isBase64Url(value.ciphertext, 40, 32768);
}
function validatePassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < 12 || passphrase.length > 256 || passphrase.trim().length < 12 || /[\u0000-\u001f\u007f]/.test(passphrase)) {
    throw new Error("Use a host TLS unlock passphrase with at least 12 characters. It is used only on the GM computer and is never sent to players.");
  }
}
function deriveKey(passphrase, salt) {
  return new Promise((resolve, reject) => {
    (0, import_node_crypto9.scrypt)(passphrase, salt, KEY_BYTES, SCRYPT_OPTIONS, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}
function isValidHostTlsIdentity(value) {
  if (!isRecord12(value) || typeof value.key !== "string" || value.key.length < 100 || value.key.length > 16384 || typeof value.cert !== "string" || value.cert.length < 100 || value.cert.length > 16384 || typeof value.fingerprint !== "string" || typeof value.createdAt !== "number" || !Number.isFinite(value.createdAt) || typeof value.expiresAt !== "number" || !Number.isFinite(value.expiresAt)) return false;
  try {
    const certificate = new import_node_crypto9.X509Certificate(value.cert);
    const privateKey = (0, import_node_crypto9.createPrivateKey)(value.key);
    if (privateKey.asymmetricKeyType !== "ec" || certificate.publicKey.asymmetricKeyType !== "ec") return false;
    if (certificate.subject !== certificate.issuer || !certificate.verify(certificate.publicKey)) return false;
    const privatePublic = (0, import_node_crypto9.createPublicKey)(privateKey).export({ type: "spki", format: "der" });
    const certificatePublic = certificate.publicKey.export({ type: "spki", format: "der" });
    if (privatePublic.length !== certificatePublic.length || !(0, import_node_crypto9.timingSafeEqual)(privatePublic, certificatePublic)) return false;
    const actualFingerprint = `sha256:${(0, import_node_crypto9.createHash)("sha256").update(certificate.raw).digest("hex")}`;
    if (normalizeCertificateFingerprint(value.fingerprint) !== actualFingerprint) return false;
    const notBefore = Date.parse(certificate.validFrom);
    const notAfter = Date.parse(certificate.validTo);
    if (!Number.isFinite(notBefore) || !Number.isFinite(notAfter) || notAfter <= notBefore) return false;
    if (Math.abs(value.expiresAt - notAfter) > 2e3) return false;
    if (value.createdAt > notAfter || value.createdAt < notBefore - 10 * 6e4) return false;
    if (!certificate.subjectAltName?.includes("DNS:localhost")) return false;
    return true;
  } catch {
    return false;
  }
}
async function encryptHostTlsIdentity(identity, passphrase) {
  validatePassphrase(passphrase);
  if (!isValidHostTlsIdentity(identity)) throw new Error("The host TLS certificate and private key are invalid or do not match.");
  const salt = (0, import_node_crypto9.randomBytes)(SALT_BYTES);
  const iv = (0, import_node_crypto9.randomBytes)(IV_BYTES);
  const key = await deriveKey(passphrase, salt);
  try {
    const cipher = (0, import_node_crypto9.createCipheriv)("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(AAD);
    const serialized = JSON.stringify(identity);
    const ciphertext = Buffer.concat([cipher.update(serialized, "utf8"), cipher.final()]);
    if (ciphertext.length > MAX_CIPHERTEXT_BYTES) throw new Error("The host TLS identity exceeds the encrypted storage limit.");
    return {
      version: 1,
      salt: salt.toString("base64url"),
      iv: iv.toString("base64url"),
      tag: cipher.getAuthTag().toString("base64url"),
      ciphertext: ciphertext.toString("base64url")
    };
  } finally {
    key.fill(0);
  }
}
async function decryptHostTlsIdentity(encrypted, passphrase) {
  validatePassphrase(passphrase);
  if (!isEncryptedHostTlsIdentity(encrypted)) throw new Error("The saved host TLS identity is malformed.");
  const salt = Buffer.from(encrypted.salt, "base64url");
  const iv = Buffer.from(encrypted.iv, "base64url");
  const tag = Buffer.from(encrypted.tag, "base64url");
  const ciphertext = Buffer.from(encrypted.ciphertext, "base64url");
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length > MAX_CIPHERTEXT_BYTES) {
    throw new Error("The saved host TLS identity has invalid cryptographic fields.");
  }
  const key = await deriveKey(passphrase, salt);
  try {
    const decipher = (0, import_node_crypto9.createDecipheriv)("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext);
    if (!isValidHostTlsIdentity(parsed)) throw new Error("The decrypted host TLS identity is invalid.");
    return structuredClone(parsed);
  } catch {
    throw new Error("Could not unlock the saved host TLS identity. Check the local passphrase or rotate the saved identity.");
  } finally {
    key.fill(0);
  }
}

// src/integration/statblock-forge/queuedRollFormula.ts
function prependTemplateDefaultDiceToQueuedFormula(source, diceSet) {
  const formula = typeof source === "string" ? source.trim() : "";
  if (!formula || !Array.isArray(diceSet?.dice) || diceSet.dice.length === 0) {
    throw new Error("The GM-selected Template Dice Set does not define default dice for this queued roll.");
  }
  const defaultDice = diceSet.dice.map((group) => {
    if (!Number.isSafeInteger(group.count) || group.count < 1 || !Number.isSafeInteger(group.sides) || group.sides < 2) {
      throw new Error("The GM-selected Template Dice Set contains an invalid default dice group.");
    }
    return `${group.count}d${group.sides}`;
  }).join("+");
  const modifierExpression = /^[+-]/.test(formula) ? formula : `+${formula}`;
  return `${defaultDice}${modifierExpression}`;
}

// src/campaigns/approvalPolicy.ts
function campaignSheetApprovalRequired(input) {
  return input.isCampaignMember && (input.isFirstCampaignEntry || input.approvedProfileCount === 0);
}

// src/server/localSessionServer.ts
var WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
var DEFAULT_PORT = 8765;
var DEFAULT_MAX_PLAYERS = 8;
var DEFAULT_JOIN_TIMEOUT_MS = 6e4;
var MESSAGE_WINDOW_MS = 1e4;
var MESSAGE_LIMIT_PER_WINDOW = 30;
var GLOBAL_JOIN_LIMIT_PER_MINUTE = 12;
var MAX_OPEN_PEERS = 48;
var FIRST_MESSAGE_TIMEOUT_MS = 1e4;
var ROLL_WINDOW_MS = 1e4;
var ROLL_LIMIT_PER_WINDOW = 10;
var PROFILE_PROPOSAL_WINDOW_MS = 6e4;
var PROFILE_PROPOSAL_LIMIT_PER_WINDOW = 3;
function isRecord13(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function isProtocolInput(value) {
  if (!isRecord13(value) || !isRecord13(value.payload)) return false;
  return value.protocol === PROTOCOL_VERSION && typeof value.type === "string" && typeof value.messageId === "string" && value.messageId.length >= 1 && value.messageId.length <= 100 && typeof value.sentAt === "number" && Number.isFinite(value.sentAt);
}
function envelope(type, payload) {
  return { protocol: PROTOCOL_VERSION, type, messageId: (0, import_node_crypto10.randomUUID)(), sentAt: Date.now(), payload };
}
function cleanDisplayName(value) {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 40);
  return name.length > 0 ? name : null;
}
function hashToken(token) {
  return (0, import_node_crypto10.createHash)("sha256").update(token, "utf8").digest("hex");
}
function equalSecret(left, right) {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && (0, import_node_crypto10.timingSafeEqual)(a, b);
}
function createSessionCode() {
  return (0, import_node_crypto10.randomBytes)(4).toString("hex").toUpperCase();
}
function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (origin === "app://obsidian.md") return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}
function getLanAddresses() {
  const result = [];
  const interfaces = (0, import_node_os.networkInterfaces)();
  for (const [interfaceName, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue;
      if (entry.family !== "IPv4" && entry.family !== "IPv6") continue;
      result.push({ address: entry.address, family: entry.family, interfaceName });
    }
  }
  return result;
}
function jsonResponse(response, status, value) {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": body.length,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(body);
}
var LocalSessionServer = class {
  httpServer = null;
  tlsIdentity = null;
  tlsIdentityPersistent = false;
  peers = /* @__PURE__ */ new Set();
  pending = /* @__PURE__ */ new Map();
  players = /* @__PURE__ */ new Map();
  rollLog = new RollLogStore();
  restAuthority = new RestSessionAuthority();
  verifiedCharacters = new VerifiedCharacterProfileRegistry();
  messageTimes = /* @__PURE__ */ new WeakMap();
  firstMessageTimers = /* @__PURE__ */ new WeakMap();
  joinAttemptTimes = [];
  profileProposalTimes = /* @__PURE__ */ new Map();
  profileChallengeTimes = /* @__PURE__ */ new Map();
  sessionId = null;
  sessionCode = null;
  listenPort = null;
  bindAddress = null;
  maxPlayers = DEFAULT_MAX_PLAYERS;
  joinTimeoutMs = DEFAULT_JOIN_TIMEOUT_MS;
  stopping = false;
  onEvent;
  persistence;
  atlasRollExecutor;
  campaignReturnCodeHandler = null;
  campaignCharacterApprovalHandler = null;
  campaignRosterJoinLocks = /* @__PURE__ */ new Set();
  campaignReturnAttemptTimes = /* @__PURE__ */ new Map();
  initialized = false;
  initializationPromise = null;
  recoveredState = false;
  recoveredFromDisk = false;
  persistenceError = null;
  persistenceQueue = Promise.resolve();
  constructor(onEvent = () => void 0, persistence = null, atlasRollExecutor = null) {
    this.onEvent = onEvent;
    this.persistence = persistence;
    this.atlasRollExecutor = atlasRollExecutor;
  }
  setCampaignReturnCodeHandler(handler) {
    this.campaignReturnCodeHandler = handler;
  }
  setCampaignCharacterApprovalHandler(handler) {
    this.campaignCharacterApprovalHandler = handler;
  }
  async initialize() {
    if (this.initialized) return;
    if (this.initializationPromise) return this.initializationPromise;
    this.initializationPromise = (async () => {
      if (!this.persistence) {
        this.initialized = true;
        return;
      }
      const stored = await this.persistence.loadHostState();
      if (stored !== null && stored !== void 0) {
        if (!isPersistedHostStateV1(stored)) {
          throw new Error("Saved Dice Roll Together host data is invalid or uses an unsupported schema. It was not overwritten.");
        }
        const restoredRollLog = new RollLogStore();
        restoredRollLog.restore(stored.rollLog);
        const restoredRestAuthority = new RestSessionAuthority();
        restoredRestAuthority.restoreState(stored.restAuthority);
        const restoredVerifiedCharacters = new VerifiedCharacterProfileRegistry();
        if (stored.verifiedCharacters) restoredVerifiedCharacters.restoreState(stored.verifiedCharacters);
        this.rollLog = restoredRollLog;
        this.restAuthority = restoredRestAuthority;
        this.verifiedCharacters = restoredVerifiedCharacters;
        this.players.clear();
        if (stored.resumeAvailable) {
          for (const record of stored.players) {
            this.players.set(record.playerId, {
              playerId: record.playerId,
              displayName: record.displayName,
              online: false,
              connectedAt: record.connectedAt,
              lastSeenAt: record.lastSeenAt,
              tokenHash: record.tokenHash,
              peer: null,
              rollTimes: [],
              processedRollRequestIds: new Set(record.processedRollRequestIds),
              restTimes: [],
              ...record.campaignRosterId ? { campaignRosterId: record.campaignRosterId } : {}
            });
          }
          this.recoveredState = true;
          this.recoveredFromDisk = true;
        } else {
          this.restAuthority.clearActiveState();
          this.recoveredState = false;
          this.recoveredFromDisk = false;
        }
      }
      this.initialized = true;
      this.persistenceError = null;
    })().catch((error) => {
      this.persistenceError = error instanceof Error ? error.message : String(error);
      this.emit({ type: "server-error", message: this.persistenceError });
      throw error;
    });
    try {
      await this.initializationPromise;
    } finally {
      this.initializationPromise = null;
    }
  }
  exportPersistentState() {
    return {
      schemaVersion: 1,
      savedAt: Date.now(),
      resumeAvailable: this.recoveredState || this.running,
      players: [...this.players.values()].map((player) => ({
        playerId: player.playerId,
        displayName: player.displayName,
        connectedAt: player.connectedAt,
        lastSeenAt: player.lastSeenAt,
        tokenHash: player.tokenHash,
        processedRollRequestIds: [...player.processedRollRequestIds].slice(-500),
        ...player.campaignRosterId ? { campaignRosterId: player.campaignRosterId } : {}
      })),
      rollLog: this.rollLog.list(),
      restAuthority: this.restAuthority.exportState(),
      verifiedCharacters: this.verifiedCharacters.exportState()
    };
  }
  async persistNow() {
    if (!this.persistence || !this.initialized) return;
    const operation = this.persistenceQueue.then(async () => {
      await this.persistence.saveHostState(this.exportPersistentState());
      this.persistenceError = null;
    });
    this.persistenceQueue = operation.catch((error) => {
      this.persistenceError = error instanceof Error ? error.message : String(error);
      this.emit({ type: "server-error", message: `Could not persist host state: ${this.persistenceError}` });
    });
    await operation;
  }
  schedulePersist() {
    void this.persistNow().catch(() => void 0);
  }
  async flushPersistence() {
    await this.persistenceQueue;
  }
  get running() {
    return this.httpServer?.listening === true;
  }
  async start(options = {}) {
    await this.initialize();
    if (this.running) return this.getSnapshot();
    if (this.httpServer) throw new Error("The previous host server is still stopping.");
    const wasRecovering = this.recoveredState || this.recoveredFromDisk;
    if (options.tlsIdentityPersistent === true && !options.tlsIdentity) {
      throw new Error("A persistent TLS identity must be explicitly unlocked and supplied by the GM plugin repository.");
    }
    const tlsIdentity = options.tlsIdentity ?? createEphemeralTlsIdentity();
    if (!isValidHostTlsIdentity(tlsIdentity)) throw new Error("The supplied host TLS identity is invalid or its certificate does not match the private key.");
    const port = options.port ?? DEFAULT_PORT;
    const bindAddress = options.bindAddress ?? "0.0.0.0";
    const maxPlayers = options.maxPlayers ?? DEFAULT_MAX_PLAYERS;
    const joinTimeoutMs = options.joinTimeoutMs ?? DEFAULT_JOIN_TIMEOUT_MS;
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Port must be an integer from 0 to 65535.");
    if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 32) throw new Error("Maximum players must be between 1 and 32.");
    if (!Number.isInteger(joinTimeoutMs) || joinTimeoutMs < 5e3 || joinTimeoutMs > 10 * 6e4) throw new Error("Join timeout must be between 5 seconds and 10 minutes.");
    if (!bindAddress || bindAddress.length > 100) throw new Error("Invalid bind address.");
    this.maxPlayers = maxPlayers;
    this.joinTimeoutMs = joinTimeoutMs;
    if (!this.recoveredState) {
      this.profileProposalTimes.clear();
      this.players.clear();
      this.rollLog.clear();
      this.restAuthority.clear();
      this.verifiedCharacters.clear();
    }
    this.sessionId = (0, import_node_crypto10.randomUUID)();
    this.sessionCode = createSessionCode();
    this.bindAddress = bindAddress;
    this.stopping = false;
    this.tlsIdentity = tlsIdentity;
    this.tlsIdentityPersistent = options.tlsIdentityPersistent === true;
    const server = (0, import_node_https.createServer)({
      key: tlsIdentity.key,
      cert: tlsIdentity.cert,
      minVersion: "TLSv1.2",
      maxVersion: "TLSv1.3"
    }, (request, response) => this.handleHttp(request, response));
    this.httpServer = server;
    server.on("upgrade", (request, socket, head) => this.handleUpgrade(request, socket, head));
    server.on("error", (error) => this.emit({ type: "server-error", message: error.message }));
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, bindAddress);
      });
      const address = server.address();
      if (!address) throw new Error("Could not read the local server address.");
      this.listenPort = address.port;
      this.recoveredFromDisk = wasRecovering;
      this.recoveredState = false;
      await this.persistNow();
      const snapshot = this.getSnapshot();
      this.emit({ type: "started", snapshot });
      return snapshot;
    } catch (error) {
      if (server.listening) await new Promise((resolve) => server.close(() => resolve()));
      this.httpServer = null;
      this.sessionId = null;
      this.sessionCode = null;
      this.listenPort = null;
      this.bindAddress = null;
      this.tlsIdentity = null;
      this.tlsIdentityPersistent = false;
      this.recoveredState = wasRecovering;
      this.recoveredFromDisk = wasRecovering;
      throw error;
    }
  }
  async stop(options = {}) {
    const server = this.httpServer;
    if (!server) {
      await this.persistNow();
      return;
    }
    this.stopping = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.peer.close(1001, "Host stopped");
    }
    this.pending.clear();
    for (const peer of this.peers) peer.close(1001, "Host stopped");
    this.peers.clear();
    for (const player of this.players.values()) {
      player.peer = null;
      player.online = false;
      player.lastSeenAt = Date.now();
    }
    this.joinAttemptTimes = [];
    await new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    });
    this.httpServer = null;
    this.sessionId = null;
    this.sessionCode = null;
    this.listenPort = null;
    this.bindAddress = null;
    this.tlsIdentity = null;
    this.tlsIdentityPersistent = false;
    this.stopping = false;
    const preservedPlayers = [...this.players.values()].map((player) => ({
      ...player,
      online: false,
      peer: null,
      rollTimes: [],
      restTimes: [],
      processedRollRequestIds: new Set(player.processedRollRequestIds)
    }));
    const preservedRestState = this.restAuthority.exportState();
    if (options.preserveSessionState) {
      this.recoveredState = true;
    } else {
      this.players.clear();
      this.restAuthority.clearActiveState();
      this.recoveredState = false;
      this.recoveredFromDisk = false;
    }
    try {
      await this.persistNow();
    } catch (error) {
      if (!options.preserveSessionState) {
        this.players.clear();
        for (const player of preservedPlayers) this.players.set(player.playerId, player);
        this.restAuthority.restoreState(preservedRestState);
        this.recoveredState = true;
        this.recoveredFromDisk = false;
      }
      this.emit({ type: "stopped" });
      throw error;
    }
    this.emit({ type: "stopped" });
  }
  getRollLog() {
    return this.rollLog.list();
  }
  getRestLog() {
    return this.restAuthority.getLog();
  }
  /** Read-only summaries for the GM recovery panel; never returns prepared character patches. */
  getPendingRestOperations() {
    return this.restAuthority.listPendingOperations().map((operation) => {
      const source = this.players.get(operation.sourcePlayerId);
      const target = operation.targetPlayerId ? this.players.get(operation.targetPlayerId) : null;
      return {
        ...operation,
        sourcePlayerName: source?.displayName ?? "Disconnected player",
        sourceOnline: Boolean(source?.online && source.peer && !source.peer.closed),
        targetPlayerName: operation.targetPlayerId ? target?.displayName ?? "Disconnected player" : null,
        targetOnline: operation.targetPlayerId ? Boolean(target?.online && target.peer && !target.peer.closed) : null
      };
    });
  }
  /** Re-sends already prepared Rest patches to connected owners; calculations are never rerun. */
  retryPendingRestDeliveries() {
    if (!this.running || this.stopping) throw new Error("The GM host must be running to retry pending Rest deliveries.");
    let sent = 0;
    let waiting = 0;
    let blocked = 0;
    for (const player of this.players.values()) {
      const regular = this.restAuthority.pendingForPlayer(player.playerId);
      const coordinated = this.restAuthority.pendingForOthersDeliveries(player.playerId);
      const total = regular.length + coordinated.length;
      if (total === 0) continue;
      if (!player.online || !player.peer || player.peer.closed) {
        waiting += total;
        continue;
      }
      for (const prepared of regular) {
        const delivered = player.peer.sendJson(envelope("rest.prepared", { prepared }));
        if (delivered) sent += 1;
        else waiting += 1;
      }
      for (const delivery of coordinated) {
        const message = envelope("rest.for-others.prepared", { delivery });
        if (Buffer.byteLength(JSON.stringify(message), "utf8") > 14 * 1024) {
          player.peer.sendJson(envelope("request.rejected", {
            requestId: delivery.prepared.requestId,
            code: "for-others-patch-too-large",
            reason: "The prepared recipient patch is too large to transmit. Reduce the number of affected Resources or Counters."
          }));
          blocked += 1;
          continue;
        }
        const delivered = player.peer.sendJson(message);
        if (delivered) sent += 1;
        else waiting += 1;
      }
    }
    return { sent, waiting, blocked };
  }
  getRestStateProposals() {
    return this.restAuthority.listStateProposals();
  }
  getRestCharacterDirectory() {
    return this.restAuthority.getCharacterDirectory().map((entry) => ({
      ...entry,
      playerName: this.players.get(entry.ownerPlayerId)?.displayName ?? "Disconnected player"
    }));
  }
  getForOthersGrants() {
    return this.restAuthority.listForOthersGrants();
  }
  async setForOthersPermission(sourcePlayerId, sourceCharacterId, targetCharacterId, enabled) {
    const before = this.restAuthority.exportState();
    this.restAuthority.setForOthersGrant(sourcePlayerId, sourceCharacterId, targetCharacterId, enabled);
    try {
      await this.persistNow();
    } catch (error) {
      this.restAuthority.restoreState(before);
      throw error;
    }
    this.emit({ type: "for-others-permissions-changed" });
  }
  async approveRestStateProposal(proposalId) {
    const proposal = this.restAuthority.listStateProposals().find((item) => item.proposalId === proposalId);
    if (!proposal) return false;
    const before = this.restAuthority.exportState();
    const profile = this.restAuthority.approveStateProposal(proposalId);
    try {
      await this.persistNow();
    } catch (error) {
      this.restAuthority.restoreState(before);
      throw error;
    }
    const owner = this.players.get(proposal.ownerPlayerId);
    if (owner?.online) owner.peer?.sendJson(envelope("rest.state.approved", {
      characterId: profile.characterId,
      revision: profile.snapshot.revision,
      templateId: profile.templateId,
      templateFingerprint: profile.templateFingerprint
    }));
    if (owner?.online && owner.peer) this.sendApprovedRestCharacterIds(owner.peer, proposal.ownerPlayerId);
    this.emit({ type: "rest-state-approved", proposalId });
    return true;
  }
  async rejectRestStateProposal(proposalId, reason = "The GM did not approve the initial Rest state.") {
    const proposal = this.restAuthority.listStateProposals().find((item) => item.proposalId === proposalId);
    if (!proposal) return false;
    const before = this.restAuthority.exportState();
    this.restAuthority.rejectStateProposal(proposalId);
    try {
      await this.persistNow();
    } catch (error) {
      this.restAuthority.restoreState(before);
      throw error;
    }
    const owner = this.players.get(proposal.ownerPlayerId);
    if (owner?.online) owner.peer?.sendJson(envelope("rest.state.rejected", {
      characterId: proposal.profile.characterId,
      reason: reason.slice(0, 200)
    }));
    if (owner?.online && owner.peer) this.sendApprovedRestCharacterIds(owner.peer, proposal.ownerPlayerId);
    this.emit({ type: "rest-state-rejected", proposalId });
    return true;
  }
  getSnapshot() {
    return {
      running: this.running,
      sessionId: this.sessionId,
      sessionCode: this.sessionCode,
      port: this.listenPort,
      bindAddress: this.bindAddress,
      addresses: getLanAddresses(),
      pending: [...this.pending.values()].map(({ requestId, displayName, remoteAddress, requestedAt }) => ({ requestId, displayName, remoteAddress, requestedAt })),
      players: [...this.players.values()].map(({ playerId, displayName, online, connectedAt, lastSeenAt, campaignRosterId }) => ({ playerId, displayName, online, connectedAt, lastSeenAt, ...campaignRosterId ? { campaignRosterId } : {} })),
      maxPlayers: this.maxPlayers,
      recoveredFromDisk: this.recoveredFromDisk,
      persistenceError: this.persistenceError,
      tlsFingerprint: this.tlsIdentity?.fingerprint ?? null,
      tlsIdentityPersistent: this.tlsIdentityPersistent
    };
  }
  /** Attach an authenticated non-TCP transport (for example Supabase Realtime) to the same authoritative protocol. */
  attachExternalPeer(peer, remoteAddress = "external") {
    if (!this.running || this.stopping) {
      peer.close(1001, "GM host is not accepting connections");
      return;
    }
    if (peer.closed || this.peers.size >= MAX_OPEN_PEERS) {
      peer.close(1008, "Host connection capacity reached");
      return;
    }
    this.peers.add(peer);
    this.firstMessageTimers.set(peer, setTimeout(() => peer.close(1008, "First message timeout"), FIRST_MESSAGE_TIMEOUT_MS));
    peer.onMessage((raw) => this.handleMessage(peer, raw, remoteAddress.slice(0, 120)));
    peer.onClose(() => this.handlePeerClose(peer));
  }
  async approveJoin(requestId) {
    const pending = this.pending.get(requestId);
    if (!pending || !this.running || pending.peer.closed) return false;
    const playerId = pending.playerId ?? (0, import_node_crypto10.randomUUID)();
    const existing = this.players.get(playerId);
    if (this.players.size >= this.maxPlayers && !existing) {
      this.rejectJoin(requestId, "The session is full.");
      return false;
    }
    clearTimeout(pending.timeout);
    this.pending.delete(requestId);
    const resumeToken = (0, import_node_crypto10.randomBytes)(32).toString("base64url");
    const now = Date.now();
    if (existing) {
      const previous = {
        displayName: existing.displayName,
        lastSeenAt: existing.lastSeenAt,
        tokenHash: existing.tokenHash,
        peer: existing.peer,
        online: existing.online,
        campaignRosterId: existing.campaignRosterId
      };
      const needsFirstCampaignSheetReview = pending.campaignRosterId !== void 0 && pending.campaignFirstEntry === true;
      const previousVerified2 = needsFirstCampaignSheetReview ? this.verifiedCharacters.exportState() : null;
      const previousRest2 = needsFirstCampaignSheetReview ? this.restAuthority.exportState() : null;
      existing.displayName = pending.displayName;
      existing.lastSeenAt = now;
      existing.tokenHash = hashToken(resumeToken);
      if (pending.campaignRosterId) existing.campaignRosterId = pending.campaignRosterId;
      if (needsFirstCampaignSheetReview) {
        this.verifiedCharacters.removePlayer(existing.playerId);
        this.restAuthority.requireFreshApprovalForPlayer(existing.playerId);
      }
      try {
        await this.persistNow();
      } catch (error) {
        existing.displayName = previous.displayName;
        existing.lastSeenAt = previous.lastSeenAt;
        existing.tokenHash = previous.tokenHash;
        existing.peer = previous.peer;
        existing.online = previous.online;
        existing.campaignRosterId = previous.campaignRosterId;
        if (previousVerified2) this.verifiedCharacters.restoreState(previousVerified2);
        if (previousRest2) this.restAuthority.restoreState(previousRest2);
        pending.peer.sendJson(envelope("session.rejected", {
          requestId: pending.requestId,
          reason: `The GM host could not save this campaign re-entry. Ask the GM to fix host storage and try again. ${error instanceof Error ? error.message.slice(0, 120) : ""}`
        }));
        pending.peer.close(1011, "Host could not persist campaign re-entry");
        return false;
      }
      if (pending.peer.closed || !this.running) {
        existing.displayName = previous.displayName;
        existing.lastSeenAt = previous.lastSeenAt;
        existing.tokenHash = previous.tokenHash;
        existing.peer = previous.peer;
        existing.online = previous.online;
        existing.campaignRosterId = previous.campaignRosterId;
        if (previousVerified2) this.verifiedCharacters.restoreState(previousVerified2);
        if (previousRest2) this.restAuthority.restoreState(previousRest2);
        await this.persistNow();
        return false;
      }
      const previousPeer = existing.peer;
      existing.peer = pending.peer;
      existing.online = true;
      if (previousPeer && previousPeer !== pending.peer && !previousPeer.closed) {
        previousPeer.close(4001, "This campaign player reconnected with their campaign code.");
      }
      this.peers.add(pending.peer);
      pending.peer.onClose(() => this.handlePeerClose(pending.peer));
      pending.peer.sendJson(envelope("session.approved", { requestId, playerId, resumeToken, role: "player", campaignRosterMember: Boolean(existing.campaignRosterId), campaignRequiresCharacterApproval: campaignSheetApprovalRequired({ isCampaignMember: Boolean(existing.campaignRosterId), isFirstCampaignEntry: needsFirstCampaignSheetReview, approvedProfileCount: this.verifiedCharacters.listApproved(existing.playerId).length }) }));
      this.sendApprovedRestCharacterIds(pending.peer, existing.playerId);
      this.sendRollHistory(pending.peer, existing.playerId);
      this.sendRestHistory(pending.peer);
      this.sendVerifiedCharacterProfiles(pending.peer, existing.playerId);
      for (const prepared of this.restAuthority.pendingForPlayer(existing.playerId)) pending.peer.sendJson(envelope("rest.prepared", { prepared }));
      this.sendPendingForOthers(existing.playerId);
      this.broadcast(envelope("player.connected", { playerId, displayName: existing.displayName }));
      this.emit({ type: "player-connected", player: this.toPlayerSnapshot(existing) });
      return true;
    }
    const previousVerified = this.verifiedCharacters.exportState();
    const previousRest = this.restAuthority.exportState();
    if (pending.campaignRosterId && pending.campaignFirstEntry) {
      this.verifiedCharacters.removePlayer(playerId);
      this.restAuthority.requireFreshApprovalForPlayer(playerId);
    }
    const player = {
      playerId,
      displayName: pending.displayName,
      online: false,
      connectedAt: now,
      lastSeenAt: now,
      tokenHash: hashToken(resumeToken),
      peer: null,
      rollTimes: [],
      processedRollRequestIds: /* @__PURE__ */ new Set(),
      restTimes: [],
      ...pending.campaignRosterId ? { campaignRosterId: pending.campaignRosterId } : {}
    };
    this.players.set(playerId, player);
    try {
      await this.persistNow();
    } catch (error) {
      this.players.delete(playerId);
      this.verifiedCharacters.restoreState(previousVerified);
      this.restAuthority.restoreState(previousRest);
      pending.peer.sendJson(envelope("session.rejected", {
        requestId: pending.requestId,
        reason: `The GM host could not save this admission. Ask the GM to fix host storage and approve again. ${error instanceof Error ? error.message.slice(0, 120) : ""}`
      }));
      pending.peer.close(1011, "Host could not persist player admission");
      return false;
    }
    if (pending.peer.closed || !this.running) {
      this.players.delete(playerId);
      this.verifiedCharacters.restoreState(previousVerified);
      this.restAuthority.restoreState(previousRest);
      await this.persistNow();
      return false;
    }
    player.online = true;
    player.peer = pending.peer;
    this.peers.add(pending.peer);
    pending.peer.onClose(() => this.handlePeerClose(pending.peer));
    pending.peer.sendJson(envelope("session.approved", { requestId, playerId, resumeToken, role: "player", campaignRosterMember: Boolean(player.campaignRosterId), campaignRequiresCharacterApproval: campaignSheetApprovalRequired({ isCampaignMember: Boolean(player.campaignRosterId), isFirstCampaignEntry: pending.campaignFirstEntry === true, approvedProfileCount: this.verifiedCharacters.listApproved(player.playerId).length }) }));
    this.sendApprovedRestCharacterIds(pending.peer, player.playerId);
    this.sendRollHistory(pending.peer, player.playerId);
    this.sendRestHistory(pending.peer);
    this.sendVerifiedCharacterProfiles(pending.peer, player.playerId);
    for (const prepared of this.restAuthority.pendingForPlayer(player.playerId)) pending.peer.sendJson(envelope("rest.prepared", { prepared }));
    this.sendPendingForOthers(player.playerId);
    this.broadcast(envelope("player.connected", { playerId, displayName: player.displayName }));
    this.emit({ type: "player-connected", player: this.toPlayerSnapshot(player) });
    return true;
  }
  async removePlayer(playerId) {
    const player = this.players.get(playerId);
    if (!player) return false;
    const peer = player.peer;
    const restStateBefore = this.restAuthority.exportState();
    const verifiedStateBefore = this.verifiedCharacters.exportState();
    const offlinePlayer = {
      ...player,
      online: false,
      peer: null,
      rollTimes: [],
      restTimes: [],
      processedRollRequestIds: new Set(player.processedRollRequestIds)
    };
    player.peer = null;
    player.online = false;
    this.players.delete(playerId);
    this.campaignReturnAttemptTimes.delete(playerId);
    this.restAuthority.removePlayer(playerId);
    this.verifiedCharacters.removePlayer(playerId);
    peer?.close(1008, "Removed by the GM");
    try {
      await this.persistNow();
    } catch (error) {
      this.players.set(playerId, offlinePlayer);
      this.restAuthority.restoreState(restStateBefore);
      this.verifiedCharacters.restoreState(verifiedStateBefore);
      throw error;
    }
    this.profileProposalTimes.delete(playerId);
    this.broadcast(envelope("player.removed", { playerId }));
    return true;
  }
  rejectJoin(requestId, reason = "The GM rejected this connection.") {
    const pending = this.pending.get(requestId);
    if (!pending) return false;
    clearTimeout(pending.timeout);
    this.pending.delete(requestId);
    pending.peer.sendJson(envelope("session.rejected", { requestId, reason: reason.slice(0, 200) }));
    pending.peer.close(1008, "Connection rejected");
    this.emit({ type: "join-expired", requestId, displayName: pending.displayName });
    return true;
  }
  handleHttp(request, response) {
    const path = (request.url ?? "/").split("?", 1)[0];
    if (request.method === "GET" && path === "/health") {
      jsonResponse(response, 200, { service: "dice-roll-together", protocol: PROTOCOL_VERSION, status: this.running ? "ready" : "stopped" });
      return;
    }
    if (request.method === "GET" && path === "/") {
      jsonResponse(response, 200, { service: "Dice Roll Together for Statblock Forge", protocol: PROTOCOL_VERSION, websocketPath: "/ws" });
      return;
    }
    jsonResponse(response, 404, { error: "Not found" });
  }
  handleUpgrade(request, socket, head) {
    if (this.stopping || !this.running || (request.url ?? "").split("?", 1)[0] !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (this.peers.size >= MAX_OPEN_PEERS) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!isAllowedOrigin(request.headers.origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const upgrade = request.headers.upgrade?.toLowerCase();
    const connection = request.headers.connection?.toLowerCase().split(/\s*,\s*/);
    const key = request.headers["sec-websocket-key"];
    const version = request.headers["sec-websocket-version"];
    if (upgrade !== "websocket" || !connection?.includes("upgrade") || version !== "13" || typeof key !== "string") {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    let decodedKey;
    try {
      decodedKey = Buffer.from(key, "base64");
    } catch {
      decodedKey = Buffer.alloc(0);
    }
    if (decodedKey.length !== 16) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const accept = (0, import_node_crypto10.createHash)("sha1").update(key + WEBSOCKET_GUID).digest("base64");
    socket.write([
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "\r\n"
    ].join("\r\n"));
    const peer = new WebSocketPeer(socket);
    this.peers.add(peer);
    this.firstMessageTimers.set(peer, setTimeout(() => peer.close(1008, "First message timeout"), FIRST_MESSAGE_TIMEOUT_MS));
    peer.onMessage((raw) => this.handleMessage(peer, raw, request.socket.remoteAddress ?? "unknown"));
    peer.onClose(() => this.handlePeerClose(peer));
    if (head.length > 0) {
      peer.acceptInitialData(head);
    }
  }
  handleMessage(peer, raw, remoteAddress) {
    const now = Date.now();
    const timestamps = (this.messageTimes.get(peer) ?? []).filter((timestamp) => now - timestamp < MESSAGE_WINDOW_MS);
    timestamps.push(now);
    this.messageTimes.set(peer, timestamps);
    if (timestamps.length > MESSAGE_LIMIT_PER_WINDOW) {
      peer.close(1008, "Message rate limit exceeded");
      return;
    }
    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      peer.sendJson(envelope("request.rejected", { requestId: "", reason: "Message must be valid JSON." }));
      return;
    }
    if (!isProtocolInput(value)) {
      peer.sendJson(envelope("request.rejected", { requestId: "", reason: "Unsupported protocol envelope." }));
      return;
    }
    if (value.type === "session.join") {
      void this.handleJoin(peer, value.messageId, value.payload, remoteAddress);
      return;
    }
    if (value.type === "session.resume") {
      void this.handleResume(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "dice.pool.request") {
      void this.handleDicePoolRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "template.dice-set.request") {
      this.handleTemplateDiceSetRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "campaign.return.request") {
      void this.handleCampaignReturnRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "dice.field.roll") {
      void this.handleVerifiedDiceFieldRoll(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "character.profile.challenge.request") {
      this.handleCharacterProfileChallengeRequest(peer, value.messageId);
      return;
    }
    if (value.type === "character.profile.propose") {
      void this.handleCharacterProfilePropose(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "rest.profile.sync") {
      void this.handleRestProfileSync(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "rest.for-others.targets.request") {
      this.handleForOthersTargetsRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "rest.request") {
      void this.handleRestRequest(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "rest.commit.ack") {
      void this.handleRestCommitAck(peer, value.messageId, value.payload);
      return;
    }
    if (value.type === "rest.for-others.commit.ack") {
      void this.handleForOthersCommitAck(peer, value.messageId, value.payload);
      return;
    }
    peer.sendJson(envelope("request.rejected", { requestId: value.messageId, reason: "This request type is not enabled by this server version." }));
  }
  async handleCampaignReturnRequest(peer, requestId, payload) {
    const player = [...this.players.values()].find((item) => item.peer === peer);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, reason: "Join and receive GM approval before redeeming a campaign return code." }));
      return;
    }
    const now = Date.now();
    const attempts = (this.campaignReturnAttemptTimes.get(player.playerId) ?? []).filter((timestamp) => now - timestamp < 6e4);
    if (attempts.length >= 5) {
      peer.sendJson(envelope("request.rejected", { requestId, reason: "Too many campaign return-code attempts. Try again in one minute." }));
      return;
    }
    attempts.push(now);
    this.campaignReturnAttemptTimes.set(player.playerId, attempts);
    const code = typeof payload.code === "string" ? payload.code : "";
    if (!this.campaignReturnCodeHandler || code.length > 32) {
      peer.sendJson(envelope("request.rejected", { requestId, reason: "Campaign return codes are not available in this session." }));
      return;
    }
    const previousRosterId = player.campaignRosterId;
    const previousVerified = this.verifiedCharacters.exportState();
    const previousRest = this.restAuthority.exportState();
    try {
      const result = await this.campaignReturnCodeHandler(player.playerId, player.displayName, code);
      if (!/^[0-9a-f-]{36}$/i.test(result.campaignPlayerId)) {
        throw new Error("The campaign roster identity is invalid. Ask the GM to generate a fresh entry code.");
      }
      const firstCampaignEntry = result.firstCampaignEntry === true;
      if (firstCampaignEntry) {
        this.verifiedCharacters.removePlayer(player.playerId);
        this.restAuthority.requireFreshApprovalForPlayer(player.playerId);
      }
      player.campaignRosterId = result.campaignPlayerId;
      try {
        await this.persistNow();
      } catch (error) {
        if (previousRosterId) player.campaignRosterId = previousRosterId;
        else delete player.campaignRosterId;
        this.verifiedCharacters.restoreState(previousVerified);
        this.restAuthority.restoreState(previousRest);
        throw error;
      }
      const campaignRequiresCharacterApproval = campaignSheetApprovalRequired({ isCampaignMember: true, isFirstCampaignEntry: firstCampaignEntry, approvedProfileCount: this.verifiedCharacters.listApproved(player.playerId).length });
      const { firstCampaignEntry: _firstCampaignEntry, ...publicResult } = result;
      peer.sendJson(envelope("campaign.return.accepted", {
        requestId,
        ...publicResult,
        campaignRosterMember: true,
        campaignRequiresCharacterApproval
      }));
      this.sendApprovedRestCharacterIds(peer, player.playerId);
      this.sendVerifiedCharacterProfiles(peer, player.playerId);
      if (previousRosterId !== result.campaignPlayerId) this.emit({ type: "player-connected", player: this.toPlayerSnapshot(player) });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "The campaign return code could not be redeemed.";
      peer.sendJson(envelope("request.rejected", { requestId, reason: reason.slice(0, 240) }));
    }
  }
  async handleJoin(peer, clientMessageId, payload, remoteAddress) {
    const now = Date.now();
    this.joinAttemptTimes = this.joinAttemptTimes.filter((timestamp) => now - timestamp < 6e4);
    this.joinAttemptTimes.push(now);
    if (this.joinAttemptTimes.length > GLOBAL_JOIN_LIMIT_PER_MINUTE) {
      peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "The host is temporarily limiting new join attempts. Try again in one minute." }));
      peer.close(1008, "Join rate limited");
      return;
    }
    const code = typeof payload.sessionCode === "string" ? payload.sessionCode.replace(/\s+/g, "").toUpperCase() : "";
    let displayName = cleanDisplayName(payload.displayName);
    const campaignReturnCode = typeof payload.campaignReturnCode === "string" ? payload.campaignReturnCode.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    if (!this.sessionCode || !equalSecret(code, this.sessionCode)) {
      peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "Invalid session code." }));
      peer.close(1008, "Invalid session code");
      return;
    }
    if ([...this.pending.values()].some((item) => item.peer === peer) || [...this.players.values()].some((item) => item.peer === peer)) {
      peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "This connection already submitted a join request." }));
      return;
    }
    let campaignPlayerId;
    let campaignRosterId;
    let claimCampaignFirstEntry = false;
    if (campaignReturnCode) {
      if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(campaignReturnCode) || !this.campaignReturnCodeHandler) {
        peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "This campaign entry code is invalid or unavailable. Ask the GM to generate a fresh code." }));
        peer.close(1008, "Invalid campaign entry code");
        return;
      }
      const attempts = (this.campaignReturnAttemptTimes.get(remoteAddress) ?? []).filter((timestamp) => now - timestamp < 6e4);
      if (attempts.length >= 5) {
        peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "Too many campaign entry-code attempts. Try again in one minute." }));
        peer.close(1008, "Campaign entry rate limited");
        return;
      }
      attempts.push(now);
      this.campaignReturnAttemptTimes.set(remoteAddress, attempts);
      const reservedPlayerId = (0, import_node_crypto10.randomUUID)();
      try {
        const claim = await this.campaignReturnCodeHandler(reservedPlayerId, displayName ?? "", campaignReturnCode);
        displayName = cleanDisplayName(claim.playerName);
        if (!displayName) throw new Error("The campaign roster entry has an invalid player name.");
        if (!/^[0-9a-f-]{36}$/i.test(claim.campaignPlayerId)) throw new Error("The campaign roster identity is invalid. Ask the GM to regenerate the entry code.");
        campaignRosterId = claim.campaignPlayerId;
        claimCampaignFirstEntry = claim.firstCampaignEntry === true;
        campaignPlayerId = claim.previousPlayerId && /^[0-9a-f-]{36}$/i.test(claim.previousPlayerId) ? claim.previousPlayerId : reservedPlayerId;
      } catch (error) {
        const reason = error instanceof Error ? error.message : "The campaign entry code could not be verified.";
        peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: reason.slice(0, 240) }));
        peer.close(1008, "Campaign entry code rejected");
        return;
      }
    } else if (!displayName) {
      peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "Enter a valid display name or use a GM-issued campaign entry code." }));
      peer.close(1008, "Invalid display name");
      return;
    }
    if (peer.closed || !this.running) return;
    if (this.pending.size + this.players.size >= this.maxPlayers && !(campaignPlayerId && this.players.has(campaignPlayerId))) {
      peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "The session is full." }));
      peer.close(1008, "Session full");
      return;
    }
    if (campaignRosterId && this.campaignRosterJoinLocks.has(campaignRosterId)) {
      peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "This campaign player is already joining. Wait a moment and try again." }));
      peer.close(1008, "Campaign player join already pending");
      return;
    }
    if (campaignRosterId) this.campaignRosterJoinLocks.add(campaignRosterId);
    const firstMessageTimer = this.firstMessageTimers.get(peer);
    if (firstMessageTimer) clearTimeout(firstMessageTimer);
    this.firstMessageTimers.delete(peer);
    const requestId = (0, import_node_crypto10.randomUUID)();
    const request = {
      requestId,
      displayName,
      remoteAddress: remoteAddress.slice(0, 80),
      requestedAt: Date.now(),
      peer,
      ...campaignPlayerId ? { playerId: campaignPlayerId } : {},
      ...campaignRosterId ? { campaignRosterId, campaignFirstEntry: claimCampaignFirstEntry } : {},
      timeout: setTimeout(() => {
        if (!this.pending.has(requestId)) return;
        this.pending.delete(requestId);
        peer.sendJson(envelope("session.rejected", { requestId, reason: "The request expired. Ask the GM to approve a new connection." }));
        peer.close(1008, "Join request expired");
        this.emit({ type: "join-expired", requestId, displayName: request.displayName });
      }, this.joinTimeoutMs)
    };
    this.pending.set(requestId, request);
    peer.sendJson(envelope("session.pending", { requestId }));
    if (campaignPlayerId) {
      try {
        await this.approveJoin(requestId);
      } finally {
        if (campaignRosterId) this.campaignRosterJoinLocks.delete(campaignRosterId);
      }
      return;
    }
    this.emit({ type: "join-request", request: { requestId, displayName: request.displayName, remoteAddress: request.remoteAddress, requestedAt: request.requestedAt } });
  }
  async handleResume(peer, clientMessageId, payload) {
    const token = typeof payload.resumeToken === "string" ? payload.resumeToken : "";
    if (token.length < 32 || token.length > 256) {
      peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "Invalid resume token." }));
      peer.close(1008, "Invalid resume token");
      return;
    }
    const tokenHash = hashToken(token);
    const player = [...this.players.values()].find((candidate) => equalSecret(candidate.tokenHash, tokenHash));
    if (!player) {
      peer.sendJson(envelope("session.rejected", { requestId: clientMessageId, reason: "This resume token is no longer valid." }));
      peer.close(1008, "Invalid resume token");
      return;
    }
    if (player.peer && player.peer !== peer) player.peer.close(4001, "Connection resumed elsewhere");
    const firstMessageTimer = this.firstMessageTimers.get(peer);
    if (firstMessageTimer) clearTimeout(firstMessageTimer);
    this.firstMessageTimers.delete(peer);
    const previousTokenHash = player.tokenHash;
    const rotatedToken = (0, import_node_crypto10.randomBytes)(32).toString("base64url");
    player.tokenHash = hashToken(rotatedToken);
    player.peer = peer;
    player.online = false;
    player.lastSeenAt = Date.now();
    try {
      await this.persistNow();
    } catch (error) {
      player.tokenHash = previousTokenHash;
      player.peer = null;
      player.online = false;
      peer.sendJson(envelope("session.rejected", {
        requestId: clientMessageId,
        reason: `The GM host could not save reconnection state. Retry after host storage is available. ${error instanceof Error ? error.message.slice(0, 120) : ""}`
      }));
      peer.close(1011, "Host could not persist reconnection");
      return;
    }
    if (peer.closed || !this.running) {
      player.tokenHash = previousTokenHash;
      player.peer = null;
      player.online = false;
      await this.persistNow();
      return;
    }
    player.online = true;
    this.peers.add(peer);
    peer.onClose(() => this.handlePeerClose(peer));
    peer.sendJson(envelope("session.approved", { requestId: clientMessageId, playerId: player.playerId, resumeToken: rotatedToken, role: "player", campaignRosterMember: Boolean(player.campaignRosterId), campaignRequiresCharacterApproval: Boolean(player.campaignRosterId && this.verifiedCharacters.listApproved(player.playerId).length === 0) }));
    this.sendApprovedRestCharacterIds(peer, player.playerId);
    this.sendRollHistory(peer, player.playerId);
    this.sendRestHistory(peer);
    this.sendVerifiedCharacterProfiles(peer, player.playerId);
    for (const prepared of this.restAuthority.pendingForPlayer(player.playerId)) peer.sendJson(envelope("rest.prepared", { prepared }));
    this.sendPendingForOthers(player.playerId);
    this.broadcast(envelope("player.connected", { playerId: player.playerId, displayName: player.displayName }));
    this.emit({ type: "player-connected", player: this.toPlayerSnapshot(player) });
  }
  getCharacterProfileProposals() {
    return this.verifiedCharacters.listProposals();
  }
  getApprovedCharacterProfiles(playerId) {
    return this.verifiedCharacters.listApproved(playerId);
  }
  getTrustedTemplateContracts() {
    return this.verifiedCharacters.listTrustedTemplates();
  }
  async syncTrustedTemplateContracts(contracts) {
    const previousVerified = this.verifiedCharacters.exportState();
    const previousRest = this.restAuthority.exportState();
    try {
      const result = this.verifiedCharacters.syncTrustedTemplates(contracts);
      const restFingerprints = new Map(contracts.map((contract) => [contract.templateId, contract.restFingerprint]));
      const executionFingerprints = new Map(contracts.map((contract) => [contract.templateId, contract.fingerprint]));
      const removedRestProfiles = this.restAuthority.pruneProfilesAgainstTemplates(restFingerprints, executionFingerprints);
      await this.persistNow();
      return { ...result, removedRestProfiles };
    } catch (error) {
      this.verifiedCharacters.restoreState(previousVerified);
      this.restAuthority.restoreState(previousRest);
      throw error;
    }
  }
  async approveCharacterProfile(proposalId, authoritativeValues = {}) {
    const before = this.verifiedCharacters.exportState();
    const approved = this.verifiedCharacters.approve(proposalId, authoritativeValues);
    const owner = this.players.get(approved.ownerPlayerId);
    try {
      await this.persistNow();
      if (owner?.campaignRosterId && this.campaignCharacterApprovalHandler) {
        await this.campaignCharacterApprovalHandler(owner.campaignRosterId);
      }
    } catch (error) {
      this.verifiedCharacters.restoreState(before);
      try {
        await this.persistNow();
      } catch {
      }
      throw error;
    }
    if (owner?.online) owner.peer?.sendJson(envelope("character.profile.approved", { profile: toPublicApprovedCharacterProfile(approved) }));
    this.emit({ type: "character-profile-approved", profileId: approved.profileId });
    return true;
  }
  async rejectCharacterProfile(proposalId, reason = "The GM did not approve this character profile.") {
    const proposal = this.verifiedCharacters.getProposal(proposalId);
    if (!proposal) return false;
    const before = this.verifiedCharacters.exportState();
    this.verifiedCharacters.reject(proposalId);
    try {
      await this.persistNow();
    } catch (error) {
      this.verifiedCharacters.restoreState(before);
      throw error;
    }
    const owner = this.players.get(proposal.ownerPlayerId);
    if (owner?.online) owner.peer?.sendJson(envelope("character.profile.rejected", {
      proposalId,
      characterId: proposal.profile.characterId,
      reason: reason.slice(0, 200)
    }));
    this.emit({ type: "character-profile-rejected", proposalId });
    return true;
  }
  async revokeCharacterProfile(playerId, characterId) {
    const before = this.verifiedCharacters.exportState();
    const changed = this.verifiedCharacters.revoke(playerId, characterId);
    if (!changed) return false;
    try {
      await this.persistNow();
    } catch (error) {
      this.verifiedCharacters.restoreState(before);
      throw error;
    }
    const player = this.players.get(playerId);
    if (player?.online) player.peer?.sendJson(envelope("character.profile.rejected", {
      proposalId: "",
      characterId,
      reason: "The GM revoked this character verification."
    }));
    return true;
  }
  handleCharacterProfileChallengeRequest(peer, requestId) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "profile-challenge-rejected", reason: "You must be an approved, connected player to request a character-verification challenge." }));
      return;
    }
    const now = Date.now();
    const recent = (this.profileChallengeTimes.get(player.playerId) ?? []).filter((timestamp) => now - timestamp < 6e4);
    if (recent.length >= 6) {
      this.profileChallengeTimes.set(player.playerId, recent);
      peer.sendJson(envelope("request.rejected", { requestId, code: "profile-challenge-rate-limited", reason: "Character-verification challenge requests are temporarily rate limited." }));
      return;
    }
    recent.push(now);
    this.profileChallengeTimes.set(player.playerId, recent);
    try {
      const challenge = this.verifiedCharacters.issueChallenge(player.playerId);
      peer.sendJson(envelope("character.profile.challenge", { requestId, challenge }));
    } catch (error) {
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "profile-challenge-rejected",
        reason: error instanceof Error ? error.message.slice(0, 200) : "The host could not issue a verification challenge."
      }));
    }
  }
  async handleCharacterProfilePropose(peer, requestId, payload) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "profile-proposal-rejected", reason: "You must be an approved, connected player to submit a character profile." }));
      return;
    }
    const now = Date.now();
    const recent = (this.profileProposalTimes.get(player.playerId) ?? []).filter((timestamp) => now - timestamp < PROFILE_PROPOSAL_WINDOW_MS);
    if (recent.length >= PROFILE_PROPOSAL_LIMIT_PER_WINDOW) {
      this.profileProposalTimes.set(player.playerId, recent);
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "profile-proposal-rate-limited",
        reason: "Character verification requests are limited to three per minute. Wait before submitting another profile."
      }));
      return;
    }
    recent.push(now);
    this.profileProposalTimes.set(player.playerId, recent);
    const previous = this.verifiedCharacters.exportState();
    try {
      const proposal = this.verifiedCharacters.propose(player.playerId, player.displayName, payload.profile);
      await this.persistNow();
      peer.sendJson(envelope("character.profile.pending", {
        requestId,
        proposalId: proposal.proposalId,
        characterId: proposal.profile.characterId,
        characterName: proposal.profile.characterName,
        fieldCount: proposal.hostFields.length
      }));
      this.emit({ type: "character-profile-proposed", proposalId: proposal.proposalId });
    } catch (error) {
      this.verifiedCharacters.restoreState(previous);
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "profile-proposal-rejected",
        reason: error instanceof Error ? error.message.slice(0, 240) : "The host rejected this character profile."
      }));
    }
  }
  sendVerifiedCharacterProfiles(peer, playerId) {
    for (const profile of this.verifiedCharacters.listApproved(playerId)) {
      peer.sendJson(envelope("character.profile.approved", { profile: toPublicApprovedCharacterProfile(profile) }));
    }
  }
  sendApprovedRestCharacterIds(peer, playerId) {
    peer.sendJson(envelope("rest.approved.characters", {
      characterIds: this.restAuthority.getApprovedCharacterIds(playerId)
    }));
  }
  async handleVerifiedDiceFieldRoll(peer, requestId, payload) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "dice-field-roll-rejected", reason: "You must be an approved, connected player to roll." }));
      return;
    }
    const characterId = typeof payload.characterId === "string" ? payload.characterId : "";
    const characterName = cleanDisplayName(payload.characterName);
    const fieldKey = typeof payload.fieldKey === "string" ? payload.fieldKey.trim() : "";
    const sourceRevision = typeof payload.sourceRevision === "string" ? payload.sourceRevision : "";
    const templateId = typeof payload.templateId === "string" ? payload.templateId : "";
    const templateFingerprint = typeof payload.templateFingerprint === "string" ? payload.templateFingerprint : "";
    const visibility = payload.visibility;
    const referenceValues = payload.referenceValues;
    const linkFormula = typeof payload.linkFormula === "string" ? payload.linkFormula.trim() : "";
    const linkLabel = typeof payload.linkLabel === "string" ? cleanDisplayName(payload.linkLabel)?.slice(0, 80) ?? "" : "";
    const prependTemplateDefaultDice = payload.prependTemplateDefaultDice === true;
    const requestedAdvantage = payload.requestedAdvantage;
    if (payload.prependTemplateDefaultDice !== void 0 && typeof payload.prependTemplateDefaultDice !== "boolean" || prependTemplateDefaultDice && !linkFormula || requestedAdvantage !== void 0 && !isRequestedAdvantage(requestedAdvantage)) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "dice-field-roll-rejected", reason: "The queued roll modifier request is invalid." }));
      return;
    }
    if (!isOpaqueCharacterId(characterId) || !characterName || !fieldKey || fieldKey.length > 100 || !sourceRevision || sourceRevision.length > 128 || !templateId || templateId.length > 128 || templateFingerprint !== "" && !/^[a-f0-9]{64}$/.test(templateFingerprint) || !isRollVisibility(visibility) || !isRecord13(referenceValues) || Object.keys(referenceValues).length > 80 || Object.values(referenceValues).some((value) => !Number.isSafeInteger(value) || Math.abs(Number(value)) > 1e9) || payload.linkFormula !== void 0 && (!linkFormula || linkFormula.length > 500) || payload.linkLabel !== void 0 && (!linkLabel || linkLabel.length > 80)) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "dice-field-roll-rejected", reason: "The Template Dice Field request is invalid." }));
      return;
    }
    const trustedTemplate = this.verifiedCharacters.getTrustedTemplate(templateId);
    if (!trustedTemplate || templateFingerprint && trustedTemplate.fingerprint !== templateFingerprint) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "trusted-template-mismatch", reason: "The GM has not selected this Template for the session, or its execution fingerprint changed." }));
      return;
    }
    if (linkFormula) {
      const genericLink = fieldKey === FORGE_GENERIC_ROLL_LINK_FIELD_KEY;
      const field2 = genericLink ? void 0 : trustedTemplate.fields.find((item) => item.key === fieldKey);
      if (!field2 && !genericLink) {
        peer.sendJson(envelope("request.rejected", { requestId, code: "roll-link-field-not-in-template", reason: "This roll link does not belong to a Field in the GM-selected Template." }));
        return;
      }
      let formulaToRoll = linkFormula;
      if (prependTemplateDefaultDice) {
        try {
          formulaToRoll = prependTemplateDefaultDiceToQueuedFormula(formulaToRoll, trustedTemplate.diceSet);
        } catch (error) {
          peer.sendJson(envelope("request.rejected", { requestId, code: "template-default-dice-unavailable", reason: error instanceof Error ? error.message.slice(0, 200) : "The GM Template Dice Set has no valid default dice." }));
          return;
        }
      }
      formulaToRoll = applyRequestedAdvantage(formulaToRoll, requestedAdvantage);
      const parsedLink = parseForgeDiceFormula(formulaToRoll);
      if (!parsedLink.ok) {
        peer.sendJson(envelope("request.rejected", { requestId, code: "roll-link-formula-invalid", reason: `Invalid Forge roll link formula: ${parsedLink.message}` }));
        return;
      }
      const label = typeof field2?.label === "string" && field2.label.trim() ? field2.label.trim().slice(0, 80) : linkLabel || "Statblock roll";
      await this.executeRoll(peer, player, requestId, {
        characterId,
        characterName,
        label,
        formula: formulaToRoll,
        diceSet: trustedTemplate.diceSet,
        visibility,
        sendToAtlas: true
      });
      return;
    }
    const field = trustedTemplate.diceFields.find((item) => item.fieldKey === fieldKey);
    if (!field) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "dice-field-not-in-template", reason: "This Field has no formula in the GM-selected Template." }));
      return;
    }
    const expectedReferences = [...field.references].sort();
    const suppliedReferences = Object.keys(referenceValues).sort();
    if (expectedReferences.length !== suppliedReferences.length || expectedReferences.some((reference, index) => reference !== suppliedReferences[index])) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "dice-field-references-mismatch", reason: "The character values do not match the references required by this Template Field. Refresh the statblock and try again." }));
      return;
    }
    let formula;
    try {
      formula = resolveApprovedDiceFieldFormula({
        fieldKey: field.fieldKey,
        label: field.label,
        hostFormula: field.formula,
        references: field.references
      }, referenceValues, trustedTemplate.fieldKeys);
    } catch (error) {
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "template-formula-invalid",
        reason: error instanceof Error ? error.message.slice(0, 200) : "The Template formula could not be resolved with this character values snapshot."
      }));
      return;
    }
    formula = applyRequestedAdvantage(formula, requestedAdvantage);
    await this.executeRoll(peer, player, requestId, {
      characterId,
      characterName,
      label: field.label,
      formula,
      diceSet: trustedTemplate.diceSet,
      visibility,
      sendToAtlas: true
    });
  }
  /** Executes a GM-local Forge roll link from any rendered Field, without a per-roll approval step. */
  async rollForgeLinkAsGM(input) {
    if (!this.running || this.stopping) throw new Error("Start the GM session before rolling from a Forge statblock.");
    if (typeof input.requestId !== "string" || input.requestId.length < 1 || input.requestId.length > 100 || !isOpaqueCharacterId(input.characterId) || !cleanDisplayName(input.characterName) || typeof input.fieldKey !== "string" || !input.fieldKey.trim() || input.fieldKey.length > 100 || typeof input.formula !== "string" || !input.formula.trim() || input.formula.length > 500 || typeof input.templateId !== "string" || !input.templateId.trim() || input.templateId.length > 128 || !/^[a-f0-9]{64}$/.test(input.templateFingerprint) || input.prependTemplateDefaultDice !== void 0 && typeof input.prependTemplateDefaultDice !== "boolean" || input.requestedAdvantage !== void 0 && !isRequestedAdvantage(input.requestedAdvantage)) {
      throw new Error("The direct Forge roll-link request is invalid.");
    }
    const duplicate = this.rollLog.list().find((entry2) => entry2.requestId === input.requestId);
    if (duplicate) return duplicate;
    const contract = this.verifiedCharacters.getTrustedTemplate(input.templateId);
    if (!contract || contract.fingerprint !== input.templateFingerprint) {
      throw new Error("This Template is not selected for the session or its fingerprint changed.");
    }
    const genericLink = input.fieldKey === FORGE_GENERIC_ROLL_LINK_FIELD_KEY;
    const field = genericLink ? void 0 : contract.fields.find((candidate) => candidate.key === input.fieldKey);
    if (!field && !genericLink) throw new Error("This roll link does not belong to a Field in the GM-selected Template.");
    let formulaToRoll = input.formula.trim();
    if (input.prependTemplateDefaultDice) {
      formulaToRoll = prependTemplateDefaultDiceToQueuedFormula(formulaToRoll, contract.diceSet);
    }
    formulaToRoll = applyRequestedAdvantage(formulaToRoll, input.requestedAdvantage);
    const parsed = parseForgeDiceFormula(formulaToRoll);
    if (!parsed.ok) throw new Error(`Invalid Forge roll link formula: ${parsed.message}`);
    const label = typeof field?.label === "string" && field.label.trim() ? field.label.trim().slice(0, 80) : (typeof input.linkLabel === "string" ? cleanDisplayName(input.linkLabel)?.slice(0, 80) : null) || "Statblock roll";
    const gmPlayer = {
      playerId: "gm",
      displayName: "GM",
      online: true,
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      tokenHash: "",
      peer: null,
      rollTimes: [],
      processedRollRequestIds: /* @__PURE__ */ new Set(),
      restTimes: []
    };
    await this.executeRoll(null, gmPlayer, input.requestId, {
      characterId: input.characterId,
      characterName: cleanDisplayName(input.characterName),
      label,
      formula: formulaToRoll,
      diceSet: contract.diceSet,
      visibility: "public",
      sendToAtlas: true,
      localCharacterPath: input.localCharacterPath
    });
    const entry = this.rollLog.list().find((candidate) => candidate.requestId === input.requestId);
    if (!entry) throw new Error("The GM host did not publish the Forge roll-link result.");
    return entry;
  }
  /** Executes a GM-local Forge Dice Field directly, without a network approval step. */
  async rollDiceFieldAsGM(input) {
    if (!this.running || this.stopping) throw new Error("Start the GM session before rolling from a Forge statblock.");
    if (typeof input.requestId !== "string" || input.requestId.length < 1 || input.requestId.length > 100 || !isOpaqueCharacterId(input.characterId) || !cleanDisplayName(input.characterName) || typeof input.fieldKey !== "string" || !input.fieldKey.trim() || input.fieldKey.length > 100 || typeof input.templateId !== "string" || !input.templateId.trim() || input.templateId.length > 128 || !/^[a-f0-9]{64}$/.test(input.templateFingerprint) || !isRecord13(input.referenceValues) || input.requestedAdvantage !== void 0 && !isRequestedAdvantage(input.requestedAdvantage)) {
      throw new Error("The direct Forge Dice Field roll request is invalid.");
    }
    const duplicate = this.rollLog.list().find((entry2) => entry2.requestId === input.requestId);
    if (duplicate) return duplicate;
    const contract = this.verifiedCharacters.getTrustedTemplate(input.templateId);
    if (!contract || contract.fingerprint !== input.templateFingerprint) {
      throw new Error("This Template is not selected for the session or its fingerprint changed.");
    }
    const field = contract.diceFields.find((candidate) => candidate.fieldKey === input.fieldKey);
    if (!field) throw new Error("This Field has no executable formula in the GM-selected Template.");
    const expectedReferences = [...field.references].sort();
    const suppliedReferences = Object.keys(input.referenceValues).sort();
    if (expectedReferences.length !== suppliedReferences.length || expectedReferences.some((reference, index) => reference !== suppliedReferences[index]) || Object.values(input.referenceValues).some((value) => !Number.isSafeInteger(value) || Math.abs(Number(value)) > 1e9)) {
      throw new Error("The character values do not match the references required by this Template Field.");
    }
    const formula = applyRequestedAdvantage(resolveApprovedDiceFieldFormula({
      fieldKey: field.fieldKey,
      label: field.label,
      hostFormula: field.formula,
      references: field.references
    }, input.referenceValues, contract.fieldKeys), input.requestedAdvantage);
    const gmPlayer = {
      playerId: "gm",
      displayName: "GM",
      online: true,
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      tokenHash: "",
      peer: null,
      rollTimes: [],
      processedRollRequestIds: /* @__PURE__ */ new Set(),
      restTimes: []
    };
    await this.executeRoll(null, gmPlayer, input.requestId, {
      characterId: input.characterId,
      characterName: cleanDisplayName(input.characterName),
      label: field.label,
      formula,
      diceSet: contract.diceSet,
      visibility: "public",
      sendToAtlas: true,
      localCharacterPath: input.localCharacterPath
    });
    const entry = this.rollLog.list().find((candidate) => candidate.requestId === input.requestId);
    if (!entry) throw new Error("The GM host did not publish the Forge Dice Field roll.");
    return entry;
  }
  async executeRoll(peer, player, requestId, input) {
    if (player.processedRollRequestIds.has(requestId) || this.rollLog.list().some((entry2) => entry2.requestId === requestId)) {
      peer?.sendJson(envelope("request.rejected", { requestId, reason: "This roll request was already processed." }));
      return;
    }
    const now = Date.now();
    player.rollTimes = player.rollTimes.filter((timestamp) => now - timestamp < ROLL_WINDOW_MS);
    if (player.rollTimes.length >= ROLL_LIMIT_PER_WINDOW) {
      peer?.sendJson(envelope("request.rejected", { requestId, reason: "Roll rate limit exceeded. Please wait before rolling again." }));
      return;
    }
    player.rollTimes.push(now);
    const parsed = parseForgeDiceFormula(input.formula);
    if (!parsed.ok) {
      peer?.sendJson(envelope("request.rejected", { requestId, code: "verified-formula-invalid", reason: `Invalid GM Template Dice Formula: ${parsed.message}` }));
      if (!peer) throw new Error(`Invalid GM Template Dice Formula: ${parsed.message}`);
      return;
    }
    if (parsed.requestedAdvantage && !input.diceSet) {
      const reason = "Advantage/Disadvantage requires a Dice Set that defines its behavior.";
      peer?.sendJson(envelope("request.rejected", { requestId, code: "dice-set-required-for-advantage", reason }));
      if (!peer) throw new Error(reason);
      return;
    }
    let result;
    try {
      result = input.sendToAtlas && this.atlasRollExecutor ? await this.atlasRollExecutor({
        formula: input.formula,
        ...input.diceSet ? { diceSet: input.diceSet } : {},
        characterId: input.characterId,
        characterName: input.characterName,
        fieldLabel: input.label,
        localCharacterPath: input.localCharacterPath
      }) : null;
      if (!result) result = input.diceSet ? rollForgeFormulaWithDiceSet(input.formula, input.diceSet) : rollForgeFormula(input.formula);
    } catch (error) {
      peer?.sendJson(envelope("request.rejected", { requestId, reason: error instanceof Error ? error.message.slice(0, 200) : "The formula could not be rolled." }));
      if (!peer) throw error;
      return;
    }
    const entry = {
      eventId: (0, import_node_crypto10.randomUUID)(),
      requestId,
      playerId: player.playerId,
      playerName: player.displayName,
      characterId: input.characterId,
      characterName: input.characterName,
      label: input.label,
      formula: input.formula,
      result,
      visibility: input.visibility,
      createdAt: Date.now()
    };
    const resultEnvelope = envelope("roll.result", { entry });
    if (Buffer.byteLength(JSON.stringify(resultEnvelope), "utf8") > 12 * 1024 || result.rolls.length > 120) {
      peer?.sendJson(envelope("request.rejected", { requestId, reason: "This roll result is too detailed to share in one event. Reduce the number of dice or modifiers." }));
      if (!peer) throw new Error("The Atlas roll result is too detailed to share in one event.");
      return;
    }
    player.processedRollRequestIds.add(requestId);
    while (player.processedRollRequestIds.size > 500) {
      const oldest = player.processedRollRequestIds.values().next().value;
      if (!oldest) break;
      player.processedRollRequestIds.delete(oldest);
    }
    this.rollLog.add(entry);
    try {
      await this.persistNow();
    } catch {
      this.rollLog.remove(entry.eventId);
      player.processedRollRequestIds.delete(requestId);
      peer?.sendJson(envelope("request.rejected", { requestId, code: "host-persistence-failed", reason: "The GM host could not durably save this roll, so it was not published." }));
      if (!peer) throw new Error("The GM host could not durably save this roll.");
      return;
    }
    this.emit({ type: "roll-created", entry });
    peer?.sendJson(envelope("roll.accepted", { requestId, eventId: entry.eventId, visibility: input.visibility }));
    if (input.visibility === "public") {
      if (peer) {
        peer.sendJson(resultEnvelope);
        this.broadcastExcept(resultEnvelope, peer);
      } else {
        this.broadcast(resultEnvelope);
      }
    } else if (input.visibility === "private") {
      peer?.sendJson(resultEnvelope);
    }
  }
  handleForOthersTargetsRequest(peer, requestId, payload) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "for-others-targets-rejected", reason: "You must be an approved, connected player to request For Others targets." }));
      return;
    }
    const sourceCharacterId = typeof payload.sourceCharacterId === "string" ? payload.sourceCharacterId : "";
    if (!isOpaqueCharacterId(sourceCharacterId)) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "for-others-targets-rejected", reason: "The source character alias is invalid." }));
      return;
    }
    if (player.campaignRosterId && !this.verifiedCharacters.getApproved(player.playerId, sourceCharacterId)) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "campaign-character-approval-required", reason: "Submit this campaign character sheet and wait for GM approval before using Rest." }));
      return;
    }
    const targets = this.restAuthority.listForOthersTargets(player.playerId, sourceCharacterId).filter((target) => {
      const owner = this.players.get(target.ownerPlayerId);
      return owner?.online === true && (!owner.campaignRosterId || Boolean(this.verifiedCharacters.getApproved(owner.playerId, target.characterId)));
    }).map((target) => ({
      characterId: target.characterId,
      characterName: target.characterName.slice(0, 80),
      playerName: (this.players.get(target.ownerPlayerId)?.displayName ?? "Player").slice(0, 40)
    }));
    peer.sendJson(envelope("rest.for-others.targets", { requestId, targets }));
  }
  async handleRestProfileSync(peer, requestId, payload) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "rest-profile-rejected", reason: "You must be an approved, connected player to sync a Rest profile." }));
      return;
    }
    if (!isRecord13(payload.profile) || payload.profile.version !== 2 || !isOpaqueCharacterId(payload.profile.characterId) || !isRemoteRestProfile(payload.profile) || typeof payload.profile.restFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(payload.profile.restFingerprint)) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "rest-profile-rejected", reason: "The Rest profile is invalid or exceeds the supported 8 KB limit." }));
      return;
    }
    try {
      const incoming = payload.profile;
      if (player.campaignRosterId && !this.verifiedCharacters.getApproved(player.playerId, incoming.characterId)) {
        throw Object.assign(new Error("Submit this character sheet and wait for GM approval before requesting Rest approval."), { code: "campaign-character-approval-required" });
      }
      const trustedTemplate = this.verifiedCharacters.getTrustedTemplate(incoming.templateId);
      if (!trustedTemplate) {
        throw new Error("This Template is not in the GM session catalog. The GM must select it in Session Templates and refresh the host catalog.");
      }
      if (trustedTemplate.restFingerprint !== incoming.restFingerprint) {
        throw new Error("The Rest rules or Fields do not match the GM-approved Template. Reload the character and sync its Rest profile again.");
      }
      const trustedProjection = createTrustedRestTemplateProjection({
        fields: trustedTemplate.fields,
        recovery: trustedTemplate.recovery,
        layoutBlocks: trustedTemplate.layoutBlocks,
        headerHitPoints: trustedTemplate.headerHitPoints
      });
      const hostFields = new Map(trustedTemplate.fields.map((field) => [String(field.key), field]));
      const requestedKeys = incoming.snapshot.template.fields.map((field) => String(field.key));
      const projectedKeys = trustedProjection.fields.map((field) => field.key);
      const requestedKeySet = new Set(requestedKeys);
      if (requestedKeySet.size !== requestedKeys.length || requestedKeys.length !== projectedKeys.length || projectedKeys.some((key) => !requestedKeySet.has(key))) {
        throw new Error("The Rest profile Fields do not match the dependencies of the GM-approved Rest rules. Reload the character and sync its Rest profile again.");
      }
      const sanitized = structuredClone(incoming);
      sanitized.snapshot.template.fields = structuredClone(trustedProjection.fields);
      sanitized.snapshot.template.recovery = structuredClone(trustedProjection.recovery);
      sanitized.snapshot.template.layout = { blocks: structuredClone(trustedProjection.layoutBlocks) };
      if (trustedProjection.headerHitPoints) {
        sanitized.snapshot.template.header = { hitPoints: structuredClone(trustedProjection.headerHitPoints) };
      } else {
        delete sanitized.snapshot.template.header;
      }
      const sanitizedKeys = new Set(trustedProjection.dependencyKeys);
      sanitized.snapshot.data = Object.fromEntries(Object.entries(sanitized.snapshot.data).filter(([key]) => sanitizedKeys.has(key) || key === "__forgeResourceValues"));
      sanitized.numericFields = Object.fromEntries(Object.entries(sanitized.numericFields).filter(([key]) => projectedKeys.includes(key) && (hostFields.get(key)?.type === "number" || hostFields.get(key)?.type === "rating")));
      const resourceValueMap2 = sanitized.snapshot.data.__forgeResourceValues;
      if (isRecord13(resourceValueMap2)) {
        const allowedResourceKeys = new Set(trustedProjection.resourceKeys);
        sanitized.snapshot.data.__forgeResourceValues = Object.fromEntries(Object.entries(resourceValueMap2).filter(([key]) => allowedResourceKeys.has(key)));
      }
      const profile = this.restAuthority.syncProfile(player.playerId, sanitized, player.displayName);
      this.schedulePersist();
      peer.sendJson(envelope("rest.profile.synced", {
        requestId,
        characterId: profile.characterId,
        revision: profile.snapshot.revision
      }));
    } catch (error) {
      if (error instanceof RestStateApprovalRequiredError) {
        await this.persistNow().catch(() => void 0);
        this.emit({ type: "rest-state-proposed", proposalId: error.proposalId });
        peer.sendJson(envelope("request.rejected", {
          requestId,
          code: "rest-state-approval-required",
          reason: error.message.slice(0, 240)
        }));
        return;
      }
      const rejectionCode = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code.slice(0, 80) : "rest-profile-rejected";
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: rejectionCode,
        reason: error instanceof Error ? error.message.slice(0, 240) : "The host rejected this Rest profile."
      }));
    }
  }
  async handleRestRequest(peer, requestId, payload) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "rest-prepare-rejected", reason: "You must be an approved, connected player to request Rest." }));
      return;
    }
    const now = Date.now();
    player.restTimes = player.restTimes.filter((timestamp) => now - timestamp < 6e4);
    if (player.restTimes.length >= 6) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "rest-prepare-rejected", reason: "Rest request rate limit exceeded. Please wait before trying again." }));
      return;
    }
    player.restTimes.push(now);
    if (!isOpaqueCharacterId(payload.characterId) || !Array.isArray(payload.picks) || payload.picks.length > 48 || !isRecord13(payload.spends) || Object.keys(payload.spends).length > 128 || payload.picks.some((pick) => !isRecord13(pick) || typeof pick.choice !== "string" || pick.choice.length < 1 || pick.choice.length > 100 || typeof pick.action !== "string" || pick.action.length < 1 || pick.action.length > 100 || pick.forOther !== void 0 && pick.forOther !== true || pick.targetCharacterId !== void 0 && (pick.forOther !== true || !isOpaqueCharacterId(pick.targetCharacterId)) || pick.forOther !== true && pick.targetCharacterId !== void 0 || ("targetCharacterName" in pick || "targetPlayerName" in pick)) || Object.entries(payload.spends).some(([key, amount]) => key.length < 1 || key.length > 96 || !Number.isSafeInteger(amount) || Number(amount) < 0 || Number(amount) > 1e6)) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "rest-prepare-rejected", reason: "Rest choices or spend selections are invalid." }));
      return;
    }
    const requestedCharacterId = typeof payload.characterId === "string" ? payload.characterId : "";
    if (player.campaignRosterId && !this.verifiedCharacters.getApproved(player.playerId, requestedCharacterId)) {
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "campaign-character-approval-required",
        reason: "Submit this campaign character sheet and wait for GM approval before using Rest."
      }));
      return;
    }
    const request = {
      characterId: requestedCharacterId,
      restButtonId: typeof payload.restButtonId === "string" ? payload.restButtonId : "",
      picks: payload.picks,
      spends: payload.spends,
      expectedRevision: typeof payload.expectedRevision === "string" ? payload.expectedRevision : "",
      idempotencyKey: typeof payload.idempotencyKey === "string" ? payload.idempotencyKey : ""
    };
    for (const pick of request.picks) {
      if (pick.forOther !== true) continue;
      const targetId = pick.targetCharacterId;
      const approvedTarget = typeof targetId === "string" ? this.restAuthority.listForOthersTargets(player.playerId, request.characterId).find((target) => target.characterId === targetId) : void 0;
      const targetPlayer = approvedTarget ? this.players.get(approvedTarget.ownerPlayerId) : void 0;
      const targetSheetApproved = Boolean(approvedTarget && targetPlayer && (!targetPlayer.campaignRosterId || this.verifiedCharacters.getApproved(targetPlayer.playerId, approvedTarget.characterId)));
      if (!approvedTarget || !targetPlayer?.online || !targetPlayer.peer || targetPlayer.peer.closed || !targetSheetApproved) {
        peer.sendJson(envelope("request.rejected", {
          requestId,
          code: "for-others-target-unavailable",
          reason: "The selected recipient is no longer GM-authorized or is not connected. Refresh the target list and try again."
        }));
        return;
      }
    }
    try {
      const prepared = await this.restAuthority.prepare(player.playerId, requestId, request);
      await this.persistNow();
      if ("entry" in prepared) {
        peer.sendJson(envelope("rest.committed", { requestId, committed: prepared }));
        return;
      }
      if ("kind" in prepared && prepared.kind === "for-others") {
        this.sendPendingForOthers(prepared.source.participantPlayerId);
        if (prepared.target) this.sendPendingForOthers(prepared.target.participantPlayerId);
        return;
      }
      const payloadToSend = "pending" in prepared ? prepared.prepared : prepared;
      const message = envelope("rest.prepared", { prepared: payloadToSend });
      if (Buffer.byteLength(JSON.stringify(message), "utf8") > 14 * 1024) {
        peer.sendJson(envelope("request.rejected", { requestId, reason: "The prepared Rest changes are too large to transmit. Reduce the number of affected Resources or Counters." }));
        return;
      }
      peer.sendJson(message);
    } catch (error) {
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "rest-prepare-rejected",
        reason: error instanceof Error ? error.message.slice(0, 240) : "The host could not prepare this Rest."
      }));
    }
  }
  async handleRestCommitAck(peer, requestId, payload) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, reason: "You must be an approved, connected player to confirm a Rest commit." }));
      return;
    }
    const idempotencyKey = typeof payload.idempotencyKey === "string" ? payload.idempotencyKey : "";
    const characterId = typeof payload.characterId === "string" ? payload.characterId : "";
    if (typeof payload.success !== "boolean" || !idempotencyKey || !characterId) {
      peer.sendJson(envelope("request.rejected", { requestId, reason: "The Rest commit acknowledgement is invalid." }));
      return;
    }
    const pending = this.restAuthority.pendingForPlayer(player.playerId).find((item) => item.idempotencyKey === idempotencyKey);
    const restStateBefore = this.restAuthority.exportState();
    try {
      const committed = this.restAuthority.acknowledge(
        player.playerId,
        player.displayName,
        characterId,
        idempotencyKey,
        payload.success,
        payload.updatedProfile,
        typeof payload.reason === "string" ? payload.reason : void 0
      );
      try {
        await this.persistNow();
      } catch (error) {
        this.restAuthority.restoreState(restStateBefore);
        throw error;
      }
      const response = envelope("rest.committed", { requestId: committed.entry.requestId, committed });
      this.broadcast(response);
      this.emit({ type: "rest-created", entry: committed.entry });
    } catch (error) {
      const stillPending = this.restAuthority.listPendingOperations().some((item) => item.idempotencyKey === idempotencyKey);
      if (stillPending && payload.success === false) {
        try {
          await this.persistNow();
        } catch {
          try {
            this.restAuthority.restoreState(restStateBefore);
          } catch {
          }
        }
      }
      peer.sendJson(envelope("request.rejected", {
        requestId: pending?.requestId ?? requestId,
        code: "rest-commit-rejected",
        reason: error instanceof Error ? error.message.slice(0, 240) : "The host could not confirm this Rest commit."
      }));
    }
  }
  async handleForOthersCommitAck(peer, requestId, payload) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, reason: "You must be an approved, connected player to confirm a For Others Rest commit." }));
      return;
    }
    const transactionId = typeof payload.transactionId === "string" ? payload.transactionId : "";
    const parentIdempotencyKey = typeof payload.parentIdempotencyKey === "string" ? payload.parentIdempotencyKey : "";
    const participantRole = payload.participantRole;
    const characterId = typeof payload.characterId === "string" ? payload.characterId : "";
    if (!transactionId || !parentIdempotencyKey || participantRole !== "source" && participantRole !== "target" || !characterId || typeof payload.success !== "boolean") {
      peer.sendJson(envelope("request.rejected", { requestId, reason: "The coordinated For Others acknowledgement is invalid." }));
      return;
    }
    const restStateBefore = this.restAuthority.exportState();
    try {
      const committed = this.restAuthority.acknowledgeForOthers(
        player.playerId,
        player.displayName,
        transactionId,
        parentIdempotencyKey,
        participantRole,
        characterId,
        payload.success,
        payload.updatedProfile,
        typeof payload.reason === "string" ? payload.reason : void 0
      );
      await this.persistNow();
      if (committed) {
        const response = envelope("rest.committed", { requestId: committed.entry.requestId, committed });
        this.broadcast(response);
        this.emit({ type: "rest-created", entry: committed.entry });
      } else {
        const message = payload.success === true ? "This character has committed its local patch. The GM host is waiting for the other character to confirm." : `The coordinated Rest is paused because this character could not commit its patch: ${typeof payload.reason === "string" ? payload.reason.slice(0, 180) : "local Forge commit failed"}`;
        this.broadcast(envelope("rest.for-others.status", {
          transactionId,
          status: payload.success === true ? "waiting" : "blocked",
          message
        }));
      }
    } catch (error) {
      try {
        this.restAuthority.restoreState(restStateBefore);
      } catch {
      }
      const reason = error instanceof Error ? error.message.slice(0, 240) : "The host could not confirm the coordinated Rest commit.";
      const pendingRequest = this.restAuthority.getForOthersPendingRequest(parentIdempotencyKey);
      const sourcePlayer = pendingRequest ? [...this.players.values()].find((candidate) => candidate.playerId === pendingRequest.ownerPlayerId && candidate.online) : void 0;
      if (pendingRequest && sourcePlayer) {
        sourcePlayer.peer?.sendJson(envelope("request.rejected", {
          requestId: pendingRequest.requestId,
          code: "for-others-commit-rejected",
          reason
        }));
      } else {
        peer.sendJson(envelope("request.rejected", { requestId, code: "for-others-commit-rejected", reason }));
      }
      this.broadcast(envelope("rest.for-others.status", {
        transactionId,
        status: "blocked",
        message: `The coordinated Rest remains pending. Retry with the original request ID after resolving the local save issue: ${reason}`.slice(0, 240)
      }));
    }
  }
  handleTemplateDiceSetRequest(peer, requestId, payload) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "template-dice-set-unauthorized", reason: "You must be an approved, connected player to load a Set Dice profile." }));
      return;
    }
    const templateId = typeof payload.templateId === "string" ? payload.templateId.trim() : "";
    if (!templateId || templateId.length > 128 || /[\\/\u0000-\u001f]/.test(templateId)) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "invalid-template-identity", reason: "The selected character Template identity is invalid." }));
      return;
    }
    const contract = this.verifiedCharacters.getTrustedTemplate(templateId);
    if (!contract || !isForgeTemplateDiceSet(contract.diceSet)) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "template-not-enabled", reason: "The GM has not enabled this exact Template version for the current session." }));
      return;
    }
    peer.sendJson(envelope("template.dice-set.response", {
      requestId,
      templateId,
      templateFingerprint: contract.fingerprint,
      diceSet: contract.diceSet
    }));
  }
  async handleDicePoolRequest(peer, requestId, payload) {
    const player = [...this.players.values()].find((candidate) => candidate.peer === peer && candidate.online);
    if (!player) {
      peer.sendJson(envelope("request.rejected", { requestId, reason: "You must be an approved, connected player to roll." }));
      return;
    }
    const characterId = typeof payload.characterId === "string" ? payload.characterId.trim().slice(0, 100) : "";
    const characterName = cleanDisplayName(payload.characterName) ?? characterId;
    const label = cleanDisplayName(payload.label) ?? "Dice Pool";
    const visibility = payload.visibility;
    let formula;
    let diceSet;
    try {
      formula = buildManualDicePoolFormula(payload.dicePool, payload.modifier ?? 0, payload.options);
    } catch (error) {
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "invalid-dice-pool",
        reason: error instanceof Error ? error.message.slice(0, 200) : "The dice pool is invalid."
      }));
      return;
    }
    if (!characterId || /[\\/]/.test(characterId) || /\.md$/i.test(characterId) || !isRollVisibility(visibility)) {
      peer.sendJson(envelope("request.rejected", { requestId, reason: "Roll request has an invalid character alias or visibility." }));
      return;
    }
    const requestedSide = parseForgeDiceFormula(formula);
    if (!requestedSide.ok) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "invalid-dice-pool", reason: requestedSide.message }));
      return;
    }
    const requestedAdvantage = requestedSide.requestedAdvantage;
    const suppliedTemplateId = payload.templateId;
    const suppliedFingerprint = payload.templateFingerprint;
    if (suppliedTemplateId === void 0 && suppliedFingerprint !== void 0 || suppliedTemplateId !== void 0 && (typeof suppliedTemplateId !== "string" || suppliedTemplateId.trim().length < 1 || suppliedTemplateId.length > 128 || /[\\/\u0000-\u001f]/.test(suppliedTemplateId)) || suppliedFingerprint !== void 0 && (typeof suppliedFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(suppliedFingerprint))) {
      peer.sendJson(envelope("request.rejected", { requestId, code: "invalid-template-identity", reason: "The selected character Template identity is invalid." }));
      return;
    }
    const approvedProfile = this.verifiedCharacters.getApproved(player.playerId, characterId);
    if (player.campaignRosterId && !approvedProfile) {
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "campaign-character-approval-required",
        reason: "This campaign requires a GM-approved Forge character sheet. Open Session, submit the character for GM review, and wait for approval before rolling."
      }));
      return;
    }
    if (approvedProfile) {
      if (suppliedTemplateId !== void 0 && approvedProfile.templateId !== suppliedTemplateId) {
        peer.sendJson(envelope("request.rejected", { requestId, code: "template-profile-mismatch", reason: "The selected character does not match its GM-approved Template profile." }));
        return;
      }
      if (suppliedFingerprint !== void 0 && approvedProfile.templateFingerprint !== suppliedFingerprint) {
        peer.sendJson(envelope("request.rejected", { requestId, code: "template-profile-mismatch", reason: "The selected character does not match its GM-approved Template version." }));
        return;
      }
      const trusted = this.verifiedCharacters.getTrustedTemplate(approvedProfile.templateId);
      if (trusted && trusted.fingerprint === approvedProfile.templateFingerprint) diceSet = trusted.diceSet;
    } else if (typeof suppliedTemplateId === "string") {
      const trusted = this.verifiedCharacters.getTrustedTemplate(suppliedTemplateId);
      if (trusted && (suppliedFingerprint === void 0 || trusted.fingerprint === suppliedFingerprint)) diceSet = trusted.diceSet;
      else if (requestedAdvantage) {
        peer.sendJson(envelope("request.rejected", { requestId, code: "template-not-enabled", reason: "The GM has not enabled this Template for the current session." }));
        return;
      }
    }
    if (requestedAdvantage && !diceSet) {
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "dice-set-required-for-advantage",
        reason: "Advantage/Disadvantage requires a Forge character whose Template is selected by the GM for this session."
      }));
      return;
    }
    if (requestedAdvantage && diceSet && !diceSet[requestedAdvantage]) {
      peer.sendJson(envelope("request.rejected", {
        requestId,
        code: "dice-set-advantage-unsupported",
        reason: `The selected ${diceSet.name} Dice Set does not define ${requestedAdvantage}.`
      }));
      return;
    }
    await this.executeRoll(peer, player, requestId, { characterId, characterName, label, formula, ...diceSet ? { diceSet } : {}, visibility, sendToAtlas: true });
  }
  handlePeerClose(peer) {
    this.peers.delete(peer);
    const firstMessageTimer = this.firstMessageTimers.get(peer);
    if (firstMessageTimer) clearTimeout(firstMessageTimer);
    this.firstMessageTimers.delete(peer);
    for (const [requestId, pending] of this.pending) {
      if (pending.peer !== peer) continue;
      clearTimeout(pending.timeout);
      this.pending.delete(requestId);
      this.emit({ type: "join-expired", requestId, displayName: pending.displayName });
    }
    for (const player of this.players.values()) {
      if (player.peer !== peer) continue;
      player.peer = null;
      player.online = false;
      player.lastSeenAt = Date.now();
      this.broadcast(envelope("player.disconnected", { playerId: player.playerId }));
      this.emit({ type: "player-disconnected", player: this.toPlayerSnapshot(player) });
      if (!this.stopping) this.schedulePersist();
      break;
    }
  }
  sendRollHistory(peer, playerId) {
    const visible = this.rollLog.list().filter((entry) => entry.visibility === "public" || entry.visibility === "private" && entry.playerId === playerId);
    for (const entry of visible.slice(-100)) peer.sendJson(envelope("roll.result", { entry }));
  }
  sendRestHistory(peer) {
    for (const entry of this.restAuthority.getLog().slice(-100)) {
      peer.sendJson(envelope("rest.committed", { requestId: entry.requestId, committed: {
        entry,
        result: { receipt: entry.receipt, calculation: entry.calculation, replayed: true }
      } }));
    }
  }
  sendPendingForOthers(playerId) {
    const player = this.players.get(playerId);
    if (!player?.online || !player.peer || player.peer.closed) return;
    for (const delivery of this.restAuthority.pendingForOthersDeliveries(playerId)) {
      const message = envelope("rest.for-others.prepared", { delivery });
      if (Buffer.byteLength(JSON.stringify(message), "utf8") > 14 * 1024) {
        player.peer.sendJson(envelope("request.rejected", {
          requestId: delivery.prepared.requestId,
          code: "for-others-patch-too-large",
          reason: "The prepared recipient patch is too large to transmit. Reduce the number of affected Resources or Counters."
        }));
        continue;
      }
      player.peer.sendJson(message);
    }
  }
  broadcast(message) {
    for (const player of this.players.values()) {
      if (player.online) player.peer?.sendJson(message);
    }
  }
  broadcastExcept(message, excludedPeer) {
    for (const player of this.players.values()) {
      if (player.online && player.peer !== excludedPeer) player.peer?.sendJson(message);
    }
  }
  toPlayerSnapshot(player) {
    return {
      playerId: player.playerId,
      displayName: player.displayName,
      online: player.online,
      connectedAt: player.connectedAt,
      lastSeenAt: player.lastSeenAt,
      ...player.campaignRosterId ? { campaignRosterId: player.campaignRosterId } : {}
    };
  }
  emit(event) {
    try {
      this.onEvent(event);
    } catch {
    }
  }
};

// src/client/pinnedTlsWebSocket.ts
var import_node_crypto11 = require("node:crypto");
var import_node_net = require("node:net");
var import_node_tls = require("node:tls");
var import_node_buffer2 = require("node:buffer");
var WEBSOCKET_GUID2 = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
var MAX_MESSAGE_BYTES2 = 128 * 1024;
var PinnedTlsWebSocketClient = class _PinnedTlsWebSocketClient {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = _PinnedTlsWebSocketClient.CONNECTING;
  listeners = /* @__PURE__ */ new Map();
  socket;
  expectedFingerprint;
  buffer = import_node_buffer2.Buffer.alloc(0);
  handshakeComplete = false;
  expectedAccept = "";
  fragmented = [];
  fragmentedBytes = 0;
  closeNotified = false;
  connectSettled = false;
  constructor(urlValue, expectedFingerprint, connectTimeoutMs = 1e4, transport) {
    const url = new URL(urlValue);
    if (url.protocol !== "wss:" || !url.hostname) throw new Error("Secure WebSocket requires a wss:// URL.");
    if (!url.port && !transport) url.port = "443";
    if (!Number.isInteger(connectTimeoutMs) || connectTimeoutMs < 50 || connectTimeoutMs > 6e4) {
      throw new Error("TLS connection timeout must be between 50 ms and 60 seconds.");
    }
    this.expectedFingerprint = expectedFingerprint === null ? null : import_node_buffer2.Buffer.from(normalizeCertificateFingerprint(expectedFingerprint).slice("sha256:".length), "hex");
    const tlsOptions = {
      ...transport ? { socket: transport } : { host: url.hostname, port: Number(url.port) },
      ...(0, import_node_net.isIP)(url.hostname) ? {} : { servername: url.hostname },
      rejectUnauthorized: this.expectedFingerprint === null,
      minVersion: "TLSv1.2"
    };
    this.socket = (0, import_node_tls.connect)(tlsOptions);
    this.socket.setTimeout(connectTimeoutMs);
    this.socket.on("secureConnect", () => {
      try {
        const certificate = this.socket.getPeerCertificate(true);
        if (!certificate.raw) throw new Error("The TLS peer did not present a certificate.");
        if (this.expectedFingerprint) {
          const actual = (0, import_node_crypto11.createHash)("sha256").update(certificate.raw).digest();
          if (!(0, import_node_crypto11.timingSafeEqual)(actual, this.expectedFingerprint)) throw new Error("The GM host certificate fingerprint does not match. Verify the fingerprint with the GM; the connection was rejected.");
        } else if (!this.socket.authorized) {
          throw new Error(`The relay TLS certificate is not trusted: ${this.socket.authorizationError ?? "unknown certificate error"}.`);
        }
        this.beginWebSocketHandshake(url);
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error("Could not verify the GM host certificate."));
      }
    });
    this.socket.on("data", (chunk) => this.consume(chunk));
    this.socket.on("timeout", () => this.fail(new Error("The secure connection timed out.")));
    this.socket.on("error", (error) => this.fail(error));
    this.socket.on("close", () => this.finishClose());
  }
  addEventListener(type, callback, options) {
    const entries = this.listeners.get(type) ?? [];
    entries.push({ callback, once: options?.once === true });
    this.listeners.set(type, entries);
  }
  removeEventListener(type, callback) {
    const entries = this.listeners.get(type) ?? [];
    this.listeners.set(type, entries.filter((entry) => entry.callback !== callback));
  }
  get bufferedAmount() {
    return this.socket.writableLength;
  }
  send(data) {
    if (this.readyState !== _PinnedTlsWebSocketClient.OPEN) throw new Error("The secure WebSocket is not open.");
    const payload = import_node_buffer2.Buffer.from(data, "utf8");
    if (payload.length > MAX_MESSAGE_BYTES2) throw new Error("WebSocket message exceeds the size limit.");
    this.writeClientFrame(1, payload);
  }
  close(code = 1e3, reason = "") {
    if (this.readyState >= _PinnedTlsWebSocketClient.CLOSING) return;
    this.readyState = _PinnedTlsWebSocketClient.CLOSING;
    if (this.handshakeComplete && !this.socket.destroyed) {
      const reasonBytes = import_node_buffer2.Buffer.from(reason, "utf8").subarray(0, 100);
      const payload = import_node_buffer2.Buffer.allocUnsafe(2 + reasonBytes.length);
      payload.writeUInt16BE(code, 0);
      reasonBytes.copy(payload, 2);
      this.writeClientFrame(8, payload);
      this.socket.end();
    } else this.socket.destroy();
    this.finishClose();
  }
  beginWebSocketHandshake(url) {
    const key = (0, import_node_crypto11.randomBytes)(16).toString("base64");
    this.expectedAccept = (0, import_node_crypto11.createHash)("sha1").update(key + WEBSOCKET_GUID2).digest("base64");
    const host = url.port ? `${url.hostname.includes(":") ? `[${url.hostname}]` : url.hostname}:${url.port}` : url.hostname;
    const path = `${url.pathname || "/"}${url.search}`;
    this.socket.write([
      `GET ${path} HTTP/1.1`,
      `Host: ${host}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${key}`,
      "Sec-WebSocket-Version: 13",
      "\r\n"
    ].join("\r\n"));
  }
  consume(chunk) {
    if (this.readyState === _PinnedTlsWebSocketClient.CLOSED) return;
    this.buffer = this.buffer.length === 0 ? chunk : import_node_buffer2.Buffer.concat([this.buffer, chunk]);
    if (!this.handshakeComplete) {
      const boundary = this.buffer.indexOf("\r\n\r\n");
      if (boundary < 0) {
        if (this.buffer.length > 8192) this.fail(new Error("The GM host sent oversized TLS handshake headers."));
        return;
      }
      const rawHeaders = this.buffer.subarray(0, boundary).toString("latin1");
      this.buffer = this.buffer.subarray(boundary + 4);
      const lines = rawHeaders.split("\r\n");
      const status = lines.shift() ?? "";
      const headers = /* @__PURE__ */ new Map();
      for (const line of lines) {
        const separator = line.indexOf(":");
        if (separator > 0) headers.set(line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim());
      }
      if (!/^HTTP\/1\.1 101\b/.test(status) || headers.get("upgrade")?.toLowerCase() !== "websocket" || !headers.get("connection")?.toLowerCase().split(/\s*,\s*/).includes("upgrade") || headers.get("sec-websocket-accept") !== this.expectedAccept) {
        this.fail(new Error("The GM host rejected the secure WebSocket handshake."));
        return;
      }
      this.handshakeComplete = true;
      this.socket.setTimeout(0);
      this.readyState = _PinnedTlsWebSocketClient.OPEN;
      this.settleConnect();
      this.dispatch("open", {});
    }
    this.consumeFrames();
  }
  consumeFrames() {
    while (this.buffer.length >= 2 && this.readyState === _PinnedTlsWebSocketClient.OPEN) {
      const first = this.buffer[0];
      const second = this.buffer[1];
      const fin = (first & 128) !== 0;
      const reserved = first & 112;
      const opcode = first & 15;
      const masked = (second & 128) !== 0;
      let length = second & 127;
      let offset = 2;
      if (reserved !== 0 || masked) {
        this.fail(new Error("Invalid server WebSocket frame."));
        return;
      }
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        const wide = this.buffer.readBigUInt64BE(2);
        if (wide > BigInt(MAX_MESSAGE_BYTES2)) {
          this.fail(new Error("The GM host message exceeds the size limit."));
          return;
        }
        length = Number(wide);
        offset = 10;
      }
      if (length > MAX_MESSAGE_BYTES2 || opcode >= 8 && (!fin || length > 125)) {
        this.fail(new Error("Invalid or oversized server WebSocket frame."));
        return;
      }
      const frameLength = offset + length;
      if (this.buffer.length < frameLength) return;
      const payload = import_node_buffer2.Buffer.from(this.buffer.subarray(offset, frameLength));
      this.buffer = this.buffer.subarray(frameLength);
      if (opcode === 8) {
        this.readyState = _PinnedTlsWebSocketClient.CLOSING;
        if (!this.socket.destroyed) {
          this.writeClientFrame(8, payload.subarray(0, 125));
          this.socket.end();
        }
        this.finishClose();
        return;
      }
      if (opcode === 9) {
        this.writeClientFrame(10, payload);
        continue;
      }
      if (opcode === 10) continue;
      if (opcode === 2) {
        this.fail(new Error("Binary WebSocket messages are not supported."));
        return;
      }
      if (opcode === 1) {
        if (this.fragmented.length > 0) {
          this.fail(new Error("Unexpected WebSocket data frame."));
          return;
        }
        if (fin) this.deliver(payload);
        else {
          this.fragmented = [payload];
          this.fragmentedBytes = payload.length;
        }
        continue;
      }
      if (opcode === 0) {
        if (this.fragmented.length === 0) {
          this.fail(new Error("Unexpected WebSocket continuation frame."));
          return;
        }
        this.fragmentedBytes += payload.length;
        if (this.fragmentedBytes > MAX_MESSAGE_BYTES2) {
          this.fail(new Error("Fragmented WebSocket message exceeds the size limit."));
          return;
        }
        this.fragmented.push(payload);
        if (fin) {
          const complete = import_node_buffer2.Buffer.concat(this.fragmented, this.fragmentedBytes);
          this.fragmented = [];
          this.fragmentedBytes = 0;
          this.deliver(complete);
        }
        continue;
      }
      this.fail(new Error("Unsupported server WebSocket opcode."));
      return;
    }
  }
  deliver(payload) {
    try {
      this.dispatch("message", { data: new TextDecoder("utf-8", { fatal: true }).decode(payload) });
    } catch {
      this.fail(new Error("The GM host sent invalid UTF-8."));
    }
  }
  writeClientFrame(opcode, payload) {
    if (this.socket.destroyed || !this.socket.writable) return;
    const mask = (0, import_node_crypto11.randomBytes)(4);
    let header;
    if (payload.length < 126) {
      header = import_node_buffer2.Buffer.from([128 | opcode, 128 | payload.length]);
    } else if (payload.length <= 65535) {
      header = import_node_buffer2.Buffer.allocUnsafe(4);
      header[0] = 128 | opcode;
      header[1] = 128 | 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = import_node_buffer2.Buffer.allocUnsafe(10);
      header[0] = 128 | opcode;
      header[1] = 128 | 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    const masked = import_node_buffer2.Buffer.from(payload);
    for (let index = 0; index < masked.length; index += 1) masked[index] ^= mask[index % 4];
    this.socket.write(import_node_buffer2.Buffer.concat([header, mask, masked]));
  }
  fail(error) {
    if (this.readyState === _PinnedTlsWebSocketClient.CLOSED) return;
    this.dispatch("error", { error, message: error.message });
    this.readyState = _PinnedTlsWebSocketClient.CLOSING;
    this.socket.destroy();
    this.finishClose();
  }
  settleConnect() {
    this.connectSettled = true;
  }
  finishClose() {
    if (this.closeNotified) return;
    this.closeNotified = true;
    this.readyState = _PinnedTlsWebSocketClient.CLOSED;
    if (!this.connectSettled) this.dispatch("error", { error: new Error("The TLS WebSocket connection closed before opening.") });
    this.dispatch("close", {});
  }
  dispatch(type, event) {
    const entries = this.listeners.get(type) ?? [];
    for (const entry of [...entries]) {
      try {
        entry.callback(event);
      } catch {
      }
      if (entry.once) {
        const current = this.listeners.get(type) ?? [];
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
        this.listeners.set(type, current);
      }
    }
  }
};

// src/client/playerSessionClient.ts
var PlayerRequestRejectedError = class extends Error {
  code;
  constructor(message, code = null) {
    super(message);
    this.name = "PlayerRequestRejectedError";
    this.code = code;
  }
};
function normalizeWebSocketUrl(value) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 300) throw new Error("Enter a valid server address.");
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("The server address is not a valid URL.");
  }
  if (url.protocol === "http:") url.protocol = "ws:";
  else if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:") throw new Error("Use a ws:// or http:// server address.");
  if (url.username || url.password || url.search || url.hash) throw new Error("The server address cannot contain credentials, query parameters or a fragment.");
  url.pathname = "/ws";
  return url.toString();
}
function assertTransportPolicy(value) {
  const url = new URL(value);
  if (url.protocol === "ws:") {
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
      throw new Error("Unencrypted ws:// is permitted only for local loopback testing. Use wss:// and verify the GM certificate fingerprint for LAN or remote sessions.");
    }
  }
}
function makeEnvelope(type, payload, messageId = globalThis.crypto.randomUUID()) {
  return {
    protocol: PROTOCOL_VERSION,
    type,
    messageId,
    sentAt: Date.now(),
    payload
  };
}
function isRecord14(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
var PlayerSessionClient = class {
  socket = null;
  onEvent;
  rollLog = [];
  receivedEventIds = /* @__PURE__ */ new Set();
  restLog = [];
  receivedRestEventIds = /* @__PURE__ */ new Set();
  verifiedProfiles = /* @__PURE__ */ new Map();
  approvedRestCharacterIds = /* @__PURE__ */ new Set();
  pendingProfileSyncs = /* @__PURE__ */ new Map();
  pendingDiceFieldRolls = /* @__PURE__ */ new Map();
  pendingDicePoolRolls = /* @__PURE__ */ new Map();
  pendingCharacterChallenges = /* @__PURE__ */ new Map();
  pendingCharacterProposals = /* @__PURE__ */ new Map();
  pendingTemplateDiceSets = /* @__PURE__ */ new Map();
  pendingCampaignReturns = /* @__PURE__ */ new Map();
  pendingRestRequests = /* @__PURE__ */ new Map();
  applyingPreparedRest = /* @__PURE__ */ new Set();
  pendingForOthersTargets = /* @__PURE__ */ new Map();
  restCommitHandler = null;
  snapshot = {
    state: "disconnected",
    hostUrl: null,
    certificateFingerprint: null,
    requestId: null,
    playerId: null,
    role: null,
    resumeToken: null,
    reason: null,
    notice: null,
    campaignRosterMember: false,
    campaignRequiresCharacterApproval: false
  };
  constructor(onEvent = () => void 0) {
    this.onEvent = onEvent;
  }
  getSnapshot() {
    return { ...this.snapshot };
  }
  getRollLog() {
    return this.rollLog.map((entry) => structuredClone(entry));
  }
  getRestLog() {
    return this.restLog.map((entry) => structuredClone(entry));
  }
  getVerifiedCharacterProfiles() {
    return [...this.verifiedProfiles.values()].map((profile) => structuredClone(profile));
  }
  getApprovedRestCharacterIds() {
    return [...this.approvedRestCharacterIds].sort();
  }
  requestCharacterVerificationChallenge() {
    this.requireConnectedPlayer("request a character-verification challenge");
    const messageId = globalThis.crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingCharacterChallenges.delete(messageId);
        reject(new Error("The GM host did not issue a character-verification challenge."));
      }, 1e4);
      this.pendingCharacterChallenges.set(messageId, { resolve, reject, timeout });
    });
    try {
      this.socket.send(JSON.stringify(makeEnvelope("character.profile.challenge.request", {}, messageId)));
    } catch (error) {
      const pending = this.pendingCharacterChallenges.get(messageId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingCharacterChallenges.delete(messageId);
        pending.reject(error instanceof Error ? error : new Error("Could not request a verification challenge."));
      }
    }
    return promise;
  }
  /** Redeems a GM-issued campaign return code after the player has joined the current session. */
  requestCampaignReturnCode(codeValue) {
    this.requireConnectedPlayer("rejoin a campaign");
    const code = codeValue.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(code)) {
      throw new Error("Enter the 12-character campaign return code supplied by the GM.");
    }
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingCampaignReturns.delete(requestId);
        reject(new Error("The GM did not confirm the campaign return code."));
      }, 15e3);
      this.pendingCampaignReturns.set(requestId, { resolve, reject, timeout });
    });
    try {
      this.socket.send(JSON.stringify(makeEnvelope("campaign.return.request", { code }, requestId)));
    } catch (error) {
      const pending = this.pendingCampaignReturns.get(requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingCampaignReturns.delete(requestId);
        pending.reject(error instanceof Error ? error : new Error("Could not send the campaign return code."));
      }
    }
    return promise;
  }
  /** Fetches the Set Dice profile from the GM's session-approved Template.
   * The player does not need the custom Set Dice JSON in their own Vault.
   */
  requestTemplateDiceSet(templateId, expectedFingerprint) {
    this.requireConnectedPlayer("load the GM-approved Set Dice");
    const id = templateId.trim();
    if (!id || id.length > 128 || /[\\/\u0000-\u001f]/.test(id) || expectedFingerprint !== void 0 && !/^[a-f0-9]{64}$/.test(expectedFingerprint)) {
      throw new Error("The selected character Template identity is invalid.");
    }
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingTemplateDiceSets.delete(requestId);
        reject(new Error("The GM did not return the Set Dice profile for this Template."));
      }, 1e4);
      this.pendingTemplateDiceSets.set(requestId, { templateId: id, ...expectedFingerprint ? { expectedFingerprint } : {}, resolve, reject, timeout });
    });
    try {
      this.socket.send(JSON.stringify(makeEnvelope("template.dice-set.request", { templateId: id }, requestId)));
    } catch (error) {
      const pending = this.pendingTemplateDiceSets.get(requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingTemplateDiceSets.delete(requestId);
        pending.reject(error instanceof Error ? error : new Error("Could not request the GM Set Dice profile."));
      }
    }
    return promise;
  }
  proposeCharacterProfile(profile) {
    this.requireConnectedPlayer("submit a character for GM verification");
    if (profile.version !== 3 || !profile.sourceProof) throw new Error("A fresh GM-issued character-verification challenge is required.");
    const message = makeEnvelope("character.profile.propose", { profile });
    this.socket.send(JSON.stringify(message));
    return message.messageId;
  }
  /** Resolves only after the GM host confirms that the proposal was persisted for review. */
  proposeCharacterProfileAndWait(profile, timeoutMs = 15e3) {
    this.requireConnectedPlayer("submit a character for GM verification");
    if (profile.version !== 3 || !profile.sourceProof) throw new Error("A fresh GM-issued character-verification challenge is required.");
    const message = makeEnvelope("character.profile.propose", { profile });
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingCharacterProposals.delete(message.messageId);
        reject(new Error("The GM did not confirm receipt of the character sheet. Check the connection and try again."));
      }, Math.max(5e3, Math.min(6e4, timeoutMs)));
      this.pendingCharacterProposals.set(message.messageId, { characterId: profile.characterId, resolve, reject, timeout });
    });
    try {
      this.socket.send(JSON.stringify(message));
    } catch (error) {
      const pending = this.pendingCharacterProposals.get(message.messageId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingCharacterProposals.delete(message.messageId);
        pending.reject(error instanceof Error ? error : new Error("Could not send the character sheet for GM approval."));
      }
    }
    return promise;
  }
  requestVerifiedDiceFieldRoll(request) {
    const messageId = globalThis.crypto.randomUUID();
    this.sendVerifiedDiceFieldRoll(request, messageId);
    return messageId;
  }
  /** Sends a sheet roll and resolves only when the host returns that exact request's result. */
  requestVerifiedDiceFieldRollAndWait(request, timeoutMs = 3e4) {
    const messageId = globalThis.crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingDiceFieldRolls.delete(messageId);
        reject(new Error("The GM host did not return this dice roll result in time. Check the session connection and roll log."));
      }, Math.max(5e3, Math.min(9e4, timeoutMs)));
      this.pendingDiceFieldRolls.set(messageId, { resolve, reject, timeout });
    });
    try {
      this.sendVerifiedDiceFieldRoll(request, messageId);
    } catch (error) {
      const pending = this.pendingDiceFieldRolls.get(messageId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingDiceFieldRolls.delete(messageId);
        pending.reject(error instanceof Error ? error : new Error("Could not send the Forge statblock roll."));
      }
    }
    return promise;
  }
  sendVerifiedDiceFieldRoll(request, messageId) {
    this.requireConnectedPlayer("roll from a Forge statblock link");
    if (!isOpaqueCharacterId(request.characterId) || !request.fieldKey || request.fieldKey.length > 100 || !request.characterName.trim() || request.characterName.length > 80 || !request.sourceRevision || request.sourceRevision.length > 128 || !request.templateId || request.templateId.length > 128 || request.templateFingerprint !== void 0 && !/^[a-f0-9]{64}$/.test(request.templateFingerprint) || !request.referenceValues || typeof request.referenceValues !== "object" || Array.isArray(request.referenceValues) || Object.keys(request.referenceValues).length > 80 || Object.values(request.referenceValues).some((value) => !Number.isSafeInteger(value) || Math.abs(value) > 1e9) || request.linkFormula !== void 0 && (typeof request.linkFormula !== "string" || !request.linkFormula.trim() || request.linkFormula.length > 500) || request.linkLabel !== void 0 && (typeof request.linkLabel !== "string" || !request.linkLabel.trim() || request.linkLabel.length > 80) || request.prependTemplateDefaultDice !== void 0 && typeof request.prependTemplateDefaultDice !== "boolean" || request.prependTemplateDefaultDice === true && !request.linkFormula?.trim() || request.requestedAdvantage !== void 0 && request.requestedAdvantage !== "advantage" && request.requestedAdvantage !== "disadvantage" || !isRollVisibility(request.visibility)) {
      throw new Error("The Forge statblock roll-link request is incomplete or invalid.");
    }
    const message = makeEnvelope("dice.field.roll", request, messageId);
    this.socket.send(JSON.stringify(message));
    this.update({ ...this.snapshot, notice: "Forge statblock roll sent to the GM host." });
  }
  setRestCommitHandler(handler) {
    this.restCommitHandler = handler;
  }
  async syncRestProfile(profile, publicCharacterId = profile.characterId) {
    this.requireConnectedPlayer("sync a Rest profile");
    if (!profile || profile.version !== 2 || !profile.characterId || !profile.snapshot?.revision || typeof profile.restFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(profile.restFingerprint) || !isOpaqueCharacterId(publicCharacterId)) {
      throw new Error("The local Forge Rest profile or its private character alias is invalid.");
    }
    const networkProfile = {
      ...structuredClone(profile),
      characterId: publicCharacterId,
      snapshot: { ...structuredClone(profile.snapshot), characterId: publicCharacterId }
    };
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingProfileSyncs.delete(requestId);
        reject(new Error("The host did not acknowledge the Rest profile sync."));
      }, 1e4);
      this.pendingProfileSyncs.set(requestId, { characterId: publicCharacterId, resolve, reject, timeout });
    });
    this.socket.send(JSON.stringify({ protocol: PROTOCOL_VERSION, type: "rest.profile.sync", messageId: requestId, sentAt: Date.now(), payload: { profile: networkProfile } }));
    return promise;
  }
  requestForOthersTargets(sourceCharacterId) {
    this.requireConnectedPlayer("request authorized For Others targets");
    if (!isOpaqueCharacterId(sourceCharacterId)) throw new Error("The source character alias is invalid.");
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingForOthersTargets.delete(requestId);
        reject(new Error("The host did not return the authorized For Others targets."));
      }, 1e4);
      this.pendingForOthersTargets.set(requestId, { resolve, reject, timeout });
    });
    try {
      this.socket.send(JSON.stringify(makeEnvelope("rest.for-others.targets.request", { sourceCharacterId }, requestId)));
    } catch (error) {
      const pending = this.pendingForOthersTargets.get(requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingForOthersTargets.delete(requestId);
        pending.reject(error instanceof Error ? error : new Error("Could not request For Others targets."));
      }
    }
    return promise;
  }
  requestRest(request) {
    this.requireConnectedPlayer("request a Rest");
    if (!isOpaqueCharacterId(request.characterId) || !request.restButtonId || !request.expectedRevision || !request.idempotencyKey) {
      throw new Error("The Rest request is missing a character, button, revision or idempotency key.");
    }
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRestRequests.delete(request.idempotencyKey);
        reject(new Error("The host did not finish the Rest transaction. Reconnect and retry with the same request ID."));
      }, 6e4);
      this.pendingRestRequests.set(request.idempotencyKey, { requestId, resolve, reject, timeout, updatedSnapshot: null });
    });
    try {
      this.socket.send(JSON.stringify({
        protocol: PROTOCOL_VERSION,
        type: "rest.request",
        messageId: requestId,
        sentAt: Date.now(),
        payload: request
      }));
    } catch (error) {
      const pending = this.pendingRestRequests.get(request.idempotencyKey);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingRestRequests.delete(request.idempotencyKey);
        pending.reject(error instanceof Error ? error : new Error("Could not send the Rest request."));
      }
    }
    return promise;
  }
  requireConnectedPlayer(action) {
    if (this.snapshot.state !== "connected" || this.snapshot.role !== "player" || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error(`Connect to an approved GM session before you ${action}.`);
    }
  }
  requestDicePoolRoll(request) {
    this.requireConnectedPlayer("request a dice-pool roll");
    const characterId = request.characterId.trim().slice(0, 100);
    const characterName = request.characterName?.trim().slice(0, 80);
    const label = request.label.trim().slice(0, 40) || "Dice Pool";
    const dicePool = normalizeManualDicePool(request.dicePool);
    const modifier = request.modifier ?? 0;
    const options = normalizeManualDicePoolOptions(request.options, dicePool);
    buildManualDicePoolFormula(dicePool, modifier, options);
    if (request.templateId === void 0 && request.templateFingerprint !== void 0 || request.templateId !== void 0 && (request.templateId.trim().length < 1 || request.templateId.length > 128 || /[\\/\u0000-\u001f]/.test(request.templateId)) || request.templateFingerprint !== void 0 && !/^[a-f0-9]{64}$/.test(request.templateFingerprint)) {
      throw new Error("The selected character Template identity is invalid.");
    }
    if (!characterId || /[\\/]/.test(characterId) || /\.md$/i.test(characterId) || !isRollVisibility(request.visibility)) {
      throw new Error("Choose a character display name or opaque alias, never a local Vault path, and a valid roll visibility.");
    }
    const messageId = globalThis.crypto.randomUUID();
    this.socket.send(JSON.stringify({
      protocol: PROTOCOL_VERSION,
      type: "dice.pool.request",
      messageId,
      sentAt: Date.now(),
      payload: { characterId, ...characterName ? { characterName } : {}, label, dicePool, modifier, options, ...request.templateId ? { templateId: request.templateId, ...request.templateFingerprint ? { templateFingerprint: request.templateFingerprint } : {} } : {}, visibility: request.visibility }
    }));
    this.update({ ...this.snapshot, notice: "Dice-pool roll request sent. Waiting for the host." });
    return messageId;
  }
  /** Sends a manual dice pool and waits for the matching GM result or GM-only acceptance. */
  requestDicePoolRollAndWait(request, onRequestId, timeoutMs = 3e4) {
    this.requireConnectedPlayer("request a dice-pool roll");
    const requestId = globalThis.crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingDicePoolRolls.delete(requestId);
        reject(new Error("The GM host did not return this dice-pool result in time. Check the session connection and roll log."));
      }, Math.max(5e3, Math.min(9e4, timeoutMs)));
      this.pendingDicePoolRolls.set(requestId, { resolve, reject, timeout });
    });
    try {
      const characterId = request.characterId.trim().slice(0, 100);
      const characterName = request.characterName?.trim().slice(0, 80);
      const label = request.label.trim().slice(0, 40) || "Dice Pool";
      const dicePool = normalizeManualDicePool(request.dicePool);
      const modifier = request.modifier ?? 0;
      const options = normalizeManualDicePoolOptions(request.options, dicePool);
      buildManualDicePoolFormula(dicePool, modifier, options);
      if (request.templateId === void 0 && request.templateFingerprint !== void 0 || request.templateId !== void 0 && (request.templateId.trim().length < 1 || request.templateId.length > 128 || /[\\/\u0000-\u001f]/.test(request.templateId)) || request.templateFingerprint !== void 0 && !/^[a-f0-9]{64}$/.test(request.templateFingerprint)) {
        throw new Error("The selected character Template identity is invalid.");
      }
      if (!characterId || /[\\/]/.test(characterId) || /\.md$/i.test(characterId) || !isRollVisibility(request.visibility)) {
        throw new Error("Choose a character display name or opaque alias, never a local Vault path, and a valid roll visibility.");
      }
      this.socket.send(JSON.stringify({
        protocol: PROTOCOL_VERSION,
        type: "dice.pool.request",
        messageId: requestId,
        sentAt: Date.now(),
        payload: { characterId, ...characterName ? { characterName } : {}, label, dicePool, modifier, options, ...request.templateId ? { templateId: request.templateId, ...request.templateFingerprint ? { templateFingerprint: request.templateFingerprint } : {} } : {}, visibility: request.visibility }
      }));
      this.update({ ...this.snapshot, notice: "Dice-pool roll request sent. Waiting for the host." });
      onRequestId?.(requestId);
    } catch (error) {
      const pending = this.pendingDicePoolRolls.get(requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingDicePoolRolls.delete(requestId);
        pending.reject(error instanceof Error ? error : new Error("Could not send the dice-pool roll request."));
      }
    }
    return promise;
  }
  async connect(options) {
    this.disconnect();
    this.rollLog.length = 0;
    this.receivedEventIds.clear();
    this.restLog.length = 0;
    this.receivedRestEventIds.clear();
    this.verifiedProfiles.clear();
    this.approvedRestCharacterIds.clear();
    const hostUrl = normalizeWebSocketUrl(options.hostUrl);
    assertTransportPolicy(hostUrl);
    const certificateFingerprint = hostUrl.startsWith("wss:") && !options.transport ? normalizeCertificateFingerprint(options.certificateFingerprint ?? "") : null;
    const sessionCode = options.sessionCode.trim().replace(/\s+/g, "").toUpperCase();
    const displayName = options.displayName.trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 40);
    const campaignReturnCode = options.campaignReturnCode?.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (campaignReturnCode !== void 0 && !/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(campaignReturnCode)) {
      throw new Error("The campaign entry code is invalid.");
    }
    if (!/^[A-F0-9]{8}$/.test(sessionCode)) throw new Error("The session code must contain 8 hexadecimal characters.");
    if (!displayName) throw new Error("Enter a display name.");
    this.update({ state: "connecting", hostUrl, certificateFingerprint, requestId: null, playerId: null, role: null, resumeToken: null, reason: null, notice: null, campaignRosterMember: false, campaignRequiresCharacterApproval: false });
    const socket = options.transport ?? (hostUrl.startsWith("wss:") ? new PinnedTlsWebSocketClient(hostUrl, certificateFingerprint) : new WebSocket(hostUrl));
    this.socket = socket;
    socket.addEventListener("message", (event) => this.handleMessage(event.data));
    await new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.close();
        reject(new Error("The connection timed out. Check the address and firewall."));
      }, 1e4);
      socket.addEventListener("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        socket.send(JSON.stringify(makeEnvelope("session.join", { sessionCode, displayName, ...campaignReturnCode ? { campaignReturnCode } : {} })));
        resolve();
      }, { once: true });
      socket.addEventListener("error", (event) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        const detail = isRecord14(event) && event.error instanceof Error ? event.error.message : "Could not connect to the GM host.";
        reject(new Error(detail));
      }, { once: true });
      socket.addEventListener("close", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error("The server closed the connection before it opened."));
        }
        if (this.socket === socket) {
          this.socket = null;
          if (this.snapshot.state !== "rejected") this.update({ ...this.snapshot, state: "disconnected" });
        }
      });
      if (socket.readyState === WebSocket.CLOSED) {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error("The secure transport closed before the session request could be sent."));
        }
      } else if (socket.readyState === WebSocket.OPEN) {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          socket.send(JSON.stringify(makeEnvelope("session.join", { sessionCode, displayName, ...campaignReturnCode ? { campaignReturnCode } : {} })));
          resolve();
        }
      }
    }).catch((error) => {
      if (this.socket === socket) this.socket = null;
      this.update({ ...this.snapshot, state: "disconnected", reason: error instanceof Error ? error.message : String(error) });
      throw error;
    });
  }
  resume(hostUrl, resumeToken, certificateFingerprint, transport) {
    this.closeCurrentSocket();
    this.verifiedProfiles.clear();
    this.approvedRestCharacterIds.clear();
    const normalized = normalizeWebSocketUrl(hostUrl);
    assertTransportPolicy(normalized);
    const normalizedFingerprint = normalized.startsWith("wss:") && !transport ? normalizeCertificateFingerprint(certificateFingerprint ?? "") : null;
    if (resumeToken.length < 32 || resumeToken.length > 256) throw new Error("Invalid resume token.");
    this.update({ state: "connecting", hostUrl: normalized, certificateFingerprint: normalizedFingerprint, requestId: null, playerId: null, role: null, resumeToken: null, reason: null, notice: null, campaignRosterMember: false, campaignRequiresCharacterApproval: false });
    const socket = transport ?? (normalized.startsWith("wss:") ? new PinnedTlsWebSocketClient(normalized, normalizedFingerprint) : new WebSocket(normalized));
    this.socket = socket;
    socket.addEventListener("message", (event) => this.handleMessage(event.data));
    return new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.close();
        reject(new Error("The reconnection timed out."));
      }, 1e4);
      socket.addEventListener("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        socket.send(JSON.stringify(makeEnvelope("session.resume", { resumeToken })));
        resolve();
      }, { once: true });
      socket.addEventListener("error", (event) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        const detail = isRecord14(event) && event.error instanceof Error ? event.error.message : "Could not reconnect to the GM host.";
        reject(new Error(detail));
      }, { once: true });
      socket.addEventListener("close", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error("The host closed the reconnection before it opened."));
        }
        if (this.socket === socket) this.socket = null;
        if (this.snapshot.state !== "rejected") this.update({ ...this.snapshot, state: "disconnected" });
      });
      if (socket.readyState === WebSocket.CLOSED) {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error("The secure transport closed before the resume request could be sent."));
        }
      } else if (socket.readyState === WebSocket.OPEN) {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          socket.send(JSON.stringify(makeEnvelope("session.resume", { resumeToken })));
          resolve();
        }
      }
    }).catch((error) => {
      if (this.socket === socket) this.socket = null;
      this.update({ ...this.snapshot, state: "disconnected", reason: error instanceof Error ? error.message : String(error) });
      throw error;
    });
  }
  /** Restore GM-persisted cloud history through the same validators and de-duplication path as live events. */
  restoreCloudHistory(messages) {
    for (const message of messages.slice(-1e3)) this.handleMessage(message);
  }
  disconnect() {
    this.closeCurrentSocket();
    for (const [id, pending] of this.pendingCharacterChallenges) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Disconnected before the character-verification challenge arrived."));
      this.pendingCharacterChallenges.delete(id);
    }
    for (const [id, pending] of this.pendingCharacterProposals) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Disconnected before the GM confirmed receipt of the character sheet."));
      this.pendingCharacterProposals.delete(id);
    }
    for (const [id, pending] of this.pendingTemplateDiceSets) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Disconnected before the GM returned the Set Dice profile."));
      this.pendingTemplateDiceSets.delete(id);
    }
    for (const [id, pending] of this.pendingProfileSyncs) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Disconnected before the Rest profile was synchronized."));
      this.pendingProfileSyncs.delete(id);
    }
    for (const [id, pending] of this.pendingDiceFieldRolls) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Disconnected before the GM returned the dice roll result."));
      this.pendingDiceFieldRolls.delete(id);
    }
    for (const [id, pending] of this.pendingDicePoolRolls) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Disconnected before the GM returned the dice-pool result."));
      this.pendingDicePoolRolls.delete(id);
    }
    for (const [id, pending] of this.pendingRestRequests) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Disconnected while the Rest transaction was pending. Reconnect and retry with the same request ID."));
      this.pendingRestRequests.delete(id);
    }
    for (const [id, pending] of this.pendingForOthersTargets) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Disconnected before authorized For Others targets arrived."));
      this.pendingForOthersTargets.delete(id);
    }
    this.approvedRestCharacterIds.clear();
    this.update({ state: "disconnected", hostUrl: null, certificateFingerprint: null, requestId: null, playerId: null, role: null, resumeToken: null, reason: null, notice: null, campaignRosterMember: false, campaignRequiresCharacterApproval: false });
  }
  closeCurrentSocket() {
    this.approvedRestCharacterIds.clear();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1e3, "Player connection changing");
    for (const [id, pending] of this.pendingCharacterChallenges) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("The connection changed before the character-verification challenge arrived."));
      this.pendingCharacterChallenges.delete(id);
    }
    for (const [id, pending] of this.pendingCharacterProposals) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("The connection changed before the GM confirmed receipt of the character sheet."));
      this.pendingCharacterProposals.delete(id);
    }
    for (const [id, pending] of this.pendingTemplateDiceSets) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("The connection changed before the GM returned the Set Dice profile."));
      this.pendingTemplateDiceSets.delete(id);
    }
    for (const [id, pending] of this.pendingDiceFieldRolls) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("The connection changed before the GM returned the dice roll result."));
      this.pendingDiceFieldRolls.delete(id);
    }
    for (const [id, pending] of this.pendingDicePoolRolls) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("The connection changed before the GM returned the dice-pool result."));
      this.pendingDicePoolRolls.delete(id);
    }
    this.update({ ...this.snapshot, state: "disconnected" });
  }
  handleMessage(raw) {
    if (typeof raw !== "string" || raw.length > 16 * 1024) {
      this.emit({ type: "error", message: "The host sent an invalid or oversized message." });
      return;
    }
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      this.emit({ type: "error", message: "The host sent invalid JSON." });
      return;
    }
    if (!isRecord14(message) || message.protocol !== PROTOCOL_VERSION || typeof message.type !== "string" || !isRecord14(message.payload)) {
      this.emit({ type: "error", message: "The host sent an unsupported protocol message." });
      return;
    }
    const payload = message.payload;
    if (message.type === "session.pending" && typeof payload.requestId === "string") {
      this.update({ ...this.snapshot, state: "pending", requestId: payload.requestId, reason: null });
    } else if (message.type === "session.approved" && typeof payload.playerId === "string" && typeof payload.resumeToken === "string" && (payload.role === "gm" || payload.role === "player" || payload.role === "observer")) {
      this.update({ ...this.snapshot, state: "connected", playerId: payload.playerId, resumeToken: payload.resumeToken, role: payload.role, reason: null, notice: null, campaignRosterMember: payload.campaignRosterMember === true, campaignRequiresCharacterApproval: payload.campaignRequiresCharacterApproval === true });
    } else if (message.type === "session.rejected") {
      const reason = typeof payload.reason === "string" ? payload.reason.slice(0, 200) : "The GM rejected the connection.";
      this.update({ ...this.snapshot, state: "rejected", reason });
    } else if (message.type === "template.dice-set.response" && typeof payload.requestId === "string") {
      const pending = this.pendingTemplateDiceSets.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingTemplateDiceSets.delete(payload.requestId);
        const validIdentity = payload.templateId === pending.templateId && typeof payload.templateFingerprint === "string" && /^[a-f0-9]{64}$/.test(payload.templateFingerprint) && (pending.expectedFingerprint === void 0 || pending.expectedFingerprint === payload.templateFingerprint);
        if (validIdentity && isForgeTemplateDiceSet(payload.diceSet)) pending.resolve(structuredClone(payload.diceSet));
        else pending.reject(new Error("The GM returned a Set Dice profile for a different or invalid Template."));
      }
    } else if (message.type === "character.profile.challenge" && typeof payload.requestId === "string" && isRecord14(payload.challenge) && typeof payload.challenge.challengeId === "string" && typeof payload.challenge.nonce === "string" && typeof payload.challenge.issuedAt === "number" && typeof payload.challenge.expiresAt === "number") {
      const pending = this.pendingCharacterChallenges.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingCharacterChallenges.delete(payload.requestId);
        pending.resolve(payload.challenge);
      }
    } else if (message.type === "character.profile.pending") {
      const characterName = typeof payload.characterName === "string" ? payload.characterName : "Character";
      const characterId = typeof payload.characterId === "string" ? payload.characterId : "";
      const proposalId = typeof payload.proposalId === "string" ? payload.proposalId : "";
      const fieldCount = typeof payload.fieldCount === "number" ? payload.fieldCount : 0;
      const pendingProposal = typeof payload.requestId === "string" ? this.pendingCharacterProposals.get(payload.requestId) : void 0;
      if (pendingProposal) {
        clearTimeout(pendingProposal.timeout);
        this.pendingCharacterProposals.delete(payload.requestId);
        if (pendingProposal.characterId === characterId && proposalId) {
          pendingProposal.resolve({ proposalId, characterId, characterName, fieldCount });
        } else {
          pendingProposal.reject(new Error("The GM acknowledged a different character profile than the one submitted."));
        }
      }
      if (characterId) this.verifiedProfiles.delete(characterId);
      this.update({ ...this.snapshot, campaignRequiresCharacterApproval: this.snapshot.campaignRosterMember && this.verifiedProfiles.size === 0, notice: `${characterName} submitted ${fieldCount} Dice Fields for GM verification. Waiting for GM approval.` });
    } else if (message.type === "character.profile.approved" && isPublicApprovedCharacterProfile(payload.profile)) {
      this.verifiedProfiles.set(payload.profile.characterId, structuredClone(payload.profile));
      this.update({ ...this.snapshot, campaignRequiresCharacterApproval: false, notice: `The GM approved ${payload.profile.characterName}. Verified Dice Fields are now available.` });
    } else if (message.type === "character.profile.rejected" && typeof payload.characterId === "string") {
      this.verifiedProfiles.delete(payload.characterId);
      const reason = typeof payload.reason === "string" ? payload.reason : "The GM revoked this character verification.";
      this.update({ ...this.snapshot, campaignRequiresCharacterApproval: this.snapshot.campaignRosterMember && this.verifiedProfiles.size === 0, notice: reason });
    } else if (message.type === "rest.approved.characters" && Array.isArray(payload.characterIds)) {
      this.approvedRestCharacterIds.clear();
      for (const characterId of payload.characterIds) {
        if (typeof characterId === "string" && isOpaqueCharacterId(characterId)) this.approvedRestCharacterIds.add(characterId);
      }
      this.update({ ...this.snapshot });
    } else if (message.type === "rest.for-others.targets" && typeof payload.requestId === "string" && Array.isArray(payload.targets)) {
      const pending = this.pendingForOthersTargets.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingForOthersTargets.delete(payload.requestId);
        const targets = payload.targets.flatMap((target) => {
          if (!isRecord14(target) || typeof target.characterId !== "string" || !isOpaqueCharacterId(target.characterId) || typeof target.characterName !== "string" || typeof target.playerName !== "string") return [];
          return [{ characterId: target.characterId, characterName: target.characterName.slice(0, 80), playerName: target.playerName.slice(0, 40) }];
        });
        pending.resolve(targets);
      }
    } else if (message.type === "rest.profile.synced" && typeof payload.requestId === "string") {
      const pending = this.pendingProfileSyncs.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingProfileSyncs.delete(payload.requestId);
        if (typeof payload.characterId === "string" && isOpaqueCharacterId(payload.characterId)) this.approvedRestCharacterIds.add(payload.characterId);
        pending.resolve();
      }
    } else if (message.type === "rest.state.approved" && typeof payload.characterId === "string") {
      if (isOpaqueCharacterId(payload.characterId)) this.approvedRestCharacterIds.add(payload.characterId);
      this.update({ ...this.snapshot, notice: "The GM approved this character\u2019s initial Rest Resources and Counters. Retry the Rest action to synchronize the approved state." });
    } else if (message.type === "rest.state.rejected" && typeof payload.characterId === "string") {
      this.approvedRestCharacterIds.delete(payload.characterId);
      const reason = typeof payload.reason === "string" ? payload.reason.slice(0, 200) : "The GM rejected the Rest state.";
      this.update({ ...this.snapshot, notice: reason });
    } else if (message.type === "rest.prepared" && isRecord14(payload.prepared)) {
      void this.applyPreparedRest(payload.prepared);
    } else if (message.type === "rest.for-others.prepared" && isRecord14(payload.delivery)) {
      void this.applyPreparedForOthers(payload.delivery);
    } else if (message.type === "rest.for-others.status" && typeof payload.message === "string") {
      this.update({ ...this.snapshot, notice: payload.message.slice(0, 240) });
    } else if (message.type === "rest.committed" && isRecord14(payload.committed)) {
      const committed = payload.committed;
      if (isSharedRestLogEntry(committed.entry) && !this.receivedRestEventIds.has(committed.entry.eventId)) {
        this.receivedRestEventIds.add(committed.entry.eventId);
        this.restLog.push(structuredClone(committed.entry));
        while (this.restLog.length > 500) {
          const removed = this.restLog.shift();
          if (removed) this.receivedRestEventIds.delete(removed.eventId);
        }
      }
      const pending = this.pendingRestRequests.get(committed.entry?.idempotencyKey);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingRestRequests.delete(committed.entry.idempotencyKey);
        pending.resolve({ committed, updatedSnapshot: pending.updatedSnapshot });
        this.update({ ...this.snapshot, notice: "Rest completed and synchronized with the host." });
      } else if (committed.entry?.forOthers) {
        this.update({ ...this.snapshot, notice: `A coordinated Rest action for ${committed.entry.forOthers.targetCharacterName} was completed.` });
      } else {
        this.update({ ...this.snapshot, notice: "A pending Rest operation was recovered and synchronized with the host." });
      }
    } else if (message.type === "roll.accepted") {
      const visibility = isRollVisibility(payload.visibility) ? payload.visibility : "public";
      if (visibility === "gm-only" && typeof payload.requestId === "string") {
        const poolPending = this.pendingDicePoolRolls.get(payload.requestId);
        if (poolPending) {
          clearTimeout(poolPending.timeout);
          this.pendingDicePoolRolls.delete(payload.requestId);
          poolPending.resolve(null);
        }
        const fieldPending = this.pendingDiceFieldRolls.get(payload.requestId);
        if (fieldPending) {
          clearTimeout(fieldPending.timeout);
          this.pendingDiceFieldRolls.delete(payload.requestId);
          fieldPending.resolve(null);
        }
      }
      this.update({ ...this.snapshot, notice: visibility === "gm-only" ? "Roll sent to the GM only." : "Roll accepted by the host." });
    } else if (message.type === "campaign.return.accepted" && typeof payload.requestId === "string" && typeof payload.campaignId === "string" && typeof payload.campaignName === "string" && typeof payload.playerName === "string") {
      const pending = this.pendingCampaignReturns.get(payload.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingCampaignReturns.delete(payload.requestId);
        pending.resolve({ campaignId: payload.campaignId, campaignName: payload.campaignName, playerName: payload.playerName });
      }
      const campaignRosterMember = typeof payload.campaignRosterMember === "boolean" ? payload.campaignRosterMember : this.snapshot.campaignRosterMember;
      const campaignRequiresCharacterApproval = typeof payload.campaignRequiresCharacterApproval === "boolean" ? payload.campaignRequiresCharacterApproval : this.snapshot.campaignRequiresCharacterApproval;
      if (campaignRosterMember && campaignRequiresCharacterApproval) this.verifiedProfiles.clear();
      this.update({
        ...this.snapshot,
        campaignRosterMember,
        campaignRequiresCharacterApproval,
        notice: campaignRequiresCharacterApproval ? `You rejoined campaign ${payload.campaignName}. Submit a character sheet for GM approval before using campaign rolls.` : `You rejoined campaign ${payload.campaignName}.`
      });
    } else if (message.type === "request.rejected") {
      const reason = typeof payload.reason === "string" ? payload.reason.slice(0, 240) : "The host rejected the request.";
      const rejectionCode = typeof payload.code === "string" ? payload.code.slice(0, 80) : null;
      if (typeof payload.requestId === "string") {
        const challenge = this.pendingCharacterChallenges.get(payload.requestId);
        if (challenge) {
          clearTimeout(challenge.timeout);
          this.pendingCharacterChallenges.delete(payload.requestId);
          challenge.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const characterProposal = this.pendingCharacterProposals.get(payload.requestId);
        if (characterProposal) {
          clearTimeout(characterProposal.timeout);
          this.pendingCharacterProposals.delete(payload.requestId);
          characterProposal.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const campaignReturn = this.pendingCampaignReturns.get(payload.requestId);
        if (campaignReturn) {
          clearTimeout(campaignReturn.timeout);
          this.pendingCampaignReturns.delete(payload.requestId);
          campaignReturn.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const diceSet = this.pendingTemplateDiceSets.get(payload.requestId);
        if (diceSet) {
          clearTimeout(diceSet.timeout);
          this.pendingTemplateDiceSets.delete(payload.requestId);
          diceSet.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const targetRequest = this.pendingForOthersTargets.get(payload.requestId);
        if (targetRequest) {
          clearTimeout(targetRequest.timeout);
          this.pendingForOthersTargets.delete(payload.requestId);
          targetRequest.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const profile = this.pendingProfileSyncs.get(payload.requestId);
        if (profile) {
          clearTimeout(profile.timeout);
          this.pendingProfileSyncs.delete(payload.requestId);
          if (rejectionCode === "rest-state-approval-required") this.approvedRestCharacterIds.delete(profile.characterId);
          profile.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const diceRoll = this.pendingDiceFieldRolls.get(payload.requestId);
        if (diceRoll) {
          clearTimeout(diceRoll.timeout);
          this.pendingDiceFieldRolls.delete(payload.requestId);
          diceRoll.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        const dicePoolRoll = this.pendingDicePoolRolls.get(payload.requestId);
        if (dicePoolRoll) {
          clearTimeout(dicePoolRoll.timeout);
          this.pendingDicePoolRolls.delete(payload.requestId);
          dicePoolRoll.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
        for (const [key, pending] of this.pendingRestRequests) {
          if (pending.requestId !== payload.requestId) continue;
          clearTimeout(pending.timeout);
          this.pendingRestRequests.delete(key);
          pending.reject(new PlayerRequestRejectedError(reason, rejectionCode));
        }
      }
      this.update({ ...this.snapshot, notice: reason });
    } else if (message.type === "roll.result" && isSharedRollLogEntry(payload.entry)) {
      const entry = payload.entry;
      const pending = this.pendingDiceFieldRolls.get(entry.requestId);
      if (pending) {
        clearTimeout(pending.timeout);
        this.pendingDiceFieldRolls.delete(entry.requestId);
        pending.resolve(structuredClone(entry));
      }
      const poolPending = this.pendingDicePoolRolls.get(entry.requestId);
      if (poolPending) {
        clearTimeout(poolPending.timeout);
        this.pendingDicePoolRolls.delete(entry.requestId);
        poolPending.resolve(structuredClone(entry));
      }
      if (payload.replayed !== true) {
        this.update({ ...this.snapshot, notice: `Roll result received: ${entry.label} \u2014 ${entry.result.total}.` });
      }
      if (!this.receivedEventIds.has(entry.eventId)) {
        this.receivedEventIds.add(entry.eventId);
        this.rollLog.push(structuredClone(entry));
        while (this.rollLog.length > 500) {
          const removed = this.rollLog.shift();
          if (removed) this.receivedEventIds.delete(removed.eventId);
        }
      }
    }
    this.emit({ type: "message", messageType: message.type, payload });
  }
  async applyPreparedRest(prepared) {
    const pending = this.pendingRestRequests.get(prepared.idempotencyKey);
    if (pending && pending.requestId !== prepared.requestId || !pending && this.snapshot.state !== "connected" || typeof prepared.idempotencyKey !== "string" || prepared.idempotencyKey.length < 1 || typeof prepared.requestId !== "string" || typeof prepared.characterId !== "string" || !prepared.commitRequest || prepared.commitRequest.idempotencyKey !== prepared.idempotencyKey || prepared.commitRequest.characterId !== prepared.characterId || this.applyingPreparedRest.has(prepared.idempotencyKey)) return;
    if (!this.restCommitHandler) {
      this.socket?.send(JSON.stringify(makeEnvelope("rest.commit.ack", {
        idempotencyKey: prepared.idempotencyKey,
        characterId: prepared.characterId,
        success: false,
        reason: "The Statblock Forge commit handler is not available on this player client."
      })));
      return;
    }
    this.applyingPreparedRest.add(prepared.idempotencyKey);
    try {
      const outcome = await this.restCommitHandler(prepared.commitRequest, prepared.characterName);
      if (pending) pending.updatedSnapshot = outcome.updatedSnapshot;
      this.socket?.send(JSON.stringify(makeEnvelope("rest.commit.ack", {
        idempotencyKey: prepared.idempotencyKey,
        characterId: prepared.characterId,
        success: true,
        updatedProfile: outcome.updatedProfile
      })));
      if (!pending) this.update({ ...this.snapshot, notice: "Recovered a pending Rest operation from the GM host." });
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 240) : "The local Forge Rest commit failed.";
      this.socket?.send(JSON.stringify(makeEnvelope("rest.commit.ack", {
        idempotencyKey: prepared.idempotencyKey,
        characterId: prepared.characterId,
        success: false,
        reason
      })));
      if (!pending) this.update({ ...this.snapshot, notice: `A pending Rest operation still needs attention: ${reason}` });
    } finally {
      this.applyingPreparedRest.delete(prepared.idempotencyKey);
    }
  }
  async applyPreparedForOthers(delivery) {
    const connectedPlayerId = this.snapshot.playerId;
    const valid = delivery && typeof delivery === "object" && typeof delivery.transactionId === "string" && delivery.transactionId.length <= 128 && typeof delivery.parentIdempotencyKey === "string" && delivery.parentIdempotencyKey.length <= 128 && (delivery.participantRole === "source" || delivery.participantRole === "target") && delivery.participantPlayerId === connectedPlayerId && typeof delivery.otherCharacterName === "string" && delivery.prepared && typeof delivery.prepared === "object" && delivery.prepared.characterId && isOpaqueCharacterId(delivery.prepared.characterId) && delivery.prepared.idempotencyKey && delivery.prepared.commitRequest?.characterId === delivery.prepared.characterId && delivery.prepared.commitRequest?.idempotencyKey === delivery.prepared.idempotencyKey;
    if (!valid) return;
    const acknowledge = (success, updatedProfile, reason) => {
      this.socket?.send(JSON.stringify(makeEnvelope("rest.for-others.commit.ack", {
        transactionId: delivery.transactionId,
        parentIdempotencyKey: delivery.parentIdempotencyKey,
        participantRole: delivery.participantRole,
        characterId: delivery.prepared.characterId,
        success,
        ...updatedProfile ? { updatedProfile } : {},
        ...reason ? { reason: reason.slice(0, 240) } : {}
      })));
    };
    if (!this.restCommitHandler) {
      acknowledge(false, void 0, "The Statblock Forge commit handler is not available on this player client.");
      return;
    }
    this.update({ ...this.snapshot, notice: delivery.participantRole === "target" ? `Applying ${delivery.otherCharacterName}\u2019s approved Rest action to your character\u2026` : `Applying your Rest and coordinating with ${delivery.otherCharacterName}\u2026` });
    try {
      const outcome = await this.restCommitHandler(delivery.prepared.commitRequest, delivery.prepared.characterName);
      if (delivery.participantRole === "source") {
        const pending = this.pendingRestRequests.get(delivery.parentIdempotencyKey);
        if (pending) pending.updatedSnapshot = outcome.updatedSnapshot;
      }
      acknowledge(true, outcome.updatedProfile);
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 240) : "The local Forge commit failed.";
      acknowledge(false, void 0, reason);
      this.update({ ...this.snapshot, notice: `The coordinated Rest is paused: ${reason}` });
    }
  }
  update(snapshot) {
    this.snapshot = snapshot;
    this.emit({ type: "state", snapshot: this.getSnapshot() });
  }
  emit(event) {
    try {
      this.onEvent(event);
    } catch {
    }
  }
};

// src/integration/statblock-forge/remoteRestCommit.ts
function isRecord15(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function clone3(value) {
  return structuredClone(value);
}
async function refreshCommittedCharacter(api, characterId) {
  if (typeof api.refreshCharacter !== "function") return;
  try {
    await api.refreshCharacter(characterId);
  } catch {
  }
}
function whole2(value) {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e9;
}
function stableJson3(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson3).join(",")}]`;
  if (isRecord15(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson3(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
function resourceValue(data, fieldKey) {
  const tracked = isRecord15(data.__forgeResourceValues) ? data.__forgeResourceValues[fieldKey] : void 0;
  return tracked ?? data[fieldKey];
}
function isSelfTrackedResourceField(field, fields) {
  const configuredMaxKey = isRecord15(field.tracks) && typeof field.tracks.max === "string" ? field.tracks.max : null;
  const maxField = configuredMaxKey ? fields.get(configuredMaxKey) : void 0;
  return !maxField || maxField.type !== "number" || maxField.key === field.key;
}
function receiptMatchesPreparedPatch(receipt, request, current) {
  if (receipt.idempotencyKey !== request.idempotencyKey || receipt.characterId !== request.characterId || receipt.event.id !== request.event.id || receipt.event.characterId !== request.event.characterId || stableJson3(receipt.event) !== stableJson3(request.event)) return false;
  for (const change of request.event.resourceChanges) {
    const expected = resourceValue(request.nextData, change.field);
    const actual = resourceValue(current.data, change.field);
    if (!whole2(expected) || !whole2(actual) || expected !== change.to || actual !== change.to) return false;
  }
  for (const change of request.event.counterChanges) {
    const currentRows = current.data[change.field];
    const expectedRows = request.nextData[change.field];
    if (!Array.isArray(currentRows) || !Array.isArray(expectedRows)) return false;
    const currentVisible = currentRows.filter((item) => isRecord15(item) && whole2(item.max) && item.max > 0);
    const expectedVisible = expectedRows.filter((item) => isRecord15(item) && whole2(item.max) && item.max > 0);
    const currentRow = currentVisible[change.row];
    const expectedRow = expectedVisible[change.row];
    if (!isRecord15(currentRow) || !isRecord15(expectedRow) || !whole2(currentRow.max) || !whole2(currentRow.used) || !whole2(expectedRow.max) || !whole2(expectedRow.used) || currentRow.max - currentRow.used !== change.to || expectedRow.max - expectedRow.used !== change.to) return false;
  }
  return true;
}
async function makeUpdatedProfile(api, request, snapshot, characterName) {
  const numericFields = await api.resolveRestNumericFields(request.characterId, snapshot).catch(() => {
    const fallback = {};
    for (const field of snapshot.template.fields) {
      if (field.type !== "number" && field.type !== "rating") continue;
      const hasFormula = typeof field.formula === "string" && field.formula.trim().length > 0;
      const value = hasFormula ? null : snapshot.data[field.key];
      fallback[field.key] = typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e9 ? value : null;
    }
    return fallback;
  });
  return createRemoteRestProfile(snapshot, characterName, numericFields);
}
function mergeRestChangesIntoLocalSnapshot(current, request) {
  if (request.characterId !== current.characterId || request.event.characterId !== current.characterId || request.event.type !== "rest.completed" || request.event.id !== request.idempotencyKey) {
    throw new Error("The remote Rest commit does not match the currently selected Forge character.");
  }
  if (!isRecord15(current.data) || !isRecord15(request.nextData)) throw new Error("The local Forge character data is invalid.");
  const fields = new Map(current.template.fields.map((field) => [field.key, field]));
  for (const key of Object.keys(request.nextData)) {
    if (key !== "__forgeResourceValues" && !fields.has(key)) {
      throw new Error(`The remote Rest commit contains an unknown Field: ${key}.`);
    }
  }
  const nextData = clone3(current.data);
  const changedResourceFields = /* @__PURE__ */ new Set();
  for (const change of request.event.resourceChanges) {
    if (!change || typeof change.field !== "string" || !whole2(change.from) || !whole2(change.to) || !whole2(change.max)) {
      throw new Error("The remote Rest commit contains an invalid Resource change.");
    }
    const field = fields.get(change.field);
    if (!field || field.type !== "number" || change.to > change.max || change.from > change.max) {
      throw new Error(`The remote Rest commit targets an invalid Resource Field: ${change.field}.`);
    }
    changedResourceFields.add(change.field);
    const isSelfTracked = isSelfTrackedResourceField(field, fields);
    if (!isSelfTracked && Object.prototype.hasOwnProperty.call(request.nextData, change.field)) {
      const nextValue = request.nextData[change.field];
      if (!whole2(Number(nextValue)) || Number(nextValue) !== change.to) {
        throw new Error(`The remote Rest Resource result does not match Field ${change.field}.`);
      }
      nextData[change.field] = clone3(nextValue);
    } else if (!isRecord15(request.nextData.__forgeResourceValues) || !Object.prototype.hasOwnProperty.call(request.nextData.__forgeResourceValues, change.field)) {
      throw new Error(`The remote Rest commit omitted the updated value for Resource ${change.field}.`);
    }
  }
  const sourceResourceValues = request.nextData.__forgeResourceValues;
  if (sourceResourceValues !== void 0 && !isRecord15(sourceResourceValues)) {
    throw new Error("The remote Rest tracked Resource map is invalid.");
  }
  if (changedResourceFields.size > 0 && isRecord15(sourceResourceValues)) {
    const currentResourceValues = isRecord15(current.data.__forgeResourceValues) ? clone3(current.data.__forgeResourceValues) : {};
    for (const fieldKey of changedResourceFields) {
      if (!Object.prototype.hasOwnProperty.call(sourceResourceValues, fieldKey)) continue;
      const nextValue = sourceResourceValues[fieldKey];
      const change = request.event.resourceChanges.find((item) => item.field === fieldKey);
      if (!change || !whole2(nextValue) || nextValue !== change.to) {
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
    if (!change || typeof change.field !== "string" || !Number.isSafeInteger(change.row) || change.row < 0 || !whole2(change.from) || !whole2(change.to)) {
      throw new Error("The remote Rest commit contains an invalid Counter change.");
    }
    const field = fields.get(change.field);
    const rows = request.nextData[change.field];
    if (!field || field.type !== "counters" || !Array.isArray(rows)) {
      throw new Error(`The remote Rest commit targets an invalid Counter Field: ${change.field}.`);
    }
    const visibleRows = rows.filter((item) => isRecord15(item) && whole2(item.max) && item.max > 0);
    const row = visibleRows[change.row];
    if (!isRecord15(row) || !whole2(row.max) || !whole2(row.used) || row.max - row.used !== change.to) {
      throw new Error(`The remote Rest Counter result does not match Field ${change.field}, row ${change.row}.`);
    }
    nextData[change.field] = clone3(rows);
  }
  return nextData;
}
async function applyRemoteRestCommit(api, request, characterName) {
  const current = await api.readCharacter(request.characterId);
  if (!current) throw new Error("The selected local Forge character no longer exists.");
  const priorReceipt = await api.findRestReceipt(request.idempotencyKey).catch(() => null);
  if (priorReceipt) {
    if (!receiptMatchesPreparedPatch(priorReceipt, request, current)) {
      throw new Error("A Forge receipt already exists for this Rest, but the character no longer matches its prepared result. Ask the GM to review this character before retrying.");
    }
    const updatedProfile2 = await makeUpdatedProfile(api, request, current, characterName);
    await refreshCommittedCharacter(api, request.characterId);
    return { receipt: priorReceipt, updatedSnapshot: current, updatedProfile: updatedProfile2 };
  }
  if (current.revision !== request.expectedRevision) {
    throw new Error("The local Forge character changed after its Rest profile was synchronized. Reload the character and review the Rest again.");
  }
  const nextData = mergeRestChangesIntoLocalSnapshot(current, request);
  const previewSnapshot = { ...clone3(current), data: clone3(nextData) };
  const previewProfile = await makeUpdatedProfile(api, request, previewSnapshot, characterName);
  let receipt;
  try {
    receipt = await api.commitRest({ ...request, nextData });
  } catch (error) {
    const existing = await api.findRestReceipt(request.idempotencyKey).catch(() => null);
    if (!existing) throw error;
    receipt = existing;
  }
  const storedSnapshot = await api.readCharacter(request.characterId).catch(() => null);
  let updatedSnapshot;
  if (storedSnapshot) {
    updatedSnapshot = storedSnapshot;
  } else {
    updatedSnapshot = { ...clone3(previewSnapshot), revision: receipt.revision };
  }
  let updatedProfile;
  try {
    updatedProfile = await makeUpdatedProfile(api, request, updatedSnapshot, characterName);
  } catch {
    updatedProfile = clone3(previewProfile);
    updatedProfile.snapshot.revision = updatedSnapshot.revision;
  }
  await refreshCommittedCharacter(api, request.characterId);
  return { receipt, updatedSnapshot, updatedProfile };
}

// src/core/formula/atlasCompiler.ts
function advantageSuffix(value) {
  return value === "advantage" ? " adv" : value === "disadvantage" ? " dis" : "";
}
function compileForgeFormulaForAtlas(source, diceSet) {
  const parsed = parseForgeDiceFormula(source);
  if (!parsed.ok) throw new Error(`The Forge formula cannot be compiled for Atlas: ${parsed.message}`);
  const withSet = diceSet ? completeForgeFormulaWithDiceSet(source, diceSet) : `${parsed.source}${advantageSuffix(parsed.requestedAdvantage)}`;
  const normalized = parseForgeDiceFormula(withSet);
  if (!normalized.ok) throw new Error(`The normalized Atlas formula is invalid: ${normalized.message}`);
  if (normalized.requestedAdvantage !== parsed.requestedAdvantage) {
    throw new Error("The Atlas formula compiler could not preserve the requested advantage rule.");
  }
  return {
    formula: `${normalized.source}${advantageSuffix(normalized.requestedAdvantage)}`,
    requestedAdvantage: parsed.requestedAdvantage
  };
}

// src/storage/pluginDataRepository.ts
var import_node_crypto15 = require("node:crypto");

// src/security/resumeCredentialVault.ts
var import_node_crypto12 = require("node:crypto");
var AAD2 = Buffer.from("dice-roll-together:player-resume:v1", "utf8");
var KEY_BYTES2 = 32;
var SALT_BYTES2 = 16;
var IV_BYTES2 = 12;
var TAG_BYTES2 = 16;
var SCRYPT_OPTIONS2 = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function isRecord16(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function isBase64Url2(value, min, max) {
  return typeof value === "string" && value.length >= min && value.length <= max && /^[A-Za-z0-9_-]+$/.test(value);
}
function isEncryptedResumeCredential(value) {
  return isRecord16(value) && value.version === 1 && isBase64Url2(value.salt, 20, 32) && isBase64Url2(value.iv, 16, 24) && isBase64Url2(value.tag, 20, 24) && isBase64Url2(value.ciphertext, 40, 4096);
}
function validatePayload(value) {
  if (!isRecord16(value) || typeof value.hostUrl !== "string" || value.hostUrl.length > 300 || typeof value.playerId !== "string" || value.playerId.length < 1 || value.playerId.length > 128 || typeof value.resumeToken !== "string" || value.resumeToken.length < 32 || value.resumeToken.length > 256 || typeof value.savedAt !== "number" || !Number.isFinite(value.savedAt)) return false;
  let url;
  try {
    url = new URL(value.hostUrl);
  } catch {
    return false;
  }
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.protocol === "wss:") return isCertificateFingerprint(value.certificateFingerprint);
  return url.protocol === "ws:" && (value.certificateFingerprint === void 0 || isCertificateFingerprint(value.certificateFingerprint));
}
function deriveKey2(passphrase, salt) {
  return new Promise((resolve, reject) => {
    (0, import_node_crypto12.scrypt)(passphrase, salt, KEY_BYTES2, SCRYPT_OPTIONS2, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}
function validatePassphrase2(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < 12 || passphrase.length > 256 || passphrase.trim().length < 12 || /[\u0000-\u001f\u007f]/.test(passphrase)) {
    throw new Error("Use a local unlock passphrase with at least 12 characters. This passphrase is never sent to the GM.");
  }
}
async function encryptResumeCredential(payload, passphrase) {
  validatePassphrase2(passphrase);
  const normalized = { ...payload, ...payload.certificateFingerprint ? { certificateFingerprint: normalizeCertificateFingerprint(payload.certificateFingerprint) } : {}, savedAt: payload.savedAt ?? Date.now() };
  if (!validatePayload(normalized)) throw new Error("The player reconnection credential is invalid.");
  const salt = (0, import_node_crypto12.randomBytes)(SALT_BYTES2);
  const iv = (0, import_node_crypto12.randomBytes)(IV_BYTES2);
  const key = await deriveKey2(passphrase, salt);
  try {
    const cipher = (0, import_node_crypto12.createCipheriv)("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES2 });
    cipher.setAAD(AAD2);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(normalized), "utf8"), cipher.final()]);
    return {
      version: 1,
      salt: salt.toString("base64url"),
      iv: iv.toString("base64url"),
      tag: cipher.getAuthTag().toString("base64url"),
      ciphertext: encrypted.toString("base64url")
    };
  } finally {
    key.fill(0);
  }
}
async function decryptResumeCredential(encrypted, passphrase) {
  validatePassphrase2(passphrase);
  if (!isEncryptedResumeCredential(encrypted)) throw new Error("The saved reconnection credential is malformed.");
  const salt = Buffer.from(encrypted.salt, "base64url");
  const iv = Buffer.from(encrypted.iv, "base64url");
  const tag = Buffer.from(encrypted.tag, "base64url");
  const ciphertext = Buffer.from(encrypted.ciphertext, "base64url");
  if (salt.length !== SALT_BYTES2 || iv.length !== IV_BYTES2 || tag.length !== TAG_BYTES2 || ciphertext.length > 3072) {
    throw new Error("The saved reconnection credential has invalid cryptographic fields.");
  }
  const key = await deriveKey2(passphrase, salt);
  try {
    const decipher = (0, import_node_crypto12.createDecipheriv)("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES2 });
    decipher.setAAD(AAD2);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext);
    if (!validatePayload(parsed)) throw new Error("The decrypted reconnection credential contains invalid data.");
    return structuredClone(parsed);
  } catch {
    throw new Error("Could not unlock the saved connection. Check the local passphrase or clear the damaged credential.");
  } finally {
    key.fill(0);
  }
}

// src/campaigns/model.ts
var import_node_crypto13 = require("node:crypto");
function isCampaignPlayer(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value;
  return typeof item.id === "string" && /^[0-9a-f-]{36}$/i.test(item.id) && typeof item.displayName === "string" && item.displayName.trim().length > 0 && item.displayName.length <= 64 && (item.playerId === void 0 || typeof item.playerId === "string" && item.playerId.length <= 100) && (item.returnCodeHash === void 0 || typeof item.returnCodeHash === "string" && /^[a-f0-9]{64}$/i.test(item.returnCodeHash)) && (item.returnCodeIssuedAt === void 0 || typeof item.returnCodeIssuedAt === "number" && Number.isFinite(item.returnCodeIssuedAt)) && (item.campaignCharacterApprovedAt === void 0 || typeof item.campaignCharacterApprovedAt === "number" && Number.isFinite(item.campaignCharacterApprovedAt)) && typeof item.addedAt === "number" && Number.isFinite(item.addedAt);
}
function isCampaign(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value;
  return typeof item.id === "string" && /^[0-9a-f-]{36}$/i.test(item.id) && typeof item.name === "string" && item.name.trim().length > 0 && item.name.length <= 80 && typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) && Array.isArray(item.templateIds) && item.templateIds.length <= 32 && item.templateIds.every((id) => typeof id === "string" && id.length > 0 && id.length <= 128) && new Set(item.templateIds).size === item.templateIds.length && Array.isArray(item.players) && item.players.length <= 100 && item.players.every(isCampaignPlayer) && Array.isArray(item.diceLog) && item.diceLog.length <= 1e3 && item.diceLog.every(isSharedRollLogEntry);
}
function makeCampaign(name) {
  const cleanName = name.trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 80);
  if (!cleanName) throw new Error("Enter a campaign name.");
  return {
    id: (0, import_node_crypto13.randomUUID)(),
    name: cleanName,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    templateIds: [],
    players: [],
    diceLog: []
  };
}

// src/security/supabaseAuthSessionVault.ts
var import_node_crypto14 = require("node:crypto");
var KEY_BYTES3 = 32;
var SALT_BYTES3 = 16;
var IV_BYTES3 = 12;
var TAG_BYTES3 = 16;
var SCRYPT_OPTIONS3 = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function isRecord17(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function isB64Url(value, min, max) {
  return typeof value === "string" && value.length >= min && value.length <= max && /^[A-Za-z0-9_-]+$/.test(value);
}
function isEncryptedSupabaseAuthSession(value) {
  return isRecord17(value) && value.version === 1 && isB64Url(value.salt, 20, 32) && isB64Url(value.iv, 16, 24) && isB64Url(value.tag, 20, 24) && isB64Url(value.ciphertext, 80, 22e3);
}
function validateProjectUrl(projectUrl) {
  let url;
  try {
    url = new URL(projectUrl);
  } catch {
    throw new Error("The saved Supabase project URL is invalid.");
  }
  const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !localHttp) throw new Error("Saved Supabase sessions require HTTPS.");
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" && url.pathname !== "") throw new Error("The saved Supabase project URL must contain only the project origin.");
  url.pathname = "";
  return url.origin;
}
function validatePassphrase3(passphrase) {
  if (typeof passphrase !== "string" || passphrase.trim().length < 12 || passphrase.length > 256 || /[\u0000-\u001f\u007f]/.test(passphrase)) {
    throw new Error("Use a local vault passphrase with at least 12 characters. It is never sent to Supabase.");
  }
}
function validatePayload2(value) {
  if (!isRecord17(value) || typeof value.projectUrl !== "string" || typeof value.accessToken !== "string" || value.accessToken.length < 20 || value.accessToken.length > 8192 || typeof value.refreshToken !== "string" || value.refreshToken.length < 20 || value.refreshToken.length > 8192 || typeof value.expiresAt !== "number" || !Number.isFinite(value.expiresAt) || typeof value.userId !== "string" || !/^[0-9a-f-]{36}$/i.test(value.userId) || typeof value.savedAt !== "number" || !Number.isFinite(value.savedAt)) return false;
  try {
    return validateProjectUrl(value.projectUrl) === value.projectUrl;
  } catch {
    return false;
  }
}
function aad(projectUrl) {
  return Buffer.from(`dice-roll-together:supabase-auth-session:v1:${validateProjectUrl(projectUrl)}`, "utf8");
}
function deriveKey3(passphrase, salt) {
  return new Promise((resolve, reject) => {
    (0, import_node_crypto14.scrypt)(passphrase, salt, KEY_BYTES3, SCRYPT_OPTIONS3, (error, key) => error ? reject(error) : resolve(key));
  });
}
async function encryptSupabaseAuthSession(payload, passphrase) {
  validatePassphrase3(passphrase);
  const normalized = {
    ...payload,
    projectUrl: validateProjectUrl(payload.projectUrl),
    savedAt: payload.savedAt ?? Date.now()
  };
  if (!validatePayload2(normalized)) throw new Error("The Supabase Auth session is invalid and cannot be saved.");
  const salt = (0, import_node_crypto14.randomBytes)(SALT_BYTES3);
  const iv = (0, import_node_crypto14.randomBytes)(IV_BYTES3);
  const key = await deriveKey3(passphrase, salt);
  try {
    const cipher = (0, import_node_crypto14.createCipheriv)("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES3 });
    cipher.setAAD(aad(normalized.projectUrl));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(normalized), "utf8"), cipher.final()]);
    return { version: 1, salt: salt.toString("base64url"), iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), ciphertext: ciphertext.toString("base64url") };
  } finally {
    key.fill(0);
  }
}
async function decryptSupabaseAuthSession(encrypted, projectUrl, passphrase) {
  validatePassphrase3(passphrase);
  const normalizedProjectUrl = validateProjectUrl(projectUrl);
  if (!isEncryptedSupabaseAuthSession(encrypted)) throw new Error("The saved Supabase identity is malformed.");
  const salt = Buffer.from(encrypted.salt, "base64url");
  const iv = Buffer.from(encrypted.iv, "base64url");
  const tag = Buffer.from(encrypted.tag, "base64url");
  const ciphertext = Buffer.from(encrypted.ciphertext, "base64url");
  if (salt.length !== SALT_BYTES3 || iv.length !== IV_BYTES3 || tag.length !== TAG_BYTES3 || ciphertext.length > 16 * 1024) throw new Error("The saved Supabase identity contains invalid cryptographic fields.");
  const key = await deriveKey3(passphrase, salt);
  try {
    const decipher = (0, import_node_crypto14.createDecipheriv)("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES3 });
    decipher.setAAD(aad(normalizedProjectUrl));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext);
    if (!validatePayload2(parsed) || parsed.projectUrl !== normalizedProjectUrl) throw new Error("Saved Supabase identity does not match this project.");
    return structuredClone(parsed);
  } catch {
    throw new Error("Could not unlock the saved Supabase identity. Check the local passphrase and project URL.");
  } finally {
    key.fill(0);
  }
}
async function encryptSupabaseVaultValue(projectUrl, purpose, value, passphrase) {
  validatePassphrase3(passphrase);
  const normalizedProjectUrl = validateProjectUrl(projectUrl);
  if (!/^[a-z0-9-]{1,40}$/i.test(purpose)) throw new Error("Invalid local Supabase vault purpose.");
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  if (plaintext.length < 2 || plaintext.length > 16 * 1024) throw new Error("The local Supabase vault item is empty or too large.");
  const salt = (0, import_node_crypto14.randomBytes)(SALT_BYTES3);
  const iv = (0, import_node_crypto14.randomBytes)(IV_BYTES3);
  const key = await deriveKey3(passphrase, salt);
  try {
    const cipher = (0, import_node_crypto14.createCipheriv)("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES3 });
    cipher.setAAD(Buffer.from(`dice-roll-together:supabase-vault:v1:${purpose}:${normalizedProjectUrl}`, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return { version: 1, salt: salt.toString("base64url"), iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), ciphertext: ciphertext.toString("base64url") };
  } finally {
    key.fill(0);
    plaintext.fill(0);
  }
}
async function decryptSupabaseVaultValue(encrypted, projectUrl, purpose, passphrase) {
  validatePassphrase3(passphrase);
  const normalizedProjectUrl = validateProjectUrl(projectUrl);
  if (!/^[a-z0-9-]{1,40}$/i.test(purpose) || !isEncryptedSupabaseAuthSession(encrypted)) throw new Error("The saved local Supabase vault item is malformed.");
  const salt = Buffer.from(encrypted.salt, "base64url");
  const iv = Buffer.from(encrypted.iv, "base64url");
  const tag = Buffer.from(encrypted.tag, "base64url");
  const ciphertext = Buffer.from(encrypted.ciphertext, "base64url");
  if (salt.length !== SALT_BYTES3 || iv.length !== IV_BYTES3 || tag.length !== TAG_BYTES3 || ciphertext.length > 16 * 1024) throw new Error("The saved local Supabase vault item has invalid cryptographic fields.");
  const key = await deriveKey3(passphrase, salt);
  try {
    const decipher = (0, import_node_crypto14.createDecipheriv)("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES3 });
    decipher.setAAD(Buffer.from(`dice-roll-together:supabase-vault:v1:${purpose}:${normalizedProjectUrl}`, "utf8"));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    return JSON.parse(plaintext);
  } catch {
    throw new Error("Could not unlock this saved Supabase item. Check the local passphrase and project URL.");
  } finally {
    key.fill(0);
  }
}

// src/storage/pluginDataRepository.ts
var DEFAULT_DATA = {
  schemaVersion: 7,
  settings: { language: "en", supabaseUrl: "", supabasePublicKey: "", customRelayUrl: "" },
  hostState: null,
  characterAliases: {},
  resumeCredential: null,
  hostTlsIdentity: null,
  supabaseAuthSessions: {},
  supabaseHostInvites: {},
  supabaseIssuedInvites: {},
  supabaseOutbox: [],
  supabasePlayerOutbox: [],
  campaigns: [],
  activeCampaignId: null
};
var MAX_PLUGIN_DATA_BYTES = 16 * 1024 * 1024;
function isRecord18(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function hasLegacyCampaignSheetApproval(hostState, playerId, campaignPlayerId) {
  if (!playerId || !isRecord18(hostState) || !Array.isArray(hostState.players) || !isRecord18(hostState.verifiedCharacters)) return false;
  const wasLinkedToThisRoster = hostState.players.some((candidate) => isRecord18(candidate) && candidate.playerId === playerId && candidate.campaignRosterId === campaignPlayerId);
  const approvedProfiles = hostState.verifiedCharacters.approved;
  return wasLinkedToThisRoster && Array.isArray(approvedProfiles) && approvedProfiles.some((profile) => isRecord18(profile) && profile.ownerPlayerId === playerId);
}
function isCharacterAliasMap(value) {
  if (!isRecord18(value)) return false;
  const entries = Object.entries(value);
  if (entries.length > 512) return false;
  const aliases = /* @__PURE__ */ new Set();
  for (const [localId, publicId] of entries) {
    if (!localId || localId.length > 2048 || typeof publicId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(publicId) || aliases.has(publicId)) return false;
    aliases.add(publicId);
  }
  return true;
}
function clone4(value) {
  return structuredClone(value);
}
function isSupabaseAuthSessionMap(value) {
  if (!isRecord18(value) || Object.keys(value).length > 10) return false;
  return Object.entries(value).every(([projectUrl, encrypted]) => projectUrl.length <= 300 && isEncryptedSupabaseAuthSession(encrypted));
}
function isSupabasePlayerOutbox(value) {
  if (!Array.isArray(value) || value.length > 100) return false;
  return value.every((item) => isRecord18(item) && typeof item.roomId === "string" && /^[0-9a-f-]{36}$/i.test(item.roomId) && typeof item.messageId === "string" && /^[0-9a-f-]{36}$/i.test(item.messageId) && typeof item.messageType === "string" && /^[a-z][a-z0-9.-]{1,79}$/.test(item.messageType) && typeof item.senderUserId === "string" && /^[0-9a-f-]{36}$/i.test(item.senderUserId) && isRecord18(item.payload) && item.payload.version === 1 && typeof item.payload.iv === "string" && item.payload.iv.length >= 16 && item.payload.iv.length <= 32 && typeof item.payload.ciphertext === "string" && item.payload.ciphertext.length <= 131072 && typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && Number.isInteger(item.attempts) && item.attempts >= 0 && item.attempts <= 1e4 && (item.lastError === void 0 || typeof item.lastError === "string" && item.lastError.length <= 240));
}
function isSupabaseOutbox(value) {
  if (!Array.isArray(value) || value.length > 5e3) return false;
  return value.every((item) => isRecord18(item) && typeof item.roomId === "string" && /^[0-9a-f-]{36}$/i.test(item.roomId) && typeof item.eventId === "string" && /^[0-9a-f-]{36}$/i.test(item.eventId) && typeof item.eventType === "string" && item.eventType.length > 0 && item.eventType.length <= 80 && (item.visibility === "public" || item.visibility === "private" || item.visibility === "gm") && (item.recipientUserId === null || typeof item.recipientUserId === "string" && /^[0-9a-f-]{36}$/i.test(item.recipientUserId)) && isRecord18(item.payload) && item.payload.version === 1 && typeof item.payload.iv === "string" && item.payload.iv.length <= 32 && typeof item.payload.ciphertext === "string" && item.payload.ciphertext.length <= 131072 && typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && Number.isInteger(item.attempts) && item.attempts >= 0 && item.attempts <= 1e4 && (item.lastError === void 0 || typeof item.lastError === "string" && item.lastError.length <= 240));
}
var PluginDataRepository = class {
  data = clone4(DEFAULT_DATA);
  writeQueue = Promise.resolve();
  loaded = false;
  readData;
  writeData;
  constructor(readData, writeData) {
    this.readData = readData;
    this.writeData = writeData;
  }
  async load() {
    if (this.loaded) return;
    const raw = await this.readData();
    if (raw === null || raw === void 0) {
      this.data = clone4(DEFAULT_DATA);
      this.loaded = true;
      return;
    }
    if (!isRecord18(raw)) throw new Error("Dice Roll Together plugin data is not a valid object. It was not overwritten.");
    const schemaVersion = raw.schemaVersion;
    if (typeof schemaVersion === "number" && schemaVersion > 7) {
      throw new Error(`Dice Roll Together data schema ${schemaVersion} is newer than this plugin. Update the plugin before writing host data.`);
    }
    const settingsSource = isRecord18(raw.settings) ? raw.settings : raw;
    const language = settingsSource.language === "pt-BR" ? "pt-BR" : "en";
    const supabaseUrl = typeof settingsSource.supabaseUrl === "string" && settingsSource.supabaseUrl.length <= 300 ? settingsSource.supabaseUrl : "";
    const supabasePublicKey = typeof settingsSource.supabasePublicKey === "string" && settingsSource.supabasePublicKey.length <= 4096 ? settingsSource.supabasePublicKey : "";
    const customRelayUrl = typeof settingsSource.customRelayUrl === "string" && settingsSource.customRelayUrl.length <= 300 ? settingsSource.customRelayUrl : "";
    const characterAliases = raw.characterAliases === void 0 ? {} : raw.characterAliases;
    const resumeCredential = raw.resumeCredential === void 0 ? null : raw.resumeCredential;
    const hostTlsIdentity = raw.hostTlsIdentity === void 0 ? null : raw.hostTlsIdentity;
    const supabaseAuthSessions = raw.supabaseAuthSessions === void 0 ? {} : raw.supabaseAuthSessions;
    const supabaseHostInvites = raw.supabaseHostInvites === void 0 ? {} : raw.supabaseHostInvites;
    const supabaseIssuedInvites = raw.supabaseIssuedInvites === void 0 ? {} : raw.supabaseIssuedInvites;
    const supabaseOutbox = raw.supabaseOutbox === void 0 ? [] : raw.supabaseOutbox;
    const supabasePlayerOutbox = raw.supabasePlayerOutbox === void 0 ? [] : raw.supabasePlayerOutbox;
    const campaigns = raw.campaigns === void 0 ? [] : raw.campaigns;
    if (!Array.isArray(campaigns) || campaigns.length > 50 || !campaigns.every(isCampaign)) {
      throw new Error("Saved campaign data is invalid or exceeds the 50-campaign limit. It was preserved and will not be overwritten.");
    }
    const activeCampaignId = raw.activeCampaignId === void 0 || raw.activeCampaignId === null ? null : raw.activeCampaignId;
    if (activeCampaignId !== null && (typeof activeCampaignId !== "string" || !campaigns.some((item) => item.id === activeCampaignId))) {
      throw new Error("The saved active campaign reference is invalid. Campaign data was preserved and will not be overwritten.");
    }
    if (!isCharacterAliasMap(characterAliases)) {
      throw new Error("Dice Roll Together character alias data is invalid. It was not overwritten.");
    }
    if (resumeCredential !== null && !isEncryptedResumeCredential(resumeCredential)) {
      throw new Error("Saved player reconnection credential is invalid. It was not overwritten.");
    }
    if (hostTlsIdentity !== null && !isEncryptedHostTlsIdentity(hostTlsIdentity)) {
      throw new Error("Saved GM host TLS identity is invalid. It was not overwritten.");
    }
    if (!isSupabaseAuthSessionMap(supabaseAuthSessions) || !isSupabaseAuthSessionMap(supabaseHostInvites) || !isSupabaseAuthSessionMap(supabaseIssuedInvites) || !isSupabaseOutbox(supabaseOutbox) || !isSupabasePlayerOutbox(supabasePlayerOutbox)) {
      throw new Error("Saved Supabase session or event queue data is invalid. It was not overwritten.");
    }
    this.data = {
      schemaVersion: 7,
      settings: { language, supabaseUrl, supabasePublicKey, customRelayUrl },
      hostState: raw.hostState ?? null,
      characterAliases: clone4(characterAliases),
      resumeCredential: resumeCredential === null ? null : clone4(resumeCredential),
      hostTlsIdentity: hostTlsIdentity === null ? null : clone4(hostTlsIdentity),
      supabaseAuthSessions: clone4(supabaseAuthSessions),
      supabaseHostInvites: clone4(supabaseHostInvites),
      supabaseIssuedInvites: clone4(supabaseIssuedInvites),
      supabaseOutbox: clone4(supabaseOutbox),
      supabasePlayerOutbox: clone4(supabasePlayerOutbox),
      campaigns: clone4(campaigns),
      activeCampaignId
    };
    this.loaded = true;
  }
  getSettings() {
    this.requireLoaded();
    return { ...this.data.settings };
  }
  /** Returns a stable random public ID while keeping the real Vault path on this computer. */
  async getOrCreateCharacterAlias(localCharacterId) {
    this.requireLoaded();
    if (typeof localCharacterId !== "string" || localCharacterId.trim().length < 1 || localCharacterId.length > 2048) {
      throw new Error("A valid local Statblock Forge character ID is required.");
    }
    const existing = this.data.characterAliases[localCharacterId];
    if (existing) return existing;
    const candidate = (0, import_node_crypto15.randomUUID)();
    await this.update((draft) => {
      if (!draft.characterAliases[localCharacterId]) draft.characterAliases[localCharacterId] = candidate;
    });
    return this.data.characterAliases[localCharacterId];
  }
  /** Resolves a host-visible opaque ID back to a local Forge ID without sending the path. */
  getLocalCharacterId(publicCharacterId) {
    this.requireLoaded();
    if (typeof publicCharacterId !== "string") return null;
    return Object.entries(this.data.characterAliases).find(([, alias]) => alias === publicCharacterId)?.[0] ?? null;
  }
  async saveSettings(settings) {
    const supabaseUrl = (settings.supabaseUrl ?? "").trim();
    const supabasePublicKey = (settings.supabasePublicKey ?? "").trim();
    const customRelayUrl = (settings.customRelayUrl ?? "").trim();
    if (supabaseUrl.length > 300 || supabasePublicKey.length > 4096 || customRelayUrl.length > 300) throw new Error("A connection setting exceeds its maximum length.");
    await this.update((draft) => {
      draft.settings = { language: settings.language === "pt-BR" ? "pt-BR" : "en", supabaseUrl, supabasePublicKey, customRelayUrl };
    });
  }
  hasSavedResumeCredential() {
    this.requireLoaded();
    return this.data.resumeCredential !== null;
  }
  async saveResumeCredential(payload, passphrase) {
    this.requireLoaded();
    const encrypted = await encryptResumeCredential(payload, passphrase);
    await this.update((draft) => {
      draft.resumeCredential = encrypted;
    });
  }
  async unlockResumeCredential(passphrase) {
    this.requireLoaded();
    if (!this.data.resumeCredential) return null;
    return decryptResumeCredential(clone4(this.data.resumeCredential), passphrase);
  }
  async clearResumeCredential() {
    await this.update((draft) => {
      draft.resumeCredential = null;
    });
  }
  hasSavedSupabaseAuthSession(projectUrl) {
    this.requireLoaded();
    return Boolean(this.data.supabaseAuthSessions[projectUrl]);
  }
  async saveSupabaseAuthSession(projectUrl, session, passphrase) {
    this.requireLoaded();
    const encrypted = await encryptSupabaseAuthSession({ ...session, projectUrl }, passphrase);
    await this.update((draft) => {
      draft.supabaseAuthSessions[projectUrl] = encrypted;
    });
  }
  async unlockSupabaseAuthSession(projectUrl, passphrase) {
    this.requireLoaded();
    const encrypted = this.data.supabaseAuthSessions[projectUrl];
    if (!encrypted) return null;
    const payload = await decryptSupabaseAuthSession(clone4(encrypted), projectUrl, passphrase);
    return { accessToken: payload.accessToken, refreshToken: payload.refreshToken, expiresAt: payload.expiresAt, userId: payload.userId };
  }
  async clearSupabaseAuthSession(projectUrl) {
    await this.update((draft) => {
      delete draft.supabaseAuthSessions[projectUrl];
    });
  }
  hasSavedSupabaseHostInvite(projectUrl) {
    this.requireLoaded();
    return Boolean(this.data.supabaseHostInvites[projectUrl]);
  }
  async saveSupabaseHostInvite(projectUrl, invite, passphrase) {
    this.requireLoaded();
    const encrypted = await encryptSupabaseVaultValue(projectUrl, "host-room-invite", invite, passphrase);
    await this.update((draft) => {
      draft.supabaseHostInvites[projectUrl] = encrypted;
    });
  }
  async unlockSupabaseHostInvite(projectUrl, passphrase) {
    this.requireLoaded();
    const encrypted = this.data.supabaseHostInvites[projectUrl];
    if (!encrypted) return null;
    return decryptSupabaseVaultValue(clone4(encrypted), projectUrl, "host-room-invite", passphrase);
  }
  async clearSupabaseHostInvite(projectUrl) {
    await this.update((draft) => {
      delete draft.supabaseHostInvites[projectUrl];
    });
  }
  hasSavedSupabaseIssuedInvites(projectUrl) {
    this.requireLoaded();
    return Boolean(this.data.supabaseIssuedInvites[projectUrl]);
  }
  async saveSupabaseIssuedInvites(projectUrl, roomId, invites, passphrase) {
    this.requireLoaded();
    if (!/^[0-9a-f-]{36}$/i.test(roomId) || !Array.isArray(invites) || invites.length > 24) {
      throw new Error("The saved player invitation list is invalid or exceeds the 24-invitation limit.");
    }
    for (const invite of invites) {
      if (!isRecord18(invite) || invite.roomId !== roomId || invite.provider !== "supabase" || typeof invite.inviteToken !== "string" || invite.inviteToken.length < 32 || invite.inviteToken.length > 256 || typeof invite.roomSecret !== "string" || invite.roomSecret.length < 20 || invite.roomSecret.length > 256 || typeof invite.gmUserId !== "string" || !/^[0-9a-f-]{36}$/i.test(invite.gmUserId) || typeof invite.createdAt !== "number" || !Number.isFinite(invite.createdAt)) {
        throw new Error("A player invitation cannot be saved because its room binding or credentials are invalid.");
      }
    }
    const encrypted = await encryptSupabaseVaultValue(projectUrl, "issued-player-invites", { roomId, invites }, passphrase);
    await this.update((draft) => {
      draft.supabaseIssuedInvites[projectUrl] = encrypted;
    });
  }
  async unlockSupabaseIssuedInvites(projectUrl, roomId, passphrase) {
    this.requireLoaded();
    const encrypted = this.data.supabaseIssuedInvites[projectUrl];
    if (!encrypted) return null;
    const payload = await decryptSupabaseVaultValue(clone4(encrypted), projectUrl, "issued-player-invites", passphrase);
    if (!isRecord18(payload) || payload.roomId !== roomId || !Array.isArray(payload.invites) || payload.invites.length > 24) {
      throw new Error("The saved player invitation list does not match the resumed room.");
    }
    return clone4(payload.invites);
  }
  async clearSupabaseIssuedInvites(projectUrl) {
    await this.update((draft) => {
      delete draft.supabaseIssuedInvites[projectUrl];
    });
  }
  async enqueueSupabaseOutbox(item) {
    this.requireLoaded();
    await this.update((draft) => {
      const existing = draft.supabaseOutbox.findIndex((entry) => entry.roomId === item.roomId && entry.eventId === item.eventId);
      const next = { ...clone4(item), attempts: 0 };
      if (existing >= 0) draft.supabaseOutbox[existing] = next;
      else draft.supabaseOutbox.push(next);
      if (draft.supabaseOutbox.length > 5e3) throw new Error("The pending cloud-event queue is full. Reconnect to Supabase before creating more shared events.");
    });
  }
  listSupabaseOutbox(roomId) {
    this.requireLoaded();
    return this.data.supabaseOutbox.filter((item) => !roomId || item.roomId === roomId).map((item) => clone4(item));
  }
  async removeSupabaseOutboxItem(roomId, eventId) {
    await this.update((draft) => {
      draft.supabaseOutbox = draft.supabaseOutbox.filter((item) => item.roomId !== roomId || item.eventId !== eventId);
    });
  }
  async clearSupabaseOutboxForRoom(roomId) {
    await this.update((draft) => {
      draft.supabaseOutbox = draft.supabaseOutbox.filter((item) => item.roomId !== roomId);
    });
  }
  async recordSupabaseOutboxFailure(roomId, eventId, error) {
    await this.update((draft) => {
      const item = draft.supabaseOutbox.find((entry) => entry.roomId === roomId && entry.eventId === eventId);
      if (item) {
        item.attempts = Math.min(1e4, item.attempts + 1);
        item.lastError = error.replace(/[\r\n\t]+/g, " ").slice(0, 240);
      }
    });
  }
  async enqueueSupabasePlayerOutbox(item) {
    this.requireLoaded();
    await this.update((draft) => {
      const existing = draft.supabasePlayerOutbox.find((entry) => entry.roomId === item.roomId && entry.messageId === item.messageId);
      if (existing) {
        if (existing.messageType !== item.messageType || existing.senderUserId !== item.senderUserId || JSON.stringify(existing.payload) !== JSON.stringify(item.payload)) {
          throw new Error("A pending player request cannot reuse its message ID with different content.");
        }
        return;
      }
      if (draft.supabasePlayerOutbox.length >= 100) throw new Error("The local pending request queue is full (100 requests). Reconnect to Supabase before sending more actions.");
      if (item.messageType === "session.join" || item.messageType === "session.resume") {
        draft.supabasePlayerOutbox = draft.supabasePlayerOutbox.filter((entry) => !(entry.roomId === item.roomId && entry.senderUserId === item.senderUserId && (entry.messageType === "session.join" || entry.messageType === "session.resume")));
      }
      draft.supabasePlayerOutbox.push({ ...clone4(item), attempts: 0 });
    });
  }
  listSupabasePlayerOutbox(roomId, senderUserId) {
    this.requireLoaded();
    return this.data.supabasePlayerOutbox.filter((item) => (!roomId || item.roomId === roomId) && (!senderUserId || item.senderUserId === senderUserId)).map((item) => clone4(item));
  }
  async removeSupabasePlayerOutboxItem(roomId, messageId) {
    await this.update((draft) => {
      draft.supabasePlayerOutbox = draft.supabasePlayerOutbox.filter((item) => item.roomId !== roomId || item.messageId !== messageId);
    });
  }
  async clearSupabasePlayerOutboxForRoom(roomId) {
    await this.update((draft) => {
      draft.supabasePlayerOutbox = draft.supabasePlayerOutbox.filter((item) => item.roomId !== roomId);
    });
  }
  async recordSupabasePlayerOutboxFailure(roomId, messageId, error) {
    await this.update((draft) => {
      const item = draft.supabasePlayerOutbox.find((entry) => entry.roomId === roomId && entry.messageId === messageId);
      if (item) {
        item.attempts = Math.min(1e4, item.attempts + 1);
        item.lastError = error.replace(/[\r\n\t]+/g, " ").slice(0, 240);
      }
    });
  }
  getCampaigns() {
    this.requireLoaded();
    return this.data.campaigns.map((campaign) => clone4(campaign));
  }
  getCampaign(campaignId) {
    this.requireLoaded();
    const campaign = this.data.campaigns.find((item) => item.id === campaignId);
    return campaign ? clone4(campaign) : null;
  }
  getActiveCampaignId() {
    this.requireLoaded();
    return this.data.activeCampaignId;
  }
  async setActiveCampaignId(campaignId) {
    this.requireLoaded();
    if (campaignId !== null && !this.data.campaigns.some((item) => item.id === campaignId)) {
      throw new Error("The selected campaign does not exist.");
    }
    await this.update((draft) => {
      draft.activeCampaignId = campaignId;
    });
  }
  async createCampaign(name) {
    this.requireLoaded();
    if (this.data.campaigns.length >= 50) throw new Error("The GM Vault can store up to 50 campaigns.");
    const campaign = makeCampaign(name);
    await this.update((draft) => {
      draft.campaigns.push(campaign);
      draft.activeCampaignId = campaign.id;
    });
    return clone4(campaign);
  }
  async saveCampaign(campaign) {
    this.requireLoaded();
    if (!isCampaign(campaign)) throw new Error("Campaign data is invalid.");
    await this.update((draft) => {
      const index = draft.campaigns.findIndex((item) => item.id === campaign.id);
      const saved = { ...clone4(campaign), updatedAt: Date.now(), diceLog: campaign.diceLog.slice(-1e3) };
      if (index < 0) {
        if (draft.campaigns.length >= 50) throw new Error("The GM Vault can store up to 50 campaigns.");
        draft.campaigns.push(saved);
      } else draft.campaigns[index] = saved;
    });
  }
  async deleteCampaign(campaignId) {
    await this.update((draft) => {
      draft.campaigns = draft.campaigns.filter((item) => item.id !== campaignId);
      if (draft.activeCampaignId === campaignId) draft.activeCampaignId = null;
    });
  }
  async appendCampaignRoll(campaignId, entry) {
    this.requireLoaded();
    if (!isSharedRollLogEntry(entry)) throw new Error("The campaign roll log entry is invalid.");
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (!campaign || campaign.diceLog.some((item) => item.eventId === entry.eventId)) return;
      campaign.diceLog.push(clone4(entry));
      if (campaign.diceLog.length > 1e3) campaign.diceLog.splice(0, campaign.diceLog.length - 1e3);
      campaign.updatedAt = Date.now();
    });
  }
  async addCampaignPlayer(campaignId, player) {
    this.requireLoaded();
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (!campaign) throw new Error("The selected campaign no longer exists.");
      const existing = campaign.players.find((item) => item.id === player.id || player.playerId && item.playerId === player.playerId || item.displayName.toLocaleLowerCase() === player.displayName.toLocaleLowerCase());
      if (existing) {
        existing.displayName = player.displayName;
        if (player.playerId) existing.playerId = player.playerId;
      } else {
        if (campaign.players.length >= 100) throw new Error("A campaign can contain up to 100 players.");
        campaign.players.push(clone4(player));
      }
      campaign.updatedAt = Date.now();
    });
  }
  async removeCampaignPlayer(campaignId, playerId) {
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (campaign) {
        campaign.players = campaign.players.filter((item) => item.id !== playerId);
        campaign.updatedAt = Date.now();
      }
    });
  }
  async linkCampaignPlayer(campaignId, playerId, displayName, campaignPlayerId) {
    this.requireLoaded();
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (!campaign) return;
      const existing = (campaignPlayerId ? campaign.players.find((item) => item.id === campaignPlayerId) : void 0) ?? campaign.players.find((item) => item.playerId === playerId);
      if (existing) {
        existing.playerId = playerId;
        existing.displayName = displayName;
        campaign.updatedAt = Date.now();
      }
    });
  }
  /** Creates the campaign entry secret embedded in the session-specific code. Only its SHA-256 hash is persisted on the GM device. */
  async issueCampaignReturnCode(campaignId, campaignPlayerId) {
    this.requireLoaded();
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = (0, import_node_crypto15.randomBytes)(12);
    const rawCode = Array.from(bytes, (byte) => alphabet[byte & 31]).join("");
    const code = `${rawCode.slice(0, 4)}-${rawCode.slice(4, 8)}-${rawCode.slice(8, 12)}`;
    const hash = (0, import_node_crypto15.createHash)("sha256").update(rawCode, "utf8").digest("hex");
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      if (!campaign) throw new Error("The selected campaign no longer exists.");
      const player = campaign.players.find((item) => item.id === campaignPlayerId);
      if (!player) throw new Error("The selected campaign player no longer exists.");
      player.returnCodeHash = hash;
      player.returnCodeIssuedAt = Date.now();
      campaign.updatedAt = Date.now();
    });
    return code;
  }
  /** Records that the GM approved a character sheet after this player joined the campaign roster. */
  async markCampaignCharacterApproved(campaignId, campaignPlayerId) {
    this.requireLoaded();
    if (!campaignId) throw new Error("There is no active campaign for this character approval.");
    await this.update((draft) => {
      const campaign = draft.campaigns.find((item) => item.id === campaignId);
      const player = campaign?.players.find((item) => item.id === campaignPlayerId);
      if (!player) throw new Error("The campaign player entry could not be found while saving character approval.");
      player.campaignCharacterApprovedAt = Date.now();
      campaign.updatedAt = Date.now();
    });
  }
  /** Resolves a GM-issued campaign key to its stable roster identity before the session player is admitted. */
  async claimCampaignReturnCode(activeCampaignId, codeValue, sessionPlayerId, sessionDisplayName) {
    this.requireLoaded();
    const normalized = codeValue.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/.test(normalized) || !/^[0-9a-f-]{36}$/i.test(sessionPlayerId) || !sessionDisplayName.trim() || sessionDisplayName.length > 64) {
      throw new Error("The campaign return code or player session identity is invalid.");
    }
    const hash = (0, import_node_crypto15.createHash)("sha256").update(normalized, "utf8").digest("hex");
    let claimed = null;
    await this.update((draft) => {
      if (!activeCampaignId) throw new Error("The GM is not hosting a campaign right now.");
      const campaign = draft.campaigns.find((item) => item.id === activeCampaignId);
      if (!campaign) throw new Error("The active campaign is no longer available.");
      const matches = campaign.players.filter((item) => item.returnCodeHash === hash);
      if (matches.length !== 1) throw new Error("This return code is invalid or does not belong to the campaign currently being hosted.");
      const player = matches[0];
      if (player.campaignCharacterApprovedAt === void 0 && hasLegacyCampaignSheetApproval(draft.hostState, player.playerId, player.id)) {
        player.campaignCharacterApprovedAt = Date.now();
        campaign.updatedAt = Date.now();
      }
      const alreadyLinkedElsewhere = campaign.players.some((item) => item.id !== player.id && (item.playerId === sessionPlayerId || player.playerId !== void 0 && item.playerId === player.playerId));
      if (alreadyLinkedElsewhere) throw new Error("This player identity is already linked to a different campaign roster entry.");
      claimed = {
        campaignId: campaign.id,
        campaignName: campaign.name,
        campaignPlayerId: player.id,
        playerName: player.displayName,
        previousPlayerId: player.playerId ?? null,
        // A session-level profile approval from before campaign entry is not a campaign approval.
        // Only a character sheet explicitly approved after joining this roster marks return access.
        firstCampaignEntry: player.campaignCharacterApprovedAt === void 0
      };
    });
    if (!claimed) throw new Error("The campaign return code could not be claimed.");
    return claimed;
  }
  hasSavedHostTlsIdentity() {
    this.requireLoaded();
    return this.data.hostTlsIdentity !== null;
  }
  async saveHostTlsIdentity(identity, passphrase) {
    this.requireLoaded();
    const encrypted = await encryptHostTlsIdentity(identity, passphrase);
    await this.update((draft) => {
      draft.hostTlsIdentity = encrypted;
    });
  }
  async unlockHostTlsIdentity(passphrase) {
    this.requireLoaded();
    if (!this.data.hostTlsIdentity) return null;
    return decryptHostTlsIdentity(clone4(this.data.hostTlsIdentity), passphrase);
  }
  async clearHostTlsIdentity() {
    await this.update((draft) => {
      draft.hostTlsIdentity = null;
    });
  }
  async loadHostState() {
    this.requireLoaded();
    return this.data.hostState === null ? null : clone4(this.data.hostState);
  }
  async saveHostState(state) {
    this.requireLoaded();
    const cloned = clone4(state);
    const serialized = JSON.stringify(cloned);
    const size = new TextEncoder().encode(serialized).length;
    if (size > MAX_PLUGIN_DATA_BYTES) {
      throw new Error(`Host session data is too large to persist (${size} bytes; maximum ${MAX_PLUGIN_DATA_BYTES}). Export or clear old session history.`);
    }
    await this.update((draft) => {
      draft.hostState = cloned;
    });
  }
  async flush() {
    await this.writeQueue;
  }
  async update(mutator) {
    this.requireLoaded();
    const operation = this.writeQueue.then(async () => {
      const draft = clone4(this.data);
      mutator(draft);
      const serialized = JSON.stringify(draft);
      if (new TextEncoder().encode(serialized).length > MAX_PLUGIN_DATA_BYTES) {
        throw new Error("Dice Roll Together plugin data exceeds its storage limit.");
      }
      await this.writeData(draft);
      this.data = draft;
    });
    this.writeQueue = operation.catch(() => void 0);
    await operation;
  }
  requireLoaded() {
    if (!this.loaded) throw new Error("Dice Roll Together plugin data has not been loaded.");
  }
};

// src/cloud/supabaseByos.ts
function normalizeProjectUrl(value) {
  if (typeof value !== "string" || value.trim().length < 8 || value.trim().length > 300) throw new Error("Enter a valid Supabase Project URL.");
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("The Supabase Project URL is not a valid URL.");
  }
  const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !localHttp) throw new Error("Supabase must use HTTPS. HTTP is allowed only for localhost development.");
  if (!url.hostname || url.username || url.password || url.search || url.hash) throw new Error("Use only the Supabase project origin, without credentials, query parameters or fragments.");
  if (url.pathname !== "/" && url.pathname !== "") throw new Error("Use the Supabase project origin only; do not include a path.");
  url.pathname = "";
  return url;
}
async function readApiError(response) {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text);
    const message = ["message", "msg", "error_description", "error"].map((key) => parsed[key]).find((value) => typeof value === "string");
    return { code: typeof parsed.code === "string" ? parsed.code : void 0, message: (message ?? text).replace(/[\r\n\t]+/g, " ").slice(0, 240) };
  } catch {
    return { message: text.replace(/[\r\n\t]+/g, " ").slice(0, 180) || `HTTP ${response.status}` };
  }
}
async function requestWithTimeout(fetcher, url, key, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(url, { method: "GET", headers: { apikey: key, Accept: "application/json" }, signal: controller.signal, cache: "no-store" });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("Connection timed out. Check the Project URL and network.");
    throw new Error(error instanceof Error ? error.message : "Could not reach the Supabase project.");
  } finally {
    clearTimeout(timeout);
  }
}
async function probeSupabaseProject(config, fetcher = globalThis.fetch.bind(globalThis), timeoutMs = 1e4) {
  const base = normalizeProjectUrl(config.projectUrl);
  const key = config.publishableKey.trim();
  if (key.length < 20 || key.length > 4096 || /\s/.test(key)) throw new Error("Enter a valid Supabase publishable or legacy anon key.");
  if (key.startsWith("sb_secret_")) throw new Error("A Supabase secret key cannot be used in a client plugin. Use the public publishable key.");
  const jwtPayload = key.split(".")[1];
  if (jwtPayload) {
    try {
      const normalized = jwtPayload.replace(/-/g, "+").replace(/_/g, "/");
      const decoded = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
      const claims = JSON.parse(decoded);
      if (claims.role === "service_role") throw new Error("A service_role key cannot be used in a client plugin. Use the public anon key or publishable key.");
    } catch (error) {
      if (error instanceof Error && /service_role key cannot be used/.test(error.message)) throw error;
    }
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 6e4) throw new Error("Invalid connection-test timeout.");
  const auth = await requestWithTimeout(fetcher, new URL("/auth/v1/settings", base).toString(), key, timeoutMs);
  if (!auth.ok) {
    const detail = await readApiError(auth);
    throw new Error(`Supabase Auth is not reachable (${auth.status}). ${detail.message}`);
  }
  const tableUrl = new URL("/rest/v1/drt_rooms", base);
  tableUrl.searchParams.set("select", "id");
  tableUrl.searchParams.set("limit", "0");
  const data = await requestWithTimeout(fetcher, tableUrl.toString(), key, timeoutMs);
  let roomTable = "available";
  if (!data.ok) {
    const detail = await readApiError(data);
    const permissionDenied = detail.code === "42501" || /permission denied for (?:table|relation) [\"']?drt_rooms/i.test(detail.message);
    const missing = detail.code === "PGRST205" || /could not find the table .*drt_rooms.*schema cache/i.test(detail.message) || /relation [\"']?public\.drt_rooms[\"']? does not exist/i.test(detail.message);
    if (permissionDenied) roomTable = "protected";
    else if (missing) roomTable = "missing";
    else throw new Error(`Supabase Data API check failed (${data.status}). ${detail.message}`);
  }
  if (roomTable === "missing") {
    return { projectHost: base.host, authApi: "reachable", dataApi: "reachable", roomTable, schemaStatus: "missing", schemaVersion: null, requiredSchemaVersion: 6, checkedAt: Date.now() };
  }
  const healthUrl = new URL("/rest/v1/rpc/drt_health_check", base);
  const health = await requestWithTimeout(fetcher, healthUrl.toString(), key, timeoutMs);
  if (health.ok) {
    let body = null;
    try {
      body = await health.json();
    } catch {
    }
    const row = Array.isArray(body) ? body[0] : body;
    const record = typeof row === "object" && row !== null && !Array.isArray(row) ? row : {};
    const version = Number.isInteger(record.schema_version) ? Number(record.schema_version) : null;
    const schemaStatus = version === 6 && record.status === "ready" ? "ready" : "outdated";
    return { projectHost: base.host, authApi: "reachable", dataApi: "reachable", roomTable, schemaStatus, schemaVersion: version, requiredSchemaVersion: 6, checkedAt: Date.now() };
  }
  const healthError = await readApiError(health);
  const healthMissing = health.status === 404 || healthError.code === "PGRST202" || healthError.code === "42883" || /function .*drt_health_check.*(not found|does not exist)|could not find the function/i.test(healthError.message);
  const healthBlocked = health.status === 401 || health.status === 403 || healthError.code === "42501" || /permission denied/i.test(healthError.message);
  if (healthMissing || healthBlocked) {
    return { projectHost: base.host, authApi: "reachable", dataApi: "reachable", roomTable, schemaStatus: "outdated", schemaVersion: null, requiredSchemaVersion: 6, checkedAt: Date.now() };
  }
  throw new Error(`Supabase schema check failed (${health.status}). ${healthError.message}`);
}

// src/cloud/supabaseSetupSql.ts
var SUPABASE_SETUP_SQL = "-- Dice Roll Together \u2014 Supabase BYOS foundation\n-- Apply this script in Supabase Dashboard \u2192 SQL Editor.\n-- Do not put a service_role/secret key in the Obsidian plugin.\n\ncreate extension if not exists pgcrypto with schema extensions;\n\ncreate table if not exists public.drt_rooms (\n  id uuid primary key,\n  owner_id uuid not null references auth.users(id) on delete cascade,\n  invite_hash bytea not null,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now(),\n  ended_at timestamptz,\n  schema_version integer not null default 6\n);\n\n-- Upgrade room metadata for the alpha.36 durable player inbox contract.\nalter table public.drt_rooms alter column schema_version set default 6;\nupdate public.drt_rooms set schema_version = 6 where schema_version < 6;\n\ncreate table if not exists public.drt_room_members (\n  id uuid primary key default gen_random_uuid(),\n  room_id uuid not null references public.drt_rooms(id) on delete cascade,\n  user_id uuid not null references auth.users(id) on delete cascade,\n  role text not null check (role in ('gm', 'player')),\n  display_name text not null check (char_length(display_name) between 1 and 64),\n  approval_status text not null default 'approved' check (approval_status in ('pending', 'approved', 'rejected')),\n  joined_at timestamptz not null default now(),\n  unique (room_id, user_id)\n);\n\ncreate table if not exists public.drt_room_invites (\n  id uuid primary key default gen_random_uuid(),\n  room_id uuid not null references public.drt_rooms(id) on delete cascade,\n  token_hash bytea not null,\n  created_by uuid not null references auth.users(id) on delete cascade,\n  created_at timestamptz not null default now(),\n  expires_at timestamptz not null,\n  revoked_at timestamptz,\n  used_by uuid references auth.users(id) on delete set null,\n  unique (room_id, token_hash),\n  check (expires_at > created_at)\n);\n\ncreate table if not exists public.drt_room_events (\n  room_id uuid not null references public.drt_rooms(id) on delete cascade,\n  event_id uuid not null,\n  actor_user_id uuid not null references auth.users(id) on delete restrict,\n  event_type text not null check (char_length(event_type) between 1 and 80),\n  visibility text not null default 'public' check (visibility in ('public', 'private', 'gm')),\n  recipient_user_id uuid references auth.users(id) on delete set null,\n  payload jsonb not null default '{}'::jsonb,\n  created_at timestamptz not null default now(),\n  primary key (room_id, event_id),\n  check (octet_length(payload::text) <= 65536)\n);\n\n-- Durable player -> GM inbox. Payloads are already AES-GCM encrypted by the plugin.\n-- Realtime is only a low-latency wake-up; this table is the recovery source of truth.\ncreate table if not exists public.drt_room_inbox (\n  room_id uuid not null references public.drt_rooms(id) on delete cascade,\n  message_id text not null check (char_length(message_id) between 1 and 100),\n  sender_user_id uuid not null references auth.users(id) on delete cascade,\n  message_type text not null check (message_type in (\n    'session.join', 'session.resume', 'dice.pool.request', 'template.dice-set.request', 'campaign.return.request', 'dice.field.roll',\n    'character.profile.challenge.request', 'character.profile.propose',\n    'rest.profile.sync', 'rest.for-others.targets.request', 'rest.request',\n    'rest.commit.ack', 'rest.for-others.commit.ack'\n  )),\n  payload jsonb not null check (octet_length(payload::text) <= 65536),\n  created_at timestamptz not null default now(),\n  acknowledged_at timestamptz,\n  primary key (room_id, message_id)\n);\n\nalter table public.drt_room_inbox drop constraint if exists drt_room_inbox_message_type_check;\n-- Drop queued alpha.51 free-form formula requests; alpha.52 no longer executes this message type.\ndelete from public.drt_room_inbox where message_type = 'roll.request';\nalter table public.drt_room_inbox add constraint drt_room_inbox_message_type_check check (message_type in (\n  'session.join', 'session.resume', 'dice.pool.request', 'template.dice-set.request', 'campaign.return.request', 'dice.field.roll',\n  'character.profile.challenge.request', 'character.profile.propose',\n  'rest.profile.sync', 'rest.for-others.targets.request', 'rest.request',\n  'rest.commit.ack', 'rest.for-others.commit.ack'\n));\n\n-- Migrate early alpha.33 tables without discarding persisted events.\nalter table public.drt_room_members add column if not exists approval_status text not null default 'approved';\nalter table public.drt_room_members drop constraint if exists drt_room_members_approval_status_check;\nalter table public.drt_room_members add constraint drt_room_members_approval_status_check check (approval_status in ('pending', 'approved', 'rejected'));\nalter table public.drt_room_events\n  add column if not exists visibility text not null default 'public';\nalter table public.drt_room_events\n  add column if not exists recipient_user_id uuid references auth.users(id) on delete set null;\nalter table public.drt_room_events\n  drop constraint if exists drt_room_events_visibility_check;\nalter table public.drt_room_events\n  add constraint drt_room_events_visibility_check check (visibility in ('public', 'private', 'gm'));\n\ncreate index if not exists drt_room_events_created_idx\n  on public.drt_room_events (room_id, created_at desc);\ncreate index if not exists drt_room_events_history_idx\n  on public.drt_room_events (room_id, created_at asc, event_id asc);\ncreate index if not exists drt_room_invites_expiry_idx\n  on public.drt_room_invites (room_id, expires_at) where revoked_at is null;\ncreate index if not exists drt_room_members_user_idx\n  on public.drt_room_members (user_id, room_id);\ncreate index if not exists drt_room_inbox_pending_idx\n  on public.drt_room_inbox (room_id, created_at, message_id) where acknowledged_at is null;\ncreate index if not exists drt_room_inbox_sender_pending_idx\n  on public.drt_room_inbox (room_id, sender_user_id, created_at) where acknowledged_at is null;\n\ncreate or replace function public.drt_is_room_participant(p_room_id uuid)\nreturns boolean\nlanguage sql\nstable\nsecurity definer\nset search_path = ''\nas $$\n  select exists (\n    select 1 from public.drt_room_members m\n    where m.room_id = p_room_id and m.user_id = (select auth.uid()) and m.role = 'player'\n  );\n$$;\n\ncreate or replace function public.drt_is_room_member(p_room_id uuid)\nreturns boolean\nlanguage sql\nstable\nsecurity definer\nset search_path = ''\nas $$\n  select exists (\n    select 1 from public.drt_room_members m\n    where m.room_id = p_room_id and m.user_id = (select auth.uid())\n      and (m.role = 'gm' or (m.role = 'player' and m.approval_status = 'approved'))\n  );\n$$;\n\ncreate or replace function public.drt_is_room_gm(p_room_id uuid)\nreturns boolean\nlanguage sql\nstable\nsecurity definer\nset search_path = ''\nas $$\n  select exists (\n    select 1 from public.drt_room_members m\n    where m.room_id = p_room_id\n      and m.user_id = (select auth.uid())\n      and m.role = 'gm'\n  );\n$$;\n\ncreate or replace function public.drt_create_room(\n  p_room_id uuid,\n  p_invite_token text,\n  p_display_name text\n)\nreturns uuid\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_user_id uuid := auth.uid();\n  v_member_id uuid;\nbegin\n  if v_user_id is null then raise exception 'Sign-in required'; end if;\n  if p_room_id is null then raise exception 'Room ID required'; end if;\n  if p_invite_token is null or char_length(p_invite_token) < 32 or char_length(p_invite_token) > 256 then\n    raise exception 'Invite token must contain 32 to 256 characters';\n  end if;\n  if p_display_name is null or char_length(trim(p_display_name)) not between 1 and 64 then\n    raise exception 'Display name must contain 1 to 64 characters';\n  end if;\n  insert into public.drt_rooms (id, owner_id, invite_hash)\n    values (p_room_id, v_user_id, extensions.digest(convert_to(p_invite_token, 'UTF8'), 'sha256'));\n  insert into public.drt_room_members (room_id, user_id, role, display_name, approval_status)\n    values (p_room_id, v_user_id, 'gm', trim(p_display_name), 'approved')\n    returning id into v_member_id;\n  return v_member_id;\nend;\n$$;\n\ncreate or replace function public.drt_join_room(\n  p_room_id uuid,\n  p_invite_token text,\n  p_display_name text\n)\nreturns uuid\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_user_id uuid := auth.uid();\n  v_member_id uuid;\n  v_invite_id uuid;\n  v_invite_used_by uuid;\n  v_invite_expires_at timestamptz;\n  v_invite_revoked_at timestamptz;\n  v_valid_legacy boolean;\nbegin\n  if v_user_id is null then raise exception 'Sign-in required'; end if;\n  if p_invite_token is null or char_length(p_invite_token) < 32 or char_length(p_invite_token) > 256 then\n    raise exception 'Invite token is invalid';\n  end if;\n  if p_display_name is null or char_length(trim(p_display_name)) not between 1 and 64 then\n    raise exception 'Display name must contain 1 to 64 characters';\n  end if;\n  if exists (select 1 from public.drt_rooms r where r.id = p_room_id and r.ended_at is not null) then\n    raise exception 'Room invite is invalid or the room has ended';\n  end if;\n\n  select i.id, i.used_by, i.expires_at, i.revoked_at\n    into v_invite_id, v_invite_used_by, v_invite_expires_at, v_invite_revoked_at\n    from public.drt_room_invites i\n    where i.room_id = p_room_id\n      and i.token_hash = extensions.digest(convert_to(p_invite_token, 'UTF8'), 'sha256')\n    for update;\n\n  if v_invite_id is not null then\n    if v_invite_revoked_at is not null then raise exception 'This player invitation was revoked'; end if;\n    if v_invite_used_by is not null and v_invite_used_by <> v_user_id then raise exception 'This player invitation was already used by another account'; end if;\n    if v_invite_expires_at <= now() and v_invite_used_by is null then raise exception 'This player invitation has expired'; end if;\n    update public.drt_room_invites set used_by = coalesce(used_by, v_user_id) where id = v_invite_id;\n  else\n    select exists (\n      select 1 from public.drt_rooms r\n      where r.id = p_room_id and r.ended_at is null\n        and r.invite_hash = extensions.digest(convert_to(p_invite_token, 'UTF8'), 'sha256')\n    ) into v_valid_legacy;\n    if not v_valid_legacy then raise exception 'Room invite is invalid or the room has ended'; end if;\n  end if;\n\n  if exists (\n    select 1 from public.drt_room_members m\n    where m.room_id = p_room_id and m.user_id = v_user_id and m.role = 'gm'\n  ) then raise exception 'The room owner cannot join as a player'; end if;\n  insert into public.drt_room_members (room_id, user_id, role, display_name, approval_status)\n    values (p_room_id, v_user_id, 'player', trim(p_display_name), 'pending')\n  on conflict (room_id, user_id) do update set\n    display_name = excluded.display_name,\n    approval_status = case\n      when public.drt_room_members.approval_status = 'approved' then 'approved'\n      else 'pending'\n    end\n  returning id into v_member_id;\n  return v_member_id;\nend;\n$$;\n\ncreate or replace function public.drt_create_player_invite(\n  p_room_id uuid,\n  p_invite_token text,\n  p_expires_in_seconds integer default 86400\n)\nreturns uuid\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_id uuid;\nbegin\n  if not public.drt_is_room_gm(p_room_id) then raise exception 'Only the GM can create player invitations'; end if;\n  if exists (select 1 from public.drt_rooms r where r.id = p_room_id and r.ended_at is not null) then raise exception 'The session has ended'; end if;\n  if p_invite_token is null or char_length(p_invite_token) not between 32 and 256 then raise exception 'Invalid player invitation token'; end if;\n  if p_expires_in_seconds is null or p_expires_in_seconds not between 60 and 604800 then raise exception 'Player invitation expiry must be between 1 minute and 7 days'; end if;\n  insert into public.drt_room_invites (room_id, token_hash, created_by, expires_at)\n    values (p_room_id, extensions.digest(convert_to(p_invite_token, 'UTF8'), 'sha256'), auth.uid(), now() + make_interval(secs => p_expires_in_seconds))\n    returning id into v_id;\n  return v_id;\nend;\n$$;\n\ncreate or replace function public.drt_revoke_player_invite(p_room_id uuid, p_invite_token text)\nreturns boolean\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_updated integer;\nbegin\n  if not public.drt_is_room_gm(p_room_id) then raise exception 'Only the GM can revoke player invitations'; end if;\n  update public.drt_room_invites set revoked_at = coalesce(revoked_at, now())\n    where room_id = p_room_id and token_hash = extensions.digest(convert_to(p_invite_token, 'UTF8'), 'sha256') and revoked_at is null;\n  get diagnostics v_updated = row_count;\n  return v_updated = 1;\nend;\n$$;\n\ncreate or replace function public.drt_resume_room(p_room_id uuid)\nreturns boolean\nlanguage plpgsql\nstable\nsecurity definer\nset search_path = ''\nas $$\nbegin\n  return public.drt_is_room_gm(p_room_id)\n    and exists (select 1 from public.drt_rooms r where r.id = p_room_id and r.owner_id = auth.uid() and r.ended_at is null);\nend;\n$$;\n\ncreate or replace function public.drt_approve_room_member(p_room_id uuid, p_user_id uuid)\nreturns boolean\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_updated integer;\nbegin\n  if not public.drt_is_room_gm(p_room_id) then raise exception 'Only the GM can approve room members'; end if;\n  if exists (select 1 from public.drt_rooms r where r.id = p_room_id and r.ended_at is not null) then\n    raise exception 'The session has ended';\n  end if;\n  update public.drt_room_members set approval_status = 'approved'\n    where room_id = p_room_id and user_id = p_user_id and role = 'player' and approval_status = 'pending';\n  get diagnostics v_updated = row_count;\n  return v_updated = 1 or exists (\n    select 1 from public.drt_room_members m\n    where m.room_id = p_room_id and m.user_id = p_user_id and m.role = 'player' and m.approval_status = 'approved'\n  );\nend;\n$$;\n\ncreate or replace function public.drt_reject_room_member(p_room_id uuid, p_user_id uuid)\nreturns boolean\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_updated integer;\nbegin\n  if not public.drt_is_room_gm(p_room_id) then raise exception 'Only the GM can reject room members'; end if;\n  update public.drt_room_members set approval_status = 'rejected'\n    where room_id = p_room_id and user_id = p_user_id and role = 'player' and approval_status = 'pending';\n  get diagnostics v_updated = row_count;\n  return v_updated = 1;\nend;\n$$;\n\n-- Remove previous draft signatures before installing the authoritative online-session RPCs.\ndrop function if exists public.drt_write_event(uuid, uuid, text, jsonb);\ndrop function if exists public.drt_write_event(uuid, uuid, text, jsonb, text);\ndrop function if exists public.drt_write_event(uuid, uuid, text, jsonb, text, uuid);\n\ncreate or replace function public.drt_write_event(\n  p_room_id uuid,\n  p_event_id uuid,\n  p_event_type text,\n  p_payload jsonb,\n  p_visibility text default 'public',\n  p_recipient_user_id uuid default null\n)\nreturns boolean\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_inserted integer;\nbegin\n  if not public.drt_is_room_gm(p_room_id) then raise exception 'Only the GM can persist authoritative room events'; end if;\n  if p_event_id is null then raise exception 'Event ID required'; end if;\n  if p_event_type is null or char_length(p_event_type) not between 1 and 80 then raise exception 'Invalid event type'; end if;\n  if p_visibility is null or p_visibility not in ('public', 'private', 'gm') then raise exception 'Invalid event visibility'; end if;\n  if p_visibility = 'private' then\n    if p_recipient_user_id is null or not exists (\n      select 1 from public.drt_room_members m\n      where m.room_id = p_room_id and m.user_id = p_recipient_user_id and m.role = 'player' and m.approval_status = 'approved'\n    ) then raise exception 'A private event requires an approved player recipient in this room'; end if;\n  elsif p_recipient_user_id is not null then\n    raise exception 'A recipient is only valid for private events';\n  end if;\n  if p_payload is null or octet_length(p_payload::text) > 65536 then raise exception 'Event payload is missing or too large'; end if;\n  insert into public.drt_room_events (room_id, event_id, actor_user_id, event_type, visibility, recipient_user_id, payload)\n    values (p_room_id, p_event_id, auth.uid(), p_event_type, p_visibility, p_recipient_user_id, p_payload)\n    on conflict (room_id, event_id) do nothing;\n  get diagnostics v_inserted = row_count;\n  if v_inserted = 1 and p_visibility <> 'gm' then\n    perform realtime.send(\n      payload => jsonb_build_object(\n        'sender_user_id', auth.uid(),\n        'recipient_user_id', p_recipient_user_id,\n        'message_id', p_event_id::text,\n        'message_type', p_event_type,\n        'payload', p_payload\n      ),\n      event => 'gm_message',\n      topic => case when p_visibility = 'private'\n        then 'drt:' || p_room_id::text || ':player:' || p_recipient_user_id::text\n        else 'drt:' || p_room_id::text || ':events'\n      end,\n      private => true\n    );\n  end if;\n  return v_inserted = 1;\nend;\n$$;\n\ncreate or replace function public.drt_send_player_message(\n  p_room_id uuid,\n  p_message_id text,\n  p_message_type text,\n  p_payload jsonb\n)\nreturns boolean\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_user_id uuid := auth.uid();\n  v_existing public.drt_room_inbox%rowtype;\n  v_inserted integer := 0;\n  v_sender_pending integer;\n  v_room_pending integer;\nbegin\n  if v_user_id is null or not public.drt_is_room_participant(p_room_id) or public.drt_is_room_gm(p_room_id) then\n    raise exception 'Only a room player can send player messages';\n  end if;\n  if exists (select 1 from public.drt_rooms r where r.id = p_room_id and r.ended_at is not null) then\n    raise exception 'The session has ended';\n  end if;\n  if p_message_id is null or char_length(p_message_id) not between 1 and 100 then raise exception 'Invalid message ID'; end if;\n  if p_message_type is null or p_message_type not in (\n    'session.join', 'session.resume', 'dice.pool.request', 'template.dice-set.request', 'campaign.return.request', 'dice.field.roll',\n    'character.profile.challenge.request', 'character.profile.propose',\n    'rest.profile.sync', 'rest.for-others.targets.request', 'rest.request',\n    'rest.commit.ack', 'rest.for-others.commit.ack'\n  ) then raise exception 'Player message type is not allowed'; end if;\n  if not public.drt_is_room_member(p_room_id) and p_message_type not in ('session.join', 'session.resume') then\n    raise exception 'This player is pending GM approval and may only request admission';\n  end if;\n  if p_payload is null or octet_length(p_payload::text) > 65536\n    or coalesce(p_payload->>'version', '') <> '1'\n    or coalesce(p_payload->>'iv', '') !~ '^[A-Za-z0-9_-]{16,24}$'\n    -- PostgreSQL's regex engine limits bounded repetition counts. Keep the\n    -- minimum-length check separate; the JSON byte limit above is the upper bound.\n    or char_length(coalesce(p_payload->>'ciphertext', '')) < 20\n    or coalesce(p_payload->>'ciphertext', '') ~ '[^A-Za-z0-9_-]' then\n    raise exception 'Player message must contain a bounded encrypted payload';\n  end if;\n\n  select * into v_existing from public.drt_room_inbox i\n    where i.room_id = p_room_id and i.message_id = p_message_id for update;\n  if found then\n    if v_existing.sender_user_id <> v_user_id or v_existing.message_type <> p_message_type or v_existing.payload <> p_payload then\n      raise exception 'Message ID was already used for a different player request';\n    end if;\n    if v_existing.acknowledged_at is not null then return true; end if;\n  else\n    select count(*) into v_sender_pending from public.drt_room_inbox i\n      where i.room_id = p_room_id and i.sender_user_id = v_user_id and i.acknowledged_at is null;\n    if v_sender_pending >= 200 then raise exception 'This player has too many pending requests. Wait for the GM to reconnect.'; end if;\n    select count(*) into v_room_pending from public.drt_room_inbox i\n      where i.room_id = p_room_id and i.acknowledged_at is null;\n    if v_room_pending >= 5000 then raise exception 'The room request inbox is full. The GM must reconnect and process pending requests.'; end if;\n    insert into public.drt_room_inbox (room_id, message_id, sender_user_id, message_type, payload)\n      values (p_room_id, p_message_id, v_user_id, p_message_type, p_payload);\n  end if;\n\n  -- Broadcast is a wake-up only. The encrypted row above remains until the GM\n  -- acknowledges a correlated response, and can be replayed after host restart.\n  perform realtime.send(\n    payload => jsonb_build_object(\n      'sender_user_id', v_user_id,\n      'message_id', p_message_id,\n      'message_type', p_message_type,\n      'payload', p_payload\n    ),\n    event => 'player_message',\n    topic => 'drt:' || p_room_id::text || ':requests',\n    private => true\n  );\n  return true;\nend;\n$$;\n\ncreate or replace function public.drt_list_pending_player_messages(\n  p_room_id uuid,\n  p_after_created_at timestamptz default null,\n  p_after_message_id text default null,\n  p_limit integer default 100\n)\nreturns table (\n  message_id text,\n  sender_user_id uuid,\n  message_type text,\n  payload jsonb,\n  created_at timestamptz\n)\nlanguage plpgsql\nstable\nsecurity definer\nset search_path = ''\nas $$\nbegin\n  if not public.drt_is_room_gm(p_room_id) then raise exception 'Only the GM can read pending player messages'; end if;\n  if (p_after_created_at is null) <> (p_after_message_id is null) then raise exception 'Both inbox cursor values must be supplied together'; end if;\n  if p_limit is null or p_limit not between 1 and 200 then raise exception 'Inbox page size must be between 1 and 200'; end if;\n  return query\n    select i.message_id, i.sender_user_id, i.message_type, i.payload, i.created_at\n    from public.drt_room_inbox i\n    where i.room_id = p_room_id and i.acknowledged_at is null\n      and (p_after_created_at is null or (i.created_at, i.message_id) > (p_after_created_at, p_after_message_id))\n    order by i.created_at asc, i.message_id asc\n    limit p_limit;\nend;\n$$;\n\ncreate or replace function public.drt_ack_player_message(\n  p_room_id uuid,\n  p_message_id text,\n  p_sender_user_id uuid\n)\nreturns boolean\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_updated integer;\nbegin\n  if not public.drt_is_room_gm(p_room_id) then raise exception 'Only the GM can acknowledge player messages'; end if;\n  if p_message_id is null or char_length(p_message_id) not between 1 and 100 or p_sender_user_id is null then\n    raise exception 'Invalid player message acknowledgement';\n  end if;\n  update public.drt_room_inbox set acknowledged_at = coalesce(acknowledged_at, now())\n    where room_id = p_room_id and message_id = p_message_id and sender_user_id = p_sender_user_id;\n  get diagnostics v_updated = row_count;\n  if v_updated = 1 then\n    -- Retain a short acknowledgement window for idempotent retries, then prune\n    -- old completed inbox rows. Unacknowledged rows are never pruned here.\n    delete from public.drt_room_inbox\n      where room_id = p_room_id and acknowledged_at < now() - interval '30 days';\n    return true;\n  end if;\n  return exists (\n    select 1 from public.drt_room_inbox i\n      where i.room_id = p_room_id and i.message_id = p_message_id\n        and i.sender_user_id = p_sender_user_id and i.acknowledged_at is not null\n  );\nend;\n$$;\n\ncreate or replace function public.drt_send_gm_message(\n  p_room_id uuid,\n  p_recipient_user_id uuid,\n  p_message_id text,\n  p_message_type text,\n  p_payload jsonb\n)\nreturns boolean\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\nbegin\n  if not public.drt_is_room_gm(p_room_id) then raise exception 'Only the GM can send room responses'; end if;\n  if exists (select 1 from public.drt_rooms r where r.id = p_room_id and r.ended_at is not null) then\n    raise exception 'The session has ended';\n  end if;\n  if p_recipient_user_id is null or not exists (\n    select 1 from public.drt_room_members m\n    where m.room_id = p_room_id and m.user_id = p_recipient_user_id and m.role = 'player'\n  ) then raise exception 'The message recipient is not a player in this room'; end if;\n  if p_message_id is null or char_length(p_message_id) not between 1 and 100 then raise exception 'Invalid message ID'; end if;\n  if p_message_type is null or char_length(p_message_type) not between 1 and 80 then raise exception 'Invalid GM message type'; end if;\n  if p_payload is null or octet_length(p_payload::text) > 65536 then raise exception 'GM message is missing or too large'; end if;\n  perform realtime.send(\n    payload => jsonb_build_object(\n      'sender_user_id', auth.uid(),\n      'recipient_user_id', p_recipient_user_id,\n      'message_id', p_message_id,\n      'message_type', p_message_type,\n      'payload', p_payload\n    ),\n    event => 'gm_message',\n    topic => 'drt:' || p_room_id::text || ':player:' || p_recipient_user_id::text,\n    private => true\n  );\n  return true;\nend;\n$$;\n\ncreate or replace function public.drt_end_room(p_room_id uuid)\nreturns boolean\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\ndeclare\n  v_updated integer;\nbegin\n  if not public.drt_is_room_gm(p_room_id) then raise exception 'Only the GM can end this room'; end if;\n  update public.drt_rooms set ended_at = coalesce(ended_at, now()), updated_at = now()\n    where id = p_room_id and owner_id = auth.uid();\n  get diagnostics v_updated = row_count;\n  if v_updated = 1 then\n    delete from public.drt_room_inbox where room_id = p_room_id;\n  end if;\n  return v_updated = 1;\nend;\n$$;\n\ncreate or replace function public.drt_health_check()\nreturns jsonb\nlanguage sql\nstable\nsecurity invoker\nset search_path = ''\nas $$\n  select jsonb_build_object('schema_version', 6, 'status', 'ready');\n$$;\n\nalter table public.drt_rooms enable row level security;\nalter table public.drt_room_members enable row level security;\nalter table public.drt_room_events enable row level security;\nalter table public.drt_room_invites enable row level security;\nalter table public.drt_room_inbox enable row level security;\n\n-- Members can inspect only rooms they have joined.\ndrop policy if exists drt_rooms_member_select on public.drt_rooms;\ncreate policy drt_rooms_member_select on public.drt_rooms\n  for select to authenticated using (public.drt_is_room_member(id));\n\ndrop policy if exists drt_members_member_select on public.drt_room_members;\ncreate policy drt_members_member_select on public.drt_room_members\n  for select to authenticated using (public.drt_is_room_member(room_id));\n\ndrop policy if exists drt_events_member_select on public.drt_room_events;\ncreate policy drt_events_member_select on public.drt_room_events\n  for select to authenticated\n  using (\n    public.drt_is_room_gm(room_id)\n    or (visibility = 'public' and public.drt_is_room_member(room_id))\n    or (visibility = 'private' and recipient_user_id = (select auth.uid()) and public.drt_is_room_member(room_id))\n  );\n\nrevoke all on public.drt_rooms, public.drt_room_members, public.drt_room_events, public.drt_room_invites, public.drt_room_inbox from anon, authenticated;\ngrant select on public.drt_rooms, public.drt_room_members, public.drt_room_events to authenticated;\nrevoke all on function public.drt_is_room_participant(uuid) from public, anon;\nrevoke all on function public.drt_is_room_member(uuid) from public, anon;\nrevoke all on function public.drt_is_room_gm(uuid) from public, anon;\nrevoke all on function public.drt_create_room(uuid, text, text) from public, anon;\nrevoke all on function public.drt_join_room(uuid, text, text) from public, anon;\nrevoke all on function public.drt_create_player_invite(uuid, text, integer) from public, anon;\nrevoke all on function public.drt_revoke_player_invite(uuid, text) from public, anon;\nrevoke all on function public.drt_resume_room(uuid) from public, anon;\nrevoke all on function public.drt_approve_room_member(uuid, uuid) from public, anon;\nrevoke all on function public.drt_reject_room_member(uuid, uuid) from public, anon;\nrevoke all on function public.drt_write_event(uuid, uuid, text, jsonb, text, uuid) from public, anon;\nrevoke all on function public.drt_send_player_message(uuid, text, text, jsonb) from public, anon;\nrevoke all on function public.drt_list_pending_player_messages(uuid, timestamptz, text, integer) from public, anon;\nrevoke all on function public.drt_ack_player_message(uuid, text, uuid) from public, anon;\nrevoke all on function public.drt_send_gm_message(uuid, uuid, text, text, jsonb) from public, anon;\nrevoke all on function public.drt_end_room(uuid) from public, anon;\nrevoke all on function public.drt_health_check() from public;\n\ngrant execute on function public.drt_is_room_participant(uuid) to authenticated;\ngrant execute on function public.drt_is_room_member(uuid) to authenticated;\ngrant execute on function public.drt_is_room_gm(uuid) to authenticated;\ngrant execute on function public.drt_create_room(uuid, text, text) to authenticated;\ngrant execute on function public.drt_join_room(uuid, text, text) to authenticated;\ngrant execute on function public.drt_create_player_invite(uuid, text, integer) to authenticated;\ngrant execute on function public.drt_revoke_player_invite(uuid, text) to authenticated;\ngrant execute on function public.drt_resume_room(uuid) to authenticated;\ngrant execute on function public.drt_approve_room_member(uuid, uuid) to authenticated;\ngrant execute on function public.drt_reject_room_member(uuid, uuid) to authenticated;\ngrant execute on function public.drt_write_event(uuid, uuid, text, jsonb, text, uuid) to authenticated;\ngrant execute on function public.drt_send_player_message(uuid, text, text, jsonb) to authenticated;\ngrant execute on function public.drt_list_pending_player_messages(uuid, timestamptz, text, integer) to authenticated;\ngrant execute on function public.drt_ack_player_message(uuid, text, uuid) to authenticated;\ngrant execute on function public.drt_send_gm_message(uuid, uuid, text, text, jsonb) to authenticated;\ngrant execute on function public.drt_end_room(uuid) to authenticated;\ngrant execute on function public.drt_health_check() to anon, authenticated;\n\n-- Realtime private channels. In the Supabase dashboard, disable public access\n-- for Realtime channels after applying these policies.\ndrop policy if exists drt_realtime_member_receive on realtime.messages;\ncreate policy drt_realtime_member_receive on realtime.messages\n  for select to authenticated\n  using (\n    realtime.messages.extension = 'broadcast'\n    and (\n      (realtime.topic() ~ '^drt:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:events$'\n        and public.drt_is_room_member(split_part(realtime.topic(), ':', 2)::uuid))\n      or\n      (realtime.topic() ~ '^drt:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:requests$'\n        and public.drt_is_room_gm(split_part(realtime.topic(), ':', 2)::uuid))\n      or\n      (realtime.topic() ~ '^drt:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:player:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'\n        and nullif(split_part(realtime.topic(), ':', 4), '')::uuid = (select auth.uid())\n        and public.drt_is_room_participant(split_part(realtime.topic(), ':', 2)::uuid))\n    )\n  );\n\ndrop policy if exists drt_realtime_role_publish on realtime.messages;\ncreate policy drt_realtime_role_publish on realtime.messages\n  for insert to authenticated\n  with check (\n    realtime.messages.extension = 'broadcast'\n    and (\n      (realtime.topic() ~ '^drt:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:requests$'\n        and public.drt_is_room_participant(split_part(realtime.topic(), ':', 2)::uuid)\n        and not public.drt_is_room_gm(split_part(realtime.topic(), ':', 2)::uuid))\n      or\n      (realtime.topic() ~ '^drt:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}:events$'\n        and public.drt_is_room_gm(split_part(realtime.topic(), ':', 2)::uuid))\n    )\n  );\n";

// src/cloud/roomPayloadCrypto.ts
function isRecord19(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function base64UrlDecode(value) {
  if (!/^[A-Za-z0-9_-]{1,131072}$/.test(value)) throw new Error("Invalid encoded encrypted room payload.");
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function decodeRoomSecret(roomSecret) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(roomSecret)) throw new Error("Invalid room encryption secret.");
  const normalized = roomSecret.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (bytes.byteLength !== 32) throw new Error("Invalid room encryption secret.");
  return bytes;
}
function validateRoomId(roomId) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(roomId)) {
    throw new Error("Invalid room ID for encrypted payload.");
  }
}
async function deriveRoomKey(roomSecret, roomId, usage) {
  validateRoomId(roomId);
  const material = await globalThis.crypto.subtle.importKey("raw", decodeRoomSecret(roomSecret), "HKDF", false, ["deriveKey"]);
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(roomId),
      info: new TextEncoder().encode("dice-roll-together-room-message-v1")
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usage
  );
}
async function encryptRoomPayload(roomSecret, roomId, value) {
  const key = await deriveRoomKey(roomSecret, roomId, ["encrypt"]);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  if (plaintext.byteLength > 60 * 1024) throw new Error("Encrypted room payload exceeds the 60 KiB plaintext limit.");
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(roomId) },
    key,
    plaintext
  );
  return { version: 1, iv: base64UrlEncode(iv), ciphertext: base64UrlEncode(new Uint8Array(ciphertext)) };
}
async function decryptRoomPayload(roomSecret, roomId, value) {
  if (!isRecord19(value) || value.version !== 1 || typeof value.iv !== "string" || typeof value.ciphertext !== "string") {
    throw new Error("Invalid encrypted room payload.");
  }
  const iv = base64UrlDecode(value.iv);
  if (iv.byteLength !== 12) throw new Error("Invalid encrypted room payload IV.");
  const ciphertext = base64UrlDecode(value.ciphertext);
  if (ciphertext.byteLength < 16 || ciphertext.byteLength > 64 * 1024) throw new Error("Invalid encrypted room payload size.");
  const key = await deriveRoomKey(roomSecret, roomId, ["decrypt"]);
  const plaintext = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(roomId) },
    key,
    ciphertext
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

// src/cloud/supabaseRoomTransport.ts
function isRecord20(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function base64UrlEncode2(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function base64UrlDecode2(value) {
  if (!/^[A-Za-z0-9_-]{20,512}$/.test(value)) throw new Error("Invalid encoded room credential.");
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function randomToken(bytes = 32) {
  const value = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(value);
  return base64UrlEncode2(value);
}
function parseProjectUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The Supabase project URL is invalid.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new Error("Supabase connections require HTTPS. HTTP is allowed only for local development.");
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" && url.pathname !== "") {
    throw new Error("Use the Supabase project origin only.");
  }
  url.pathname = "";
  return url;
}
function extractUserId(value) {
  if (isRecord20(value) && isRecord20(value.user) && typeof value.user.id === "string") return value.user.id;
  if (isRecord20(value) && typeof value.id === "string") return value.id;
  throw new Error("Supabase Auth did not return a user ID.");
}
function isUuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function responseError(text) {
  try {
    const value = JSON.parse(text);
    for (const key of ["message", "msg", "error_description", "error"]) if (typeof value[key] === "string") return String(value[key]).slice(0, 240);
  } catch {
  }
  return text.replace(/[\r\n\t]+/g, " ").slice(0, 180);
}
var SupabaseByosClient = class {
  config;
  base;
  storage;
  fetcher;
  session = null;
  constructor(config, storage, fetcher = globalThis.fetch.bind(globalThis)) {
    this.base = parseProjectUrl(config.projectUrl);
    const key = config.publishableKey.trim();
    if (key.length < 20 || key.length > 4096 || /\s/.test(key) || key.startsWith("sb_secret_")) {
      throw new Error("Use a Supabase publishable key or legacy anon key. Secret keys cannot be shipped in this plugin.");
    }
    this.config = { projectUrl: this.base.origin, publishableKey: key };
    this.storage = storage;
    this.fetcher = fetcher;
  }
  get userId() {
    if (!this.session) throw new Error("Supabase sign-in is required.");
    return this.session.userId;
  }
  get currentSession() {
    return this.session ? { ...this.session } : null;
  }
  async ensureAnonymousSession() {
    if (this.session && this.session.expiresAt > Date.now() + 6e4) return { ...this.session };
    if (!this.session) this.session = await this.storage.load(this.config.projectUrl);
    if (this.session && this.session.expiresAt > Date.now() + 6e4) return { ...this.session };
    if (this.session?.refreshToken) {
      try {
        const refreshed = await this.authRequest("/token?grant_type=refresh_token", { refresh_token: this.session.refreshToken });
        this.session = this.toSession(refreshed);
        await this.storage.save(this.config.projectUrl, this.session);
        return { ...this.session };
      } catch {
        await this.storage.clear(this.config.projectUrl);
        this.session = null;
      }
    }
    const signed = await this.authRequest("/signup", { data: {} });
    this.session = this.toSession(signed);
    await this.storage.save(this.config.projectUrl, this.session);
    return { ...this.session };
  }
  async refreshSession() {
    if (!this.session?.refreshToken) return this.ensureAnonymousSession();
    const refreshed = await this.authRequest("/token?grant_type=refresh_token", { refresh_token: this.session.refreshToken });
    this.session = this.toSession(refreshed);
    await this.storage.save(this.config.projectUrl, this.session);
    return { ...this.session };
  }
  async createRoom(displayName, sessionCode) {
    const session = await this.ensureAnonymousSession();
    const roomId = globalThis.crypto.randomUUID();
    const legacyRoomToken = randomToken(32);
    const roomSecret = randomToken(32);
    await this.rpc("drt_create_room", {
      p_room_id: roomId,
      p_invite_token: legacyRoomToken,
      p_display_name: displayName
    });
    const base = {
      version: 1,
      provider: "supabase",
      projectUrl: this.config.projectUrl,
      publishableKey: this.config.publishableKey,
      roomId,
      inviteToken: legacyRoomToken,
      roomSecret,
      sessionCode,
      gmUserId: session.userId,
      createdAt: Date.now()
    };
    return this.createPlayerInvite(base, 24 * 60 * 60);
  }
  async createPlayerInvite(baseInvite, expiresInSeconds = 24 * 60 * 60) {
    if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 60 || expiresInSeconds > 7 * 24 * 60 * 60) {
      throw new Error("Player invitations must expire between 1 minute and 7 days.");
    }
    const inviteToken = randomToken(32);
    await this.rpc("drt_create_player_invite", {
      p_room_id: baseInvite.roomId,
      p_invite_token: inviteToken,
      p_expires_in_seconds: expiresInSeconds
    });
    const createdAt = Date.now();
    return { ...baseInvite, inviteToken, createdAt, expiresAt: createdAt + expiresInSeconds * 1e3 };
  }
  async revokePlayerInvite(invite) {
    const result = await this.rpc("drt_revoke_player_invite", {
      p_room_id: invite.roomId,
      p_invite_token: invite.inviteToken
    });
    return result === true;
  }
  async assertRoomCanResume(invite) {
    const result = await this.rpc("drt_resume_room", { p_room_id: invite.roomId });
    return result === true;
  }
  async joinRoom(invite, displayName) {
    await this.ensureAnonymousSession();
    await this.rpc("drt_join_room", {
      p_room_id: invite.roomId,
      p_invite_token: invite.inviteToken,
      p_display_name: displayName
    });
  }
  async approveRoomMember(invite, userId) {
    const result = await this.rpc("drt_approve_room_member", { p_room_id: invite.roomId, p_user_id: userId });
    return result === true;
  }
  async rejectRoomMember(invite, userId) {
    const result = await this.rpc("drt_reject_room_member", { p_room_id: invite.roomId, p_user_id: userId });
    return result === true;
  }
  async sendPlayerMessage(invite, messageId, messageType, payload) {
    await this.rpc("drt_send_player_message", {
      p_room_id: invite.roomId,
      p_message_id: messageId,
      p_message_type: messageType,
      p_payload: payload
    });
  }
  async listPendingPlayerMessages(invite, cursor = null, limit = 100) {
    const rows = await this.rpc("drt_list_pending_player_messages", {
      p_room_id: invite.roomId,
      p_after_created_at: cursor?.createdAt ?? null,
      p_after_message_id: cursor?.messageId ?? null,
      p_limit: Math.max(1, Math.min(200, Math.floor(limit)))
    });
    if (!Array.isArray(rows) || rows.some((row) => !isRecord20(row) || typeof row.message_id !== "string" || row.message_id.length < 1 || row.message_id.length > 100 || !isUuid(row.sender_user_id) || typeof row.message_type !== "string" || !PLAYER_MESSAGE_TYPES.has(row.message_type) || typeof row.created_at !== "string" || !isRecord20(row.payload) || row.payload.version !== 1 || typeof row.payload.iv !== "string" || typeof row.payload.ciphertext !== "string")) {
      throw new Error("Supabase returned an invalid pending player-message page.");
    }
    return rows;
  }
  async acknowledgePlayerMessage(invite, senderUserId, messageId) {
    if (!isUuid(senderUserId) || typeof messageId !== "string" || messageId.length < 1 || messageId.length > 100) return false;
    return await this.rpc("drt_ack_player_message", {
      p_room_id: invite.roomId,
      p_message_id: messageId,
      p_sender_user_id: senderUserId
    }) === true;
  }
  async sendGmMessage(invite, recipientUserId, messageId, messageType, payload) {
    await this.rpc("drt_send_gm_message", {
      p_room_id: invite.roomId,
      p_recipient_user_id: recipientUserId,
      p_message_id: messageId,
      p_message_type: messageType,
      p_payload: payload
    });
  }
  async writeRoomEvent(invite, entry) {
    await this.rpc("drt_write_event", {
      p_room_id: invite.roomId,
      p_event_id: entry.eventId,
      p_event_type: entry.eventType,
      p_payload: entry.payload,
      p_visibility: entry.visibility,
      p_recipient_user_id: entry.recipientUserId
    });
  }
  async listRoomEventsPage(invite, cursor = null, pageSize = 200) {
    await this.ensureAnonymousSession();
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200) throw new Error("History page size must be between 1 and 200.");
    const offset = cursor === null ? 0 : Number(cursor);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1e6) throw new Error("The session history cursor is invalid.");
    const url = new URL("/rest/v1/drt_room_events", this.base);
    url.searchParams.set("select", "event_id,event_type,visibility,recipient_user_id,payload,created_at");
    url.searchParams.set("room_id", `eq.${invite.roomId}`);
    url.searchParams.set("order", "created_at.asc,event_id.asc");
    url.searchParams.set("limit", String(pageSize));
    url.searchParams.set("offset", String(offset));
    const response = await this.fetcher(url, { headers: this.headers(), cache: "no-store" });
    const body = await response.text();
    if (!response.ok) throw new Error(`Could not load saved session history (${response.status}). ${responseError(body)}`);
    const rows = JSON.parse(body);
    if (!Array.isArray(rows) || rows.some((row) => !isRecord20(row) || typeof row.event_id !== "string" || typeof row.event_type !== "string")) {
      throw new Error("Supabase returned an invalid session history response.");
    }
    const events = [];
    for (const row of rows) {
      try {
        events.push({ eventId: row.event_id, eventType: row.event_type, payload: await decryptRoomPayload(invite.roomSecret, invite.roomId, row.payload), visibility: row.visibility, createdAt: row.created_at });
      } catch {
        events.push({ eventId: row.event_id, eventType: "unreadable", payload: null, visibility: row.visibility, createdAt: row.created_at });
      }
    }
    return { events, nextCursor: rows.length === pageSize ? String(offset + rows.length) : null };
  }
  async listRoomEvents(invite, limit = 5e3) {
    const maximum = Math.max(1, Math.min(1e4, Math.floor(limit)));
    const all = [];
    let cursor = null;
    do {
      const page = await this.listRoomEventsPage(invite, cursor, Math.min(200, maximum - all.length));
      all.push(...page.events);
      cursor = page.nextCursor;
    } while (cursor !== null && all.length < maximum);
    return all;
  }
  async endRoom(invite) {
    await this.rpc("drt_end_room", { p_room_id: invite.roomId });
  }
  async rpc(name, args) {
    const session = await this.ensureAnonymousSession();
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(name)) throw new Error("Invalid Supabase RPC name.");
    const response = await this.fetcher(new URL(`/rest/v1/rpc/${name}`, this.base), {
      method: "POST",
      headers: { ...this.headers(), "content-type": "application/json" },
      body: JSON.stringify(args),
      cache: "no-store"
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`Supabase operation ${name} failed (${response.status}). ${responseError(body)}`);
    if (!body) return void 0;
    try {
      return JSON.parse(body);
    } catch {
      return body;
    }
  }
  createRealtimeConnection(webSocketFactory) {
    if (!this.session) throw new Error("Sign in before opening Supabase Realtime.");
    return new SupabaseRealtimeConnection(this.config, this.session.accessToken, webSocketFactory);
  }
  headers() {
    if (!this.session) throw new Error("Supabase sign-in is required.");
    return { apikey: this.config.publishableKey, Authorization: `Bearer ${this.session.accessToken}`, Accept: "application/json" };
  }
  async authRequest(path, payload) {
    const response = await this.fetcher(new URL(`/auth/v1${path}`, this.base), {
      method: "POST",
      headers: { apikey: this.config.publishableKey, "content-type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store"
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Supabase Auth failed (${response.status}). ${responseError(text)}`);
    const data = JSON.parse(text);
    if (!isRecord20(data) || typeof data.access_token !== "string" || typeof data.refresh_token !== "string") {
      throw new Error("Supabase Auth did not return a usable anonymous session. Enable Anonymous Sign-Ins in Supabase Authentication settings.");
    }
    return data;
  }
  toSession(value) {
    if (!isRecord20(value) || typeof value.access_token !== "string" || typeof value.refresh_token !== "string") throw new Error("Supabase Auth returned an invalid session.");
    const expiresIn = typeof value.expires_in === "number" ? value.expires_in : 3600;
    const userId = extractUserId(value);
    return { accessToken: value.access_token, refreshToken: value.refresh_token, expiresAt: Date.now() + Math.max(60, expiresIn) * 1e3, userId };
  }
};
var SupabaseRealtimeConnection = class {
  config;
  accessToken;
  socketFactory;
  socket = null;
  channels = /* @__PURE__ */ new Map();
  pending = /* @__PURE__ */ new Map();
  counter = 0;
  heartbeat = null;
  connectionState = "disconnected";
  stateHandlers = /* @__PURE__ */ new Set();
  constructor(config, accessToken, socketFactory = (url) => new WebSocket(url)) {
    this.config = config;
    this.accessToken = accessToken;
    this.socketFactory = socketFactory;
  }
  get isConnected() {
    return this.connectionState === "connected" && this.socket?.readyState === WebSocket.OPEN;
  }
  onStateChange(handler) {
    this.stateHandlers.add(handler);
    return () => this.stateHandlers.delete(handler);
  }
  setConnectionState(state) {
    if (this.connectionState === state) return;
    this.connectionState = state;
    for (const handler of this.stateHandlers) {
      try {
        handler(state);
      } catch {
      }
    }
  }
  async connect() {
    if (this.isConnected) return;
    this.setConnectionState("connecting");
    const endpoint = new URL("/realtime/v1/websocket", this.config.projectUrl);
    endpoint.searchParams.set("apikey", this.config.publishableKey);
    endpoint.searchParams.set("vsn", "1.0.0");
    const socket = this.socketFactory(endpoint.toString());
    this.socket = socket;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Supabase Realtime connection timed out.")), 12e3);
      socket.addEventListener("open", () => {
        clearTimeout(timeout);
        this.setConnectionState("connected");
        resolve();
      }, { once: true });
      socket.addEventListener("error", () => {
        clearTimeout(timeout);
        this.setConnectionState("disconnected");
        reject(new Error("Could not connect to Supabase Realtime. Check whether Realtime is enabled for this project."));
      }, { once: true });
      socket.addEventListener("close", () => {
        clearTimeout(timeout);
        this.setConnectionState("disconnected");
        reject(new Error("Supabase Realtime closed before the connection was ready."));
      }, { once: true });
    }).catch((error) => {
      this.setConnectionState("disconnected");
      throw error;
    });
    socket.addEventListener("message", (event) => this.handleMessage(String(event.data)));
    socket.addEventListener("close", () => {
      this.setConnectionState("disconnected");
      this.failAll(new Error("Supabase Realtime connection closed."));
    });
    this.heartbeat = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) this.send({ topic: "phoenix", event: "heartbeat", payload: {}, ref: this.nextRef(), join_ref: null });
    }, 2e4);
  }
  async joinPrivateBroadcast(topic, handler) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new Error("Connect to Supabase Realtime before joining a channel.");
    if (!/^drt:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:(requests|events|player:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(topic)) throw new Error("Invalid private Dice Roll Together topic.");
    const existing = this.channels.get(topic);
    if (existing) {
      existing.handlers.push(handler);
      return;
    }
    const ref = this.nextRef();
    const record = { joinRef: ref, handlers: [handler] };
    this.channels.set(topic, record);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(ref);
        this.channels.delete(topic);
        reject(new Error(`Supabase rejected or timed out joining ${topic.endsWith(":requests") ? "the request" : "the events"} channel.`));
      }, 12e3);
      this.pending.set(ref, { resolve, reject, timer });
      this.send({
        topic: `realtime:${topic}`,
        event: "phx_join",
        payload: {
          config: { broadcast: { ack: true, self: false }, presence: { enabled: false }, postgres_changes: [], private: true },
          access_token: this.accessToken
        },
        ref,
        join_ref: ref
      });
    });
  }
  updateAccessToken(token) {
    this.accessToken = token;
    for (const [topic, channel] of this.channels) {
      this.send({ topic: `realtime:${topic}`, event: "access_token", payload: { access_token: token }, ref: this.nextRef(), join_ref: channel.joinRef });
    }
  }
  close() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.setConnectionState("disconnected");
    for (const [topic, channel] of this.channels) {
      this.send({ topic: `realtime:${topic}`, event: "phx_leave", payload: {}, ref: this.nextRef(), join_ref: channel.joinRef });
    }
    this.channels.clear();
    this.failAll(new Error("Supabase Realtime connection was closed."));
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1e3, "Session closed");
  }
  nextRef() {
    this.counter += 1;
    return String(this.counter);
  }
  send(message) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
  handleMessage(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord20(message) || typeof message.event !== "string") return;
    const ref = typeof message.ref === "string" ? message.ref : null;
    if (message.event === "phx_reply" && ref) {
      const pending = this.pending.get(ref);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(ref);
      const payload = isRecord20(message.payload) ? message.payload : {};
      if (payload.status === "ok") pending.resolve();
      else pending.reject(new Error("Supabase Realtime channel authorization failed. Check the SQL policies and private-channel setting."));
      return;
    }
    if (message.event === "system") {
      const payload = isRecord20(message.payload) ? message.payload : {};
      if (payload.status === "error") this.failAll(new Error(typeof payload.message === "string" ? payload.message : "Supabase Realtime reported a channel error."));
      return;
    }
    if (message.event !== "broadcast" || typeof message.topic !== "string") return;
    const topic = message.topic.replace(/^realtime:/, "");
    const channel = this.channels.get(topic);
    if (!channel) return;
    const outer = isRecord20(message.payload) ? message.payload : {};
    const inner = isRecord20(outer.payload) ? outer.payload : outer;
    for (const handler of channel.handlers) handler(inner);
  }
  failAll(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
};
function encodeSupabaseInvite(invite) {
  return JSON.stringify(invite);
}
function parseSupabaseInvite(value) {
  let source = value.trim();
  if (source.startsWith("obsidian://")) {
    const url = new URL(source);
    source = url.searchParams.get("invite") ?? "";
    try {
      source = new TextDecoder().decode(Uint8Array.from(atob(source.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
    } catch {
    }
  }
  let raw;
  try {
    raw = JSON.parse(source);
  } catch {
    throw new Error("Paste the complete Dice Roll Together Supabase invitation.");
  }
  if (!isRecord20(raw) || raw.version !== 1 || raw.provider !== "supabase" || typeof raw.projectUrl !== "string" || typeof raw.publishableKey !== "string" || !isUuid(raw.roomId) || typeof raw.inviteToken !== "string" || typeof raw.roomSecret !== "string" || !/^[A-F0-9]{8}$/i.test(String(raw.sessionCode)) || !isUuid(raw.gmUserId) || typeof raw.createdAt !== "number" || !Number.isFinite(raw.createdAt) || raw.createdAt <= 0) throw new Error("This is not a valid Supabase session invitation.");
  base64UrlDecode2(raw.inviteToken);
  base64UrlDecode2(raw.roomSecret);
  parseProjectUrl(raw.projectUrl);
  if (raw.publishableKey.startsWith("sb_secret_")) throw new Error("The invitation contains a secret API key and was rejected.");
  if (raw.createdAt > Date.now() + 5 * 6e4) throw new Error("This invitation has an invalid creation time.");
  if (raw.expiresAt !== void 0 && (typeof raw.expiresAt !== "number" || !Number.isFinite(raw.expiresAt))) {
    throw new Error("This invitation has an invalid expiration time.");
  }
  return raw;
}
var PLAYER_MESSAGE_TYPES = /* @__PURE__ */ new Set([
  "session.join",
  "session.resume",
  "dice.pool.request",
  "template.dice-set.request",
  "campaign.return.request",
  "dice.field.roll",
  "character.profile.challenge.request",
  "character.profile.propose",
  "rest.profile.sync",
  "rest.for-others.targets.request",
  "rest.request",
  "rest.commit.ack",
  "rest.for-others.commit.ack"
]);
function isInteractiveRollMessageType(value) {
  return value === "dice.pool.request" || value === "dice.field.roll";
}
var SUPABASE_INBOX_FALLBACK_POLL_MS = 1500;
var SUPABASE_PLAYER_OUTBOX_RETRY_MS = 2e3;
var SupabaseExternalPeer = class {
  closedValue = false;
  messageHandler = null;
  closeHandler = null;
  userId;
  client;
  invite;
  onPlayerId;
  onInboxAckFailed;
  inboxByRequestId = /* @__PURE__ */ new Map();
  joinInboxByRequestId = /* @__PURE__ */ new Map();
  currentJoinInboxId = null;
  constructor(userId, client, invite, onPlayerId, onInboxAckFailed) {
    this.userId = userId;
    this.client = client;
    this.invite = invite;
    this.onPlayerId = onPlayerId;
    this.onInboxAckFailed = onInboxAckFailed;
  }
  get closed() {
    return this.closedValue;
  }
  onMessage(handler) {
    this.messageHandler = handler;
  }
  onClose(handler) {
    this.closeHandler = handler;
  }
  deliver(message, inboxMessageId) {
    if (this.closedValue) return;
    try {
      const decoded = JSON.parse(message);
      if (isRecord20(decoded) && typeof decoded.messageId === "string" && inboxMessageId) {
        this.inboxByRequestId.set(decoded.messageId, inboxMessageId);
        if (decoded.type === "session.join" || decoded.type === "session.resume") this.currentJoinInboxId = inboxMessageId;
      }
    } catch {
    }
    this.messageHandler?.(message);
  }
  sendJson(value) {
    if (this.closedValue) return false;
    const record = isRecord20(value) ? value : null;
    const type = record && typeof record.type === "string" ? record.type : "server.message";
    const messageId = record && typeof record.messageId === "string" ? record.messageId : globalThis.crypto.randomUUID();
    const payload = record && isRecord20(record.payload) ? record.payload : {};
    if (type === "roll.accepted" && payload.visibility !== "gm-only") return true;
    const nestedEntry = isRecord20(payload.entry) ? payload.entry : {};
    const nestedPrepared = isRecord20(payload.prepared) ? payload.prepared : {};
    const requestId = typeof payload.requestId === "string" ? payload.requestId : typeof nestedEntry.requestId === "string" ? nestedEntry.requestId : typeof nestedPrepared.requestId === "string" ? nestedPrepared.requestId : "";
    if (type === "session.pending" && requestId && this.currentJoinInboxId) {
      this.joinInboxByRequestId.set(requestId, this.currentJoinInboxId);
    }
    const isFinalJoinResponse = type === "session.approved" || type === "session.rejected";
    const inboxMessageId = requestId ? this.joinInboxByRequestId.get(requestId) ?? this.inboxByRequestId.get(requestId) ?? null : isFinalJoinResponse ? this.currentJoinInboxId : null;
    const isJoinApproval = type === "session.approved" && requestId !== "" && this.joinInboxByRequestId.has(requestId);
    const isJoinRejection = type === "session.rejected" && (requestId !== "" && this.joinInboxByRequestId.has(requestId) || this.currentJoinInboxId !== null);
    void (async () => {
      if (isJoinApproval) {
        const approved = await this.client.approveRoomMember(this.invite, this.userId);
        if (!approved) throw new Error("The database did not approve this room member.");
        if (typeof payload.playerId === "string") this.onPlayerId(payload.playerId, this.userId);
      } else if (isJoinRejection) {
        await this.client.rejectRoomMember(this.invite, this.userId);
      }
      const encrypted = await encryptRoomPayload(this.invite.roomSecret, this.invite.roomId, value);
      await this.client.sendGmMessage(this.invite, this.userId, messageId, type, encrypted);
      if (inboxMessageId && type !== "session.pending") {
        const acknowledged = await this.client.acknowledgePlayerMessage(this.invite, this.userId, inboxMessageId);
        if (!acknowledged) throw new Error("The Supabase inbox did not acknowledge the delivered player request.");
        for (const [key, id] of this.inboxByRequestId) if (id === inboxMessageId) this.inboxByRequestId.delete(key);
        for (const [key, id] of this.joinInboxByRequestId) if (id === inboxMessageId) this.joinInboxByRequestId.delete(key);
        if (this.currentJoinInboxId === inboxMessageId) this.currentJoinInboxId = null;
      }
    })().catch(() => {
      if (inboxMessageId) this.onInboxAckFailed(inboxMessageId);
      this.close(1011, "Could not deliver the GM response");
    });
    return true;
  }
  close(code = 1e3, reason = "") {
    if (this.closedValue) return;
    if (code !== 1e3) {
      const message = { protocol: 1, type: "transport.close", messageId: globalThis.crypto.randomUUID(), sentAt: Date.now(), payload: { code, reason: reason.slice(0, 120) } };
      void encryptRoomPayload(this.invite.roomSecret, this.invite.roomId, message).then((encrypted) => this.client.sendGmMessage(this.invite, this.userId, message.messageId, message.type, encrypted)).catch(() => void 0);
    }
    this.closedValue = true;
    this.closeHandler?.();
  }
};
var SupabaseRoomHostBridge = class {
  client;
  hostServer;
  onChanged;
  connection = null;
  invite = null;
  peers = /* @__PURE__ */ new Map();
  playerIdToUserId = /* @__PURE__ */ new Map();
  stopping = false;
  authRefreshTimer = null;
  outboxRetryTimer = null;
  outboxStore;
  inviteStore;
  outboxFlush = Promise.resolve();
  inboxPollTimer = null;
  inboxPoll = Promise.resolve();
  receivedInboxIds = /* @__PURE__ */ new Set();
  processingInboxIds = /* @__PURE__ */ new Set();
  playerInvites = /* @__PURE__ */ new Map();
  constructor(client, hostServer, onChanged = () => void 0, outboxStore = null, inviteStore = null) {
    this.client = client;
    this.hostServer = hostServer;
    this.onChanged = onChanged;
    this.outboxStore = outboxStore;
    this.inviteStore = inviteStore;
  }
  getInvitation() {
    return this.invite ? { ...this.invite } : null;
  }
  get isConnected() {
    return this.connection?.isConnected ?? false;
  }
  async start(displayName, sessionCode) {
    if (this.invite) throw new Error("A Supabase online room is already active.");
    await this.client.ensureAnonymousSession();
    const invite = await this.client.createRoom(displayName, sessionCode);
    const connection = this.client.createRealtimeConnection();
    connection.onStateChange?.(() => this.onChanged());
    try {
      await connection.connect();
      await connection.joinPrivateBroadcast(`drt:${invite.roomId}:requests`, (payload) => {
        void this.handlePlayerRequest(payload);
      });
      this.invite = invite;
      this.playerInvites.set(invite.inviteToken, invite);
      this.connection = connection;
      this.stopping = false;
      await this.persistPlayerInvites();
      this.startBackgroundTasks();
      this.onChanged();
      void this.flushPendingOutbox().catch(() => void 0);
      void this.replayPendingPlayerMessages().catch((error) => console.warn("[Dice Roll Together] Could not replay pending Supabase requests:", error));
      return { ...invite };
    } catch (error) {
      connection.close();
      try {
        await this.client.endRoom(invite);
      } catch {
      }
      throw error;
    }
  }
  async resume(invite, freshSessionCode) {
    if (this.invite) throw new Error("A Supabase online room is already active.");
    await this.client.ensureAnonymousSession();
    if (this.client.userId !== invite.gmUserId) throw new Error("The saved online room belongs to a different anonymous GM identity. Unlock the matching local cloud identity.");
    if (!await this.client.assertRoomCanResume(invite)) throw new Error("This Supabase room has ended or the current account is not its GM.");
    const restoredBase = { ...invite, sessionCode: freshSessionCode };
    const restored = await this.client.createPlayerInvite(restoredBase, 24 * 60 * 60);
    const connection = this.client.createRealtimeConnection();
    connection.onStateChange?.(() => this.onChanged());
    await connection.connect();
    try {
      await connection.joinPrivateBroadcast(`drt:${restored.roomId}:requests`, (payload) => {
        void this.handlePlayerRequest(payload);
      });
      this.invite = restored;
      this.connection = connection;
      this.stopping = false;
      const savedInvites = this.inviteStore ? await this.inviteStore.load(restored.roomId) : [];
      const validSaved = savedInvites.filter((item) => item.roomId === restored.roomId && item.gmUserId === restored.gmUserId && item.projectUrl === restored.projectUrl);
      const retained = validSaved.sort((a, b) => b.createdAt - a.createdAt).slice(0, 23);
      const retainedTokens = new Set(retained.map((item) => item.inviteToken));
      for (const oldInvite of validSaved) {
        if (!retainedTokens.has(oldInvite.inviteToken)) {
          try {
            await this.client.revokePlayerInvite(oldInvite);
          } catch {
          }
        }
      }
      this.playerInvites.clear();
      for (const item of retained) this.playerInvites.set(item.inviteToken, item);
      this.playerInvites.set(restored.inviteToken, restored);
      await this.persistPlayerInvites();
      this.startBackgroundTasks();
      this.onChanged();
      await this.flushPendingOutbox();
      await this.replayPendingPlayerMessages();
      return { ...restored };
    } catch (error) {
      connection.close();
      this.invite = null;
      this.connection = null;
      throw error;
    }
  }
  async createPlayerInvitation(expiresInSeconds = 24 * 60 * 60) {
    if (!this.invite || this.stopping) throw new Error("Start an online session before creating a player invitation.");
    if (this.playerInvites.size >= 24) throw new Error("This room already has 24 saved player invitations. Revoke an older invitation before creating another.");
    const invitation = await this.client.createPlayerInvite(this.invite, expiresInSeconds);
    this.playerInvites.set(invitation.inviteToken, invitation);
    try {
      await this.persistPlayerInvites();
    } catch (error) {
      this.playerInvites.delete(invitation.inviteToken);
      try {
        await this.client.revokePlayerInvite(invitation);
      } catch {
      }
      throw error;
    }
    this.onChanged();
    return { ...invitation };
  }
  async revokePlayerInvitation(inviteToken) {
    const invitation = this.playerInvites.get(inviteToken);
    if (!invitation) return false;
    const revoked = await this.client.revokePlayerInvite(invitation);
    if (revoked) {
      this.playerInvites.delete(inviteToken);
      await this.persistPlayerInvites();
    }
    this.onChanged();
    return revoked;
  }
  async flushPendingOutbox() {
    const current = this.invite;
    if (!current || this.stopping || !this.outboxStore) return;
    const operation = this.outboxFlush.then(async () => {
      const pending = this.outboxStore.listSupabaseOutbox(current.roomId).sort((a, b) => a.createdAt - b.createdAt);
      for (const item of pending) {
        try {
          await this.client.writeRoomEvent(current, {
            eventId: item.eventId,
            eventType: item.eventType,
            visibility: item.visibility,
            recipientUserId: item.recipientUserId,
            payload: item.payload
          });
          await this.outboxStore.removeSupabaseOutboxItem(item.roomId, item.eventId);
        } catch (error) {
          await this.outboxStore.recordSupabaseOutboxFailure(item.roomId, item.eventId, error instanceof Error ? error.message : String(error));
          break;
        }
      }
      this.onChanged();
    });
    this.outboxFlush = operation.catch(() => void 0);
    await operation;
  }
  async handleHostEvent(event) {
    const invite = this.invite;
    if (!invite || this.stopping || event.type !== "roll-created" && event.type !== "rest-created") return;
    let eventId;
    let eventType;
    let visibility;
    let recipientUserId = null;
    let entry;
    if (event.type === "roll-created") {
      entry = event.entry;
      eventId = event.entry.eventId;
      eventType = "roll";
      visibility = event.entry.visibility === "gm-only" ? "gm" : event.entry.visibility;
      recipientUserId = visibility === "private" ? this.playerIdToUserId.get(event.entry.playerId) ?? null : null;
      if (visibility === "private" && !recipientUserId) return;
    } else {
      entry = event.entry;
      eventId = event.entry.eventId;
      eventType = "rest";
      visibility = "public";
    }
    const payload = await encryptRoomPayload(invite.roomSecret, invite.roomId, entry);
    if (this.outboxStore) {
      await this.outboxStore.enqueueSupabaseOutbox({ roomId: invite.roomId, eventId, eventType, visibility, recipientUserId, payload, createdAt: Date.now() });
      await this.flushPendingOutbox();
    } else {
      await this.client.writeRoomEvent(invite, { eventId, eventType, visibility, recipientUserId, payload });
    }
  }
  async stop(endRoom = true) {
    if (endRoom && this.invite && this.outboxStore) {
      await this.flushPendingOutbox();
      const remaining = this.outboxStore.listSupabaseOutbox(this.invite.roomId);
      if (remaining.length > 0) throw new Error(`Cannot end the online room yet: ${remaining.length} encrypted event(s) are still waiting to sync. Keep the host active and reconnect to Supabase.`);
    }
    this.stopping = true;
    if (this.authRefreshTimer) clearInterval(this.authRefreshTimer);
    if (this.outboxRetryTimer) clearInterval(this.outboxRetryTimer);
    if (this.inboxPollTimer) clearInterval(this.inboxPollTimer);
    this.authRefreshTimer = null;
    this.outboxRetryTimer = null;
    this.inboxPollTimer = null;
    this.connection?.close();
    this.connection = null;
    for (const peer of this.peers.values()) peer.close(1001, "Online session ended");
    this.peers.clear();
    this.playerIdToUserId.clear();
    const invite = this.invite;
    if (invite && endRoom) {
      await this.client.endRoom(invite);
      await this.inviteStore?.clear(invite.roomId);
    }
    this.invite = null;
    this.playerInvites.clear();
    this.receivedInboxIds.clear();
    this.onChanged();
  }
  async refreshAuth() {
    if (this.stopping || !this.connection) return;
    try {
      const previous = this.client.currentSession?.accessToken;
      const session = await this.client.ensureAnonymousSession();
      if (session.accessToken !== previous) this.connection.updateAccessToken(session.accessToken);
    } catch (error) {
      this.onChanged();
      console.error("[Dice Roll Together] Supabase host authentication refresh failed:", error);
      await this.stop(false);
    }
  }
  async handlePlayerRequest(message, inboxMessageId) {
    const invite = this.invite;
    if (!invite || this.stopping) return;
    const senderUserId = message.sender_user_id;
    const encrypted = message.payload;
    const durableId = typeof message.message_id === "string" ? message.message_id : inboxMessageId;
    if (!isUuid(senderUserId)) return;
    if (durableId && (this.receivedInboxIds.has(durableId) || this.processingInboxIds.has(durableId))) return;
    if (durableId) this.processingInboxIds.add(durableId);
    const discardMalformedInboxItem = async () => {
      if (!durableId) return;
      try {
        await this.client.acknowledgePlayerMessage(invite, senderUserId, durableId);
      } catch (error) {
        console.warn("[Dice Roll Together] Could not acknowledge a malformed Supabase inbox item:", error);
      }
    };
    try {
      if (senderUserId === invite.gmUserId) {
        await discardMalformedInboxItem();
        return;
      }
      let decoded;
      try {
        decoded = await decryptRoomPayload(invite.roomSecret, invite.roomId, encrypted);
      } catch {
        await discardMalformedInboxItem();
        return;
      }
      if (!isRecord20(decoded) || decoded.protocol !== 1 || typeof decoded.type !== "string" || typeof decoded.messageId !== "string" || !isRecord20(decoded.payload)) {
        await discardMalformedInboxItem();
        return;
      }
      if (!PLAYER_MESSAGE_TYPES.has(decoded.type)) {
        await discardMalformedInboxItem();
        return;
      }
      if (typeof message.message_type === "string" && message.message_type !== decoded.type) {
        await discardMalformedInboxItem();
        return;
      }
      if (durableId) {
        this.receivedInboxIds.add(durableId);
        if (this.receivedInboxIds.size > 1e4) {
          const oldest = this.receivedInboxIds.values().next().value;
          if (oldest) this.receivedInboxIds.delete(oldest);
        }
      }
      let peer = this.peers.get(senderUserId);
      if (!peer || peer.closed) {
        peer = new SupabaseExternalPeer(senderUserId, this.client, invite, (playerId, userId) => this.playerIdToUserId.set(playerId, userId), (messageId) => this.receivedInboxIds.delete(messageId));
        this.peers.set(senderUserId, peer);
        this.hostServer.attachExternalPeer(peer, `supabase:${senderUserId}`);
      }
      peer.deliver(JSON.stringify(decoded), durableId ?? void 0);
      this.onChanged();
    } finally {
      if (durableId) this.processingInboxIds.delete(durableId);
    }
  }
  startBackgroundTasks() {
    if (this.authRefreshTimer) clearInterval(this.authRefreshTimer);
    if (this.outboxRetryTimer) clearInterval(this.outboxRetryTimer);
    if (this.inboxPollTimer) clearInterval(this.inboxPollTimer);
    this.authRefreshTimer = setInterval(() => {
      void this.refreshAuth();
    }, 3e4);
    this.outboxRetryTimer = setInterval(() => {
      void this.flushPendingOutbox().catch(() => void 0);
    }, 5e3);
    this.inboxPollTimer = setInterval(() => {
      void this.replayPendingPlayerMessages().catch((error) => console.warn("[Dice Roll Together] Supabase inbox polling failed:", error));
    }, SUPABASE_INBOX_FALLBACK_POLL_MS);
  }
  async persistPlayerInvites() {
    const invite = this.invite;
    if (!invite || !this.inviteStore) return;
    await this.inviteStore.save(invite.roomId, [...this.playerInvites.values()].map((item) => ({ ...item })));
  }
  async replayPendingPlayerMessages() {
    const invite = this.invite;
    if (!invite || this.stopping) return;
    const current = this.inboxPoll.then(async () => {
      let cursor = null;
      let scanned = 0;
      while (scanned < 5e3 && !this.stopping && this.invite?.roomId === invite.roomId) {
        const page = await this.client.listPendingPlayerMessages(invite, cursor, 100);
        if (page.length === 0) break;
        for (const item of page) {
          await this.handlePlayerRequest({
            sender_user_id: item.sender_user_id,
            message_id: item.message_id,
            message_type: item.message_type,
            payload: item.payload
          }, item.message_id);
        }
        scanned += page.length;
        const last = page[page.length - 1];
        cursor = { createdAt: last.created_at, messageId: last.message_id };
        if (page.length < 100) break;
      }
    });
    this.inboxPoll = current.catch(() => void 0);
    await current;
  }
};
var SupabasePlayerSocket = class _SupabasePlayerSocket {
  binaryType = "arraybuffer";
  bufferedAmount = 0;
  extensions = "";
  protocol = "";
  url = "supabase://dice-roll-together";
  onopen = null;
  onmessage = null;
  onerror = null;
  onclose = null;
  target = new EventTarget();
  state = WebSocket.CONNECTING;
  invite;
  client;
  displayName;
  history;
  authRefreshTimer = null;
  connection = null;
  closed = false;
  eventsSubscribed = false;
  historyLoaded = false;
  sessionApproved = false;
  outboxStore;
  playerOutboxRetryTimer = null;
  playerOutboxFlush = Promise.resolve();
  playerRollOutboxFlush = Promise.resolve();
  playerOutboxInFlight = /* @__PURE__ */ new Set();
  constructor(client, invite, displayName, history, outboxStore = null) {
    this.client = client;
    this.invite = invite;
    this.displayName = displayName;
    this.history = history;
    this.outboxStore = outboxStore;
  }
  static async create(options) {
    const client = new SupabaseByosClient(options.config, options.storage, options.fetcher);
    await client.joinRoom(options.invite, options.displayName);
    const socket = new _SupabasePlayerSocket(client, options.invite, options.displayName, [], options.outboxStore ?? null);
    const connection = client.createRealtimeConnection(options.webSocketFactory);
    socket.connection = connection;
    connection.onStateChange((state) => {
      if (state === "disconnected" && !socket.closed && socket.state === WebSocket.OPEN) {
        socket.close(1011, "Supabase Realtime disconnected. Reconnect to the GM session.");
      }
    });
    await connection.connect();
    await connection.joinPrivateBroadcast(`drt:${options.invite.roomId}:player:${client.userId}`, (payload) => {
      void socket.handleGmMessage(payload);
    });
    if (!connection.isConnected) throw new Error("Supabase Realtime disconnected while the player was joining the private control channel.");
    socket.state = WebSocket.OPEN;
    socket.authRefreshTimer = setInterval(() => {
      void socket.refreshAuth();
    }, 3e4);
    if (socket.outboxStore) socket.playerOutboxRetryTimer = setInterval(() => {
      void socket.flushPendingPlayerOutbox();
    }, SUPABASE_PLAYER_OUTBOX_RETRY_MS);
    queueMicrotask(() => socket.dispatch(new Event("open")));
    return socket;
  }
  get readyStateValue() {
    return this.state;
  }
  get readyState() {
    return this.state;
  }
  addEventListener(type, callback, options) {
    this.target.addEventListener(type, callback, options);
  }
  removeEventListener(type, callback, options) {
    this.target.removeEventListener(type, callback, options);
  }
  dispatchEvent(event) {
    return this.target.dispatchEvent(event);
  }
  send(data) {
    if (this.state !== WebSocket.OPEN || typeof data !== "string") throw new Error("Supabase session transport is not open or the message is unsupported.");
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      throw new Error("Player protocol message must be valid JSON.");
    }
    if (!isRecord20(message) || message.protocol !== 1 || typeof message.type !== "string" || typeof message.messageId !== "string" || !isRecord20(message.payload)) {
      throw new Error("Player protocol envelope is invalid.");
    }
    if (!PLAYER_MESSAGE_TYPES.has(message.type)) throw new Error("This message type is not permitted from a player.");
    if (message.type === "session.join" && message.payload.sessionCode !== this.invite.sessionCode) throw new Error("The session code does not match this invitation.");
    void encryptRoomPayload(this.invite.roomSecret, this.invite.roomId, message).then(async (encrypted) => {
      if (!this.outboxStore) {
        await this.client.sendPlayerMessage(this.invite, message.messageId, message.type, encrypted);
        return;
      }
      await this.outboxStore.enqueueSupabasePlayerOutbox({
        roomId: this.invite.roomId,
        messageId: message.messageId,
        messageType: message.type,
        senderUserId: this.client.userId,
        payload: encrypted,
        createdAt: Date.now()
      });
      await this.flushPendingPlayerOutbox(!this.sessionApproved);
    }).catch((error) => {
      this.dispatch(new MessageEvent("message", { data: JSON.stringify({ protocol: 1, type: "request.rejected", messageId: globalThis.crypto.randomUUID(), sentAt: Date.now(), payload: { requestId: message.messageId, reason: error instanceof Error ? error.message : "The player request could not be stored locally." } }) }));
    });
  }
  close(code = 1e3, reason = "") {
    if (this.closed) return;
    this.closed = true;
    this.state = WebSocket.CLOSED;
    if (this.authRefreshTimer) clearInterval(this.authRefreshTimer);
    if (this.playerOutboxRetryTimer) clearInterval(this.playerOutboxRetryTimer);
    this.authRefreshTimer = null;
    this.playerOutboxRetryTimer = null;
    this.connection?.close();
    this.connection = null;
    this.dispatch(new CloseEvent("close", { code, reason, wasClean: code === 1e3 }));
  }
  async flushPendingPlayerOutbox(handshakeOnly = !this.sessionApproved) {
    if (!this.outboxStore || this.closed) return;
    const flushRolls = this.playerRollOutboxFlush.then(async () => {
      const pending = this.outboxStore.listSupabasePlayerOutbox(this.invite.roomId, this.client.userId).filter((item) => !handshakeOnly || item.messageType === "session.join" || item.messageType === "session.resume").filter((item) => isInteractiveRollMessageType(item.messageType)).sort((a, b) => a.createdAt - b.createdAt);
      for (const item of pending) {
        if (this.closed) break;
        if (this.playerOutboxInFlight.has(item.messageId)) continue;
        this.playerOutboxInFlight.add(item.messageId);
        try {
          await this.client.sendPlayerMessage(this.invite, item.messageId, item.messageType, item.payload);
          await this.outboxStore.removeSupabasePlayerOutboxItem(item.roomId, item.messageId);
        } catch (error) {
          await this.outboxStore.recordSupabasePlayerOutboxFailure(item.roomId, item.messageId, error instanceof Error ? error.message : String(error));
          break;
        } finally {
          this.playerOutboxInFlight.delete(item.messageId);
        }
      }
    });
    const flushBackground = this.playerOutboxFlush.then(async () => {
      const pending = this.outboxStore.listSupabasePlayerOutbox(this.invite.roomId, this.client.userId).filter((item) => !handshakeOnly || item.messageType === "session.join" || item.messageType === "session.resume").filter((item) => !isInteractiveRollMessageType(item.messageType)).sort((a, b) => a.createdAt - b.createdAt);
      for (const item of pending) {
        if (this.closed) break;
        if (this.playerOutboxInFlight.has(item.messageId)) continue;
        this.playerOutboxInFlight.add(item.messageId);
        try {
          await this.client.sendPlayerMessage(this.invite, item.messageId, item.messageType, item.payload);
          await this.outboxStore.removeSupabasePlayerOutboxItem(item.roomId, item.messageId);
        } catch (error) {
          await this.outboxStore.recordSupabasePlayerOutboxFailure(item.roomId, item.messageId, error instanceof Error ? error.message : String(error));
          break;
        } finally {
          this.playerOutboxInFlight.delete(item.messageId);
        }
      }
    });
    this.playerRollOutboxFlush = flushRolls.catch(() => void 0);
    this.playerOutboxFlush = flushBackground.catch(() => void 0);
    await Promise.all([flushRolls, flushBackground]);
  }
  getHistoryMessages() {
    const output = [];
    for (const item of this.history) {
      if (item.eventType === "roll") {
        output.push(JSON.stringify({ protocol: 1, type: "roll.result", messageId: item.eventId, sentAt: Date.parse(item.createdAt) || Date.now(), payload: { entry: item.payload, replayed: true } }));
      } else if (item.eventType === "rest") {
        output.push(JSON.stringify({ protocol: 1, type: "rest.committed", messageId: item.eventId, sentAt: Date.parse(item.createdAt) || Date.now(), payload: { requestId: item.payload?.requestId ?? globalThis.crypto.randomUUID(), committed: { entry: item.payload, result: { receipt: item.payload?.receipt, calculation: item.payload?.calculation, replayed: true } } } }));
      }
    }
    return output;
  }
  async refreshAuth() {
    if (this.closed || !this.connection) return;
    try {
      const previous = this.client.currentSession?.accessToken;
      const session = await this.client.ensureAnonymousSession();
      if (session.accessToken !== previous) this.connection.updateAccessToken(session.accessToken);
    } catch {
      this.close(1011, "Supabase authentication expired; reconnect to the session");
    }
  }
  async handleGmMessage(message) {
    if (this.closed || message.sender_user_id !== this.invite.gmUserId) return;
    const recipient = message.recipient_user_id;
    if (recipient !== null && recipient !== void 0 && recipient !== this.client.userId) return;
    let decoded;
    try {
      decoded = await decryptRoomPayload(this.invite.roomSecret, this.invite.roomId, message.payload);
    } catch {
      return;
    }
    if (!isRecord20(decoded)) return;
    if (typeof decoded.type === "string") {
      if (decoded.type === "transport.close") {
        this.close(1e3, "GM ended the connection");
        return;
      }
      if (decoded.type === "session.approved") {
        try {
          if (!this.connection) throw new Error("Supabase Realtime is not connected.");
          if (!this.eventsSubscribed) {
            await this.connection.joinPrivateBroadcast(`drt:${this.invite.roomId}:events`, (payload) => {
              void this.handleGmMessage(payload);
            });
            this.eventsSubscribed = true;
          }
          if (!this.historyLoaded) {
            this.history = await this.client.listRoomEvents(this.invite);
            this.historyLoaded = true;
          }
        } catch (error) {
          this.dispatch(new MessageEvent("message", { data: JSON.stringify({
            protocol: 1,
            type: "request.rejected",
            messageId: globalThis.crypto.randomUUID(),
            sentAt: Date.now(),
            payload: { reason: error instanceof Error ? error.message : "Could not load the approved session history." }
          }) }));
          return;
        }
        this.sessionApproved = true;
        this.dispatch(new MessageEvent("message", { data: JSON.stringify(decoded) }));
        for (const historyMessage of this.getHistoryMessages()) {
          this.dispatch(new MessageEvent("message", { data: historyMessage }));
        }
        void this.flushPendingPlayerOutbox().catch(() => void 0);
        return;
      }
      this.dispatch(new MessageEvent("message", { data: JSON.stringify(decoded) }));
      return;
    }
    const eventType = message.message_type;
    if (eventType === "roll") {
      this.dispatch(new MessageEvent("message", { data: JSON.stringify({
        protocol: 1,
        type: "roll.result",
        messageId: String(message.message_id ?? globalThis.crypto.randomUUID()),
        sentAt: Date.now(),
        payload: { entry: decoded }
      }) }));
    } else if (eventType === "rest") {
      const entry = decoded;
      this.dispatch(new MessageEvent("message", { data: JSON.stringify({
        protocol: 1,
        type: "rest.committed",
        messageId: String(message.message_id ?? globalThis.crypto.randomUUID()),
        sentAt: Date.now(),
        payload: { requestId: entry.requestId ?? globalThis.crypto.randomUUID(), committed: {
          entry,
          result: { receipt: entry.receipt, calculation: entry.calculation, replayed: true }
        } }
      }) }));
    }
  }
  dispatch(event) {
    this.target.dispatchEvent(event);
    if (event.type === "open") this.onopen?.(event);
    else if (event.type === "error") this.onerror?.(event);
    else if (event.type === "close") this.onclose?.(event);
    else if (event.type === "message") this.onmessage?.(event);
  }
};
function makeSupabaseRoomInviteUri(invite) {
  const bytes = new TextEncoder().encode(encodeSupabaseInvite(invite));
  return `obsidian://dice-roll-together?invite=${base64UrlEncode2(bytes)}`;
}

// src/roll-log/playerDicePoolPresentation.ts
function isRecord21(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function consumeOwnCustomDicePoolResult(payload, pendingRequestIds, playerId) {
  if (!isRecord21(payload) || payload.replayed === true || !isSharedRollLogEntry(payload.entry)) return null;
  const entry = payload.entry;
  if (!pendingRequestIds.has(entry.requestId)) return null;
  pendingRequestIds.delete(entry.requestId);
  if (!playerId || entry.playerId !== playerId) return null;
  return structuredClone(entry);
}

// src/campaigns/joinCode.ts
var import_node_buffer3 = require("node:buffer");
var PREFIX = "DRTCAMP1.";
var MAX_CODE_LENGTH = 2e4;
function isRecord22(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function validCampaignSecret(value) {
  return typeof value === "string" && /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/i.test(value.replace(/-/g, ""));
}
function validateTransport(value) {
  if (!isRecord22(value) || typeof value.mode !== "string") return false;
  if (value.mode === "supabase") {
    const invite = value.invite;
    return isRecord22(invite) && invite.version === 1 && invite.provider === "supabase" && typeof invite.projectUrl === "string" && typeof invite.publishableKey === "string" && typeof invite.roomId === "string" && typeof invite.inviteToken === "string" && typeof invite.roomSecret === "string" && typeof invite.sessionCode === "string" && typeof invite.gmUserId === "string" && typeof invite.createdAt === "number";
  }
  if (value.mode === "lan") {
    return Array.isArray(value.hostUrls) && value.hostUrls.length >= 1 && value.hostUrls.length <= 8 && value.hostUrls.every((item) => typeof item === "string" && item.length <= 300 && /^https:\/\//i.test(item)) && typeof value.sessionCode === "string" && /^[A-F0-9]{8}$/i.test(value.sessionCode) && typeof value.certificateFingerprint === "string" && /^(?:sha256:)?[a-f0-9:]{64,96}$/i.test(value.certificateFingerprint);
  }
  if (value.mode === "relay") {
    return typeof value.relayUrl === "string" && /^wss:\/\//i.test(value.relayUrl) && typeof value.roomId === "string" && /^[a-f0-9]{32}$/i.test(value.roomId) && typeof value.playerToken === "string" && /^[A-Za-z0-9_-]{40,64}$/.test(value.playerToken) && typeof value.hostPort === "number" && Number.isInteger(value.hostPort) && value.hostPort >= 1 && value.hostPort <= 65535 && typeof value.hostFingerprint === "string" && /^(?:sha256:)?[a-f0-9:]{64,96}$/i.test(value.hostFingerprint) && typeof value.sessionCode === "string" && /^[A-F0-9]{8}$/i.test(value.sessionCode);
  }
  return false;
}
function encodeCampaignJoinCode(payload) {
  if (payload.version !== 1 || !validCampaignSecret(payload.returnCode) || !payload.displayName.trim() || payload.displayName.length > 64 || !validateTransport(payload.transport)) {
    throw new Error("Campaign entry details are invalid.");
  }
  const encoded = import_node_buffer3.Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const code = `${PREFIX}${encoded}`;
  if (code.length > MAX_CODE_LENGTH) throw new Error("The campaign entry code is unexpectedly large.");
  return code;
}
function parseCampaignJoinCode(value) {
  const source = value.trim();
  if (source.length < PREFIX.length + 20 || source.length > MAX_CODE_LENGTH || !source.startsWith(PREFIX)) {
    throw new Error("Paste the complete campaign entry code generated by the GM.");
  }
  let parsed;
  try {
    parsed = JSON.parse(import_node_buffer3.Buffer.from(source.slice(PREFIX.length), "base64url").toString("utf8"));
  } catch {
    throw new Error("The campaign entry code is damaged or incomplete. Ask the GM to copy it again.");
  }
  if (!isRecord22(parsed) || parsed.version !== 1 || !validCampaignSecret(parsed.returnCode) || typeof parsed.displayName !== "string" || !parsed.displayName.trim() || parsed.displayName.length > 64 || !validateTransport(parsed.transport)) {
    throw new Error("This is not a valid campaign entry code. Ask the GM to generate a new one.");
  }
  return parsed;
}

// src/relay/relayAgentClient.ts
var import_node_net2 = require("node:net");
var import_node_crypto17 = require("node:crypto");

// src/relay/relayTunnelStream.ts
var import_node_stream = require("node:stream");
var import_node_buffer4 = require("node:buffer");
var import_node_crypto16 = require("node:crypto");
var MAX_CHUNK_BYTES = 6 * 1024;
var MAX_BUFFERED_BYTES = 256 * 1024;
var MAX_INBOUND_QUEUE_BYTES = 512 * 1024;
function envelope2(type, payload) {
  return JSON.stringify({ protocol: 1, type, messageId: (0, import_node_crypto16.randomUUID)(), sentAt: Date.now(), payload });
}
function decodeChunk(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > Math.ceil(MAX_CHUNK_BYTES * 4 / 3) + 8) return null;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  const decoded = import_node_buffer4.Buffer.from(value, "base64");
  if (decoded.length === 0 || decoded.length > MAX_CHUNK_BYTES || decoded.toString("base64") !== value) return null;
  return decoded;
}
var RelayTunnelStream = class extends import_node_stream.Duplex {
  ended = false;
  readPaused = false;
  remoteEnded = false;
  inboundQueue = [];
  inboundQueueBytes = 0;
  peer;
  streamId;
  role;
  onMessage = (event) => {
    if (this.destroyed || typeof event.data !== "string") return;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!message || message.protocol !== 1 || !message.payload || typeof message.payload !== "object") return;
    const payload = message.payload;
    if (payload.streamId !== this.streamId) return;
    if (message.type === "relay.stream.data") {
      const chunk = decodeChunk(payload.data);
      if (!chunk) {
        this.destroy(new Error("The relay sent an invalid or oversized tunnel chunk."));
        return;
      }
      if (this.readPaused) {
        if (this.inboundQueueBytes + chunk.length > MAX_INBOUND_QUEUE_BYTES) {
          this.destroy(new Error("The relay tunnel exceeded the bounded inbound queue."));
          return;
        }
        this.inboundQueue.push(chunk);
        this.inboundQueueBytes += chunk.length;
      } else if (!this.push(chunk)) {
        this.readPaused = true;
      }
    } else if (message.type === "relay.stream.closed") {
      this.ended = true;
      this.remoteEnded = true;
      if (!this.readPaused && this.inboundQueue.length === 0) this.push(null);
      if (!this.writableEnded) this.end();
    }
  };
  onPeerClose = () => {
    this.ended = true;
    this.destroy(new Error("The relay connection closed."));
  };
  onPeerError = (event) => {
    const error = event.error instanceof Error ? event.error : new Error(event.message || "Relay connection failed.");
    this.destroy(error);
  };
  constructor(peer, streamId, role) {
    super({ allowHalfOpen: false, readableHighWaterMark: 64 * 1024, writableHighWaterMark: 64 * 1024 });
    if (!streamId || streamId.length > 100) throw new Error("Invalid relay stream identifier.");
    this.peer = peer;
    this.streamId = streamId;
    this.role = role;
    peer.addEventListener("message", this.onMessage);
    peer.addEventListener("close", this.onPeerClose, { once: true });
    peer.addEventListener("error", this.onPeerError);
  }
  _read() {
    this.readPaused = false;
    while (this.inboundQueue.length > 0) {
      const chunk = this.inboundQueue.shift();
      this.inboundQueueBytes -= chunk.length;
      if (!this.push(chunk)) {
        this.readPaused = true;
        return;
      }
    }
    if (this.remoteEnded) this.push(null);
  }
  _write(chunk, encoding, callback) {
    if (this.ended || this.peer.readyState !== 1) {
      callback(new Error("The relay tunnel is not open."));
      return;
    }
    const source = import_node_buffer4.Buffer.isBuffer(chunk) ? chunk : import_node_buffer4.Buffer.from(chunk, encoding);
    if (source.length === 0) {
      callback();
      return;
    }
    if ((this.peer.bufferedAmount ?? 0) > MAX_BUFFERED_BYTES) {
      callback(new Error("The relay connection is backpressured."));
      return;
    }
    try {
      for (let offset = 0; offset < source.length; offset += MAX_CHUNK_BYTES) {
        const data = source.subarray(offset, Math.min(source.length, offset + MAX_CHUNK_BYTES)).toString("base64");
        const payload = { streamId: this.streamId, data };
        this.peer.send(envelope2("relay.stream.data", payload));
      }
      callback();
    } catch (error) {
      callback(error instanceof Error ? error : new Error("Could not forward tunnel bytes through the relay."));
    }
  }
  _final(callback) {
    this.sendClose();
    callback();
  }
  _destroy(error, callback) {
    this.sendClose();
    this.inboundQueue.length = 0;
    this.inboundQueueBytes = 0;
    this.peer.removeEventListener("message", this.onMessage);
    this.peer.removeEventListener("close", this.onPeerClose);
    this.peer.removeEventListener("error", this.onPeerError);
    callback(error);
  }
  sendClose() {
    if (this.ended) return;
    this.ended = true;
    if (this.peer.readyState === 1) {
      try {
        this.peer.send(envelope2("relay.stream.close", { streamId: this.streamId, role: this.role }));
      } catch {
      }
    }
  }
};

// src/relay/relayAgentClient.ts
function relayEndpoint(value, path) {
  const url = new URL(value.trim());
  if (url.protocol !== "wss:" || !url.hostname || url.username || url.password || url.search || url.hash || url.pathname !== "/" && url.pathname !== "") {
    throw new Error("Enter the public relay origin as wss://relay.example.com (without a path, credentials or query).");
  }
  if (!url.port) url.port = "443";
  url.pathname = path;
  return url.toString();
}
function validateConfig(config) {
  if (!/^[a-f0-9]{32}$/.test(config.roomId)) throw new Error("Relay room ID must contain 32 lowercase hexadecimal characters.");
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(config.agentToken)) throw new Error("Relay agent token is invalid.");
  if (!Number.isInteger(config.localHostPort) || config.localHostPort < 1 || config.localHostPort > 65535) throw new Error("The local GM host port is invalid.");
}
function send(peer, type, payload) {
  peer.send(JSON.stringify({ protocol: 1, type, messageId: (0, import_node_crypto17.randomUUID)(), sentAt: Date.now(), payload }));
}
var RelayAgentClient = class {
  peer = null;
  config;
  onChange;
  socketFactory;
  streams = /* @__PURE__ */ new Map();
  heartbeat = null;
  retry = null;
  started = false;
  fatal = false;
  attempt = 0;
  status = { status: "stopped", message: null, connectedAt: null, activeStreams: 0 };
  endpoint;
  constructor(config, onChange = () => void 0, socketFactory = (url) => new PinnedTlsWebSocketClient(url, null)) {
    this.config = config;
    this.onChange = onChange;
    this.socketFactory = socketFactory;
    validateConfig(config);
    this.endpoint = relayEndpoint(config.relayUrl, "/agent");
  }
  getSnapshot() {
    return { ...this.status, activeStreams: this.streams.size };
  }
  async start() {
    if (this.started) return;
    this.started = true;
    this.fatal = false;
    this.setStatus("connecting", null);
    try {
      await this.openAndRegister();
    } catch (error) {
      this.started = false;
      this.setStatus("error", error instanceof Error ? error.message : String(error));
      throw error;
    }
  }
  async stop() {
    this.started = false;
    this.fatal = true;
    if (this.retry) clearTimeout(this.retry);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.retry = null;
    this.heartbeat = null;
    for (const entry of this.streams.values()) {
      entry.socket.destroy();
      entry.tunnel.destroy();
    }
    this.streams.clear();
    this.peer?.close(1e3, "GM relay agent stopped");
    this.peer = null;
    this.setStatus("stopped", null);
  }
  openAndRegister() {
    return new Promise((resolve, reject) => {
      const peer = this.socketFactory(this.endpoint);
      this.peer = peer;
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          peer.close();
          reject(new Error("Timed out connecting the GM relay agent."));
        }
      }, 12e3);
      peer.addEventListener("open", () => {
        try {
          send(peer, "relay.agent.register", { roomId: this.config.roomId, agentToken: this.config.agentToken });
        } catch (error) {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            reject(error instanceof Error ? error : new Error("Could not authenticate the GM relay agent."));
          }
        }
      }, { once: true });
      peer.addEventListener("message", (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message?.protocol !== 1 || !message.payload) return;
        if (message.type === "relay.agent.ready") {
          this.attempt = 0;
          this.setStatus("connected", null);
          this.startHeartbeat(peer);
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            resolve();
          }
        } else if (message.type === "relay.rejected") {
          this.fatal = true;
          const reason = typeof message.payload.reason === "string" ? message.payload.reason : "The relay rejected the GM agent.";
          this.setStatus("error", reason);
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            reject(new Error(reason));
          }
          peer.close(1008, "Relay rejected agent");
        } else if (message.type === "relay.stream.open" && typeof message.payload.streamId === "string") {
          void this.openLocalStream(peer, message.payload.streamId);
        } else if (message.type === "relay.stream.closed" && typeof message.payload.streamId === "string") {
          this.closeLocalStream(message.payload.streamId);
        }
      });
      peer.addEventListener("error", (event) => {
        const error = event.error instanceof Error ? event.error : new Error(event.message || "Relay connection error.");
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(error);
        }
      });
      peer.addEventListener("close", () => {
        clearTimeout(timeout);
        if (this.peer === peer) this.peer = null;
        if (this.heartbeat) clearInterval(this.heartbeat);
        this.heartbeat = null;
        this.closeAllStreams();
        if (!settled) {
          settled = true;
          reject(new Error("The relay closed before the GM agent was registered."));
        }
        if (this.started && !this.fatal) this.scheduleReconnect();
      });
    });
  }
  startHeartbeat(peer) {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      if (peer.readyState === PinnedTlsWebSocketClient.OPEN) {
        try {
          send(peer, "relay.heartbeat", {});
        } catch {
          peer.close(1011, "Heartbeat failed");
        }
      }
    }, 25e3);
  }
  scheduleReconnect() {
    if (this.retry || !this.started || this.fatal) return;
    this.attempt += 1;
    const delay = Math.min(3e4, 1e3 * 2 ** Math.min(this.attempt - 1, 5));
    this.setStatus("reconnecting", `Relay disconnected. Reconnecting in ${Math.ceil(delay / 1e3)} seconds.`);
    this.retry = setTimeout(() => {
      this.retry = null;
      if (!this.started || this.fatal) return;
      void this.openAndRegister().catch((error) => {
        this.setStatus("reconnecting", error instanceof Error ? error.message : String(error));
        this.scheduleReconnect();
      });
    }, delay);
  }
  async openLocalStream(peer, streamId) {
    if (!this.started || peer !== this.peer || peer.readyState !== PinnedTlsWebSocketClient.OPEN || this.streams.has(streamId)) return;
    const socket = (0, import_node_net2.createConnection)({ host: "127.0.0.1", port: this.config.localHostPort });
    socket.setNoDelay(true);
    socket.once("error", () => {
      try {
        send(peer, "relay.stream.close", { streamId });
      } catch {
      }
      this.closeLocalStream(streamId);
    });
    socket.once("connect", () => {
      if (!this.started || peer !== this.peer || peer.readyState !== PinnedTlsWebSocketClient.OPEN) {
        socket.destroy();
        return;
      }
      const tunnel = new RelayTunnelStream(peer, streamId, "agent");
      this.streams.set(streamId, { socket, tunnel });
      socket.pipe(tunnel).pipe(socket);
      tunnel.on("error", () => socket.destroy());
      socket.on("close", () => this.closeLocalStream(streamId, false));
      try {
        send(peer, "relay.stream.accept", { streamId });
      } catch {
        this.closeLocalStream(streamId);
      }
      this.setStatus("connected", null);
    });
  }
  closeLocalStream(streamId, destroySocket = true) {
    const entry = this.streams.get(streamId);
    if (!entry) return;
    this.streams.delete(streamId);
    if (destroySocket && !entry.socket.destroyed) entry.socket.destroy();
    if (!entry.tunnel.destroyed) entry.tunnel.destroy();
    this.setStatus(this.status.status, this.status.message);
  }
  closeAllStreams() {
    for (const [id, entry] of this.streams) {
      this.streams.delete(id);
      entry.socket.destroy();
      entry.tunnel.destroy();
    }
    this.setStatus(this.status.status, this.status.message);
  }
  setStatus(status, message) {
    this.status = { status, message, connectedAt: status === "connected" ? this.status.connectedAt ?? Date.now() : null, activeStreams: this.streams.size };
    try {
      this.onChange(this.getSnapshot());
    } catch {
    }
  }
};

// src/relay/playerRelayTunnel.ts
var import_node_crypto18 = require("node:crypto");
function makeEndpoint(value) {
  const url = new URL(value.trim());
  if (url.protocol !== "wss:" || !url.hostname || url.username || url.password || url.search || url.hash || url.pathname !== "/" && url.pathname !== "") {
    throw new Error("Enter the relay origin as wss://relay.example.com without a path, credentials or query.");
  }
  if (!url.port) url.port = "443";
  url.pathname = "/player";
  return url.toString();
}
function validate(config) {
  if (!/^[a-f0-9]{32}$/.test(config.roomId)) throw new Error("Relay room ID must contain 32 lowercase hexadecimal characters.");
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(config.playerToken)) throw new Error("Relay player token is invalid.");
  if (!Number.isInteger(config.hostPort) || config.hostPort < 1 || config.hostPort > 65535) throw new Error("GM host port is invalid.");
  normalizeCertificateFingerprint(config.hostFingerprint);
}
function send2(peer, type, payload) {
  peer.send(JSON.stringify({ protocol: 1, type, messageId: (0, import_node_crypto18.randomUUID)(), sentAt: Date.now(), payload }));
}
async function waitForRelayStream(peer, roomId, playerToken, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, streamId) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      peer.removeEventListener("message", onMessage);
      peer.removeEventListener("close", onClose);
      if (error) reject(error);
      else resolve(streamId);
    };
    const onMessage = (event) => {
      if (typeof event.data !== "string") return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message?.protocol !== 1 || !message.payload) return;
      if (message.type === "relay.rejected") {
        finish(new Error(typeof message.payload.reason === "string" ? message.payload.reason : "The relay rejected the player connection."));
      } else if (message.type === "relay.stream.ready" && typeof message.payload.streamId === "string") {
        finish(void 0, message.payload.streamId);
      }
    };
    const onClose = () => finish(new Error("The relay closed before opening the player tunnel."));
    const timeout = setTimeout(() => finish(new Error("Timed out waiting for the GM relay agent.")), timeoutMs);
    peer.addEventListener("message", onMessage);
    peer.addEventListener("close", onClose, { once: true });
    try {
      send2(peer, "relay.player.open", { roomId, playerToken });
    } catch (error) {
      finish(error instanceof Error ? error : new Error("Could not open the relay stream."));
    }
  });
}
async function createPlayerRelaySocket(config, socketFactory = (url, fingerprint, timeout, transport) => new PinnedTlsWebSocketClient(url, fingerprint, timeout, transport)) {
  validate(config);
  const relayPeer = socketFactory(makeEndpoint(config.relayUrl), null);
  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          relayPeer.close();
          reject(new Error("Timed out connecting to the relay."));
        }
      }, 12e3);
      relayPeer.addEventListener("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      relayPeer.addEventListener("error", (event) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(event.error instanceof Error ? event.error : new Error(event.message || "Could not connect to the relay."));
      }, { once: true });
    });
    const streamId = await waitForRelayStream(relayPeer, config.roomId, config.playerToken, 2e4);
    const tunnel = new RelayTunnelStream(relayPeer, streamId, "player");
    const hostUrl = `wss://127.0.0.1:${config.hostPort}/ws`;
    const hostSocket = socketFactory(hostUrl, config.hostFingerprint, 15e3, tunnel);
    const heartbeat = setInterval(() => {
      if (relayPeer.readyState === PinnedTlsWebSocketClient.OPEN) {
        try {
          send2(relayPeer, "relay.heartbeat", {});
        } catch {
          relayPeer.close(1011, "Relay heartbeat failed");
        }
      }
    }, 25e3);
    hostSocket.addEventListener("close", () => {
      clearInterval(heartbeat);
      relayPeer.close(1e3, "Player host tunnel closed");
    }, { once: true });
    hostSocket.addEventListener("error", () => {
      clearInterval(heartbeat);
      queueMicrotask(() => relayPeer.close(1011, "GM TLS tunnel failed"));
    }, { once: true });
    relayPeer.addEventListener("close", () => {
      clearInterval(heartbeat);
      if (hostSocket.readyState < PinnedTlsWebSocketClient.CLOSING) hostSocket.close(1012, "Relay connection lost");
    }, { once: true });
    await new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          hostSocket.close();
          reject(new Error("Timed out establishing the pinned TLS connection to the GM through the relay."));
        }
      }, 18e3);
      hostSocket.addEventListener("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      hostSocket.addEventListener("error", (event) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(event.error instanceof Error ? event.error : new Error(event.message || "The GM TLS tunnel could not be established."));
      }, { once: true });
      hostSocket.addEventListener("close", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error("The GM closed the relayed TLS tunnel before the session opened."));
        }
      }, { once: true });
      if (hostSocket.readyState === PinnedTlsWebSocketClient.OPEN && !settled) {
        settled = true;
        clearTimeout(timeout);
        resolve();
      }
    });
    return hostSocket;
  } catch (error) {
    relayPeer.close(1011, "Could not establish the GM tunnel");
    throw error;
  }
}

// main.ts
var LEGACY_DICE_TOGETHER_VIEW_TYPE = "dice-roll-together-workspace";
var DEFAULT_SETTINGS = { language: "en", supabaseUrl: "", supabasePublicKey: "", customRelayUrl: "" };
function isRollRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
async function copyTextToClipboard(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
    }
  }
  const textarea = document.body.createEl("textarea", { cls: "drt-clipboard-fallback" });
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("Could not copy the SQL automatically. Open docs/supabase/setup.sql from the plugin source package and copy its contents.");
}
function rolledFormulaFromAtlas(raw, fallbackFormula, requestedAdvantage) {
  if (!isRollRecord(raw) || typeof raw.formula !== "string" || !Array.isArray(raw.rolls) || !Number.isFinite(raw.total) || !Number.isFinite(raw.modifiers)) return null;
  const rolls = raw.rolls.map((item) => {
    if (!isRollRecord(item) || typeof item.die !== "string" || !Number.isFinite(item.value) || !Number.isFinite(item.max)) return null;
    const die = {
      die: item.die,
      value: Number(item.value),
      max: Number(item.max)
    };
    for (const flag of ["rerolled", "exploded", "dropped", "success", "failure", "negative", "advantage", "sharedUnits"]) {
      if (item[flag] === true) die[flag] = true;
    }
    if (Number.isFinite(item.min)) die.min = Number(item.min);
    if (typeof item.label === "string") die.label = item.label.slice(0, 80);
    if (typeof item.name === "string") die.name = item.name.slice(0, 40);
    if (typeof item.colour === "string" && /^#[0-9a-f]{6}$/i.test(item.colour)) die.colour = item.colour;
    return die;
  });
  if (rolls.some((item) => item === null)) return null;
  const diceSet = isRollRecord(raw.diceSet) && typeof raw.diceSet.id === "string" && typeof raw.diceSet.name === "string" ? { id: raw.diceSet.id.slice(0, 128), name: raw.diceSet.name.slice(0, 40) } : void 0;
  const advantage = raw.advantage === "advantage" || raw.advantage === "disadvantage" ? raw.advantage : void 0;
  const crit = raw.crit === "high" || raw.crit === "low" ? raw.crit : null;
  return {
    formula: raw.formula || fallbackFormula,
    rolls,
    total: Number(raw.total),
    modifiers: Number(raw.modifiers),
    linear: raw.linear !== false,
    requestedAdvantage,
    ...diceSet ? { diceSet } : {},
    crit,
    ...advantage ? { advantage } : {}
  };
}
var DiceRollTogetherPlugin = class extends import_obsidian2.Plugin {
  settings = DEFAULT_SETTINGS;
  hostServer;
  activeHostCampaignId = null;
  playerClient;
  dataRepository;
  rememberPlayerConnection = false;
  resumeCredentialPassphrase = null;
  resumeCredentialSaveQueue = Promise.resolve();
  relayAgent = null;
  relayRoomCredentials = null;
  relayPlayerConnection = null;
  supabaseHostBridge = null;
  supabaseHostInvite = null;
  supabasePlayerInvite = null;
  supabasePlayerDisplayName = "";
  supabaseSessions = /* @__PURE__ */ new Map();
  pendingCustomDicePoolRollIds = /* @__PURE__ */ new Set();
  supabaseVaultPassphrase = null;
  unlockedSupabaseHostInvite = null;
  async onload() {
    this.dataRepository = new PluginDataRepository(
      () => this.loadData(),
      (data) => this.saveData(data)
    );
    await this.dataRepository.load();
    this.activeHostCampaignId = this.dataRepository.getActiveCampaignId();
    this.settings = { ...DEFAULT_SETTINGS, ...this.dataRepository.getSettings() };
    this.addSettingTab(new DiceRollTogetherSettingTab(this.app, this));
    this.hostServer = new LocalSessionServer((event) => {
      this.app.workspace.trigger("dice-roll-together:session-state-changed");
      if (event.type === "roll-created" && this.activeHostCampaignId) {
        const campaignId = this.activeHostCampaignId;
        void this.dataRepository.appendCampaignRoll(campaignId, event.entry).then(() => {
          this.app.workspace.trigger("dice-roll-together:session-state-changed");
        }).catch((error) => {
          console.error("[Dice Roll Together] Could not add roll to campaign log:", error);
          this.app.workspace.trigger("dice-roll-together:notice", error instanceof Error ? error.message : String(error));
        });
      } else if (event.type === "player-connected" && this.activeHostCampaignId) {
        void this.dataRepository.linkCampaignPlayer(this.activeHostCampaignId, event.player.playerId, event.player.displayName, event.player.campaignRosterId).catch((error) => {
          console.error("[Dice Roll Together] Could not link player to campaign:", error);
        });
      }
      void this.supabaseHostBridge?.handleHostEvent(event).catch((error) => {
        console.error("[Dice Roll Together] Could not persist/broadcast a Supabase room event:", error);
        this.app.workspace.trigger("dice-roll-together:notice", error instanceof Error ? error.message : String(error));
      });
    }, this.dataRepository, async (request) => {
      const forgeApi = this.getForgeApi();
      if (!forgeApi?.rollOnAtlas) return null;
      const compiled = compileForgeFormulaForAtlas(request.formula, request.diceSet);
      const atlasResult = await forgeApi.rollOnAtlas({
        formula: compiled.formula,
        ...request.diceSet ? { diceSet: request.diceSet } : {},
        characterName: request.characterName,
        fieldLabel: request.fieldLabel
      });
      if (atlasResult === null) return null;
      const converted = rolledFormulaFromAtlas(atlasResult, request.formula, compiled.requestedAdvantage);
      if (!converted) throw new Error("Atlas completed the roll but returned an incomplete result. The host will not roll it a second time.");
      return converted;
    });
    this.hostServer.setCampaignReturnCodeHandler((playerId, displayName, code) => this.dataRepository.claimCampaignReturnCode(this.activeHostCampaignId, code, playerId, displayName));
    this.hostServer.setCampaignCharacterApprovalHandler((campaignRosterId) => this.dataRepository.markCampaignCharacterApproved(this.activeHostCampaignId, campaignRosterId));
    try {
      await this.hostServer.initialize();
    } catch (error) {
      console.error("[Dice Roll Together] Could not restore host data:", error);
    }
    this.playerClient = new PlayerSessionClient((event) => {
      this.handlePlayerClientEvent(event);
      this.app.workspace.trigger("dice-roll-together:session-state-changed");
    });
    this.playerClient.setRestCommitHandler(async (request, characterName) => {
      const api = this.getForgeApi();
      if (!api) throw new Error("Statblock Forge integration is unavailable on this player computer.");
      const publicCharacterId = request.characterId;
      const localCharacterId = this.dataRepository.getLocalCharacterId(publicCharacterId);
      if (!localCharacterId) throw new Error("The host referenced a character alias that is not mapped to a local Forge character. Re-submit the local Rest profile.");
      const localRequest = {
        ...request,
        characterId: localCharacterId,
        event: { ...request.event, characterId: localCharacterId }
      };
      const applied = await applyRemoteRestCommit(api, localRequest, characterName);
      const updatedProfile = {
        ...applied.updatedProfile,
        characterId: publicCharacterId,
        snapshot: { ...applied.updatedProfile.snapshot, characterId: publicCharacterId }
      };
      return { updatedProfile, updatedSnapshot: applied.updatedSnapshot };
    });
    this.registerView(LEGACY_DICE_TOGETHER_VIEW_TYPE, (leaf) => this.createView(leaf, LEGACY_DICE_TOGETHER_VIEW_TYPE));
    this.registerView(DICE_TOGETHER_VIEW_TYPE, (leaf) => this.createView(leaf, DICE_TOGETHER_VIEW_TYPE));
    this.addCommand({
      id: "open-dice-roll-together",
      name: "Open Dice Roll Together",
      callback: () => {
        void this.activateView();
      }
    });
    this.addRibbonIcon("dice-6", "Dice Roll Together", () => {
      void this.activateView();
    });
    this.app.workspace.onLayoutReady(() => {
      const legacyLeaves = this.app.workspace.getLeavesOfType(LEGACY_DICE_TOGETHER_VIEW_TYPE);
      if (legacyLeaves.length > 0) {
        this.app.workspace.detachLeavesOfType(LEGACY_DICE_TOGETHER_VIEW_TYPE);
        void this.activateView();
      }
    });
  }
  onunload() {
    this.playerClient.disconnect();
    void Promise.all([this.resumeCredentialSaveQueue, this.supabaseHostBridge?.stop(false), this.relayAgent?.stop(), this.hostServer.stop({ preserveSessionState: true })]).then(() => this.dataRepository.flush()).catch((error) => {
      console.error("[Dice Roll Together] Could not finish saving host state during unload:", error);
    });
  }
  async saveSettings() {
    await this.dataRepository.saveSettings(this.settings);
    this.app.workspace.trigger("dice-roll-together:settings-changed");
  }
  createSupabaseSessionStorage() {
    return {
      load: async (projectUrl) => {
        const session = this.supabaseSessions.get(projectUrl);
        if (session) return { ...session };
        if (this.dataRepository.hasSavedSupabaseAuthSession(projectUrl)) {
          if (!this.supabaseVaultPassphrase) throw new Error("Unlock the encrypted online identity in Obsidian Settings before reconnecting.");
          const saved = await this.dataRepository.unlockSupabaseAuthSession(projectUrl, this.supabaseVaultPassphrase);
          return saved ? { ...saved } : null;
        }
        return null;
      },
      save: async (projectUrl, session) => {
        this.supabaseSessions.set(projectUrl, { ...session });
        if (this.supabaseVaultPassphrase) await this.dataRepository.saveSupabaseAuthSession(projectUrl, session, this.supabaseVaultPassphrase);
      },
      clear: async (projectUrl) => {
        this.supabaseSessions.delete(projectUrl);
        if (this.dataRepository.hasSavedSupabaseAuthSession(projectUrl)) await this.dataRepository.clearSupabaseAuthSession(projectUrl);
      }
    };
  }
  createSupabasePlayerInviteStore(projectUrl) {
    if (!this.supabaseVaultPassphrase) return null;
    return {
      load: async (roomId) => {
        const passphrase = this.supabaseVaultPassphrase;
        if (!passphrase) return [];
        return await this.dataRepository.unlockSupabaseIssuedInvites(projectUrl, roomId, passphrase) ?? [];
      },
      save: async (roomId, invites) => {
        const passphrase = this.supabaseVaultPassphrase;
        if (!passphrase) throw new Error("Unlock the encrypted online identity vault to persist player invitations across GM restarts.");
        await this.dataRepository.saveSupabaseIssuedInvites(projectUrl, roomId, invites, passphrase);
      },
      clear: async () => {
        await this.dataRepository.clearSupabaseIssuedInvites(projectUrl);
      }
    };
  }
  createSupabaseClient(config) {
    return new SupabaseByosClient(config ?? {
      projectUrl: this.settings.supabaseUrl,
      publishableKey: this.settings.supabasePublicKey
    }, this.createSupabaseSessionStorage());
  }
  isSupabaseConfigured() {
    return this.settings.supabaseUrl.trim().length > 0 && this.settings.supabasePublicKey.trim().length >= 20;
  }
  async unlockSupabaseSessionVault(passphrase) {
    if (passphrase.trim().length < 12 || passphrase.length > 256) throw new Error("Use a local passphrase with at least 12 characters.");
    this.supabaseVaultPassphrase = passphrase;
    try {
      if (this.isSupabaseConfigured()) {
        const client = this.createSupabaseClient();
        const session = await client.ensureAnonymousSession();
        const projectOrigin = new URL(this.settings.supabaseUrl.trim()).origin;
        const savedInvite = await this.dataRepository.unlockSupabaseHostInvite(projectOrigin, passphrase);
        if (savedInvite) {
          const parsed = parseSupabaseInvite(JSON.stringify(savedInvite));
          if (parsed.gmUserId !== session.userId) throw new Error("The saved online room belongs to a different local cloud identity.");
          this.unlockedSupabaseHostInvite = parsed;
        }
        return savedInvite ? `Online identity unlocked. A previous GM room can be resumed after selecting its Templates.` : `Online identity unlocked and encrypted for ${session.userId.slice(0, 8)}\u2026`;
      }
      return "Local cloud vault unlocked. Enter a project URL and public key to use it.";
    } catch (error) {
      this.supabaseVaultPassphrase = null;
      this.unlockedSupabaseHostInvite = null;
      throw error;
    }
  }
  forgetSupabaseSessionVault() {
    this.supabaseVaultPassphrase = null;
    this.unlockedSupabaseHostInvite = null;
    this.supabaseSessions.clear();
  }
  hasSavedSupabaseHostInvite() {
    if (!this.isSupabaseConfigured()) return false;
    try {
      return this.dataRepository.hasSavedSupabaseHostInvite(new URL(this.settings.supabaseUrl.trim()).origin);
    } catch {
      return false;
    }
  }
  async createAdditionalSupabaseInvite() {
    if (!this.supabaseHostBridge) throw new Error("Start an online session before creating a player invitation.");
    const invitation = await this.supabaseHostBridge.createPlayerInvitation();
    return { uri: makeSupabaseRoomInviteUri(invitation), inviteToken: invitation.inviteToken };
  }
  async revokeSupabaseInvite(inviteToken) {
    if (!this.supabaseHostBridge) return false;
    return this.supabaseHostBridge.revokePlayerInvitation(inviteToken);
  }
  getSupabaseRoomInvite() {
    return this.supabaseHostInvite ? makeSupabaseRoomInviteUri(this.supabaseHostInvite) : null;
  }
  async connectPlayerViaSupabase(inviteText, displayName, campaignReturnCode) {
    const invite = parseSupabaseInvite(inviteText);
    const client = this.createSupabaseClient({ projectUrl: invite.projectUrl, publishableKey: invite.publishableKey });
    const socket = await SupabasePlayerSocket.create({
      config: client.config,
      invite,
      displayName,
      storage: this.createSupabaseSessionStorage(),
      outboxStore: this.dataRepository
    });
    try {
      await this.playerClient.connect({
        hostUrl: "wss://supabase-session.invalid/ws",
        sessionCode: invite.sessionCode,
        displayName,
        ...campaignReturnCode ? { campaignReturnCode } : {},
        transport: socket
      });
      this.playerClient.restoreCloudHistory(socket.getHistoryMessages());
      this.supabasePlayerInvite = invite;
      this.supabasePlayerDisplayName = displayName;
      this.relayPlayerConnection = null;
    } catch (error) {
      socket.close(1e3, "Join failed");
      throw error;
    }
  }
  async resumePlayerViaSupabase(inviteText, resumeToken, displayName) {
    const invite = parseSupabaseInvite(inviteText);
    const client = this.createSupabaseClient({ projectUrl: invite.projectUrl, publishableKey: invite.publishableKey });
    const socket = await SupabasePlayerSocket.create({
      config: client.config,
      invite,
      displayName,
      storage: this.createSupabaseSessionStorage(),
      outboxStore: this.dataRepository
    });
    try {
      await this.playerClient.resume("wss://supabase-session.invalid/ws", resumeToken, void 0, socket);
      this.playerClient.restoreCloudHistory(socket.getHistoryMessages());
      this.supabasePlayerInvite = invite;
      this.supabasePlayerDisplayName = displayName;
    } catch (error) {
      socket.close(1e3, "Resume failed");
      throw error;
    }
  }
  async testSupabaseConnection() {
    const result = await probeSupabaseProject({
      projectUrl: this.settings.supabaseUrl,
      publishableKey: this.settings.supabasePublicKey
    });
    if (result.schemaStatus === "missing") {
      return `Project ${result.projectHost} is reachable, but the Dice Roll Together database schema is not installed (drt_rooms is missing). Copy the setup SQL below, run it once in Supabase SQL Editor, then check again.`;
    }
    if (result.schemaStatus === "outdated") {
      const found = result.schemaVersion === null ? "not detected" : `version ${result.schemaVersion}`;
      return `Project ${result.projectHost} is reachable, but the database setup is incomplete or outdated (${found}; version ${result.requiredSchemaVersion} is required). Run the current setup SQL below; it is safe to re-run and preserves existing room history.`;
    }
    return `Connected to ${result.projectHost}. Auth API, Data API and Dice Roll Together database schema v${result.schemaVersion} are ready. Next, enable Anonymous Sign-Ins and disable public Realtime channel access in the Supabase dashboard.`;
  }
  getSupabaseDashboardUrl(section = "sql/new") {
    try {
      const url = new URL(this.settings.supabaseUrl.trim());
      const match = url.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
      if (!match) return null;
      return `https://supabase.com/dashboard/project/${match[1]}/${section}`;
    } catch {
      return null;
    }
  }
  setResumeCredentialProtection(enabled, passphrase) {
    this.rememberPlayerConnection = enabled;
    this.resumeCredentialPassphrase = enabled ? passphrase : null;
  }
  handlePlayerClientEvent(event) {
    if (event.type === "message") {
      if ((event.messageType === "request.rejected" || event.messageType === "roll.accepted" && event.payload.visibility === "gm-only") && typeof event.payload.requestId === "string") {
        this.pendingCustomDicePoolRollIds.delete(event.payload.requestId);
      } else if (event.messageType === "roll.result") {
        const entry = consumeOwnCustomDicePoolResult(
          event.payload,
          this.pendingCustomDicePoolRollIds,
          this.playerClient.getSnapshot().playerId
        );
        if (entry) this.presentCustomDicePoolResult(entry);
      }
      return;
    }
    if (event.type !== "state") return;
    if (event.snapshot.state !== "connected") this.pendingCustomDicePoolRollIds.clear();
    if (event.snapshot.state !== "connected" || !this.rememberPlayerConnection || !this.resumeCredentialPassphrase || !event.snapshot.hostUrl || !event.snapshot.playerId || !event.snapshot.resumeToken) return;
    const payload = {
      hostUrl: event.snapshot.hostUrl,
      playerId: event.snapshot.playerId,
      resumeToken: event.snapshot.resumeToken,
      ...event.snapshot.certificateFingerprint ? { certificateFingerprint: event.snapshot.certificateFingerprint } : {}
    };
    const passphrase = this.resumeCredentialPassphrase;
    this.resumeCredentialSaveQueue = this.resumeCredentialSaveQueue.then(async () => {
      await this.dataRepository.saveResumeCredential(payload, passphrase);
    }).catch((error) => {
      console.error("[Dice Roll Together] Could not encrypt and save the player reconnection credential:", error);
      this.app.workspace.trigger("dice-roll-together:notice", error instanceof Error ? error.message : String(error));
    });
  }
  async startHostWithIdentity(port, persistent, passphrase, selectedTemplateIds, relay, online, campaignId) {
    if (relay && online?.enabled) throw new Error("Choose either the optional WSS relay or Supabase online transport, not both.");
    if (online?.enabled && !this.isSupabaseConfigured()) throw new Error("Configure the Supabase Project URL and public key in plugin settings before hosting online.");
    if (online?.enabled && this.hasSavedSupabaseHostInvite() && !this.unlockedSupabaseHostInvite) {
      throw new Error("A previous online room is saved. Unlock the encrypted cloud identity in Obsidian Settings before starting, or explicitly forget the saved identity.");
    }
    const api = this.getForgeApi();
    if (!api) throw new Error("Install Statblock Forge 0.5.14 or newer on the GM computer before hosting a session.");
    if (campaignId) {
      const campaign = this.dataRepository.getCampaign(campaignId);
      if (!campaign) throw new Error("The selected campaign no longer exists.");
      if (campaign.templateIds.length > 0) selectedTemplateIds = [...campaign.templateIds];
      await this.dataRepository.saveCampaign({ ...campaign, templateIds: [...selectedTemplateIds] });
      await this.dataRepository.setActiveCampaignId(campaignId);
    }
    const contracts = await loadSelectedTemplateContracts(api, selectedTemplateIds);
    await this.hostServer.syncTrustedTemplateContracts(contracts);
    let tlsIdentity;
    if (online?.enabled) {
      tlsIdentity = createEphemeralTlsIdentity();
    } else if (persistent) {
      if (this.dataRepository.hasSavedHostTlsIdentity()) {
        const savedIdentity = await this.dataRepository.unlockHostTlsIdentity(passphrase);
        if (!savedIdentity) throw new Error("The saved host TLS identity could not be loaded.");
        tlsIdentity = savedIdentity;
      } else {
        tlsIdentity = createEphemeralTlsIdentity();
        await this.dataRepository.saveHostTlsIdentity(tlsIdentity, passphrase);
      }
    } else {
      tlsIdentity = createEphemeralTlsIdentity();
    }
    await this.hostServer.start({
      port,
      // Cloud/relay transports attach virtual peers to the GM authority; no inbound LAN listener is exposed.
      bindAddress: relay || online?.enabled ? "127.0.0.1" : "0.0.0.0",
      maxPlayers: 8,
      tlsIdentity,
      tlsIdentityPersistent: online?.enabled ? false : persistent
    });
    this.activeHostCampaignId = campaignId ?? null;
    await this.relayAgent?.stop();
    this.relayAgent = null;
    this.relayRoomCredentials = null;
    if (relay) {
      const localPort = this.hostServer.getSnapshot().port;
      if (localPort === null) {
        await this.hostServer.stop({ preserveSessionState: true });
        throw new Error("The local GM host did not report a listening port for the relay agent.");
      }
      const agent = new RelayAgentClient({ ...relay, localHostPort: localPort }, () => {
        this.app.workspace.trigger("dice-roll-together:session-state-changed");
      });
      this.relayAgent = agent;
      try {
        await agent.start();
        this.relayRoomCredentials = { ...relay };
      } catch (error) {
        this.relayAgent = null;
        this.relayRoomCredentials = null;
        await this.hostServer.stop({ preserveSessionState: true });
        throw error;
      }
    }
    if (online?.enabled) {
      const sessionCode = this.hostServer.getSnapshot().sessionCode;
      if (!sessionCode) {
        await this.hostServer.stop({ preserveSessionState: true });
        throw new Error("The GM host did not create a session code for Supabase online mode.");
      }
      const bridge = new SupabaseRoomHostBridge(this.createSupabaseClient(), this.hostServer, () => {
        this.app.workspace.trigger("dice-roll-together:session-state-changed");
      }, this.dataRepository, this.createSupabasePlayerInviteStore(new URL(this.settings.supabaseUrl.trim()).origin));
      this.supabaseHostBridge = bridge;
      try {
        if (this.unlockedSupabaseHostInvite && this.unlockedSupabaseHostInvite.projectUrl === this.settings.supabaseUrl.trim()) {
          this.supabaseHostInvite = await bridge.resume(this.unlockedSupabaseHostInvite, sessionCode);
        } else {
          this.supabaseHostInvite = await bridge.start(online.gmDisplayName, sessionCode);
        }
        if (this.supabaseVaultPassphrase) {
          await this.dataRepository.saveSupabaseHostInvite(this.supabaseHostInvite.projectUrl, this.supabaseHostInvite, this.supabaseVaultPassphrase);
        }
        this.unlockedSupabaseHostInvite = this.supabaseHostInvite;
      } catch (error) {
        this.supabaseHostBridge = null;
        this.supabaseHostInvite = null;
        await this.hostServer.stop({ preserveSessionState: true });
        throw error;
      }
    }
  }
  async issueCampaignJoinCode(campaignId, campaignPlayerId) {
    const snapshot = this.hostServer.getSnapshot();
    if (!snapshot.running || this.activeHostCampaignId !== campaignId) {
      throw new Error("Start hosting this campaign before generating a player entry code. Each new session needs a fresh code.");
    }
    const campaign = this.dataRepository.getCampaign(campaignId);
    const campaignPlayer = campaign?.players.find((item) => item.id === campaignPlayerId);
    if (!campaign || !campaignPlayer) throw new Error("The selected campaign player no longer exists.");
    let transport;
    if (this.supabaseHostBridge?.isConnected) {
      const invitation = await this.createAdditionalSupabaseInvite();
      transport = { mode: "supabase", invite: parseSupabaseInvite(invitation.uri) };
    } else if (this.relayAgent && this.relayRoomCredentials && snapshot.port && snapshot.sessionCode && snapshot.tlsFingerprint) {
      transport = {
        mode: "relay",
        relayUrl: this.relayRoomCredentials.relayUrl,
        roomId: this.relayRoomCredentials.roomId,
        playerToken: this.relayRoomCredentials.playerToken,
        hostPort: snapshot.port,
        hostFingerprint: snapshot.tlsFingerprint,
        sessionCode: snapshot.sessionCode
      };
    } else {
      if (!snapshot.port || !snapshot.sessionCode || !snapshot.tlsFingerprint) {
        throw new Error("The active host has not exposed the complete LAN connection details.");
      }
      const hostUrls = snapshot.addresses.filter((item) => item.family === "IPv4" && item.address !== "127.0.0.1").slice(0, 8).map((item) => `https://${item.address}:${snapshot.port}`);
      if (hostUrls.length === 0) throw new Error("No LAN IPv4 address is available. Use Supabase online or configure a relay before generating a campaign code.");
      transport = { mode: "lan", hostUrls, sessionCode: snapshot.sessionCode, certificateFingerprint: snapshot.tlsFingerprint };
    }
    const returnCode = await this.dataRepository.issueCampaignReturnCode(campaignId, campaignPlayerId);
    return encodeCampaignJoinCode({ version: 1, returnCode, displayName: campaignPlayer.displayName, transport });
  }
  async connectPlayerViaCampaignCode(code) {
    const payload = parseCampaignJoinCode(code);
    const returnCode = payload.returnCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const { transport, displayName } = payload;
    if (transport.mode === "supabase") {
      await this.connectPlayerViaSupabase(JSON.stringify(transport.invite), displayName, returnCode);
      return;
    }
    if (transport.mode === "relay") {
      await this.connectPlayerViaRelay({
        relayUrl: transport.relayUrl,
        roomId: transport.roomId,
        playerToken: transport.playerToken,
        hostPort: transport.hostPort,
        hostFingerprint: transport.hostFingerprint,
        sessionCode: transport.sessionCode,
        displayName,
        campaignReturnCode: returnCode
      });
      return;
    }
    let lastError = null;
    for (const hostUrl of transport.hostUrls) {
      try {
        await this.playerClient.connect({
          hostUrl,
          sessionCode: transport.sessionCode,
          displayName,
          certificateFingerprint: transport.certificateFingerprint,
          campaignReturnCode: returnCode
        });
        this.relayPlayerConnection = null;
        return;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Could not connect to the GM using the campaign entry code.");
  }
  async stopHost() {
    const stoppedInvite = this.supabaseHostInvite;
    await this.supabaseHostBridge?.stop(true);
    this.supabaseHostBridge = null;
    this.supabaseHostInvite = null;
    if (stoppedInvite) {
      await this.dataRepository.clearSupabaseHostInvite(stoppedInvite.projectUrl);
      this.unlockedSupabaseHostInvite = null;
      await this.dataRepository.clearSupabaseOutboxForRoom(stoppedInvite.roomId);
    }
    await this.relayAgent?.stop();
    this.relayAgent = null;
    this.relayRoomCredentials = null;
    await this.hostServer.stop();
    this.activeHostCampaignId = null;
  }
  getRelayAgentSnapshot() {
    return this.relayAgent?.getSnapshot() ?? null;
  }
  getRelayRoomCredentials() {
    return this.relayRoomCredentials ? { ...this.relayRoomCredentials } : null;
  }
  getRelayPlayerConnection() {
    return this.relayPlayerConnection ? { ...this.relayPlayerConnection } : null;
  }
  clearRelayPlayerConnection() {
    this.relayPlayerConnection = null;
  }
  async connectPlayerViaRelay(input) {
    const transport = await createPlayerRelaySocket({
      relayUrl: input.relayUrl,
      roomId: input.roomId,
      playerToken: input.playerToken,
      hostPort: input.hostPort,
      hostFingerprint: input.hostFingerprint
    });
    await this.playerClient.connect({
      hostUrl: `wss://127.0.0.1:${input.hostPort}/ws`,
      certificateFingerprint: input.hostFingerprint,
      sessionCode: input.sessionCode,
      displayName: input.displayName,
      ...input.campaignReturnCode ? { campaignReturnCode: input.campaignReturnCode } : {},
      transport
    });
    this.relayPlayerConnection = {
      relayUrl: input.relayUrl,
      roomId: input.roomId,
      playerToken: input.playerToken,
      hostPort: input.hostPort,
      hostFingerprint: input.hostFingerprint
    };
  }
  async resumePlayerViaRelay(input) {
    const transport = await createPlayerRelaySocket({
      relayUrl: input.relayUrl,
      roomId: input.roomId,
      playerToken: input.playerToken,
      hostPort: input.hostPort,
      hostFingerprint: input.hostFingerprint
    });
    await this.playerClient.resume(
      `wss://127.0.0.1:${input.hostPort}/ws`,
      input.resumeToken,
      input.hostFingerprint,
      transport
    );
    this.relayPlayerConnection = {
      relayUrl: input.relayUrl,
      roomId: input.roomId,
      playerToken: input.playerToken,
      hostPort: input.hostPort,
      hostFingerprint: input.hostFingerprint
    };
  }
  async rotateSavedHostTlsIdentity(passphrase) {
    if (this.hostServer.running) throw new Error("Stop the GM host before rotating its TLS identity.");
    if (!this.dataRepository.hasSavedHostTlsIdentity()) throw new Error("There is no saved host TLS identity to rotate.");
    await this.dataRepository.unlockHostTlsIdentity(passphrase);
    const next = createEphemeralTlsIdentity();
    await this.dataRepository.saveHostTlsIdentity(next, passphrase);
    return next.fingerprint;
  }
  async resumeSavedConnection(passphrase, hostUrlOverride, certificateFingerprintOverride) {
    const credential = await this.dataRepository.unlockResumeCredential(passphrase);
    if (!credential) throw new Error("No encrypted player reconnection credential is saved on this computer.");
    this.setResumeCredentialProtection(true, passphrase);
    await this.playerClient.resume(
      hostUrlOverride?.trim() || credential.hostUrl,
      credential.resumeToken,
      certificateFingerprintOverride?.trim() || credential.certificateFingerprint
    );
  }
  async clearSavedResumeCredential() {
    await this.dataRepository.clearResumeCredential();
    this.setResumeCredentialProtection(false, "");
  }
  createView(leaf, viewType = DICE_TOGETHER_VIEW_TYPE) {
    return new DiceTogetherView(leaf, {
      getLanguage: () => this.settings.language,
      getCustomRelayUrl: () => this.settings.customRelayUrl,
      saveCustomRelayUrl: async (value) => {
        this.settings.customRelayUrl = value;
        await this.saveSettings();
      },
      getForgeApi: () => this.getForgeApi(),
      syncTrustedTemplates: async (selectedTemplateIds) => {
        const api = this.getForgeApi();
        if (!api) throw new Error("Install Statblock Forge 0.5.14 or newer on the GM computer to select session Templates.");
        const contracts = await loadSelectedTemplateContracts(api, selectedTemplateIds);
        return this.hostServer.syncTrustedTemplateContracts(contracts);
      },
      getCharacterAlias: (localCharacterId) => this.dataRepository.getOrCreateCharacterAlias(localCharacterId),
      onCustomDicePoolRequest: (requestId) => this.trackCustomDicePoolRequest(requestId),
      hasSavedResumeCredential: () => this.dataRepository.hasSavedResumeCredential(),
      hasSavedHostTlsIdentity: () => this.dataRepository.hasSavedHostTlsIdentity(),
      isSupabaseConfigured: () => this.isSupabaseConfigured(),
      hasSavedSupabaseHostInvite: () => this.hasSavedSupabaseHostInvite(),
      getSupabaseRoomInvite: () => this.getSupabaseRoomInvite(),
      createSupabasePlayerInvite: () => this.createAdditionalSupabaseInvite(),
      revokeSupabasePlayerInvite: (inviteToken) => this.revokeSupabaseInvite(inviteToken),
      getPendingRestOperations: () => this.hostServer.getPendingRestOperations(),
      retryPendingRestDeliveries: () => this.hostServer.retryPendingRestDeliveries(),
      getSupabaseOutboxStatus: () => {
        const invite = this.supabaseHostBridge?.getInvitation() ?? this.supabaseHostInvite ?? this.unlockedSupabaseHostInvite;
        const items = invite ? this.dataRepository.listSupabaseOutbox(invite.roomId) : [];
        const oldest = items.reduce((value, item) => value === null ? item.createdAt : Math.min(value, item.createdAt), null);
        const lastError = [...items].sort((a, b) => b.createdAt - a.createdAt).find((item) => item.lastError)?.lastError ?? null;
        return {
          roomActive: Boolean(this.supabaseHostBridge && invite),
          transportConnected: this.supabaseHostBridge?.isConnected ?? false,
          pending: items.length,
          failed: items.filter((item) => item.attempts > 0).length,
          oldestCreatedAt: oldest,
          lastError
        };
      },
      retrySupabaseOutbox: async () => {
        if (!this.supabaseHostBridge) throw new Error("The online room is not active. Resume the GM room before retrying cloud synchronization.");
        await this.supabaseHostBridge.flushPendingOutbox();
      },
      startHost: (port, persistent, passphrase, selectedTemplateIds, relay, online, campaignId) => this.startHostWithIdentity(port, persistent, passphrase, selectedTemplateIds, relay, online, campaignId),
      getCampaigns: () => this.dataRepository.getCampaigns(),
      getActiveCampaignId: () => this.dataRepository.getActiveCampaignId(),
      setActiveCampaignId: (campaignId) => this.dataRepository.setActiveCampaignId(campaignId),
      createCampaign: (name) => this.dataRepository.createCampaign(name),
      saveCampaign: (campaign) => this.dataRepository.saveCampaign(campaign),
      deleteCampaign: (campaignId) => this.dataRepository.deleteCampaign(campaignId),
      addCampaignPlayer: (campaignId, player) => this.dataRepository.addCampaignPlayer(campaignId, player),
      removeCampaignPlayer: (campaignId, playerId) => this.dataRepository.removeCampaignPlayer(campaignId, playerId),
      issueCampaignReturnCode: (campaignId, playerEntryId) => this.issueCampaignJoinCode(campaignId, playerEntryId),
      connectViaCampaignCode: (code) => this.connectPlayerViaCampaignCode(code),
      connectViaSupabase: (inviteText, displayName) => this.connectPlayerViaSupabase(inviteText, displayName),
      resumeViaSupabase: (inviteText, resumeToken, displayName) => this.resumePlayerViaSupabase(inviteText, resumeToken, displayName),
      stopHost: () => this.stopHost(),
      getRelayAgentSnapshot: () => this.getRelayAgentSnapshot(),
      getRelayRoomCredentials: () => this.getRelayRoomCredentials(),
      getRelayPlayerConnection: () => this.getRelayPlayerConnection(),
      clearRelayPlayerConnection: () => this.clearRelayPlayerConnection(),
      connectViaRelay: (input) => this.connectPlayerViaRelay(input),
      resumeViaRelay: (input) => this.resumePlayerViaRelay(input),
      rotateHostTlsIdentity: (passphrase) => this.rotateSavedHostTlsIdentity(passphrase),
      resumeSavedConnection: (passphrase) => this.resumeSavedConnection(passphrase),
      clearSavedResumeCredential: () => this.clearSavedResumeCredential(),
      setResumeCredentialProtection: (enabled, passphrase) => this.setResumeCredentialProtection(enabled, passphrase),
      hostServer: this.hostServer,
      playerClient: this.playerClient,
      notify: (message) => this.app.workspace.trigger("dice-roll-together:notice", message)
    }, viewType);
  }
  /** Returns whether this DRT instance can receive a Forge roll right now. */
  canAcceptForgeDiceRoll() {
    const player = this.playerClient?.getSnapshot();
    return player?.state === "connected" && player.role === "player" || this.hostServer?.getSnapshot().running === true;
  }
  /** Public Forge bridge: player rolls are sent by Template identity and character values only; the GM owns the executable Template and Dice Set. */
  async handleForgeDiceFieldRoll(request) {
    const characterPath = typeof request?.characterPath === "string" ? request.characterPath.trim() : "";
    const fieldKey = typeof request?.fieldKey === "string" ? request.fieldKey.trim() : "";
    const linkFormula = typeof request?.formula === "string" ? request.formula.trim() : "";
    const requestedFieldLabel = typeof request?.fieldLabel === "string" ? request.fieldLabel.trim().slice(0, 80) : "";
    const forceLinkFormula = request?.forceLinkFormula === true;
    const prependTemplateDefaultDice = request?.prependTemplateDefaultDice === true;
    const requestedAdvantage = request?.requestedAdvantage;
    if (request?.forceLinkFormula !== void 0 && typeof request.forceLinkFormula !== "boolean" || request?.prependTemplateDefaultDice !== void 0 && typeof request.prependTemplateDefaultDice !== "boolean" || prependTemplateDefaultDice && !forceLinkFormula || requestedAdvantage !== void 0 && requestedAdvantage !== "advantage" && requestedAdvantage !== "disadvantage") return false;
    if (!characterPath || characterPath.length > 2048 || characterPath.startsWith("template-preview:") || !fieldKey || fieldKey.length > 100 || !linkFormula || linkFormula.length > 500) return false;
    const playerState = this.playerClient.getSnapshot();
    const playerConnected = playerState.state === "connected" && playerState.role === "player";
    const hostRunning = this.hostServer.getSnapshot().running;
    if (!playerConnected && !hostRunning) return false;
    const api = this.getForgeApi();
    if (!api) throw new Error("Statblock Forge must be active to roll directly from its character sheet.");
    const closeWaiting = playerConnected ? showRollWaitingOverlay(
      t("Waiting for the GM\u2026", this.settings.language),
      t("Your roll was sent to the GM. The result will appear automatically. Please do not click again.", this.settings.language)
    ) : null;
    try {
      if (playerConnected && api.readCharacterTemplateIdentity) {
        const [identity, characters2] = await Promise.all([
          api.readCharacterTemplateIdentity(characterPath),
          api.listCharacters()
        ]);
        if (!identity) throw new Error("The selected Forge statblock is no longer available or has no valid Template link.");
        const character2 = characters2.find((item) => item.id === characterPath);
        if (!character2) throw new Error("Could not identify the character for this Forge statblock.");
        const characterId2 = await this.dataRepository.getOrCreateCharacterAlias(characterPath);
        if (!forceLinkFormula) {
          const prepared = await api.prepareDiceFieldRoll(characterPath, fieldKey);
          if (prepared) {
            if (prepared.fieldKey !== fieldKey || prepared.templateId !== identity.templateId) {
              throw new Error("The character or Template changed while preparing the roll. Refresh the statblock and try again.");
            }
            const entry2 = await this.playerClient.requestVerifiedDiceFieldRollAndWait({
              characterId: characterId2,
              characterName: character2.name,
              fieldKey,
              sourceRevision: identity.revision,
              templateId: identity.templateId,
              referenceValues: prepared.referenceValues,
              visibility: "public",
              ...requestedAdvantage ? { requestedAdvantage } : {}
            });
            if (!entry2) throw new Error("The GM accepted the roll without returning a player-visible result.");
            this.presentForgeDiceRollResult(api, characterPath, character2.name, prepared.label, entry2);
            return true;
          }
        }
        const fieldLabel3 = requestedFieldLabel || (fieldKey === FORGE_GENERIC_ROLL_LINK_FIELD_KEY ? "Statblock roll" : fieldKey);
        const entry = await this.playerClient.requestVerifiedDiceFieldRollAndWait({
          characterId: characterId2,
          characterName: character2.name,
          fieldKey,
          sourceRevision: identity.revision,
          templateId: identity.templateId,
          referenceValues: {},
          visibility: "public",
          linkFormula,
          linkLabel: fieldLabel3,
          ...prependTemplateDefaultDice ? { prependTemplateDefaultDice: true } : {},
          ...requestedAdvantage ? { requestedAdvantage } : {}
        });
        if (!entry) throw new Error("The GM accepted the roll without returning a player-visible result.");
        this.presentForgeDiceRollResult(api, characterPath, character2.name, fieldLabel3, entry);
        return true;
      }
      const [snapshot, characters] = await Promise.all([api.readCharacter(characterPath), api.listCharacters()]);
      if (!snapshot) throw new Error("The selected Forge statblock is no longer available.");
      const contract = await api.getTemplateRollContract(snapshot.templateId);
      if (!contract || contract.templateId !== snapshot.templateId || contract.fingerprint !== snapshot.templateFingerprint || fieldKey !== FORGE_GENERIC_ROLL_LINK_FIELD_KEY && !contract.fieldKeys.includes(fieldKey)) {
        throw new Error("The character or Template changed, or the clicked Field is not in the selected Template. Refresh the statblock and try again.");
      }
      const character = characters.find((item) => item.id === characterPath);
      if (!character) throw new Error("Could not identify the character for this Forge statblock.");
      const characterId = await this.dataRepository.getOrCreateCharacterAlias(characterPath);
      const requestId = globalThis.crypto.randomUUID();
      const diceField = contract.diceFields.find((item) => item.fieldKey === fieldKey);
      if (diceField && !forceLinkFormula) {
        const prepared = await api.prepareDiceFieldRoll(characterPath, fieldKey);
        if (!prepared || prepared.fieldKey !== fieldKey || prepared.templateId !== contract.templateId) {
          throw new Error("The character or Template changed while preparing the roll. Refresh the statblock and try again.");
        }
        if (playerConnected) {
          const entry = await this.playerClient.requestVerifiedDiceFieldRollAndWait({
            characterId,
            characterName: character.name,
            fieldKey,
            sourceRevision: snapshot.revision,
            templateId: prepared.templateId,
            ...prepared.templateFingerprint ? { templateFingerprint: prepared.templateFingerprint } : {},
            referenceValues: prepared.referenceValues,
            visibility: "public",
            ...requestedAdvantage ? { requestedAdvantage } : {}
          });
          if (!entry) throw new Error("The GM accepted the roll without returning a player-visible result.");
          this.presentForgeDiceRollResult(api, characterPath, character.name, prepared.label, entry);
          return true;
        }
        await this.hostServer.rollDiceFieldAsGM({
          requestId,
          characterId,
          characterName: character.name,
          fieldKey,
          templateId: prepared.templateId,
          templateFingerprint: contract.fingerprint,
          referenceValues: prepared.referenceValues,
          localCharacterPath: characterPath,
          ...requestedAdvantage ? { requestedAdvantage } : {}
        });
        new Notice(`Rolagem \u201C${prepared.label}\u201D publicada na sess\xE3o.`);
        return true;
      }
      const field = contract.fields.find((item) => item.key === fieldKey);
      const fieldLabel2 = typeof field?.label === "string" && field.label.trim() ? field.label.trim() : requestedFieldLabel || (fieldKey === FORGE_GENERIC_ROLL_LINK_FIELD_KEY ? "Statblock roll" : fieldKey);
      if (playerConnected) {
        const entry = await this.playerClient.requestVerifiedDiceFieldRollAndWait({
          characterId,
          characterName: character.name,
          fieldKey,
          sourceRevision: snapshot.revision,
          templateId: contract.templateId,
          templateFingerprint: contract.fingerprint,
          referenceValues: {},
          visibility: "public",
          linkFormula,
          linkLabel: fieldLabel2,
          ...prependTemplateDefaultDice ? { prependTemplateDefaultDice: true } : {},
          ...requestedAdvantage ? { requestedAdvantage } : {}
        });
        if (!entry) throw new Error("The GM accepted the roll without returning a player-visible result.");
        this.presentForgeDiceRollResult(api, characterPath, character.name, fieldLabel2, entry);
        return true;
      }
      await this.hostServer.rollForgeLinkAsGM({
        requestId,
        characterId,
        characterName: character.name,
        fieldKey,
        formula: linkFormula,
        linkLabel: fieldLabel2,
        ...prependTemplateDefaultDice ? { prependTemplateDefaultDice: true } : {},
        ...requestedAdvantage ? { requestedAdvantage } : {},
        templateId: contract.templateId,
        templateFingerprint: contract.fingerprint,
        localCharacterPath: characterPath
      });
      new Notice(`Rolagem \u201C${linkFormula}\u201D publicada na sess\xE3o.`);
      return true;
    } finally {
      closeWaiting?.();
    }
  }
  trackCustomDicePoolRequest(requestId) {
    if (!requestId) return;
    this.pendingCustomDicePoolRollIds.add(requestId);
    while (this.pendingCustomDicePoolRollIds.size > 100) {
      const oldest = this.pendingCustomDicePoolRollIds.values().next().value;
      if (!oldest) break;
      this.pendingCustomDicePoolRollIds.delete(oldest);
    }
  }
  presentCustomDicePoolResult(entry) {
    const api = this.getForgeApi();
    const localCharacterId = this.dataRepository.getLocalCharacterId(entry.characterId);
    if (api && localCharacterId) {
      this.presentForgeDiceRollResult(api, localCharacterId, entry.characterName, entry.label, entry);
      return;
    }
    const dice = entry.result.rolls.map((die) => `${die.value}${die.die}`).join(", ");
    new Notice(`${entry.label}: ${entry.result.total}${dice ? ` (${dice})` : ""}`, 1e4);
  }
  presentForgeDiceRollResult(api, characterPath, characterName, fieldLabel2, entry) {
    const result = entry.result;
    if (api.showDiceRollTogetherResult) {
      try {
        api.showDiceRollTogetherResult({
          characterPath,
          characterName,
          playerName: entry.playerName,
          fieldLabel: fieldLabel2,
          result: {
            // Reuse the host event identity so the visible result is the same
            // result recorded in the shared log, not a newly-created roll.
            id: entry.eventId,
            timestamp: entry.createdAt,
            formula: result.formula,
            rolls: result.rolls.map((die) => ({ ...die })),
            modifiers: result.modifiers,
            total: result.total,
            ...result.linear === false ? { linear: false } : {},
            ...result.crit === "high" || result.crit === "low" ? { crit: result.crit } : { crit: null },
            ...result.diceSet ? { diceSet: { ...result.diceSet } } : {},
            ...result.advantage ? { advantage: result.advantage } : {}
          }
        });
        return;
      } catch (error) {
        console.error("[Dice Roll Together] Forge could not open the returned roll result:", error);
      }
    }
    const dice = result.rolls.map((die) => `${die.value}${die.die}`).join(", ");
    new Notice(`${fieldLabel2}: ${result.total}${dice ? ` (${dice})` : ""}`, 1e4);
  }
  getForgeApi() {
    const pluginManager = this.app.plugins;
    const forgePlugin = pluginManager.plugins?.[STATBLOCK_FORGE_PLUGIN_ID];
    if (!forgePlugin || typeof forgePlugin !== "object") return null;
    const provider = forgePlugin;
    if (typeof provider.getDiceRollTogetherApi !== "function") return null;
    try {
      const api = provider.getDiceRollTogetherApi();
      return isCompatibleForgeApi(api) ? api : null;
    } catch {
      return null;
    }
  }
  async activateView() {
    const leaves = this.app.workspace.getLeavesOfType(DICE_TOGETHER_VIEW_TYPE);
    const leaf = leaves[0] ?? this.app.workspace.getLeaf("tab");
    if (!leaf) return;
    if (leaves.length === 0) {
      await leaf.setViewState({ type: DICE_TOGETHER_VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
    this.app.workspace.trigger("dice-roll-together:opened", t("Ready", this.settings.language));
  }
};
var DiceRollTogetherSettingTab = class extends import_obsidian2.PluginSettingTab {
  plugin;
  statusEl = null;
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    this.statusEl = null;
    containerEl.empty();
    new import_obsidian2.Setting(containerEl).setName("Dice Roll Together").setHeading();
    new import_obsidian2.Setting(containerEl).setName("Online sessions \u2014 guided setup").setHeading();
    containerEl.createEl("p", { text: "LAN sessions and local campaigns do not need Supabase. This one-time setup is only for online sessions. The plugin cannot create database objects automatically with a public key, so it prepares the safe SQL and opens the correct dashboard page for you." });
    new import_obsidian2.Setting(containerEl).setName("Step 0 \u2014 Create or open a Supabase project").setDesc("Optional if you already have a project.").addButton((button2) => button2.setButtonText("Open Supabase dashboard").onClick(() => window.open("https://supabase.com/dashboard", "_blank", "noopener,noreferrer")));
    new import_obsidian2.Setting(containerEl).setName("Supabase Project URL").setDesc("Paste the Project URL shown in your Supabase project API settings.").addText((text) => text.setPlaceholder("https://your-project.supabase.co").setValue(this.plugin.settings.supabaseUrl).onChange(async (value) => {
      this.plugin.settings.supabaseUrl = value.trim();
      await this.plugin.saveSettings();
    }));
    new import_obsidian2.Setting(containerEl).setName("Publishable / anon key").setDesc("Use the public publishable key (sb_publishable_\u2026) or legacy anon key. Never use a secret or service_role key.").addText((text) => {
      text.inputEl.type = "password";
      text.inputEl.autocomplete = "off";
      text.setPlaceholder("sb_publishable_\u2026 or legacy anon key").setValue(this.plugin.settings.supabasePublicKey).onChange(async (value) => {
        this.plugin.settings.supabasePublicKey = value.trim();
        await this.plugin.saveSettings();
      });
    });
    const setupStatus = containerEl.createEl("p", { cls: "setting-item-description" });
    setupStatus.setText("Step 1: enter the Project URL and public key above, then test the connection.");
    const reportStatus = (message, success = null) => {
      setupStatus.setText(message);
      setupStatus.removeClass("drt-setting-success", "drt-setting-error");
      if (success === true) setupStatus.addClass("drt-setting-success");
      if (success === false) setupStatus.addClass("drt-setting-error");
    };
    new import_obsidian2.Setting(containerEl).setName("Step 1 \u2014 Check connection and database").setDesc("Checks Supabase Auth, the Data API and the installed Dice Roll Together schema version. Does not create an account or change your database.").addButton((button2) => button2.setButtonText("Check setup").setCta().onClick(async () => {
      button2.setButtonText("Checking\u2026");
      button2.setDisabled(true);
      try {
        const message = await this.plugin.testSupabaseConnection();
        const ready = /database schema v6 are ready/i.test(message);
        reportStatus(message, ready);
      } catch (error) {
        reportStatus(error instanceof Error ? error.message : String(error), false);
      } finally {
        button2.setButtonText("Check setup");
        button2.setDisabled(false);
      }
    }));
    new import_obsidian2.Setting(containerEl).setName("Step 2 \u2014 Copy database setup").setDesc("Copies the latest, repeatable SQL setup/upgrade script. It creates the required tables, functions and private-channel policies. Running it again does not delete existing room history.").addButton((button2) => button2.setButtonText("Copy setup SQL").onClick(async () => {
      button2.setButtonText("Copying\u2026");
      button2.setDisabled(true);
      try {
        await copyTextToClipboard(SUPABASE_SETUP_SQL);
        reportStatus("Setup SQL copied. Open the SQL Editor, paste the script and click Run. Then return here and check the setup again.", true);
      } catch (error) {
        reportStatus(error instanceof Error ? error.message : String(error), false);
      } finally {
        button2.setButtonText("Copy setup SQL");
        button2.setDisabled(false);
      }
    }));
    new import_obsidian2.Setting(containerEl).setName("Step 3 \u2014 Open your Supabase SQL Editor").setDesc("Opens the SQL Editor for the project in the URL above. Paste the copied script and click Run. The plugin cannot run schema changes using a public key.").addButton((button2) => button2.setButtonText("Open SQL Editor").setCta().onClick(() => {
      const url = this.plugin.getSupabaseDashboardUrl("sql/new");
      if (!url) {
        reportStatus("Could not derive the project reference from this URL. Open your Supabase project manually and select SQL Editor.", false);
        window.open("https://supabase.com/dashboard", "_blank", "noopener,noreferrer");
        return;
      }
      window.open(url, "_blank", "noopener,noreferrer");
      reportStatus("SQL Editor opened. Paste the setup script and click Run. Existing room history is preserved.", null);
    }));
    new import_obsidian2.Setting(containerEl).setName("Step 4 \u2014 Verify the setup").setDesc("After SQL Editor reports Success, click Check setup again. A successful result reports database schema v6.").addButton((button2) => button2.setButtonText("Check again").onClick(async () => {
      button2.setButtonText("Checking\u2026");
      button2.setDisabled(true);
      try {
        const message = await this.plugin.testSupabaseConnection();
        const ready = /database schema v6 are ready/i.test(message);
        reportStatus(message, ready);
      } catch (error) {
        reportStatus(error instanceof Error ? error.message : String(error), false);
      } finally {
        button2.setButtonText("Check again");
        button2.setDisabled(false);
      }
    }));
    const authHelp = containerEl.createEl("details", { cls: "drt-settings-help" });
    authHelp.open = true;
    authHelp.createEl("summary", { text: "Required dashboard setting 1 \u2014 Enable Anonymous Sign-Ins" });
    authHelp.createEl("p", { text: "In Supabase, open Authentication \u2192 Sign In / Providers and enable Anonymous Sign-Ins. Players do not need to create Supabase accounts; the plugin uses anonymous identities." });
    new import_obsidian2.Setting(authHelp).setName("Open Authentication settings").setDesc("Available when the Project URL is a standard *.supabase.co URL.").addButton((button2) => button2.setButtonText("Open Auth settings").onClick(() => {
      const url = this.plugin.getSupabaseDashboardUrl("auth/providers");
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      else reportStatus("Open your Supabase project manually and navigate to Authentication \u2192 Sign In / Providers.", false);
    }));
    const realtimeHelp = containerEl.createEl("details", { cls: "drt-settings-help" });
    realtimeHelp.open = true;
    realtimeHelp.createEl("summary", { text: "Required dashboard setting 2 \u2014 Make Realtime Channels Private" });
    realtimeHelp.createEl("p", { text: "In Supabase Realtime settings, turn off \u201CAllow public access\u201D (private channels only). Dice Roll Together relies on the SQL policies to restrict room requests, events and player-specific messages. Do not make room tables or channels public." });
    const vaultHelp = containerEl.createEl("details", { cls: "drt-settings-help" });
    vaultHelp.createEl("summary", { text: "Optional \u2014 Encrypted online identity" });
    vaultHelp.createEl("p", { text: "Encrypts the anonymous Supabase Auth refresh token and saved GM room invitation on this computer with AES-256-GCM. The passphrase remains local and must be entered again after restarting Obsidian. Without it, cloud sign-in is temporary." });
    const vaultPassphrase = containerEl.createEl("input", { type: "password", cls: "setting-item-control" });
    vaultPassphrase.placeholder = "Local passphrase (12+ characters)";
    vaultPassphrase.autocomplete = "new-password";
    new import_obsidian2.Setting(vaultHelp).setName("Unlock / remember online identity").setDesc("Local encryption only. Never sent to Supabase.").addButton((button2) => button2.setButtonText("Unlock vault").onClick(async () => {
      button2.setButtonText("Unlocking\u2026");
      button2.setDisabled(true);
      try {
        const message = await this.plugin.unlockSupabaseSessionVault(vaultPassphrase.value);
        reportStatus(message, true);
      } catch (error) {
        reportStatus(error instanceof Error ? error.message : String(error), false);
      } finally {
        button2.setButtonText("Unlock vault");
        button2.setDisabled(false);
      }
    })).addButton((button2) => button2.setButtonText("Lock").onClick(() => {
      this.plugin.forgetSupabaseSessionVault();
      vaultPassphrase.value = "";
    }));
    new import_obsidian2.Setting(containerEl).setName("Advanced connection").setHeading();
    new import_obsidian2.Setting(containerEl).setName("Custom relay URL").setDesc("Optional self-hosted WSS relay address. Most users should leave this empty.").addText((text) => text.setPlaceholder("wss://relay.example.com").setValue(this.plugin.settings.customRelayUrl).onChange(async (value) => {
      this.plugin.settings.customRelayUrl = value.trim();
      await this.plugin.saveSettings();
    }));
    const docs = containerEl.createEl("p", { cls: "setting-item-description" });
    docs.setText("LAN sessions and local campaigns work without Supabase. Online sessions require the one-time database setup and both required dashboard settings above.");
  }
};
