'use strict';
// The history of requests from other programs: what each request changed, when, on whose behalf,
// and from what source (minutes and the like). The record is the results the app already leaves in
// the inbox's done folder, so every PC sees the same history and nothing extra is stored in the
// data. Each change links back to its row.

const HISTORY = {entries:null, error:'', filter:null, showAll:false};
const HISTORY_LIMIT = 200;

// 詳細パネルの下：最終更新の日付と、誰が・どこから。依頼で変わった行は、その依頼の履歴へ飛べる
function lastChangeFoot(c){
  const lc = c.lastChange, date = esc(c.updated || '—');
  if (!lc) return `<span>最終更新 ${date}</span>`;
  const who = lc.by ? `（${esc(lc.by)}）` : '';
  if (lc.via !== 'request') return `<span>最終更新 ${date}・画面で更新${who}</span>`;
  const src = lc.source ? `<span class="lc-source" title="${esc(lc.source)}">もと：${esc(historySourceName(lc.source))}</span>` : '';
  return `<span>最終更新 ${date}・<b class="lc-req">ほかのプログラムが更新</b>${who}</span>${src}${APP ? '<button type="button" class="linkbtn" data-history-cell>この行の変更の記録</button>' : ''}`;
}
// 長いパスは、ファイル名だけを見せる（全体は title に）
const historySourceName = s => String(s).split(/[\\/]/).filter(Boolean).at(-1) || String(s);

async function historyLoad(){
  try {
    const list = await invoke('inbox_history', {limit:HISTORY_LIMIT});
    HISTORY.entries = list.map(historyNormalize).filter(Boolean);
    HISTORY.error = '';
  } catch (e) { HISTORY.entries = []; HISTORY.error = e.message || String(e); }
}
// 共有フォルダのファイルなので、形が崩れていても画面が止まらないよう、使う所だけを整えて読む
function historyNormalize(e){
  let r; try { r = JSON.parse(e.text); } catch { return null; }
  if (!isObj(r)) return null;
  const str = v => typeof v === 'string' ? v : '';
  const id = v => typeof v === 'string' && ID_RE.test(v) ? v : '';
  return {ok:r.ok === true, dryRun:r.dryRun === true, by:str(r.by), source:str(r.source), request:str(r.request), processedAt:str(r.processedAt),
    changes:(Array.isArray(r.changes) ? r.changes : []).filter(isObj).map(c => ({where:str(c.where), field:str(c.field), before:c.before, after:c.after,
      itemId:id(c.itemId), functionId:id(c.functionId), phaseId:id(c.phaseId)})),
    errors:Array.isArray(r.errors) ? r.errors.filter(isObj) : [], file:str(e.name), modified:e.modified};
}

