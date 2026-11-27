/* 공부 학습기 웹 — 문제 풀기 (시험·연습, 채점, 연습장, 넘겨서 이동) */
'use strict';

const Quiz = {
  active: null,
  open(questions, opts) {
    if (!questions || !questions.length) return;
    if (Quiz.active) Quiz.active.destroy(true);
    Quiz.active = new QuizSession(questions, opts || {});
  },
};

class QuizSession {
  constructor(questions, { mode = 'practice', title = '', setId = null }) {
    this.qs = questions.slice();
    this.mode = mode;
    this.title = title;
    const setIds = new Set(this.qs.map(q => q.setId));
    this.setId = setId && setIds.size === 1 ? setId : (setIds.size === 1 ? [...setIds][0] : null);
    this.multiSet = setIds.size > 1;
    this.idx = 0;
    this.answers = new Map();     // 문항id → { text, strokes }
    this.graded = new Map();      // 연습: 문항id → 결과
    this.selfGrading = false;     // 연습: 모범답안 보고 채점 중
    this.startedAt = Date.now();
    this.wide = this.isWide();
    this.scratchOpen = this.wide;
    this.rightPane = 'answer';    // 넓은 화면 그림 문항: answer | scratch
    this.narrowPane = 'question'; // 좁은 화면 그림 문항: question | answer
    this.closing = false;
    this.finished = false;

    this.scratch = new Board({ hint: '연습장 · 문제를 넘기면 새 연습장이 열려요' });
    this.answerBoard = null;

    this.root = h('div', { class: 'quiz' });
    this.bar = h('div', { class: 'quiz-bar' });
    this.meta = h('div', { class: 'quiz-meta' });
    this.prog = h('div', { class: 'quiz-progress' });
    this.body = h('div', { class: 'quiz-body' });
    this.foot = h('div', { class: 'quiz-foot' });
    this.root.append(this.bar, this.meta, this.prog, this.body, this.foot);
    document.body.append(this.root);
    document.body.classList.add('quiz-open');

    this.onPop = () => {
      if (this.closing) return;
      history.pushState({ quiz: 1 }, '');
      this.askStop();
    };
    history.pushState({ quiz: 1 }, '');
    window.addEventListener('popstate', this.onPop);
    this.onResize = () => {
      const w = this.isWide();
      if (w !== this.wide) { this.wide = w; this.scratchOpen = w; this.render(); }
    };
    window.addEventListener('resize', this.onResize);
    this.render();
  }

  isWide() { return window.innerWidth >= 740; }
  get q() { return this.qs[this.idx]; }
  answerOf(q) {
    if (!this.answers.has(q.id)) this.answers.set(q.id, { text: '', strokes: [] });
    return this.answers.get(q.id);
  }
  hasAnswer(q) {
    const a = this.answers.get(q.id);
    if (!a) return false;
    return a.text.trim() !== '' || a.strokes.some(s => s.tool !== 'eraser');
  }
  unansweredCount() {
    return this.qs.filter(q => this.mode === 'practice' ? !this.graded.has(q.id) : !this.hasAnswer(q)).length;
  }

  /* ---------- 화면 ---------- */

  render() {
    this.renderBar();
    this.renderMeta();
    this.renderProgress();
    this.renderBody();
    this.renderFoot();
  }

  renderBar() {
    const scratchLabel = this.wide ? (this.scratchOpen ? '연습장 닫기' : '연습장') : '연습장';
    const showScratchBtn = !(this.wide && this.q.type === 'drawing');
    this.bar.replaceChildren(
      h('button', { class: 'link danger-text', onclick: () => this.askStop() }, '중단'),
      h('div', { class: 'quiz-title' },
        h('b', null, this.title || '문제 풀기'),
        h('span', null, `${this.mode === 'exam' ? '시험' : '연습'} · ${this.idx + 1} / ${this.qs.length}`)),
      h('div', { class: 'quiz-bar-right' },
        showScratchBtn ? h('button', { class: 'btn small' + (this.wide && this.scratchOpen ? ' on' : ''), onclick: () => this.toggleScratch() }, UI.icon('pencil'), scratchLabel) : null,
        h('button', { class: 'btn small', onclick: () => this.openNavigator() }, UI.icon('gridnav'), '문항')));
  }

