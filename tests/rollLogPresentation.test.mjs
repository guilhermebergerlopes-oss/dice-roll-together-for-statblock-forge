import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getRollLogPrimaryText, isSharedRollLogEntry } from '../src/roll-log/model.ts';

test('Roll Log prefers a non-empty Field label over the formula', () => {
  assert.deepEqual(
    getRollLogPrimaryText({ label: 'Strength Check', formula: '2d20kh1+4' }),
    { kind: 'label', text: 'Strength Check' },
  );
});

test('Roll Log falls back to the formula when the label is empty', () => {
  assert.deepEqual(
    getRollLogPrimaryText({ label: '', formula: '2d20kh1+4' }),
    { kind: 'formula', text: '2d20kh1+4' },
  );
});

test('Roll Log treats whitespace-only labels as missing', () => {
  assert.deepEqual(
    getRollLogPrimaryText({ label: '   ', formula: '1d20+3' }),
    { kind: 'formula', text: '1d20+3' },
  );
});


test('Roll Log keeps the formula in a collapsed disclosure for every roll', async () => {
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /node\('details', 'drt-roll-formula-disclosure'\)/);
  assert.match(source, /node\('summary', '', t\('Show formula', this\.language\)\)/);
  assert.match(source, /node\('code', 'drt-roll-formula', entry\.formula\)/);
  assert.doesNotMatch(source, /formulaDisclosure\.open\s*=\s*true/);
});

test('Roll Log has English and Brazilian Portuguese formula disclosure labels', async () => {
  const source = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.match(source, /'Show formula': \{ en: 'Show formula', 'pt-BR': 'Mostrar fórmula' \}/);
});

test('Roll Log displays the GM-evaluated Post-Roll success result and its rule detail', async () => {
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /entry\.result\.postRoll\.successes/);
  assert.match(source, /entry\.result\.postRoll\.rules\.forEach/);
  assert.match(source, /rule\.selectedDiceIndices/);
  assert.match(source, /rule\.consumedDiceIndices/);
  assert.match(source, /rule\.groups/);
  assert.match(source, /drt-roll-postroll-rule/);
  assert.match(source, /drt-roll-postroll-die-chip/);
  assert.match(source, /t\('Consumed dice', this\.language\)/);
  assert.match(source, /t\('Remaining dice', this\.language\)/);
  const localization = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.match(localization, /'Post-roll successes': \{ en: 'Post-roll successes', 'pt-BR': 'Sucessos pós-rolagem' \}/);
});


