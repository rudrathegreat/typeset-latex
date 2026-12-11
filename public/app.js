import { icon, hydrateIcons } from './icons.js';
import { sampleFiles, sampleName } from './sample.js';

const $ = id => document.getElementById(id);
const code = $('code');
const storeKey = 'typeset.workspace';
const textFile = path => /\.(?:tex|sty|cls|clo|bib|bst|txt|md|cfg|def|fd|ltx|ldf|bbx|cbx|dbx|lbx|enc|map|fontspec|csv|tsv)$/i.test(path);
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const filename = path => path.split('/').at(-1);
const fileMark = path => path.endsWith('.tex') ? '<i class="tex-icon">T<span>ₑ</span>X</i>' : icon('file');

function openStorage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(storeKey, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const storage = openStorage().catch(() => null);
async function readWorkspace() {
  const db = await storage;
  if (!db) return null;
  return new Promise(resolve => {
    const request = db.transaction('workspace').objectStore('workspace').get('current');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}
const saved = await readWorkspace();
let project = saved?.project ?? sampleName;
let files = new Map(saved?.files ?? Object.entries(sampleFiles));
let entry = saved?.entry ?? 'main.tex';
let active = saved?.active ?? entry;
let tabs = saved?.tabs ?? (active ? [active] : []);
let directory = null;
let directoryHandles = new Map();
let folderOpen = true;
let outlineOpen = true;
let collapsed = new Set(['figures']);
let isSample = !saved || saved.isSample;
let auto = saved?.auto ?? false;
let autoTimer;
let worker;
let compileTimer;
let busy = false;
let epoch = 0;
let buildQueued = false;
let pdfDoc;
let pdfUrl;
let pdfPages = [];
let pageObserver;
let previewWidth;
let page = 1;
let zoom = 1;
let fitWidth = false;
let nativeMode = false;

async function persist() {
  const snapshot = { project, files: [...files], entry, active, tabs: [...tabs], auto, isSample };
  const db = await storage;
  if (db) db.transaction('workspace', 'readwrite').objectStore('workspace').put(snapshot, 'current');
}

function renderTree() {
  $('project-name').textContent = project;
  $('tree-name').textContent = project;
  $('project-toggle').firstElementChild.outerHTML = icon(folderOpen ? 'chevron-down' : 'chevron-right');
  $('project-toggle').setAttribute('aria-expanded', folderOpen);
  $('file-tree').hidden = !folderOpen;
  const root = {};
  for (const path of files.keys()) {
    const parts = path.split('/');
    let node = root;
    for (const dirname of parts.slice(0, -1)) node = Object.hasOwn(node, dirname) ? node[dirname] : Object.defineProperty(node, dirname, { value: {}, enumerable: true })[dirname];
    if (filename(path) !== '.keep') Object.defineProperty(node, filename(path), { value: path, enumerable: true });
  }
  function rows(node, depth = 0, prefix = '') {
    return Object.entries(node).map(([name, value]) => {
      const folder = typeof value !== 'string';
      const path = prefix + name;
      const open = !collapsed.has(path);
      if (folder) return '<button class="tree-row" style="padding-left:' + (12 + depth * 15) + 'px" data-folder="' + escape(path) + '" aria-expanded="' + open + '">' + icon(open ? 'chevron-down' : 'chevron-right') + icon('folder') + '<span>' + escape(name) + '</span></button>' + (open ? rows(value, depth + 1, path + '/') : '');
      const current = value === active ? ' aria-current="true"' : '';
      return '<button class="tree-row"' + current + ' style="padding-left:' + (22 + depth * 15) + 'px" data-file="' + escape(value) + '" title="' + escape(value) + '">' + fileMark(value) + '<span>' + escape(name) + '</span></button>';
    }).join('');
  }
  $('file-tree').innerHTML = rows(root) || '<p class="sidebar-note">No files in this folder.</p>';
}

function renderTabs() {
  $('tabs').innerHTML = tabs.map(path => {
    const current = path === active ? ' aria-current="true"' : '';
    return '<div class="tab"><button' + current + ' data-file="' + escape(path) + '" title="' + escape(path) + '">' + fileMark(path) + escape(filename(path)) + '</button><button data-close="' + escape(path) + '" aria-label="Close ' + escape(filename(path)) + '">' + icon('x') + '</button></div>';
  }).join('');
  $('breadcrumbs').innerHTML = active ? escape(project) + icon('chevron-right') + active.split('/').map(escape).join(icon('chevron-right')) : 'No file open';
}

function outlineItems() {
  const headings = [];
  const counters = [0, 0, 0, 0, 0];
  const levels = ['part', 'chapter', 'section', 'subsection', 'subsubsection'];
  code.value.split('\n').forEach((line, index) => {
    const clean = line.replace(/(?<!\\)%.*/, '');
    const expression = /\\(part|chapter|section|subsection|subsubsection)(\*)?(?:\[[^\]]*\])?\s*\{((?:[^{}]|\{[^{}]*\})+)\}/g;
    for (const match of clean.matchAll(expression)) {
      const level = levels.indexOf(match[1]);
      if (!match[2]) {
        counters[level]++;
        counters.fill(0, level + 1);
      }
      headings.push({ line: index, level, title: match[3].replace(/\\[a-zA-Z]+\s*|[{}]/g, ''),
        number: match[2] ? '' : counters.slice(0, level + 1).filter(Boolean).join('.') });
    }
  });
  return headings;
}

function renderOutline() {
  const headings = active?.endsWith('.tex') ? outlineItems() : [];
  const base = headings.length ? Math.min(...headings.map(item => item.level)) : 0;
  $('outline-tree').innerHTML = headings.map(({ line, level, title, number }) => '<button class="outline-row" data-line="' + line + '" style="padding-left:' + (15 + (level - base) * 12) + 'px">' + icon('hash') + '<span>' + escape([number, title].filter(Boolean).join('  ')) + '</span></button>').join('') || '<p class="sidebar-note">No sections in this file.</p>';
}

function renderSource() {
  const pattern = /(?<!\\)%.*|\\(?:begin|end)\{[^}]*\}|\\[a-zA-Z@]+\*?|\\[^\n]|\$[^$\n]*\$|[{}\[\]]/g;
  $('highlight').innerHTML = code.value.split('\n').map(line => {
    if (!active || !/\.(tex|cls|sty|ltx|def|cfg)$/i.test(active)) return escape(line);
    let result = '';
    let start = 0;
    for (const match of line.matchAll(pattern)) {
      const token = match[0];
      const type = token.startsWith('%') ? 'comment' : token.startsWith('$') ? 'math' : token.startsWith('\\') ? 'command' : 'brace';
      result += escape(line.slice(start, match.index));
      if (type === 'command' && token.includes('{')) {
        const brace = token.indexOf('{');
        result += '<span class="tok-command">' + escape(token.slice(0, brace)) + '</span><span class="tok-brace">{</span><span class="tok-arg">' + escape(token.slice(brace + 1, -1)) + '</span><span class="tok-brace">}</span>';
      } else result += '<span class="tok-' + type + '">' + escape(token) + '</span>';
      start = match.index + token.length;
    }
    return result + escape(line.slice(start));
  }).join('\n') + '\n';
  $('line-numbers').innerHTML = Array.from({ length: code.value.split('\n').length }, (_, index) => '<span>' + (index + 1) + '</span>').join('');
  renderOutline();
  syncScroll();
  cursorPosition();
}

function syncScroll() {
  $('highlight').scrollTop = code.scrollTop;
  $('highlight').scrollLeft = code.scrollLeft;
  $('line-numbers').style.transform = 'translateY(' + -code.scrollTop + 'px)';
}
function cursorPosition() {
  const prefix = code.value.slice(0, code.selectionStart);
  const line = prefix.split('\n').length;
  $('position').textContent = 'Ln ' + line + ', Col ' + (prefix.length - prefix.lastIndexOf('\n'));
  $('line-numbers').querySelector('.current')?.classList.remove('current');
  $('line-numbers').children[line - 1]?.classList.add('current');
}
function openFile(path, focus = false) {
  if (!files.has(path)) return;
  active = path;
  if (!tabs.includes(path)) tabs.push(path);
  refreshEditor();
  if (focus && !code.readOnly) code.focus();
  persist();
}
function refreshEditor() {
  const content = files.get(active);
  code.readOnly = typeof content !== 'string';
  code.value = typeof content === 'string' ? content : active ? 'Binary asset: ' + active : '';
  code.setSelectionRange(0, 0);
  code.scrollTop = code.scrollLeft = 0;
  renderTree();
  renderTabs();
  renderSource();
}

function gotoLine(index) {
  const lines = code.value.split('\n');
  const offset = lines.slice(0, index).reduce((total, line) => total + line.length + 1, 0);
  code.focus();
  code.setSelectionRange(offset, offset + (lines[index]?.length ?? 0));
  code.scrollTop = Math.max(0, index * 22 - code.clientHeight / 3);
  cursorPosition();
}
function findNext() {
  const query = $('find-input').value.toLowerCase();
  if (!query) return;
  const source = code.value.toLowerCase();
  const start = source.indexOf(query, code.selectionEnd);
  const match = start < 0 ? source.indexOf(query) : start;
  if (match < 0) return;
  code.focus();
  code.setSelectionRange(match, match + query.length);
  code.scrollTop = Math.max(0, code.value.slice(0, match).split('\n').length * 22 - code.clientHeight / 3);
  cursorPosition();
}
function showFind() {
  $('findbar').hidden = false;
  $('find-input').focus();
  $('find-input').select();
}
function toggleLogs(force = $('logs').hidden) { $('logs').hidden = !force; }

async function importProject(name, source, handle = null) {
  if (!source.length) return showStatus('The folder contains no files', 'warning', 'warn');
  epoch++;
  project = name;
  files = new Map(source);
  directory = handle;
  directoryHandles = new Map();
  entry = [...files.keys()].find(path => path === 'main.tex' && /\\documentclass\b/.test(files.get(path)))
    ?? [...files.keys()].find(path => path.endsWith('.tex') && /\\documentclass\b/.test(files.get(path)))
    ?? [...files.keys()].find(path => path.endsWith('.tex')) ?? null;
  active = entry ?? [...files.keys()].find(textFile) ?? null;
  tabs = active ? [active] : [];
  collapsed = new Set();
  folderOpen = true;
  isSample = false;
  clearPdf();
  refreshEditor();
  persist();
  if (entry) compile();
  else showStatus('Select a main TeX file', 'warning', 'warn');
}

async function openFolder() {
  if (!window.showDirectoryPicker) return $('folder-input').click();
  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    const source = [];
    async function walk(folder, prefix = '') {
      for await (const [name, item] of folder.entries()) {
        if (name.startsWith('.') || name === 'node_modules') continue;
        const path = prefix + name;
        if (item.kind === 'directory') await walk(item, path + '/');
        else {
          const file = await item.getFile();
          source.push([path, textFile(path) ? await file.text() : new Uint8Array(await file.arrayBuffer())]);
        }
      }
    }
    await walk(handle);
    await importProject(handle.name, source, handle);
  } catch (error) {
    if (error.name !== 'AbortError') $('folder-input').click();
  }
}
$('folder-input').addEventListener('change', async event => {
  const selected = Array.from(event.target.files);
  if (!selected.length) return;
  const name = selected[0].webkitRelativePath.split('/')[0];
  const source = await Promise.all(selected.filter(file => !file.webkitRelativePath.split('/').some(part => part.startsWith('.'))).map(async file => {
    const path = file.webkitRelativePath.slice(name.length + 1);
    return [path, textFile(path) ? await file.text() : new Uint8Array(await file.arrayBuffer())];
  }));
  event.target.value = '';
  await importProject(name, source);
});

