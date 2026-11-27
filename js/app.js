/* 공부 학습기 웹 — 화면 (홈, 폴더, 문제집, 정답 입력, 모아보기, 설정·백업) */
'use strict';

const APP_VERSION = '1.0.0';
const root = () => document.getElementById('app');

/* ---------- 이동 ---------- */

function go(path) { location.hash = path; }
function back(fallback) {
  if (history.length > 1 && App.navDepth > 0) history.back();
  else go(fallback || '/');
}

const App = {
  navDepth: 0,
  async start() {
    try {
      await DB.loadAll();
    } catch (e) {
      root().append(h('div', { class: 'fatal' }, '저장 공간을 열지 못했어요. 사파리의 개인정보 보호 브라우징을 끄고 다시 열어 주세요.', h('pre', null, String(e))));
      return;
    }
    window.addEventListener('hashchange', () => { App.navDepth++; App.render(); });
    App.render();
    Storage.check();
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  },

  render() {
    const path = (location.hash || '#/').slice(1);
    const parts = path.split('/').filter(Boolean);
    const el = root();
    el.innerHTML = '';
    window.scrollTo(0, 0);
    let view;
    try {
      if (parts[0] === 'folder' && S.folders.get(parts[1])) view = FolderView(S.folders.get(parts[1]));
      else if (parts[0] === 'set' && S.sets.get(parts[1]) && parts[2] === 'key') view = KeyEditorView(S.sets.get(parts[1]));
      else if (parts[0] === 'set' && S.sets.get(parts[1])) view = SetView(S.sets.get(parts[1]));
      else if (parts[0] === 'collection') view = CollectionView(parts[1], parts[2] || null);
      else view = HomeView();
    } catch (e) {
      console.error(e);
      view = h('div', { class: 'fatal' }, '화면을 그리지 못했어요.', h('pre', null, e.stack || String(e)));
    }
    el.append(view);
  },

  refresh() { if (!Quiz.active) App.render(); },
};

/* ---------- 공용 조각 ---------- */

function TopBar({ title, backTo, backLabel, actions = [] }) {
  return h('header', { class: 'topbar' },
    h('div', { class: 'topbar-left' },
      backTo !== undefined ? h('button', { class: 'link back', onclick: () => back(backTo) }, UI.icon('back'), backLabel || '뒤로') : null),
    h('div', { class: 'topbar-title' }, title),
    h('div', { class: 'topbar-right' }, actions));
}

function Section(title, ...content) {
  return h('section', { class: 'section' }, title ? h('h2', { class: 'section-title' }, title) : null, h('div', { class: 'card' }, ...content));
}

function Badge(text, kind) { return h('span', { class: 'badge ' + (kind || '') }, text); }

function DiffBadge(level) { return level ? h('span', { class: 'diff ' + DIFF_CLASS[level] }, DIFF_LABELS[level]) : null; }

function CountRow(label, count, icon, onClick, kind) {
  return h('button', { class: 'row', onclick: onClick, disabled: !count },
    h('span', { class: 'row-icon ' + (kind || '') }, UI.icon(icon)),
    h('span', { class: 'row-main' }, label),
    h('span', { class: 'row-count' }, count + '문항'),
    UI.icon('chev'));
}

function CollectionRows(scopeId) {
  const st = M.stats(M.questionsInScope(scopeId));
  const suffix = scopeId ? '/' + scopeId : '';
  return [
    CountRow('오답노트', st.wrong, 'wrongnote', () => go('/collection/wrong' + suffix), 'orange'),
    CountRow('관심문제', st.flagged, 'flag', () => go('/collection/flag' + suffix), 'purple'),
    CountRow('난이도별 모음', st.rated, 'level', () => go('/collection/diff' + suffix), 'blue'),
  ];
}

function SetRow(set) {
  const qs = M.questionsOf(set.id);
  const st = M.stats(qs);
  const sameTitle = [...S.sets.values()].filter(s => s.title === set.title).length > 1;
  return h('div', { class: 'row set-row' },
    h('button', { class: 'row-click', onclick: () => go('/set/' + set.id) },
      h('span', { class: 'row-icon doc' }, UI.icon('doc')),
      h('span', { class: 'row-main' },
        h('span', { class: 'row-title' }, set.title),
        h('span', { class: 'row-sub' }, `${fmtDate(set.createdAt)} 추가 · ${st.total}문항` + (sameTitle ? '' : '')),
        h('span', { class: 'badges' },
          st.missing ? Badge(`정답 미입력 ${st.missing}`, 'gray') : null,
          st.unsolved ? Badge(`안 푼 문제 ${st.unsolved}`, 'blue') : null,
          st.wrong ? Badge(`오답노트 ${st.wrong}`, 'orange') : null,
          st.flagged ? Badge(`관심문제 ${st.flagged}`, 'purple') : null))),
    h('button', { class: 'icon-btn', title: '더보기', onclick: () => SetMenu(set) }, UI.icon('more')));
}

