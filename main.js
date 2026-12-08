/*
 * Extended ChatGPT Desktop Client Wrapper (ChatGPT-EX)
 * Developer: BrainByteZ
 * Developer: Stephan Coertzen <coertzen.jfs@gmail.com>
 * License: MIT
 */

const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, safeStorage, screen, session, shell } = require('electron');
const { readFileSync } = require('fs');
const { mkdir, readFile, writeFile } = require('fs/promises');
const { dirname, join } = require('path');
const { DEFAULT_JOPLIN_SETTINGS, normalizeJoplinSettings, validateJoplinSettings, getJoplinNotebooks, createJoplinNote } = require('./joplin');
let joplinSettingsWindow = null;
const { createJoplinTokenStore } = require('./joplin-token');
const joplinTokenStore = createJoplinTokenStore(safeStorage);
let joplinTokenError = '';

if (process.platform === 'win32') {
  app.setAppUserModelId('eu.brainbytez.chatgpt-ex');
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      showMainWindow();
    }
  });
}

let mainWindow = null;
let tray = null;
let isQuitting = false;
let windowBoundsSaveTimer = null;

const DEFAULT_SETTINGS = {
  joplin: DEFAULT_JOPLIN_SETTINGS,
  closeToTray: true,
  startMinimized: false,
  alwaysOnTop: false,
  compatibilityMode: false,
  voiceAccess: false,
  rememberWindowState: false,
  windowBounds: null,
  exportPreferences: {
    directory: '',
    includeTimestamp: true,
    includeRoleHeadings: true,
    pageSize: 'A4',
    saveWithoutDialog: false
  }
};

const PDF_PAGE_SIZES = ['A4', 'Letter'];
const DEFAULT_WINDOW_BOUNDS = { width: 1280, height: 820 };
const MIN_WINDOW_SIZE = { width: 980, height: 640 };
const ALLOWED_IN_APP_HOSTS = [
  'chatgpt.com',
  'auth.openai.com',
  'accounts.google.com',
  'login.microsoftonline.com',
  'login.live.com',
  'appleid.apple.com'
];

let settings = { ...DEFAULT_SETTINGS };
let defaultUserAgent = '';

const ACTION_BUTTON_ICONS = {
  markdown: readFileSync(join(__dirname, 'build', 'icons', 'markdown.svg'), 'utf8'),
  html: readFileSync(join(__dirname, 'build', 'icons', 'file-type-html.svg'), 'utf8'),
  pdf: readFileSync(join(__dirname, 'build', 'icons', 'file-type-pdf.svg'), 'utf8'),
  print: readFileSync(join(__dirname, 'build', 'icons', 'printer.svg'), 'utf8'),
  joplin: readFileSync(join(__dirname, 'build', 'icons', 'file-arrow-right.svg'), 'utf8'),
  reload: readFileSync(join(__dirname, 'build', 'icons', 'reload.svg'), 'utf8')
};

