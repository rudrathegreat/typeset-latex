export const emptyVisualText = '\\relax{}';
export const visualTextRanges = new WeakMap();

const blockTypes = [
  ['Paragraph', text => text],
  ['Heading', text => '\\section{' + text + '}'],
  ['Subheading', text => '\\subsection{' + text + '}'],
  ['Sub-subheading', text => '\\subsubsection{' + text + '}'],
  ['Bulleted list', text => '\\begin{itemize}\n\\item ' + text + '\n\\end{itemize}'],
  ['Numbered list', text => '\\begin{enumerate}\n\\item ' + text + '\n\\end{enumerate}']
];
const formats = [['B', 'Bold', 'textbf'], ['I', 'Italic', 'textit'], ['U', 'Underline', 'underline']];

function button(label, action, glyph = label) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = glyph;
  node.title = label;
  node.setAttribute('aria-label', label);
  node.onclick = action;
  return node;
}

function tableLatex(rows, columns, text) {
  const row = Array(columns).fill(text).join(' & ') + ' \\\\\n\\hline';
  return '\\begin{tabular}{|' + 'l|'.repeat(columns) + '}\n\\hline\n' +
    Array(rows).fill(row).join('\n') + '\n\\end{tabular}';
}

function showTablePicker(menu, anchor, choose, back) {
  const width = 10;
  const height = 8;
  const grid = document.createElement('div');
  grid.className = 'visual-table-picker';
  grid.style.gridTemplateColumns = 'repeat(' + width + ', 1fr)';
  const size = document.createElement('div');
  size.className = 'visual-table-size';
  function highlight(cell, x, y) {
    size.textContent = cell.getAttribute('aria-label');
    grid.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
    cell.tabIndex = 0;
    for (let i = 0; i < grid.children.length; i++) {
      grid.children[i].classList.toggle('selected', i < y * width && i % width < x);
    }
  }
  for (let y = 1; y <= height; y++) {
    for (let x = 1; x <= width; x++) {
      const label = x + (x === 1 ? ' column' : ' columns') + ' × ' + y + (y === 1 ? ' row' : ' rows');
      const cell = button(label, () => choose(y, x), '');
      cell.removeAttribute('title');
      cell.tabIndex = -1;
      cell.onpointerenter = () => cell.focus({ preventScroll: true });
      cell.onfocus = () => highlight(cell, x, y);
      cell.onkeydown = event => {
        const dx = (event.key === 'ArrowRight') - (event.key === 'ArrowLeft');
        const dy = (event.key === 'ArrowDown') - (event.key === 'ArrowUp');
        if (!dx && !dy) return;
        event.preventDefault();
        if (x + dx >= 1 && x + dx <= width && y + dy >= 1 && y + dy <= height) {
          grid.children[(y - 1 + dy) * width + x - 1 + dx].focus();
        }
      };
      grid.append(cell);
    }
  }
  menu.replaceChildren(button('Back to blocks', back, '‹  Table'), grid, size);
  grid.firstChild.focus({ preventScroll: true });
  placePopup(menu, anchor.getBoundingClientRect());
}

function textOffset(node, container, offset) {
  const range = document.createRange();
  range.selectNodeContents(node);
  range.setEnd(container, offset);
  return range.toString().length;
}