function SetMenu(set) {
  UI.actions(set.title, [
    { label: '이름 바꾸기', onClick: async () => {
      const v = await UI.prompt('문제집 이름', set.title);
      if (v && v.trim()) { set.title = v.trim(); await DB.save('sets', set); App.refresh(); }
    } },
    { label: '폴더로 옮기기', onClick: () => MoveSetMenu(set) },
    { label: '문제집 삭제', danger: true, onClick: async () => {
      const ok = await UI.confirm(`'${set.title}'을(를) 삭제할까요?`, { ok: '삭제', danger: true, detail: '문제, 정답, 학습 기록이 모두 지워지고 되돌릴 수 없어요.' });
      if (!ok) return;
      await M.deleteSet(set);
      UI.toast('삭제했어요');
      if (location.hash.includes(set.id)) back('/'); else App.refresh();
    } },
  ]);
}

function MoveSetMenu(set) {
  const folders = [];
  for (const top of M.childFolders(null)) {
    folders.push(top);
    folders.push(...M.childFolders(top.id));
  }
  UI.actions('어느 폴더로 옮길까요?', [
    { label: '폴더 없음 (홈)', selected: !set.folderId, onClick: () => moveSet(set, null) },
    ...folders.map(f => ({ label: M.folderPath(f), selected: set.folderId === f.id, onClick: () => moveSet(set, f.id) })),
  ]);
}

async function moveSet(set, folderId) {
  set.folderId = folderId;
  await DB.save('sets', set);
  UI.toast(folderId ? `'${S.folders.get(folderId).name}' 폴더로 옮겼어요` : '홈으로 옮겼어요');
  App.refresh();
}

function FolderRow(folder) {
  const kids = M.childFolders(folder.id);
  const setCount = [...S.sets.values()].filter(s => s.folderId === folder.id || kids.some(k => k.id === s.folderId)).length;
  return h('div', { class: 'row set-row' },
    h('button', { class: 'row-click', onclick: () => go('/folder/' + folder.id) },
      h('span', { class: 'row-icon', style: `color:${FOLDER_COLORS[folder.color] || FOLDER_COLORS.blue}` }, UI.icon('folder')),
      h('span', { class: 'row-main' },
        h('span', { class: 'row-title' }, folder.name),
        h('span', { class: 'row-sub' }, (kids.length ? `하위 폴더 ${kids.length} · ` : '') + `문제집 ${setCount}`))),
    h('button', { class: 'icon-btn', title: '더보기', onclick: () => FolderMenu(folder) }, UI.icon('more')));
}

function FolderMenu(folder) {
  UI.actions(folder.name, [
    { label: '이름·색 바꾸기', onClick: () => FolderEditor(folder, folder.parentId) },
    { label: '폴더 삭제', danger: true, onClick: async () => {
      const ok = await UI.confirm(`'${folder.name}' 폴더를 삭제할까요?`, {
        ok: '삭제', danger: true,
        detail: '안에 있는 문제집은 지워지지 않고 ' + (folder.parentId ? '상위 폴더로' : '홈으로') + ' 옮겨져요. 하위 폴더는 맨 위 폴더가 돼요.',
      });
      if (!ok) return;
      await M.deleteFolder(folder);
      if (location.hash.includes(folder.id)) back('/'); else App.refresh();
    } },
  ]);
}

function FolderEditor(folder, parentId) {
  const isNew = !folder;
  let color = folder ? folder.color : 'blue';
  const name = h('input', { class: 'input', value: folder ? folder.name : '', placeholder: '예: 수학, 1학기 기말' });
  const dots = h('div', { class: 'color-dots' }, Object.entries(FOLDER_COLORS).map(([k, c]) =>
    h('button', { class: 'dot' + (k === color ? ' on' : ''), style: `background:${c}`, onclick: e => {
      color = k;
      dots.querySelectorAll('.dot').forEach(d => d.classList.remove('on'));
      e.currentTarget.classList.add('on');
    } })));
  const parent = parentId ? S.folders.get(parentId) : null;
  const save = async () => {
    const v = name.value.trim();
    if (!v) { UI.toast('폴더 이름을 적어 주세요'); return; }
    if (isNew) await DB.save('folders', M.newFolder(v, color, parentId));
    else { folder.name = v; folder.color = color; await DB.save('folders', folder); }
    s.close();
    App.refresh();
  };
  const s = UI.sheet(isNew ? (parent ? `'${parent.name}' 안에 새 폴더` : '새 폴더') : '폴더 고치기',
    h('div', { class: 'form' }, h('label', null, '이름'), name, h('label', null, '색'), dots),
    { actions: [h('button', { class: 'link strong', onclick: save }, '저장')] });
  setTimeout(() => name.focus(), 250);
}

async function importPDFs(folderId) {
  const files = await UI.pickFiles({ accept: 'application/pdf,.pdf', multiple: true });
  if (!files.length) return;
  try {
    const { created, messages } = await PDFWork.importFiles(files, folderId);
    App.refresh();
    if (messages.length) await UI.alert(created ? `문제집 ${created}개를 만들었어요` : '새로 만든 문제집이 없어요', messages.join('\n'));
    else UI.toast(`문제집 ${created}개를 만들었어요. 정답을 입력해 주세요.`);
  } catch (e) {
    console.error(e);
    UI.alert('PDF를 불러오지 못했어요', String(e.message || e));
  }
}

/* ---------- 홈 ---------- */

