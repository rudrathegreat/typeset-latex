import * as BibTeX from './bibtex.js';

const labels = { article: 'Journal article', inproceedings: 'Conference paper', conference: 'Conference paper', book: 'Book', incollection: 'Book chapter', inbook: 'Book chapter', phdthesis: 'PhD thesis', mastersthesis: 'Master’s thesis', techreport: 'Technical report', misc: 'Other', unpublished: 'Unpublished', proceedings: 'Proceedings', booklet: 'Booklet', manual: 'Manual' };
const esc = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const readable = value => esc(BibTeX.text(value));
const tag = value => '<span class="reference-tag">' + esc(value) + '</span>';
const namesField = key => key === 'author' || key === 'editor';
const literalField = key => /^(?:url|doi|eprint|file|isbn|issn)$/.test(key);

function fieldValue(key, value) {
  if (namesField(key)) return BibTeX.authors(value).join('\n');
  return literalField(key) ? value : BibTeX.text(value);
}

function encodeValue(key, value) {
  const encode = text => text.replace(/[\\{}&%_$#~^]/g, char => {
    if (literalField(key) && !/[\\{}]/.test(char)) return char;
    return ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' })[char] ?? '\\' + char;
  });
  if (namesField(key)) {
    const names = value.split('\n').map(name => name.trim()).filter(Boolean);
    value = names.map(name => /\s+and\s+/i.test(name) ? '{' + encode(name) + '}' : encode(name)).join(' and ');
  } else {
    value = encode(value);
  }
  return '{' + value + '}';
}

function entryEdits(source, entry, key, type, properties) {
  const edits = [];
  const replace = ({ start, end }, value) => edits.push({ start, end, value });
  const insert = (at, value) => replace({ start: at, end: at }, value);
  if (entry.key !== key) replace(entry.keyRange, key);
  if (entry.type !== type.toLowerCase()) replace(entry.typeRange, type);

  let lastField;
  for (const [name, range] of Object.entries(entry.fieldLocations)) {
    if (!properties.has(name)) {
      replace(range, '');
      if (range.comma !== null) replace({ start: range.comma, end: range.comma + 1 }, '');
      continue;
    }
    if (!lastField || range.start > lastField.start) lastField = range;
    const value = properties.get(name);
    if (fieldValue(name, entry.fields[name]) !== value) {
      replace({ start: range.valueStart, end: range.end }, encodeValue(name, value));
    }
  }

  const added = [...properties].filter(([name]) => !Object.hasOwn(entry.fields, name));
  if (added.length) {
    const separator = lastField ? lastField.comma : entry.keyComma;
    const closing = entry.end - 1;
    const separatorPosition = lastField?.end ?? entry.keyRange.end;
    if (separator === null && separatorPosition !== closing) insert(separatorPosition, ',');
    const lines = added.map(([name, value]) => '  ' + name + ' = ' + encodeValue(name, value) + ',').join('\n');
    insert(closing, (separator === null && separatorPosition === closing ? ',' : '') + '\n' + lines + '\n');
  }

  let result = source.slice(entry.start, entry.end);
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start || b.end - a.end)) {
    result = result.slice(0, start - entry.start) + value + result.slice(end - entry.start);
  }
  return result;
}

function fieldLink(key, value, entry) {
  if (key === 'url') {
    try {
      const url = new URL(value);
      if (['http:', 'https:'].includes(url.protocol)) return url.href;
    } catch { /* An invalid URL is displayed as text. */ }
  }
  if (key === 'doi') {
    const doi = BibTeX.text(value).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
    if (doi) return 'https://doi.org/' + encodeURIComponent(doi).replace(/%2F/gi, '/');
  }
  if (key === 'eprint' && /arxiv/i.test(entry.fields.archiveprefix || entry.fields.eprinttype || '')) {
    return 'https://arxiv.org/abs/' + encodeURIComponent(BibTeX.text(value));
  }
  return '';
}

