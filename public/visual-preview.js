const headings = { part: 'h2', chapter: 'h2', section: 'h2', subsection: 'h3', subsubsection: 'h4', paragraph: 'h5' };
const formatting = { textbf: 'strong', textit: 'em', emph: 'em', texttt: 'code', underline: 'u' };
const mathEnvironments = /^(?:equation|align|alignat|gather|multline|displaymath)\*?$/;
const blockTokens = /\\(?:part|chapter|section|subsection|subsubsection|paragraph)\*?(?![a-zA-Z*])|\\(?:begin|end)\{[\w*@-]+\}|\\maketitle\b|\\\[|\$\$|%[^\n]*|\\(?:[()[\]$%\\])|\$(?!\$)|\n[ \t]*\n/g;
const inlineTokens = /%[^\n]*(?:\n|$)|\\\(|\$|\\[a-zA-Z]+\*?|\\[^\n]|~|---|--|[ \t]*\n[ \t]*/g;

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
function math(source, display = false) {
  const node = element(display ? 'div' : 'span', source.trim());
  node.className = display ? 'visual-math display-math' : 'visual-math';
  if (!mathLibrary) {
    const stylesheet = element('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/math-assets/katex.css';
    document.head.append(stylesheet);
    mathLibrary = import('/math-assets/katex.mjs').then(module => module.default).catch(() => null);
  }
  mathLibrary.then(katex => {
    if (katex && node.isConnected) {
      katex.render(source, node, { displayMode: display, throwOnError: false, trust: false, maxExpand: 100, maxSize: 10 });
    }
  });
  return node;
}

function inline(source, depth = 0) {
  const result = document.createDocumentFragment();
  if (depth >= 20) {
    result.append(source);
    return result;
  }
  const tokens = new RegExp(inlineTokens);
  let offset = 0;
  for (let match; (match = tokens.exec(source));) {
    result.append(source.slice(offset, match.index));
    const token = match[0];
    offset = tokens.lastIndex;
    if (token.startsWith('%')) continue;
    if (token === '$' || token === '\\(') {
      const delimiter = token === '$' ? '$' : '\\)';
      const end = closingMath(source, offset, delimiter);
      if (end > offset) {
        result.append(math(source.slice(offset, end)));
        offset = tokens.lastIndex = end + delimiter.length;
        continue;
      }
    }
    const tag = Object.hasOwn(formatting, token.slice(1)) && formatting[token.slice(1)];
    if (tag) {
      const arg = argument(source, offset);
      if (arg) {
        const formatted = element(tag);
        formatted.append(inline(source.slice(arg.start, arg.end), depth + 1));
        result.append(formatted);
        offset = tokens.lastIndex = arg.end + 1;
        continue;
      }
    }
    if (token === '\\\\') result.append(element('br'));
    else if (/^\\[%$&#{}_ ]$/.test(token)) result.append(token[1]);
    else if (token === '~') result.append('\u00a0');
    else if (token === '---') result.append('\u2014');
    else if (token === '--') result.append('\u2013');
    else if (token.includes('\n')) result.append(' ');
    else if (/^\\[a-zA-Z]/.test(token)) result.append(element('code', token));
    else result.append(token);
  }
  result.append(source.slice(offset));
  return result;
}

function environmentMath(body, name) {
  if (!mathEnvironments.test(name)) return null;
  if (/^align\*?$/.test(name)) return '\\begin{aligned}' + body + '\\end{aligned}';
  if (/^alignat\*?$/.test(name)) return '\\begin{alignedat}' + body + '\\end{alignedat}';
  if (/^(?:gather|multline)\*?$/.test(name)) return '\\begin{gathered}' + body + '\\end{gathered}';
  return body;
}

function list(source, ordered, depth) {
  const items = /\\item(?![a-zA-Z])(?:\[[^\]\n]*\])?|\\begin\{([\w*@-]+)\}|%[^\n]*|\\./g;
  const node = element(ordered ? 'ol' : 'ul');
  let start = null;
  function appendItem(end) {
    const item = element('li');
    const contents = source.slice(start, end).trim();
    if (depth < 12 && /\\begin\{/.test(contents)) {
      for (const block of renderVisualBlocks(contents, depth + 1)) item.append(block.node);
    } else item.append(inline(contents));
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
  return node.children.length ? node : element('pre', source.trim());
}

export function renderVisualBlocks(source, depth = 0) {
  const blocks = [];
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
  const body = source.slice(0, end);
  const tokens = new RegExp(blockTokens);
  tokens.lastIndex = start;
  let paragraph = start;

  function add(node, from, to, editRange = { start: from, end: to }) {
    blocks.push({ node, ...editRange });
  }

  function addParagraph(to) {
    const chunk = source.slice(paragraph, to);
    if (!chunk.trim()) return;
    const from = paragraph + chunk.length - chunk.trimStart().length;
    const trimmedEnd = paragraph + chunk.trimEnd().length;
    const node = element('p');
    node.append(inline(source.slice(from, trimmedEnd)));
    if (node.textContent.trim() || node.children.length) add(node, from, trimmedEnd);
  }

  for (let match; (match = tokens.exec(body));) {
    const token = match[0];
    const from = match.index;
    let to = tokens.lastIndex;
    let node;
    let range;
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
      node = math(body.slice(to, close), true);
      to = close + delimiter.length;
    } else if (token.startsWith('\\begin{')) {
      const name = token.slice(7, -1);
      const close = environmentEnd(body, to, name);
      if (close < 0) continue;
      const contents = body.slice(to, close);
      const equation = environmentMath(contents, name);
      to = close + name.length + 6;
      if (equation !== null) node = math(equation, true);
      else if (name === 'itemize' || name === 'enumerate') node = list(contents, name === 'enumerate', depth);
      else if (name === 'abstract' || name === 'quote' || name === 'quotation') {
        node = element('blockquote');
        if (name === 'abstract') node.append(element('strong', 'Abstract'));
        for (const paragraph of contents.trim().split(/\n[ \t]*\n/)) {
          const prose = element('p');
          prose.append(inline(paragraph));
          node.append(prose);
        }
      } else node = element('pre', body.slice(from, to));
    } else if (token === '\\maketitle' && startTag) {
      addParagraph(from);
      paragraph = to;
      const preamble = source.slice(0, startTag.index);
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
        line.append(inline(source.slice(arg.start, arg.end)));
        add(line, arg.start, arg.end);
      }
      continue;
    } else {
      const command = token.slice(1).replace(/\*$/, '');
      if (!Object.hasOwn(headings, command)) continue;
      const optional = argument(body, to, '[', ']');
      const arg = argument(body, optional ? optional.end + 1 : to);
      if (!arg) continue;
      node = element(headings[command]);
      node.append(inline(body.slice(arg.start, arg.end)));
      range = arg;
      to = arg.end + 1;
    }
    addParagraph(from);
    add(node, from, to, range);
    paragraph = tokens.lastIndex = to;
  }
  addParagraph(end);
  return blocks;
}