function HomeView() {
  const topFolders = M.childFolders(null);
  const looseSets = M.setsIn(null);
  const hasAny = S.sets.size > 0 || S.folders.size > 0;
  return h('div', { class: 'page' },
    TopBar({ title: '공부 학습기', actions: [
      h('button', { class: 'icon-btn', title: '새 폴더', onclick: () => FolderEditor(null, null) }, UI.icon('folder-plus')),
      h('button', { class: 'icon-btn', title: 'PDF 불러오기', onclick: () => importPDFs(null) }, UI.icon('doc-plus')),
      h('button', { class: 'icon-btn', title: '설정·백업', onclick: SettingsSheet }, UI.icon('gear')),
    ] }),
    Banners(),
    !hasAny ? EmptyHome() : null,
    hasAny ? Section('모아보기', ...CollectionRows(null)) : null,
    topFolders.length ? Section('폴더', ...topFolders.map(FolderRow)) : null,
    looseSets.length ? Section(topFolders.length ? '폴더 밖 문제집' : '문제집', ...looseSets.map(SetRow)) : null);
}

function EmptyHome() {
  return h('div', { class: 'empty' },
    h('div', { class: 'empty-icon' }, UI.icon('doc-plus')),
    h('h3', null, '문제집 PDF를 불러와 시작하세요'),
    h('p', null, 'PDF 한 쪽이 문제 하나가 돼요. (1쪽 = 1번 문제)'),
    h('div', { class: 'empty-buttons' },
      h('button', { class: 'btn primary', onclick: () => importPDFs(null) }, 'PDF 불러오기'),
      h('button', { class: 'btn', onclick: () => FolderEditor(null, null) }, '폴더 만들기'),
      h('button', { class: 'btn', onclick: () => Backup.importFlow() }, '백업 불러오기')));
}

function Banners() {
  const out = [];
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && !standalone && !S.meta.hideInstallTip) {
    out.push(h('div', { class: 'banner info' },
      h('div', null, h('b', null, '홈 화면에 추가해서 쓰세요. '), '공유 버튼 ', UI.icon('share'), ' → "홈 화면에 추가"를 누르면 앱처럼 열리고, 사파리가 기록을 지우지 않아요.'),
      h('button', { class: 'link', onclick: () => { DB.setMeta('hideInstallTip', true); App.refresh(); } }, '닫기')));
  }
  if (S.sets.size) {
    const last = S.meta.lastBackup || 0;
    const days = Math.floor((Date.now() - last) / 86400000);
    if (!last || days >= 14) {
      out.push(h('div', { class: 'banner warn' },
        h('div', null, h('b', null, last ? `마지막 백업이 ${days}일 전이에요. ` : '아직 백업한 적이 없어요. '), '기록은 이 기기에만 저장돼요. 가끔 백업 파일을 만들어 두세요.'),
        h('button', { class: 'btn small primary', onclick: () => Backup.export() }, '지금 백업')));
    }
  }
  return out.length ? h('div', { class: 'banners' }, out) : null;
}

/* ---------- 폴더 ---------- */

function FolderView(folder) {
  const parent = folder.parentId ? S.folders.get(folder.parentId) : null;
  const kids = M.childFolders(folder.id);
  const sets = M.setsIn(folder.id);
  const qs = M.questionsInScope(folder.id);
  return h('div', { class: 'page' },
    TopBar({ title: folder.name, backTo: parent ? '/folder/' + parent.id : '/', backLabel: parent ? parent.name : '홈', actions: [
      !parent ? h('button', { class: 'icon-btn', title: '하위 폴더 만들기', onclick: () => FolderEditor(null, folder.id) }, UI.icon('folder-plus')) : null,
      h('button', { class: 'icon-btn', title: 'PDF 불러오기', onclick: () => importPDFs(folder.id) }, UI.icon('doc-plus')),
      h('button', { class: 'icon-btn', title: '더보기', onclick: () => FolderMenu(folder) }, UI.icon('more')),
    ] }),
    qs.length ? Section('모아보기', ...CollectionRows(folder.id)) : null,
    kids.length ? Section('하위 폴더', ...kids.map(FolderRow)) : null,
    sets.length ? Section('문제집', ...sets.map(SetRow)) : null,
    !kids.length && !sets.length ? h('div', { class: 'empty small' },
      h('p', null, '이 폴더는 비어 있어요.'),
      h('div', { class: 'empty-buttons' },
        h('button', { class: 'btn primary', onclick: () => importPDFs(folder.id) }, '이 폴더에 PDF 불러오기'),
        !parent ? h('button', { class: 'btn', onclick: () => FolderEditor(null, folder.id) }, '하위 폴더 만들기') : null)) : null);
}

/* ---------- 문제집 ---------- */

const SetPrefs = { shuffle: false, listFilter: 'all' };

