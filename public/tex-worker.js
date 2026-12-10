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
  const defaults = await Promise.all(api.defaultPacks(index).map(loadPack));
  return { api, wasmBytes, base, defaults, index, loadPack };
}

self.onmessage = async ({ data: { entry, files } }) => {
  try {
    runtime ??= initialize().catch(error => { runtime = undefined; throw error; });
    const { api, wasmBytes, base, defaults, index, loadPack } = await runtime;
    const engine = await api.TexEngine.load(new Uint8Array(wasmBytes));
    engine.addFiles(base);
    for (const pack of defaults) engine.addFiles(pack);
    for (const [path, contents] of files) engine.addFile(path, contents);
    let result = engine.compile({ entry });
    if (result.missingFiles?.length && api.resolveMissing) {
      const resolution = api.resolveMissing(index, result.missingFiles);
      const packs = Array.isArray(resolution) ? resolution : resolution?.packs ?? [];
      const additions = packs.filter(pack => pack?.id);
      if (additions.length) {
        const loaded = await Promise.allSettled(additions.map(loadPack));
        for (const pack of loaded) {
          if (pack.status === 'fulfilled') engine.addFiles(pack.value);
        }
        if (loaded.some(pack => pack.status === 'fulfilled')) result = engine.compile({ entry });
      }
    }
    const pdf = result.status === 'failed' ? null : engine.pdf()?.slice();
    self.postMessage({ result, pdf }, pdf ? [pdf.buffer] : []);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
