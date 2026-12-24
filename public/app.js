import { icon, hydrateIcons } from './icons.js';
import { renderVisualDocument } from './visual-preview.js';
import { focusVisualSource, installVisualFormatting } from './visual-editing.js';
import { installReferences } from './references.js';

const $ = id => document.getElementById(id);
const code = $('code');
const highlight = $('highlight');
const lineNumbers = $('line-numbers');
const layout = $('workspace-layout');
const visualPane = document.querySelector('.visual-pane');
const pdfPane = document.querySelector('.preview-pane');
const visualDocument = $('visual-document');
const hideVisualFormatting = installVisualFormatting(visualDocument);
const references = installReferences({
  replaceSource: replaceVisualSource,
  saveFile,
  resolveFile(value) {
    const parts = value.trim().replace(/\\/g, '/').split('/');
    const relative = parentPath(active).split('/').filter(Boolean);
    if (!parts[0] || value.includes(':')) return null;
    for (const part of parts) {
      if (part === '..') {
        if (!relative.length) return null;
        relative.pop();
      } else if (part && part !== '.') relative.push(part);
    }
    const path = relative.join('/');
    return files.has(path) ? path : null;
  },
  openFile
});
let visualImageUrls = new Map();
let equationEditorEvents;
let undoTarget = code;
const storeKey = 'typeset.workspace';
const activeKey = 'active-workspace';
const copyKey = 'imported-copy';
const folderAccess = { mode: 'readwrite' };
const textFile = path => /\.(?:tex|sty|cls|clo|bib|bst|txt|md|cfg|def|fd|ltx|ldf|bbx|cbx|dbx|lbx|enc|map|fontspec|csv|tsv)$/i.test(path);
const latexSource = path => /\.(?:tex|cls|sty|ltx|def|cfg)$/i.test(path);
const bibliographySource = path => /\.bib$/i.test(path);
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
const database = await openStorage().catch(() => null);
async function storedWorkspaces() {
  if (!database) return [];
  return new Promise(resolve => {
    // Array keys hold imported file contents. String keys hold workspace metadata.
    const request = database.transaction('workspace').objectStore('workspace').getAll(IDBKeyRange.upperBound([], true));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve([]);
  });
}
const stored = await storedWorkspaces();
const history = new Map(stored.filter(record => record.id).map(record => [record.id, record]));
const savedSelection = stored.find(record => record.activeId);
const savedCopy = stored.find(record => record.copy)?.copy;
const savedWorkspace = history.get(savedSelection?.activeId) ?? (savedSelection?.imported && savedCopy && {
  ...savedCopy, ...savedSelection.imported
});
let project = '';
let files = new Map();
let folders = new Set();
let drafts = new Map();
let entry = null;
let active = null;
let tabs = [];
let directory = null;
let workspaceId = null;
let lastOpened = 0;
let workspaceOpen = false;
let changingFolder = false;
let fileOperation = false;
let copyChanged = false;
let copyStorageFailed = !database;
let folderOpen = true;
let outlineOpen = true;
let collapsed = new Set();
let auto = localStorage.getItem('typeset.auto') === 'true';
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

function persist({ activate = false, saveCopy = false } = {}) {
  const snapshot = { id: workspaceId, name: project, directory, lastOpened, drafts: [...drafts], entry, active, tabs: [...tabs] };
  if (directory) history.set(workspaceId, snapshot);
  if (!database) return;
  // Keep file contents separate so typing only saves drafts and editor state.
  const transaction = database.transaction('workspace', 'readwrite');
  const store = transaction.objectStore('workspace');
  if (saveCopy) {
    store.put({ source: [...files], subfolders: [...folders] }, [copyKey, workspaceId]);
    snapshot.drafts = [];
  }
  if (!directory && !saveCopy && !history.has(workspaceId)) {
    const request = store.get(workspaceId);
    request.onsuccess = () => { if (request.result) store.put(snapshot, snapshot.id); };
  } else {
    store.put(snapshot, workspaceId);
  }
  if (activate) {
    store.put({ activeId: workspaceId }, activeKey);
    store.delete(copyKey);
  }
  if (!directory) {
    transaction.oncomplete = () => {
      const previous = history.get(snapshot.id);
      if (!saveCopy && !previous) return;
      history.set(snapshot.id, snapshot);
      if (!workspaceOpen && previous?.lastOpened !== snapshot.lastOpened) renderRecentProjects();
    };
    transaction.onabort = () => {
      if (workspaceId !== snapshot.id) return;
      copyStorageFailed = true;
      showStatus('Could not store the imported project in this browser.', 'warning', 'warn');
    };
  }
}

function clearActiveWorkspace(id) {
  if (!database) return;
  const store = database.transaction('workspace', 'readwrite').objectStore('workspace');
  const request = store.get(activeKey);
  request.onsuccess = () => {
    if (request.result?.activeId !== id) return;
    store.delete(activeKey);
    store.delete(copyKey);
  };
}

function readImportedCopy(snapshot) {
  if (snapshot.source) return snapshot;
  return new Promise((resolve, reject) => {
    const request = database.transaction('workspace').objectStore('workspace').get([copyKey, snapshot.id]);
    request.onsuccess = () => {
      if (request.result) resolve(request.result);
      else reject(new Error('The imported copy is no longer available. Open the original folder again.'));
    };
    request.onerror = () => reject(request.error);
  });
}

function rowActions(path, kind) {
  return '<button class="row-actions" data-actions="' + escape(path) + '" data-kind="' + kind
    + '" aria-label="Actions for ' + escape(path) + '" aria-haspopup="true" aria-expanded="false">' + icon('ellipsis') + '</button>';
}

