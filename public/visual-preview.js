const headings = { part: 'h2', chapter: 'h2', section: 'h2', subsection: 'h3', subsubsection: 'h4', paragraph: 'h5' };
const formatting = { textbf: 'strong', textit: 'em', emph: 'em', texttt: 'code', underline: 'u', textsc: 'span', textrm: 'span', textsf: 'span', textnormal: 'span', mbox: 'span' };
const textSymbols = { textbackslash: '\\', textasciitilde: '~', textasciicircum: '^', textless: '<', textgreater: '>' };
const namedText = { TeX: 'TeX', LaTeX: 'LaTeX', ldots: '\u2026', dots: '\u2026', textemdash: '\u2014', textendash: '\u2013' };
const escapedText = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}', '<': '\\textless{}', '>': '\\textgreater{}' };
const mathDelimiters = { '$': '$', '$$': '$$', '\\(': '\\)', '\\[': '\\]' };
const mathEnvironments = /^(?:equation|align|alignat|gather|multline|displaymath)\*?$/;
const blockTokens = /\\(?:part|chapter|section|subsection|subsubsection|paragraph|caption)\*?(?![a-zA-Z*])|\\(?:begin|end)\{[\w*@-]+\}|\\maketitle\b|\\\[|\$\$|%[^\n]*|\\(?:[()[\]$%\\])|\$(?!\$)|\n[ \t]*\n/g;
const inlineTokens = /%[^\n]*(?:\n|$)|\\[([]|\$\$?|\\[a-zA-Z]+\*?|\\[^\n]|[{}~]|---|--|[ \t\n]+/g;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function argument(source, offset, opening = '{', closing = '}') {
  while (/\s/.test(source[offset] ?? '')) offset++;
  if (source[offset] !== opening) return null;
  const start = offset + 1;
  let depth = 1;
  for (let index = start; index < source.length; index++) {
    if (source[index] === '\\') index++;
    else if (source[index] === opening) depth++;
    else if (source[index] === closing && --depth === 0) return { start, end: index };
  }
  return null;
}

function closingMath(source, start, delimiter) {
  for (let index = start; index < source.length; index++) {
    if (source.startsWith(delimiter, index)) return index;
    if (source[index] === '\\') index++;
    else if (source[index] === '%') {
      index = source.indexOf('\n', index);
      if (index < 0) break;
    }
  }
  return -1;
}

function environmentEnd(source, start, name) {
  const tags = /\\(?:begin|end)\{[\w*@-]+\}|%[^\n]*|\\./g;
  tags.lastIndex = start;
  let depth = 1;
  for (let match; (match = tags.exec(source));) {
    if (match[0] === '\\begin{' + name + '}') depth++;
    if (match[0] === '\\end{' + name + '}' && --depth === 0) return match.index;
  }
  return -1;
}

let mathLibrary;
function math(source, display, range, preview) {
  const node = element(display ? 'div' : 'span', 'Equation');
  node.className = display ? 'visual-math display-math' : 'visual-math';
  node.tabIndex = 0;
  node.role = 'button';
  node.setAttribute('aria-label', 'Edit equation LaTeX');
  node.title = 'Edit equation LaTeX';
  node.onclick = () => preview.editEquation(node, range);
  node.onkeydown = event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    node.click();
  };
  preview.ranges.push(range);
  if (!mathLibrary) {
    const stylesheet = element('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/math-assets/katex.css';
    document.head.append(stylesheet);
    mathLibrary = import('/math-assets/katex.mjs').then(module => module.default).catch(() => null);
  }
  mathLibrary.then(katex => {
    if (!node.isConnected) return;
    try {
      const content = source.replace(/(?<!\\)\\(?:label\s*\{[^{}]*\}|(?:notag|nonumber)\b)/g, '');
      if (katex) katex.render(content, node, { displayMode: display, trust: false, maxExpand: 100, maxSize: 10 });
    } catch {
      node.textContent = 'Equation unavailable';
    }
  });
  return node;
}

function encodeText(text) {
  const offsets = [0];
  let latex = '';
  for (const character of text.split('')) {
    latex += escapedText[character] ?? (/[{}%#$&_]/.test(character) ? '\\' + character : /[\r\n\u00a0]/.test(character) ? ' ' : character);
    offsets.push(latex.length);
  }
  return { latex, offsets };
}

function editableText(text, offsets, preview, replaceWhole = false) {
  // Character boundaries map back to source, including escapes and collapsed whitespace.
  const range = { start: offsets[0], end: offsets.at(-1) };
  offsets = offsets.map(offset => offset - range.start);
  let latex = preview.source.slice(range.start, range.end);
  // Browser undo restores displayed text. These snapshots also restore its LaTeX spelling.
  const history = new Map([[text, { latex, offsets, replaceWhole }]]);
  preview.ranges.push(range);
  const node = element('span', text);
  node.className = 'visual-text';
  node.contentEditable = 'plaintext-only';
  node.setAttribute('role', 'textbox');
  node.setAttribute('aria-label', 'Edit text');
  node.onbeforeinput = event => {
    if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') event.preventDefault();
  };
  node.onpaste = event => {
    event.preventDefault();
    document.execCommand('insertText', false, event.clipboardData.getData('text/plain').replace(/\r?\n|\r/g, ' '));
  };
  function update(event) {
    const next = node.textContent;
    if (next === text || !node.isConnected) return;
    const snapshot = /^(historyUndo|historyRedo)$/.test(event.inputType) && history.get(next);
    let start = 0;
    let end = text.length;
    let nextEnd = next.length;
    if (!replaceWhole && !snapshot) {
      while (start < text.length && start < next.length && text[start] === next[start]) start++;
      while (end > start && nextEnd > start && text[end - 1] === next[nextEnd - 1]) {
        end--;
        nextEnd--;
      }
    }
    const oldStart = offsets[start];
    const oldEnd = replaceWhole || snapshot ? offsets.at(-1) : offsets[end];
    const replacement = snapshot || encodeText(next.slice(start, nextEnd));
    const delta = replacement.latex.length - (oldEnd - oldStart);
    preview.replaceText(range.start + oldStart, range.start + oldEnd, replacement.latex);
    offsets = offsets.slice(0, start)
      .concat(replacement.offsets.map(offset => oldStart + offset), offsets.slice(end + 1).map(offset => offset + delta));
    latex = latex.slice(0, oldStart) + replacement.latex + latex.slice(oldEnd);
    const previousEnd = range.end;
    range.end += delta;
    for (const other of preview.ranges) {
      if (other === range || other.start < previousEnd) continue;
      other.start += delta;
      other.end += delta;
    }
    text = next;
    replaceWhole = Boolean(snapshot?.replaceWhole);
    if (history.size >= 50) history.delete(history.keys().next().value);
    history.set(text, { latex, offsets, replaceWhole });
  }
  node.oninput = event => { if (!event.isComposing) update(event); };
  node.oncompositionend = update;
  node.onkeydown = event => {
    if (event.isComposing || event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    node.blur();
  };
  return node;
}

function inline(source, base, preview, depth = 0) {
  const result = document.createDocumentFragment();
  if (depth >= 20) return result;
  let text = '';
  let offsets = [];
  function flush() {
    if (offsets.length) result.append(editableText(text, offsets, preview));
    text = '';
    offsets = [];
  }
  function appendText(value, start, end = start + value.length) {
    if (!value) return;
    if (!offsets.length) offsets.push(base + start);
    for (let index = 1; index < value.length; index++) offsets.push(base + start + index);
    offsets.push(base + end);
    text += value;
  }
  const tokens = new RegExp(inlineTokens);
  let offset = 0;
  for (let match; (match = tokens.exec(source));) {
    appendText(source.slice(offset, match.index), offset);
    const token = match[0];
    offset = tokens.lastIndex;
    if (token.startsWith('%')) { flush(); continue; }
    const delimiter = mathDelimiters[token];
    if (delimiter) {
      const end = closingMath(source, offset, delimiter);
      if (end > offset) {
        flush();
        result.append(math(source.slice(offset, end), false, { start: base + offset, end: base + end }, preview));
        offset = tokens.lastIndex = end + delimiter.length;
        continue;
      }
    }
    const name = token.slice(1);
    const tag = Object.hasOwn(formatting, name) && formatting[name];
    if (tag) {
      const arg = argument(source, offset);
      if (arg) {
        flush();
        const formatted = element(tag);
        formatted.append(inline(source.slice(arg.start, arg.end), base + arg.start, preview, depth + 1));
        result.append(formatted);
        offset = tokens.lastIndex = arg.end + 1;
        continue;
      }
    }
    if (Object.hasOwn(textSymbols, name)) {
      if (source.startsWith('{}', offset)) offset = tokens.lastIndex = offset + 2;
      else offset = tokens.lastIndex = offset + (/^\s+/.exec(source.slice(offset))?.[0].length ?? 0);
      appendText(textSymbols[name], match.index, offset);
    } else if (Object.hasOwn(namedText, name)) {
      flush();
      if (source.startsWith('{}', offset)) offset = tokens.lastIndex = offset + 2;
      else offset = tokens.lastIndex = offset + (/^\s+/.exec(source.slice(offset))?.[0].length ?? 0);
      result.append(editableText(namedText[name], [base + match.index, base + offset], preview, true));
    } else if (token === '\\\\' || token === '\\newline') {
      flush();
      result.append(element('br'));
    } else if (/^\\[%$&#{}_ ]$/.test(token)) appendText(token[1], match.index, offset);
    else if (token === '~') appendText('\u00a0', match.index, offset);
    else if (token === '---') appendText('\u2014', match.index, offset);
    else if (token === '--') appendText('\u2013', match.index, offset);
    else if (/^\s/.test(token)) appendText(' ', match.index, offset);
    else if (token === '{' || token === '}') flush();
    else if (token.startsWith('\\') || token === '$') {
      flush();
      const optional = argument(source, offset, '[', ']');
      const arg = argument(source, optional ? optional.end + 1 : offset);
      if (arg) offset = tokens.lastIndex = arg.end + 1;
      else if (/^\\[a-zA-Z]/.test(token)) offset = tokens.lastIndex = offset + (/^\s+/.exec(source.slice(offset))?.[0].length ?? 0);
      if (/^(?:href|textcolor)$/.test(name) && arg) {
        const label = argument(source, offset);
        if (label) {
          result.append(inline(source.slice(label.start, label.end), base + label.start, preview, depth + 1));
          offset = tokens.lastIndex = label.end + 1;
        }
      } else if (/^(?:ref|eqref|pageref|cite\w*)$/.test(name)) {
        result.append(element('span', '[reference]'));
      } else if (arg && !/^(?:label|index|documentclass|usepackage|setlength|vspace|hspace|color|input|include|bibliography|bibliographystyle)$/.test(name)) {
        result.append(inline(source.slice(arg.start, arg.end), base + arg.start, preview, depth + 1));
      }
    } else appendText(token, match.index, offset);
  }
  appendText(source.slice(offset), offset);
  flush();
  if (!source.length) result.append(editableText('', [base], preview));
  return result;
}

function environmentMath(body, name) {
  if (!mathEnvironments.test(name)) return null;
  if (/^align\*?$/.test(name)) return '\\begin{aligned}' + body + '\\end{aligned}';
  if (/^alignat\*?$/.test(name)) return '\\begin{alignedat}' + body + '\\end{alignedat}';
  if (/^(?:gather|multline)\*?$/.test(name)) return '\\begin{gathered}' + body + '\\end{gathered}';
  return body;
}

function trimRange(source, start, end) {
  const chunk = source.slice(start, end);
  const first = start + chunk.length - chunk.trimStart().length;
  return [first, Math.max(first, start + chunk.trimEnd().length)];
}

function list(source, base, ordered, depth, preview) {
  const items = /\\item(?![a-zA-Z])(?:\[[^\]\n]*\])?|\\begin\{([\w*@-]+)\}|%[^\n]*|\\./g;
  const node = element(ordered ? 'ol' : 'ul');
  let start = null;
  function appendItem(end) {
    const item = element('li');
    const [from, to] = trimRange(source, start, end);
    item.append(...renderBlocks(source, from, to, base, preview, depth + 1));
    if (!item.children.length) item.append(editableText('', [base + from], preview));
    node.append(item);
  }
  for (let match; (match = items.exec(source));) {
    if (match[1]) {
      const end = environmentEnd(source, items.lastIndex, match[1]);
      if (end >= 0) items.lastIndex = end + match[1].length + 6;
    } else if (match[0].startsWith('\\item')) {
      if (start !== null) appendItem(match.index);
      start = items.lastIndex;
    }
  }
  if (start !== null) appendItem(source.length);
  return node.children.length ? node : unavailable();
}

function unavailable() {
  const node = element('p', 'This content is available in the source editor.');
  node.className = 'visual-unavailable';
  return node;
}

function tabular(source, start, end, base, name, preview) {
  const optional = argument(source, start, '[', ']');
  let offset = optional ? optional.end + 1 : start;
  if (name === 'tabular*' || name === 'tabularx') {
    const width = argument(source, offset);
    if (!width) return unavailable();
    offset = width.end + 1;
    const alignment = argument(source, offset, '[', ']');
    if (alignment) offset = alignment.end + 1;
  }
  const columns = argument(source, offset);
  if (!columns || columns.end >= end) return unavailable();
  const table = element('table');
  table.setAttribute('aria-label', 'LaTeX table');
  const body = table.createTBody();
  let row = body.insertRow();
  const tokens = /%[^\n]*|\\[([]|\$\$?|\\(?:hline|toprule|midrule|bottomrule|cline|cmidrule|tabularnewline)\b|\\\\|\\.|[{}&]/g;
  let cellStart = tokens.lastIndex = columns.end + 1;
  let group = 0;
  function appendCell(cellEnd) {
    let [from, to] = trimRange(source, cellStart, cellEnd);
    const cell = row.insertCell();
    const merged = /^\\multicolumn\s*\{(\d+)\}/.exec(source.slice(from, to));
    if (merged) {
      const alignment = argument(source, from + merged[0].length);
      const content = alignment && argument(source, alignment.end + 1);
      if (content && content.end < to) {
        cell.colSpan = Number(merged[1]);
        from = content.start;
        to = content.end;
      }
    }
    cell.append(inline(source.slice(from, to), base + from, preview));
    if (!cell.children.length) cell.append(editableText('', [base + to], preview));
    cell.onclick = event => {
      if (event.target === cell) cell.querySelector('.visual-text')?.focus();
    };
  }
  for (let match; (match = tokens.exec(source)) && match.index < end;) {
    const token = match[0];
    if (token === '{') group++;
    else if (token === '}') group = Math.max(0, group - 1);
    else if (mathDelimiters[token]) {
      const delimiter = mathDelimiters[token];
      const close = closingMath(source, tokens.lastIndex, delimiter);
      if (close >= 0 && close < end) tokens.lastIndex = close + delimiter.length;
    } else if (!group && (token === '&' || token === '\\\\' || token === '\\tabularnewline')) {
      appendCell(match.index);
      if (token !== '&') {
        row = body.insertRow();
        const spacing = argument(source, tokens.lastIndex, '[', ']');
        if (spacing && spacing.end < end) tokens.lastIndex = spacing.end + 1;
      }
      cellStart = tokens.lastIndex;
    } else if (!group && !row.cells.length && !source.slice(cellStart, match.index).trim()) {
      if (token.startsWith('%') || /^\\(?:hline|toprule|midrule|bottomrule|cline|cmidrule)$/.test(token)) {
        const ruleArgument = /^\\c/.test(token) ? argument(source, tokens.lastIndex) : null;
        if (ruleArgument && ruleArgument.end < end) tokens.lastIndex = ruleArgument.end + 1;
        cellStart = tokens.lastIndex;
      }
    }
  }
  if (row.cells.length || source.slice(cellStart, end).trim()) appendCell(end);
  else row.remove();
  const container = element('div');
  container.className = 'visual-table';
  if (table.rows.length) container.append(table);
  else container.append(unavailable());
  return container;
}

function renderBlocks(source, start, end, base, preview, depth = 0, preamble) {
  const blocks = [];
  if (depth >= 12) return [unavailable()];
  const body = source.slice(0, end);
  const tokens = new RegExp(blockTokens);
  tokens.lastIndex = start;
  let paragraph = start;

  function addParagraph(to) {
    const [from, trimmedEnd] = trimRange(source, paragraph, to);
    if (from === trimmedEnd) return;
    const node = element('p');
    node.append(inline(source.slice(from, trimmedEnd), base + from, preview));
    if (node.textContent.trim() || node.querySelector('br, .visual-math')) blocks.push(node);
  }

  for (let match; (match = tokens.exec(body));) {
    const token = match[0];
    const from = match.index;
    let to = tokens.lastIndex;
    let node;
    if (token.startsWith('\n')) {
      addParagraph(from);
      paragraph = to;
      continue;
    }
    if (token === '$' || token === '\\(') {
      const delimiter = token === '$' ? '$' : '\\)';
      const close = closingMath(body, to, delimiter);
      if (close >= 0) tokens.lastIndex = close + delimiter.length;
      continue;
    }
    if (token === '$$' || token === '\\[') {
      const delimiter = token === '$$' ? '$$' : '\\]';
      const close = closingMath(body, to, delimiter);
      if (close < 0) continue;
      node = math(body.slice(to, close), true, { start: base + to, end: base + close }, preview);
      to = close + delimiter.length;
    } else if (token.startsWith('\\begin{')) {
      const name = token.slice(7, -1);
      const close = environmentEnd(body, to, name);
      if (close < 0) {
        addParagraph(from);
        blocks.push(unavailable());
        return blocks;
      }
      const contents = body.slice(to, close);
      const equation = environmentMath(contents, name);
      const contentStart = to;
      to = close + name.length + 6;
      if (equation !== null) node = math(equation, true, { start: base + contentStart, end: base + close }, preview);
      else if (name === 'itemize' || name === 'enumerate') node = list(contents, base + contentStart, name === 'enumerate', depth, preview);
      else if (/^(?:tabular\*?|tabularx|longtable)$/.test(name)) node = tabular(body, contentStart, close, base, name, preview);
      else if (/^table\*?$/.test(name)) {
        node = element('figure');
        const placement = argument(body, contentStart, '[', ']');
        node.append(...renderBlocks(body, placement ? placement.end + 1 : contentStart, close, base, preview, depth + 1));
      } else if (name === 'abstract' || name === 'quote' || name === 'quotation') {
        node = element('blockquote');
        if (name === 'abstract') node.append(element('strong', 'Abstract'));
        node.append(...renderBlocks(body, contentStart, close, base, preview, depth + 1));
      } else node = unavailable();
    } else if (token === '\\maketitle' && preamble !== undefined) {
      addParagraph(from);
      paragraph = to;
      const commands = /%[^\n]*|\\(title|author|date)(?![a-zA-Z])|\\./g;
      const metadata = new Map();
      for (let command; (command = commands.exec(preamble));) {
        if (!command[1]) continue;
        const arg = argument(preamble, commands.lastIndex);
        if (!arg) continue;
        metadata.set(command[1], arg);
        commands.lastIndex = arg.end + 1;
      }
      for (const [key, tag] of [['title', 'h1'], ['author', 'p'], ['date', 'p']]) {
        const arg = metadata.get(key);
        if (!arg) continue;
        const line = element(tag);
        line.append(inline(preamble.slice(arg.start, arg.end), arg.start, preview));
        blocks.push(line);
      }
      continue;
    } else {
      const command = token.slice(1).replace(/\*$/, '');
      const tag = command === 'caption' ? 'figcaption' : Object.hasOwn(headings, command) && headings[command];
      if (!tag) continue;
      const optional = argument(body, to, '[', ']');
      const arg = argument(body, optional ? optional.end + 1 : to);
      if (!arg) continue;
      node = element(tag);
      node.append(inline(body.slice(arg.start, arg.end), base + arg.start, preview));
      to = arg.end + 1;
    }
    addParagraph(from);
    blocks.push(node);
    paragraph = tokens.lastIndex = to;
  }
  addParagraph(end);
  return blocks;
}

export function renderVisualDocument(source, callbacks) {
  const preview = { ...callbacks, source, ranges: [] };
  const documentStart = /%[^\n]*|\\begin\{document\}|\\./g;
  let startTag;
  for (const match of source.matchAll(documentStart)) {
    if (match[0] !== '\\begin{document}') continue;
    startTag = match;
    break;
  }
  const start = startTag ? startTag.index + startTag[0].length : 0;
  const endTag = startTag ? environmentEnd(source, start, 'document') : -1;
  const end = endTag < 0 ? source.length : endTag;
  const blocks = renderBlocks(source, start, end, 0, preview, 0, startTag && source.slice(0, startTag.index));
  if (!blocks.length) {
    const paragraph = element('p');
    paragraph.append(editableText('', [end], preview));
    blocks.push(paragraph);
  }
  return blocks.map(node => {
    const block = element('div');
    block.className = 'visual-block';
    block.append(node);
    return block;
  });
}
