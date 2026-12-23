// Adapted from the Pulsar Wiki bibliography parser.
const entryType = /[a-z][\w.:-]*/iy;
const fieldName = /[\w.:-]+/y;

export function isEntryType(value) {
  entryType.lastIndex = 0;
  return entryType.exec(value)?.[0] === value && !/^(?:comment|string|preamble)$/i.test(value);
}

export function isFieldName(value) {
  fieldName.lastIndex = 0;
  return fieldName.exec(value)?.[0] === value;
}

export function parse(source, { locations = false } = {}) {
  let i = 0;
  let valueEnd = 0;
  const entries = [], warnings = [];
  const macros = Object.assign(Object.create(null), { jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June', jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December' });
  const skip = () => {
    while (i < source.length) {
      if (/\s/.test(source[i])) i++;
      else if (source[i] === '%') { while (i < source.length && !/[\r\n]/.test(source[i])) i++; }
      else break;
    }
  };
  function enclosed(open, close) {
    i++;
    const start = i;
    let depth = 1;
    let braces = 0;
    while (i < source.length) {
      if (source[i] === '\\') { i += 2; continue; }
      if (open === '(') {
        if (source[i] === '{') braces++;
        if (source[i] === '}') braces--;
        if (braces > 0) { i++; continue; }
      }
      if (open !== close && source[i] === open) depth++;
      if (source[i] === close && --depth === 0) return source.slice(start, i++);
      i++;
    }
    throw new Error('Unclosed value');
  }
  function value(close) {
    let result = '';
    do {
      skip();
      if (source[i] === '{') result += enclosed('{', '}');
      else if (source[i] === '"') {
        // Quotes inside protected braces do not terminate a quoted value.
        i++; let part = '', depth = 0, closed = false;
        while (i < source.length) {
          const ch = source[i++];
          if (ch === '\\') { part += ch + (source[i++] || ''); continue; }
          if (ch === '{') depth++;
          if (ch === '}') depth--;
          if (ch === '"' && depth === 0) { closed = true; break; }
          part += ch;
        }
        if (!closed) throw new Error('Unclosed quoted value');
        result += part;
      } else {
        const start = i;
        while (i < source.length && ![',', '#', close, '%'].includes(source[i]) && !/\s/.test(source[i])) i++;
        const token = source.slice(start, i);
        if (!token) throw new Error('Missing field value');
        result += macros[token.toLowerCase()] ?? token;
      }
      valueEnd = i;
      skip();
      if (source[i] !== '#') break;
      i++;
    } while (i < source.length);
    return result;
  }
  while (i < source.length) {
    skip();
    if (source[i] !== '@') { i++; continue; }
    const start = i++;
    entryType.lastIndex = i;
    const type = entryType.exec(source);
    if (!type) continue;
    const typeStart = i;
    i += type[0].length;
    const typeEnd = i;
    skip();
    if (!['{', '('].includes(source[i])) continue;
    const open = source[i], close = open === '{' ? '}' : ')';
    const kind = type[0].toLowerCase();
    try {
      if (kind === 'comment') { enclosed(open, close); continue; }
      i++; skip();
      if (kind === 'preamble') { value(close); skip(); if (source[i++] !== close) throw new Error('Unclosed preamble'); continue; }
      const entry = { type: kind, key: '', fields: Object.create(null) };
      if (locations) {
        entry.start = start;
        entry.typeRange = { start: typeStart, end: typeEnd };
        entry.fieldLocations = Object.create(null);
      }
      if (kind !== 'string') {
        const keyStart = i;
        while (i < source.length && !/[\s,%]/.test(source[i]) && source[i] !== close) i++;
        entry.key = source.slice(keyStart, i);
        if (!entry.key) throw new Error('Missing citation key');
        const keyEnd = i;
        skip();
        if (source[i] !== ',' && source[i] !== close) throw new Error('Expected a comma after the citation key');
        if (locations) {
          entry.keyRange = { start: keyStart, end: keyEnd };
          entry.keyComma = source[i] === ',' ? i : null;
        }
        if (source[i] === ',') i++;
      }
      while (i < source.length) {
        skip();
        if (source[i] === close) break;
        const fieldStart = i;
        fieldName.lastIndex = i;
        const name = fieldName.exec(source);
        if (!name) throw new Error('Expected a field name');
        i += name[0].length; skip();
        if (source[i++] !== '=') throw new Error('Expected =');
        skip();
        const valueStart = i;
        entry.fields[name[0].toLowerCase()] = value(close);
        skip();
        if (locations) entry.fieldLocations[name[0].toLowerCase()] = {
          start: fieldStart, valueStart, end: valueEnd, comma: source[i] === ',' ? i : null
        };
        if (source[i] === ',') i++;
        else if (source[i] !== close) throw new Error('Expected a comma');
      }
      if (source[i++] !== close) throw new Error('Unclosed entry');
      if (locations) entry.end = i;
      if (kind === 'string') Object.assign(macros, entry.fields);
      else entries.push(entry);
    } catch (error) {
      const line = source.slice(0, start).split(/\r\n?|\n/).length;
      warnings.push(`Entry near line ${line}: ${error.message}.`);
      // Recover at a new entry after an incomplete edit, never invent missing metadata.
      const next = /(?:^|[\r\n])\s*@[a-z][\w.:-]*\s*[{(]/gi;
      next.lastIndex = start + 1;
      const match = next.exec(source);
      i = match ? match.index + match[0].indexOf('@') : source.length;
    }
  }
  if (!entries.length && source.trim() && !warnings.length && !/^\s*(%|@(?:comment|string|preamble)\b)/i.test(source)) warnings.push('No BibTeX entries could be read. Open BibTeX to inspect the source.');
  return { entries, warnings };
}
export function text(value = '') {
  return String(value)
    .replace(/\\(?:textit|textbf|emph|textrm|texttt|mathrm)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:(["'`^~=.])|([uvHck])(?=\s|\{))\s*\{?([A-Za-z])\}?/g, (_, symbol, command, letter) => {
      const accent = symbol || command;
      const marks = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030c', H: '\u030b', c: '\u0327', k: '\u0328' };
      return (letter + marks[accent]).normalize('NFC');
    })
    .replace(/\\(?:(textbackslash|textasciitilde|textasciicircum)\{\}|([&%_$#{}]))|[{}~]/g, (token, command, literal) => {
      return literal ?? ({ textbackslash: '\\', textasciitilde: '~', textasciicircum: '^' })[command] ?? (token === '~' ? ' ' : '');
    })
    .replace(/\s+/g, ' ').trim();
}
export function authors(value = '') {
  // A corporate author protected with braces can contain the word "and".
  const names = []; let depth = 0, start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\') { i++; continue; }
    if (value[i] === '{') depth++;
    if (value[i] === '}') depth--;
    const separator = depth === 0 && /^\s+and\s+/i.exec(value.slice(i));
    if (separator) { names.push(value.slice(start, i)); i += separator[0].length - 1; start = i + 1; }
  }
  names.push(value.slice(start));
  return names.map(text).filter(Boolean);
}
