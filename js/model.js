/* 공부 학습기 웹 — 데이터 규칙과 채점 (앱의 Models.swift, Grader.swift와 같은 규칙) */
'use strict';

const GRADUATE_STREAK = 2;           // 오답노트에서 빠지려면 연속으로 맞혀야 하는 횟수
const DIFF_LABELS = ['', '하', '중', '상', '최상'];
const DIFF_CLASS = ['', 'd1', 'd2', 'd3', 'd4'];
const TYPE_LABELS = { choice: '객관식', short: '주관식', drawing: '그림·서술' };
const RESULT_LABELS = { correct: '정답', partial: '부분 정답', wrong: '오답', unanswered: '안 씀' };
const FOLDER_COLORS = {
  blue: '#1c7ed6', green: '#2f9e44', orange: '#f08c00', red: '#e03131',
  purple: '#7048e8', pink: '#d6336c', teal: '#0c8599', gray: '#868e96',
};

function circled(n) {
  const s = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
  return n >= 1 && n <= s.length ? s[n - 1] : String(n);
}

const M = {
  newFolder(name, color, parentId) {
    return { id: newId(), name, color: color || 'blue', parentId: parentId || null, createdAt: Date.now() };
  },
  newSet(title, folderId, pageCount, hash) {
    return { id: newId(), title, folderId: folderId || null, pageCount, hash, createdAt: Date.now() };
  },
  newQuestion(setId, number) {
    return {
      id: newId(), setId, number,
      type: 'choice', choiceCount: 5, answer: '', points: 1, difficulty: 0,
      attempts: 0, wrongs: 0, streak: 0, inWrong: false, flagged: false, note: '',
      lastResult: null, lastAnswer: '', lastAt: null, hasModel: false, hasDraw: false, hasScratch: false,
    };
  },

  questionsOf(setId) {
    const list = [];
    for (const q of S.questions.values()) if (q.setId === setId) list.push(q);
    return list.sort((a, b) => a.number - b.number);
  },
  sessionsOf(setId) {
    const list = [];
    for (const s of S.sessions.values()) if (s.setId === setId) list.push(s);
    return list.sort((a, b) => b.date - a.date);
  },
  setsIn(folderId) {
    return [...S.sets.values()].filter(s => (s.folderId || null) === (folderId || null))
      .sort((a, b) => b.createdAt - a.createdAt);
  },
  childFolders(parentId) {
    return [...S.folders.values()].filter(f => (f.parentId || null) === (parentId || null))
      .sort((a, b) => a.createdAt - b.createdAt);
  },
  folderPath(folder) {
    if (!folder) return '';
    const parent = folder.parentId && S.folders.get(folder.parentId);
    return parent ? parent.name + ' › ' + folder.name : folder.name;
  },
  /** scope 폴더(또는 전체) 안의 문항 */
  questionsInScope(folderId) {
    let setIds;
    if (!folderId) setIds = new Set(S.sets.keys());
    else {
      const folderIds = new Set([folderId, ...M.childFolders(folderId).map(f => f.id)]);
      setIds = new Set([...S.sets.values()].filter(s => folderIds.has(s.folderId)).map(s => s.id));
    }
    return [...S.questions.values()].filter(q => setIds.has(q.setId));
  },
  sortQuestions(list) {
    return list.slice().sort((a, b) => {
      const sa = S.sets.get(a.setId), sb = S.sets.get(b.setId);
      const da = sa ? sa.createdAt : 0, db = sb ? sb.createdAt : 0;
      return da !== db ? da - db : a.number - b.number;
    });
  },

  hasKey(q) { return String(q.answer || '').trim() !== ''; },
  missingKey(q) { return q.type !== 'drawing' && !M.hasKey(q); },
  needsSelfGrade(q) { return q.type === 'drawing' || !M.hasKey(q); },
  unsolved(q) { return q.attempts === 0; },

  stats(questions) {
    return {
      total: questions.length,
      missing: questions.filter(M.missingKey).length,
      unsolved: questions.filter(M.unsolved).length,
      wrong: questions.filter(q => q.inWrong).length,
      flagged: questions.filter(q => q.flagged).length,
      rated: questions.filter(q => q.difficulty > 0).length,
    };
  },

  async deleteSet(set) {
    const qs = M.questionsOf(set.id);
    const keys = [];
    for (const q of qs) keys.push('img:' + q.id, 'model:' + q.id, 'draw:' + q.id, 'scratch:' + q.id);
    await DB.remove('questions', ...qs.map(q => q.id));
    await DB.remove('sessions', ...M.sessionsOf(set.id).map(s => s.id));
    await DB.remove('sets', set.id);
    await DB.delBlobs(keys);
  },

  /** 폴더를 지워도 문제집은 지우지 않는다: 문제집은 상위 폴더(없으면 바깥)로, 하위 폴더는 맨 위로 */
  async deleteFolder(folder) {
    const moveTo = folder.parentId || null;
    const sets = [...S.sets.values()].filter(s => s.folderId === folder.id);
    sets.forEach(s => { s.folderId = moveTo; });
    if (sets.length) await DB.save('sets', ...sets);
    const kids = M.childFolders(folder.id);
    kids.forEach(f => { f.parentId = null; });
    if (kids.length) await DB.save('folders', ...kids);
    await DB.remove('folders', folder.id);
  },
};

