import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

async function walk(path) {
  const result = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) result.push(...await walk(full));
    else if (full.endsWith('.ts')) result.push(full);
  }
  return result;
}
const files = ['main.ts', ...await walk('src')];
let failed = false;
for (const file of files) {
  // Node 22's --check classifies this standalone typed-array utility as CommonJS
  // before applying type stripping; an import performs the same parser validation
  // under the package's ESM TypeScript mode without executing side effects.
  const importForSyntaxCheck = file === 'src/platform/sha256.ts' || file.endsWith('/conditionalDiceFormula.ts');
  const check = importForSyntaxCheck
    ? spawnSync(process.execPath, ['--experimental-strip-types', '-e', `import(${JSON.stringify(`./${file}`)})`], { encoding: 'utf8' })
    : spawnSync(process.execPath, ['--experimental-strip-types', '--check', file], { encoding: 'utf8' });
  if (check.status !== 0) {
    failed = true;
    process.stderr.write(`${file}\n${check.stderr}`);
  }
}
if (failed) process.exit(1);
const localization = await readFile('src/i18n.ts', 'utf8');
const translationKeys = new Map();
const translationKeyPattern = /^  '((?:\\.|[^'])+)'\s*:/gm;
for (const match of localization.matchAll(translationKeyPattern)) {
  const key = match[1];
  const line = localization.slice(0, match.index).split('\n').length;
  const previousLine = translationKeys.get(key);
  if (previousLine !== undefined) {
    failed = true;
    process.stderr.write(`src/i18n.ts:${line}: duplicate localization key ${JSON.stringify(key)} (first declared at line ${previousLine})\n`);
  } else {
    translationKeys.set(key, line);
  }
}
if (failed) process.exit(1);
console.log(`Syntax check passed for ${files.length} TypeScript files; ${translationKeys.size} localization keys are unique.`);
