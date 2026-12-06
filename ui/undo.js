'use strict';
// Undo for deletions and whole-data replacements made outside the list's own edit history
// (process map, process settings, links, import). Each entry keeps the data before and right
// after the change; it is restored only while nothing else has changed since, so a newer edit,
// mine or someone else's, is never thrown away.
const undo = {stack: []};

// quiet: the change shows right where it was made (a small edit in the open panel), so only
// Ctrl+Z offers the undo; deletions that make something disappear also get a toast.
function undoPoint(label, {quiet = false} = {}){
  const entry = {label, time: Date.now(), before: JSON.stringify(state), after: null};
  undo.stack.push(entry);
  if (undo.stack.length > 10) undo.stack.shift();
  // The action changes the data right after this call; record the result once it has.
  queueMicrotask(() => {
    entry.after = JSON.stringify(state);
    if (entry.after === entry.before) { undo.stack.splice(undo.stack.indexOf(entry), 1); return; }
    if (!quiet) toastUndo(`${label}を取り消すには「元に戻す」か Ctrl+Z`);
  });
}

function undoAvailable(){ return undo.stack.length > 0 || grid.history.length > 0; }

// The newest change wins, whichever history holds it.
function undoLatest(){
  const s = undo.stack.at(-1), g = grid.history.at(-1);
  if (!s && !g){ toast('取り消せる操作はありません'); return; }
  if (s && (!g || s.time >= (g.time || 0))) undoRestore(s);
  else gridUndo();
}

function undoRestore(entry){
  if (JSON.stringify(state) !== entry.after){
    undo.stack.splice(undo.stack.indexOf(entry), 1);
    toast(`その後にデータが変わったため、「${entry.label}」は元に戻せません`);
    return;
  }
  state = JSON.parse(entry.before);
  undo.stack.pop();
  // 開いていた詳細パネルは、その機能がまだあれば開いたままにする
  if (!ui.open || ui.open.kind || !find(ui.open.item, ui.open.fn).fn) ui.open = null;
  save(); render();
  toast(`「${entry.label}」を取り消しました`);
}

// A message with a button that undoes the change it reports.
function toastUndo(msg){
  toast(msg);
  const t = $('#toast'), b = document.createElement('button');
  b.type = 'button'; b.textContent = '元に戻す';
  b.addEventListener('click', () => { t.hidden = true; undoLatest(); });
  t.append(' ', b); t.classList.add('has-action');
}

document.addEventListener('keydown', e => {
  if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
  // 文字を入力中の欄では、ブラウザの「入力の取り消し」に任せる
  if (grid.editor || isEditing() || $('#dlg').open) return;
  e.preventDefault();
  undoLatest();
});
