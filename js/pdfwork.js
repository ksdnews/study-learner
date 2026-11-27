/* 공부 학습기 웹 — PDF를 문제 이미지로 바꾸기 (앱의 PageRenderer와 같은 여백 자르기) */
'use strict';

const PDFWork = {
  ready: false,

  init() {
    if (this.ready) return true;
    if (!window.pdfjsLib) return false;
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdfjs/pdf.worker.min.js';
    this.ready = true;
    return true;
  },

  async open(buffer) {
    if (!this.init()) throw new Error('PDF 읽기 도구를 불러오지 못했어요');
    return pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl: 'lib/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'lib/pdfjs/standard_fonts/',
      isEvalSupported: false,
    }).promise;
  },

  /** 한 쪽을 그림으로 그리고 잉크가 있는 부분만 잘라 PNG로 돌려준다 */
  async renderTrimmed(page, targetWidth = 1400) {
    const base = page.getViewport({ scale: 1 });
    let scale = targetWidth / base.width;
    // iPad 캔버스 크기 제한(약 1,600만 화소)을 넘지 않게
    const maxPixels = 14000000;
    if (base.width * base.height * scale * scale > maxPixels) {
      scale = Math.sqrt(maxPixels / (base.width * base.height));
    }
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    const r = PDFWork.contentRect(ctx, canvas.width, canvas.height);
    let out = canvas;
    if (r) {
      out = document.createElement('canvas');
      out.width = r.w;
      out.height = r.h;
      out.getContext('2d').drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    }
    const blob = await new Promise(res => out.toBlob(res, 'image/png'));
    const size = { w: out.width, h: out.height };
    canvas.width = canvas.height = 0;
    if (out !== canvas) out.width = out.height = 0;
    return { blob, ...size };
  },

  /** 잉크가 있는 영역. 아래쪽에 따로 떨어진 작은 쪽번호("- 1 -")는 뺀다. */
  contentRect(ctx, width, height) {
    const data = ctx.getImageData(0, 0, width, height).data;
    const threshold = 230;
    const isInk = (x, y) => {
      const o = (y * width + x) * 4;
      return data[o] < threshold || data[o + 1] < threshold || data[o + 2] < threshold;
    };
    const rowHasInk = new Uint8Array(height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) if (isInk(x, y)) { rowHasInk[y] = 1; break; }
    }
    let top = rowHasInk.indexOf(1);
    let bottom = rowHasInk.lastIndexOf(1);
    if (top < 0) return null;

    let blockTop = bottom;
    while (blockTop > top && rowHasInk[blockTop - 1]) blockTop--;
    if (blockTop > top) {
      let gapTop = blockTop - 1;
      while (gapTop > top && !rowHasInk[gapTop]) gapTop--;
      const gap = blockTop - gapTop - 1;
      const blockHeight = bottom - blockTop + 1;
      if (blockTop > height * 0.85 && gap > height * 0.03 && blockHeight < height * 0.03) bottom = gapTop;
    }

    let minX = width, maxX = -1;
    for (let y = top; y <= bottom; y++) {
      if (!rowHasInk[y]) continue;
      for (let x = 0; x < width; x++) if (isInk(x, y)) { if (x < minX) minX = x; break; }
      for (let x = width - 1; x >= 0; x--) if (isInk(x, y)) { if (x > maxX) maxX = x; break; }
    }
    if (maxX < minX) return null;
    const pad = Math.max(16, Math.floor(width / 60));
    const x0 = Math.max(0, minX - pad), y0 = Math.max(0, top - pad);
    const x1 = Math.min(width, maxX + pad + 1), y1 = Math.min(height, bottom + pad + 1);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  },

  /** 문제집 PDF 여러 개 불러오기 */
  async importFiles(files, folderId) {
    const messages = [];
    let created = 0;
    const progress = UI.progress('PDF를 문제로 바꾸는 중…');
    try {
      for (const file of files) {
        const title = file.name.replace(/\.pdf$/i, '');
        const buffer = await file.arrayBuffer();
        const hash = await fileFingerprint(buffer);
        const dup = [...S.sets.values()].find(s => s.hash === hash);
        if (dup) { messages.push(`'${title}'은(는) 이미 있는 PDF라서 건너뛰었어요.`); continue; }

        let pdf;
        try { pdf = await PDFWork.open(buffer); }
        catch (e) { messages.push(`'${title}'을(를) 열지 못했어요.`); continue; }

        const set = M.newSet(title, folderId, pdf.numPages, hash);
        const questions = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          progress.update(`${title} · ${i}/${pdf.numPages}쪽`);
          const page = await pdf.getPage(i);
          const { blob } = await PDFWork.renderTrimmed(page);
          page.cleanup();
          const q = M.newQuestion(set.id, i);
          await DB.putBlob('img:' + q.id, blob);
          questions.push(q);
        }
        await pdf.destroy();
        await DB.save('questions', ...questions);
        await DB.save('sets', set);
        created++;
      }
    } finally {
      progress.close();
    }
    if (created) Storage.requestPersist();
    return { created, messages };
  },

  /** 모범답안 PDF의 각 쪽을 그림·서술형 문항에 순서대로 넣는다 */
  async assignModelAnswers(file, setId) {
    const targets = M.questionsOf(setId).filter(q => q.type === 'drawing');
    if (!targets.length) return "그림·서술형 문항이 없어요. 먼저 OMR 답안지에서 해당 번호를 '그림'으로 바꿔 주세요.";
    const progress = UI.progress('모범답안을 넣는 중…');
    try {
      const pdf = await PDFWork.open(await file.arrayBuffer());
      let applied = 0;
      for (let i = 0; i < targets.length && i < pdf.numPages; i++) {
        progress.update(`${i + 1}/${Math.min(targets.length, pdf.numPages)}`);
        const page = await pdf.getPage(i + 1);
        const { blob } = await PDFWork.renderTrimmed(page);
        await DB.putBlob('model:' + targets[i].id, blob);
        targets[i].hasModel = true;
        applied++;
      }
      await DB.save('questions', ...targets.slice(0, applied));
      const pages = pdf.numPages;
      await pdf.destroy();
      const nums = targets.slice(0, applied).map(q => q.number).join(', ');
      return `그림·서술형 ${targets.length}문항 중 ${applied}문항에 모범답안을 넣었어요. (PDF ${pages}쪽)\n넣은 번호: ${nums}`;
    } catch (e) {
      return 'PDF를 읽지 못했어요.';
    } finally {
      progress.close();
    }
  },

  /** 모범답안 한 장: 사진이면 줄여서, PDF면 첫 쪽 */
  async imageFromFile(file) {
    if (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) {
      const pdf = await PDFWork.open(await file.arrayBuffer());
      const page = await pdf.getPage(1);
      const { blob } = await PDFWork.renderTrimmed(page);
      await pdf.destroy();
      return blob;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = url;
      });
      const maxSide = 1800;
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
    } finally {
      URL.revokeObjectURL(url);
    }
  },
};