function renderTree() {
  closeRowMenu();
  $('project-name').textContent = project;
  $('tree-name').textContent = project;
  $('project-toggle').firstElementChild.outerHTML = icon(folderOpen ? 'chevron-down' : 'chevron-right');
  $('project-toggle').setAttribute('aria-expanded', folderOpen);
  $('file-tree').hidden = !folderOpen;

  const children = new Map();
  function add(path, folder) {
    const parent = parentPath(path);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push({ path, folder });
  }
  for (const path of folders) add(path, true);
  for (const path of files.keys()) add(path, false);

  function rows(parent, depth = 0) {
    return (children.get(parent) ?? []).sort((a, b) => Number(b.folder) - Number(a.folder)
      || filename(a.path).localeCompare(filename(b.path))).map(({ path, folder }) => {
      const open = !collapsed.has(path);
      const state = folder ? ' data-folder="' + escape(path) + '" aria-expanded="' + open + '"'
        : ' data-file="' + escape(path) + '" aria-haspopup="true" aria-expanded="false"'
          + (path === active ? ' aria-current="true"' : '');
      const mark = folder ? icon(open ? 'chevron-down' : 'chevron-right') + icon('folder') : fileMark(path);
      const button = '<button class="tree-row"' + state + ' style="padding-left:' + ((folder ? 12 : 22) + depth * 15)
        + 'px" title="' + escape(path) + '">' + mark + '<span>' + escape(filename(path)) + '</span></button>';
      return '<div class="tree-item">' + button + (folder ? rowActions(path, 'folder') : '') + '</div>'
        + (folder && open ? rows(path, depth + 1) : '');
    }).join('');
  }
  $('file-tree').innerHTML = rows('') || '<p class="sidebar-note">No files in this folder.</p>';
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
  const headings = active && /\.tex$/i.test(active) ? outlineItems() : [];
  const base = headings.length ? Math.min(...headings.map(item => item.level)) : 0;
  $('outline-tree').innerHTML = headings.map(({ line, level, title, number }) => '<button class="outline-row" data-line="' + line + '" style="padding-left:' + (15 + (level - base) * 12) + 'px">' + icon('hash') + '<span>' + escape([number, title].filter(Boolean).join('  ')) + '</span></button>').join('') || '<p class="sidebar-note">No sections in this file.</p>';
}

function highlightSource(layer, value, latex = true) {
  const pattern = /(?<!\\)%.*|\\(?:begin|end)\{[^}]*\}|\\[a-zA-Z@]+\*?|\\[^\n]|\$[^$\n]*\$|[{}\[\]]/g;
  const lines = value.split('\n').map(line => {
    if (!latex) return escape(line);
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
  });
  layer.innerHTML = lines.map(line => '<span class="source-line">' + (line || '<br>') + '</span>').join('');
  return lines.length;
}

function renderSource() {
  const count = highlightSource(highlight, code.value, latexSource(active));
  lineNumbers.innerHTML = Array.from({ length: count }, (_, index) => '<span>' + (index + 1) + '</span>').join('');
  renderOutline();
  syncLineNumbers();
  cursorPosition();
}

function syncLineNumbers() {
  const heights = Array.from(highlight.children, line => line.offsetHeight);
  heights.forEach((height, index) => { lineNumbers.children[index].style.height = height + 'px'; });
  syncScroll();
}

function syncScroll() {
  highlight.scrollTop = code.scrollTop;
  lineNumbers.style.transform = 'translateY(' + -code.scrollTop + 'px)';
}
function cursorPosition() {
  const prefix = code.value.slice(0, code.selectionStart);
  const line = prefix.split('\n').length;
  $('position').textContent = 'Ln ' + line + ', Col ' + (prefix.length - prefix.lastIndexOf('\n'));
  lineNumbers.querySelector('.current')?.classList.remove('current');
  lineNumbers.children[line - 1]?.classList.add('current');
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
  $('file-language').textContent = !active ? '' : code.readOnly ? 'Binary'
    : latexSource(active) ? 'LaTeX' : bibliographySource(active) ? 'BibTeX' : 'Plain text';
  code.setSelectionRange(0, 0);
  code.scrollTop = code.scrollLeft = 0;
  renderTree();
  renderTabs();
  renderSource();
  renderVisual();
}

function renderVisual() {
  equationEditorEvents?.abort();
  hideVisualFormatting();
  const canPreview = !visualPane.hidden && active && !code.readOnly;
  const bibliography = canPreview && bibliographySource(active);
  const supported = canPreview && /\.tex$/i.test(active);
  const nextImageUrls = new Map();
  $('visual-file').textContent = supported || bibliography ? filename(active) : '';
  $('visual-note').hidden = Boolean(supported || bibliography);
  visualPane.classList.toggle('bibliography', Boolean(bibliography));
  references.show(bibliography ? active : null, bibliography ? code.value : '');
  references.setSaveEnabled(bibliography && (!directory || drafts.has(active)));
  visualDocument.replaceChildren(...(supported ? renderVisualDocument(code.value, {
    files, path: active, entry: entry ?? '', loadPdf: loadPdfLibrary,
    imageUrl(path, contents, type) {
      const previous = nextImageUrls.get(path) ?? visualImageUrls.get(path);
      if (previous?.contents === contents) {
        nextImageUrls.set(path, previous);
        return previous.url;
      }
      const url = URL.createObjectURL(new Blob([contents], { type }));
      nextImageUrls.set(path, { contents, url });
      return url;
    },
    replaceText(start, end, latex) {
      code.setRangeText(latex, start, end, 'preserve');
      updateSource(false);
    },
    commit(start, end, latex, focusOffset, focusHandle) {
      replaceVisualSource(start, end, latex);
      focusVisualSource(visualDocument, focusOffset, focusHandle);
    },
    sourceHistory(command, offset) {
      code.focus({ preventScroll: true });
      document.execCommand(command);
      focusVisualSource(visualDocument, offset);
    },
    editEquation
  }) : []));
  for (const [path, image] of visualImageUrls) {
    if (nextImageUrls.get(path) !== image) URL.revokeObjectURL(image.url);
  }
  visualImageUrls = nextImageUrls;
}