  renderMeta() {
    const q = this.q;
    const set = S.sets.get(q.setId);
    this.meta.replaceChildren(
      h('div', { class: 'quiz-qnum' },
        h('b', null, `${q.number}번`),
        this.multiSet && set ? h('span', { class: 'muted' }, set.title) : null,
        q.inWrong ? Badge('오답노트', 'orange') : null,
        q.attempts === 0 ? Badge('처음 푸는 문제', 'blue') : null),
      QuestionTools(q, () => { DB.save('questions', q); this.renderMeta(); }));
  }

  renderProgress() {
    const done = this.qs.length - this.unansweredCount();
    const left = this.unansweredCount();
    const pct = Math.round(done / this.qs.length * 100);
    this.prog.replaceChildren(
      h('div', { class: 'bar' }, h('div', { class: 'fill', style: `width:${pct}%` })),
      h('div', { class: 'prog-text' },
        h('span', null, this.mode === 'practice' ? `채점 ${done} / ${this.qs.length}` : `답한 문제 ${done} / ${this.qs.length}`),
        left ? h('button', { class: 'link', onclick: () => this.jumpUnanswered() }, `안 푼 문제 ${left}개 →`) : h('span', { class: 'ok-text' }, '모두 풀었어요')));
  }

  renderBody() {
    const q = this.q;
    if (this.answerBoard) { this.answerBoard.destroy(); this.answerBoard = null; }
    const left = h('div', { class: 'quiz-pane left' });
    const right = h('div', { class: 'quiz-pane right' });
    this.attachSwipe(left);

    const isDrawing = q.type === 'drawing';
    const graded = this.graded.get(q.id);

    if (isDrawing) {
      this.answerBoard = new Board({
        hint: '여기에 답안을 그려요',
        strokes: this.answerOf(q).strokes,
        onChange: () => { this.answerOf(q).strokes = this.answerBoard.strokes.slice(); this.renderProgress(); this.renderFoot(); },
      });
    }

    if (this.wide) {
      put(left, this.questionImage(q));
      if (!isDrawing) put(left, this.answerArea(q, graded));
      else put(left, h('div', { class: 'hint-box' }, '답안은 오른쪽에 그려요.'), this.feedback(q, graded));
      if (isDrawing) {
        const seg = Segmented([['answer', '답안 그리기'], ['scratch', '연습장']], this.rightPane, v => { this.rightPane = v; this.renderBody(); });
        put(right, seg, this.rightPane === 'answer' ? this.answerBoard.el : this.scratch.el);
        this.body.className = 'quiz-body split';
      } else if (this.scratchOpen) {
        put(right, this.scratch.el);
        this.body.className = 'quiz-body split';
      } else {
        this.body.className = 'quiz-body';
      }
    } else {
      this.body.className = 'quiz-body';
      if (isDrawing) {
        put(left, Segmented([['question', '문제 보기'], ['answer', '답안 그리기']], this.narrowPane, v => { this.narrowPane = v; this.renderBody(); }));
        if (this.narrowPane === 'answer') {
          left.classList.add('board-pane');
          put(left, this.answerBoard.el);
        } else {
          put(left, this.questionImage(q), this.feedback(q, graded));
        }
      } else {
        put(left, this.questionImage(q), this.answerArea(q, graded));
      }
    }
    this.body.replaceChildren(left);
    if (this.body.classList.contains('split')) this.body.append(right);
    if (this.selfGrading && !graded) this.showSelfGrade(left);
  }

