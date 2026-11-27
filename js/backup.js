/* 공부 학습기 웹 — 백업 파일 만들기·불러오기
 * 파일 하나(.json)에 폴더·문제집·문항·기록과 모든 그림을 담는다.
 */
'use strict';

const Backup = {
  async export() {
    if (!S.sets.size && !S.folders.size) { UI.toast('백업할 내용이 없어요'); return; }
    const progress = UI.progress('백업 파일을 만드는 중…');
    try {
      const records = {};
      for (const name of RECORD_STORES) records[name] = [...S[name].values()];
      const parts = [
        '{"app":"study-learner-web","version":1,"exportedAt":' + Date.now() + ',"records":' + JSON.stringify(records) + ',"blobs":{',
      ];
      const keys = await DB.allBlobKeys();
      let first = true;
      for (let i = 0; i < keys.length; i++) {
        if (i % 20 === 0) progress.update(`그림 ${i} / ${keys.length}`);
        const blob = await DB.getBlob(keys[i]);
        if (!blob) continue;
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(r.result);
          r.onerror = () => rej(r.error);
          r.readAsDataURL(blob);
        });
        parts.push((first ? '' : ',') + JSON.stringify(keys[i]) + ':' + JSON.stringify(dataUrl));
        first = false;
      }
      parts.push('}}');
      const file = new Blob(parts, { type: 'application/json' });
      const d = new Date();
      const p = n => String(n).padStart(2, '0');
      const name = `공부학습기-백업-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
      progress.close();
      await Backup.deliver(file, name);
    } catch (e) {
      progress.close();
      console.error(e);
      UI.alert('백업 파일을 만들지 못했어요', String(e.message || e));
    }
  },

  /** 아이패드·아이폰: 공유 시트로 "파일에 저장" / 그 외: 내려받기 */
  async deliver(blob, name) {
    const sizeText = fmtBytes(blob.size);
    const asFile = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [asFile] })) {
      const ok = await UI.confirm(`백업 파일이 준비됐어요 (${sizeText})`, {
        ok: '저장하기', detail: '다음 화면에서 "파일에 저장"을 눌러 iCloud Drive나 이 기기에 저장하세요.',
      });
      if (!ok) return;
      try {
        await navigator.share({ files: [asFile], title: name });
        await DB.setMeta('lastBackup', Date.now());
        UI.toast('백업했어요');
        App.refresh();
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        // 공유가 안 되면 내려받기로
      }
    }
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name, style: 'display:none' });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 4000);
    await DB.setMeta('lastBackup', Date.now());
    UI.toast(`백업 파일을 내려받았어요 (${sizeText})`);
    App.refresh();
  },

  async importFlow() {
    const [file] = await UI.pickFiles({ accept: '.json,application/json' });
    if (!file) return;
    let data;
    const progress = UI.progress('백업 파일을 읽는 중…');
    try {
      data = JSON.parse(await file.text());
    } catch (e) {
      progress.close();
      UI.alert('백업 파일을 읽지 못했어요', '공부 학습기에서 만든 백업 파일(.json)인지 확인해 주세요.');
      return;
    }
    progress.close();
    if (!data || data.app !== 'study-learner-web' || !data.records) {
      UI.alert('공부 학습기 백업 파일이 아니에요');
      return;
    }
    const r = data.records;
    const summary = `폴더 ${(r.folders || []).length}개 · 문제집 ${(r.sets || []).length}개 · 문항 ${(r.questions || []).length}개 · 기록 ${(r.sessions || []).length}개\n${fmtDate(data.exportedAt, true)}에 만든 백업`;
    const hasData = S.sets.size || S.folders.size;
    if (!hasData) {
      if (await UI.confirm('백업을 불러올까요?', { ok: '불러오기', detail: summary })) await Backup.restore(data, false);
      return;
    }
    UI.actions('백업을 어떻게 불러올까요?', [
      { label: '합치기', sub: '지금 내용은 두고, 백업 내용을 더해요 (같은 문제집은 백업 것으로 바꿔요)', onClick: () => Backup.restore(data, false) },
      { label: '모두 바꾸기', sub: '지금 내용을 지우고 백업 내용으로 바꿔요', danger: true, onClick: async () => {
        if (await UI.confirm('지금 이 기기의 내용을 모두 지우고 백업으로 바꿀까요?', { ok: '바꾸기', danger: true, detail: summary })) Backup.restore(data, true);
      } },
    ]);
  },

  async restore(data, replace) {
    const progress = UI.progress('백업을 불러오는 중…');
    try {
      if (replace) await DB.clearAll();
      const blobs = Object.entries(data.blobs || {});
      for (let i = 0; i < blobs.length; i += 25) {
        progress.update(`그림 ${i} / ${blobs.length}`);
        const chunk = blobs.slice(i, i + 25).map(([k, url]) => [k, Backup.dataUrlToBlob(url)]);
        await DB.putBlobs(chunk);
      }
      for (const name of RECORD_STORES) {
        const rows = data.records[name] || [];
        if (rows.length) await DB.save(name, ...rows);
      }
      progress.close();
      await Storage.requestPersist();
      UI.toast('백업을 불러왔어요');
      go('/');
      App.refresh();
    } catch (e) {
      progress.close();
      console.error(e);
      UI.alert('백업을 불러오다 멈췄어요', String(e.message || e));
    }
  },

  dataUrlToBlob(url) {
    const comma = url.indexOf(',');
    const head = url.slice(0, comma);
    const type = (head.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
    const bin = atob(url.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  },
};