function replaceVisualSource(start, end, latex) {
  if (start === end && !latex) {
    // A paragraph cleared in the visual editor can still be present without any source text.
    renderVisual();
    return;
  }
  code.focus({ preventScroll: true });
  code.setSelectionRange(start, end);
  const changed = latex ? document.execCommand('insertText', false, latex) : document.execCommand('delete');
  if (!changed) {
    code.setRangeText(latex, start, end, 'end');
    updateSource(true);
  }
}

function editEquation(equation, range) {
  const existing = visualDocument.querySelector('form');
  if (existing) return existing.querySelector('textarea').focus();
  const block = equation.closest('.visual-block');
  const index = [...visualDocument.querySelectorAll('.visual-math')].indexOf(equation);
  const form = document.createElement('form');
  form.className = 'visual-editor';
  form.innerHTML = '<div class="source"><pre aria-hidden="true"></pre>' +
    '<textarea class="scroll-area" aria-label="Equation LaTeX" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea></div>' +
    '<div class="visual-editor-actions"><button type="button">Cancel</button><button type="submit" class="outline-button">Apply</button></div>';
  const field = form.querySelector('textarea');
  const layer = form.querySelector('pre');
  field.value = code.value.slice(range.start, range.end);
  // The editable range excludes the delimiters used by the source highlighter.
  const inlineDollar = !equation.classList.contains('display-math') && code.value[range.start - 1] === '$';
  function syncEquationScroll() {
    layer.scrollTop = field.scrollTop;
    layer.scrollLeft = field.scrollLeft;
  }
  function renderEquationSource() {
    if (inlineDollar && !/[\n$]/.test(field.value)) {
      const token = document.createElement('span');
      token.className = 'tok-math';
      token.textContent = field.value;
      layer.replaceChildren(token);
      field.rows = 1;
    } else {
      field.rows = Math.min(12, highlightSource(layer, field.value));
    }
    syncEquationScroll();
  }
  field.oninput = renderEquationSource;
  field.onscroll = syncEquationScroll;
  block.append(form);
  renderEquationSource();
  field.focus();
  field.setSelectionRange(0, 0);
  const events = new AbortController();
  equationEditorEvents = events;
  function close(restoreFocus = true) {
    events.abort();
    form.remove();
    if (restoreFocus) equation.focus({ preventScroll: true });
  }
  document.addEventListener('click', event => {
    if (form.contains(event.target)) return;
    close(false);
    if (equation.contains(event.target)) event.stopPropagation();
  }, { capture: true, signal: events.signal });
  form.querySelector('[type=button]').onclick = () => close();
  form.onsubmit = event => {
    event.preventDefault();
    const { start, end } = range;
    if (field.value === code.value.slice(start, end)) return close();
    replaceVisualSource(start, end, field.value);
    visualDocument.querySelectorAll('.visual-math')[index]?.focus({ preventScroll: true });
  };
  form.onkeydown = event => {
    const shortcut = event.ctrlKey || event.metaKey;
    const save = shortcut && event.key.toLowerCase() === 's';
    if (event.key === 'Escape' || (shortcut && event.key === 'Enter') || save) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') close();
      else form.requestSubmit();
      if (save) saveFile();
    }
  };
}

function setLayout(mode) {
  const leavingVisualOnly = pdfPane.hidden && mode !== 'visual';
  const changingVisual = visualPane.hidden !== (mode === 'pdf');
  layout.value = mode;
  localStorage.setItem('typeset.layout', mode);
  document.querySelector('.working').dataset.layout = mode;
  visualPane.hidden = mode === 'pdf';
  pdfPane.hidden = mode === 'visual';
  if (pdfPane.hidden) {
    clearTimeout(autoTimer);
    buildQueued = false;
  }
  if (changingVisual) renderVisual();
  if (leavingVisualOnly && entry && (auto || !pdfUrl)) compile();
}

function scrollToSource(top) {
  code.scrollTop = highlight.scrollTop + top - highlight.getBoundingClientRect().top - code.clientHeight / 3;
  syncScroll();
}

function gotoLine(index) {
  const lines = code.value.split('\n');
  const offset = lines.slice(0, index).reduce((total, line) => total + line.length + 1, 0);
  code.focus();
  code.setSelectionRange(offset, offset + (lines[index]?.length ?? 0));
  scrollToSource(highlight.children[index].getBoundingClientRect().top);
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
  const prefix = code.value.slice(0, match);
  const line = highlight.children[prefix.split('\n').length - 1];
  let column = match - prefix.lastIndexOf('\n') - 1;
  const range = document.createRange();
  range.selectNodeContents(line);
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (column < node.length) {
      range.setStart(node, column);
      range.setEnd(node, column + 1);
      break;
    }
    column -= node.length;
  }
  scrollToSource(range.getBoundingClientRect().top);
  cursorPosition();
}
function showFind() {
  $('findbar').hidden = false;
  $('find-input').focus();
  $('find-input').select();
}
function toggleLogs(force = $('logs').hidden) { $('logs').hidden = !force; }

function parentPath(path) {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}

function mainFile() {
  const texFiles = [...files.keys()].filter(path => /\.tex$/i.test(path));
  const documents = texFiles.filter(path => /\\documentclass\b/.test(files.get(path)));
  return (documents.includes('main.tex') ? 'main.tex' : documents[0]) ?? texFiles[0] ?? null;
}