function historyWhen(r){
  const d = new Date(r.processedAt || r.modified || 0);
  return isNaN(d) ? '' : `${fmt(d).replace(/-/g, '/')} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function historyKind(r){
  if (!r.ok) return ['fail', '失敗'];
  if (r.dryRun) return ['dry', '確かめのみ'];
  if (!r.changes?.length) return ['none', '変更なし'];
  return ['ok', '反映'];
}
const HISTORY_FIELD = {due:'レビュー予定日', ticket:'チケット', owner:'担当', note:'備考', na:'対象外', links:'リンク',
  item:'開発アイテム', function:'機能', name:'名前', parent:'親機能', archived:'アーカイブ'};
function historyField(f){
  const [a, b] = String(f).split('.');
  const step = STEPS.find(s => s.k === b);
  if (a === 'steps' && step) return step.l;
  if (a === 'rounds' && step) return `${step.l}（回）`;
  if (a === 'skipped' && step) return `${step.l}の省略`;
  if (a === 'metricItem' || a === 'indicator') return '内容';
  if (a === 'threshold') return '基準値';
  if (a === 'metrics') return qInput(b)?.label || b;
  return HISTORY_FIELD[f] || f;
}
function historyValue(v){
  if (v == null || v === '') return '<span class="muted">なし</span>';
  if (Array.isArray(v)) return esc(v.join(' / '));
  if (typeof v === 'object') return esc(v.label ? `${v.label} <${v.target}>` : v.target || v.name || JSON.stringify(v));
  if (typeof v === 'boolean') return v ? 'はい' : 'いいえ';
  return esc(String(v));
}

function historyBody(){
  if (HISTORY.entries == null) return '<p class="muted">読み込み中…</p>';
  if (HISTORY.error) return `<p class="hist-error">${esc(HISTORY.error)}</p>`;
  const f = HISTORY.filter;
  let list = HISTORY.entries;
  if (f) list = list.filter(r => r.changes?.some(c => c.functionId === f.fn && c.phaseId === f.ph));
  else if (!HISTORY.showAll) list = list.filter(r => r.ok && !r.dryRun && r.changes?.length);
  const hidden = f ? 0 : HISTORY.entries.length - list.length;
  const top = f
    ? `<div class="hist-filter">「${esc(f.label)}」の変更だけ <button type="button" class="linkbtn" data-history-clear>すべて見る</button></div>`
    : `<label class="hist-all"><input type="checkbox" data-history-all ${HISTORY.showAll ? 'checked' : ''}> 入らなかったもの（失敗・試しただけ・変更なし）も出す${hidden && !HISTORY.showAll ? `<span class="muted">（${hidden}件）</span>` : ''}</label>`;
  if (!list.length) return top + (f ? '<p class="muted hist-empty">この行を変えたものはありません。</p>' : historyEmpty());
  return top + list.map((r, ri) => {
    const [cls, label] = historyKind(r);
    const changes = (r.changes || []).filter(c => !f || (c.functionId === f.fn && c.phaseId === f.ph));
    const rowsHtml = changes.map(c => {
      const target = c.functionId && c.phaseId && find(c.itemId, c.functionId).fn
        ? `<button type="button" class="linkbtn" data-history-open data-item="${esc(c.itemId)}" data-fn="${esc(c.functionId)}" data-ph="${esc(c.phaseId)}" title="この行の詳細を開く">${esc(c.where)}</button>`
        : esc(c.where || '');
      return `<tr><td>${target}</td><td>${esc(historyField(c.field))}</td><td class="hist-v">${historyValue(c.before)}</td><td class="hist-arrow">→</td><td class="hist-v">${historyValue(c.after)}</td></tr>`;
    }).join('');
    // 結果のファイルは共有フォルダにあるので、中身はすべて文字として扱う
    const errs = (Array.isArray(r.errors) ? r.errors : []).map(e => `<li>${Number.isInteger(e?.index) ? `${e.index + 1}件目` + (e.op ? `（${esc(e.op)}）` : '') + '：' : ''}${esc(e?.message ?? '')}</li>`).join('');
    return `<article class="hist-entry">
      <header><span class="hist-kind ${cls}">${label}</span><span class="hist-when">${esc(historyWhen(r))}</span>
        ${r.by ? `<span class="hist-by">${esc(r.by)}</span>` : ''}
        ${r.source ? `<span class="hist-src" title="${esc(r.source)}">もと：${esc(historySourceName(r.source))}</span>` : ''}
        <span class="muted hist-req" title="ほかのプログラムが置いたファイル">${esc(r.request || r.file)}</span>
        ${changes.length ? `<span class="muted">${changes.length}件</span>` : ''}</header>
      ${rowsHtml ? `<table class="hist-changes"><tbody>${rowsHtml}</tbody></table>` : ''}
      ${errs ? `<ul class="hist-errors">${errs}</ul>` : ''}
    </article>`;
  }).join('');
}

function historyDialog(){
  let d = document.getElementById('historyDlg');
  if (!d){
    d = document.createElement('dialog'); d.id = 'historyDlg'; d.className = 'history-dlg';
    d.setAttribute('aria-labelledby', 'historyTitle');
    document.body.append(d);
  }
  return d;
}
// まだ記録がないときは、何の画面か、どうすれば記録が出るかを書く
function historyEmpty(){
  return `<div class="hist-empty"><p>まだ、ほかのプログラムが入れた変更はありません。</p>
    <p class="muted">AIエージェントや自作のスクリプトが、このアプリのデータに変更を入れると、いつ・誰が・何をもとに・どこを変えたかがここに並びます。画面で人が入れた変更は出ません。</p>
    ${HANDOFF.guidePath ? `<p class="muted">エージェントには「${esc(HANDOFF.guidePath)} を読んで、その決まりに従って〜して」と頼みます。やり方はこのファイルに書いてあります。</p>` : ''}</div>`;
}
function historyRender(){
  const d = historyDialog();
  d.innerHTML = `<div class="hd-head"><h2 id="historyTitle">ほかのプログラムが入れた変更</h2>
      <span class="muted">AIエージェントや自作のスクリプトが入れた変更の記録（新しい順・${HISTORY_LIMIT}件まで）</span>
      <button type="button" class="hd-reload" data-history-reload title="読み直す">読み直す</button>
      <button type="button" class="hd-x" data-history-close aria-label="閉じる">✕</button></div>
    <div class="hd-body">${historyBody()}</div>`;
}
async function historyOpen(filter = null){
  if (!APP){ notify('反映の履歴は、デスクトップアプリで見られます。'); return; }
  HISTORY.filter = filter; HISTORY.entries = null;
  historyRender();
  const d = historyDialog();
  if (!d.open) d.showModal();
  await historyLoad();
  historyRender();
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-history-close],[data-history-reload],[data-history-open],[data-history-clear],[data-history-cell]');
  if (!t) return;
  e.preventDefault();
  if (t.matches('[data-history-close]')) historyDialog().close();
  else if (t.matches('[data-history-reload]')) historyOpen(HISTORY.filter);
  else if (t.matches('[data-history-clear]')){ HISTORY.filter = null; historyRender(); }
  else if (t.matches('[data-history-cell]')){
    const {fn} = find(ui.open?.item, ui.open?.fn), ph = find(ui.open?.item).it?.phases.find(p => p.id === ui.open?.ph);
    if (fn && ph) historyOpen({fn:fn.id, ph:ph.id, label:`${fn.name} ／ ${ph.name}`});
  } else {
    historyDialog().close();
    ui.open = {item:t.dataset.item, fn:t.dataset.fn, ph:t.dataset.ph};
    // アーカイブした開発アイテムの行なら、アーカイブの画面で開く
    if (find(t.dataset.item).it?.archived) ui.tab = 'archive';
    render();
  }
});
document.addEventListener('change', e => {
  if (!e.target.matches('[data-history-all]')) return;
  HISTORY.showAll = e.target.checked; historyRender();
});