export function installReferences({ replaceSource, saveFile, resolveFile, openFile }) {
  const $ = id => document.getElementById(id);
  const preview = $('references-preview');
  const tree = $('references-tree');
  const search = $('references-search');
  const filter = $('references-type');
  const warning = $('references-warning');
  const save = $('references-save');
  const dialog = $('reference-dialog');
  const form = dialog.querySelector('form');
  const rows = $('reference-properties');
  const error = $('reference-error');
  const expanded = new Set();
  const folded = new Set();
  let entries = [];
  let path = null;
  let source = '';
  let editing;
  let returnFocus;

  $('reference-types').innerHTML = Object.entries(labels).map(([type, label]) => '<option value="' + type + '">' + label + '</option>').join('');
  save.addEventListener('click', saveFile);

  function entryTree(entry, index) {
    const fields = Object.entries(entry.fields).map(([key, value]) => {
      const fieldPath = index + '/' + key;
      if (namesField(key)) {
        const names = BibTeX.authors(value);
        return `<div class="reference-field reference-collection"><dt>${esc(key)}</dt><dd><details data-path="${esc(fieldPath)}"${folded.has(fieldPath) ? '' : ' open'}><summary><span class="reference-meta">${names.length} ${key}${names.length === 1 ? '' : 's'}</span></summary><ol class="reference-values">${names.map(name => `<li>${esc(name)}</li>`).join('')}</ol></details></dd></div>`;
      }
      if (key === 'keywords' || key === 'keyword') {
        const keywords = BibTeX.text(value).split(/[,;]/).map(keyword => keyword.trim()).filter(Boolean);
        return `<div class="reference-field"><dt>${key}</dt><dd class="reference-keywords">${keywords.map(tag).join('')}</dd></div>`;
      }
      const file = key === 'file' && resolveFile(value);
      const url = fieldLink(key, value, entry);
      const wide = ['title', 'abstract', 'note', 'annotation'].includes(key) ? ' reference-field-wide' : '';
      const display = literalField(key) ? esc(value) : readable(value);
      const link = file ? `<a href="#" data-reference-file="${esc(file)}">${display}</a>`
        : url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${display}</a>` : display;
      return `<div class="reference-field${wide}"><dt>${esc(key)}</dt><dd>${link}</dd></div>`;
    }).join('');
    return `<details class="reference-entry" data-path="${index}"${expanded.has(String(index)) ? ' open' : ''}><summary><span class="reference-key">${esc(entry.key)}</span>${tag(entry.type)}<span class="reference-meta">${Object.keys(entry.fields).length} properties</span><button class="btn reference-edit" type="button" data-reference-edit="${index}" aria-label="Edit ${esc(entry.key)}">Edit</button></summary><dl class="reference-fields">${fields}</dl></details>`;
  }

  function render() {
    const query = search.value.trim().toLocaleLowerCase();
    tree.innerHTML = entries.map((entry, index) => {
      if (filter.value && entry.type !== filter.value) return '';
      if (query && !BibTeX.text([entry.key, entry.type, ...Object.values(entry.fields)].join(' ')).toLocaleLowerCase().includes(query)) return '';
      return entryTree(entry, index);
    }).join('') || `<div class="references-empty"><h3>${query || filter.value ? 'No matching references' : 'No entries'}</h3><p>${query || filter.value ? 'Try another search or reference type.' : 'Use Add reference to create an entry.'}</p></div>`;
  }

  search.addEventListener('input', render);
  filter.addEventListener('change', render);
  tree.addEventListener('toggle', event => {
    const { path } = event.target.dataset;
    if (!event.target.isConnected || path === undefined) return;
    if (path.includes('/')) {
      if (event.target.open) folded.delete(path); else folded.add(path);
    } else if (event.target.open) expanded.add(path);
    else expanded.delete(path);
  }, true);

  function foldAll(collapse) {
    expanded.clear();
    folded.clear();
    entries.forEach((entry, index) => {
      if (!collapse) expanded.add(String(index));
      else for (const name of Object.keys(entry.fields)) folded.add(index + '/' + name);
    });
    render();
  }
  $('references-expand').addEventListener('click', () => foldAll(false));
  $('references-collapse').addEventListener('click', () => foldAll(true));

  function addProperty(name = '', value = '') {
    const row = document.createElement('div');
    row.className = 'reference-property';
    row.innerHTML = `<input type="text" aria-label="Property name" placeholder="Property" value="${esc(name)}"${name ? ' readonly' : ''} required>
      <textarea aria-label="${name ? esc(name) : 'Property value'}" rows="${namesField(name) ? 3 : 1}"></textarea>
      <button type="button" class="outline-button" aria-label="Remove ${name ? esc(name) : 'property'}">Remove</button>`;
    row.querySelector('textarea').value = value;
    row.querySelector('button').addEventListener('click', () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      (next?.querySelector('textarea') ?? $('reference-add-property')).focus();
    });
    rows.append(row);
    return row.querySelector('input');
  }

  function editEntry(index, button) {
    const entry = entries[index];
    editing = { entry, index, source, path };
    returnFocus = button;
    $('reference-dialog-title').textContent = entry ? 'Edit reference' : 'Add reference';
    form.elements.key.value = entry?.key ?? '';
    form.elements.type.value = entry?.type ?? 'article';
    rows.replaceChildren();
    error.hidden = true;
    const fields = entry?.fields ?? { title: '', author: '', year: '' };
    for (const [name, value] of Object.entries(fields)) addProperty(name, fieldValue(name, value));
    dialog.showModal();
    form.elements.key.focus();
  }

  $('references-add').addEventListener('click', event => editEntry(entries.length, event.currentTarget));
  $('reference-add-property').addEventListener('click', () => addProperty().focus());
  $('reference-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  });

  tree.addEventListener('click', event => {
    const button = event.target.closest('[data-reference-edit]');
    if (button) {
      event.preventDefault();
      editEntry(Number(button.dataset.referenceEdit), button);
      return;
    }
    const link = event.target.closest('[data-reference-file]');
    if (link) {
      event.preventDefault();
      openFile(link.dataset.referenceFile, true);
    }
  });

  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const { entry, index } = editing;
    if (editing.source !== source || editing.path !== path || preview.hidden) {
      showError('The bibliography changed. Reopen this reference to edit the latest version.');
      return;
    }
    const key = form.elements.key.value.trim();
    const type = form.elements.type.value.trim();
    if (key !== entry?.key && (!key || /[\s,{}()#%="\\]/.test(key))) return showError('Enter a citation key without spaces or BibTeX punctuation.');
    if (key !== entry?.key && entries.some(item => item.key === key)) return showError('This citation key already exists.');
    if (!/^[a-z]+$/i.test(type) || /^(comment|string|preamble)$/i.test(type)) return showError('Enter a reference type such as article, book, or misc.');
    const properties = new Map();
    for (const row of rows.children) {
      const name = row.querySelector('input').value.trim().toLowerCase();
      const value = row.querySelector('textarea').value;
      if (!/^[\w:-]+$/.test(name) || properties.has(name)) return showError('Enter a valid, unique name for each property.');
      if (entry || value.trim()) properties.set(name, value);
    }

    let replacement;
    if (entry) {
      replacement = entryEdits(source, entry, key, type, properties);
    } else {
      const fields = [...properties].map(([name, value]) => '\n  ' + name + ' = ' + encodeValue(name, value) + ',').join('');
      const separator = source ? (source.endsWith('\n\n') ? '' : source.endsWith('\n') ? '\n' : '\n\n') : '';
      replacement = separator + '@' + type + '{' + key + ',' + fields + '\n}\n';
      search.value = filter.value = '';
    }
    expanded.add(String(index));
    dialog.close();
    if (!entry || source.slice(entry.start, entry.end) !== replacement) {
      replaceSource(entry?.start ?? source.length, entry?.end ?? source.length, replacement);
    } else {
      render();
    }
    returnFocus = tree.querySelector('[data-reference-edit="' + index + '"]') ?? $('references-add');
    returnFocus.focus();
  });

  function show(nextPath, contents = '') {
    if (nextPath && path !== nextPath) {
      expanded.clear();
      folded.clear();
      search.value = filter.value = '';
    }
    path = nextPath;
    source = contents;
    preview.hidden = !path;
    if (!path) {
      entries = [];
      tree.replaceChildren();
      return;
    }
    $('references-file').textContent = path.split('/').at(-1);
    const parsed = BibTeX.parse(source, { locations: true });
    entries = parsed.entries;
    const selection = filter.value;
    const types = [...new Set(entries.map(entry => entry.type))].sort();
    filter.innerHTML = '<option value="">All types</option>' + types.map(type => `<option value="${esc(type)}">${esc(labels[type] ?? type)}</option>`).join('');
    filter.value = types.includes(selection) ? selection : '';
    warning.hidden = !parsed.warnings.length;
    warning.textContent = parsed.warnings.length ? parsed.warnings.join(' ') + ' The preview may be incomplete.' : '';
    render();
  }

  return { show, setSaveEnabled(enabled) { save.disabled = !enabled; } };
}