function setWorkspaceVisible(open) {
  workspaceOpen = open;
  $('home').hidden = open;
  for (const id of ['menus', 'project-title', 'open-folder', 'workspace', 'status-bar']) $(id).hidden = !open;
}

const openedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function renderRecentProjects() {
  const recent = [...history.values()].sort((a, b) => (b.lastOpened ?? 0) - (a.lastOpened ?? 0));
  const list = $('recent-list');
  list.hidden = !recent.length;
  $('recent-empty').hidden = Boolean(recent.length);
  list.innerHTML = recent.map(snapshot => {
    const name = snapshot.directory?.name ?? snapshot.name;
    const details = [];
    if (!snapshot.directory) details.push('Imported copy');
    if (snapshot.lastOpened) {
      const opened = new Date(snapshot.lastOpened);
      details.push('<time datetime="' + opened.toISOString() + '">' + escape(openedDate.format(opened)) + '</time>');
    }
    return '<li><button class="recent-project" data-project="' + escape(snapshot.id) + '" title="' + escape(name) + '">'
      + icon('folder') + '<span><span class="recent-project-name">' + escape(name) + '</span>'
      + (details.length ? '<span class="recent-project-details">' + details.join(' · ') + '</span>' : '')
      + '</span>' + icon('chevron-right') + '</button></li>';
  }).join('');
}

function resetBuild() {
  epoch++;
  buildQueued = false;
  clearTimeout(autoTimer);
  clearPdf();
  setCounts();
  $('log-text').textContent = 'Compiler output appears after a build.';
  toggleLogs(false);
}

function importProject(name, source, subfolders, handle = null, previous = null, restoring = false) {
  project = name;
  files = new Map(source);
  folders = subfolders;
  directory = handle;
  workspaceId = previous?.id ?? (crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'));
  lastOpened = restoring && previous.lastOpened ? previous.lastOpened : Date.now();
  drafts = new Map((previous?.drafts ?? []).filter(([path]) => typeof files.get(path) === 'string'));
  for (const [path, contents] of drafts) files.set(path, contents);
  entry = files.has(previous?.entry) ? previous.entry : mainFile();
  active = previous && previous.active === null ? null : files.has(previous?.active)
    ? previous.active : entry ?? files.keys().next().value ?? null;
  tabs = (previous?.tabs ?? []).filter(path => files.has(path));
  if (active && !tabs.includes(active)) tabs.push(active);
  collapsed = new Set();
  folderOpen = true;
  copyChanged = false;
  copyStorageFailed = !database;
  $('resume-folder').hidden = true;
  $('copy-note').hidden = Boolean(handle);
  $('findbar').hidden = true;
  setWorkspaceVisible(true);
  resetBuild();
  refreshEditor();
  if (!restoring || !previous.lastOpened) {
    persist({ activate: true, saveCopy: !handle && (!previous || Boolean(previous.source)) });
  }
  if (entry && !pdfPane.hidden) compile();
  else if (entry) showStatus('Ready');
  else showStatus('Create or open a TeX file', 'file');
}

function closeFolder() {
  if (changingFolder || fileOperation || !confirmLeaveCopy()) return;
  clearActiveWorkspace(workspaceId);
  resetBuild();
  directory = workspaceId = active = entry = null;
  files.clear();
  folders.clear();
  drafts.clear();
  tabs = [];
  copyChanged = false;
  refreshEditor();
  setWorkspaceVisible(false);
  renderRecentProjects();
  setHomeStatus('');
  $('home-open-folder').focus();
}

function confirmLeaveCopy() {
  return !copyStorageFailed || !copyChanged || window.confirm('Leave this imported folder? Changes to the imported copy may be lost.');
}

function setHomeStatus(message) {
  const text = message || (!window.showDirectoryPicker
    ? 'This browser imports a copy of a folder containing at least one file.' : '');
  $('home-status').textContent = text;
  $('home-status').hidden = !text;
}

function folderError(error) {
  const message = 'Could not open folder. ' + error.message;
  if (workspaceOpen) showStatus(message, 'warning', 'warn');
  else setHomeStatus(message);
}

function skipEntry(name) {
  return name.startsWith('.') || name === 'node_modules';
}

async function readProjectFile(file, path) {
  if (textFile(path)) return file.text();
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const contents = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(contents)) return contents;
  } catch {
    // The file contains binary data.
  }
  return bytes;
}

async function loadFolder(load, trigger) {
  setHomeStatus('');
  changingFolder = true;
  $('home-open-folder').disabled = $('open-folder').disabled = true;
  $('resume-folder').disabled = true;
  $('recent-list').inert = true;
  $('workspace').inert = $('menus').inert = true;
  try {
    await load();
  } catch (error) {
    if (error.name !== 'AbortError') folderError(error);
  } finally {
    changingFolder = false;
    $('home-open-folder').disabled = $('open-folder').disabled = false;
    $('resume-folder').disabled = false;
    $('recent-list').inert = false;
    $('workspace').inert = $('menus').inert = false;
    if (!workspaceOpen) (trigger ?? ($('resume-folder').hidden ? $('home-open-folder') : $('resume-folder'))).focus();
    else if (active) code.focus();
    else if (!$('sidebar').hidden) $('new-file').focus();
    else $('toggle-sidebar').focus();
  }
}

async function loadDirectory(handle, previous, restoring = false) {
  const source = [];
  const subfolders = new Set();
  async function walk(folder, prefix = '') {
    for await (const [name, item] of folder.entries()) {
      if (skipEntry(name)) continue;
      const path = prefix + name;
      if (item.kind === 'directory') {
        subfolders.add(path);
        await walk(item, path + '/');
      } else {
        source.push([path, await readProjectFile(await item.getFile(), path)]);
      }
    }
  }
  await walk(handle);
  importProject(handle.name, source, subfolders, handle, previous, restoring);
}

