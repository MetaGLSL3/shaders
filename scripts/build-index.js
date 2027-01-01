const fs = require('fs');
const path = require('path');
const { stripComments } = require('../assets/js/glsl.js');

const rootDir = path.resolve(__dirname, '..');
const dataDir = path.join(rootDir, 'data');
const shadersDataDir = path.join(dataDir, 'shaders');

const IGNORED_DIRS = new Set(['.git', '.github', 'node_modules', 'scripts', 'data', 'assets', 'docs']);
const DEFAULT_CATEGORY = 'divers';

function listDirs() {
  return fs.readdirSync(rootDir, { withFileTypes: true })
    .filter(e => e.isDirectory() && !IGNORED_DIRS.has(e.name))
    .map(e => e.name);
}

function listGlslFiles(dir) {
  return fs.readdirSync(dir).filter(f => /\.glsl$/i.test(f)).sort((a, b) => a.localeCompare(b, 'fr'));
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function detectUnsupported(source) {
  const channels = new Set([...source.matchAll(/\biChannel([0-3])\b/g)].map(m => m[1]));
  if (channels.size > 0) {
    const list = [...channels].sort().map(n => `iChannel${n}`).join(', ');
    return `Eksterne teksturer følger ikke med i arkivet (${list}).`;
  }
  if (/^\s*uniform\s+\w+\s+u_\w+/m.test(source)) {
    return 'Egendefinerte uniformer (u_…) mangler: shaderen venter på eksterne innstillinger.';
  }
  if (/\bsamplerCube\b|\btextureCube\b/.test(source)) {
    return 'Eksternt cubemap følger ikke med i arkivet.';
  }
  return null;
}

function buildEntry(dir, file, category) {
  const source = stripComments(fs.readFileSync(path.join(dir, file), 'utf-8'));
  const numbered = file.match(/^(\d+)-simple\.glsl$/i);
  const base = file.replace(/\.glsl$/i, '');
  const id = numbered ? numbered[1] : base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const title = numbered ? `${capitalize(category)} ${numbered[1]}` : capitalize(base.replace(/[_-]+/g, ' '));
  const unsupportedReason = detectUnsupported(source);
  return {
    id,
    num: numbered ? numbered[1] : '',
    title,
    category,
    unsupported: unsupportedReason !== null,
    unsupportedReason,
    source
  };
}

if (fs.existsSync(path.join(dataDir, 'categories.json')) && !process.argv.includes('--force')) {
  console.error('data/ is now managed by admin.html. Use --force to overwrite it.');
  process.exit(1);
}

const entries = [
  ...listGlslFiles(rootDir).map(f => buildEntry(rootDir, f, DEFAULT_CATEGORY)),
  ...listDirs().flatMap(category => {
    const dir = path.join(rootDir, category);
    return listGlslFiles(dir).map(f => buildEntry(dir, f, category));
  })
].sort((a, b) => (Number(a.num) || Infinity) - (Number(b.num) || Infinity) || a.id.localeCompare(b.id));

const ids = new Set();
for (const entry of entries) {
  if (ids.has(entry.id)) throw new Error(`Identifiant en double : ${entry.id}`);
  ids.add(entry.id);
}

fs.rmSync(shadersDataDir, { recursive: true, force: true });
fs.mkdirSync(shadersDataDir, { recursive: true });
fs.writeFileSync(
  path.join(dataDir, 'shaders.json'),
  JSON.stringify(entries.map(({ source, unsupportedReason, ...rest }) => rest))
);
for (const entry of entries) {
  fs.writeFileSync(path.join(shadersDataDir, `${entry.id}.json`), JSON.stringify(entry));
}
console.log(`Index generert: ${entries.length} shadere`);
