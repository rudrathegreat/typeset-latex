const loadEngine = async () => {
  // A local Vite-style bundle is unnecessary. The npm distribution is itself a browser module.
  try { return await import('/engine-module'); }
  catch { return await import('https://esm.sh/glyphtex-engine@0.1.7'); }
};

async function asset(name) {
  const response = await fetch('/tex-assets/' + name, { cache: 'no-store' }).catch(error => {
    throw new Error('Could not reach TeX asset ' + name, { cause: error });
  });
  if (!response.ok) throw new Error('Could not load TeX asset ' + name + ' (' + response.status + ')');
  return response;
}

function installedLibraryCandidates(result, attempted) {
  if (!['failed', 'errors'].includes(result.status)) return [];
  const candidates = new Set();
  const fonts = new Set();
  for (const name of result.missingFiles) {
    // XeTeX also reports failed auxiliary-file probes and bare font lookups.
    if (/^[\w+-]+\.(?:sty|cls|clo|bst|def|fd|cfg|bbx|cbx|dbx|lbx|tex|ltx|dat|dic|ldf|map|enc|otf|ttf|ttc|tfm|ofm|vf|ovf|pfb|pfa|pro|tec|fontspec)$/i.test(name)) {
      candidates.add(name);
    } else if (/^[\w+-]+$/.test(name)) {
      for (const extension of ['tfm', 'vf', 'otf', 'ttf']) fonts.add(name + '.' + extension);
    }
  }
  return [...new Set([...candidates, ...fonts])].filter(name => !attempted.has(name)).slice(0, 64);
}

let runtime;

const newTxAliases = { newtxtmath: 'newtxmath', newtxtstyle: 'newtxtext' };
const extraPacks = [
  {
    id: 'newtx',
    files: ['newtx', 'newtxtext', 'newtxmath', ...Object.keys(newTxAliases)].map(name => name + '.sty'),
    fontMaps: ['newtx.map']
  },
  {
    id: 'unicode-fonts',
    files: ['unicode-math.sty', 'libertinus.sty', 'libertinus-otf.sty', 'newunicodechar.sty',
      'fix-cm.sty', 'latinmodern-math.otf', 'LibertinusMath-Regular.otf', 'LibertinusMono-Regular.otf',
      'LibertinusSans-Regular.otf', 'LibertinusSerif-Regular.otf']
  }
];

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
    if (name === path || !/\.(?:sty|cls|clo|bst|bib|cfg|def|fd|bbx|cbx|dbx|lbx|ltx|ldf|enc|map|tfm|ofm|vf|ovf|otf|ttf|ttc|pfb|pfa|pro|tec|fontspec)$/i.test(name)) continue;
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
  const defaults = api.defaultPacks(index);
  for (const pack of extraPacks) {
    index.packs.push(pack);
    for (const name of pack.files) index.provides[name] = pack.id;
  }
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
  await Promise.all(defaults.map(loadPack));
  return { api, wasmBytes, base, defaults, index, loadPack };
}