const ACTION_BUTTONS_SCRIPT = `
(() => {
  const hostId = 'chatgpt-ex-actions-host';
  const iconSvgs = {
    markdown: '__MARKDOWN_ICON__',
    html: '__HTML_ICON__',
    pdf: '__PDF_ICON__',
    print: '__PRINT_ICON__',
    joplin: '__JOPLIN_ICON__',
    reload: '__RELOAD_ICON__'
  };

  const existingHost = document.getElementById(hostId);

  if (existingHost) {
    existingHost.remove();
  }

  const host = document.createElement('div');
  host.id = hostId;
  host.style.position = 'fixed';
  host.style.bottom = '36px';
  host.style.right = '36px';
  host.style.zIndex = '2147483647';

  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = [
    ':host { display: block; }',
    '.actions { display: grid; gap: 8px; grid-template-columns: 36px; }',
    '.toast {',
    '  background: rgba(17, 24, 39, 0.94);',
    '  border-radius: 10px;',
    '  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.24);',
    '  color: #ffffff;',
    '  font: 13px/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
    '  opacity: 0;',
    '  padding: 10px 12px;',
    '  pointer-events: none;',
    '  position: fixed;',
    '  right: 36px;',
    '  top: 36px;',
    '  transform: translateY(-8px);',
    '  transition: opacity 160ms ease, transform 160ms ease;',
    '  white-space: nowrap;',
    '}',
    '.toast.visible { opacity: 1; transform: translateY(0); }',
    'button {',
    '  align-items: center;',
    '  background: rgba(255, 255, 255, 0.92);',
    '  border: 1px solid rgba(0, 0, 0, 0.16);',
    '  border-radius: 8px;',
    '  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.16);',
    '  color: #111827;',
    '  cursor: pointer;',
    '  display: inline-flex;',
    '  height: 36px;',
    '  justify-content: center;',
    '  padding: 0;',
    '  width: 36px;',
    '}',
    'button[disabled] { cursor: progress; opacity: 0.65; }',
    'button:hover { background: #ffffff; }',
    'button:active { transform: translateY(1px); }',
    'button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }',
    'svg { height: 18px; width: 18px; }',
    '@media (prefers-color-scheme: dark) {',
    '  button {',
    '    background: rgba(31, 41, 55, 0.92);',
    '    border-color: rgba(255, 255, 255, 0.2);',
    '    color: #f9fafb;',
    '  }',
    '  button:hover { background: #374151; }',
    '}'
  ].join('\\n');

  function createIcon(svgMarkup) {
    const template = document.createElement('template');
    template.innerHTML = svgMarkup.trim();
    const svg = template.content.firstElementChild;
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    return svg;
  }

  function createButton(title, label, svgMarkup) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label', label);
    button.appendChild(createIcon(svgMarkup));
    return button;
  }

  let toastTimer = null;

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('visible');

    if (toastTimer) {
      window.clearTimeout(toastTimer);
    }

    toastTimer = window.setTimeout(() => {
      toast.classList.remove('visible');
      toastTimer = null;
    }, 3200);
  }

  function getDroppedFiles(event) {
    const files = Array.from(event.dataTransfer?.files || []);
    return files.filter(file => file && file.size >= 0);
  }

  function hasFileDrag(event) {
    return Array.from(event.dataTransfer?.types || []).includes('Files');
  }

  function findFileInput(files) {
    const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'))
      .filter(input => !input.disabled);

    if (fileInputs.length === 0) {
      return null;
    }

    const imageOnly = files.length > 0 && files.every(file => file.type.startsWith('image/'));

    return fileInputs.find(input => {
      const accept = String(input.getAttribute('accept') || '').toLowerCase();
      return imageOnly && (accept.includes('image') || accept.includes('*/*'));
    }) || fileInputs[fileInputs.length - 1];
  }

  function uploadDroppedFiles(event) {
    const files = getDroppedFiles(event);

    if (files.length === 0) {
      return;
    }

    event.preventDefault();

    const input = findFileInput(files);

    if (!input) {
      showToast('No ChatGPT upload control found.');
      return;
    }

    try {
      const transfer = new DataTransfer();
      files.forEach(file => transfer.items.add(file));
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      showToast(files.length === 1 ? 'File added to chat.' : files.length + ' files added to chat.');
    } catch (error) {
      showToast('File drop failed. Use the attach button.');
    }
  }

  window.addEventListener('dragover', event => {
    if (!hasFileDrag(event)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, true);

  window.addEventListener('drop', uploadDroppedFiles);

  function cleanText(text) {
    return text
      .replace(/\\u00a0/g, ' ')
      .replace(/[ \\t]+\\n/g, '\\n')
      .replace(/\\n{3,}/g, '\\n\\n')
      .trim();
  }

  function padDatePart(value) {
    return String(value).padStart(2, '0');
  }

  function formatLocalTimestamp(date) {
    return date.getFullYear() + '-' +
      padDatePart(date.getMonth() + 1) + '-' +
      padDatePart(date.getDate()) + ' ' +
      padDatePart(date.getHours()) + ':' +
      padDatePart(date.getMinutes()) + ':' +
      padDatePart(date.getSeconds());
  }

  function inlineCodeToMarkdown(text) {
    const cleanCode = cleanText(text || '');

    if (!cleanCode) {
      return '';
    }

    const tick = String.fromCharCode(96);
    return cleanCode.includes(tick) ? tick + tick + ' ' + cleanCode + ' ' + tick + tick : tick + cleanCode + tick;
  }

  function fencedCodeToMarkdown(text, language = '') {
    const code = text.replace(/\\n+$/g, '');
    const tick = String.fromCharCode(96);
    const longestRun = Math.max(0, ...(code.match(new RegExp(tick + '+', 'g')) || []).map(run => run.length));
    const fence = tick.repeat(Math.max(3, longestRun + 1));
    return '\\n' + fence + language + '\\n' + code + '\\n' + fence + '\\n';
  }

  function getCodeBlockText(element) {
    const renderedText = (element.innerText || '').replace(/\\r\\n?/g, '\\n');

    if (renderedText.includes('\\n')) {
      return renderedText;
    }

    const clone = element.cloneNode(true);

    for (const lineBreak of clone.querySelectorAll('br')) {
      lineBreak.replaceWith(document.createTextNode('\\n'));
    }

    for (const line of clone.querySelectorAll('div, p, li, [class~="line"]')) {
      line.after(document.createTextNode('\\n'));
    }

    return (clone.textContent || '').replace(/\\r\\n?/g, '\\n').replace(/^\\n+|\\n+$/g, '');
  }

  function linkToMarkdown(link) {
    const href = link.href || link.getAttribute('href') || '';
    const text = cleanText(link.innerText || link.textContent || href);

    if (!href || href.startsWith('javascript:')) {
      return text;
    }

    return '[' + (text || href).split(']').join('\\]') + '](' + href.split(')').join('%29') + ')';
  }

  function escapeMarkdownCell(text) {
    return cleanText(text || '')
      .replace(/\\|/g, '\\\\|')
      .replace(/\\n/g, '<br>');
  }

  function tableToMarkdown(table) {
    const rows = Array.from(table.querySelectorAll('tr'))
      .map(row => Array.from(row.children)
        .filter(cell => ['TH', 'TD'].includes(cell.tagName))
        .map(cell => escapeMarkdownCell(cell.innerText || cell.textContent)))
      .filter(row => row.length > 0);

    if (rows.length === 0) {
      return '';
    }

    const columnCount = Math.max(...rows.map(row => row.length));
    const normalizedRows = rows.map(row => [...row, ...Array(Math.max(0, columnCount - row.length)).fill('')]);
    const header = normalizedRows[0];
    const separator = Array(columnCount).fill('---');
    const body = normalizedRows.slice(1);
    const markdownRows = [header, separator, ...body].map(row => '| ' + row.join(' | ') + ' |');

    return markdownRows.join('\\n');
  }

  function listToMarkdown(list, depth = 0) {
    const ordered = list.tagName === 'OL';
    const items = Array.from(list.children).filter(child => child.tagName === 'LI');

    return items.map((item, index) => {
      const itemClone = item.cloneNode(true);

      for (const nestedList of itemClone.querySelectorAll('ul, ol')) {
        nestedList.remove();
      }

      const marker = ordered ? (index + 1) + '.' : '-';
      const indent = '  '.repeat(depth);
      const text = cleanText(itemClone.innerText || itemClone.textContent || '').replace(/\\n/g, ' ');
      const nested = Array.from(item.children)
        .filter(child => ['UL', 'OL'].includes(child.tagName))
        .map(child => listToMarkdown(child, depth + 1))
        .filter(Boolean)
        .join('\\n');

      return nested ? indent + marker + ' ' + text + '\\n' + nested : indent + marker + ' ' + text;
    }).join('\\n');
  }

  function textWithCodeBlocks(element) {
    const sourcePreBlocks = element.matches('pre') ? [element] : Array.from(element.querySelectorAll('pre'));
    const sourceCodeBlocks = sourcePreBlocks.map(pre => getCodeBlockText(pre.querySelector('code') || pre));
    const sourceCodes = Array.from(element.querySelectorAll('code'));
    const clone = element.cloneNode(true);
    const codeBlocks = [];

    for (const removable of clone.querySelectorAll('button, svg, form, textarea, script, style, [data-chatgpt-ex-selection-control], [contenteditable="true"], [class~="sr-only"], [hidden], [aria-hidden="true"]')) {
      removable.remove();
    }

    for (const heading of clone.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')) {
      if (/^ChatGPT said:?$/i.test(heading.textContent?.trim() || '')) {
        heading.remove();
      }
    }

    for (const [index, code] of Array.from(clone.querySelectorAll('code')).entries()) {
      if (!code.closest('pre')) {
        const text = getCodeBlockText(sourceCodes[index] || code);

        if (text.includes('\\n')) {
          const language = code.className?.match(/language-([^\\s]+)/)?.[1] || '';
          const marker = '[[CHATGPT_EX_CODE_BLOCK_' + codeBlocks.length + ']]';
          codeBlocks.push(fencedCodeToMarkdown(text, language));
          code.replaceWith(document.createTextNode(marker));
        } else {
          code.replaceWith(document.createTextNode(inlineCodeToMarkdown(text)));
        }
      }
    }

    for (const link of clone.querySelectorAll('a[href]')) {
      link.replaceWith(document.createTextNode(linkToMarkdown(link)));
    }

    for (const table of clone.querySelectorAll('table')) {
      table.replaceWith(document.createTextNode('\\n' + tableToMarkdown(table) + '\\n'));
    }

    for (const list of Array.from(clone.querySelectorAll('ul, ol')).filter(node => !node.parentElement.closest('ul, ol'))) {
      list.replaceWith(document.createTextNode('\\n' + listToMarkdown(list) + '\\n'));
    }

    for (const heading of clone.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const level = Number(heading.tagName.slice(1));
      const text = cleanText(heading.innerText || heading.textContent || '');

      if (text) {
        heading.replaceWith(document.createTextNode('\\n' + '#'.repeat(level) + ' ' + text + '\\n'));
      }
    }

    for (const [index, pre] of Array.from(clone.querySelectorAll('pre')).entries()) {
      const code = pre.querySelector('code');
      const language = code?.className?.match(/language-([^\\s]+)/)?.[1] || '';
      const text = sourceCodeBlocks[index] || getCodeBlockText(code || pre);
      const marker = '[[CHATGPT_EX_CODE_BLOCK_' + codeBlocks.length + ']]';
      codeBlocks.push(fencedCodeToMarkdown(text, language));
      pre.replaceWith(document.createTextNode(marker));
    }

    for (const lineBreak of clone.querySelectorAll('br')) {
      lineBreak.replaceWith(document.createTextNode('\\n'));
    }

    for (const block of clone.querySelectorAll('p, li, blockquote, h1, h2, h3, h4, h5, h6')) {
      block.after(document.createTextNode('\\n\\n'));
    }

    for (const container of clone.querySelectorAll('div, section')) {
      container.after(document.createTextNode('\\n'));
    }

    const renderedText = cleanText(clone.textContent || '');
    return codeBlocks.reduce(
      (text, codeBlock, index) => text.replace('[[CHATGPT_EX_CODE_BLOCK_' + index + ']]', codeBlock),
      renderedText
    ).trim();
  }

  function findRenderedMessages(isRenderedNode) {
    const visibleMains = Array.from(document.querySelectorAll('main')).filter(isRenderedNode);
    const conversation = visibleMains.filter(node => node.querySelector('[data-user-message-bubble], [data-testid^="conversation-turn"], [data-turn-id], [data-message-author-role], .markdown')).at(-1) ||
      visibleMains.at(-1) || document;
    const turnNodes = Array.from(conversation.querySelectorAll('[data-testid^="conversation-turn"], [data-turn-id]')).filter(isRenderedNode);
    const turns = turnNodes.filter(node => !turnNodes.some(other => other !== node && other.contains(node)));
    const roleNodes = Array.from(conversation.querySelectorAll('[data-message-author-role], [data-turn-role]')).filter(isRenderedNode);
    const articles = Array.from(conversation.querySelectorAll('article'))
      .filter(node => isRenderedNode(node) && node.querySelector('.markdown, [data-message-id], [data-testid="user-message"], [data-testid="assistant-message"]'));
    const messageNodes = Array.from(conversation.querySelectorAll('[data-testid="user-message"], [data-testid="assistant-message"]')).filter(isRenderedNode);
    const groups = [turns, roleNodes, articles, messageNodes];

    const candidates = groups.map(nodes => nodes.map((node, index) => {
      const author = node.matches('[data-message-author-role], [data-turn-role], [data-testid="user-message"], [data-testid="assistant-message"]')
        ? node
        : node.querySelector('[data-message-author-role], [data-turn-role], [data-testid="user-message"], [data-testid="assistant-message"]');
      const role = author?.getAttribute('data-message-author-role') || author?.getAttribute('data-turn-role') ||
        (author?.getAttribute('data-testid') === 'user-message' ? 'user' : '') ||
        (author?.getAttribute('data-testid') === 'assistant-message' ? 'assistant' : '') ||
        (node.getAttribute('data-testid')?.startsWith('conversation-turn-') ? (index % 2 === 0 ? 'user' : 'assistant') : 'message');
      return { role, node };
    }));

    const bubbles = Array.from(conversation.querySelectorAll('[data-user-message-bubble]')).filter(isRenderedNode);

    if (bubbles.length > 0) {
      const assistantBlocks = Array.from(conversation.querySelectorAll('[data-testid="assistant-message"], .markdown, [class~="prose"]'))
        .filter(node => isRenderedNode(node) && !node.closest('form, [contenteditable="true"], nav, aside, [data-user-message-bubble]'));
      const blocks = [...bubbles.map(node => ({ role: 'user', node })),
        ...assistantBlocks.map(node => ({ role: 'assistant', node }))];

      for (const [index, bubble] of bubbles.entries()) {
        const nextBubble = bubbles[index + 1];
        const hasAssistant = assistantBlocks.some(node =>
          bubble.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING &&
          (!nextBubble || node.compareDocumentPosition(nextBubble) & Node.DOCUMENT_POSITION_FOLLOWING));

        if (hasAssistant) {
          continue;
        }

        for (let ancestor = bubble; ancestor && ancestor !== conversation; ancestor = ancestor.parentElement) {
          let sibling = ancestor.nextElementSibling;

          while (sibling && (!nextBubble || !sibling.contains(nextBubble))) {
            if (isRenderedNode(sibling) && !sibling.matches('form, nav, aside, header, footer') && textWithCodeBlocks(sibling)) {
              blocks.push({ role: 'assistant', node: sibling });
              break;
            }

            sibling = sibling.nextElementSibling;
          }

          if (blocks.some(block => block.role === 'assistant' &&
            bubble.compareDocumentPosition(block.node) & Node.DOCUMENT_POSITION_FOLLOWING &&
            (!nextBubble || block.node.compareDocumentPosition(nextBubble) & Node.DOCUMENT_POSITION_FOLLOWING))) {
            break;
          }
        }
      }

      candidates.push(blocks
        .filter(({ node }) => !blocks.some(other => other.node !== node && other.node.contains(node)))
        .sort((first, second) => first.node.compareDocumentPosition(second.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    }

    return candidates;
  }

  async function getCurrentChatTitle() {
    if (window.chatgptDesktop?.getWindowTitle) {
      const windowTitle = cleanText(await window.chatgptDesktop.getWindowTitle());

      if (windowTitle) {
        return windowTitle;
      }
    }

    return cleanText(document.title)
      .replace(/^ChatGPT\\s*[-|]\\s*/i, '')
      .replace(/\\s*[-|]\\s*ChatGPT$/i, '') || 'ChatGPT conversation';
  }

  function getRenderedMessageEntries() {
    const visibilityCache = new WeakMap();

    function isRenderedNode(node) {
      if (!node || node.nodeType !== Node.ELEMENT_NODE) {
        return true;
      }

      if (!node.isConnected) {
        return false;
      }

      if (visibilityCache.has(node)) {
        return visibilityCache.get(node);
      }

      const style = window.getComputedStyle(node);
      const visible = !node.hidden && !node.inert && node.getAttribute('aria-hidden') !== 'true' &&
        style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse' &&
        style.contentVisibility !== 'hidden' && isRenderedNode(node.parentElement);
      visibilityCache.set(node, visible);
      return visible;
    }

    const messageGroups = findRenderedMessages(isRenderedNode);
    const messages = messageGroups.map(group => group.map(({ role, node }) => {
      const contentNode = Array.from(node.querySelectorAll('.markdown, [class~="prose"], [data-user-message-bubble], [data-testid="user-message"], [data-testid="assistant-message"], [data-message-id]'))
        .find(candidate => isRenderedNode(candidate) && (candidate.innerText?.trim() || candidate.textContent?.trim())) || node;
      const text = textWithCodeBlocks(contentNode) || (contentNode !== node ? textWithCodeBlocks(node) : '');
      return {
        node,
        contentNode,
        role: role === 'assistant' ? 'Assistant' : role === 'user' ? 'User' : 'Message',
        text
      };
    }).filter(message => message.text)).reduce((best, group) => group.length > best.length ? group : best, []);

    if (messages.length === 0) {
      throw new Error('No rendered ChatGPT messages were found to export. ' +
        '(turns: ' + document.querySelectorAll('[data-testid^="conversation-turn"], [data-turn-id]').length +
        ', user bubbles: ' + document.querySelectorAll('[data-user-message-bubble]').length +
        ', assistant blocks: ' + document.querySelectorAll('.markdown, [class~="prose"], [data-testid="assistant-message"]').length + ').');
    }

    if (messages.every(message => message.role === 'User')) {
      throw new Error('Only user messages were found; the assistant replies could not be identified. ' +
        '(user bubbles: ' + document.querySelectorAll('[data-user-message-bubble]').length +
        ', assistant blocks: ' + document.querySelectorAll('.markdown, [class~="prose"], [data-testid="assistant-message"]').length + ').');
    }

    return messages;
  }

  let selectionActive = false;
  let selectionEditing = false;
  let selectionRoute = window.location.pathname;
  const selectedMessages = new Set();
  const nodeKeys = new WeakMap();
  let nextNodeKey = 0;
  let selectionMessageKeys = new Set();
  let selectionDoneButton;
  const selectionControls = new Map();
  const selectionCheckboxes = new WeakMap();
  const selectionPanel = document.createElement('div');
  selectionPanel.style.cssText = 'position:fixed;bottom:36px;right:88px;background:#111827;color:white;padding:12px;border-radius:8px;font:13px system-ui;display:none;max-width:320px;z-index:2147483647';
  const selectionCount = document.createElement('div');
  selectionCount.setAttribute('role', 'status');
  selectionCount.setAttribute('aria-live', 'polite');
  selectionPanel.appendChild(selectionCount);

  function messageKey(message) {
    const owner = message.node.closest('[data-turn-id], [data-message-id]');
    const id = owner?.getAttribute('data-message-id') || owner?.getAttribute('data-turn-id') ||
      message.node.querySelector('[data-message-id]')?.getAttribute('data-message-id');
    if (id) return message.role + ':' + id;
    if (!nodeKeys.has(message.node)) nodeKeys.set(message.node, 'node:' + nextNodeKey++);
    return nodeKeys.get(message.node);
  }

  function resetSelection() {
    selectionActive = false;
    selectionEditing = false;
    selectedMessages.clear();
    selectionMessageKeys.clear();
    selectionControls.forEach(control => control.remove());
    selectionControls.clear();
    selectionPanel.style.display = 'none';
  }

  function reconcileSelection() {
    if (selectionRoute !== window.location.pathname) {
      selectionRoute = window.location.pathname;
      resetSelection();
    }
    if (!selectionActive) return [];
    let entries;
    try { entries = getRenderedMessageEntries(); } catch { entries = []; }
    const keys = new Set(entries.map(messageKey));
    if (keys.size && selectionMessageKeys.size && !Array.from(keys).some(key => selectionMessageKeys.has(key))) {
      resetSelection();
      return entries;
    }
    selectionMessageKeys = keys;
    // Drop stale selection when a chat section is replaced, even without a route change.
    for (const key of selectedMessages) if (!keys.has(key)) selectedMessages.delete(key);
    selectionCount.textContent = 'Selected: ' + entries.filter(message => selectedMessages.has(messageKey(message))).length +
      ' messages — exports use this selection';
    selectionPanel.style.display = 'block';
    if (selectionDoneButton) selectionDoneButton.textContent = selectionEditing ? 'Done' : 'Edit Selection';
    for (const [key, control] of selectionControls) {
      if (!keys.has(key) || !selectionEditing) {
        control.remove();
        selectionControls.delete(key);
      }
    }
    if (!selectionEditing) return entries;
    entries.forEach((message, index) => {
      const key = messageKey(message);
      const anchor = message.contentNode;
      let control = selectionControls.get(key);
      if (control && control.parentElement !== anchor) {
        control.remove();
        selectionControls.delete(key);
        control = null;
      }
      if (!control) {
        for (const staleControl of message.node.querySelectorAll('[data-chatgpt-ex-selection-control]')) {
          staleControl.remove();
        }
        control = document.createElement('div');
        control.setAttribute('data-chatgpt-ex-selection-control', '');
        control.style.cssText = 'display:block;position:static;margin:0 0 8px;flex-basis:100%;width:100%;box-sizing:border-box;clear:both;text-align:' +
          (message.role === 'User' ? 'right' : 'left') + ';color-scheme:light dark;';
        const controlShadow = control.attachShadow({ mode: 'closed' });
        const controlStyle = document.createElement('style');
        controlStyle.textContent = 'label { display:inline-flex;align-items:center;gap:6px;padding:4px 8px;border:1px solid #94a3b8;border-radius:6px;font:12px/1.4 system-ui;color:inherit;cursor:pointer; } input { margin:0;accent-color:#2563eb;cursor:pointer; } label:has(input:checked) { border-color:#2563eb;background:rgba(37,99,235,.12); } label:focus-within { outline:2px solid #2563eb;outline-offset:2px; }';
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.setAttribute('aria-label', 'Select ' + message.role + ' message ' + (index + 1));
        label.append(checkbox, document.createTextNode('Select ' + message.role));
        controlShadow.append(controlStyle, label);
        selectionCheckboxes.set(control, checkbox);
        checkbox.addEventListener('change', () => {
          const current = getRenderedMessageEntries();
          const position = current.findIndex(entry => messageKey(entry) === key);
          if (checkbox.checked) {
            selectedMessages.add(key);
            if (current[position]?.role === 'User' && current[position + 1]?.role === 'Assistant') {
              selectedMessages.add(messageKey(current[position + 1]));
            }
          } else {
            selectedMessages.delete(key);
          }
          reconcileSelection();
        });
        selectionControls.set(key, control);
        anchor.prepend(control);
      }
      const checkbox = selectionCheckboxes.get(control);
      checkbox.checked = selectedMessages.has(key);
      checkbox.setAttribute('aria-label', 'Select ' + message.role + ' message ' + (index + 1));
    });
    return entries;
  }

  for (const [label, action] of [
    ['Select All', () => getRenderedMessageEntries().forEach(message => selectedMessages.add(messageKey(message)))],
    ['Clear', () => selectedMessages.clear()],
    ['Done', () => { selectionEditing = !selectionEditing; }],
    ['Cancel', resetSelection]
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (label === 'Done') selectionDoneButton = button;
    button.style.cssText = 'width:auto;height:auto;padding:6px;margin:4px 4px 0 0;font:12px system-ui';
    button.addEventListener('click', () => {
      try { action(); reconcileSelection(); } catch (error) { showToast(error.message); }
    });
    selectionPanel.appendChild(button);
  }

  const selectionTimer = window.setInterval(() => {
    if (!host.isConnected) {
      resetSelection();
      window.clearInterval(selectionTimer);
      return;
    }
    reconcileSelection();
  }, 500);

  async function getConversationExport() {
    reconcileSelection();
    const entries = getRenderedMessageEntries();
    const messages = entries.filter(message => !selectionActive || selectedMessages.has(messageKey(message)))
      .map(({ role, text }) => ({ role, text }));
    if (!messages.length) throw new Error('Select at least one message to export.');
    const title = await getCurrentChatTitle();
    const exportedAt = formatLocalTimestamp(new Date());

    return { title, exportedAt, messages };
  }

  async function buildMarkdown(options = {}, conversation = null) {
    const { title, exportedAt, messages } = conversation || await getConversationExport();
    const includeTimestamp = options.includeTimestamp !== false;
    const includeRoleHeadings = options.includeRoleHeadings !== false;
    const header = ['# ' + title];
    const sections = messages.map(message => includeRoleHeadings ? '## ' + message.role + '\\n\\n' + message.text : message.text);

    if (includeTimestamp) {
      header.push('Exported: ' + exportedAt);
    }

    return header.join('\\n\\n') + '\\n\\n' + sections.join('\\n\\n---\\n\\n') + '\\n';
  }

  const refreshButton = createButton('Refresh', 'Refresh ChatGPT', iconSvgs.reload);
  refreshButton.addEventListener('click', () => {
    window.location.reload();
  });

  const exportButton = createButton('Export Markdown', 'Export visible chat to Markdown', iconSvgs.markdown);
  exportButton.addEventListener('click', async () => {
    try {
      exportButton.disabled = true;

      if (!window.chatgptDesktop?.saveMarkdown) {
        throw new Error('Markdown export is not available in this window.');
      }

      const exportPreferences = window.chatgptDesktop.getExportPreferences
        ? await window.chatgptDesktop.getExportPreferences()
        : {};

      const result = await window.chatgptDesktop.saveMarkdown(await buildMarkdown(exportPreferences));

      if (!result?.canceled) {
        showToast('Markdown export saved.');
      }
    } catch (error) {
      window.alert(error.message || 'Failed to export Markdown.');
    } finally {
      exportButton.disabled = false;
    }
  });

  const pdfButton = createButton('Export PDF', 'Export visible chat to PDF', iconSvgs.pdf);
  pdfButton.addEventListener('click', async () => {
    try {
      pdfButton.disabled = true;

      if (!window.chatgptDesktop?.savePdf) {
        throw new Error('PDF export is not available in this window.');
      }

      const result = await window.chatgptDesktop.savePdf(await getConversationExport());

      if (!result?.canceled) {
        showToast('PDF export saved.');
      }
    } catch (error) {
      window.alert(error.message || 'Failed to export PDF.');
    } finally {
      pdfButton.disabled = false;
    }
  });

  const htmlButton = createButton('Export HTML', 'Export visible chat to HTML', iconSvgs.html);
  htmlButton.addEventListener('click', async () => {
    try {
      htmlButton.disabled = true;

      if (!window.chatgptDesktop?.saveHtml) {
        throw new Error('HTML export is not available in this window.');
      }

      const result = await window.chatgptDesktop.saveHtml(await getConversationExport());

      if (!result?.canceled) {
        showToast('HTML export saved.');
      }
    } catch (error) {
      window.alert(error.message || 'Failed to export HTML.');
    } finally {
      htmlButton.disabled = false;
    }
  });

  const printButton = createButton('Print', 'Print visible chat', iconSvgs.print);
  printButton.addEventListener('click', async () => {
    try {
      printButton.disabled = true;

      if (!window.chatgptDesktop?.printConversation) {
        throw new Error('Print is not available in this window.');
      }

      const result = await window.chatgptDesktop.printConversation(await getConversationExport());

      if (!result?.canceled) {
        showToast('Print job sent.');
      }
    } catch (error) {
      window.alert(error.message || 'Failed to print conversation.');
    } finally {
      printButton.disabled = false;
    }
  });

  const actions = document.createElement('div');
  actions.className = 'actions';
  const joplinButton = createButton('Send to Joplin', 'Send visible chat to Joplin', iconSvgs.joplin);
  let joplinConfigured = false;
  let joplinBusy = false;

  function updateJoplinButton(configured) {
    joplinConfigured = configured === true;
    joplinButton.disabled = !joplinConfigured || joplinBusy;
    joplinButton.style.cursor = joplinBusy ? 'progress' : joplinConfigured ? 'pointer' : 'not-allowed';
  }

  updateJoplinButton(false);
  window.chatgptDesktop?.getJoplinConfigured?.().then(updateJoplinButton).catch(() => updateJoplinButton(false));
  window.addEventListener('chatgpt-ex-joplin-state', event => updateJoplinButton(event.detail));
  joplinButton.addEventListener('click', async () => {
    if (!joplinConfigured || joplinBusy) return;
    joplinBusy = true;
    updateJoplinButton(joplinConfigured);
    try {
      const conversation = await getConversationExport();
      const preferences = await window.chatgptDesktop.getExportPreferences();
      await window.chatgptDesktop.sendToJoplin({
        title: conversation.title,
        markdown: await buildMarkdown(preferences, conversation)
      });
      showToast('New note created in Joplin.');
    } catch (error) {
      window.alert(error.message || 'Failed to send to Joplin.');
    } finally {
      joplinBusy = false;
      updateJoplinButton(joplinConfigured);
    }
  });
  actions.append(refreshButton, printButton, joplinButton, exportButton, htmlButton, pdfButton);

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');

  const actionButtons = {
    refresh: refreshButton,
    print: printButton,
    joplin: joplinButton,
    markdown: exportButton,
    html: htmlButton,
    pdf: pdfButton
  };

  window.addEventListener('chatgpt-ex-action', event => {
    if (!host.isConnected) return;
    if (event.detail === 'select-messages') {
      selectionRoute = window.location.pathname;
      selectionActive = true;
      selectionEditing = true;
      reconcileSelection();
      return;
    }
    actionButtons[event.detail]?.click();
  });

  shadow.append(style, toast, actions, selectionPanel);
  document.documentElement.appendChild(host);
})();
`;