function openFolder() {
  if (changingFolder || fileOperation || !confirmLeaveCopy()) return;
  if (!window.showDirectoryPicker) return $('folder-input').click();
  return loadFolder(async () => {
    const handle = await window.showDirectoryPicker(folderAccess);
    let previous;
    for (const snapshot of history.values()) {
      if (snapshot.directory && await snapshot.directory.isSameEntry(handle)) {
        previous = snapshot;
        break;
      }
    }
    await loadDirectory(handle, previous);
  });
}

function openRecentProject(snapshot, trigger) {
  if (changingFolder) return;
  return loadFolder(async () => {
    const handle = snapshot.directory;
    if (!handle) {
      const copy = await readImportedCopy(snapshot);
      importProject(snapshot.name, copy.source, new Set(copy.subfolders), null, history.get(snapshot.id) ?? snapshot);
    } else if (await handle.requestPermission(folderAccess) === 'granted') {
      await loadDirectory(handle, snapshot);
    } else {
      setHomeStatus('Folder access was not granted. You can try again or open another folder.');
    }
  }, trigger);
}

function restoreWorkspace(snapshot) {
  return loadFolder(async () => {
    const handle = snapshot.directory;
    if (!handle) {
      const copy = await readImportedCopy(snapshot);
      importProject(snapshot.name, copy.source, new Set(copy.subfolders), null, snapshot, true);
    } else if (await handle.queryPermission(folderAccess) === 'granted') {
      await loadDirectory(handle, snapshot, true);
    } else {
      const button = $('resume-folder');
      button.hidden = false;
      setHomeStatus('Allow access to resume “' + handle.name + '”.');
      button.onclick = () => loadFolder(async () => {
        if (await handle.requestPermission(folderAccess) === 'granted') {
          await loadDirectory(handle, snapshot, true);
        } else {
          setHomeStatus('Folder access was not granted. You can try again or open another folder.');
        }
      });
    }
  });
}

$('folder-input').addEventListener('change', event => {
  const selected = Array.from(event.target.files);
  event.target.value = '';
  if (!selected.length) {
    if (!workspaceOpen) setHomeStatus('This browser needs a folder containing at least one file.');
    return;
  }
  loadFolder(async () => {
    const name = selected[0].webkitRelativePath.split('/')[0];
    const subfolders = new Set();
    const source = [];
    for (const file of selected) {
      const parts = file.webkitRelativePath.split('/').slice(1);
      if (parts.some(skipEntry)) continue;
      const path = parts.join('/');
      for (let i = 1; i < parts.length; i++) subfolders.add(parts.slice(0, i).join('/'));
      source.push([path, await readProjectFile(file, path)]);
    }
    importProject(name, source, subfolders);
  });
});

