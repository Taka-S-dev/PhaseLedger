'use strict';
// Reordering rows and panels by dragging their handle (the ↑↓ buttons stay for the keyboard).
// Pointer events are used instead of the browser's drag-and-drop: in the desktop app the window
// takes drag-and-drop for dropping files to attach, so the page never receives those events.
// Rows are moved by id next to the row they are dropped beside, so a filtered view (where some
// rows are hidden) still puts the row where it appeared to go.

const REORDER = {drag:null};

// 並べ替えられる一覧。kind ごとに、どの配列を並べ替えるか（row はつかんだ行の要素）
const REORDER_LISTS = {
  template:   () => state.settings.phases,
  itemPhases: () => find(ui.open?.item)?.it?.phases,
  qinput:     () => qEditable().inputs,
  qind:       () => qEditable().indicators,
  items:      () => state.items,
  functions:  row => find(row.dataset.reorderItem)?.it?.functions,
};

const reorderHandle = (title = 'ドラッグで並べ替え') => `<span class="drag-handle" data-drag-handle title="${esc(title)}" aria-hidden="true">⠿</span>`;
const reorderAttrs = (kind, id, extra = '') => `data-reorder-row data-reorder-kind="${kind}" data-reorder-id="${esc(id)}" ${extra}`;

function reorderRows(d){ return [...d.container.children].filter(el => el.matches('[data-reorder-row]') && el.dataset.reorderKind === d.kind); }

// 置き場所は「ほかの行のうち、真ん中がポインタより上にある行の数」
function reorderTarget(d, y){
  return reorderRows(d).filter(r => r !== d.row && y > r.getBoundingClientRect().top + r.getBoundingClientRect().height / 2).length;
}

// 差し込む位置に線を出す（その位置の次に来る行の上、末尾なら最後の行の下）。
// 線は行とは別の要素として一番手前に描く。行に描くと、持ち上げた行やセルの中身に隠れるため
function reorderGuide(d){
  if (!d.guide){
    d.guide = document.createElement('div');
    d.guide.className = 'reorder-guide';
    (d.container.closest('dialog') || document.body).append(d.guide);
  }
  return d.guide;
}
function reorderMark(d, to){
  const rows = reorderRows(d);
  for (const el of rows) el.classList.remove('drop-before', 'drop-after');
  const g = reorderGuide(d), others = rows.filter(r => r !== d.row);
  if (to === d.from || !others.length){ g.hidden = true; return; }
  const before = to < others.length;
  const target = before ? others[to] : others.at(-1);
  target.classList.add(before ? 'drop-before' : 'drop-after');
  const r = target.getBoundingClientRect(), box = (d.container.closest('table') || d.container).getBoundingClientRect();
  g.hidden = false;
  g.style.left = `${box.left}px`;
  g.style.width = `${box.width}px`;
  g.style.top = `${(before ? r.top : r.bottom) - 2}px`;
}

// 見えている行のうち、落とした位置の次の行の前へ（末尾なら最後の行の後ろへ）動かす
function reorderApply(d){
  const list = REORDER_LISTS[d.kind]?.(d.row);
  if (!list || d.to === d.from) return false;
  const others = reorderRows(d).filter(r => r !== d.row);
  if (!others.length) return false;
  const at = list.findIndex(x => x.id === d.row.dataset.reorderId);
  if (at < 0) return false;
  // ひな形の並べ替えは開発アイテムの工程にも及ぶので、Ctrl+Z で戻せるようにする
  const oldNames = d.kind === 'template' ? list.map(x => x.name) : null;
  if (oldNames) undoPoint('工程のひな形の並べ替え', {quiet: true});
  const [moved] = list.splice(at, 1);
  const before = others[d.to], after = others.at(-1);
  let index = before ? list.findIndex(x => x.id === before.dataset.reorderId)
                     : list.findIndex(x => x.id === after.dataset.reorderId) + 1;
  if (index < 0) index = list.length;
  list.splice(index, 0, moved);
  if (oldNames) templateOrderFollow(oldNames);
  return true;
}

document.addEventListener('pointerdown', e => {
  const h = e.target.closest('[data-drag-handle]');
  if (!h || e.button !== 0) return;
  const row = h.closest('[data-reorder-row]');
  if (!row) return;
  e.preventDefault();
  try { h.setPointerCapture(e.pointerId); } catch {}
  const d = {kind:row.dataset.reorderKind, container:row.parentElement, row, startY:e.clientY};
  d.from = d.to = reorderRows(d).indexOf(row);
  REORDER.drag = d;
  row.classList.add('dragging');
  document.body.classList.add('reordering');
});
document.addEventListener('pointermove', e => {
  const d = REORDER.drag;
  if (!d) return;
  d.to = reorderTarget(d, e.clientY);
  reorderMark(d, d.to);
  // つかんだ行を、持ち上げてポインタについてこさせる（置く位置は線で示す）
  d.row.style.transform = `translateY(${e.clientY - d.startY}px)`;
});
function reorderEnd(commit){
  const d = REORDER.drag;
  if (!d) return;
  REORDER.drag = null;
  d.row.classList.remove('dragging');
  d.row.style.transform = '';
  d.guide?.remove();
  document.body.classList.remove('reordering');
  for (const el of reorderRows(d)) el.classList.remove('drop-before', 'drop-after');
  if (commit && reorderApply(d)){ save(); render(); }
}
document.addEventListener('pointerup', () => reorderEnd(true));
document.addEventListener('pointercancel', () => reorderEnd(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && REORDER.drag){ e.preventDefault(); reorderEnd(false); } }, true);