function getActionButtonsScript() {
  return ACTION_BUTTONS_SCRIPT
    .replace("'__MARKDOWN_ICON__'", JSON.stringify(ACTION_BUTTON_ICONS.markdown))
    .replace("'__HTML_ICON__'", JSON.stringify(ACTION_BUTTON_ICONS.html))
    .replace("'__PDF_ICON__'", JSON.stringify(ACTION_BUTTON_ICONS.pdf))
    .replace("'__PRINT_ICON__'", JSON.stringify(ACTION_BUTTON_ICONS.print))
    .replace("'__JOPLIN_ICON__'", JSON.stringify(ACTION_BUTTON_ICONS.joplin))
    .replace("'__RELOAD_ICON__'", JSON.stringify(ACTION_BUTTON_ICONS.reload));
}

function injectActionButtons(win) {
  win.webContents.executeJavaScript(getActionButtonsScript()).catch(() => {
    // The page can briefly reject injection while navigating; the next load retries it.
  });
}

function getSettingsPath() {
  return join(app.getPath('userData'), 'settings.json');
}

function normalizeExportPreferences(value = {}) {
  return {
    directory: typeof value.directory === 'string' ? value.directory : DEFAULT_SETTINGS.exportPreferences.directory,
    includeTimestamp: typeof value.includeTimestamp === 'boolean' ? value.includeTimestamp : DEFAULT_SETTINGS.exportPreferences.includeTimestamp,
    includeRoleHeadings: typeof value.includeRoleHeadings === 'boolean' ? value.includeRoleHeadings : DEFAULT_SETTINGS.exportPreferences.includeRoleHeadings,
    pageSize: PDF_PAGE_SIZES.includes(value.pageSize) ? value.pageSize : DEFAULT_SETTINGS.exportPreferences.pageSize,
    saveWithoutDialog: typeof value.saveWithoutDialog === 'boolean' ? value.saveWithoutDialog : DEFAULT_SETTINGS.exportPreferences.saveWithoutDialog
  };
}