function saveDownload(contents, name, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function directoryAt(path) {
  let folder = directory;
  for (const part of path ? path.split('/') : []) folder = await folder.getDirectoryHandle(part);
  return folder;
}

async function writeFile(handle, contents) {
  const stream = await handle.createWritable();
  try {
    await stream.write(contents);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}

async function saveFile() {
  if (!active || fileOperation || changingFolder) return;
  const path = active;
  const contents = files.get(path);
  if (!directory) return saveDownload(contents, filename(path), typeof contents === 'string' ? 'text/plain' : 'application/octet-stream');
  fileOperation = true;
  try {
    const parent = await directoryAt(parentPath(path));
    await writeFile(await parent.getFileHandle(filename(path)), contents);
    if (files.get(path) === contents) drafts.delete(path);
    persist();
    showStatus('Saved ' + filename(path), 'circle-check');
  } catch (error) {
    showStatus('Could not save ' + filename(path) + '. ' + error.message, 'warning', 'warn');
  } finally {
    fileOperation = false;
    references.setSaveEnabled(!directory || drafts.has(active));
  }
}

const dialog = $('dialog');
$('dialog-cancel').onclick = () => dialog.close();
dialog.addEventListener('cancel', event => { if ($('dialog-confirm').disabled) event.preventDefault(); });
function modal(title, markup, onDone, confirmLabel = 'Done') {
  if (!workspaceOpen || changingFolder || fileOperation || dialog.open) return;
  $('dialog-title').textContent = title;
  $('dialog-content').innerHTML = markup;
  $('dialog-error').hidden = true;
  $('dialog-confirm').textContent = confirmLabel;
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (fileOperation) return;
    fileOperation = $('dialog-confirm').disabled = $('dialog-cancel').disabled = true;
    const input = $('file-path');
    if (input) input.readOnly = true;
    try {
      await onDone();
      dialog.close();
    } catch (error) {
      $('dialog-error').textContent = error.message;
      $('dialog-error').hidden = false;
    } finally {
      fileOperation = $('dialog-confirm').disabled = $('dialog-cancel').disabled = false;
      if (input) input.readOnly = false;
      if (dialog.open) (input ?? $('dialog-confirm')).focus();
      else if (active && !code.readOnly) code.focus();
      else $('new-file').focus();
    }
  };
  dialog.showModal();
}

function validateDestination(path, oldPath) {
  if (!path || path.split('/').some(part => skipEntry(part) || !part.trim() || /[<>:"|?*\x00-\x1f]|[ .]$/.test(part)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('Enter a valid path relative to the project folder.');
  }
  if (path !== oldPath && (files.has(path) || folders.has(path))) {
    throw new Error('A file or folder already exists at that path.');
  }
}

async function ensureUnused(folder, name) {
  try {
    await folder.getFileHandle(name);
  } catch (error) {
    if (error.name === 'NotFoundError') return;
    if (error.name !== 'TypeMismatchError') throw error;
  }
  throw new Error('A file or folder already exists at that path.');
}

async function createFolderInProject(path) {
  const parents = [];
  for (let parent = parentPath(path); parent; parent = parentPath(parent)) {
    if (files.has(parent)) throw new Error('A file blocks the destination folder.');
    parents.unshift(parent);
  }
  if (directory) {
    const created = [];
    let folder = directory;
    try {
      for (const parent of parents) {
        const name = filename(parent);
        try {
          folder = await folder.getDirectoryHandle(name);
        } catch (error) {
          if (error.name !== 'NotFoundError') throw error;
          const containingFolder = folder;
          folder = await folder.getDirectoryHandle(name, { create: true });
          created.push([containingFolder, name]);
        }
      }
      const name = filename(path);
      await ensureUnused(folder, name);
      await folder.getDirectoryHandle(name, { create: true });
    } catch (error) {
      let cleanupFailed = false;
      for (const [containingFolder, name] of created.reverse()) {
        await containingFolder.removeEntry(name).catch(() => { cleanupFailed = true; });
      }
      if (cleanupFailed) throw new Error(error.message + ' Some new folders could not be cleaned up.');
      throw error;
    }
  }
  for (const parent of parents) folders.add(parent);
}

function pathInput(path = '', placeholder = 'main.tex') {
  const escaped = escape(path);
  return '<label for="file-path">Path relative to the project folder</label>'
    + '<input id="file-path" type="text" required autofocus value="' + escaped + '" placeholder="' + placeholder + '">';
}

function enteredPath() {
  return $('file-path').value.trim().replace(/\\/g, '/');
}

function reveal(path) {
  folderOpen = true;
  for (let parent = parentPath(path); parent; parent = parentPath(parent)) collapsed.delete(parent);
}

function afterFileChange(previousEntry, message) {
  if (!directory) {
    copyChanged = true;
    drafts.clear();
  }
  clearTimeout(autoTimer);
  buildQueued = false;
  epoch++;
  if (entry !== previousEntry) clearPdf();
  refreshEditor();
  persist({ saveCopy: !directory });
  showStatus(message);
  if (auto && entry && !pdfPane.hidden) autoTimer = setTimeout(compile, 1000);
}

function newFile(parent = '') {
  if (!workspaceOpen || changingFolder || fileOperation || dialog.open) return;
  const prefix = parent ? parent + '/' : '';
  const existing = new Set([...files.keys(), ...folders].map(path => path.toLowerCase()));
  let number = 1;
  while (existing.has((prefix + 'Untitled-' + number + '.tex').toLowerCase())) number++;
  const suggestedName = 'Untitled-' + number + '.tex';

  reveal(prefix + suggestedName);
  if ($('sidebar').hidden) toggleSidebar();
  renderTree();

  const tree = $('file-tree');
  const folderRow = parent ? tree.querySelector('[data-folder="' + CSS.escape(parent) + '"]') : null;
  const form = document.createElement('form');
  form.className = 'new-file-form';
  form.innerHTML = '<div class="tree-row">' + icon('file')
    + '<input type="text" aria-label="New filename" aria-describedby="new-file-error" spellcheck="false" autocomplete="off"></div>'
    + '<p id="new-file-error" class="sidebar-note" role="alert" hidden></p>';
  form.style.paddingLeft = (22 + (parent ? parent.split('/').length * 15 : 0)) + 'px';
  if (folderRow) folderRow.closest('.tree-item').after(form);
  else tree.prepend(form);

  const input = form.querySelector('input');
  const errorMessage = form.querySelector('#new-file-error');
  input.value = suggestedName;
  input.focus();
  input.select();

  input.addEventListener('input', () => {
    input.removeAttribute('aria-invalid');
    errorMessage.hidden = true;
  });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (fileOperation) return;
    renderTree();
    if (active && !code.readOnly) code.focus();
    else $('new-file').focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (fileOperation || changingFolder || dialog.open) return;
    const name = input.value.trim();
    const path = prefix + name;
    fileOperation = input.readOnly = true;
    try {
      if (!name || /[/\\]/.test(name)) throw new Error('Enter a filename with no folder path.');
      validateDestination(path);
      if (directory) {
        const folder = await directoryAt(parent);
        await ensureUnused(folder, name);
        await folder.getFileHandle(name, { create: true });
      }

      const previousEntry = entry;
      files.set(path, '');
      if (!entry && /\.tex$/i.test(name)) entry = path;
      active = path;
      tabs.push(path);
      reveal(path);
      afterFileChange(previousEntry, 'Created ' + name);
      tree.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
      code.focus({ preventScroll: true });
    } catch (error) {
      if (input.isConnected) {
        input.setAttribute('aria-invalid', 'true');
        errorMessage.textContent = error.message;
        errorMessage.hidden = false;
        input.focus();
      } else {
        showStatus('Could not create file. ' + error.message, 'warning', 'warn');
      }
    } finally {
      fileOperation = input.readOnly = false;
    }
  });
}

function newFolder(parent = '') {
  modal('New folder', pathInput(parent ? parent + '/' : '', 'sections'), async () => {
    const path = enteredPath();
    validateDestination(path);
    await createFolderInProject(path);
    folders.add(path);
    reveal(path);
    afterFileChange(entry, 'Created ' + filename(path));
  }, 'Create');
}

function renameFile(path) {
  if (!files.has(path)) return;
  modal('Rename or move file', pathInput(path), async () => {
    const next = enteredPath();
    validateDestination(next, path);
    if (next === path) return;
    const parent = parentPath(next);
    if (parent && !folders.has(parent)) throw new Error('Create the destination folder first.');
    let contents = files.get(path);
    if (directory) {
      const target = await directoryAt(parent);
      await ensureUnused(target, filename(next));
      const source = await directoryAt(parentPath(path));
      const original = await source.getFileHandle(filename(path));
      const data = drafts.has(path) ? contents : await original.getFile();
      if (data instanceof File) contents = await readProjectFile(data, next);
      const copy = await target.getFileHandle(filename(next), { create: true });
      try {
        await writeFile(copy, data);
        await source.removeEntry(filename(path));
      } catch (error) {
        try {
          await target.removeEntry(filename(next));
        } catch {
          throw new Error(error.message + ' The destination could not be cleaned up.');
        }
        throw error;
      }
    }
    const previousEntry = entry;
    files.delete(path);
    files.set(next, contents);
    drafts.delete(path);
    tabs = tabs.map(tab => tab === path ? next : tab);
    if (active === path) active = next;
    if (entry === path) entry = /\.tex$/i.test(next) ? next : mainFile();
    reveal(next);
    afterFileChange(previousEntry, 'Renamed ' + filename(path) + ' to ' + filename(next));
  }, 'Rename');
}

function deleteItem(path, kind) {
  const folder = kind === 'folder';
  if (!(folder ? folders : files).has(path)) return;
  const effect = directory ? ' This removes it from the project folder on disk.' : ' This removes it from the imported copy.';
  modal('Delete ' + kind, '<p>Delete <strong>' + escape(path) + '</strong>?' + effect + '</p>', async () => {
    if (folder && [...folders, ...files.keys()].some(item => item.startsWith(path + '/'))) {
      throw new Error('The folder must be empty.');
    }
    if (directory) {
      const parent = await directoryAt(parentPath(path));
      await parent.removeEntry(filename(path));
    }
    const previousEntry = entry;
    if (folder) {
      folders.delete(path);
      collapsed.delete(path);
    } else {
      files.delete(path);
      drafts.delete(path);
      const index = tabs.indexOf(path);
      tabs = tabs.filter(tab => tab !== path);
      if (active === path) active = tabs[Math.max(0, index - 1)] ?? null;
      if (entry === path) entry = mainFile();
    }
    afterFileChange(previousEntry, 'Deleted ' + filename(path));
  }, 'Delete');
}

function settings() {
  modal('Settings', '<label><input type="checkbox" id="auto-setting"' + (auto ? ' checked' : '') + '> Recompile automatically after edits</label>', () => {
    auto = $('auto-setting').checked;
    clearTimeout(autoTimer);
    localStorage.setItem('typeset.auto', String(auto));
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
  const total = pdfDoc?.numPages;
  $('page-number').value = total ? page : '–';
  $('page-count').textContent = total ?? '–';
  $('page-number').disabled = !total || nativeMode;
  $('previous').disabled = page <= 1 || !total;
  $('next').disabled = !total || page >= total;
  for (const id of ['zoom-out', 'zoom-in', 'zoom', 'fit']) $(id).disabled = nativeMode || !pdfDoc;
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
  $('native-pdf').hidden = $('pdf-pages').hidden = true;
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
  if (pdfPane.hidden) return;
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
async function loadPdfLibrary() {
  pdfLibrary ??= import('/pdf-assets/pdf.mjs').catch(error => { pdfLibrary = undefined; throw error; });
  const library = await pdfLibrary;
  library.GlobalWorkerOptions.workerSrc = '/pdf-assets/pdf.worker.mjs';
  return library;
}

async function showPdf(bytes, path, buildEpoch) {
  const newUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  let newDoc;
  let newPages;
  try {
    const library = await loadPdfLibrary();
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
  $('empty-preview').hidden = true;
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
  if (!workspaceOpen) return;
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
  if (!active || !/\.tex$/i.test(active)) return showStatus('Open a .tex file to set it as main', 'warning', 'warn');
  entry = active;
  renderVisual();
  persist();
  showStatus('Main file set to ' + filename(entry));
}
function editHistory(command) {
  const target = !visualPane.hidden && undoTarget.isConnected ? undoTarget : code;
  target.focus();
  document.execCommand(command);
}
const menus = {
  File: [
    ['Open Folder', openFolder], ['Close Folder', closeFolder],
    ['New File', () => newFile()], ['New Folder', () => newFolder()],
    ['Rename or Move Active File', () => renameFile(active), null, () => !active],
    ['Delete Active File', () => deleteItem(active, 'file'), null, () => !active],
    ['Save File', saveFile, 'Ctrl+S', () => !active]
  ],
  Edit: [['Undo', () => editHistory('undo')], ['Redo', () => editHistory('redo')], ['Find…', showFind, 'Ctrl+F']],
  View: [['Source + PDF', () => setLayout('pdf')], ['Source + Visual', () => setLayout('visual')], ['All three views', () => setLayout('three')], ['Toggle Explorer', toggleSidebar], ['Compiler Output', () => toggleLogs()], ['Fit PDF to Width', () => $('fit').click(), null, () => pdfPane.hidden], ['Settings…', settings]],
  LaTeX: [['Recompile', compile, 'Ctrl+Enter'], ['Set Active File as Main', setMain], ['Download PDF', () => { if (pdfUrl) $('download').click(); }]]
};
const menuIcons = {
  'Open Folder': 'folder-open', 'Close Folder': 'folder', 'New File': 'file-plus', 'New Folder': 'folder-plus',
  'Rename or Move Active File': 'edit', 'Rename or Move': 'edit', 'Delete Active File': 'trash', 'Delete': 'trash',
  'Save File': 'save', 'Undo': 'undo', 'Redo': 'redo', 'Find\u2026': 'search',
  'Source + PDF': 'layout', 'Source + Visual': 'layout', 'All three views': 'layout',
  'Toggle Explorer': 'files', 'Compiler Output': 'terminal', 'Fit PDF to Width': 'maximize',
  'Settings\u2026': 'settings', 'Recompile': 'play', 'Set Active File as Main': 'file', 'Download PDF': 'download'
};
function menuLabel(label) {
  return '<span class="menu-label">' + icon(menuIcons[label] || 'file') + '<span>' + escape(label) + '</span></span>';
}
let rowMenu;
let rowTrigger;
function closeRowMenu(restoreFocus = false) {
  rowMenu?.remove();
  rowTrigger?.setAttribute('aria-expanded', 'false');
  if (restoreFocus) rowTrigger?.focus();
  rowMenu = rowTrigger = null;
}

function showRowMenu(trigger, x, y, toggle = false) {
  const wasOpen = toggle && rowTrigger === trigger;
  closeMenus();
  closeRowMenu();
  if (wasOpen) return;
  const { actions: folder, file, kind = 'file' } = trigger.dataset;
  const path = folder ?? file;
  const bounds = trigger.getBoundingClientRect();
  rowTrigger = trigger;
  rowTrigger.setAttribute('aria-expanded', 'true');
  rowMenu = document.createElement('div');
  rowMenu.className = 'menu row-menu';
  const actions = kind === 'folder'
    ? [['New File', () => newFile(path)], ['New Folder', () => newFolder(path)]]
    : [['Rename or Move', () => renameFile(path)]];
  actions.push(['Delete', () => deleteItem(path, kind)]);
  for (const [label, action] of actions) {
    const button = document.createElement('button');
    button.innerHTML = menuLabel(label);
    button.onclick = () => { closeRowMenu(true); action(); };
    rowMenu.append(button);
  }
  document.body.append(rowMenu);
  rowMenu.style.left = Math.max(4, Math.min(x ?? bounds.right, innerWidth - rowMenu.offsetWidth - 4)) + 'px';
  rowMenu.style.top = Math.max(4, Math.min(y ?? bounds.bottom, innerHeight - rowMenu.offsetHeight - 4)) + 'px';
  rowMenu.firstElementChild.focus();
}

$('file-tree').addEventListener('contextmenu', event => {
  const trigger = event.target.closest('.tree-item')?.querySelector('[data-actions], [data-file]');
  if (!trigger) return;
  event.preventDefault();
  showRowMenu(trigger, event.clientX, event.clientY);
});
$('file-tree').addEventListener('keydown', event => {
  const trigger = event.target.closest('.tree-row[data-file]');
  if (!trigger || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return;
  event.preventDefault();
  showRowMenu(trigger, trigger.getBoundingClientRect().left);
});
$('sidebar').querySelector('.explorer').addEventListener('scroll', () => closeRowMenu());
window.addEventListener('resize', () => closeRowMenu());

function closeMenus() {
  document.querySelector('#menus > .menu')?.remove();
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
    closeRowMenu();
    if (wasOpen) return;
    button.setAttribute('aria-expanded', 'true');
    const menu = document.createElement('div');
    menu.className = 'menu';
    menu.style.left = Math.min(button.getBoundingClientRect().left, window.innerWidth - 220) + 'px';
    for (const [label, action, shortcut, disabled] of options) {
      const item = document.createElement('button');
      item.innerHTML = menuLabel(label) + (shortcut ? '<kbd>' + escape(shortcut) + '</kbd>' : '');
      item.disabled = disabled?.() ?? false;
      item.onclick = () => { closeMenus(); action(); };
      menu.append(item);
    }
    $('menus').append(menu);
  });
  $('menus').append(button);
}
document.addEventListener('click', event => {
  if (!event.target.closest('#menus')) closeMenus();
  const rowAction = event.target.closest('[data-actions]');
  if (rowAction) return showRowMenu(rowAction, undefined, undefined, true);
  if (!event.target.closest('.row-menu')) closeRowMenu();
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

function updateSource(refreshPreview) {
  if (!active || code.readOnly) return;
  files.set(active, code.value);
  drafts.set(active, code.value);
  if (!directory) copyChanged = true;
  renderSource();
  if (refreshPreview) renderVisual();
  persist();
  if (auto && !pdfPane.hidden) { clearTimeout(autoTimer); autoTimer = setTimeout(compile, 1000); }
}
code.addEventListener('input', () => updateSource(true));
code.addEventListener('focus', () => { undoTarget = code; });
visualDocument.addEventListener('focusin', event => {
  if (event.target.isContentEditable || event.target.matches('textarea')) undoTarget = event.target;
});
code.addEventListener('scroll', syncScroll);
new ResizeObserver(syncLineNumbers).observe(highlight);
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
  if (!workspaceOpen || changingFolder || document.querySelector('dialog[open]')) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveFile(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); showFind(); }
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); compile(); }
  if (event.key === 'Escape') {
    closeMenus();
    closeRowMenu(true);
    $('findbar').hidden = true;
  }
});
$('open-folder').onclick = $('home-open-folder').onclick = openFolder;
$('recent-list').onclick = event => {
  const button = event.target.closest('[data-project]');
  const snapshot = history.get(button?.dataset.project);
  if (snapshot) openRecentProject(snapshot, button);
};
$('toggle-sidebar').onclick = toggleSidebar;
$('new-file').onclick = () => newFile();
$('new-folder').onclick = () => newFolder();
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
  const three = layout.value === 'three';
  document.documentElement.style.setProperty(three ? '--three-split' : '--split', Math.max(three ? 22 : 26, Math.min(three ? 46 : 74, percent)) + '%');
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
renderRecentProjects();
setHomeStatus('');
const savedLayout = localStorage.getItem('typeset.layout');
setLayout(['visual', 'three'].includes(savedLayout) ? savedLayout : 'pdf');
layout.onchange = () => setLayout(layout.value);
if (matchMedia('(max-width: 740px)').matches) toggleSidebar();
if (savedWorkspace) await restoreWorkspace(savedWorkspace);