const Grader = {
  normalize(text) { return String(text || '').toLowerCase().replace(/\s+/g, ''); },

  autoGrade(q, answer) {
    const given = Grader.normalize(answer);
    if (!given) return 'unanswered';
    const keys = String(q.answer || '').split('|').map(Grader.normalize).filter(Boolean);
    if (keys.includes(given)) return 'correct';
    const value = Number(given);
    if (given !== '' && !isNaN(value) && keys.some(k => k !== '' && Number(k) === value)) return 'correct';
    return 'wrong';
  },

  /** 채점 결과를 문항 기록과 오답노트에 반영 */
  apply(result, q, answer) {
    q.attempts += 1;
    q.lastAnswer = answer || '';
    q.lastResult = result;
    q.lastAt = Date.now();
    if (result === 'correct') {
      q.streak += 1;
      if (q.inWrong && q.streak >= GRADUATE_STREAK) q.inWrong = false;
    } else {
      q.wrongs += 1;
      q.streak = 0;
      q.inWrong = true;
    }
  },

  earned(result, points) {
    if (result === 'correct') return points;
    if (result === 'partial') return points / 2;
    return 0;
  },

  display(answer, type) {
    const t = String(answer || '').trim();
    if (!t) return '—';
    if (type === 'choice' && /^\d+$/.test(t)) return circled(Number(t));
    if (type === 'choice' && t.includes('|')) return t.split('|').map(x => circled(Number(x))).join(' 또는 ');
    return t.replace(/\|/g, ' 또는 ');
  },

  pointsText(v) { return v === Math.round(v) ? String(v) : v.toFixed(1); },
};

/** 정답·배점 한 번에 입력 */
const KeyParser = {
  selfGradeWords: new Set(['그림', '서술', '직접', '*']),
  skipWords: new Set(['-', '?']),

  tokens(text) { return String(text).split(/[,;\n\t ]+/).map(t => t.trim()).filter(Boolean); },

  apply(text, questions) {
    let applied = 0;
    const tokens = KeyParser.tokens(text);
    questions.forEach((q, i) => {
      const token = tokens[i];
      if (token === undefined || KeyParser.skipWords.has(token)) return;
      if (KeyParser.selfGradeWords.has(token)) q.type = 'drawing';
      else if (q.type === 'short') q.answer = token;
      else if (/^\d+$/.test(token) && Number(token) >= 1 && Number(token) <= Math.max(q.choiceCount, 1)) {
        q.type = 'choice'; q.answer = token;
      } else { q.type = 'short'; q.answer = token; }
      applied++;
    });
    return applied;
  },

  /** "52341…"처럼 숫자만 이어 쓴 경우 객관식 문항에 한 자리씩 */
  applyDigits(text, questions) {
    const compact = String(text).replace(/\s+/g, '');
    if (!compact || !/^[1-5]+$/.test(compact)) return null;
    const digits = compact.split('').map(Number);
    let cursor = 0, applied = 0;
    for (const q of questions) {
      if (q.type !== 'choice') continue;
      if (cursor >= digits.length) break;
      if (digits[cursor] <= q.choiceCount) { q.answer = String(digits[cursor]); applied++; }
      cursor++;
    }
    return applied;
  },

  applyPoints(text, questions) {
    let applied = 0;
    const tokens = KeyParser.tokens(text);
    questions.forEach((q, i) => {
      const v = Number(tokens[i]);
      if (tokens[i] !== undefined && Number.isInteger(v) && v > 0) { q.points = v; applied++; }
    });
    return applied;
  },

  currentKeyText(questions) {
    if (!questions.some(q => M.hasKey(q) || q.type === 'drawing')) return '';
    return questions.map(q => {
      if (q.type === 'drawing') return '그림';
      const k = String(q.answer || '').trim();
      return !k || k.includes(' ') || k.includes(',') ? '-' : k;
    }).join(',');
  },

  currentPointsText(questions) {
    if (!questions.some(q => q.points !== 1)) return '';
    return questions.map(q => q.points).join(',');
  },
};

function fmtDate(ts, withTime) {
  const d = new Date(ts);
  const p = n => String(n).padStart(2, '0');
  let s = `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
  if (withTime) s += ` ${p(d.getHours())}:${p(d.getMinutes())}`;
  return s;
}

function fmtDuration(sec) {
  sec = Math.round(sec);
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? `${m}분 ${s}초` : `${s}초`;
}
