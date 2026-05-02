/* マーカー描画エンジン (グローバル: window.MemorizeMarker)
 * - 2 つの canvas (base / marker) を扱う
 * - ストロークは {tool, color, size, points:[[x,y],...]} 形式
 * - ストローク単位のヒットテストで「タップで一時的に表示/隠す」
 */
(function () {
  const TOOLS = ['marker', 'highlight', 'mosaic', 'erase', 'pan', 'note'];

  function createEngine(opts) {
    const {
      stage,        // .canvas-stage
      baseCanvas,   // 画像/PDF描画用
      markerCanvas, // マーカー描画用
      wrap,         // .canvas-wrap
      onChange,     // (strokes) => {}
      onTap         // (strokeIdx) => {}
    } = opts;

    const baseCtx = baseCanvas.getContext('2d');
    const mctx = markerCanvas.getContext('2d');

    let state = {
      tool: 'marker',
      color: '#ef4444',
      size: 22,
      strokes: [],
      hidden: new Set(),     // 一時非表示(タップで表示中)のインデックス
      undoStack: [],
      redoStack: [],
      revealAll: false,
      scale: 1,
      tx: 0, ty: 0,
      baseW: 0, baseH: 0,
      drawing: false,
      currentStroke: null,
      // ピンチ
      pinch: null,
      // タップ判定
      pointerStart: null,
      moved: false,
      // クイズモード
      quizMode: false,
      quizOrder: [],
      quizIdx: 0
    };

    function fitTransform() {
      if (!state.baseW || !state.baseH) return;
      const wr = wrap.getBoundingClientRect();
      const sx = wr.width / state.baseW;
      const sy = wr.height / state.baseH;
      const s = Math.min(sx, sy);
      state.scale = s;
      state.tx = (wr.width - state.baseW * s) / 2;
      state.ty = (wr.height - state.baseH * s) / 2;
      applyTransform();
    }
    function applyTransform() {
      stage.style.transform = `translate(${state.tx}px, ${state.ty}px) scale(${state.scale})`;
    }
    function setBaseSize(w, h) {
      state.baseW = w; state.baseH = h;
      baseCanvas.width = w; baseCanvas.height = h;
      markerCanvas.width = w; markerCanvas.height = h;
      stage.style.width = w + 'px';
      stage.style.height = h + 'px';
      fitTransform();
    }

    function clientToLocal(clientX, clientY) {
      const r = stage.getBoundingClientRect();
      return {
        x: (clientX - r.left) / state.scale,
        y: (clientY - r.top) / state.scale
      };
    }

    // ===== 描画 =====
    function redraw() {
      mctx.save();
      mctx.clearRect(0, 0, state.baseW, state.baseH);
      for (let i = 0; i < state.strokes.length; i++) {
        if (state.revealAll) continue;
        if (state.hidden.has(i)) continue;
        if (state.quizMode && state.quizOrder[state.quizIdx] !== i) {
          // クイズモードでは現在の問題以外も全て表示
          // → 「他は隠す」流派にしたいので、ここは隠す
        }
        drawStroke(state.strokes[i]);
      }
      mctx.restore();
    }
    function drawStroke(stroke) {
      const { tool, color, size, points } = stroke;
      if (!points || points.length === 0) return;
      mctx.lineCap = 'round';
      mctx.lineJoin = 'round';
      mctx.lineWidth = size;

      if (tool === 'marker') {
        mctx.globalAlpha = 1.0;
        mctx.globalCompositeOperation = 'source-over';
        mctx.strokeStyle = color;
      } else if (tool === 'highlight') {
        mctx.globalAlpha = 0.5;
        mctx.globalCompositeOperation = 'multiply';
        mctx.strokeStyle = color;
      } else if (tool === 'mosaic') {
        // モザイク風: 同色の太いラインに白点ノイズを重ねる
        mctx.globalAlpha = 1.0;
        mctx.globalCompositeOperation = 'source-over';
        mctx.strokeStyle = color;
      }

      mctx.beginPath();
      mctx.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i++) {
        mctx.lineTo(points[i][0], points[i][1]);
      }
      mctx.stroke();

      if (tool === 'mosaic') {
        // ノイズを乗せて質感を出す
        mctx.save();
        mctx.globalAlpha = 0.35;
        for (let i = 0; i < points.length; i += 2) {
          const [x, y] = points[i];
          for (let j = 0; j < 6; j++) {
            const dx = (Math.random() - .5) * size;
            const dy = (Math.random() - .5) * size;
            mctx.fillStyle = j % 2 ? '#000' : '#fff';
            mctx.fillRect(x + dx - 1, y + dy - 1, 2, 2);
          }
        }
        mctx.restore();
      }
    }

    // ===== Pointer 入力 =====
    const pointers = new Map();

    function onPointerDown(e) {
      // pan/note は別処理
      if (state.quizMode && state.tool !== 'pan') {
        // クイズ中はストロークタップだけ受け付ける
        const local = clientToLocal(e.clientX, e.clientY);
        handleTap(local);
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      state.pointerStart = { x: e.clientX, y: e.clientY, t: Date.now() };
      state.moved = false;

      if (pointers.size === 2) {
        // ピンチ開始
        state.drawing = false;
        const arr = [...pointers.values()];
        const dx = arr[0].x - arr[1].x;
        const dy = arr[0].y - arr[1].y;
        state.pinch = {
          startDist: Math.hypot(dx, dy),
          startScale: state.scale,
          startCenter: { x: (arr[0].x + arr[1].x) / 2, y: (arr[0].y + arr[1].y) / 2 },
          startTx: state.tx, startTy: state.ty
        };
        return;
      }

      if (state.tool === 'pan') return; // 移動だけ
      if (state.tool === 'note') return; // クリックで処理

      const p = clientToLocal(e.clientX, e.clientY);
      state.drawing = true;
      state.currentStroke = {
        tool: state.tool === 'erase' ? 'erase' : state.tool,
        color: state.color,
        size: state.size,
        points: [[p.x, p.y]]
      };
      // 消しゴムは即時反応
      if (state.tool === 'erase') {
        eraseAt(p);
        state.drawing = false;
        state.currentStroke = null;
      } else {
        // 暫定ストローク表示のため再描画
        drawCurrent();
      }
      try { markerCanvas.setPointerCapture && markerCanvas.setPointerCapture(e.pointerId); } catch {}
    }

    function onPointerMove(e) {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (state.pointerStart) {
        const d = Math.hypot(e.clientX - state.pointerStart.x, e.clientY - state.pointerStart.y);
        if (d > 6) state.moved = true;
      }

      // ピンチ
      if (pointers.size === 2 && state.pinch) {
        const arr = [...pointers.values()];
        const dx = arr[0].x - arr[1].x;
        const dy = arr[0].y - arr[1].y;
        const dist = Math.hypot(dx, dy);
        const ratio = dist / state.pinch.startDist;
        const newScale = Math.max(0.2, Math.min(5, state.pinch.startScale * ratio));
        const cx = (arr[0].x + arr[1].x) / 2;
        const cy = (arr[0].y + arr[1].y) / 2;
        const wr = wrap.getBoundingClientRect();
        // 中心位置を基準に拡大
        const sx = state.pinch.startCenter.x - wr.left;
        const sy = state.pinch.startCenter.y - wr.top;
        const px = (sx - state.pinch.startTx) / state.pinch.startScale;
        const py = (sy - state.pinch.startTy) / state.pinch.startScale;
        state.scale = newScale;
        state.tx = (cx - wr.left) - px * newScale + (cx - state.pinch.startCenter.x);
        state.ty = (cy - wr.top) - py * newScale + (cy - state.pinch.startCenter.y);
        applyTransform();
        return;
      }

      // パン (1本指 + pan ツール)
      if (state.tool === 'pan' && pointers.size === 1) {
        if (state.pointerStart) {
          state.tx += (e.clientX - state.pointerStart.x);
          state.ty += (e.clientY - state.pointerStart.y);
          state.pointerStart = { x: e.clientX, y: e.clientY, t: state.pointerStart.t };
          applyTransform();
        }
        return;
      }

      if (!state.drawing || !state.currentStroke) return;
      const p = clientToLocal(e.clientX, e.clientY);
      const last = state.currentStroke.points[state.currentStroke.points.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) > 1) {
        state.currentStroke.points.push([p.x, p.y]);
        drawCurrent();
      }
    }

    function onPointerUp(e) {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) state.pinch = null;

      // タップ判定
      if (state.pointerStart && !state.moved && Date.now() - state.pointerStart.t < 350) {
        if (state.tool !== 'pan' && state.tool !== 'erase' && !state.drawing) {
          // 既にストローク作成中でない＝単独タップ
        }
        // ストローク作成中でも極小ならタップとして扱う
        const localStart = clientToLocal(state.pointerStart.x, state.pointerStart.y);
        if (state.tool === 'pan' || (state.currentStroke && state.currentStroke.points.length <= 2)) {
          handleTap(localStart);
        }
      }

      if (state.drawing && state.currentStroke && state.currentStroke.points.length > 1) {
        // ストローク確定
        state.undoStack.push(['add', state.strokes.length]);
        state.redoStack = [];
        state.strokes.push(state.currentStroke);
        if (typeof onChange === 'function') onChange(state.strokes);
      }
      state.drawing = false;
      state.currentStroke = null;
      state.pointerStart = null;
      state.moved = false;
      redraw();
    }

    function drawCurrent() {
      redraw();
      if (state.currentStroke) drawStroke(state.currentStroke);
    }

    // ===== タップ処理 =====
    function handleTap(local) {
      // ストロークのヒットテスト
      const hitIdx = hitTest(local);
      if (hitIdx >= 0) {
        if (state.quizMode) {
          // クイズ中はタップでめくる
          if (typeof onTap === 'function') onTap(hitIdx);
          return;
        }
        if (state.hidden.has(hitIdx)) state.hidden.delete(hitIdx);
        else state.hidden.add(hitIdx);
        redraw();
        if (typeof onTap === 'function') onTap(hitIdx);
      }
    }

    function hitTest(local) {
      // 後ろのストロークから判定（最後に描いた=上）
      const r2max = (state) => state * state;
      for (let i = state.strokes.length - 1; i >= 0; i--) {
        const s = state.strokes[i];
        const tol = (s.size / 2) + 6;
        const tol2 = tol * tol;
        const pts = s.points;
        for (let j = 0; j < pts.length - 1; j++) {
          if (segPointDist2(pts[j], pts[j + 1], [local.x, local.y]) <= tol2) return i;
        }
        if (pts.length === 1) {
          const dx = pts[0][0] - local.x, dy = pts[0][1] - local.y;
          if (dx * dx + dy * dy <= tol2) return i;
        }
      }
      return -1;
    }
    function segPointDist2(a, b, p) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const lensq = dx * dx + dy * dy;
      if (lensq === 0) {
        const ddx = a[0] - p[0], ddy = a[1] - p[1];
        return ddx * ddx + ddy * ddy;
      }
      let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lensq;
      t = Math.max(0, Math.min(1, t));
      const cx = a[0] + t * dx, cy = a[1] + t * dy;
      const ex = cx - p[0], ey = cy - p[1];
      return ex * ex + ey * ey;
    }

    function eraseAt(local) {
      const hit = hitTest(local);
      if (hit >= 0) {
        const removed = state.strokes.splice(hit, 1)[0];
        state.undoStack.push(['del', hit, removed]);
        state.redoStack = [];
        // hidden の index 補正
        const newHidden = new Set();
        state.hidden.forEach((i) => { if (i < hit) newHidden.add(i); else if (i > hit) newHidden.add(i - 1); });
        state.hidden = newHidden;
        if (typeof onChange === 'function') onChange(state.strokes);
        redraw();
      }
    }

    // ===== Public API =====
    function setStrokes(strokes) {
      state.strokes = Array.isArray(strokes) ? JSON.parse(JSON.stringify(strokes)) : [];
      state.undoStack = [];
      state.redoStack = [];
      state.hidden.clear();
      redraw();
    }
    function getStrokes() { return JSON.parse(JSON.stringify(state.strokes)); }
    function setTool(t) { if (TOOLS.includes(t)) state.tool = t; }
    function setColor(c) { state.color = c; }
    function setSize(s) { state.size = s; }
    function clearAll() {
      state.undoStack.push(['clear', state.strokes]);
      state.redoStack = [];
      state.strokes = [];
      state.hidden.clear();
      if (typeof onChange === 'function') onChange(state.strokes);
      redraw();
    }
    function undo() {
      const op = state.undoStack.pop();
      if (!op) return;
      if (op[0] === 'add') {
        const removed = state.strokes.pop();
        state.redoStack.push(['add', removed]);
      } else if (op[0] === 'del') {
        state.strokes.splice(op[1], 0, op[2]);
        state.redoStack.push(['del', op[1]]);
      } else if (op[0] === 'clear') {
        state.strokes = op[1];
        state.redoStack.push(['clear']);
      }
      if (typeof onChange === 'function') onChange(state.strokes);
      redraw();
    }
    function redo() {
      const op = state.redoStack.pop();
      if (!op) return;
      if (op[0] === 'add') {
        state.strokes.push(op[1]);
        state.undoStack.push(['add', state.strokes.length - 1]);
      } else if (op[0] === 'del') {
        const removed = state.strokes.splice(op[1], 1)[0];
        state.undoStack.push(['del', op[1], removed]);
      } else if (op[0] === 'clear') {
        state.undoStack.push(['clear', state.strokes]);
        state.strokes = [];
      }
      if (typeof onChange === 'function') onChange(state.strokes);
      redraw();
    }
    function toggleRevealAll() {
      state.revealAll = !state.revealAll;
      redraw();
      return state.revealAll;
    }
    function isRevealed() { return state.revealAll; }
    function rotate90() {
      // 画像とマーカーを 90° 回転
      const oldW = state.baseW, oldH = state.baseH;
      const tmp = document.createElement('canvas');
      tmp.width = oldH; tmp.height = oldW;
      const tctx = tmp.getContext('2d');
      tctx.translate(oldH, 0);
      tctx.rotate(Math.PI / 2);
      tctx.drawImage(baseCanvas, 0, 0);
      // 新サイズ適用
      setBaseSize(oldH, oldW);
      baseCtx.clearRect(0, 0, oldH, oldW);
      baseCtx.drawImage(tmp, 0, 0);
      // ストロークも回転
      state.strokes = state.strokes.map((s) => ({
        ...s,
        points: s.points.map(([x, y]) => [oldH - y, x])
      }));
      if (typeof onChange === 'function') onChange(state.strokes);
      redraw();
    }
    /** ストロークの境界ボックスを計算 */
    function strokeBBox(stroke) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [x, y] of stroke.points) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      // 単一ポイントの場合 (size 分の幅を持たせる)
      if (minX === maxX) { minX -= stroke.size / 2; maxX += stroke.size / 2; }
      if (minY === maxY) { minY -= stroke.size / 2; maxY += stroke.size / 2; }
      return { minX, minY, maxX, maxY, cy: (minY + maxY) / 2, height: maxY - minY };
    }

    /** 読み取り順 (左上→右下、行単位の水平スキャン) でストローク順序を決める */
    function readingOrderIndices(strokes) {
      if (!strokes || strokes.length === 0) return [];
      const items = strokes.map((s, i) => ({ idx: i, bbox: strokeBBox(s) }));

      // 行クラスタリング用のしきい値: 中央値の高さの 70%（最低 12px）
      const heights = items.map((x) => x.bbox.height).filter((h) => h > 0).sort((a, b) => a - b);
      const median = heights.length ? heights[Math.floor(heights.length / 2)] : 20;
      const threshold = Math.max(12, median * 0.7);

      // まず中央 y で昇順
      items.sort((a, b) => a.bbox.cy - b.bbox.cy);

      // 行に分割: 直前の行の平均 cy との差がしきい値以内なら同じ行
      const rows = [];
      let current = [];
      for (const it of items) {
        if (current.length === 0) {
          current.push(it);
        } else {
          const avgCy = current.reduce((s, x) => s + x.bbox.cy, 0) / current.length;
          if (Math.abs(it.bbox.cy - avgCy) <= threshold) {
            current.push(it);
          } else {
            rows.push(current);
            current = [it];
          }
        }
      }
      if (current.length) rows.push(current);

      // 各行内は左端 x で昇順（左→右）
      for (const row of rows) row.sort((a, b) => a.bbox.minX - b.bbox.minX);

      // フラット化
      const order = [];
      for (const row of rows) for (const it of row) order.push(it.idx);
      return order;
    }

    function startQuiz() {
      // 読み取り順 (左上→右下) で出題
      const order = readingOrderIndices(state.strokes);
      state.quizMode = true;
      state.quizOrder = order;
      state.quizIdx = 0;
      // 全部隠す
      state.hidden.clear();
      state.revealAll = false;
      redraw();
      return order.length;
    }
    function quizCurrent() {
      return { idx: state.quizIdx, total: state.quizOrder.length };
    }
    function quizShow() {
      const i = state.quizOrder[state.quizIdx];
      if (i != null) state.hidden.add(i);
      redraw();
    }
    function quizNext(remembered) {
      // 統計記録は呼び出し側
      state.quizIdx++;
      if (state.quizIdx >= state.quizOrder.length) {
        endQuiz();
        return null;
      }
      // 全部また隠す
      state.hidden.clear();
      redraw();
      return quizCurrent();
    }
    function endQuiz() {
      state.quizMode = false;
      state.quizOrder = [];
      state.quizIdx = 0;
      state.hidden.clear();
      redraw();
    }

    function drawBaseImage(img) {
      setBaseSize(img.naturalWidth || img.width, img.naturalHeight || img.height);
      baseCtx.drawImage(img, 0, 0);
    }
    function drawBaseCanvas(srcCanvas) {
      setBaseSize(srcCanvas.width, srcCanvas.height);
      baseCtx.drawImage(srcCanvas, 0, 0);
    }
    function exportFlatPNG() {
      const out = document.createElement('canvas');
      out.width = state.baseW; out.height = state.baseH;
      const ctx = out.getContext('2d');
      ctx.drawImage(baseCanvas, 0, 0);
      ctx.drawImage(markerCanvas, 0, 0);
      return out.toDataURL('image/png');
    }
    function resetView() { fitTransform(); }

    // イベント登録
    markerCanvas.style.pointerEvents = 'auto';
    markerCanvas.style.touchAction = 'none';
    // pan のときは stage 全体で受けたいので wrap でキャプチャ
    wrap.addEventListener('pointerdown', onPointerDown);
    wrap.addEventListener('pointermove', onPointerMove);
    wrap.addEventListener('pointerup', onPointerUp);
    wrap.addEventListener('pointercancel', onPointerUp);
    wrap.addEventListener('contextmenu', (e) => e.preventDefault());
    wrap.addEventListener('wheel', (e) => {
      // PCホイールでズーム
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = -e.deltaY * 0.0015;
      const newScale = Math.max(0.2, Math.min(5, state.scale * (1 + delta)));
      const wr = wrap.getBoundingClientRect();
      const cx = e.clientX - wr.left;
      const cy = e.clientY - wr.top;
      const px = (cx - state.tx) / state.scale;
      const py = (cy - state.ty) / state.scale;
      state.scale = newScale;
      state.tx = cx - px * newScale;
      state.ty = cy - py * newScale;
      applyTransform();
    }, { passive: false });
    window.addEventListener('resize', fitTransform);

    return {
      setStrokes, getStrokes,
      setTool, setColor, setSize,
      clearAll, undo, redo,
      toggleRevealAll, isRevealed,
      rotate90, resetView,
      drawBaseImage, drawBaseCanvas,
      startQuiz, quizCurrent, quizShow, quizNext, endQuiz,
      exportFlatPNG,
      _state: state
    };
  }

  window.MemorizeMarker = { createEngine };
})();