function SetView(set) {
  const folder = set.folderId ? S.folders.get(set.folderId) : null;
  const qs = M.questionsOf(set.id);
  const st = M.stats(qs);
  const sessions = M.sessionsOf(set.id);
  const start = (list, mode, title) => {
    if (!list.length) return;
    Quiz.open(SetPrefs.shuffle ? shuffle(list) : list, { mode, title, setId: set.id });
  };
  const diffCounts = [1, 2, 3, 4].map(l => qs.filter(q => q.difficulty === l).length);

  const playButton = (label, sub, icon, count, onClick, kind) =>
    h('button', { class: 'play ' + (kind || ''), disabled: !count, onclick: onClick },
      h('span', { class: 'play-icon' }, UI.icon(icon)),
      h('span', { class: 'play-text' }, h('b', null, label), h('small', null, sub)));

  const listBody = h('div');
  const renderList = () => {
    listBody.innerHTML = '';
    const list = SetPrefs.listFilter === 'unsolved' ? qs.filter(M.unsolved) : qs;
    if (!list.length) listBody.append(h('div', { class: 'muted pad' }, '안 푼 문제가 없어요.'));
    list.forEach(q => listBody.append(QuestionRow(q, { onChange: () => App.refresh() })));
  };
  renderList();
  const seg = Segmented([['all', `전체 ${st.total}`], ['unsolved', `안 푼 문제 ${st.unsolved}`]], SetPrefs.listFilter, v => { SetPrefs.listFilter = v; renderList(); });

  return h('div', { class: 'page' },
    TopBar({ title: set.title, backTo: folder ? '/folder/' + folder.id : '/', backLabel: folder ? folder.name : '홈', actions: [
      h('button', { class: 'icon-btn', title: '더보기', onclick: () => SetMenu(set) }, UI.icon('more')),
    ] }),
    h('div', { class: 'set-info' }, `${fmtDate(set.createdAt)} 추가 · ${st.total}문항` + (folder ? ` · ${M.folderPath(folder)}` : '')),
    st.missing ? h('button', { class: 'banner warn clickable', onclick: () => go('/set/' + set.id + '/key') },
      h('div', null, h('b', null, `정답이 없는 문항이 ${st.missing}개 있어요. `), '정답을 넣어야 자동으로 채점돼요.'), h('span', { class: 'btn small primary' }, '정답 입력')) : null,
    h('section', { class: 'section' },
      h('h2', { class: 'section-title' }, '풀기'),
      h('div', { class: 'play-grid' },
        playButton('시험 보기', `전체 ${st.total}문항 · 끝나고 채점`, 'exam', st.total, () => start(qs, 'exam', set.title)),
        playButton('연습하기', '한 문제씩 바로 채점', 'practice', st.total, () => start(qs, 'practice', set.title)),
        playButton('안 푼 문제', `${st.unsolved}문항`, 'unsolved', st.unsolved, () => start(qs.filter(M.unsolved), 'practice', set.title + ' · 안 푼 문제'), 'blue'),
        playButton('오답노트', `${st.wrong}문항`, 'wrongnote', st.wrong, () => start(qs.filter(q => q.inWrong), 'practice', set.title + ' · 오답노트'), 'orange'),
        playButton('관심문제', `${st.flagged}문항`, 'flag', st.flagged, () => start(qs.filter(q => q.flagged), 'practice', set.title + ' · 관심문제'), 'purple'),
        playButton('난이도별', diffCounts.map((c, i) => c ? `${DIFF_LABELS[i + 1]} ${c}` : null).filter(Boolean).join(' · ') || '난이도를 정하면 생겨요', 'level', st.rated, () =>
          UI.actions('어떤 난이도를 풀까요?', [1, 2, 3, 4].map(l => ({
            label: DIFF_LABELS[l], sub: `${diffCounts[l - 1]}문항`, disabled: !diffCounts[l - 1],
            onClick: () => start(qs.filter(q => q.difficulty === l), 'practice', `${set.title} · 난이도 ${DIFF_LABELS[l]}`),
          }))), 'teal')),
      h('label', { class: 'toggle-row' },
        h('input', { type: 'checkbox', checked: SetPrefs.shuffle, onchange: e => { SetPrefs.shuffle = e.target.checked; } }),
        h('span', null, '문제 순서 섞기'))),
    Section('정답·배점',
      h('button', { class: 'row', onclick: () => go('/set/' + set.id + '/key') },
        h('span', { class: 'row-icon' }, UI.icon('omr')),
        h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, 'OMR 답안지로 정답·배점 입력'),
          h('span', { class: 'row-sub' }, st.missing ? `정답 미입력 ${st.missing}문항` : '모든 문항에 정답이 있어요')),
        UI.icon('chev'))),
    h('section', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', { class: 'section-title' }, '문제'), seg),
      h('div', { class: 'card' }, listBody)),
    sessions.length ? Section('푼 기록', ...sessions.map(SessionRow)) : null);
}

function Segmented(options, value, onChange) {
  const wrap = h('div', { class: 'segmented' });
  options.forEach(([v, label]) => wrap.append(h('button', {
    class: v === value ? 'on' : '',
    onclick: e => {
      wrap.querySelectorAll('button').forEach(b => b.classList.remove('on'));
      e.currentTarget.classList.add('on');
      onChange(v);
    },
  }, label)));
  return wrap;
}

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function QuestionRow(q, { showSet = false, onChange } = {}) {
  const set = S.sets.get(q.setId);
  const resultMark = q.lastResult ? h('span', { class: 'result-dot ' + q.lastResult }, q.lastResult === 'correct' ? '○' : q.lastResult === 'partial' ? '△' : '✕') : null;
  const keyText = q.type === 'drawing' ? (q.hasModel ? '그림 답안 · 모범답안 있음' : '그림 답안 · 모범답안 없음')
    : M.hasKey(q) ? `정답 ${Grader.display(q.answer, q.type)}` : '정답 미입력';
  return h('button', { class: 'row q-row', onclick: () => QuestionSheet(q, onChange) },
    h('span', { class: 'q-num' }, q.number),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, showSet && set ? set.title + ' · ' + q.number + '번' : `${q.number}번`,
        ' ', DiffBadge(q.difficulty)),
      h('span', { class: 'row-sub' }, `${TYPE_LABELS[q.type]} · ${keyText} · ${q.points}점`),
      h('span', { class: 'badges' },
        M.unsolved(q) ? Badge('안 푼 문제', 'blue') : null,
        q.inWrong ? Badge('오답노트', 'orange') : null,
        q.flagged ? Badge('관심문제', 'purple') : null,
        q.note ? Badge('메모', 'gray') : null)),
    resultMark,
    UI.icon('chev'));
}