function normalizeWindowBounds(value) {
  if (!value || !Number.isInteger(value.x) || !Number.isInteger(value.y) ||
    !Number.isInteger(value.width) || !Number.isInteger(value.height) ||
    value.width < MIN_WINDOW_SIZE.width || value.height < MIN_WINDOW_SIZE.height) {
    return null;
  }

  return {
    x: value.x,
    y: value.y,
    width: value.width,
    height: value.height
  };
}

function isWindowBoundsVisible(bounds) {
  return screen.getAllDisplays().some(display => {
    const area = display.workArea;
    return bounds.x < area.x + area.width && bounds.x + bounds.width > area.x &&
      bounds.y < area.y + area.height && bounds.y + bounds.height > area.y;
  });
}

function getStoredWindowBounds() {
  const bounds = settings.rememberWindowState ? normalizeWindowBounds(settings.windowBounds) : null;
  return bounds && isWindowBoundsVisible(bounds) ? bounds : null;
}

function isAllowedInAppUrl(url) {
  try {
    const destination = new URL(url);
    return destination.protocol === 'https:' &&
      ALLOWED_IN_APP_HOSTS.includes(destination.hostname);
  } catch {
    return false;
  }
}

function getCurrentWindowBounds(win) {
  if (!win || win.isDestroyed() || win.isMinimized()) {
    return null;
  }

  return normalizeWindowBounds(win.isMaximized() ? win.getNormalBounds() : win.getBounds());
}

