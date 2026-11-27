/* 공부 학습기 웹 — 펜 판 (연습장·답안 그리기·모범답안 그리기 공용)
 * - 애플 펜슬: 필압, 손바닥 무시(펜을 한 번 쓰면 손가락은 그리지 않음)
 * - 도구: 검정 펜, 빨강, 파랑, 도형(직선·동그라미·네모), 형광펜, 부분 지우개(지나간 자리만 지움)
 * - 되돌리기, 모두 지우기(되돌리기로 살릴 수 있음), 모눈 배경
 */
'use strict';

const PenPrefs = {
  get fingerMode() { return localStorage.getItem('fingerMode') || 'auto'; }, // auto | draw | ignore
  set fingerMode(v) { localStorage.setItem('fingerMode', v); },
  get penSeen() { return localStorage.getItem('penSeen') === '1'; },
  set penSeen(v) { localStorage.setItem('penSeen', v ? '1' : ''); },
  get grid() { return localStorage.getItem('boardGrid') === '1'; },
  set grid(v) { localStorage.setItem('boardGrid', v ? '1' : ''); },
  fingerDraws() {
    const m = PenPrefs.fingerMode;
    if (m === 'draw') return true;
    if (m === 'ignore') return false;
    return !PenPrefs.penSeen;
  },
};

const TOOLS = {
  pen: { color: '#111', width: 2.6, pressure: true },
  red: { color: '#e03131', width: 2.6, pressure: true },
  blue: { color: '#1c64d6', width: 2.6, pressure: true },
  line: { color: '#111', width: 2.4, pressure: false },
  circle: { color: '#111', width: 2.4, pressure: false },
  rect: { color: '#111', width: 2.4, pressure: false },
  marker: { color: 'rgba(255, 212, 59, 0.42)', width: 18, pressure: false },
  eraser: { color: '#000', width: 26, pressure: false },
};