function saveDownload(contents, name, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function saveFile() {
  if (!active) return;
  const path = active;
  const contents = files.get(path);
  if (!directory) return saveDownload(contents, filename(path), textFile(path) ? 'text/plain' : 'application/octet-stream');
  try {
    let handle = directoryHandles.get(path);
    if (!handle) {
      let folder = directory;
      const parts = path.split('/');
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true });
      handle = await folder.getFileHandle(parts.at(-1), { create: true });
      directoryHandles.set(path, handle);
    }
    const stream = await handle.createWritable();
    await stream.write(contents);
    await stream.close();
    showStatus('Saved ' + filename(path), 'circle-check');
  } catch (error) {
    showStatus('Could not save ' + filename(path), 'warning', 'warn');
    $('log-text').textContent = error.message;
    toggleLogs(true);
  }
}
function modal(title, markup, onDone) {
  const dialog = $('dialog');
  $('dialog-title').textContent = title;
  $('dialog-content').innerHTML = markup;
  dialog.returnValue = 'cancel';
  dialog.onclose = () => { if (dialog.returnValue === 'ok') onDone(); };
  dialog.showModal();
}
function newFile() {
  modal('New file', '<input id="new-path" type="text" required placeholder="sections/introduction.tex" aria-label="File path">', () => {
    const path = $('new-path').value.trim().replace(/\\/g, '/');
    if (!path || path.split('/').some(part => !part || part === '.' || part === '..') || files.has(path)
      || [...files.keys()].some(file => file.startsWith(path + '/') || path.startsWith(file + '/'))) {
      showStatus('Choose a new relative file path', 'warning', 'warn');
      return;
    }
    files.set(path, '');
    if (!entry && path.endsWith('.tex')) entry = path;
    openFile(path, true);
  });
}
function settings() {
  modal('Settings', '<label><input type="checkbox" id="auto-setting"' + (auto ? ' checked' : '') + '> Recompile automatically after edits</label>', () => {
    auto = $('auto-setting').checked;
    clearTimeout(autoTimer);
    persist();
  });
}
function showStatus(message, symbol = 'circle-check', style = '') {
  $('compile-status').className = style;
  $('compile-status').innerHTML = icon(symbol) + ' ' + escape(message);
}
function setCounts(errors = 0, warnings = 0) {
  $('error-count').textContent = errors;
  $('warning-count').textContent = warnings;
}
function updatePdfControls() {
  const total = pdfDoc?.numPages ?? (isSample ? 1 : null);
  $('page-number').value = total ? page : '–';
  $('page-count').textContent = total ?? '–';
  $('page-number').disabled = !total || nativeMode;
  $('previous').disabled = page <= 1 || !total;
  $('next').disabled = !total || page >= total;
  for (const id of ['zoom-out', 'zoom-in', 'zoom', 'fit']) $(id).disabled = nativeMode || !pdfDoc && !isSample;
  $('zoom').textContent = fitWidth ? 'Fit' : Math.round(zoom * 100) + '%';
}
function clearPdf() {
  clearPdfPages();
  pdfDoc?.destroy().catch(() => {});
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfDoc = pdfUrl = undefined;
  page = 1;
  nativeMode = false;
  $('download').removeAttribute('href');
  $('native-pdf').removeAttribute('src');
  $('native-pdf').hidden = $('pdf-pages').hidden = $('sample-preview').hidden = true;
  $('empty-preview').hidden = false;
  $('paper').hidden = true;
  updatePdfControls();
}
function clearPdfPages() {
  pageObserver?.disconnect();
  pageObserver = undefined;
  for (const view of pdfPages) view.task?.cancel();
  pdfPages = [];
  previewWidth = undefined;
  $('pdf-pages').replaceChildren();
}