function persistWindowBounds(win) {
  if (!settings.rememberWindowState) {
    return;
  }

  const bounds = getCurrentWindowBounds(win);

  if (!bounds) {
    return;
  }

  settings = { ...settings, windowBounds: bounds };
  saveSettings().catch(() => {});
}

function scheduleWindowBoundsSave(win) {
  if (!settings.rememberWindowState) {
    return;
  }

  if (windowBoundsSaveTimer) {
    clearTimeout(windowBoundsSaveTimer);
  }

  windowBoundsSaveTimer = setTimeout(() => {
    windowBoundsSaveTimer = null;
    persistWindowBounds(win);
  }, 300);
}

async function loadSettings() {
  try {
    const rawSettings = await readFile(getSettingsPath(), 'utf8');
    const parsedSettings = JSON.parse(rawSettings);

    settings = {
      ...DEFAULT_SETTINGS,
      closeToTray: typeof parsedSettings.closeToTray === 'boolean' ? parsedSettings.closeToTray : DEFAULT_SETTINGS.closeToTray,
      startMinimized: typeof parsedSettings.startMinimized === 'boolean' ? parsedSettings.startMinimized : DEFAULT_SETTINGS.startMinimized,
      alwaysOnTop: typeof parsedSettings.alwaysOnTop === 'boolean' ? parsedSettings.alwaysOnTop : DEFAULT_SETTINGS.alwaysOnTop,
      compatibilityMode: typeof parsedSettings.compatibilityMode === 'boolean' ? parsedSettings.compatibilityMode : DEFAULT_SETTINGS.compatibilityMode,
      voiceAccess: typeof parsedSettings.voiceAccess === 'boolean' ? parsedSettings.voiceAccess : DEFAULT_SETTINGS.voiceAccess,
      rememberWindowState: typeof parsedSettings.rememberWindowState === 'boolean' ? parsedSettings.rememberWindowState : DEFAULT_SETTINGS.rememberWindowState,
      windowBounds: normalizeWindowBounds(parsedSettings.windowBounds),
      joplin: { ...normalizeJoplinSettings(parsedSettings.joplin), token: '' },
      exportPreferences: normalizeExportPreferences(parsedSettings.exportPreferences)
    };
    try {
      settings.joplin.token = joplinTokenStore.read(parsedSettings.joplin);
    } catch (error) {
      joplinTokenError = error.message;
    }
    if (typeof parsedSettings.joplin?.token === 'string') {
      // Remove the legacy plaintext field, including when encryption is unavailable.
      try {
        await saveSettings();
      } catch (error) {
        settings.joplin.token = '';
        joplinTokenError = error.message;
        try { await saveSettings(); }
        catch { joplinTokenError += ' The old settings file could not be rewritten; remove its plaintext token manually.'; }
      }
    }
  } catch (error) {
    settings = { ...DEFAULT_SETTINGS };
  }
}

async function saveSettings() {
  const storedJoplin = joplinTokenStore.serialize(settings.joplin);
  await mkdir(app.getPath('userData'), { recursive: true });
  await writeFile(getSettingsPath(), `${JSON.stringify({ ...settings, joplin: storedJoplin }, null, 2)}\n`, 'utf8');
  joplinTokenStore.commit(storedJoplin);
}

async function updateSetting(key, value) {
  const windowBounds = key === 'rememberWindowState'
    ? (value ? getCurrentWindowBounds(mainWindow) : null)
    : settings.windowBounds;
  settings = { ...settings, [key]: value, windowBounds };

  if (key === 'alwaysOnTop' && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(value);
  }

  if (key === 'compatibilityMode' && mainWindow && !mainWindow.isDestroyed()) {
    applyCompatibilityUserAgent(mainWindow);
    mainWindow.loadURL('https://chatgpt.com');
  }

  try {
    await saveSettings();
  } catch (error) {
    await dialog.showMessageBox(getDialogParent(), {
      type: 'error',
      title: 'Settings Not Saved',
      message: 'Failed to save settings.',
      detail: error.message || String(error),
      buttons: ['OK']
    });
  }

  updateTrayMenu();
  updateApplicationMenu();
}

function applyCompatibilityUserAgent(win) {
  if (!defaultUserAgent) {
    defaultUserAgent = win.webContents.getUserAgent();
  }

  win.webContents.setUserAgent(settings.compatibilityMode ? getCompatibilityUserAgent() : defaultUserAgent);
}

function getCompatibilityUserAgent() {
  const platform = process.platform === 'linux'
    ? 'X11; Linux x86_64'
    : 'Windows NT 10.0; Win64; x64';

  return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
}

function isChatGptOrigin(origin) {
  try {
    const { protocol, hostname } = new URL(origin);
    return protocol === 'https:' && (hostname === 'chatgpt.com' || hostname.endsWith('.chatgpt.com'));
  } catch (error) {
    return false;
  }
}

function getPermissionOrigin(fallbackOrigin, details = {}) {
  return details.requestingUrl || details.securityOrigin || details.origin || fallbackOrigin || '';
}

function isAudioInputPermissionRequest(permission, details = {}) {
  if (permission === 'microphone') {
    return true;
  }

  if (permission !== 'media') {
    return false;
  }

  const mediaTypes = Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
  return mediaTypes.includes('audio') && !mediaTypes.includes('video');
}

function isAudioOutputPermissionRequest(permission, details = {}) {
  if (permission === 'speaker-selection') {
    return true;
  }

  const mediaTypes = Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
  return mediaTypes.includes('audioOutput') || details.deviceType === 'audiooutput' || details.deviceType === 'speaker';
}

function isClipboardWritePermission(permission) {
  return permission === 'clipboard-sanitized-write';
}

function configurePermissionHandlers(targetSession) {
  targetSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    const origin = getPermissionOrigin(requestingOrigin, details);

    if (!isChatGptOrigin(origin)) {
      return false;
    }

    if (isAudioOutputPermissionRequest(permission, details)) {
      return true;
    }

    if (isClipboardWritePermission(permission)) {
      return true;
    }

    if (isAudioInputPermissionRequest(permission, details)) {
      return settings.voiceAccess;
    }

    return false;
  });

  targetSession.setPermissionRequestHandler((_webContents, permission, callback, details = {}) => {
    const origin = getPermissionOrigin('', details);

    if (!isChatGptOrigin(origin)) {
      callback(false);
      return;
    }

    if (isAudioOutputPermissionRequest(permission, details)) {
      callback(true);
      return;
    }

    if (isClipboardWritePermission(permission)) {
      callback(true);
      return;
    }

    if (isAudioInputPermissionRequest(permission, details)) {
      callback(settings.voiceAccess);
      return;
    }

    callback(false);
  });

  if (typeof targetSession.setDevicePermissionHandler === 'function') {
    targetSession.setDevicePermissionHandler(details => {
      if (!isChatGptOrigin(getPermissionOrigin('', details))) {
        return false;
      }

      if (details.deviceType === 'audiooutput' || details.deviceType === 'speaker') {
        return true;
      }

      return settings.voiceAccess && (details.deviceType === 'media' || details.deviceType === 'audioinput');
    });
  }
}

async function updateExportPreference(key, value) {
  await updateSetting('exportPreferences', {
    ...settings.exportPreferences,
    [key]: value
  });
}

function getTrayIcon() {
  const iconName = process.platform === 'win32' ? 'icon.ico' : '32x32.png';
  const icon = nativeImage.createFromPath(join(__dirname, 'build', 'icons', iconName));

  if (process.platform === 'darwin') {
    icon.setTemplateImage(true);
  }

  return icon;
}