function SessionRow(s) {
  const pct = s.possible ? Math.round(s.earned / s.possible * 100) : 0;
  return h('div', { class: 'row session-row' },
    h('span', { class: 'row-icon ' + (s.mode === 'exam' ? 'blue' : 'teal') }, UI.icon(s.mode === 'exam' ? 'exam' : 'practice')),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, `${s.mode === 'exam' ? '시험' : '연습'} · ${Grader.pointsText(s.earned)} / ${s.possible}점 (${pct}%)`),
      h('span', { class: 'row-sub' }, `${fmtDate(s.date, true)} · ${s.correct}/${s.total} 정답 · ${fmtDuration(s.seconds)}` + (s.wrongSummary ? ` · 틀림 ${s.wrongSummary}` : ''))));
}

/* ---------- 문항 자세히 보기 ---------- */

function QuestionSheet(q, onChange) {
  const set = S.sets.get(q.setId);
  const changed = () => { DB.save('questions', q); if (onChange) onChange(); };
  const body = h('div', { class: 'q-sheet' });
  const render = () => {
    body.innerHTML = '';
    put(body,
      h('div', { class: 'q-image-wrap' }, blobImg('img:' + q.id, { class: 'q-image' })),
      QuestionTools(q, () => { changed(); render(); }),
      h('div', { class: 'kv' },
        h('div', null, h('span', null, '답 종류'), h('b', null, TYPE_LABELS[q.type])),
        q.type !== 'drawing' ? h('div', null, h('span', null, '정답'), h('b', null, M.hasKey(q) ? Grader.display(q.answer, q.type) : '미입력')) : null,
        h('div', null, h('span', null, '푼 횟수'), h('b', null, `${q.attempts}번 (틀림 ${q.wrongs}번)`)),
        q.lastResult ? h('div', null, h('span', null, '마지막 결과'), h('b', { class: 'res-' + q.lastResult }, RESULT_LABELS[q.lastResult] + (q.lastAt ? ` · ${fmtDate(q.lastAt, true)}` : ''))) : null,
        q.lastResult && q.type !== 'drawing' ? h('div', null, h('span', null, '내 답'), h('b', null, Grader.display(q.lastAnswer, q.type))) : null,
        q.inWrong ? h('div', null, h('span', null, '오답노트'), h('b', null, `연속 ${q.streak}번 맞힘 · ${GRADUATE_STREAK}번 연속 맞히면 빠져요`)) : null),
      q.note ? h('div', { class: 'note-box' }, h('b', null, '메모'), h('div', { class: 'pre' }, q.note)) : null,
      q.type === 'drawing' && q.hasModel ? h('div', { class: 'img-block' }, h('h4', null, '모범답안'), blobImg('model:' + q.id, { class: 'answer-img' })) : null,
      q.hasDraw ? h('div', { class: 'img-block' }, h('h4', null, '마지막에 그린 답안'), blobImg('draw:' + q.id, { class: 'answer-img' })) : null,
      q.hasScratch ? h('div', { class: 'img-block' }, h('h4', null, '마지막 연습장'), blobImg('scratch:' + q.id, { class: 'answer-img' })) : null,
      h('div', { class: 'sheet-buttons' },
        h('button', { class: 'btn primary', onclick: () => { s.close(); Quiz.open([q], { mode: 'practice', title: `${set ? set.title : ''} ${q.number}번`, setId: q.setId }); } }, '이 문제 풀기'),
        q.inWrong ? h('button', { class: 'btn', onclick: () => { q.inWrong = false; changed(); render(); UI.toast('오답노트에서 뺐어요'); } }, '오답노트에서 빼기') : null,
        h('button', { class: 'btn', onclick: () => { s.close(); go('/set/' + q.setId + '/key'); } }, '정답 고치기')));
  };
  render();
  const s = UI.sheet(`${set ? set.title + ' · ' : ''}${q.number}번`, body, { wide: true });
}

/** 난이도·관심문제·메모·배점 (문항 화면과 자세히 보기 공용) */
function QuestionTools(q, onChange) {
  const diff = h('div', { class: 'diff-picker' }, h('span', { class: 'label' }, '난이도'),
    [1, 2, 3, 4].map(l => h('button', {
      class: 'diff-btn ' + DIFF_CLASS[l] + (q.difficulty === l ? ' on' : ''),
      onclick: () => { q.difficulty = q.difficulty === l ? 0 : l; onChange(); },
    }, DIFF_LABELS[l])));
  return h('div', { class: 'q-tools' },
    diff,
    h('div', { class: 'chip-row' },
      h('button', { class: 'chip' + (q.flagged ? ' on purple' : ''), onclick: () => { q.flagged = !q.flagged; onChange(); } }, UI.icon('flag'), '관심문제'),
      h('button', { class: 'chip' + (q.note ? ' on gray' : ''), onclick: async () => {
        const v = await UI.prompt(`${q.number}번 메모`, q.note, { multiline: true, placeholder: '헷갈린 부분, 다시 볼 내용' });
        if (v !== null) { q.note = v.trim(); onChange(); }
      } }, UI.icon('memo'), q.note ? '메모 보기' : '메모'),
      h('button', { class: 'chip', onclick: async () => {
        const v = await UI.prompt(`${q.number}번 배점`, String(q.points), { type: 'number' });
        const n = Number(v);
        if (v !== null && Number.isInteger(n) && n > 0) { q.points = n; onChange(); }
      } }, UI.icon('pencil'), `${q.points}점`)));
}