  questionImage(q) {
    const img = blobImg('img:' + q.id, { class: 'quiz-img', draggable: 'false' });
    const wrap = h('div', { class: 'quiz-img-wrap' }, img);
    let lastTap = 0;
    img.addEventListener('pointerup', e => {
      if (e.pointerType === 'pen') return;
      const now = Date.now();
      if (now - lastTap < 320) wrap.classList.toggle('zoomed');
      lastTap = now;
    });
    return wrap;
  }

  answerArea(q, graded) {
    const a = this.answerOf(q);
    const locked = !!graded;
    let input;
    if (q.type === 'choice') {
      input = h('div', { class: 'choice-row' }, Array.from({ length: q.choiceCount }, (_, i) => String(i + 1)).map(v =>
        h('button', {
          class: 'choice' + (a.text === v ? ' on' : '') + (locked && String(q.answer).split('|').includes(v) ? ' key' : ''),
          disabled: locked,
          onclick: () => { a.text = a.text === v ? '' : v; this.renderBody(); this.renderProgress(); this.renderFoot(); },
        }, circled(Number(v)))));
    } else {
      const field = h('input', { class: 'input answer-input', value: a.text, placeholder: '답을 적어요', disabled: locked, autocomplete: 'off', autocapitalize: 'off' });
      field.addEventListener('input', () => { a.text = field.value; this.renderProgress(); this.renderFoot(); });
      field.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        field.blur();
        if (this.mode === 'practice' && !graded) this.gradeCurrent(); else this.step(1);
      });
      input = h('div', { class: 'short-row' }, field);
    }
    return h('div', { class: 'answer-area' }, h('div', { class: 'answer-label' }, q.type === 'choice' ? '답 고르기' : '답 쓰기'), input, this.feedback(q, graded));
  }

  feedback(q, graded) {
    if (!graded) return null;
    const keyText = q.type === 'drawing' ? '' : (M.hasKey(q) ? Grader.display(q.answer, q.type) : '');
    const box = h('div', { class: 'feedback ' + graded },
      h('b', null, graded === 'correct' ? '정답이에요!' : graded === 'partial' ? '부분 정답이에요' : graded === 'unanswered' ? '답을 쓰지 않았어요' : '틀렸어요'),
      graded !== 'correct' && keyText ? h('span', null, ` 정답: ${keyText}`) : null,
      graded !== 'correct' ? h('div', { class: 'small' }, '오답노트에 넣었어요.') : (q.inWrong ? h('div', { class: 'small' }, `한 번 더 맞히면 오답노트에서 빠져요.`) : null));
    if (q.type === 'drawing' && q.hasModel) {
      box.append(h('details', { class: 'model-details' }, h('summary', null, '모범답안 보기'), blobImg('model:' + q.id, { class: 'answer-img' })));
    }
    return box;
  }

  renderFoot() {
    const last = this.idx === this.qs.length - 1;
    const q = this.q;
    let center;
    if (this.mode === 'practice') {
      const graded = this.graded.get(q.id);
      center = graded
        ? h('span', { class: 'foot-result ' + graded }, RESULT_LABELS[graded])
        : h('button', { class: 'btn primary', onclick: () => this.gradeCurrent() }, '채점하기');
    } else {
      center = h('button', { class: 'btn' + (this.unansweredCount() === 0 ? ' primary' : ''), onclick: () => this.submitExam() }, '제출하고 채점');
    }
    this.foot.replaceChildren(
      h('button', { class: 'btn', disabled: this.idx === 0, onclick: () => this.step(-1) }, UI.icon('back'), '이전'),
      center,
      last && this.mode === 'practice'
        ? h('button', { class: 'btn primary', onclick: () => this.finishPractice() }, '마치기')
        : h('button', { class: 'btn', disabled: last, onclick: () => this.step(1) }, '다음', UI.icon('chev')));
  }

  /* ---------- 이동 ---------- */

  async goTo(i, dir = 0) {
    if (i < 0 || i >= this.qs.length || i === this.idx) return;
    await this.saveScratch();
    this.idx = i;
    this.selfGrading = false;
    this.narrowPane = 'question';
    this.rightPane = 'answer';
    this.render();
    if (dir) {
      this.body.classList.add(dir > 0 ? 'enter-right' : 'enter-left');
      setTimeout(() => this.body.classList.remove('enter-right', 'enter-left'), 260);
    }
  }

  step(d) { this.goTo(this.idx + d, d); }

  jumpUnanswered() {
    const n = this.qs.length;
    for (let k = 1; k <= n; k++) {
      const j = (this.idx + k) % n;
      const q = this.qs[j];
      const open = this.mode === 'practice' ? !this.graded.has(q.id) : !this.hasAnswer(q);
      if (open) { this.goTo(j, j > this.idx ? 1 : -1); return; }
    }
  }

  /** 손가락으로 옆으로 밀면 이전·다음 문제 (펜은 무시)
   *  포인터 이벤트는 브라우저가 스크롤로 가져가면 취소되므로 터치 이벤트로 본다 */
  attachSwipe(el) {
    let start = null;
    el.addEventListener('touchstart', e => {
      const t = e.touches[0];
      if (e.touches.length !== 1 || t.touchType === 'stylus' || e.target.closest('.board, input, textarea, .zoomed')) { start = null; return; }
      start = { x: t.clientX, y: t.clientY, time: Date.now() };
    }, { passive: true });
    el.addEventListener('touchmove', e => { if (e.touches.length > 1) start = null; }, { passive: true });
    el.addEventListener('touchend', e => {
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x, dy = t.clientY - start.y;
      const quick = Date.now() - start.time < 700;
      start = null;
      if (quick && Math.abs(dx) > 70 && Math.abs(dy) < Math.abs(dx) * 0.6) this.step(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  /** 연습장: 문제를 떠날 때 저장하고 비운다 */
  async saveScratch() {
    const q = this.q;
    if (!this.scratch.isEmpty()) {
      const blob = await this.scratch.toBlob();
      if (blob) {
        await DB.putBlob('scratch:' + q.id, blob);
        q.hasScratch = true;
        DB.save('questions', q);
      }
    }
    this.scratch.setStrokes([]);
  }

  toggleScratch() {
    if (this.wide) {
      this.scratchOpen = !this.scratchOpen;
      this.renderBar();
      this.renderBody();
      return;
    }
    // 좁은 화면: 문제를 위에 작게, 아래에 연습장
    const panel = h('div', { class: 'scratch-full' },
      h('div', { class: 'scratch-head' },
        h('b', null, `${this.q.number}번 연습장`),
        h('button', { class: 'btn small primary', onclick: () => { panel.remove(); this.renderBody(); } }, '연습장 닫기')),
      h('div', { class: 'scratch-question' }, blobImg('img:' + this.q.id, { class: 'quiz-img' })),
      h('div', { class: 'scratch-board' }, this.scratch.el));
    this.root.append(panel);
  }

  openNavigator() {
    const grid = h('div', { class: 'nav-grid' }, this.qs.map((q, i) => {
      const graded = this.graded.get(q.id);
      const answered = this.hasAnswer(q);
      return h('button', {
        class: 'nav-cell' + (i === this.idx ? ' current' : '') + (graded ? ' ' + graded : answered ? ' answered' : ''),
        onclick: () => { s.close(); this.goTo(i, i > this.idx ? 1 : -1); },
      },
      h('b', null, q.number),
      h('small', null, `${q.points}점` + (q.difficulty ? ' · ' + DIFF_LABELS[q.difficulty] : '')),
      q.flagged ? h('i', { class: 'nav-flag' }) : null);
    }));
    const legend = h('div', { class: 'nav-legend' },
      this.mode === 'practice'
        ? [h('span', { class: 'lg correct' }, '정답'), h('span', { class: 'lg wrong' }, '오답'), h('span', { class: 'lg partial' }, '부분'), h('span', { class: 'lg' }, '안 푼 문제')]
        : [h('span', { class: 'lg answered' }, '답함'), h('span', { class: 'lg' }, '안 푼 문제')]);
    const s = UI.sheet('문항 이동', h('div', null, legend, grid,
      this.mode === 'exam' ? h('div', { class: 'sheet-buttons' }, h('button', { class: 'btn primary', onclick: () => { s.close(); this.submitExam(); } }, '제출하고 채점')) : null), { wide: true });
  }

  /* ---------- 연습: 한 문제씩 채점 ---------- */

  gradeCurrent() {
    const q = this.q;
    if (this.graded.has(q.id)) return;
    if (!this.hasAnswer(q)) {
      UI.toast(q.type === 'drawing' ? '먼저 답안을 그려 주세요' : '먼저 답을 골라 주세요');
      return;
    }
    if (M.needsSelfGrade(q)) {
      this.selfGrading = true;
      if (!this.wide && q.type === 'drawing') this.narrowPane = 'question';
      this.renderBody();
      return;
    }
    this.record(q, Grader.autoGrade(q, this.answerOf(q).text));
  }

  showSelfGrade(container) {
    const q = this.q;
    container.append(SelfGradePanel(q, this.answerOf(q), result => { this.selfGrading = false; this.record(q, result); }));
    setTimeout(() => container.lastChild.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  async record(q, result) {
    const a = this.answerOf(q);
    Grader.apply(result, q, a.text);
    await this.saveDrawing(q);
    DB.save('questions', q);
    this.graded.set(q.id, result);
    this.render();
  }

  async saveDrawing(q) {
    if (q.type !== 'drawing') return;
    const a = this.answerOf(q);
    if (!a.strokes.some(s => s.tool !== 'eraser')) return;
    const board = this.answerBoard && this.q === q ? this.answerBoard : null;
    let blob = board ? await board.toBlob() : null;
    if (!blob) blob = await strokesToBlob(a.strokes);
    if (blob) { await DB.putBlob('draw:' + q.id, blob); q.hasDraw = true; }
  }

  async finishPractice() {
    await this.saveScratch();
    if (this.unansweredCount() > 0 && this.graded.size < this.qs.length) {
      const ok = await UI.confirm(`채점하지 않은 문제가 ${this.unansweredCount()}개 있어요. 마칠까요?`, { ok: '마치기' });
      if (!ok) return;
    }
    const items = this.qs.filter(q => this.graded.has(q.id)).map(q => ({ q, result: this.graded.get(q.id), answer: this.answerOf(q).text }));
    if (!items.length) { this.destroy(); return; }
    this.showResult(items, this.saveSession(items));
  }

  /* ---------- 시험: 제출 ---------- */

  async submitExam() {
    const left = this.unansweredCount();
    const ok = await UI.confirm(left ? `안 푼 문제가 ${left}개 있어요. 제출할까요?` : '제출하고 채점할까요?', {
      ok: '제출', detail: left ? '안 푼 문제는 틀린 것으로 처리되고 오답노트에 들어가요.' : '',
    });
    if (!ok) return;
    await this.saveScratch();

    const items = this.qs.map(q => ({ q, answer: this.answerOf(q).text, result: null }));
    // 정답이 있는 문항은 자동 채점
    for (const it of items) {
      if (!this.hasAnswer(it.q)) it.result = 'unanswered';
      else if (!M.needsSelfGrade(it.q)) it.result = Grader.autoGrade(it.q, it.answer);
    }
    // 그림·서술 / 정답 없는 문항은 모범답안 보고 직접
    const pending = items.filter(it => !it.result);
    if (pending.length) {
      const done = await this.selfGradeFlow(pending);
      if (!done) return;
    }
    for (const it of items) {
      Grader.apply(it.result, it.q, it.answer);
      await this.saveDrawing(it.q);
    }
    await DB.save('questions', ...items.map(it => it.q));
    this.showResult(items, this.saveSession(items));
  }

  selfGradeFlow(pending) {
    return new Promise(resolve => {
      let i = 0;
      const panel = h('div', { class: 'selfgrade-full' });
      this.root.append(panel);
      const show = () => {
        const it = pending[i];
        panel.replaceChildren(
          h('div', { class: 'scratch-head' },
            h('b', null, `직접 채점 ${i + 1} / ${pending.length} · ${it.q.number}번`),
            h('button', { class: 'btn small', onclick: () => { panel.remove(); resolve(false); } }, '취소')),
          h('div', { class: 'selfgrade-scroll' },
            h('div', { class: 'quiz-img-wrap' }, blobImg('img:' + it.q.id, { class: 'quiz-img' })),
            SelfGradePanel(it.q, this.answerOf(it.q), result => {
              it.result = result;
              i++;
              if (i >= pending.length) { panel.remove(); resolve(true); } else show();
            })));
      };
      show();
    });
  }

  saveSession(items) {
    const count = r => items.filter(it => it.result === r).length;
    const earned = items.reduce((a, it) => a + Grader.earned(it.result, it.q.points), 0);
    const possible = items.reduce((a, it) => a + it.q.points, 0);
    const wrongNums = items.filter(it => it.result !== 'correct').map(it => it.q.number + '번');
    const session = {
      id: newId(), date: Date.now(), title: this.title, mode: this.mode, setId: this.setId,
      total: items.length, correct: count('correct'), partial: count('partial'), wrong: count('wrong'), unanswered: count('unanswered'),
      earned, possible, seconds: (Date.now() - this.startedAt) / 1000,
      wrongSummary: wrongNums.length > 8 ? wrongNums.slice(0, 8).join(', ') + ` 외 ${wrongNums.length - 8}` : wrongNums.join(', '),
    };
    DB.save('sessions', session);
    Storage.requestPersist();
    return session;
  }

  showResult(items, session) {
    this.finished = true;
    const pct = session.possible ? Math.round(session.earned / session.possible * 100) : 0;
    const wrongItems = items.filter(it => it.result !== 'correct');
    const list = h('div', { class: 'card' }, items.map(it => h('button', { class: 'row', onclick: () => QuestionSheet(it.q) },
      h('span', { class: 'result-dot ' + it.result }, it.result === 'correct' ? '○' : it.result === 'partial' ? '△' : '✕'),
      h('span', { class: 'row-main' },
        h('span', { class: 'row-title' }, `${it.q.number}번 · ${RESULT_LABELS[it.result]}`),
        h('span', { class: 'row-sub' }, it.q.type === 'drawing' ? '그림 답안' : `내 답 ${Grader.display(it.answer, it.q.type)}` + (M.hasKey(it.q) ? ` · 정답 ${Grader.display(it.q.answer, it.q.type)}` : ''))),
      h('span', { class: 'muted' }, `${Grader.pointsText(Grader.earned(it.result, it.q.points))}/${it.q.points}점`))));
    const view = h('div', { class: 'result-view' },
      h('div', { class: 'result-hero' },
        h('div', { class: 'score' }, Grader.pointsText(session.earned), h('small', null, ` / ${session.possible}점`)),
        h('div', { class: 'pct' }, `${pct}%`),
        h('div', { class: 'counts' }, `정답 ${session.correct} · 부분 ${session.partial} · 오답 ${session.wrong} · 안 씀 ${session.unanswered}`),
        h('div', { class: 'muted' }, `걸린 시간 ${fmtDuration(session.seconds)}`),
        wrongItems.length ? h('div', { class: 'small' }, `틀린 ${wrongItems.length}문항은 오답노트에 들어갔어요.`) : h('div', { class: 'ok-text' }, '모두 맞혔어요!')),
      h('div', { class: 'btn-row wide' },
        wrongItems.length ? h('button', { class: 'btn primary', onclick: () => { const qs = wrongItems.map(it => it.q); const t = this.title; this.destroy(true); App.render(); Quiz.open(qs, { mode: 'practice', title: t + ' · 틀린 문제' }); } }, '틀린 문제 다시 풀기') : null,
        h('button', { class: 'btn', onclick: () => this.destroy() }, '닫기')),
      h('h2', { class: 'section-title' }, '문항별 결과'),
      list);
    this.bar.replaceChildren(h('span'), h('div', { class: 'quiz-title' }, h('b', null, '채점 결과'), h('span', null, this.title)), h('button', { class: 'link', onclick: () => this.destroy() }, '닫기'));
    this.meta.replaceChildren();
    this.prog.replaceChildren();
    this.foot.replaceChildren();
    this.body.className = 'quiz-body result';
    this.body.replaceChildren(view);
  }

  /* ---------- 끝내기 ---------- */

  async askStop() {
    if (this.finished) { this.destroy(); return; }
    const practiceDone = this.mode === 'practice' && this.graded.size > 0;
    const ok = await UI.confirm('풀이를 중단할까요?', {
      ok: '중단하기', danger: true, cancel: '계속 풀기',
      detail: practiceDone ? '지금까지 채점한 문제는 기록에 남아요.' : (this.mode === 'exam' ? '제출하지 않은 답은 저장되지 않아요.' : ''),
    });
    if (!ok) return;
    await this.saveScratch();
    if (practiceDone) {
      const items = this.qs.filter(q => this.graded.has(q.id)).map(q => ({ q, result: this.graded.get(q.id), answer: this.answerOf(q).text }));
      this.saveSession(items);
    }
    this.destroy();
  }

  destroy(silent) {
    this.closing = true;
    window.removeEventListener('popstate', this.onPop);
    window.removeEventListener('resize', this.onResize);
    if (this.answerBoard) this.answerBoard.destroy();
    this.scratch.destroy();
    this.root.remove();
    document.body.classList.remove('quiz-open');
    Quiz.active = null;
    if (!silent && history.state && history.state.quiz) history.back();
    if (!silent) setTimeout(() => App.render(), 30);
  }
}

/** 모범답안과 내 답안을 보고 직접 채점 */
function SelfGradePanel(q, answer, onGrade) {
  const mine = q.type === 'drawing' || answer.strokes.some(s => s.tool !== 'eraser')
    ? h('div', { class: 'mine-drawing' })
    : h('div', { class: 'mine-text' }, answer.text.trim() || '—');
  if (mine.classList.contains('mine-drawing')) {
    strokesToBlob(answer.strokes).then(b => {
      if (b) mine.append(h('img', { class: 'answer-img', src: URL.createObjectURL(b) }));
      else mine.append(h('span', { class: 'muted' }, '그린 답안이 없어요'));
    });
  }
  const model = q.type === 'drawing'
    ? (q.hasModel ? blobImg('model:' + q.id, { class: 'answer-img' }) : h('div', { class: 'muted' }, '모범답안이 없어요. OMR 답안지에서 넣을 수 있어요.'))
    : (M.hasKey(q) ? h('div', { class: 'mine-text' }, Grader.display(q.answer, q.type)) : h('div', { class: 'muted' }, '정답이 입력되지 않았어요.'));
  return h('div', { class: 'selfgrade' },
    h('h4', null, '모범답안'), model,
    h('h4', null, '내 답안'), mine,
    h('div', { class: 'grade-buttons' },
      h('button', { class: 'btn grade correct', onclick: () => onGrade('correct') }, '○ 맞음'),
      h('button', { class: 'btn grade partial', onclick: () => onGrade('partial') }, '△ 부분 정답'),
      h('button', { class: 'btn grade wrong', onclick: () => onGrade('wrong') }, '✕ 틀림')));
}

/** 판 없이 획 기록만으로 그림 만들기 */
function strokesToBlob(strokes) { return Board.renderBlob(strokes, false); }