function showMainWindow() {
  if (!mainWindow) {
    createWindow({ show: true });
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.show();
  mainWindow.focus();
}

function toggleDevTools() {
  showMainWindow();

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.webContents.isDevToolsOpened()) {
      mainWindow.webContents.closeDevTools();
      return;
    }

    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

function triggerChatGptAction(action) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.webContents.executeJavaScript(
    `window.dispatchEvent(new CustomEvent('chatgpt-ex-action', { detail: ${JSON.stringify(action)} }));`
  ).catch(() => {});
}

function canNavigateHistory(direction) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  const history = mainWindow.webContents.navigationHistory;
  return direction === 'back' ? history.canGoBack() : history.canGoForward();
}

function navigateHistory(direction) {
  if (!canNavigateHistory(direction)) {
    return;
  }

  const history = mainWindow.webContents.navigationHistory;

  if (direction === 'back') {
    history.goBack();
  } else {
    history.goForward();
  }

  updateApplicationMenu();
}

function showAboutDialog() {
  dialog.showMessageBox(getDialogParent(), {
    type: 'info',
    title: 'About ChatGPT-EX',
    message: 'ChatGPT-EX',
    detail: `Extended ChatGPT Desktop Client Wrapper\nVersion ${app.getVersion()}\nElectron ${process.versions.electron}`,
    buttons: ['OK']
  });
}

function getDialogParent() {
  return mainWindow && mainWindow.isVisible() ? mainWindow : undefined;
}

function padDatePart(value) {
  return String(value).padStart(2, '0');
}

function getLocalTimestampForFilename() {
  const date = new Date();
  return date.getFullYear() + '-' +
    padDatePart(date.getMonth() + 1) + '-' +
    padDatePart(date.getDate()) + 'T' +
    padDatePart(date.getHours()) + '-' +
    padDatePart(date.getMinutes()) + '-' +
    padDatePart(date.getSeconds());
}

async function clearBrowsingData() {
  const { response } = await dialog.showMessageBox(getDialogParent(), {
    type: 'warning',
    title: 'Clear Browsing Data',
    message: 'Clear ChatGPT-EX browsing data?',
    detail: 'This clears cookies, cache, local storage, IndexedDB, and service worker data. You may need to sign in again.',
    buttons: ['Cancel', 'Clear Browsing Data'],
    cancelId: 0,
    defaultId: 0
  });

  if (response !== 1) {
    return;
  }

  const targetSession = mainWindow ? mainWindow.webContents.session : session.defaultSession;
  await targetSession.clearStorageData({
    storages: [
      'cookies',
      'filesystem',
      'indexdb',
      'localstorage',
      'shadercache',
      'websql',
      'serviceworkers',
      'cachestorage'
    ]
  });
  await targetSession.clearCache();

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.reloadIgnoringCache();
  }

  await dialog.showMessageBox(getDialogParent(), {
    type: 'info',
    title: 'Browsing Data Cleared',
    message: 'ChatGPT-EX browsing data has been cleared.',
    buttons: ['OK']
  });
}

function getExportDirectory() {
  return settings.exportPreferences.directory || app.getPath('documents');
}

function getExportFilename(extension) {
  return `chatgpt-export-${getLocalTimestampForFilename()}.${extension}`;
}

function getMarkdownExportPath() {
  return join(getExportDirectory(), getExportFilename('md'));
}

function getHtmlExportPath() {
  return join(getExportDirectory(), getExportFilename('html'));
}

function getPdfExportPath() {
  return join(getExportDirectory(), getExportFilename('pdf'));
}

async function chooseExportDirectory() {
  const { canceled, filePaths } = await dialog.showOpenDialog(getDialogParent(), {
    title: 'Choose Default Export Folder',
    defaultPath: getExportDirectory(),
    properties: ['openDirectory', 'createDirectory']
  });

  if (canceled || !filePaths[0]) {
    return;
  }

  await updateExportPreference('directory', filePaths[0]);
}

function getDisplayExportDirectory() {
  return settings.exportPreferences.directory || 'Documents';
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function splitMarkdownTableRow(row) {
  const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let current = '';
  let escaped = false;

  for (const character of trimmed) {
    if (escaped) {
      current += character;
      escaped = false;
      continue;
    }

    if (character === '\\') {
      escaped = true;
      continue;
    }

    if (character === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }

    current += character;
  }

  cells.push(current.trim());
  return cells;
}

function isMarkdownTableSeparator(line) {
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim());
}

function renderInlineMarkdown(text) {
  return escapeHtml(text)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function getValidatedConversation(conversation) {
  if (!conversation || typeof conversation !== 'object') {
    throw new Error('No conversation content was provided.');
  }

  const messages = Array.isArray(conversation.messages)
    ? conversation.messages
        .map(message => ({
          role: typeof message.role === 'string' && message.role.trim() ? message.role.trim() : 'Message',
          text: typeof message.text === 'string' ? message.text.trim() : ''
        }))
        .filter(message => message.text)
    : [];

  if (messages.length === 0) {
    throw new Error('No conversation messages were provided.');
  }

  return {
    title: typeof conversation.title === 'string' && conversation.title.trim() ? conversation.title.trim() : 'ChatGPT conversation',
    exportedAt: typeof conversation.exportedAt === 'string' && conversation.exportedAt.trim() ? conversation.exportedAt.trim() : new Date().toISOString(),
    messages
  };
}

function renderPdfTable(lines, startIndex) {
  const header = splitMarkdownTableRow(lines[startIndex]);
  const rows = [];
  let index = startIndex + 2;

  while (index < lines.length && /^\s*\|/.test(lines[index])) {
    rows.push(splitMarkdownTableRow(lines[index]));
    index += 1;
  }

  const headerHtml = header.map(cell => `<th>${renderInlineMarkdown(cell).replace(/&lt;br&gt;/g, '<br>')}</th>`).join('');
  const bodyHtml = rows.map(row => '<tr>' + row.map(cell => `<td>${renderInlineMarkdown(cell).replace(/&lt;br&gt;/g, '<br>')}</td>`).join('') + '</tr>').join('\n');

  return {
    html: `<table><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`,
    nextIndex: index
  };
}

function getMarkdownListItem(line) {
  const unordered = /^(\s*)[-*+]\s+(.+)$/.exec(line);

  if (unordered) {
    return {
      ordered: false,
      indent: unordered[1].length,
      text: unordered[2]
    };
  }

  const ordered = /^(\s*)\d+[.)]\s+(.+)$/.exec(line);

  if (ordered) {
    return {
      ordered: true,
      indent: ordered[1].length,
      text: ordered[2]
    };
  }

  return null;
}

function renderPdfList(lines, startIndex) {
  const firstItem = getMarkdownListItem(lines[startIndex]);
  const tag = firstItem.ordered ? 'ol' : 'ul';
  const items = [];
  let index = startIndex;

  while (index < lines.length) {
    const item = getMarkdownListItem(lines[index]);

    if (!item || item.ordered !== firstItem.ordered) {
      break;
    }

    const nestingLevel = Math.floor(item.indent / 2);
    const style = nestingLevel > 0 ? ` style="margin-left: ${nestingLevel * 18}px"` : '';
    items.push(`<li${style}>${renderInlineMarkdown(item.text)}</li>`);
    index += 1;
  }

  return {
    html: `<${tag}>${items.join('\n')}</${tag}>`,
    nextIndex: index
  };
}

