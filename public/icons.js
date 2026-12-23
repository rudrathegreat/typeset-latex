const paths = {
  'edit': '<path d="m4 20 4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16Zm10-13 3 3"/>',
  'trash': '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>',
  'save': '<path d="M4 3h13l3 3v15H4Zm4 0v6h8V3M8 21v-8h8v8"/>',
  'undo': '<path d="m9 7-5 5 5 5M4 12h10a5 5 0 0 1 5 5"/>',
  'redo': '<path d="m15 7 5 5-5 5m5-5H10a5 5 0 0 0-5 5"/>',
  'layout': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  'folder': '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  'folder-open': '<path d="M3 18V6a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1M3 18l3-7h15l-3 7H3Z"/>',
  'folder-plus': '<path d="M12 19H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v3m-8 6h8m-4-4v8"/>',
  'ellipsis': '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  'file': '<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10Zm0 0v7h7M8 14h7m-7 3h5"/>',
  'file-plus': '<path d="M12 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5m1-18v6h6m-6-6 6 6v3m-2 5h6m-3-3v6"/>',
  'files': '<path d="M7 5V3h8l5 5v12h-3M4 7h8l5 5v10H4Z"/><path d="M12 7v5h5"/>',
  'search': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  'terminal': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  'settings': '<path d="m10 3-.7 2.6-2 .9L5 5.3 3 8.8l2 1.8v2.8l-2 1.8 2 3.5 2.3-1.2 2 .9.7 2.6h4l.7-2.6 2-.9 2.3 1.2 2-3.5-2-1.8v-2.8l2-1.8-2-3.5-2.3 1.2-2-.9L14 3Z"/><circle cx="12" cy="12" r="3"/>',
  'list': '<path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  'hash': '<path d="M5 9h15M4 15h15M10 4 7 20m10-16-3 16"/>',
  'pdf': '<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10Zm0 0v7h7M8 14h8m-8 3h5"/>',
  'play': '<path d="m7 4 13 8-13 8Z"/>',
  'chevron-left': '<path d="m14 6-6 6 6 6"/>',
  'chevron-right': '<path d="m9 6 6 6-6 6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'minus': '<path d="M5 12h14"/>',
  'plus': '<path d="M5 12h14m-7-7v14"/>',
  'maximize': '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  'download': '<path d="M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5"/>',
  'x': '<path d="m6 6 12 12M18 6 6 18"/>',
  'branch': '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M6 7v10m12-10c0 6-12 3-12 8"/>',
  'circle-x': '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
  'warning': '<path d="M12 4 2.5 20h19L12 4Zm0 6v4m0 3h.01"/>',
  'circle-check': '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'
};
export const icon = name => '<i data-icon="' + name + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + paths[name] + '</svg></i>';
export function hydrateIcons() {
  document.querySelectorAll('i[data-icon]:empty').forEach(element => { element.outerHTML = icon(element.dataset.icon); });
}
