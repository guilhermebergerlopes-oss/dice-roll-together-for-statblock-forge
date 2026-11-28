import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, root), 'utf8'));

test('DRT release metadata and consolidated notes consistently identify maintained version 0.2.3', async () => {
  const manifest = await readJson('manifest.json');
  const pkg = await readJson('package.json');
  const readme = await readFile(new URL('README.md', root), 'utf8');
  const notes = await readFile(new URL('RELEASE-NOTES-0.2.3.md', root), 'utf8');
  assert.equal(manifest.version, '0.2.3');
  assert.equal(pkg.version, '0.2.3');
  assert.match(readme, /^# Dice Roll Together 0\.2\.3/m);
  assert.match(notes, /execute GM custom pools directly/i);
  assert.match(notes, /Public GM rolls/i);
  assert.match(notes, /locally selected Statblock Forge note/i);
  assert.match(notes, /foreground/i);
  assert.match(notes, /inner mount element/i);
  assert.match(notes, /full-height flex viewport/i);
  assert.match(notes, /avoid rebuilding the \*\*Build a dice pool\*\* form for unrelated host events/i);
});
