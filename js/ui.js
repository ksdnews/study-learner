/* 공부 학습기 웹 — 화면 공용 도구 (요소 만들기, 알림, 시트, 확인창) */
'use strict';

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'disabled') el.disabled = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** null은 빼고 붙이기 */
function put(el, ...nodes) { el.append(...nodes.flat().filter(n => n !== null && n !== undefined && n !== false)); }

/** 저장된 그림을 비동기로 불러와 표시하는 img */
function blobImg(key, attrs = {}) {
  const img = h('img', { ...attrs, alt: attrs.alt || '' });
  BlobURLs.get(key).then(url => {
    if (url) img.src = url;
    else img.replaceWith(h('div', { class: 'img-missing' }, '그림이 없어요'));
  });
  return img;
}

const UI = {
  toast(msg, ms = 2600) {
    const t = h('div', { class: 'toast' }, msg);
    document.body.append(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, ms);
  },

  progress(title) {
    const label = h('div', { class: 'progress-label' }, '');
    const box = h('div', { class: 'overlay progress-overlay' },
      h('div', { class: 'progress-box' }, h('div', { class: 'spinner' }), h('div', { class: 'progress-title' }, title), label));
    document.body.append(box);
    return { update(text) { label.textContent = text; }, close() { box.remove(); } };
  },

  /** 아래에서 올라오는(넓은 화면에선 가운데) 시트 */
  sheet(title, body, { actions = [], wide = false, onClose = null, full = false } = {}) {
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      overlay.classList.remove('show');
      setTimeout(() => overlay.remove(), 220);
      if (onClose) onClose();
    };
    const header = h('div', { class: 'sheet-head' },
      h('button', { class: 'link', onclick: close }, '닫기'),
      h('div', { class: 'sheet-title' }, title),
      h('div', { class: 'sheet-actions' }, actions));
    const panel = h('div', { class: 'sheet' + (wide ? ' wide' : '') + (full ? ' full' : '') }, header, h('div', { class: 'sheet-body' }, body));
    const overlay = h('div', { class: 'overlay sheet-overlay', onclick: e => { if (e.target === overlay) close(); } }, panel);
    document.body.append(overlay);
    requestAnimationFrame(() => overlay.classList.add('show'));
    return { close, panel, overlay };
  },

  confirm(message, { ok = '확인', cancel = '취소', danger = false, detail = '' } = {}) {
    return new Promise(resolve => {
      const done = v => { overlay.remove(); resolve(v); };
      const overlay = h('div', { class: 'overlay dialog-overlay show' },
        h('div', { class: 'dialog' },
          h('div', { class: 'dialog-title' }, message),
          detail ? h('div', { class: 'dialog-detail' }, detail) : null,
          h('div', { class: 'dialog-buttons' },
            h('button', { class: 'btn', onclick: () => done(false) }, cancel),
            h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => done(true) }, ok))));
      document.body.append(overlay);
    });
  },

  alert(message, detail = '') {
    return new Promise(resolve => {
      const overlay = h('div', { class: 'overlay dialog-overlay show' },
        h('div', { class: 'dialog' },
          h('div', { class: 'dialog-title' }, message),
          detail ? h('div', { class: 'dialog-detail pre' }, detail) : null,
          h('div', { class: 'dialog-buttons' },
            h('button', { class: 'btn primary', onclick: () => { overlay.remove(); resolve(); } }, '확인'))));
      document.body.append(overlay);
    });
  },

  prompt(title, value = '', { placeholder = '', multiline = false, type = 'text', ok = '저장' } = {}) {
    return new Promise(resolve => {
      const input = multiline
        ? h('textarea', { class: 'input', rows: 5, placeholder }, value)
        : h('input', { class: 'input', type, value, placeholder, inputmode: type === 'number' ? 'numeric' : undefined });
      const done = v => { overlay.remove(); resolve(v); };
      const overlay = h('div', { class: 'overlay dialog-overlay show' },
        h('div', { class: 'dialog' },
          h('div', { class: 'dialog-title' }, title),
          input,
          h('div', { class: 'dialog-buttons' },
            h('button', { class: 'btn', onclick: () => done(null) }, '취소'),
            h('button', { class: 'btn primary', onclick: () => done(input.value) }, ok))));
      if (!multiline) input.addEventListener('keydown', e => { if (e.key === 'Enter') done(input.value); });
      document.body.append(overlay);
      setTimeout(() => { input.focus(); if (input.select) input.select(); }, 50);
    });
  },

  /** 고르기 목록 (items: {label, sub, danger, onClick}) */
  actions(title, items) {
    const s = UI.sheet(title, h('div', { class: 'action-list' },
      items.filter(Boolean).map(it => h('button', {
        class: 'action-item' + (it.danger ? ' danger' : '') + (it.selected ? ' selected' : ''),
        disabled: it.disabled,
        onclick: () => { s.close(); setTimeout(() => it.onClick(), 60); },
      }, h('span', null, it.label), it.sub ? h('span', { class: 'sub' }, it.sub) : null))));
    return s;
  },

  /** 파일 고르기 */
  pickFiles({ accept = '', multiple = false, capture = null } = {}) {
    return new Promise(resolve => {
      const input = h('input', { type: 'file', accept, multiple, capture, style: 'display:none' });
      input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
      document.body.append(input);
      input.click();
    });
  },

  icon(name) { return h('span', { class: 'ico ' + name + '-ico' }); },
};
