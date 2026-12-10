const loadEngine = async () => {
  // A local Vite-style bundle is unnecessary. The npm distribution is itself a browser module.
  try { return await import('/engine-module'); }
  catch { return await import('https://esm.sh/glyphtex-engine@0.1.7'); }
};

async function asset(name) {
  const response = await fetch('/tex-assets/' + name);
  if (!response.ok) throw new Error('Could not load TeX asset ' + name + ' (' + response.status + ')');
  return response;
}

let runtime;

const newTxAliases = { newtxtmath: 'newtxmath', newtxtstyle: 'newtxtext' };
const newTxPack = { id: 'newtx' };
const newTxStyles = new Set(
  ['newtx', 'newtxtext', 'newtxmath', ...Object.keys(newTxAliases)].map(name => name + '.sty')
);

function projectInputs(entry, files) {
  const inputs = new Map(files);
  const entryFolder = entry.slice(0, entry.lastIndexOf('/') + 1);
  const supportFiles = new Map();
  for (const [path, contents] of files) {
    if (entryFolder && path.startsWith(entryFolder)) {
      const relative = path.slice(entryFolder.length);
      if (!inputs.has(relative)) inputs.set(relative, contents);
    }
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (name === path || !/\.(?:sty|cls|clo|bst|bib|cfg|def|fd|bbx|cbx|dbx|lbx)$/i.test(name)) continue;
    supportFiles.set(name, supportFiles.has(name) ? null : contents);
  }
  for (const [name, contents] of supportFiles) {
    if (contents !== null && !inputs.has(name)) inputs.set(name, contents);
  }
  return inputs;
}

function enableMissingGraphicPlaceholders(base) {
  const graphics = base.get('graphics.sty');
  if (!graphics) return;
  const source = new TextDecoder().decode(graphics).replace(/\r\n/g, '\n');

  // Use the bundled graphics package's draft box for both explicit and inferred extensions.
  const explicitFallback = String.raw`    \ifx\Gin@ext\relax
       \@warning{File ${'`'}#1' not found}%
       \def\Gin@base{\filename@area\filename@base}%
       \edef\Gin@ext{\Gin@sepdefault\filename@ext}%
    \fi
`;
  const missingError = "\\@latex@error{File `#1' not found}%\n" + String.raw`        {I could not locate the file with any of these extensions:^^J%
          \Gin@extensions^^J\@ehc}%`;
  const missingWarning = "\\PackageWarning{graphics}{File `#1' not found. Using a placeholder}%";
  if (!source.includes(explicitFallback) || !source.includes(missingError)) return;
  base.set('graphics.sty', new TextEncoder().encode(
    source.replace(explicitFallback, '').replace(missingError, missingWarning)
  ));
}

async function initialize() {
  const api = await loadEngine();
  const [wasm, bundle, indexResponse] = await Promise.all([asset('wasm'), asset('bundle'), asset('packs/index.json')]);
  const index = api.parsePackIndex(await indexResponse.json());
  const bundles = new Map();
  async function loadPack(pack) {
    if (!bundles.has(pack.id)) {
      const response = await asset('packs/pack-' + pack.id + '.tar.gz');
      bundles.set(pack.id, await api.unpackTarGz(new Uint8Array(await response.arrayBuffer())));
    }
    return bundles.get(pack.id);
  }
  const [wasmBytes, base] = await Promise.all([
    wasm.arrayBuffer(), bundle.arrayBuffer().then(bytes => api.unpackTarGz(new Uint8Array(bytes)))
  ]);
  enableMissingGraphicPlaceholders(base);
  const defaults = api.defaultPacks(index);
  await Promise.all(defaults.map(loadPack));
  return { api, wasmBytes, base, defaults, index, loadPack };
}

self.onmessage = async ({ data: { entry, files } }) => {
  try {
    runtime ??= initialize().catch(error => { runtime = undefined; throw error; });
    const { api, wasmBytes, base, defaults, index, loadPack } = await runtime;
    const engine = await api.TexEngine.load(new Uint8Array(wasmBytes));
    const inputs = projectInputs(entry, files);
    const installed = [...defaults];
    engine.addFiles(base);
    for (const pack of defaults) engine.addFiles(await loadPack(pack));
    engine.addFiles(inputs);
    let result = engine.compile({ entry });
    while (result.missingFiles?.length) {
      const { packs } = api.resolveMissing(index, result.missingFiles, installed);
      if (!installed.includes(newTxPack) && result.missingFiles.some(file => newTxStyles.has(file))) {
        packs.push(newTxPack);
      }
      if (!packs.length) break;
      const loaded = await Promise.allSettled(packs.map(loadPack));
      if (loaded.every(pack => pack.status === 'rejected')) break;
      for (const [i, pack] of loaded.entries()) {
        if (pack.status === 'rejected') continue;
        for (const [path, contents] of pack.value) {
          if (!inputs.has(path)) engine.addFile(path, contents);
        }
        if (packs[i].id === newTxPack.id) {
          addNewTxSupport(engine, base, pack.value, inputs);
        }
        installed.push(packs[i]);
      }
      result = engine.compile({ entry });
    }
    const pdf = result.status === 'failed' ? null : engine.pdf()?.slice();
    self.postMessage({ result, pdf }, pdf ? [pdf.buffer] : []);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};

function addNewTxSupport(engine, base, pack, inputs) {
  if (!inputs.has('pdftex.map')) {
    const decoder = new TextDecoder();
    // xdvipdfmx reads pdftex.map for Type 1 fonts.
    const maps = [pack.get('newtx.map'), base.get('pdftex.map')];
    engine.addFile('pdftex.map', maps.map(map => decoder.decode(map)).join('\n'));
  }
  for (const [alias, target] of Object.entries(newTxAliases)) {
    if (inputs.has(alias + '.sty')) continue;
    engine.addFile(alias + '.sty', '\\ProvidesPackage{' + alias + '}\n' +
      '\\DeclareOption*{\\PassOptionsToPackage{\\CurrentOption}{' + target + '}}\n' +
      '\\ProcessOptions\\relax\n\\RequirePackage{' + target + '}\n');
  }
}