function renderPdfText(text) {
  const lines = text.split('\n');
  const blocks = [];
  let paragraph = [];

  function flushParagraph() {
    if (paragraph.length === 0) {
      return;
    }

    blocks.push(`<p>${renderInlineMarkdown(paragraph.join('\n')).replace(/\n/g, '<br>')}</p>`);
    paragraph = [];
  }

  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    const heading = /^(#{1,6})\s+(.+)$/.exec(line.trim());

    if (heading) {
      flushParagraph();
      const level = Math.min(6, heading[1].length + 2);
      blocks.push(`<h${level} class="content-heading">${renderInlineMarkdown(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^\s*\|/.test(line) && index + 1 < lines.length && isMarkdownTableSeparator(lines[index + 1])) {
      flushParagraph();
      const table = renderPdfTable(lines, index);
      blocks.push(table.html);
      index = table.nextIndex;
      continue;
    }

    if (getMarkdownListItem(line)) {
      flushParagraph();
      const list = renderPdfList(lines, index);
      blocks.push(list.html);
      index = list.nextIndex;
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      index += 1;
      continue;
    }

    paragraph.push(line);
    index += 1;
  }

  flushParagraph();
  return blocks.join('\n');
}

function renderPdfMessage(message) {
  const parts = [];
  const codeFencePattern = /(^|\n)(`{3,})([^\n`]*)\n([\s\S]*?)\n\2(?=\n|$)/g;
  let lastIndex = 0;
  let match;

  while ((match = codeFencePattern.exec(message.text)) !== null) {
    const textBeforeCode = message.text.slice(lastIndex, match.index).trim();

    if (textBeforeCode) {
      parts.push(renderPdfText(textBeforeCode));
    }

    const language = match[3].trim();
    const code = match[4].replace(/^\n+|\n+$/g, '');
    parts.push(`
      <div class="code-block">
        ${language ? `<div class="code-language">${escapeHtml(language)}</div>` : ''}
        <pre><code>${escapeHtml(code)}</code></pre>
      </div>
    `);
    lastIndex = codeFencePattern.lastIndex;
  }

  const remainingText = message.text.slice(lastIndex).trim();

  if (remainingText) {
    parts.push(renderPdfText(remainingText));
  }

  return parts.join('\n');
}

function buildPdfHtml(conversation, options = {}) {
  const includeTimestamp = options.includeTimestamp !== false;
  const includeRoleHeadings = options.includeRoleHeadings !== false;
  const sections = conversation.messages.map(message => `
    <section class="message">
      ${includeRoleHeadings ? `<h2>${escapeHtml(message.role)}</h2>` : ''}
      ${renderPdfMessage(message)}
    </section>
  `).join('\n');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(conversation.title)}</title>
  <style>
    body {
      color: #111827;
      font-family: Arial, sans-serif;
      font-size: 13px;
      line-height: 1.5;
      margin: 24px 30px;
    }
    h1 {
      font-size: 24px;
      margin: 0 0 8px;
    }
    .meta {
      color: #6b7280;
      margin: 0 0 16px;
    }
    .message {
      border-top: 1px solid #e5e7eb;
      margin: 0;
      padding: 12px 0 0;
    }
    h2 {
      font-size: 15px;
      margin: 0 0 8px;
    }
    p {
      margin: 0 0 10px;
      white-space: normal;
    }
    ul,
    ol {
      margin: 0 0 12px 22px;
      padding: 0;
    }
    li {
      margin: 0 0 6px;
      padding-left: 2px;
    }
    a {
      color: #1d4ed8;
      text-decoration: underline;
      overflow-wrap: anywhere;
    }
    .content-heading {
      color: #111827;
      margin: 18px 0 8px;
      page-break-after: avoid;
    }
    h3.content-heading {
      font-size: 18px;
    }
    h4.content-heading {
      font-size: 16px;
    }
    h5.content-heading,
    h6.content-heading {
      font-size: 14px;
    }
    .inline-code {
      background: #f3f4f6;
      border-radius: 4px;
      color: #111827;
      font-family: Consolas, 'Courier New', monospace;
      font-size: 12px;
      padding: 1px 4px;
    }
    table {
      border-collapse: collapse;
      margin: 0 0 18px;
      page-break-inside: avoid;
      width: 100%;
    }
    th,
    td {
      border: 1px solid #d1d5db;
      padding: 7px 8px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #f3f4f6;
      font-weight: 700;
    }
    tr:nth-child(even) td {
      background: #fafafa;
    }
    .code-block {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      color: #0f172a;
      margin: 0 0 18px;
      overflow: hidden;
      page-break-inside: avoid;
    }
    .code-language {
      background: #e2e8f0;
      border-bottom: 1px solid #cbd5e1;
      color: #334155;
      font-family: Consolas, 'Courier New', monospace;
      font-size: 11px;
      padding: 6px 10px;
    }
    .code-block pre {
      font-family: Arial, sans-serif;
      margin: 0;
      padding: 12px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .code-block code {
      font-family: Consolas, 'Courier New', monospace;
      font-size: 12px;
      white-space: pre-wrap;
      word-break: break-word;
    }
  </style>
</head>
<body>
  <h1>${escapeHtml(conversation.title)}</h1>
  ${includeTimestamp ? `<p class="meta">Exported: ${escapeHtml(conversation.exportedAt)}</p>` : ''}
  ${sections}
</body>
</html>`;
}

async function saveExportFile(filePath, content, encoding) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, content, encoding);
}

async function getMarkdownSavePath() {
  const defaultPath = getMarkdownExportPath();

  if (settings.exportPreferences.saveWithoutDialog) {
    return { canceled: false, filePath: defaultPath };
  }

  return dialog.showSaveDialog(getDialogParent(), {
    title: 'Export ChatGPT Conversation',
    defaultPath,
    filters: [
      { name: 'Markdown', extensions: ['md'] },
      { name: 'Text Files', extensions: ['txt'] }
    ]
  });
}

async function getHtmlSavePath() {
  const defaultPath = getHtmlExportPath();

  if (settings.exportPreferences.saveWithoutDialog) {
    return { canceled: false, filePath: defaultPath };
  }

  return dialog.showSaveDialog(getDialogParent(), {
    title: 'Export ChatGPT Conversation as HTML',
    defaultPath,
    filters: [
      { name: 'HTML', extensions: ['html', 'htm'] }
    ]
  });
}

async function getPdfSavePath() {
  const defaultPath = getPdfExportPath();

  if (settings.exportPreferences.saveWithoutDialog) {
    return { canceled: false, filePath: defaultPath };
  }

  return dialog.showSaveDialog(getDialogParent(), {
    title: 'Export ChatGPT Conversation as PDF',
    defaultPath,
    filters: [
      { name: 'PDF', extensions: ['pdf'] }
    ]
  });
}

ipcMain.handle('get-export-preferences', () => settings.exportPreferences);
ipcMain.handle('get-joplin-configured', () => isJoplinConfigured());

function showJoplinSettings() {
  if (joplinSettingsWindow && !joplinSettingsWindow.isDestroyed()) {
    joplinSettingsWindow.focus();
    return;
  }
  joplinSettingsWindow = new BrowserWindow({
    width: 540, height: 640, parent: mainWindow, autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, 'joplin-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  joplinSettingsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  joplinSettingsWindow.webContents.on('will-navigate', event => event.preventDefault());
  joplinSettingsWindow.on('closed', () => { joplinSettingsWindow = null; });
  joplinSettingsWindow.loadFile(join(__dirname, 'joplin-settings.html'));
}

function assertJoplinSettingsSender(event) {
  if (!joplinSettingsWindow || event.sender !== joplinSettingsWindow.webContents ||
    event.senderFrame !== event.sender.mainFrame) throw new Error('Unauthorized settings request.');
}

ipcMain.handle('joplin-settings-get', event => {
  assertJoplinSettingsSender(event);
  return { url: settings.joplin.url, notebookId: settings.joplin.notebookId,
    tokenSaved: Boolean(settings.joplin.token), tokenError: joplinTokenError };
});
function resolveJoplinConfig(config) {
  return { ...normalizeJoplinSettings(config), token: config?.token?.trim() || settings.joplin.token };
}
ipcMain.handle('joplin-settings-notebooks', async (event, config) => {
  assertJoplinSettingsSender(event);
  try { return { items: await getJoplinNotebooks(resolveJoplinConfig(config)) }; }
  catch (error) { return { error: error.message }; }
});
ipcMain.handle('joplin-settings-save', async (event, config) => {
  assertJoplinSettingsSender(event);
  try {
    const validated = validateJoplinSettings(resolveJoplinConfig(config));
    const previous = settings.joplin;
    settings.joplin = validated;
    try { await saveSettings(); } catch (error) { settings.joplin = previous; throw error; }
    joplinTokenError = '';
    updateApplicationMenu();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.executeJavaScript(
        `window.dispatchEvent(new CustomEvent('chatgpt-ex-joplin-state', { detail: ${isJoplinConfigured()} }));`
      ).catch(() => {});
    }
    return {};
  } catch (error) { return { error: error.message }; }
});
ipcMain.handle('send-to-joplin', async (event, payload) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame ||
    !isChatGptOrigin(event.senderFrame.url)) throw new Error('Unauthorized Joplin export request.');
  if (typeof payload?.title !== 'string' || !payload.title.trim() ||
    typeof payload.markdown !== 'string' || !payload.markdown.trim() || payload.markdown.length > 10000000) {
    throw new Error('Invalid Joplin note content.');
  }
  if (joplinTokenError && !settings.joplin.token) throw new Error(joplinTokenError);
  const note = await createJoplinNote(settings.joplin, payload.title, payload.markdown);
  return { id: note.id };
});

ipcMain.handle('get-window-title', event => {
  const title = BrowserWindow.fromWebContents(event.sender)?.getTitle() || '';
  return title === 'ChatGPT-EX' ? 'ChatGPT conversation' : title.replace(/\s+-\s+ChatGPT-EX$/, '');
});

ipcMain.handle('save-markdown-export', async (_event, markdown) => {
  if (typeof markdown !== 'string' || markdown.trim().length === 0) {
    throw new Error('No Markdown content was provided.');
  }

  const { canceled, filePath } = await getMarkdownSavePath();

  if (canceled || !filePath) {
    return { canceled: true };
  }

  await saveExportFile(filePath, markdown, 'utf8');
  return { canceled: false, filePath };
});

ipcMain.handle('save-html-export', async (_event, conversation) => {
  const validatedConversation = getValidatedConversation(conversation);
  const { canceled, filePath } = await getHtmlSavePath();

  if (canceled || !filePath) {
    return { canceled: true };
  }

  await saveExportFile(filePath, buildPdfHtml(validatedConversation, settings.exportPreferences), 'utf8');
  return { canceled: false, filePath };
});

ipcMain.handle('save-pdf-export', async (_event, conversation) => {
  const validatedConversation = getValidatedConversation(conversation);
  const { canceled, filePath } = await getPdfSavePath();

  if (canceled || !filePath) {
    return { canceled: true };
  }

  const pdfWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  try {
    await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildPdfHtml(validatedConversation, settings.exportPreferences))}`);
    const pdf = await pdfWindow.webContents.printToPDF({
      pageSize: settings.exportPreferences.pageSize,
      printBackground: true,
      margins: {
        marginType: 'custom',
        top: 0.5,
        bottom: 0.5,
        left: 0.5,
        right: 0.5
      }
    });

    await saveExportFile(filePath, pdf);
    return { canceled: false, filePath };
  } finally {
    pdfWindow.destroy();
  }
});

ipcMain.handle('print-conversation', async (_event, conversation) => {
  const validatedConversation = getValidatedConversation(conversation);
  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildPdfHtml(validatedConversation, settings.exportPreferences))}`);

    return await new Promise((resolve, reject) => {
      // Electron 43 can reject non-empty print options with "Invalid printer settings".
      printWindow.webContents.print({}, (success, failureReason) => {
        if (success) {
          resolve({ canceled: false });
          return;
        }

        if (/cancel/i.test(failureReason || '')) {
          resolve({ canceled: true });
          return;
        }

        reject(new Error(failureReason || 'Print failed.'));
      });
    });
  } finally {
    printWindow.destroy();
  }
});

