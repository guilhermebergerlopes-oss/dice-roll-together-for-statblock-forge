import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const adapter = await readFile(new URL('../src/integration/statblock-forge/verifiedProfileAdapter.ts', import.meta.url), 'utf8');
const selection = await readFile(new URL('../src/integration/statblock-forge/templateSelection.ts', import.meta.url), 'utf8');
const apiContracts = await readFile(new URL('../src/integration/statblock-forge/contracts.ts', import.meta.url), 'utf8');
const view = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
const i18n = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');

test('player character verification requests a Template-only contract and does not require local Set Dice JSON', () => {
  assert.match(adapter, /getTemplateRollContract\(snapshot\.templateId,\s*\{\s*requireDiceSet:\s*false\s*\}\)/);
  assert.match(apiContracts, /getTemplateRollContract\(templateId: string, options\?: \{ requireDiceSet\?: boolean \}\)/);
});

test('GM session selection remains strict and requires its authoritative custom Set Dice JSON', () => {
  assert.match(selection, /api\.getTemplateRollContract\(templateId\)/);
  assert.match(selection, /contract\.diceSetAvailable !== true/);
  assert.match(selection, /custom Set Dice JSON referenced by Template/);
});

test('session help explains that players need the same .forgetemplate while the GM supplies custom Set Dice', () => {
  const copy = 'Only Templates in the active trusted catalog can be used by players. Players need the same .forgetemplate and selected Dice Set ID; the GM\'s custom Set Dice JSON is authoritative and is supplied by the host.';
  assert.ok(view.includes(copy));
  assert.ok(i18n.includes("'pt-BR': 'Os jogadores só podem usar Templates no catálogo confiável da sessão ativa. Eles precisam do mesmo arquivo .forgetemplate e do mesmo ID de Dice Set; o JSON personalizado de dados do GM é a configuração autoritativa e é fornecido pelo host.'"));
});

test('DRT accepts only the version 3 Forge integration contract for GM-authoritative Set Dice', () => {
  assert.match(apiContracts, /STATBLOCK_FORGE_API_VERSION\s*=\s*3/);
  assert.match(apiContracts, /api\.apiVersion\s*!==\s*STATBLOCK_FORGE_API_VERSION/);
  assert.match(apiContracts, /getForgeApiCompatibilityIssues/);
  assert.match(apiContracts, /interface StatblockForgeRollApiV3[\s\S]*?apiVersion:\s*3/);
});
