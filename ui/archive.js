'use strict';
// Archiving: a finished development item is put away so the everyday views show only work in
// progress. It keeps all its records, stays in the analysis (its history still counts), and can
// be brought back from the archive view at any time.

const itemArchived = it => !!it.archived;
const activeItems = () => state.items.filter(it => !itemArchived(it));
const archivedItems = () => state.items.filter(itemArchived)
  .sort((a, b) => b.archived.localeCompare(a.archived) || a.name.localeCompare(b.name, 'ja'));

// 開発アイテムの必要手順の進み具合（対象外は数えない）
function itemProgress(it){
  let t = 0, a = 0;
  for (const fn of it.functions) for (const ph of it.phases){
    const st = status(getCell(fn, ph.id));
    if (st.code !== 'na'){ t++; if (st.code === 'done') a++; }
  }
  return {total:t, done:a, complete:t > 0 && a === t};
}

function archiveButton(it){
  const {complete} = itemProgress(it);
  return `<button data-act="archiveItem" data-item="${esc(it.id)}" class="${complete ? 'archive-ready' : ''}"
    title="${complete ? 'すべての工程が完了しています。アーカイブすると普段の画面から隠れます（「アーカイブ」でいつでも見られ、戻せます）' : 'この開発アイテムを普段の画面から隠す（「アーカイブ」でいつでも見られ、戻せます）'}">${complete ? '✓ 完了 → アーカイブ' : 'アーカイブ'}</button>`;
}

const archiveActions = {
  archiveItem: async el => {
    const id = el.dataset.item, it0 = find(id).it;
    if (!it0) return false;
    const {total, done, complete} = itemProgress(it0);
    if (!complete && !(await askConfirm(`「${it0.name}」は、まだ終わっていない手順があります（${done}/${total}）。アーカイブして普段の画面から隠しますか？\nアーカイブの画面でいつでも見られ、戻せます。`, {ok:'アーカイブする'}))) return false;
    // 確認を待つあいだにデータが読み直されていることがあるので、id で探し直す
    const {it} = find(id); if (!it) return false;
    undoPoint(`「${it.name}」のアーカイブ`);
    it.archived = fmt(today());
    if (ui.open?.item === it.id) ui.open = null;
    if (ui.item === it.id) ui.item = '';
    save(); render();
    return false;
  },
  archiveClear: () => { ui.archiveTag = ''; ui.query = ''; const s = $('#fSearch'); if (s) s.value = ''; },
  archiveTag: el => { ui.archiveTag = ui.archiveTag === el.dataset.tag ? '' : el.dataset.tag; },
  unarchiveItem: el => {
    const {it} = find(el.dataset.item);
    if (!it) return false;
    undoPoint(`「${it.name}」を戻す`);
    delete it.archived;
    if (ui.open?.item === it.id) ui.open = null;
    // 最後の1件を戻したら、アーカイブの画面は空になるので一覧に戻る
    if (!archivedItems().length) ui.tab = 'matrix';
    save(); render();
    return false;
  },
};

// 検索の対象：開発アイテム・機能の名前と担当、タグ、機能の備考、記録のチケット・担当・備考
function archiveText(it){
  const parts = [it.name, it.owner, ...(it.tags || [])];
  for (const fn of it.functions){
    parts.push(fn.name, fn.owner, fn.note);
    for (const c of Object.values(fn.cells || {})) parts.push(c.ticket, c.owner, c.note);
  }
  return parts.filter(Boolean).join(' ').toLowerCase();
}

function viewArchive(){
  const list = archivedItems();
  if (!list.length) return `<div class="panel empty">アーカイブした開発アイテムはありません。<br>工程マップの各開発アイテムの「アーカイブ」で、終わったものを普段の画面から隠せます。</div>`;
  const tags = [...new Set(list.flatMap(it => it.tags || []))].sort((a, b) => a.localeCompare(b, 'ja'));
  if (!tags.includes(ui.archiveTag)) ui.archiveTag = '';
  const q = ui.query.trim().toLowerCase();
  const shown = list.filter(it => (!ui.archiveTag || (it.tags || []).includes(ui.archiveTag)) && (!q || archiveText(it).includes(q)));
  // タグが増えても場所を取らず、文字を打てば頭から選べるように、普段の画面と同じ選択欄にする
  const choices = [{value:'', label:'すべてのタグ'}, ...tags.map(t => ({value:t, label:`#${t}`, count:list.filter(it => it.tags.includes(t)).length}))];
  pickerDefine('archiveTag', {choices, value:ui.archiveTag, example:tags[0], onPick: v => { ui.archiveTag = v; render(); }});
  const tagSelect = tags.length ? pickerTrigger('archiveTag', {choices, value:ui.archiveTag, label:'アーカイブをタグで絞り込み'}) : '';
  const filtered = shown.length !== list.length;
  const head = `<section class="panel archive-head"><div class="archive-title"><h2>アーカイブ <span class="muted">${filtered ? `${list.length}件中 ${shown.length}件` : `${list.length}件`}</span></h2>
    ${tagSelect}${filtered ? '<button type="button" class="linkbtn" data-act="archiveClear">条件を解除</button>' : ''}</div>
    <p class="hint">普段の画面（一覧・要対応・工程マップ）から隠した開発アイテムです。記録はそのまま残り、分析には含めます。「戻す」で普段の画面に戻ります。</p></section>`;
  const none = `<div class="panel empty">条件に合うアーカイブはありません。</div>`;
  return head + (shown.length ? shown.map(it => itemSection(it, {archived:true})).join('') : none);
}