function paperWidth() {
  const viewport = $('preview-scroll');
  const style = getComputedStyle(viewport);
  const width = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return Math.max(100, width);
}

function scrollToPdfPage(view, offset = 0) {
  const scroller = $('preview-scroll');
  const padding = parseFloat(getComputedStyle(scroller).paddingTop);
  const top = view.element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  scroller.scrollTop += top - padding + offset;
}

function updatePageFromScroll() {
  if (!pdfPages.length) return;
  const scroller = $('preview-scroll');
  const top = scroller.getBoundingClientRect().top + parseFloat(getComputedStyle(scroller).paddingTop);
  let first = 0;
  let last = pdfPages.length - 1;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (pdfPages[middle].element.getBoundingClientRect().bottom > top) last = middle;
    else first = middle + 1;
  }
  const atEnd = scroller.scrollTop > 0 && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 1;
  const current = atEnd ? pdfPages.length : first + 1;
  if (page !== current) {
    page = current;
    updatePdfControls();
  }
}

function releasePage(view) {
  view.task?.cancel();
  view.task = undefined;
  view.element.replaceChildren();
}

function renderPage(view) {
  if (view.element.firstChild) return;
  const canvas = document.createElement('canvas');
  const scale = Math.min(devicePixelRatio || 1, 2);
  const viewport = view.sheet.getViewport({ scale: view.element.clientWidth * scale / view.size.width });
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  view.element.append(canvas);
  const task = view.sheet.render({ canvasContext: canvas.getContext('2d'), viewport });
  view.task = task;
  task.promise.catch(error => {
    if (task === view.task && error.name !== 'RenderingCancelledException') {
      showStatus(error.message, 'warning', 'warn');
    }
  }).finally(() => {
    if (task === view.task) view.task = undefined;
  });
}

