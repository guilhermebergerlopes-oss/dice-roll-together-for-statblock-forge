import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { t } from '../src/i18n.ts';

const root = new URL('../', import.meta.url);

test('Forge session roll confirmation follows the configured DRT language', async () => {
  assert.equal(t('Published to the session:', 'en'), 'Published to the session:');
  assert.equal(t('Published to the session:', 'pt-BR'), 'Publicada na sessão:');

  const main = await readFile(new URL('main.ts', root), 'utf8');
  assert.equal((main.match(/t\('Published to the session:', this\.settings\.language\)/g) ?? []).length, 2,
    'both the Dice Field and Forge roll-link confirmation must use the configured language');
  assert.doesNotMatch(main, /Rolagem “\$\{(?:prepared\.label|linkFormula)\}” publicada na sessão\./,
    'hard-coded Portuguese session roll notifications must not return');
});