class Board {
  constructor({ hint = '', strokes = [], onChange = null, compact = false } = {}) {
    this.strokes = strokes.slice();
    this.actions = [];          // 되돌리기 기록
    this.tool = 'pen';
    this.lastShape = 'line';
    this.onChange = onChange;
    this.current = null;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.raf = 0;
    // 보기 상태: 화면 = 종이 × s + (x, y). 종이는 화면의 가로·세로 2배
    this.view = { s: 1, x: 0, y: 0 };
    this.paper = null;
    this.touches = new Map();   // 확대·이동용 손가락
    this.gesture = null;

    this.el = h('div', { class: 'board' + (compact ? ' compact' : '') });
    this.toolbar = this.buildToolbar();
    this.stage = h('div', { class: 'board-stage' });
    this.gridCanvas = h('canvas', { class: 'board-grid' });
    this.canvas = h('canvas', { class: 'board-main' });
    this.live = h('canvas', { class: 'board-live' });
    this.hintEl = h('div', { class: 'board-hint' }, hint);
    this.stage.append(this.gridCanvas, this.canvas, this.live, this.hintEl);
    this.el.append(this.toolbar, this.stage);

    this.ctx = this.canvas.getContext('2d');
    this.lctx = this.live.getContext('2d');
    this.gctx = this.gridCanvas.getContext('2d');

    this.onDown = this.onDown.bind(this);
    this.onMove = this.onMove.bind(this);
    this.onUp = this.onUp.bind(this);
    this.live.addEventListener('pointerdown', this.onDown);
    this.live.addEventListener('pointermove', this.onMove);
    this.live.addEventListener('pointerup', this.onUp);
    this.live.addEventListener('pointercancel', this.onUp);
    this.live.addEventListener('lostpointercapture', this.onUp);
    // iOS 사파리: 길게 누르기 돋보기·스크롤·확대 막기
    this.blockTouch = e => { if (e.touches && e.touches.length === 1) e.preventDefault(); };
    this.live.addEventListener('touchstart', this.blockTouch, { passive: false });
    this.live.addEventListener('touchmove', this.blockTouch, { passive: false });
    this.live.addEventListener('contextmenu', e => e.preventDefault());
    // 컴퓨터: 휠로 이동, Ctrl(⌘)+휠 또는 트랙패드 오므리기로 확대·축소
    this.live.addEventListener('wheel', e => {
      e.preventDefault();
      const r = this.live.getBoundingClientRect();
      const v = this.view;
      if (e.ctrlKey || e.metaKey) {
        const mx = e.clientX - r.left, my = e.clientY - r.top;
        const px = (mx - v.x) / v.s, py = (my - v.y) / v.s;
        const s = Math.min(3, Math.max(0.5, v.s * Math.exp(-e.deltaY * 0.01)));
        this.view = { s, x: mx - px * s, y: my - py * s };
      } else {
        this.view = { s: v.s, x: v.x - e.deltaX, y: v.y - e.deltaY };
      }
      this.clampView();
      this.drawGrid();
      this.redraw();
      this.refreshUI();
    }, { passive: false });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.stage);
    this.refreshUI();
  }

  buildToolbar() {
    const bar = h('div', { class: 'board-bar' });
    const tool = (name, label, title) => {
      const b = h('button', { class: 'tool', 'data-tool': name, title, onclick: () => { this.tool = name; this.refreshUI(); } }, label);
      return b;
    };
    this.toolButtons = [
      tool('pen', h('span', { class: 'ink', style: 'background:#111' }), '검정 펜'),
      tool('red', h('span', { class: 'ink', style: 'background:#e03131' }), '빨강 펜'),
      tool('blue', h('span', { class: 'ink', style: 'background:#1c64d6' }), '파랑 펜'),
      tool('marker', h('span', { class: 'ico marker-ico' }), '형광펜'),
      tool('eraser', h('span', { class: 'ico eraser-ico' }), '지우개 (지나간 자리만 지움)'),
    ];
    // 도형: 한 버튼에 직선·동그라미·네모
    this.shapeIcon = h('span', { class: 'ico line-ico' });
    this.shapeBtn = h('button', { class: 'tool', title: '도형 (직선·동그라미·네모)', onclick: e => { e.stopPropagation(); this.toggleShapeMenu(); } }, this.shapeIcon);
    this.shapeMenu = h('div', { class: 'shape-menu hidden' },
      ...[['line', '직선'], ['circle', '동그라미'], ['rect', '네모']].map(([name, label]) =>
        h('button', { 'data-shape': name, onclick: e => { e.stopPropagation(); this.tool = name; this.lastShape = name; this.toggleShapeMenu(false); this.refreshUI(); } },
          h('span', { class: 'ico ' + name + '-ico' }), label)));
    const shapeWrap = h('span', { class: 'shape-wrap' }, this.shapeBtn);
    this.closeShapeMenu = e => {
      if (e && (this.shapeMenu.contains(e.target) || this.shapeBtn.contains(e.target))) return;
      this.toggleShapeMenu(false);
    };
    document.addEventListener('pointerdown', this.closeShapeMenu);
    this.toolButtons.splice(3, 0, shapeWrap);
    this.gridBtn = h('button', { class: 'tool small', title: '모눈 배경', onclick: () => { PenPrefs.grid = !PenPrefs.grid; this.drawGrid(); this.refreshUI(); } }, h('span', { class: 'ico grid-ico' }));
    this.fingerBtn = h('button', { class: 'tool text-btn', title: '손가락으로 그릴지 정하기', onclick: () => this.toggleFinger() }, '');
    this.zoomBtn = h('button', { class: 'tool small zoom-btn', title: '원래 크기로', onclick: () => this.resetView() }, '100%');
    this.undoBtn = h('button', { class: 'tool small', title: '되돌리기', onclick: () => this.undo() }, h('span', { class: 'ico undo-ico' }));
    this.clearBtn = h('button', { class: 'tool small danger', title: '모두 지우기', onclick: () => this.clear() }, h('span', { class: 'ico trash-ico' }));
    bar.append(...this.toolButtons, h('span', { class: 'sep' }), this.gridBtn, this.fingerBtn, h('span', { class: 'flex' }), this.zoomBtn, this.undoBtn, this.clearBtn);
    return bar;
  }

  toggleShapeMenu(force) {
    const show = force === undefined ? this.shapeMenu.classList.contains('hidden') : force;
    if (show) {
      const r = this.shapeBtn.getBoundingClientRect();
      this.shapeMenu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 170)) + 'px';
      this.shapeMenu.style.top = (r.bottom + 6) + 'px';
      if (!this.shapeMenu.isConnected) document.body.append(this.shapeMenu);
    }
    this.shapeMenu.classList.toggle('hidden', !show);
  }

  toggleFinger() {
    const now = PenPrefs.fingerDraws();
    PenPrefs.fingerMode = now ? 'ignore' : 'draw';
    UI.toast(now ? '손가락으로는 그리지 않아요 (펜만)' : '손가락으로도 그릴 수 있어요');
    this.refreshUI();
  }

  refreshUI() {
    this.toolButtons.forEach(b => b.classList.toggle('on', b.dataset.tool === this.tool));
    const isShape = Board.isShape(this.tool);
    this.shapeBtn.classList.toggle('on', isShape);
    this.shapeIcon.className = 'ico ' + (isShape ? this.tool : this.lastShape) + '-ico';
    this.shapeMenu.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.shape === this.tool));
    this.gridBtn.classList.toggle('on', PenPrefs.grid);
    this.fingerBtn.classList.toggle('on', PenPrefs.fingerDraws());
    this.fingerBtn.textContent = PenPrefs.fingerDraws() ? '손가락 그리기 켬' : '손가락 그리기 끔';
    this.undoBtn.disabled = this.actions.length === 0;
    const v = this.view;
    this.zoomBtn.style.display = v && (Math.abs(v.s - 1) > 0.02 || Math.abs(v.x) > 2 || Math.abs(v.y) > 2) ? '' : 'none';
    if (v) this.zoomBtn.textContent = Math.round(v.s * 100) + '%';
    this.clearBtn.disabled = this.strokes.length === 0;
    this.hintEl.style.display = this.strokes.length ? 'none' : '';
    this.live.style.cursor = this.tool === 'eraser' ? 'cell' : 'crosshair';
  }

  resize() {
    const w = this.stage.clientWidth, hgt = this.stage.clientHeight;
    if (!w || !hgt) return;
    if (this.w === w && this.h === hgt) return;
    this.w = w; this.h = hgt;
    const pw = Math.max(this.paper ? this.paper.w : 0, w * 2), ph = Math.max(this.paper ? this.paper.h : 0, hgt * 2);
    this.paper = { w: pw, h: ph };
    for (const c of [this.canvas, this.live, this.gridCanvas]) {
      c.width = Math.round(w * this.dpr);
      c.height = Math.round(hgt * this.dpr);
      c.style.width = w + 'px';
      c.style.height = hgt + 'px';
    }
    this.clampView();
    this.drawGrid();
    this.redraw();
  }

  /** 종이가 화면 밖으로 너무 나가지 않게 */
  clampView() {
    const v = this.view;
    v.s = Math.min(3, Math.max(0.5, v.s));
    const fit = (pos, paperLen, viewLen) => {
      const len = paperLen * v.s;
      if (len <= viewLen) return (viewLen - len) / 2;
      return Math.min(0, Math.max(viewLen - len, pos));
    };
    v.x = fit(v.x, this.paper.w, this.w);
    v.y = fit(v.y, this.paper.h, this.h);
  }

  resetView() {
    this.view = { s: 1, x: 0, y: 0 };
    if (this.paper) { this.clampView(); this.drawGrid(); this.redraw(); }
    this.refreshUI();
  }

  drawGrid() {
    const g = this.gctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.gridCanvas.width, this.gridCanvas.height);
    if (!this.w) return;
    // 종이 바깥은 회색
    g.fillStyle = '#e9ecef';
    g.fillRect(0, 0, this.gridCanvas.width, this.gridCanvas.height);
    this.prep(g);
    g.fillStyle = '#fff';
    g.fillRect(0, 0, this.paper.w, this.paper.h);
    if (PenPrefs.grid) Board.paintGrid(g, this.paper.w, this.paper.h);
  }

  static paintGrid(g, w, hgt) {
    const step = 24;
    g.lineWidth = 1;
    for (let x = step, i = 1; x < w; x += step, i++) {
      g.strokeStyle = i % 5 ? '#e7ecf3' : '#cdd6e2';
      g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, hgt); g.stroke();
    }
    for (let y = step, i = 1; y < hgt; y += step, i++) {
      g.strokeStyle = i % 5 ? '#e7ecf3' : '#cdd6e2';
      g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(w, y + 0.5); g.stroke();
    }
  }

  point(e) {
    const r = this.rect || this.live.getBoundingClientRect();
    const p = e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.5;
    const v = this.view;
    return [(e.clientX - r.left - v.x) / v.s, (e.clientY - r.top - v.y) / v.s, p];
  }

  /* 손가락 확대·이동 */
  touchDown(e) {
    this.rect = this.live.getBoundingClientRect();
    this.touches.set(e.pointerId, { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top });
    try { this.live.setPointerCapture(e.pointerId); } catch (_) { /* 무시 */ }
    this.startGesture();
  }

  startGesture() {
    const pts = [...this.touches.values()];
    if (!pts.length) { this.gesture = null; return; }
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    const dist = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
    this.gesture = { cx, cy, dist, view: { ...this.view } };
  }

  touchMove(e) {
    if (!this.touches.has(e.pointerId) || !this.gesture) return;
    this.touches.set(e.pointerId, { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top });
    const pts = [...this.touches.values()];
    const g = this.gesture;
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    let s = g.view.s;
    if (pts.length > 1 && g.dist > 10) s = g.view.s * Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) / g.dist;
    s = Math.min(3, Math.max(0.5, s));
    // 손가락 가운데 아래의 종이 지점이 그대로 따라오게
    const px = (g.cx - g.view.x) / g.view.s, py = (g.cy - g.view.y) / g.view.s;
    this.view = { s, x: cx - px * s, y: cy - py * s };
    this.clampView();
    if (!this.viewRaf) {
      this.viewRaf = requestAnimationFrame(() => { this.viewRaf = 0; this.drawGrid(); this.redraw(); this.refreshUI(); });
    }
  }

  touchUp(e) {
    if (!this.touches.has(e.pointerId)) return;
    this.touches.delete(e.pointerId);
    this.startGesture();
    this.refreshUI();
  }

  onDown(e) {
    if (e.pointerType === 'pen' && !PenPrefs.penSeen) { PenPrefs.penSeen = true; this.refreshUI(); }
    if (e.pointerType === 'touch') {
      e.preventDefault();
      // 손가락 하나로 그리던 중 두 번째 손가락이 닿으면: 그리던 선을 버리고 확대·이동으로
      if (this.current && this.current.byTouch) {
        const first = this.current.pointerId;
        const firstPt = this.current.screen;
        this.current = null;
        this.lctx.setTransform(1, 0, 0, 1, 0, 0);
        this.lctx.clearRect(0, 0, this.live.width, this.live.height);
        if (this.current === null && this.eraseDirty) { this.redraw(); this.eraseDirty = false; }
        this.touches.set(first, firstPt);
        this.touchDown(e);
        return;
      }
      if (!PenPrefs.fingerDraws() || this.touches.size > 0) { this.touchDown(e); return; }
    }
    if (this.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { this.live.setPointerCapture(e.pointerId); } catch (_) { /* 무시 */ }
    this.rect = this.live.getBoundingClientRect();
    const t = TOOLS[this.tool];
    this.current = {
      tool: this.tool, color: t.color, width: t.width, pressure: t.pressure && e.pointerType === 'pen',
      pts: [this.point(e)], pointerId: e.pointerId, byTouch: e.pointerType === 'touch',
      screen: { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top },
    };
    this.hintEl.style.display = 'none';
    if (this.tool === 'eraser') { this.eraseDirty = true; this.eraseStep(); }
    else this.scheduleLive();
  }

  onMove(e) {
    if (this.touches.has(e.pointerId)) { e.preventDefault(); this.touchMove(e); return; }
    const c = this.current;
    if (!c || e.pointerId !== c.pointerId) return;
    e.preventDefault();
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of (events.length ? events : [e])) c.pts.push(this.point(ev));
    if (c.tool === 'eraser') this.eraseStep();
    else this.scheduleLive();
  }

  onUp(e) {
    if (this.touches.has(e.pointerId)) { this.touchUp(e); return; }
    const c = this.current;
    if (!c || (e.pointerId !== undefined && e.pointerId !== c.pointerId)) return;
    this.current = null;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.lctx.setTransform(1, 0, 0, 1, 0, 0);
    this.lctx.clearRect(0, 0, this.live.width, this.live.height);
    if (Board.isShape(c.tool)) {
      const shaped = Board.shapePoints(c.tool, c.pts);
      if (!shaped) { this.refreshUI(); return; }
      c.pts = shaped;
      c.poly = true;
    }
    delete c.pointerId;
    delete c.byTouch;
    delete c.screen;
    this.eraseDirty = false;
    this.strokes.push(c);
    this.actions.push({ type: 'add' });
    if (c.tool !== 'eraser') { this.prep(this.ctx); Board.drawStroke(this.ctx, c); }
    this.refreshUI();
    if (this.onChange) this.onChange();
  }

  static isShape(tool) { return tool === 'line' || tool === 'circle' || tool === 'rect'; }

  /** 대충 그린 점들을 반듯한 도형의 점으로.
   *  직선: 시작–끝 / 동그라미·네모: 그린 범위(대각선으로 끌어도 됨), 거의 정사각형이면 정원·정사각형 */
  static shapePoints(tool, pts) {
    const p = pts;
    if (tool === 'line') {
      const a = p[0], b = Board.snapEnd(a, p[p.length - 1]);
      return Math.hypot(b[0] - a[0], b[1] - a[1]) < 3 ? null : [a, b];
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of p) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
    let w = x1 - x0, hh = y1 - y0;
    if (Math.max(w, hh) < 6) return null;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const ratio = w / Math.max(hh, 1);
    if (ratio > 0.8 && ratio < 1.25) { const side = (w + hh) / 2; w = side; hh = side; }
    if (tool === 'rect') {
      const l = cx - w / 2, r = cx + w / 2, t = cy - hh / 2, b = cy + hh / 2;
      return [[l, t, .5], [r, t, .5], [r, b, .5], [l, b, .5], [l, t, .5]];
    }
    const rx = w / 2, ry = hh / 2;
    const n = Math.max(32, Math.round(Math.PI * (rx + ry) / 3));
    const out = [];
    for (let i = 0; i <= n; i++) {
      const a = i / n * Math.PI * 2 - Math.PI / 2;
      out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a), .5]);
    }
    return out;
  }

  /** 그리는 중: 범위 점선 상자와 크기 표시 */
  static drawGuide(g, tool, pts, view) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const w = Math.round(x1 - x0), hh = Math.round(y1 - y0);
    let text, ax, ay;
    g.save();
    if (tool === 'line') {
      const a = pts[0], b = pts[pts.length - 1];
      text = '길이 ' + Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]));
      ax = (a[0] + b[0]) / 2; ay = Math.max(a[1], b[1]) + 14;
    } else {
      g.setLineDash([6 / (view ? view.s : 1), 4 / (view ? view.s : 1)]);
      g.lineWidth = 1 / (view ? view.s : 1);
      g.strokeStyle = 'rgba(28,100,214,.6)';
      g.fillStyle = 'rgba(28,100,214,.05)';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeRect(x0 + .5, y0 + .5, x1 - x0, y1 - y0);
      const square = Math.abs(w - hh) <= 1;
      text = square ? (tool === 'circle' ? '지름 ' + w : '정사각형 ' + w) : `가로 ${w} × 세로 ${hh}`;
      ax = (x0 + x1) / 2; ay = y1 + 14;
    }
    g.setLineDash([]);
    // 글자는 확대와 상관없이 같은 크기로 (화면 좌표로 그림)
    const k = view ? view.s : 1;
    const t = g.getTransform();
    const dpr = t.a / k;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    ax = ax * k + (view ? view.x : 0);
    ay = ay * k + (view ? view.y : 0);
    const maxW = t.e !== undefined ? g.canvas.width / dpr : 9999, maxH = g.canvas.height / dpr;
    g.font = '600 12px -apple-system, system-ui, sans-serif';
    const tw = g.measureText(text).width + 16;
    let lx = Math.min(Math.max(4, ax - tw / 2), maxW - tw - 4);
    let ly = Math.min(ay, maxH - 26);
    g.fillStyle = 'rgba(28,100,214,.88)';
    if (g.roundRect) { g.beginPath(); g.roundRect(lx, ly, tw, 22, 6); g.fill(); } else g.fillRect(lx, ly, tw, 22);
    g.fillStyle = '#fff';
    g.textBaseline = 'middle';
    g.fillText(text, lx + 8, ly + 11);
    g.restore();
  }

  /** 직선 끝점: 거의 수평·수직이면 딱 맞춘다 */
  static snapEnd(a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const ang = Math.atan2(Math.abs(dy), Math.abs(dx)) * 180 / Math.PI;
    if (ang < 5) return [b[0], a[1], b[2]];
    if (ang > 85) return [a[0], b[1], b[2]];
    return b;
  }

  scheduleLive() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const c = this.current;
      if (!c) return;
      const g = this.lctx;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, this.live.width, this.live.height);
      this.prep(g);
      if (Board.isShape(c.tool)) {
        const shaped = Board.shapePoints(c.tool, c.pts);
        if (shaped) {
          Board.drawGuide(g, c.tool, shaped, this.view);
          Board.drawStroke(g, { ...c, pts: shaped, poly: true });
        }
      } else {
        Board.drawStroke(g, c);
      }
    });
  }

  /** 지우개는 바로 본 캔버스에서 지나간 자리만 지운다 */
  eraseStep() {
    const c = this.current;
    const g = this.ctx;
    this.prep(g);
    const n = c.pts.length;
    const seg = { ...c, pts: n > 1 ? c.pts.slice(n - 2) : c.pts.slice(0, 1) };
    Board.drawStroke(g, seg);
  }

  prep(g) {
    const k = this.dpr, v = this.view;
    g.setTransform(k * v.s, 0, 0, k * v.s, k * v.x, k * v.y);
  }

  redraw() {
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.prep(g);
    for (const s of this.strokes) Board.drawStroke(g, s);
  }

  static drawStroke(g, s) {
    const pts = s.pts;
    if (!pts.length) return;
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (s.tool === 'eraser') {
      g.globalCompositeOperation = 'destination-out';
      g.strokeStyle = '#000';
      g.fillStyle = '#000';
    } else {
      g.strokeStyle = s.color;
      g.fillStyle = s.color;
    }
    const widthAt = p => s.pressure ? s.width * (0.45 + 1.1 * p[2]) : s.width;

    if (pts.length === 1) {
      g.beginPath();
      g.arc(pts[0][0], pts[0][1], widthAt(pts[0]) / 2, 0, Math.PI * 2);
      g.fill();
    } else if (s.poly) {
      // 도형: 꼭짓점을 그대로 잇는다
      g.lineWidth = s.width;
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      if (pts.length > 2) g.closePath();
      g.stroke();
    } else if (!s.pressure) {
      // 굵기가 일정한 선: 한 번에 그려야 형광펜이 겹쳐 진해지지 않는다
      g.lineWidth = s.width;
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      const last = pts[pts.length - 1];
      g.lineTo(last[0], last[1]);
      g.stroke();
    } else {
      // 필압: 조각마다 굵기를 바꿔 그린다
      let px = pts[0][0], py = pts[0][1];
      for (let i = 1; i < pts.length; i++) {
        const cur = pts[i], prev = pts[i - 1];
        const mx = (prev[0] + cur[0]) / 2, my = (prev[1] + cur[1]) / 2;
        g.lineWidth = (widthAt(prev) + widthAt(cur)) / 2;
        g.beginPath();
        g.moveTo(px, py);
        g.quadraticCurveTo(prev[0], prev[1], mx, my);
        g.stroke();
        px = mx; py = my;
      }
      const last = pts[pts.length - 1];
      g.lineWidth = widthAt(last);
      g.beginPath(); g.moveTo(px, py); g.lineTo(last[0], last[1]); g.stroke();
    }
    g.restore();
  }

  undo() {
    const a = this.actions.pop();
    if (!a) return;
    if (a.type === 'clear') this.strokes = a.prev;
    else this.strokes.pop();
    this.redraw();
    this.refreshUI();
    if (this.onChange) this.onChange();
  }

  clear() {
    if (!this.strokes.length) return;
    this.actions.push({ type: 'clear', prev: this.strokes });
    this.strokes = [];
    this.view = { s: 1, x: 0, y: 0 };
    if (this.paper) { this.clampView(); this.drawGrid(); }
    this.redraw();
    this.refreshUI();
    if (this.onChange) this.onChange();
  }

  setStrokes(strokes) {
    this.strokes = (strokes || []).slice();
    this.actions = [];
    this.view = { s: 1, x: 0, y: 0 };
    if (this.paper) { this.clampView(); this.drawGrid(); }
    this.redraw();
    this.refreshUI();
  }

  isEmpty() { return !this.strokes.some(s => s.tool !== 'eraser'); }

  /** 그린 부분만 잘라 흰 바탕 PNG로 (지운 자리 반영) */
  toBlob() { return Board.renderBlob(this.strokes, PenPrefs.grid); }

  static renderBlob(strokes, grid) {
    const ink = strokes.filter(s => s.tool !== 'eraser');
    if (!ink.length) return Promise.resolve(null);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of ink) for (const p of s.pts) {
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
    }
    const pad = 24;
    x0 = Math.floor(x0 - pad); y0 = Math.floor(y0 - pad); x1 = Math.ceil(x1 + pad); y1 = Math.ceil(y1 + pad);
    const w = Math.max(40, x1 - x0), hgt = Math.max(40, y1 - y0);
    const k = Math.min(2, Math.sqrt(12000000 / (w * hgt)));
    // 잉크 층(지우개 반영)을 따로 그린 뒤 흰 바탕 위에 얹는다
    const inkLayer = document.createElement('canvas');
    inkLayer.width = Math.round(w * k); inkLayer.height = Math.round(hgt * k);
    const g = inkLayer.getContext('2d');
    g.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
    for (const s of strokes) Board.drawStroke(g, s);
    const out = document.createElement('canvas');
    out.width = inkLayer.width; out.height = inkLayer.height;
    const o = out.getContext('2d');
    o.fillStyle = '#fff';
    o.fillRect(0, 0, out.width, out.height);
    if (grid) {
      o.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
      Board.paintGrid(o, x1, y1);
      o.setTransform(1, 0, 0, 1, 0, 0);
    }
    o.drawImage(inkLayer, 0, 0);
    return new Promise(res => out.toBlob(b => { inkLayer.width = inkLayer.height = 0; res(b); }, 'image/png'));
  }

  destroy() {
    this.ro.disconnect();
    document.removeEventListener('pointerdown', this.closeShapeMenu);
    this.shapeMenu.remove();
    cancelAnimationFrame(this.raf);
    for (const c of [this.canvas, this.live, this.gridCanvas]) { c.width = c.height = 0; }
    this.el.remove();
  }
}