/* ---------- 정답 입력 (OMR) ---------- */

function KeyEditorView(set) {
  const qs = M.questionsOf(set.id);
  const saveAll = () => DB.save('questions', ...qs);
  const listEl = h('div', { class: 'omr' });
  const renderRows = () => { listEl.innerHTML = ''; qs.forEach(q => listEl.append(OMRRow(q, saveAll))); };

  const keyInput = h('textarea', { class: 'input mono', rows: 2, placeholder: '예: 3,1,4,2,그림  또는  31425', value: KeyParser.currentKeyText(qs) });
  const pointsInput = h('textarea', { class: 'input mono', rows: 2, placeholder: '예: 3,3,4,4,5', value: KeyParser.currentPointsText(qs) });

  const applyKey = async () => {
    const text = keyInput.value.trim();
    if (!text) return;
    let n = KeyParser.applyDigits(text, qs);
    if (n === null) n = KeyParser.apply(text, qs);
    await saveAll();
    renderRows();
    UI.toast(`${n}문항에 정답을 넣었어요`);
  };
  const applyPoints = async () => {
    const n = KeyParser.applyPoints(pointsInput.value, qs);
    await saveAll();
    renderRows();
    UI.toast(`${n}문항의 배점을 바꿨어요`);
  };
  const setAllPoints = async () => {
    const v = await UI.prompt('모든 문항 배점', '', { type: 'number', placeholder: '예: 4' });
    const n = Number(v);
    if (v === null || !Number.isInteger(n) || n <= 0) return;
    qs.forEach(q => { q.points = n; });
    await saveAll();
    renderRows();
  };
  const bulkModel = async () => {
    const [file] = await UI.pickFiles({ accept: 'application/pdf,.pdf' });
    if (!file) return;
    const msg = await PDFWork.assignModelAnswers(file, set.id);
    renderRows();
    UI.alert('모범답안 넣기', msg);
  };

  renderRows();
  const total = () => qs.reduce((a, q) => a + q.points, 0);
  return h('div', { class: 'page' },
    TopBar({ title: '정답·배점 입력', backTo: '/set/' + set.id, backLabel: set.title }),
    h('div', { class: 'set-info' }, `${set.title} · ${qs.length}문항 · 총 ${total()}점`),
    h('section', { class: 'section' },
      h('h2', { class: 'section-title' }, '한 번에 입력'),
      h('div', { class: 'card pad' },
        h('p', { class: 'help' }, '1번부터 순서대로 쉼표로 구분해 적어요. 객관식은 번호, 주관식은 답, 그림·서술은 "그림", 건너뛸 문항은 "-". 객관식만 있으면 31425처럼 숫자만 이어 써도 돼요. 답이 여러 개면 3|5처럼 써요.'),
        keyInput,
        h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: applyKey }, '정답 적용')),
        h('p', { class: 'help' }, '배점 (1번부터 순서대로)'),
        pointsInput,
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn', onclick: applyPoints }, '배점 적용'),
          h('button', { class: 'btn', onclick: setAllPoints }, '모두 같은 배점으로')),
        h('p', { class: 'help' }, '그림·서술 문항의 모범답안을 PDF 한 개로 넣을 수 있어요. PDF 1쪽부터 그림·서술 문항에 순서대로 들어가요.'),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: bulkModel }, UI.icon('doc-plus'), '모범답안 PDF로 한 번에 넣기')))),
    h('section', { class: 'section' },
      h('h2', { class: 'section-title' }, 'OMR 답안지'),
      h('div', { class: 'card' }, listEl)));
}

