'use strict';
// The drawer's controls for holding a step more than once in the same process
// (the data side is in steps.js).

function roundsSection(c, s){
  const prior = stepPrior(c, s.k), done = !!c.steps[s.k];
  if (!done && !prior.length) return '';
  return `<div class="step-rounds">
    ${prior.map((d, i) => `<span class="round-chip">${i + 1}回目<input type="date" class="round-date" value="${esc(d)}" data-round-date="${s.k}" data-i="${i}" title="${i + 1}回目の日付。直すと古い順に並べ直します" aria-label="${esc(s.l)}の${i + 1}回目の日付"><button type="button" class="linkbtn" data-round-del="${s.k}" data-i="${i}" title="この回を消す" aria-label="${i + 1}回目を消す">✕</button></span>`).join('')}
    ${done ? `<button type="button" class="linkbtn round-add" data-round-add="${s.k}" title="同じ工程で${esc(s.l)}をもう一度したときに、その日付を足す">＋ もう1回</button>` : ''}
  </div>`;
}

function roundsCell(){
  if (!ui.open || ui.open.kind) return null;
  const {fn} = find(ui.open.item, ui.open.fn);
  return fn ? cellForEdit(fn, ui.open.ph) : null;
}
const roundLabel = k => STEPS.find(x => x.k === k)?.l || '';

document.addEventListener('click', e => {
  const add = e.target.closest('[data-round-add]'), del = e.target.closest('[data-round-del]');
  if (!add && !del) return;
  e.preventDefault();
  const c = roundsCell();
  if (!c) return;
  if (add){
    // 足した回は今日の日付で入る。押しすぎたら ✕ か Ctrl+Z で戻す
    const k = add.dataset.roundAdd;
    undoPoint(`${roundLabel(k)}の回を足す`, {quiet: true});
    stepAddRound(c, k, fmt(today()));
    touch(c);
  } else {
    const k = del.dataset.roundDel, i = +del.dataset.i;
    undoPoint(`${roundLabel(k)}の${i + 1}回目を消す`, {quiet: true});
    stepRemovePrior(c, k, i);
    touch(c);
  }
  save(); render();
});

document.addEventListener('change', e => {
  const t = e.target.closest('[data-round-date]');
  if (!t) return;
  const c = roundsCell();
  if (!c) return;
  const k = t.dataset.roundDate, i = +t.dataset.i;
  // 日付を空にしたときは消すのと同じなので、✕ と同じく元に戻せるようにする
  undoPoint(`${roundLabel(k)}の${i + 1}回目の日付を直す`, {quiet: true});
  stepSetRoundDate(c, k, i, DATE_RE.test(t.value) ? t.value : '');
  touch(c); save(); render();
});
