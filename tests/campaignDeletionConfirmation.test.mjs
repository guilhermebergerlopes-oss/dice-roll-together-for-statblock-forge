import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const viewSource = await readFile(new URL('../src/views/DiceTogetherView.ts', import.meta.url), 'utf8');
const localizationSource = await readFile(new URL('../src/i18n.ts', import.meta.url), 'utf8');

test('campaign deletion asks for confirmation before deleting', () => {
  const buttonStart = viewSource.indexOf("footer.append(button(t('Delete campaign'");
  assert.notEqual(buttonStart, -1, 'delete campaign action should exist');
  const buttonEnd = viewSource.indexOf("details.append(footer);", buttonStart);
  const action = viewSource.slice(buttonStart, buttonEnd);

  const hostGuard = action.indexOf('if (snapshot.running)');
  const confirm = action.indexOf('window.confirm(confirmationMessage)');
  const deletion = action.indexOf('await this.options.deleteCampaign(campaign.id)');
  assert.ok(hostGuard >= 0 && confirm > hostGuard && deletion > confirm,
    'must block deletion while hosting, then request confirmation, then delete');
  assert.match(action, /\.replace\('\{campaign\}', campaign\.name\)/,
    'confirmation should identify the exact campaign name');
  assert.match(action, /if \(!confirmed\) return;/,
    'cancel must leave the campaign unchanged');
});

test('campaign deletion confirmation explains the destructive effects in English and Portuguese', () => {
  const entry = localizationSource.match(/^  'Delete campaign confirmation': \{ en: (.+), 'pt-BR': (.+) \},$/m);
  assert.ok(entry, 'confirmation prompt should be localized');
  assert.match(entry[1], /player roster/);
  assert.match(entry[1], /preconfigured Templates/);
  assert.match(entry[1], /cannot be undone/);
  assert.match(entry[2], /lista de jogadores/);
  assert.match(entry[2], /Templates pré-configurados/);
  assert.match(entry[2], /não pode ser desfeita/);
});