function OMRRow(q, saveAll) {
  const row = h('div', { class: 'omr-row' });
  const save = () => { DB.save('questions', q); render(); };
  const render = () => {
    row.innerHTML = '';
    const typeSeg = h('div', { class: 'mini-seg' }, ['choice', 'short', 'drawing'].map(t =>
      h('button', { class: q.type === t ? 'on' : '', onclick: () => {
        if (q.type === t) return;
        q.type = t;
        if (t === 'choice' && !/^\d+(\|\d+)*$/.test(q.answer)) q.answer = '';
        save();
      } }, t === 'drawing' ? '그림' : TYPE_LABELS[t])));

    let content;
    if (q.type === 'choice') {
      const selected = String(q.answer).split('|').filter(Boolean);
      content = h('div', { class: 'bubbles' },
        Array.from({ length: q.choiceCount }, (_, i) => String(i + 1)).map(v =>
          h('button', { class: 'bubble' + (selected.includes(v) ? ' on' : ''), onclick: () => {
            q.answer = selected.length === 1 && selected[0] === v ? '' : v;
            save();
          }, oncontextmenu: e => {
            // 길게 누르면 복수 정답
            e.preventDefault();
            const set2 = new Set(selected);
            if (set2.has(v)) set2.delete(v); else set2.add(v);
            q.answer = [...set2].sort().join('|');
            save();
          } }, v)),
        h('button', { class: 'link tiny', title: '보기 개수', onclick: () => { q.choiceCount = q.choiceCount === 5 ? 4 : 5; if (Number(q.answer) > q.choiceCount) q.answer = ''; save(); } }, `보기 ${q.choiceCount}개`));
    } else if (q.type === 'short') {
      const input = h('input', { class: 'input short-answer', value: q.answer, placeholder: '정답 (여러 개면 | 로 구분)' });
      input.addEventListener('change', () => { q.answer = input.value.trim(); DB.save('questions', q); });
      content = input;
    } else {
      content = h('div', { class: 'model-cell' },
        q.hasModel ? blobImg('model:' + q.id, { class: 'model-thumb', onclick: () => UI.sheet(`${q.number}번 모범답안`, blobImg('model:' + q.id, { class: 'answer-img' }), { wide: true }) })
          : h('span', { class: 'muted' }, '모범답안 없음'),
        h('button', { class: 'btn small', onclick: () => ModelAnswerMenu(q, save) }, q.hasModel ? '바꾸기' : '넣기'));
    }

    const pts = h('input', { class: 'input points', type: 'number', min: 1, value: q.points, inputmode: 'numeric' });
    pts.addEventListener('change', () => { const n = Number(pts.value); if (Number.isInteger(n) && n > 0) { q.points = n; DB.save('questions', q); } else pts.value = q.points; });

    row.append(
      h('button', { class: 'omr-num', title: '문제 보기', onclick: () => UI.sheet(`${q.number}번 문제`, blobImg('img:' + q.id, { class: 'q-image' }), { wide: true }) }, q.number),
      h('div', { class: 'omr-main' }, typeSeg, content),
      h('label', { class: 'omr-points' }, pts, '점'));
  };
  render();
  return row;
}

function ModelAnswerMenu(q, after) {
  const store = async blob => {
    if (!blob) return;
    await DB.putBlob('model:' + q.id, blob);
    q.hasModel = true;
    await DB.save('questions', q);
    after();
  };
  UI.actions(`${q.number}번 모범답안`, [
    { label: '사진 찍기', onClick: async () => { const [f] = await UI.pickFiles({ accept: 'image/*', capture: 'environment' }); if (f) store(await PDFWork.imageFromFile(f)); } },
    { label: '사진·파일에서 고르기 (사진, PDF)', onClick: async () => { const [f] = await UI.pickFiles({ accept: 'image/*,application/pdf,.pdf' }); if (f) store(await PDFWork.imageFromFile(f)); } },
    { label: '직접 그리기', onClick: () => {
      const board = new Board({ hint: '모범답안을 그려 주세요' });
      const sh = UI.sheet(`${q.number}번 모범답안 그리기`, h('div', { class: 'draw-sheet' }, board.el), {
        full: true,
        onClose: () => board.destroy(),
        actions: [h('button', { class: 'link strong', onclick: async () => { const b = await board.toBlob(); if (b) await store(b); sh.close(); } }, '저장')],
      });
    } },
    q.hasModel ? { label: '모범답안 지우기', danger: true, onClick: async () => { await DB.delBlobs(['model:' + q.id]); q.hasModel = false; await DB.save('questions', q); after(); } } : null,
  ]);
}

/* ---------- 모아보기 ---------- */

const CollectionPrefs = { level: 0 };

function CollectionView(kind, scopeId) {
  const scope = scopeId ? S.folders.get(scopeId) : null;
  const all = M.sortQuestions(M.questionsInScope(scopeId));
  const titles = { wrong: '오답노트', flag: '관심문제', diff: '난이도별 모음' };
  let list;
  let chips = null;
  if (kind === 'wrong') list = all.filter(q => q.inWrong);
  else if (kind === 'flag') list = all.filter(q => q.flagged);
  else {
    const counts = [1, 2, 3, 4].map(l => all.filter(q => q.difficulty === l).length);
    if (!CollectionPrefs.level || !counts[CollectionPrefs.level - 1]) CollectionPrefs.level = (counts.findIndex(c => c > 0) + 1) || 1;
    chips = h('div', { class: 'level-chips' }, [1, 2, 3, 4].map(l => h('button', {
      class: 'level-chip ' + DIFF_CLASS[l] + (CollectionPrefs.level === l ? ' on' : ''),
      disabled: !counts[l - 1],
      onclick: () => { CollectionPrefs.level = l; App.refresh(); },
    }, h('b', null, DIFF_LABELS[l]), h('span', null, `${counts[l - 1]}문항`))));
    list = all.filter(q => q.difficulty === CollectionPrefs.level);
  }
  const title = titles[kind] + (kind === 'diff' && list.length ? ` · ${DIFF_LABELS[CollectionPrefs.level]}` : '');

  // 문제집별로 묶기 (같은 이름이 여러 개면 추가한 날짜를 붙인다)
  const groups = new Map();
  for (const q of list) {
    if (!groups.has(q.setId)) groups.set(q.setId, []);
    groups.get(q.setId).push(q);
  }
  const titleCount = {};
  for (const s of S.sets.values()) titleCount[s.title] = (titleCount[s.title] || 0) + 1;

  const help = {
    wrong: `틀린 문제가 모여요. ${GRADUATE_STREAK}번 연속으로 맞히면 빠져요.`,
    flag: '문제를 풀 때 "관심문제"를 누른 문항이 모여요.',
    diff: '문제를 풀 때 정한 난이도(하·중·상·최상)별로 모여요.',
  }[kind];

  return h('div', { class: 'page' },
    TopBar({ title: titles[kind], backTo: scope ? '/folder/' + scope.id : '/', backLabel: scope ? scope.name : '홈' }),
    h('div', { class: 'set-info' }, (scope ? M.folderPath(scope) + ' · ' : '') + help),
    chips,
    list.length ? h('div', { class: 'btn-row wide' },
      h('button', { class: 'btn primary', onclick: () => Quiz.open(list, { mode: 'practice', title }) }, UI.icon('practice'), `${list.length}문항 연습하기`),
      h('button', { class: 'btn', onclick: () => Quiz.open(shuffle(list), { mode: 'practice', title }) }, UI.icon('shuffle'), '섞어서'),
      h('button', { class: 'btn', onclick: () => Quiz.open(list, { mode: 'exam', title }) }, UI.icon('exam'), '시험으로')) : null,
    !list.length ? h('div', { class: 'empty small' }, h('p', null, '아직 모인 문제가 없어요.')) : null,
    [...groups.entries()].map(([setId, qs]) => {
      const set = S.sets.get(setId);
      const name = set ? set.title + (titleCount[set.title] > 1 ? ` (${fmtDate(set.createdAt)})` : '') : '문제집';
      return Section(`${name} · ${qs.length}문항`, ...qs.map(q => QuestionRow(q, { onChange: () => App.refresh() })));
    }));
}