function resizePdf() {
  const available = paperWidth();
  const width = fitWidth ? available : Math.min(650, available) * zoom;
  $('paper').style.width = (nativeMode ? available : width) + 'px';
  updatePdfControls();
  if (!pdfPages.length || width === previewWidth) return;

  const scroller = $('preview-scroll');
  const current = pdfPages[page - 1];
  const bounds = current.element.getBoundingClientRect();
  const padding = parseFloat(getComputedStyle(scroller).paddingTop);
  const progress = previewWidth ? (scroller.getBoundingClientRect().top + padding - bounds.top) / bounds.height : 0;
  previewWidth = width;
  $('pdf-pages').style.width = width + 'px';
  scrollToPdfPage(current, Math.max(0, progress) * current.element.getBoundingClientRect().height);

  pageObserver?.disconnect();
  const observer = new IntersectionObserver(entries => {
    if (pageObserver !== observer) return;
    for (const entry of entries) {
      const view = pdfPages[Number(entry.target.dataset.page) - 1];
      if (entry.isIntersecting) renderPage(view);
      else releasePage(view);
    }
  }, { root: scroller, rootMargin: '300px 0px' });
  pageObserver = observer;
  for (const view of pdfPages) {
    releasePage(view);
    observer.observe(view.element);
  }
}
let pdfLibrary;
async function showPdf(bytes, path, buildEpoch) {
  const newUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  let newDoc;
  let newPages;
  try {
    pdfLibrary ??= import('/pdf-assets/pdf.mjs').catch(error => { pdfLibrary = undefined; throw error; });
    const library = await pdfLibrary;
    library.GlobalWorkerOptions.workerSrc = '/pdf-assets/pdf.worker.mjs';
    newDoc = await library.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
    newPages = await Promise.all(Array.from({ length: newDoc.numPages }, async (_, index) => {
      const sheet = await newDoc.getPage(index + 1);
      const size = sheet.getViewport({ scale: 1 });
      const element = document.createElement('div');
      element.className = 'pdf-page';
      element.dataset.page = index + 1;
      element.style.aspectRatio = size.width + ' / ' + size.height;
      element.setAttribute('role', 'img');
      element.setAttribute('aria-label', 'Page ' + (index + 1));
      return { element, sheet, size };
    }));
  } catch {
    // Browsers with a built-in PDF viewer can still display the PDF.
    newDoc?.destroy().catch(() => {});
    newDoc = undefined;
  }
  if (buildEpoch !== epoch) {
    newDoc?.destroy().catch(() => {});
    URL.revokeObjectURL(newUrl);
    return;
  }
  clearPdfPages();
  pdfDoc?.destroy().catch(() => {});
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfUrl = newUrl;
  pdfDoc = newDoc;
  nativeMode = !newDoc;
  page = Math.min(page, newDoc?.numPages ?? 1);
  $('download').href = pdfUrl;
  $('download').download = filename(path).replace(/\.tex$/i, '.pdf');
  $('sample-preview').hidden = $('empty-preview').hidden = true;
  $('paper').hidden = !nativeMode;
  $('native-pdf').hidden = !nativeMode;
  $('pdf-pages').hidden = nativeMode;
  if (nativeMode) $('native-pdf').src = pdfUrl + '#toolbar=0';
  else {
    pdfPages = newPages;
    $('pdf-pages').replaceChildren(...pdfPages.map(view => view.element));
  }
  resizePdf();
}
async function finishBuild(data, buildEpoch, path) {
  clearTimeout(compileTimer);
  try {
    if (buildEpoch !== epoch) return;
    if (data.error) throw new Error(data.error);
    const { result, pdf, loadErrors = [] } = data;
    const diagnostics = result.diagnostics ?? [];
    const warnings = diagnostics.filter(item => item.severity === 'warning').length || Number(result.status === 'warnings');
    const errors = diagnostics.filter(item => item.severity === 'error').length || Number(['failed', 'errors'].includes(result.status));
    const lines = diagnostics.map(item => [item.severity?.toUpperCase(), [item.file, item.line].filter(Boolean).join(':'), item.message].filter(Boolean).join('  '));
    const missingPackage = diagnostics.some(item => item.severity === 'error' &&
      /\bFile [\x60'‘][^'’\r\n]+\.(?:sty|cls)['’] not found/i.test(item.message));
    if (missingPackage) {
      lines.push('', 'Add the missing package or class and its dependencies to the project folder or tex-assets/local, then recompile.');
    }
    if (!pdf?.byteLength) {
      const missingAssets = result.missingFiles?.filter(name =>
        /^(?:[^.\/]+\/)*[^.\/]+\.(?:bib|bst|tfm|vf|otf|ttf|pfb|enc|map)$/i.test(name));
      if (missingAssets?.length) lines.push('', 'Missing assets: ' + missingAssets.join(', '));
    }
    lines.push(...loadErrors);
    if (result.message) lines.push(result.message);
    $('log-text').textContent = lines.join('\n').trim() || 'Compilation completed without diagnostics.';
    setCounts(errors, warnings);
    if (pdf?.byteLength) {
      await showPdf(pdf, path, buildEpoch);
      if (buildEpoch !== epoch) return;
      showStatus(errors ? 'Rendered with errors' : warnings ? 'Rendered with warnings' : 'Compiled successfully',
        errors || warnings ? 'warning' : 'circle-check', errors || warnings ? 'warn' : '');
    } else {
      showStatus('Compilation failed', 'circle-x', 'failed');
      toggleLogs(true);
    }
  } catch (error) {
    if (buildEpoch === epoch) {
      showStatus('Compilation unavailable', 'circle-x', 'failed');
      setCounts(1);
      $('log-text').textContent = error.message + '\n\nRun npm install to make the compiler and PDF renderer available locally.';
      toggleLogs(true);
    }
  } finally {
    busy = false;
    $('compile').disabled = false;
    $('compile').lastElementChild.textContent = 'Recompile';
    if (buildQueued) {
      buildQueued = false;
      compile();
    }
  }
}
function compile() {
  clearTimeout(autoTimer);
  if (!entry || !files.has(entry)) {
    showStatus('Select a main TeX file', 'warning', 'warn');
    return;
  }
  if (busy) { buildQueued = true; return; }
  const buildEpoch = epoch;
  const path = entry;
  busy = true;
  $('compile').disabled = true;
  $('compile').lastElementChild.textContent = 'Compiling…';
  $('log-text').textContent = 'Compiling ' + path + '…';
  showStatus('Compiling ' + filename(path), 'terminal');
  worker ??= new Worker('/tex-worker.js', { type: 'module' });
  worker.onmessage = event => finishBuild(event.data, buildEpoch, path);
  worker.onerror = event => {
    worker.terminate();
    worker = undefined;
    finishBuild({ error: event.message || 'The TeX worker could not start.' }, buildEpoch, path);
  };
  compileTimer = setTimeout(() => {
    worker.terminate();
    worker = undefined;
    finishBuild({ error: 'Compilation exceeded 60 seconds.' }, buildEpoch, path);
  }, 60000);
  worker.postMessage({ entry: path, files: [...files] });
}

function toggleSidebar() {
  const sidebar = $('sidebar');
  sidebar.hidden = !sidebar.hidden;
  sidebar.parentElement.classList.toggle('sidebar-hidden', sidebar.hidden);
  $('toggle-sidebar').setAttribute('aria-expanded', String(!sidebar.hidden));
}
function setMain() {
  if (!active?.endsWith('.tex')) return showStatus('Open a .tex file to set it as main', 'warning', 'warn');
  entry = active;
  persist();
  showStatus('Main file set to ' + filename(entry));
}
const menus = {
  File: [['Open Folder…', openFolder], ['New File…', newFile], ['Save File', saveFile, 'Ctrl+S']],
  Edit: [['Undo', () => { code.focus(); document.execCommand('undo'); }], ['Redo', () => { code.focus(); document.execCommand('redo'); }], ['Find…', showFind, 'Ctrl+F']],
  View: [['Toggle Explorer', toggleSidebar], ['Compiler Output', () => toggleLogs()], ['Fit PDF to Width', () => $('fit').click()], ['Settings…', settings]],
  LaTeX: [['Recompile', compile, 'Ctrl+Enter'], ['Set Active File as Main', setMain], ['Download PDF', () => { if (pdfUrl) $('download').click(); }]]
};
function closeMenus() {
  document.querySelector('.menu')?.remove();
  document.querySelectorAll('.menu-trigger').forEach(button => button.setAttribute('aria-expanded', 'false'));
}
for (const [name, options] of Object.entries(menus)) {
  const button = document.createElement('button');
  button.className = 'menu-trigger';
  button.textContent = name;
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => {
    const wasOpen = button.getAttribute('aria-expanded') === 'true';
    closeMenus();
    if (wasOpen) return;
    button.setAttribute('aria-expanded', 'true');
    const menu = document.createElement('div');
    menu.className = 'menu';
    menu.style.left = Math.min(button.getBoundingClientRect().left, window.innerWidth - 220) + 'px';
    for (const [label, action, shortcut] of options) {
      const item = document.createElement('button');
      item.innerHTML = escape(label) + (shortcut ? '<kbd>' + escape(shortcut) + '</kbd>' : '');
      item.onclick = () => { closeMenus(); action(); };
      menu.append(item);
    }
    $('menus').append(menu);
  });
  $('menus').append(button);
}
document.addEventListener('click', event => {
  if (!event.target.closest('#menus')) closeMenus();
  const folder = event.target.closest('[data-folder]')?.dataset.folder;
  const file = event.target.closest('[data-file]')?.dataset.file;
  const close = event.target.closest('[data-close]')?.dataset.close;
  const line = event.target.closest('[data-line]')?.dataset.line;
  if (folder != null) {
    if (collapsed.has(folder)) collapsed.delete(folder); else collapsed.add(folder);
    renderTree();
  }
  if (file) openFile(file, true);
  if (close) {
    const index = tabs.indexOf(close);
    tabs = tabs.filter(path => path !== close);
    if (active === close) { active = tabs[Math.max(0, index - 1)] ?? null; refreshEditor(); }
    else renderTabs();
    persist();
  }
  if (line != null) gotoLine(Number(line));
});

code.addEventListener('input', () => {
  if (!active || code.readOnly) return;
  files.set(active, code.value);
  renderSource();
  persist();
  if (auto) { clearTimeout(autoTimer); autoTimer = setTimeout(compile, 1000); }
});
code.addEventListener('scroll', syncScroll);
for (const area of document.querySelectorAll('.scroll-area')) {
  let idleTimer;
  area.addEventListener('scroll', () => {
    area.classList.add('is-scrolling');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => area.classList.remove('is-scrolling'), 900);
  }, { passive: true });
}
for (const event of ['select', 'click', 'keyup']) code.addEventListener(event, cursorPosition);
code.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !event.shiftKey && !code.readOnly) {
    event.preventDefault();
    document.execCommand('insertText', false, '  ');
  }
});
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveFile(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); showFind(); }
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); compile(); }
  if (event.key === 'Escape') { closeMenus(); $('findbar').hidden = true; }
});
$('open-folder').onclick = openFolder;
$('toggle-sidebar').onclick = toggleSidebar;
$('new-file').onclick = newFile;
$('project-toggle').onclick = () => { folderOpen = !folderOpen; renderTree(); };
$('outline-toggle').onclick = () => {
  outlineOpen = !outlineOpen;
  $('outline-tree').hidden = !outlineOpen;
  $('outline-toggle').setAttribute('aria-expanded', outlineOpen);
  $('outline-toggle').querySelector('i').outerHTML = icon(outlineOpen ? 'chevron-down' : 'chevron-right');
};
$('search').onclick = showFind;
$('close-find').onclick = () => { $('findbar').hidden = true; code.focus(); };
$('find-next').onclick = findNext;
$('find-input').onkeydown = event => { if (event.key === 'Enter') findNext(); };
$('settings').onclick = settings;
$('compile').onclick = compile;
for (const id of ['activity-logs', 'show-logs', 'status-errors']) $(id).onclick = () => toggleLogs();
$('close-logs').onclick = () => toggleLogs(false);
function goToPage(value) {
  if (!pdfDoc) return;
  const requested = Number(value);
  if (Number.isFinite(requested) && requested !== 0) {
    page = Math.max(1, Math.min(pdfDoc.numPages, Math.trunc(requested)));
  }
  scrollToPdfPage(pdfPages[page - 1]);
  updatePdfControls();
}
$('preview-scroll').addEventListener('scroll', updatePageFromScroll, { passive: true });
$('previous').onclick = () => goToPage(page - 1);
$('next').onclick = () => goToPage(page + 1);
$('page-number').onchange = event => goToPage(event.target.value);
$('page-number').onkeydown = event => { if (event.key === 'Enter') event.target.blur(); };
function changeZoom(value) {
  fitWidth = false;
  zoom = Math.max(.5, Math.min(3, Math.round(value * 100) / 100));
  resizePdf();
}
$('zoom-in').onclick = () => changeZoom(zoom + .15);
$('zoom-out').onclick = () => changeZoom(zoom - .15);
$('zoom').onclick = () => changeZoom(1);
$('fit').onclick = () => { fitWidth = !fitWidth; resizePdf(); };
new ResizeObserver(resizePdf).observe($('preview-scroll'));
const splitter = $('splitter');
function resizeSplit(percent) {
  document.documentElement.style.setProperty('--split', Math.max(26, Math.min(74, percent)) + '%');
}
splitter.onpointerdown = event => splitter.setPointerCapture(event.pointerId);
splitter.onpointermove = event => {
  if (!splitter.hasPointerCapture(event.pointerId)) return;
  const rect = splitter.parentElement.getBoundingClientRect();
  resizeSplit((event.clientX - rect.left) * 100 / rect.width);
};
splitter.onkeydown = event => {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  const rect = splitter.parentElement.getBoundingClientRect();
  resizeSplit((splitter.getBoundingClientRect().left - rect.left) * 100 / rect.width + (event.key === 'ArrowLeft' ? -3 : 3));
};

hydrateIcons();
if (matchMedia('(max-width: 740px)').matches) toggleSidebar();
refreshEditor();
if (!isSample) clearPdf();
$('log-text').textContent = 'Compiler output appears after a build.';
updatePdfControls();
if (saved?.entry && !isSample) compile();
else if (entry) {
  fetch('/engine-module', { redirect: 'manual' }).then(response => {
    if (response.type === 'opaqueredirect') compile();
  }).catch(() => {});
}