export function getVisualSelection(root) {
  const selection = window.getSelection();
  if (!root || !selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const parts = [];
  let preview;
  for (const node of root.querySelectorAll('.visual-text')) {
    if (!range.intersectsNode(node)) continue;
    const info = visualTextRanges.get(node);
    const start = node.contains(range.startContainer) ? textOffset(node, range.startContainer, range.startOffset) : 0;
    const end = node.contains(range.endContainer) ? textOffset(node, range.endContainer, range.endOffset) : node.textContent.length;
    if (start >= end) continue;
    const from = info.sourceOffset(start);
    const to = info.sourceOffset(end);
    if (from === undefined || to === undefined) continue;
    preview = info.preview;
    parts.push({ from, to, node });
  }
  if (!parts.length) return null;
  return { parts, preview, bounds: range.getBoundingClientRect() };
}

export function visualFormat(selection, command) {
  const { parts, preview } = selection;
  const tags = { textbf: 'strong', textit: 'em', underline: 'u' };
  const edits = parts.toSorted((a, b) => a.from - b.from).flatMap(({ from, to, node }) => {
    const wrapper = node.closest(tags[command]);
    if (!wrapper) return [{ from, to, latex: '\\' + command + '{' + preview.source.slice(from, to) + '}' }];
    if (parts.length !== 1 || wrapper.firstChild !== node || wrapper.lastChild !== node) return [];
    const { start, end } = visualTextRanges.get(node).range;
    const opening = new RegExp('\\\\' + (command === 'textit' ? '(?:textit|emph)' : command) + '\\s*\\{$');
    const match = opening.exec(preview.source.slice(0, start));
    if (!match || preview.source[end] !== '}') return [];
    const prefix = preview.source.slice(start, from);
    const suffix = preview.source.slice(to, end);
    return [{
      from: match.index, to: end + 1,
      latex: (prefix ? match[0] + prefix + '}' : '') + preview.source.slice(from, to) + (suffix ? match[0] + suffix + '}' : '')
    }];
  });
  if (!edits.length) return;
  const start = edits[0].from;
  const end = edits.at(-1).to;
  let cursor = start;
  let latex = '';
  for (const edit of edits) {
    latex += preview.source.slice(cursor, edit.from) + edit.latex;
    cursor = edit.to;
  }
  preview.commit(start, end, latex, start + latex.length);
}

function popup(className, label) {
  const node = document.createElement('div');
  node.className = 'visual-popup ' + className;
  node.popover = 'auto';
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', label);
  return node;
}

function placePopup(node, bounds, above = false) {
  const max = document.documentElement.clientWidth - node.offsetWidth - 8;
  node.style.left = Math.max(8, Math.min(bounds.left, max)) + 'px';
  const bottom = bounds.bottom + 5;
  const top = bounds.top - node.offsetHeight - 5;
  node.style.top = ((above && top >= 8) || bottom + node.offsetHeight > window.innerHeight ? Math.max(8, top) : bottom) + 'px';
}

export function installVisualFormatting(root) {
  const toolbar = popup('visual-formatting', 'Text formatting');
  root.after(toolbar);
  let selection;
  for (const [glyph, label, command] of formats) {
    const control = button(label, () => {
      if (selection?.parts.every(part => part.node.isConnected)) visualFormat(selection, command);
    }, glyph);
    control.className = 'visual-' + command;
    control.onpointerdown = event => event.preventDefault();
    toolbar.append(control);
  }
  function hide() {
    if (toolbar.matches(':popover-open')) toolbar.hidePopover();
  }
  document.addEventListener('selectionchange', () => {
    if (toolbar.contains(document.activeElement)) return;
    selection = getVisualSelection(root);
    if (!selection) return hide();
    if (!toolbar.matches(':popover-open')) toolbar.showPopover();
    placePopup(toolbar, selection.bounds, true);
  });
  root.closest('.visual-scroll').addEventListener('scroll', hide);
  window.addEventListener('resize', hide);
  return hide;
}

export function focusVisualSource(root, offset, handle = false) {
  const nodes = [...root.querySelectorAll('.visual-text')];
  const node = nodes.find(node => {
    const { start, end } = visualTextRanges.get(node).range;
    return start <= offset && offset <= end;
  }) ?? nodes.find(node => visualTextRanges.get(node).range.start >= offset) ?? nodes.at(-1);
  if (handle) {
    const block = [...root.children].find(block => Number(block.dataset.visualStart) === offset);
    if (block) return block.querySelector('.visual-grip')?.focus();
  }
  if (!node) return;
  node.focus();
  const info = visualTextRanges.get(node);
  let index = 0;
  while (index < node.textContent.length && info.sourceOffset(index) < offset) index++;
  window.getSelection().collapse(node.firstChild ?? node, index);
}

function canSplit(source) {
  let depth = 0;
  for (const [token] of source.matchAll(/%[^\n]*|\\.|[{}]/g)) {
    if (token === '{') depth++;
    if (token === '}') depth--;
  }
  return depth === 0;
}

function blockBreak(before, after) {
  if (!before || !after) return '';
  const whitespace = before.match(/\s*$/)[0] + after.match(/^\s*/)[0];
  return '\n'.repeat(Math.max(0, 2 - (whitespace.match(/\n/g)?.length ?? 0)));
}

export function attachVisualBlocks(nodes, preview) {
  const ranges = preview.blockRanges;
  const rangeByNode = new Map(ranges.map(range => [range.node, range]));
  let dragging;
  let indicator;

  function showDrop(block, side) {
    if (indicator) delete indicator.dataset.drop;
    indicator = block;
    if (block) block.dataset.drop = side;
  }

  function insert(block, make, replace = false) {
    const latex = make(emptyVisualText);
    const from = replace ? block.start : block.end;
    const before = replace ? '' : '\n\n';
    const after = replace ? '' : '\n\n';
    preview.commit(from, block.end, before + latex + after, from + before.length + latex.indexOf(emptyVisualText));
  }

  function move(block, target, after) {
    if (!target || block === target) return;
    const index = ranges.indexOf(block);
    const neighbor = ranges[index + (after ? -1 : 1)];
    if (neighbor === target) return;
    const destination = after ? target.end : target.start;
    const { source } = preview;
    const latex = source.slice(block.start, block.end);
    if (destination < block.start) {
      const between = source.slice(destination, block.start);
      const prefix = blockBreak(source.slice(0, destination), latex);
      const suffix = blockBreak(between, source.slice(block.end));
      preview.commit(destination, block.end, prefix + latex + blockBreak(latex, between) + between + suffix,
        destination + prefix.length, true);
    } else {
      const between = source.slice(block.end, destination);
      const prefix = blockBreak(source.slice(0, block.start), between) + between + blockBreak(between, latex);
      const suffix = blockBreak(latex, source.slice(destination));
      preview.commit(block.start, destination, prefix + latex + suffix, block.start + prefix.length, true);
    }
  }

  function deleteEmptyBlock(block, target) {
    const item = target.closest('li');
    if (item ? item.parentElement !== block.node : block.kind !== 'paragraph' && block.kind !== 'heading') return false;
    const container = item ?? block.node;
    if (container.textContent.trim() || container.querySelector('br:not(.visual-text br), .visual-math, .visual-graphic, .visual-table, ol, ul')) {
      return false;
    }

    const index = ranges.indexOf(block);
    const previous = ranges[index - 1];
    const next = ranges[index + 1];
    const previousNode = item?.previousElementSibling ?? previous?.node;
    const priorText = [...(previousNode?.querySelectorAll('.visual-text') ?? [])].at(-1);
    const focus = visualTextRanges.get(priorText)?.range.end;
    if (item && (item.previousElementSibling || item.nextElementSibling)) {
      const range = preview.itemRanges.find(range => range.node === item);
      const start = range.start - range.markerLength;
      preview.commit(start, range.end, '', focus ?? start);
    } else {
      const separator = previous?.kind === 'paragraph' && next?.kind === 'paragraph'
        ? blockBreak(preview.source.slice(previous.start, block.start), preview.source.slice(block.end, next.end)) : '';
      preview.commit(block.start, block.end, separator, focus ?? block.start);
    }
    return true;
  }

  preview.enterBlock = node => {
    const selection = window.getSelection();
    const item = node.closest('li');
    const paragraph = node.closest('p');
    const block = rangeByNode.get(node.closest('.visual-block')?.firstElementChild);
    const itemRange = item && preview.itemRanges.find(range => range.node === item);
    const split = itemRange || (block?.kind === 'paragraph' && block);
    if (split && selection.isCollapsed && node.contains(selection.anchorNode) &&
        (!item || paragraph?.parentElement === item || node.parentElement === item)) {
      const offset = visualTextRanges.get(node).sourceOffset(textOffset(node, selection.anchorNode, selection.anchorOffset));
      if (offset !== undefined && offset >= split.start && offset <= split.end) {
        const left = preview.source.slice(split.start, offset);
        if (canSplit(left)) {
          const first = left.trimEnd() || emptyVisualText;
          const second = preview.source.slice(offset, split.end).trimStart() || emptyVisualText;
          const separator = item ? '\n\\item ' : '\n\n';
          const prefix = item && split.start === split.end ? ' ' : '';
          const suffix = prefix ? '\n' : '';
          preview.commit(split.start, split.end, prefix + first + separator + second + suffix,
            split.start + prefix.length + first.length + separator.length);
          return;
        }
      }
    }
    if (block && (block.kind === 'paragraph' || /^H[1-5]$/.test(node.closest('h1,h2,h3,h4,h5')?.tagName ?? ''))) {
      insert(block, blockTypes[0][1]);
    } else node.blur();
  };

  return nodes.map(node => {
    const row = document.createElement('div');
    row.className = 'visual-block';
    row.append(node);
    const block = rangeByNode.get(node);
    if (!block) return row;
    row.dataset.visualStart = block.start;
    const controls = document.createElement('div');
    controls.className = 'visual-block-controls';
    const menu = popup('visual-block-menu', 'Block actions');
    function openMenu(anchor, options) {
      menu.replaceChildren(...options.map(([label, action, disabled]) => {
        const control = button(label, action);
        control.disabled = Boolean(disabled);
        return control;
      }));
      if (!menu.matches(':popover-open')) menu.showPopover();
      placePopup(menu, anchor.getBoundingClientRect());
      menu.querySelector('button:not(:disabled)')?.focus();
    }
    function addMenu(replace) {
      const options = blockTypes.map(([label, make]) => [label, () => insert(block, make, replace)]);
      options.push(['Table', () => showTablePicker(menu, add,
        (rows, columns) => insert(block, text => tableLatex(rows, columns, text), replace),
        () => addMenu(replace))]);
      openMenu(add, options);
    }
    const add = button('Add block below', () => addMenu(false), '+');
    const grip = button('Move block', () => {
      const index = ranges.indexOf(block);
      openMenu(grip, [
        ['Move up', () => move(block, ranges[index - 1], false), index === 0],
        ['Move down', () => move(block, ranges[index + 1], true), index === ranges.length - 1]
      ]);
    }, '⠿');
    grip.className = 'visual-grip';
    grip.disabled = ranges.length < 2;
    grip.draggable = true;
    grip.ondragstart = event => {
      dragging = block;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', '');
      event.dataTransfer.setDragImage(row, 12, 12);
    };
    grip.ondragend = () => { dragging = undefined; showDrop(); };
    function dropAfter(event) {
      const bounds = row.getBoundingClientRect();
      return event.clientY >= (bounds.top + bounds.bottom) / 2;
    }
    row.ondragover = event => {
      if (!dragging || dragging === block) return showDrop();
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      showDrop(row, dropAfter(event) ? 'after' : 'before');
    };
    row.ondragleave = event => {
      if (indicator === row && !row.contains(event.relatedTarget)) showDrop();
    };
    row.ondrop = event => {
      if (!dragging) return;
      event.preventDefault();
      move(dragging, block, dropAfter(event));
      dragging = undefined;
      showDrop();
    };
    row.onkeydown = event => {
      if (event.isComposing || !event.target.matches('.visual-text')) return;
      if (event.key === 'Backspace' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        const selection = window.getSelection();
        if (selection?.isCollapsed && event.target.contains(selection.anchorNode) && deleteEmptyBlock(block, event.target)) {
          event.preventDefault();
        }
        return;
      }
      if (event.key !== '/' || block.kind !== 'paragraph' || node.textContent.trim()) return;
      event.preventDefault();
      addMenu(true);
    };
    controls.append(add, grip);
    row.append(controls, menu);
    return row;
  });
}
