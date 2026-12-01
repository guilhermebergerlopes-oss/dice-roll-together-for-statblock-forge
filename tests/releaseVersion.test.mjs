import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, root), 'utf8'));

test('DRT 0.3.0 release metadata and notes are consistent', async () => {
  const manifest = await readJson('manifest.json');
  const pkg = await readJson('package.json');
  const readme = await readFile(new URL('README.md', root), 'utf8');
  const notes = await readFile(new URL('RELEASE-NOTES-0.3.0.md', root), 'utf8');
  assert.equal(manifest.version, '0.3.0');
  assert.equal(pkg.version, '0.3.0');
  assert.match(notes, /no protocol or database migration/i);
  assert.match(notes, /0.3.0/);
  assert.match(readme, /^# Dice Roll Together 0\.3\.0/m);
});
