import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, normalize, relative } from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function rel(absPath) {
  return relative(root, absPath).replace(/\\/g, '/');
}

function collectRelativeSpecifiers(source) {
  const specs = new Set();
  for (const m of source.matchAll(/(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["'](\.[^"']+)["']/g)) {
    specs.add(m[1]);
  }
  for (const m of source.matchAll(/import\(\s*["'](\.[^"']+)["']\s*\)/g)) {
    specs.add(m[1]);
  }
  for (const m of source.matchAll(/new\s+URL\(\s*["'](\.[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g)) {
    specs.add(m[1]);
  }
  return [...specs];
}

function resolveImport(fromFile, spec) {
  const base = normalize(join(dirname(fromFile), spec));
  const candidates = [
    base,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.tsx`,
    `${base}.ts`,
    join(base, 'index.js'),
    join(base, 'index.jsx'),
  ];
  return candidates.find((c) => existsSync(c) && statSync(c).isFile()) || null;
}

test('1. Every .js/.jsx/.tsx file under src/ is reachable from src/main.jsx or src/lib/proformaFeed.js', () => {
  const allSrc = walk(join(root, 'src')).filter((f) => /\.(js|jsx|tsx)$/.test(f));
  const visited = new Set();
  const queue = [
    join(root, 'src/main.jsx'),
    join(root, 'src/lib/proformaFeed.js'),
  ];

  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current) || !existsSync(current)) continue;
    visited.add(current);
    const source = readFileSync(current, 'utf8');
    for (const spec of collectRelativeSpecifiers(source)) {
      const target = resolveImport(current, spec);
      if (target) queue.push(target);
    }
  }

  const unreachable = allSrc.filter((f) => !visited.has(f)).map(rel).sort();
  assert.deepEqual(
    unreachable,
    [],
    `Unreachable source files found:\n${unreachable.join('\n')}`
  );
});

test('2. No dead named exports in src/components/*.jsx', () => {
  const allSrc = walk(join(root, 'src')).filter((f) => /\.(js|jsx|tsx)$/.test(f));
  const srcContents = new Map(allSrc.map((f) => [f, readFileSync(f, 'utf8')]));
  const compFiles = allSrc.filter((f) => rel(f).startsWith('src/components/') && f.endsWith('.jsx'));

  // Map each target file -> Set of imported symbol names from any other src/ file.
  const importedFrom = new Map();
  const addImported = (target, name) => {
    if (!importedFrom.has(target)) importedFrom.set(target, new Set());
    importedFrom.get(target).add(name);
  };

  for (const [file, source] of srcContents.entries()) {
    // Named imports: import { a, b as c } from './foo.jsx'
    for (const m of source.matchAll(/import\s+(?:[A-Za-z_$][\w$]*\s*,\s*)?\{([^}]+)\}\s*from\s*["'](\.[^"']+)["']/g)) {
      const target = resolveImport(file, m[2]);
      if (!target) continue;
      for (const part of m[1].split(',')) {
        const cleaned = part.trim();
        if (!cleaned) continue;
        const orig = cleaned.split(/\s+as\s+/)[0].trim();
        if (orig) addImported(target, orig);
      }
    }
    // Namespace imports: import * as foo from './foo.jsx'
    for (const m of source.matchAll(/import\s+\*\s+as\s+[A-Za-z_$][\w$]*\s+from\s*["'](\.[^"']+)["']/g)) {
      const target = resolveImport(file, m[1]);
      if (target) addImported(target, '*');
    }
    // Re-exports: export { a, b } from './foo.jsx'
    for (const m of source.matchAll(/export\s+\{([^}]+)\}\s*from\s*["'](\.[^"']+)["']/g)) {
      const target = resolveImport(file, m[2]);
      if (!target) continue;
      for (const part of m[1].split(',')) {
        const orig = part.trim().split(/\s+as\s+/)[0].trim();
        if (orig) addImported(target, orig);
      }
    }
  }

  const deadExports = [];
  for (const file of compFiles) {
    const source = srcContents.get(file);
    const imported = importedFrom.get(file) || new Set();
    if (imported.has('*')) continue;

    for (const m of source.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) {
      const name = m[1];
      if (imported.has(name)) continue;

      // Count occurrences of the identifier in its own file (1 means only the declaration itself).
      const occurrences = source.match(new RegExp(`\\b${name}\\b`, 'g')) || [];
      if (occurrences.length <= 1) {
        deadExports.push(`${rel(file)}:${name}`);
      }
    }
  }

  // Also ensure Messages.jsx does not export internal-only useInbox.
  const messagesSrc = readFileSync(join(root, 'src/components/Messages.jsx'), 'utf8');
  if (/^export\s+function\s+useInbox\b/m.test(messagesSrc)) {
    deadExports.push('src/components/Messages.jsx:useInbox');
  }

  assert.deepEqual(
    deadExports.sort(),
    [],
    `Dead named exports found in src/components/*.jsx:\n${deadExports.sort().join('\n')}`
  );
});

test('3. Every image in public/brand/ and public/icons/ is referenced by the app or manifests', () => {
  const assetFiles = [
    ...walk(join(root, 'public/brand')),
    ...walk(join(root, 'public/icons')),
  ];

  const refFiles = [
    join(root, 'index.html'),
    join(root, 'vite.config.js'),
    ...walk(join(root, 'public')).filter((f) => f.endsWith('.webmanifest')),
    ...walk(join(root, 'src')),
  ].filter((f) => existsSync(f));

  const corpus = refFiles.map((f) => readFileSync(f, 'utf8')).join('\n');
  const unreferenced = assetFiles
    .map((f) => rel(f))
    .filter((p) => {
      const publicRel = p.replace(/^public\//, '');
      return !corpus.includes(publicRel);
    })
    .sort();

  assert.deepEqual(
    unreferenced,
    [],
    `Unreferenced public assets found:\n${unreferenced.join('\n')}`
  );
});

test('4. Every scripts/*.mjs file only imports installed packages, Node built-ins, or esbuild', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const installed = new Set([
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
    'esbuild',
  ]);
  const builtins = new Set([
    ...builtinModules,
    ...builtinModules.map((m) => `node:${m}`),
  ]);

  const scriptFiles = walk(join(root, 'scripts')).filter((f) => f.endsWith('.mjs'));
  const missing = [];

  for (const file of scriptFiles) {
    const source = readFileSync(file, 'utf8');
    const specs = new Set();
    for (const m of source.matchAll(/import\s+(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/g)) specs.add(m[1]);
    for (const m of source.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) specs.add(m[1]);

    for (const spec of specs) {
      if (spec.startsWith('.') || spec.startsWith('/')) continue;
      if (builtins.has(spec)) continue;
      const pkgName = spec.startsWith('@')
        ? spec.split('/').slice(0, 2).join('/')
        : spec.split('/')[0];
      if (!installed.has(pkgName)) {
        missing.push(`${rel(file)} -> ${spec}`);
      }
    }
  }

  assert.deepEqual(
    missing.sort(),
    [],
    `Scripts importing uninstalled packages:\n${missing.sort().join('\n')}`
  );
});

test('5. No duplicate pure helper declarations across src/', () => {
  const allSrc = walk(join(root, 'src')).filter((f) => /\.(js|jsx|tsx)$/.test(f));
  const trackedHelpers = [
    'num',
    'roomName',
    'pickChosenComps',
    'pickCanonicalObj',
    'moneyCents',
    'stepFor',
    'cap',
    'capFirst',
    'range',
  ];

  const duplicates = [];
  for (const name of trackedHelpers) {
    const declRe = new RegExp(`^(?:export\\s+)?(?:function\\s+${name}\\s*\\(|const\\s+${name}\\s*=)`, 'm');
    const files = allSrc
      .filter((f) => declRe.test(readFileSync(f, 'utf8')))
      .map(rel)
      .sort();
    if (files.length > 1) {
      duplicates.push(`${name} declared in ${files.length} files: ${files.join(', ')}`);
    }
  }

  assert.deepEqual(
    duplicates,
    [],
    `Duplicate helper declarations found:\n${duplicates.join('\n')}`
  );
});