function createTray() {
  if (tray) {
    return;
  }

  tray = new Tray(getTrayIcon());
  tray.setToolTip('ChatGPT-EX');
  updateTrayMenu();
  tray.on('click', showMainWindow);
}

function isJoplinConfigured() {
  try {
    validateJoplinSettings(settings.joplin);
    return true;
  } catch {
    return false;
  }
}

function updateApplicationMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        {
          label: 'Back',
          accelerator: 'Alt+Left',
          enabled: canNavigateHistory('back'),
          click: () => navigateHistory('back')
        },
        {
          label: 'Forward',
          accelerator: 'Alt+Right',
          enabled: canNavigateHistory('forward'),
          click: () => navigateHistory('forward')
        },
        { type: 'separator' },
        { label: 'Refresh', accelerator: 'F5', click: () => triggerChatGptAction('refresh') },
        { type: 'separator' },
        { label: 'Select Messages...', click: () => triggerChatGptAction('select-messages') },
        { type: 'separator' },
        { label: 'Print', click: () => triggerChatGptAction('print') },
        { label: 'Export Markdown', click: () => triggerChatGptAction('markdown') },
        { label: 'Export HTML', click: () => triggerChatGptAction('html') },
        { label: 'Export PDF', click: () => triggerChatGptAction('pdf') },
        { label: 'Send to Joplin', enabled: isJoplinConfigured(), click: () => triggerChatGptAction('joplin') },
        { type: 'separator' },
        { label: 'Clear Browsing Data', click: clearBrowsingData },
        { type: 'separator' },
        {
          label: 'Quit',
          click: () => {
            isQuitting = true;
            app.quit();
          }
        }
      ]
    },
    {
      label: 'Settings',
      submenu: [
        {
          label: 'Close to Tray',
          type: 'checkbox',
          checked: settings.closeToTray,
          click: () => updateSetting('closeToTray', !settings.closeToTray)
        },
        {
          label: 'Start Minimized',
          type: 'checkbox',
          checked: settings.startMinimized,
          click: () => updateSetting('startMinimized', !settings.startMinimized)
        },
        {
          label: 'Always on Top',
          type: 'checkbox',
          checked: settings.alwaysOnTop,
          click: () => updateSetting('alwaysOnTop', !settings.alwaysOnTop)
        },
        {
          label: 'Compatibility Mode',
          type: 'checkbox',
          checked: settings.compatibilityMode,
          click: () => updateSetting('compatibilityMode', !settings.compatibilityMode)
        },
        {
          label: 'Voice/Microphone Access',
          type: 'checkbox',
          checked: settings.voiceAccess,
          click: () => updateSetting('voiceAccess', !settings.voiceAccess)
        },
        {
          label: 'Remember Window Size and Position',
          type: 'checkbox',
          checked: settings.rememberWindowState,
          click: () => updateSetting('rememberWindowState', !settings.rememberWindowState)
        },
        { type: 'separator' },
        { label: 'Joplin...', click: showJoplinSettings },
        {
          label: 'Export Preferences',
          submenu: [
            {
              label: `Default Folder: ${getDisplayExportDirectory()}`,
              enabled: false
            },
            {
              label: 'Choose Default Folder...',
              click: chooseExportDirectory
            },
            {
              label: 'Reset to Documents',
              enabled: Boolean(settings.exportPreferences.directory),
              click: () => updateExportPreference('directory', '')
            },
            { type: 'separator' },
            {
              label: 'Include Timestamp',
              type: 'checkbox',
              checked: settings.exportPreferences.includeTimestamp,
              click: () => updateExportPreference('includeTimestamp', !settings.exportPreferences.includeTimestamp)
            },
            {
              label: 'Include Role Headings',
              type: 'checkbox',
              checked: settings.exportPreferences.includeRoleHeadings,
              click: () => updateExportPreference('includeRoleHeadings', !settings.exportPreferences.includeRoleHeadings)
            },
            {
              label: 'Save Without Dialog',
              type: 'checkbox',
              checked: settings.exportPreferences.saveWithoutDialog,
              click: () => updateExportPreference('saveWithoutDialog', !settings.exportPreferences.saveWithoutDialog)
            },
            { type: 'separator' },
            {
              label: 'PDF Page Size',
              submenu: PDF_PAGE_SIZES.map(pageSize => ({
                label: pageSize,
                type: 'radio',
                checked: settings.exportPreferences.pageSize === pageSize,
                click: () => updateExportPreference('pageSize', pageSize)
              }))
            }
          ]
        }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Developer Tools', accelerator: 'F12', click: toggleDevTools }
      ]
    },
    {
      label: 'Help',
      submenu: [
        { label: 'About', click: showAboutDialog }
      ]
    }
  ]));
}

function updateTrayMenu() {
  if (!tray) {
    return;
  }

  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show ChatGPT-EX', click: showMainWindow },
    {
      label: 'Close to Tray',
      type: 'checkbox',
      checked: settings.closeToTray,
      click: () => updateSetting('closeToTray', !settings.closeToTray)
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]));
}

function createWindow(options = {}) {
  const storedBounds = getStoredWindowBounds();
  const win = new BrowserWindow({
    title: 'ChatGPT-EX',
    width: storedBounds?.width || DEFAULT_WINDOW_BOUNDS.width,
    height: storedBounds?.height || DEFAULT_WINDOW_BOUNDS.height,
    ...(storedBounds ? { x: storedBounds.x, y: storedBounds.y } : {}),
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    autoHideMenuBar: false,
    alwaysOnTop: settings.alwaysOnTop,
    show: options.show ?? !settings.startMinimized,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow = win;
  applyCompatibilityUserAgent(win);

  win.on('page-title-updated', (event, title) => {
    event.preventDefault();
    const subject = title.trim().replace(/\s+-\s+ChatGPT-EX$/, '');
    win.setTitle(!subject || subject === 'ChatGPT' || subject === 'ChatGPT-EX'
      ? 'ChatGPT-EX'
      : `${subject} - ChatGPT-EX`);
  });

  win.on('moved', () => scheduleWindowBoundsSave(win));
  win.on('resized', () => scheduleWindowBoundsSave(win));

  win.on('close', event => {
    if (!isQuitting && settings.closeToTray) {
      event.preventDefault();
      win.hide();
      return;
    }

    isQuitting = true;
    persistWindowBounds(win);
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedInAppUrl(url)) {
      win.loadURL(url).catch(() => {});
      return { action: 'deny' };
    }

    shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (isAllowedInAppUrl(url)) {
      return;
    }

    event.preventDefault();
    shell.openExternal(url).catch(() => {});
  });

  win.webContents.on('did-navigate', updateApplicationMenu);
  win.webContents.on('did-navigate-in-page', updateApplicationMenu);

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F5') {
      event.preventDefault();
      win.webContents.reload();
    }

    if (input.type === 'keyDown' && input.key === 'F12') {
      event.preventDefault();
      toggleDevTools();
    }
  });

  win.webContents.on('context-menu', () => {
    Menu.buildFromTemplate([
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { type: 'separator' },
      { role: 'selectAll' }
    ]).popup({ window: win });
  });

  win.webContents.on('dom-ready', () => {
    injectActionButtons(win);
  });

  win.loadURL('https://chatgpt.com');
}

if (hasSingleInstanceLock) {
  app.whenReady().then(async () => {
    await loadSettings();
    configurePermissionHandlers(session.defaultSession);
    updateApplicationMenu();
    createWindow();
    createTray();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow({ show: true });
      }
    });
  });

  app.on('window-all-closed', () => {
    if (isQuitting && process.platform !== 'darwin') {
      app.quit();
    }
  });
}
