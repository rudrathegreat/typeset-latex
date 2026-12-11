import { readdir, readFile, realpath } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

const root = process.env.TYPESET_TEXMF;
const runtimeFile = /^[\w.+-]+\.(?:sty|cls|clo|bst|cfg|def|fd|bbx|cbx|dbx|lbx|tex|ltx|ldf|dat|dic|enc|map|tfm|ofm|vf|ovf|otf|ttf|ttc|pfb|pfa|pro|tec|fontspec)$/i;
let index;

async function indexTree() {
  const treeRoot = await realpath(root);
  const library = new Map();
  for (const folder of ['tex', 'fonts', 'bibtex']) {
    const directory = resolve(treeRoot, folder);
    const entries = await readdir(directory, { recursive: true, withFileTypes: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    for (const entry of entries) {
      if (!entry.isFile() || !runtimeFile.test(entry.name)) continue;
      const path = join(entry.parentPath, entry.name);
      // An ambiguous bare name must be supplied by the project instead.
      library.set(entry.name, library.has(entry.name) ? null : path);
    }
  }
  return library;
}

export async function libraryFiles(requestedNames) {
  const names = [...new Set(requestedNames)].filter(name => name === basename(name) && runtimeFile.test(name)).slice(0, 64);
  if (!root || !names.length) return { enabled: Boolean(root), files: [], failed: [] };
  index ??= indexTree().catch(error => { index = undefined; throw error; });
  const paths = await index;
  const found = names.filter(name => paths.get(name));
  const results = await Promise.allSettled(found.map(name => readFile(paths.get(name), 'base64')));
  const files = [];
  const failed = [];
  for (const [i, result] of results.entries()) {
    if (result.status === 'fulfilled') files.push([found[i], result.value]);
    else failed.push(found[i]);
  }
  return { enabled: true, files, failed };
}
