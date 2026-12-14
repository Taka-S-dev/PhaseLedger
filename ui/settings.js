'use strict';
// Settings open in a window over the page. Changes made there apply to the page at once so the
// person can see them, but nothing is written to the shared data file until 保存; キャンセル, ✕
// and Esc put everything back as it was when the window opened.

const SETTINGS = {snap:null, tab:'phases'};

const settingsDialog = () => $('#settingsDlg');
const settingsText = () => JSON.stringify(strip(state));
const settingsChanged = () => !!SETTINGS.snap && settingsText() !== SETTINGS.snap.text;

function renderSettings(){
  const d = settingsDialog();
  if (!d?.open) return;
  const body = $('#settingsBody'), y = body.scrollTop;
  body.innerHTML = viewSettings();
  body.scrollTop = y;
  $('#settingsState').textContent = settingsChanged() ? '保存していない変更があります' : '';
}

// 開いたときの状態を控える。同期は開いているあいだ止まる（syncOnce が見ている）
function settingsOpen(){
  SETTINGS.snap = {state:clone(state), text:settingsText(), rev:sync.rev, undo:undo.stack.length, grid:grid.history.length};
  settingsDialog().showModal();
  renderSettings();
  $('#settingsBody').scrollTop = 0;
}

function settingsClose(){
  SETTINGS.snap = null;
  if (settingsDialog().open) settingsDialog().close();
}

function settingsKeep(){
  const changed = settingsChanged();
  settingsClose();
  render();
  scheduleSync(100);
  if (changed) toast('設定を保存しました');
}

function settingsDiscard(){
  const s = SETTINGS.snap;
  if (!s){ settingsClose(); return; }
  state = s.state;
  sync.rev = s.rev;
  // 開いているあいだの操作は、元に戻す履歴からも外す（戻すと、捨てた変更がよみがえるため）
  undo.stack.length = Math.min(undo.stack.length, s.undo);
  grid.history.length = Math.min(grid.history.length, s.grid);
  settingsClose();
  persistLocal();
  render();
  scheduleSync(100);
}

async function settingsCancel(){
  if (settingsChanged() && !(await askConfirm('保存していない変更があります。変更を捨てて閉じますか？', {ok:'変更を捨てる', danger:true}))) return;
  settingsDiscard();
}

// データを丸ごと置き換える操作（サンプルに戻す・すべて削除）は、その場で確定させて窓を閉じる
function settingsCommitIfOpen(){
  if (settingsDialog()?.open) settingsKeep();
}

const settingsActions = {
  openSettings: () => { settingsOpen(); return false; },
  settingsSave: () => { settingsKeep(); return false; },
  settingsCancel: () => { settingsCancel(); return false; },
  settingsTab: el => { SETTINGS.tab = el.dataset.tab; renderSettings(); $('#settingsBody').scrollTop = 0; return false; },
};

document.addEventListener('DOMContentLoaded', () => {
  // Esc はキャンセルと同じ（変更があれば確かめる）
  settingsDialog()?.addEventListener('cancel', e => { e.preventDefault(); settingsCancel(); });
});

// Ctrl+, opens the settings, as in most desktop apps.
document.addEventListener('keydown', e => {
  if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key !== ',') return;
  if ($('#dlg').open || $('#settingsDlg').open || document.body.classList.contains('gated')) return;
  e.preventDefault();
  settingsOpen();
});