self.onmessage = async ({ data: { entry, files } }) => {
  try {
    runtime ??= initialize().catch(error => { runtime = undefined; throw error; });
    const { api, wasmBytes, base, defaults, index, loadPack } = await runtime;
    const engine = await api.TexEngine.load(new Uint8Array(wasmBytes));
    const inputs = projectInputs(entry, files);
    const attemptedPacks = [...defaults];
    const attemptedLocalFiles = new Set();
    const attemptedLibraryFiles = new Set();
    const fontMaps = new Map();
    const loadErrors = [];
    let localFiles;
    const updateFontMap = () => {
      if (!fontMaps.size || inputs.has('pdftex.map')) return;
      const decoder = new TextDecoder();
      // xdvipdfmx reads the combined map for Type 1 fonts.
      engine.addFile('pdftex.map', [...fontMaps.values(), base.get('pdftex.map')].filter(Boolean)
        .map(map => typeof map === 'string' ? map : decoder.decode(map)).join('\n'));
    };
    engine.addFiles(base);
    for (const pack of defaults) engine.addFiles(await loadPack(pack));
    engine.addFiles(inputs);
    let result = engine.compile({ entry });
    while (result.missingFiles?.length) {
      const { packs } = api.resolveMissing(index, result.missingFiles, attemptedPacks);
      if (packs.length) {
        attemptedPacks.push(...packs);
        const loaded = await Promise.allSettled(packs.map(loadPack));
        for (const [i, outcome] of loaded.entries()) {
          const pack = packs[i];
          if (outcome.status === 'rejected') {
            loadErrors.push(outcome.reason.message);
            continue;
          }
          for (const [path, contents] of outcome.value) {
            if (!inputs.has(path)) engine.addFile(path, contents);
          }
          for (const name of pack.fontMaps ?? []) {
            fontMaps.set(name, inputs.get(name) ?? outcome.value.get(name));
          }
          if (pack.id === 'newtx') addNewTxAliases(engine, inputs);
        }
        if (loaded.some(outcome => outcome.status === 'fulfilled')) {
          updateFontMap();
          result = engine.compile({ entry });
          continue;
        }
      }
      if (!localFiles) {
        try {
          const response = await asset('local/index.json');
          localFiles = new Set(await response.json());
        } catch (error) {
          loadErrors.push(error.message);
          localFiles = new Set();
        }
      }
      const names = [...new Set(result.missingFiles)].filter(name =>
        name !== 'pdftex.map' && localFiles.has(name) && !attemptedLocalFiles.has(name));
      if (names.length) {
        if (localFiles.has('pdftex.map') && !inputs.has('pdftex.map') && !attemptedLocalFiles.has('pdftex.map')) {
          names.push('pdftex.map');
        }
        for (const name of names) attemptedLocalFiles.add(name);
        const loaded = await Promise.allSettled(names.map(async name => {
          const response = await asset('local/' + encodeURIComponent(name));
          const contents = new Uint8Array(await response.arrayBuffer());
          if (name === 'pdftex.map') fontMaps.set(name, contents);
          else engine.addFile(name, contents);
        }));
        for (const outcome of loaded) {
          if (outcome.status === 'rejected') loadErrors.push(outcome.reason.message);
        }
        if (loaded.some(outcome => outcome.status === 'fulfilled')) {
          updateFontMap();
          result = engine.compile({ entry });
          continue;
        }
      }
      const candidates = installedLibraryCandidates(result, attemptedLibraryFiles);
      if (!candidates.length) break;
      const query = new URLSearchParams();
      for (const name of candidates) {
        attemptedLibraryFiles.add(name);
        query.append('file', name);
      }
      try {
        const response = await asset('library?' + query);
        const { enabled, files: libraryFiles, failed } = await response.json();
        if (!enabled) break;
        if (failed.length) loadErrors.push('Could not read from the installed TeX library: ' + failed.join(', '));
        if (!libraryFiles.length) continue;
        for (const [name, contents] of libraryFiles) {
          if (!inputs.has(name)) engine.addFile(name, Uint8Array.from(atob(contents), char => char.charCodeAt(0)));
        }
      } catch (error) {
        loadErrors.push(error.message);
        break;
      }
      result = engine.compile({ entry });
    }
    const pdf = result.status === 'failed' ? null : engine.pdf()?.slice();
    self.postMessage({ result, pdf, loadErrors }, pdf ? [pdf.buffer] : []);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};

function addNewTxAliases(engine, inputs) {
  for (const [alias, target] of Object.entries(newTxAliases)) {
    if (inputs.has(alias + '.sty')) continue;
    engine.addFile(alias + '.sty', '\\ProvidesPackage{' + alias + '}\n' +
      '\\DeclareOption*{\\PassOptionsToPackage{\\CurrentOption}{' + target + '}}\n' +
      '\\ProcessOptions\\relax\n\\RequirePackage{' + target + '}\n');
  }
}