test('Roll Log validates Post-Roll result summaries before accepting shared entries', () => {
  const entry = {
    eventId: 'event-1', requestId: 'request-1', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Attack', formula: '2d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '2d10', total: 12, rolls: [],
      postRoll: { successes: 4, netSuccesses: 4, diceCount: 2, consumedDice: 2, remainingDice: 0, rules: [
        { id: 'double-tens', type: 'matching-sets', successes: 4, detail: '1 set(s) of 2 matching 10', consumedDice: 2, inputDice: 2, remainingDice: 0 },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const invalidConsumption = structuredClone(entry);
  invalidConsumption.result.postRoll.rules[0].consumedDice = -1;
  assert.equal(isSharedRollLogEntry(invalidConsumption), false);
  const tampered = structuredClone(entry);
  tampered.result.postRoll.rules[0].type = 'unknown';
  assert.equal(isSharedRollLogEntry(tampered), false);
});


test('Roll Log validates selected dice indexes and logical groups against the original roll', () => {
  const entry = {
    eventId: 'event-structured', requestId: 'request-structured', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Attack', formula: '3d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '3d10', total: 15, rolls: [
        { die: 'd10', value: 5, max: 10 }, { die: 'd10', value: 5, max: 10 }, { die: 'd10', value: 5, max: 10 },
      ],
      postRoll: { successes: 2, netSuccesses: 2, diceCount: 3, consumedDice: 2, remainingDice: 1, rules: [
        { id: 'pair', type: 'matching-sets', successes: 2, detail: 'One pair', consumedDice: 2, inputDice: 3, remainingDice: 1,
          selectedDiceIndices: [0, 1], consumedDiceIndices: [0, 1], groups: [[0, 1]] },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const invalidIndex = structuredClone(entry);
  invalidIndex.result.postRoll.rules[0].selectedDiceIndices = [0, 3];
  assert.equal(isSharedRollLogEntry(invalidIndex), false);
  const invalidGroup = structuredClone(entry);
  invalidGroup.result.postRoll.rules[0].groups = [[0, -1]];
  assert.equal(isSharedRollLogEntry(invalidGroup), false);
});

test('Roll Log displays critical outcome counts and dice excluded by per-rule filters', async () => {
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /rule\.criticalSuccessDice/);
  assert.match(source, /rule\.criticalFailureDice/);
  assert.match(source, /rule\.filteredOutDiceIndices/);
  assert.match(source, /'critical-outcomes': 'Critical successes and failures'/);
  const localization = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.match(localization, /'Filtered out': \{ en: 'Filtered out', 'pt-BR': 'Excluídos pelo filtro' \}/);
});

test('Roll Log accepts valid critical-outcome metrics and filtered dice indexes, but rejects invalid counts', () => {
  const entry = {
    eventId: 'event-critical', requestId: 'request-critical', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Check', formula: '4d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '4d10', total: 21, rolls: [
        { die: 'd10', value: 10, max: 10 }, { die: 'd10', value: 8, max: 10 },
        { die: 'd10', value: 2, max: 10 }, { die: 'd10', value: 1, max: 10 },
      ],
      postRoll: { successes: 0, netSuccesses: 0, diceCount: 4, consumedDice: 0, remainingDice: 4, rules: [
        { id: 'outcomes', type: 'critical-outcomes', successes: 0, detail: '1 critical success, 1 success, 1 failure, 1 critical failure',
          consumedDice: 0, inputDice: 4, remainingDice: 4, consideredDice: 4, filteredOutDiceIndices: [],
          criticalSuccessDice: 1, normalSuccessDice: 1, failureDice: 1, criticalFailureDice: 1,
          selectedDiceIndices: [0, 1, 2, 3], consumedDiceIndices: [], groups: [[0], [1], [2], [3]] },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const invalid = structuredClone(entry);
  invalid.result.postRoll.rules[0].criticalFailureDice = 501;
  assert.equal(isSharedRollLogEntry(invalid), false);
  const badFilterIndex = structuredClone(entry);
  badFilterIndex.result.postRoll.rules[0].filteredOutDiceIndices = [4];
  assert.equal(isSharedRollLogEntry(badFilterIndex), false);
});

test('Roll Log accepts and renders per-die explanations for Post-Roll decisions', async () => {
  const entry = {
    eventId: 'event-die-trace', requestId: 'request-die-trace', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Pool', formula: '3d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '3d10', total: 20, rolls: [
        { die: 'd10', value: 10, max: 10 }, { die: 'd10', value: 8, max: 10 }, { die: 'd10', value: 2, max: 10 },
      ],
      postRoll: { successes: 3, netSuccesses: 3, diceCount: 3, consumedDice: 1, remainingDice: 2, rules: [
        { id: 'classify', type: 'critical-outcomes', successes: 3, detail: '1 critical success, 1 success, 1 failure, 0 critical failures', consumedDice: 1, inputDice: 3, remainingDice: 2,
          dieTrace: [
            { dieIndex: 0, outcome: 'critical-success', reason: 'Matched critical success', consumed: true },
            { dieIndex: 1, outcome: 'success', reason: 'Matched success', consumed: false },
            { dieIndex: 2, outcome: 'failure', reason: 'Matched failure', consumed: false },
          ] },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /rule\.dieTrace/);
  assert.match(source, /t\('Die decisions', this\.language\)/);
  assert.match(source, /chip\.title = trace\.reason/);
  const invalid = structuredClone(entry);
  invalid.result.postRoll.rules[0].dieTrace[0].dieIndex = 3;
  assert.equal(isSharedRollLogEntry(invalid), false);
  const duplicate = structuredClone(entry);
  duplicate.result.postRoll.rules[0].dieTrace[1].dieIndex = 0;
  assert.equal(isSharedRollLogEntry(duplicate), false);
});

test('Roll Log validates and displays whether a sum-combination search was optimal or budget-limited', async () => {
  const entry = {
    eventId: 'event-search', requestId: 'request-search', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Pool', formula: '30d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '30d10', total: 150, rolls: Array.from({ length: 30 }, (_, i) => ({ die: 'd10', value: i % 10 + 1, max: 10 })),
      postRoll: { successes: 2, netSuccesses: 2, diceCount: 30, consumedDice: 0, remainingDice: 30, rules: [
        { id: 'sum', type: 'sum-combination', successes: 2, detail: '2 disjoint combinations', consumedDice: 0, inputDice: 30, remainingDice: 30,
          searchStats: { nodes: 100, budget: 100, optimal: false } },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const invalid = structuredClone(entry);
  invalid.result.postRoll.rules[0].searchStats.nodes = 101;
  assert.equal(isSharedRollLogEntry(invalid), false);
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /Search limit reached; result may not be optimal/);
  assert.match(source, /stats\.nodes\.toLocaleString\(\)/);
});


test('Roll Log validates and displays named group scope with group-excluded dice', async () => {
  const entry = {
    eventId: 'event-named-group', requestId: 'request-named-group', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Mixed pool', formula: '2d6+2d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '2d6+2d10', total: 18, rolls: [
        { die: 'd6', value: 6, max: 6 }, { die: 'd10', value: 8, max: 10 },
      ],
      postRoll: { successes: 1, netSuccesses: 1, diceCount: 2, consumedDice: 0, remainingDice: 2, rules: [
        { id: 'd6-rule', type: 'success-count', successes: 1, detail: 'One success in the six-sided group',
          consumedDice: 0, inputDice: 2, remainingDice: 2, groupId: 'six-sided', groupName: 'Six-sided dice',
          scopeDiceIndices: [0], filteredOutDiceIndices: [1],
          dieTrace: [
            { dieIndex: 0, outcome: 'success', reason: 'Matched success condition', consumed: false },
            { dieIndex: 1, outcome: 'group-excluded', reason: 'Not a member of group Six-sided dice', consumed: false },
          ] },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const invalidScope = structuredClone(entry);
  invalidScope.result.postRoll.rules[0].scopeDiceIndices = [2];
  assert.equal(isSharedRollLogEntry(invalidScope), false);
  const invalidName = structuredClone(entry);
  invalidName.result.postRoll.rules[0].groupName = 'bad\nname';
  assert.equal(isSharedRollLogEntry(invalidName), false);
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /t\('Group scope', this\.language\)/);
  assert.match(source, /'group-excluded'/);
  const localization = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.match(localization, /'Group scope': \{ en: 'Group scope', 'pt-BR': 'Escopo do grupo' \}/);
  assert.match(localization, /'Outside selected group': \{ en: 'Outside selected group', 'pt-BR': 'Fora do grupo selecionado' \}/);
});


test('Roll Log accepts and labels dice excluded by a dynamic group result condition', async () => {
  const { readFile } = await import('node:fs/promises');
  const model = await readFile(new URL('../src/roll-log/model.ts', import.meta.url), 'utf8');
  const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  const localization = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.match(model, /group-condition-excluded/);
  assert.match(view, /'group-condition-excluded': 'Outside dynamic result condition'/);
  assert.match(localization, /'Outside dynamic result condition': \{ en: 'Outside dynamic result condition', 'pt-BR': 'Fora da condição dinâmica de resultado' \}/);
});


test('Roll Log accepts and labels dice excluded by a previous-rule-derived group', async () => {
  const entry = {
    eventId: 'event-derived-group', requestId: 'request-derived-group', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Derived pool', formula: '3d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '3d10', total: 20, rolls: [
        { die: 'd10', value: 10, max: 10 }, { die: 'd10', value: 8, max: 10 }, { die: 'd10', value: 2, max: 10 },
      ],
      postRoll: { successes: 2, netSuccesses: 2, diceCount: 3, consumedDice: 0, remainingDice: 3, rules: [
        { id: 'follow-up', type: 'success-count', successes: 2, detail: 'Two dice included from an earlier classification', consumedDice: 0, inputDice: 3, remainingDice: 3,
          groupId: 'earlier-successes', groupName: 'Earlier successes', scopeDiceIndices: [0, 1],
          dieTrace: [
            { dieIndex: 0, outcome: 'matched', reason: 'Included by an earlier critical outcome', consumed: false },
            { dieIndex: 1, outcome: 'matched', reason: 'Included by an earlier success', consumed: false },
            { dieIndex: 2, outcome: 'group-source-excluded', reason: 'Did not match the membership source from rule classify', consumed: false },
          ] },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const invalid = structuredClone(entry);
  invalid.result.postRoll.rules[0].dieTrace[2].outcome = 'unknown-derived-status';
  assert.equal(isSharedRollLogEntry(invalid), false);
  const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  const localization = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.match(view, /group-source-excluded/);
  assert.match(localization, /Outside previous-rule membership source/);
});


test('Roll Log accepts dice excluded by a dynamic group expression', () => {
  const entry = {
    eventId: 'event-group-expression', requestId: 'request-group-expression', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Expression group', formula: '3d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '3d10', total: 18, rolls: [
        { die: 'd10', value: 10, max: 10 }, { die: 'd10', value: 5, max: 10 }, { die: 'd10', value: 3, max: 10 },
      ],
      postRoll: { successes: 1, netSuccesses: 1, diceCount: 3, consumedDice: 0, remainingDice: 3, rules: [
        { id: 'expression-rule', type: 'success-count', successes: 1, detail: 'One matching die', consumedDice: 0,
          inputDice: 3, remainingDice: 3, groupId: 'high', groupName: 'High dice', scopeDiceIndices: [0],
          filteredOutDiceIndices: [1, 2], dieTrace: [
            { dieIndex: 0, outcome: 'matched', reason: 'Matched', consumed: false },
            { dieIndex: 1, outcome: 'group-expression-excluded', reason: 'Did not satisfy expression', consumed: false },
            { dieIndex: 2, outcome: 'group-expression-excluded', reason: 'Did not satisfy expression', consumed: false },
          ] },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const invalid = structuredClone(entry);
  invalid.result.postRoll.rules[0].dieTrace[1].outcome = 'not-a-real-outcome';
  assert.equal(isSharedRollLogEntry(invalid), false);
});

test('Roll Log accepts modified Post-Roll totals and displays the modification audit', async () => {
  const entry = {
    eventId: 'event-modifier', requestId: 'request-modifier', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Check', formula: '1d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '1d10', total: 8, rolls: [{ die: 'd10', value: 8, max: 10 }],
      postRoll: { successes: 2, netSuccesses: 2, diceCount: 1, consumedDice: 0, remainingDice: 1, rules: [
        { id: 'base', type: 'success-count', successes: 2, detail: 'Modified result', baseSuccesses: 1,
          modifications: [
            { ruleId: 'bonus', operation: 'add', before: 1, after: 2, detail: 'base: 1 → 2 (bonus)' },
            { ruleId: 'floor', operation: 'minimum', before: 2, after: 3, detail: 'base: 2 → 3 (floor)' },
          ] },
        { id: 'bonus', type: 'result-modifier', targetRuleId: 'base', successes: 1, detail: 'Modified rule base: 1 → 2' },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const invalid = structuredClone(entry);
  invalid.result.postRoll.rules[0].modifications[0].operation = 'execute';
  assert.equal(isSharedRollLogEntry(invalid), false);
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /'result-modifier': 'Result modifier'/);
  assert.match(source, /t\('Applied changes', this\.language\)/);
  assert.match(source, /rule\.baseSuccesses/);
  assert.match(source, /modification\.detail/);
});


test('Roll Log validates and presents cancelled, protected and priority-controlled result modifiers', async () => {
  const entry = {
    eventId: 'event-result-controls', requestId: 'request-result-controls', playerId: 'player-1', playerName: 'Player',
    characterId: 'character-1', characterName: 'Hero', label: 'Controlled outcomes', formula: '2d10',
    visibility: 'public', createdAt: Date.now(),
    result: {
      formula: '2d10', total: 18, rolls: [
        { die: 'd10', value: 10, max: 10 }, { die: 'd10', value: 8, max: 10 },
      ],
      postRoll: { successes: 0, netSuccesses: 0, diceCount: 2, consumedDice: 0, remainingDice: 2, rules: [
        { id: 'classification', type: 'critical-outcomes', successes: 2, detail: 'One critical success, one failure',
          criticalSuccessDice: 1, failureDice: 1, cancelled: true, baseSuccesses: 1,
          outcomeValues: { 'critical-success': 2, success: 1, failure: -1, 'critical-failure': -2 },
          modifications: [
            { ruleId: 'replace', operation: 'replace-outcomes', before: 1, after: 2, detail: 'classification: 1 → 2 (replace)' },
            { ruleId: 'protect', operation: 'protect-outcomes', before: 2, after: 2, detail: 'Protected one die' },
            { ruleId: 'cancel', operation: 'cancel-result', before: 2, after: 0, detail: 'classification: 2 → 0 (cancel)' },
          ],
          dieTrace: [
            { dieIndex: 0, outcome: 'critical-success', reason: 'Changed by replace at priority 12', consumed: false, classificationPriority: 12 },
            { dieIndex: 1, outcome: 'failure', reason: 'Protected from later changes', consumed: false, classificationPriority: -101, classificationProtected: true },
          ] },
      ] },
    },
  };
  assert.equal(isSharedRollLogEntry(entry), true);
  const invalidPriority = structuredClone(entry);
  invalidPriority.result.postRoll.rules[0].dieTrace[0].classificationPriority = 101;
  assert.equal(isSharedRollLogEntry(invalidPriority), false);
  const invalidProtection = structuredClone(entry);
  invalidProtection.result.postRoll.rules[0].dieTrace[1].classificationProtected = 'yes';
  assert.equal(isSharedRollLogEntry(invalidProtection), false);
  const invalidCancelled = structuredClone(entry);
  invalidCancelled.result.postRoll.rules[0].cancelled = 'true';
  assert.equal(isSharedRollLogEntry(invalidCancelled), false);
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /classificationProtected/);
  assert.match(source, /rule\.cancelled/);
});

test('Roll Log shows a compact Post-Roll summary and keeps each rule breakdown collapsed by default', async () => {
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /node\('details', 'drt-roll-postroll-rule'\)/);
  assert.match(source, /node\('summary', 'drt-roll-postroll-rule-heading'\)/);
  assert.match(source, /criticalRules = entry\.result\.postRoll\.rules\.filter/);
  assert.match(source, /t\('Net result', this\.language\)/);
  assert.doesNotMatch(source, /card\.open\s*=\s*true/);
});

test('verified Field rolls forward the GM-authoritative Post-Roll result into the Forge result dialog', async () => {
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  assert.match(source, /const rollEntry = await this\.options\.playerClient\.requestVerifiedDiceFieldRollAndWait/);
  assert.match(source, /presentSharedRollResultInForge\(api, rollEntry\)/);
  assert.match(source, /postRoll: forgePostRollPresentation\(entry\.result\.postRoll\)/);
});

test('Roll Log uses universal semantic outcome colors plus independent status indicators', async () => {
  const source = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(source, /is-classification-\$\{trace\.outcome\}/);
  for (const outcome of ['success', 'critical-success', 'failure', 'critical-failure']) {
    assert.match(styles, new RegExp(`is-classification-${outcome}`));
  }
  for (const status of ['matched', 'consumed', 'protected', 'modified', 'filtered']) {
    assert.match(source, new RegExp(`is-${status}`));
    assert.match(styles, new RegExp(`is-${status}`));
  }
  assert.match(source, /Color legend/);
});