/* ---------- 저장 공간 ---------- */

const Storage = {
  async check() {
    if (!navigator.storage || !navigator.storage.persisted) return;
    try { S.persisted = await navigator.storage.persisted(); } catch (_) { /* 무시 */ }
  },
  async requestPersist() {
    if (!navigator.storage || !navigator.storage.persist) return false;
    try { S.persisted = await navigator.storage.persist(); } catch (_) { S.persisted = false; }
    return S.persisted;
  },
  async estimate() {
    if (!navigator.storage || !navigator.storage.estimate) return null;
    try { return await navigator.storage.estimate(); } catch (_) { return null; }
  },
};

function fmtBytes(n) {
  if (n == null) return '-';
  if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

async function SettingsSheet() {
  const est = await Storage.estimate();
  await Storage.check();
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const fingerSel = h('select', { class: 'input', onchange: e => { PenPrefs.fingerMode = e.target.value; } },
    [['auto', '자동 (펜을 쓰면 손가락은 무시)'], ['draw', '손가락으로도 그리기'], ['ignore', '펜으로만 그리기']].map(([v, l]) =>
      h('option', { value: v, selected: PenPrefs.fingerMode === v ? 'selected' : undefined }, l)));
  const body = h('div', { class: 'settings' },
    h('h3', null, '백업'),
    h('p', { class: 'help' }, '기록은 이 기기의 브라우저 안에만 저장돼요. 백업 파일을 "파일" 앱이나 iCloud Drive에 저장해 두면, 기기를 바꾸거나 다른 기기에서 이어서 쓸 수 있어요.'),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary', onclick: () => Backup.export() }, '백업 파일 만들기'),
      h('button', { class: 'btn', onclick: () => { s.close(); Backup.importFlow(); } }, '백업 불러오기')),
    S.meta.lastBackup ? h('p', { class: 'muted' }, '마지막 백업: ' + fmtDate(S.meta.lastBackup, true)) : null,
    h('h3', null, '펜'),
    h('label', null, '손가락 터치'), fingerSel,
    h('h3', null, '저장 공간'),
    h('div', { class: 'kv' },
      h('div', null, h('span', null, '문제집'), h('b', null, `${S.sets.size}개 · ${S.questions.size}문항`)),
      est ? h('div', null, h('span', null, '사용 중'), h('b', null, fmtBytes(est.usage))) : null,
      h('div', null, h('span', null, '홈 화면 앱으로 실행'), h('b', null, standalone ? '예' : '아니오 (사파리에서 열림)')),
      h('div', null, h('span', null, '지워지지 않게 보호'), h('b', null, S.persisted ? '켜짐' : '꺼짐'))),
    !S.persisted ? h('button', { class: 'btn', onclick: async () => { const ok = await Storage.requestPersist(); UI.toast(ok ? '보호를 켰어요' : '브라우저가 허락하지 않았어요. 홈 화면에 추가해서 쓰면 안전해요.'); } }, '지워지지 않게 보호 요청') : null,
    h('h3', null, '정보'),
    h('p', { class: 'muted' }, `공부 학습기 웹 ${APP_VERSION}`),
    h('details', { class: 'danger-zone' }, h('summary', null, '모든 데이터 지우기'),
      h('p', { class: 'help' }, '이 기기에 있는 문제집과 기록을 모두 지워요. 먼저 백업해 두세요.'),
      h('button', { class: 'btn danger', onclick: async () => {
        if (!await UI.confirm('정말 모든 데이터를 지울까요?', { ok: '모두 지우기', danger: true, detail: '되돌릴 수 없어요.' })) return;
        await DB.clearAll();
        s.close();
        go('/');
        App.refresh();
      } }, '모두 지우기')));
  const s = UI.sheet('설정·백업', body, { wide: true });
}

document.addEventListener('DOMContentLoaded', () => App.start());
