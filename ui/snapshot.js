'use strict';
// Saves what is on screen (the current tab with its filters) as one HTML file for people who do
// not use the app: a still picture of the view. It has no scripts and loads nothing from outside,
// so it opens in any browser, can be attached to mail, and prints to PDF. Controls for editing
// are taken out; the colours, stamps and charts stay as they are on screen.

const SNAPSHOT_VIEWS = {list:'一覧', todo:'要対応', matrix:'工程マップ', timeline:'日程', analysis:'分析', archive:'アーカイブ'};

// 絞り込みの条件を文にする（見た人が、全体なのか一部なのかわかるように）
function snapshotFilters(){
  const out = [];
  if (ui.tab === 'archive'){
    if (ui.archiveTag) out.push(`タグ #${ui.archiveTag}`);
  } else {
    if (ui.item) out.push(`開発アイテム「${find(ui.item).it?.name || ''}」`);
    if (ui.tag) out.push(`タグ #${ui.tag}`);
    if (ui.phase) out.push(`工程「${ui.phase}」`);
    if (ui.owner) out.push(`担当「${ui.owner}」`);
    if (ui.todoOnly && ['list', 'matrix', 'timeline'].includes(ui.tab)) out.push('要対応のみ');
  }
  if (ui.query.trim()) out.push(`検索「${ui.query.trim()}」`);
  return out;
}

// 画面の部品のうち、見るだけの人には要らないもの（編集・並べ替え・メニュー）を外す
function snapshotClean(root){
  // 選択欄は、選んでいる値の文字にする（「期間 直近8週間」など、条件が読めるように）
  root.querySelectorAll('select').forEach(sel => {
    const span = document.createElement('span');
    span.className = 'snap-value'; span.textContent = sel.selectedOptions?.[0]?.textContent || '';
    sel.replaceWith(span);
  });
  // 説明の折りたたみは開いたまま残す（メニューは外す）
  root.querySelectorAll('details:not(.popmenu)').forEach(d => d.setAttribute('open', ''));
  root.querySelectorAll('.chart-panel h2 small').forEach(el => el.remove());
  root.querySelectorAll('.tl-controls, .tl-mode, .cal-nav, .cal-more, .rowbtns, .drag-handle, .col-resize, .sheet-tools, tr.new-row, details.popmenu, input, textarea, .picker, .itemhead button, .sheet-heading button, .completion-filter button, .empty button, .archive-head [data-act]').forEach(el => el.remove());
  // 工程マップのセルはボタンなので、同じ見た目の箱に置き換える
  root.querySelectorAll('button.cell').forEach(b => {
    const d = document.createElement('div');
    d.className = b.className.replace(/\b(sel)\b/g, '').trim();
    d.title = b.title; d.innerHTML = b.innerHTML;
    b.replaceWith(d);
  });
  // 一覧の「詳細」の列は、見るだけの人には要らないので列ごと隠す
  root.querySelectorAll('table.sheet').forEach(t => {
    const col = t.querySelector('colgroup col'), w = parseFloat(col?.style.width) || 0;
    col?.setAttribute('hidden', '');
    t.querySelectorAll('tr > :first-child').forEach(c => c.setAttribute('hidden', ''));
    const tw = parseFloat(t.style.width); if (tw && w) t.style.width = `${tw - w}px`;
  });
  // 残りのボタン（タグ・リンクの小さな部品など）は、文字だけ残す
  root.querySelectorAll('button').forEach(b => {
    const s = document.createElement('span');
    s.className = b.className; s.innerHTML = b.innerHTML;
    b.replaceWith(s);
  });
  for (const el of root.querySelectorAll('*')){
    for (const a of [...el.attributes]) if (a.name.startsWith('data-') || a.name === 'tabindex' || a.name.startsWith('on')) el.removeAttribute(a.name);
  }
  root.querySelectorAll('.sel').forEach(el => el.classList.remove('sel'));
  return root;
}

function snapshotCss(){
  let css = '';
  for (const sheet of document.styleSheets){
    try { for (const r of sheet.cssRules) css += r.cssText + '\n'; } catch {}
  }
  return css + `
body.snapshot{margin:0}
.snapshot .wrap{padding-bottom:40px}
.snap-head{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;padding:18px 0 12px;border-bottom:1px solid var(--line);margin-bottom:14px}
.snap-head h1{font-size:19px;margin:0}
.snap-head .snap-view{font-size:15px;font-weight:600}
.snap-head .snap-meta{font-size:12px;color:var(--muted)}
.snapshot .snap-value{font-weight:600;color:var(--ink);margin-left:4px}
.snapshot .cell{cursor:default;white-space:nowrap;line-height:normal}
.snapshot .sheet-scroll{max-height:none!important;height:auto!important;overflow:auto}
.snapshot .sheet th,.snapshot .sheet td{position:static!important;box-shadow:none!important}
@media print{
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .sheet-scroll,.tablewrap{overflow:visible!important}
  .panel{break-inside:avoid}
}`;
}

function snapshotHtml(){
  const view = SNAPSHOT_VIEWS[ui.tab] || '画面';
  const now = new Date();
  const stamp = `${fmt(today()).replace(/-/g, '/')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const filters = snapshotFilters();
  const body = snapshotClean($('#view').cloneNode(true)).innerHTML;
  const cls = [...document.body.classList].filter(c => !['drawer-open', 'gated'].includes(c)).concat('snapshot').join(' ');
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>工程進捗 ${esc(view)} ${esc(stamp)}</title>
<style>${snapshotCss().replace(/<\/style/gi, '<\\/style')}</style></head>
<body class="${esc(cls)}"><div class="wrap">
<header class="snap-head"><h1>工程進捗</h1><span class="snap-view">${esc(view)}</span>
<span class="snap-meta">${esc(stamp)} 時点${filters.length ? `・絞り込み：${esc(filters.join('、'))}` : '・すべて'}</span></header>
<div id="view">${body}</div>
</div></body></html>`;
}

function exportSnapshot(){
  if (document.body.classList.contains('gated')) return;
  const view = SNAPSHOT_VIEWS[ui.tab] || '画面';
  download(`工程進捗_${view}_${fmt(today())}.html`, snapshotHtml(), 'text/html');
}
