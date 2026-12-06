'use strict';
// Links attached to one record (a function's process): web pages, local files or folders,
// and paths on a file server. Each link has a target and an optional display name.
const LINK_MAX = 30, LINK_LABEL_MAX = 100, LINK_TARGET_MAX = 2000;
const LINK_ICON = {web:'🌐', local:'📄', share:'🗄'};

function linkKind(target){
  const t = String(target || '');
  if (/^https?:\/\/[^\s]+$/i.test(t)) return 'web';
  if (/^\\\\[?.]\\/.test(t)) return null;                 // \\?\ と \\.\ は扱わない
  if (/^\\\\[^\\/\s]+\\[^\\/]+/.test(t)) return 'share';  // \\server\share\...
  if (/^[a-z]:[\\/]/i.test(t)) return 'local';            // C:\...
  return null;
}
// Explorer's "copy as path" adds quotes, and file:// URLs are turned into plain paths.
function linkNormalize(target){
  let t = String(target || '').trim().replace(/^"(.*)"$/, '$1').trim();
  if (/^file:/i.test(t)){
    try {
      const u = new URL(t), p = decodeURIComponent(u.pathname);
      t = u.host ? `\\\\${u.host}${p.replace(/\//g, '\\')}` : p.replace(/^\/+/, '').replace(/\//g, '\\');
    } catch {}
  }
  return t;
}
const LINK_TRUST_KEY = 'phaseledger.trustedHosts';
// このPCで開いてよいと確かめたファイルサーバ。共有データには置かない（共有データを書ける人が足せないように）
function linkTrustedHosts(){
  try { const v = JSON.parse(localStorage.getItem(LINK_TRUST_KEY) || '[]'); return Array.isArray(v) ? v.filter(h => typeof h === 'string').slice(0, 50) : []; }
  catch { return []; }
}
function cellLinks(c){ return Array.isArray(c?.links) ? c.links : []; }
function linkText(l){ return l.label || l.target; }
function linksValid(list){
  return Array.isArray(list) && list.length <= LINK_MAX && list.every(l => l && typeof l === 'object' && !Array.isArray(l)
    && typeof l.target === 'string' && l.target.length <= LINK_TARGET_MAX
    && (l.label == null || (typeof l.label === 'string' && l.label.length <= LINK_LABEL_MAX)));
}
function linkAttrs(it, fn, ph, i){
  return `data-item="${esc(it.id)}" data-fn="${esc(fn.id)}" data-ph="${esc(ph.id)}" data-link="${i}"`;
}
function linkChips(it, fn, ph, c){
  return cellLinks(c).map((l, i) => `<button type="button" tabindex="-1" class="linkchip" data-link-open ${linkAttrs(it, fn, ph, i)} title="${esc(l.target)}">${LINK_ICON[linkKind(l.target)] || '🔗'} ${esc(linkText(l))}</button>`).join('');
}
function linkSection(it, fn, ph, c){
  const list = cellLinks(c);
  return `<ul class="linklist">${list.map((l, i) => { const kind = linkKind(l.target); return `<li>
      <button type="button" class="linkchip" data-link-open ${linkAttrs(it, fn, ph, i)} title="${esc(l.target)}">${LINK_ICON[kind] || '🔗'} ${esc(linkText(l))}</button>
      ${l.label ? `<span class="linktarget" title="${esc(l.target)}">${esc(l.target)}</span>` : '<span class="linktarget"></span>'}
      ${kind === 'local' || kind === 'share' ? `<button type="button" class="linkbtn" data-link-reveal ${linkAttrs(it, fn, ph, i)} title="入っているフォルダを開く">📂</button>` : ''}
      <button type="button" class="linkbtn" data-link-edit ${linkAttrs(it, fn, ph, i)} title="編集">✎</button>
      <button type="button" class="linkbtn" data-link-del ${linkAttrs(it, fn, ph, i)} title="削除">✕</button></li>`; }).join('')}</ul>
    ${list.length < LINK_MAX ? `<button type="button" class="linkadd" data-link-add ${linkAttrs(it, fn, ph, -1)} title="Webページ・ファイル・フォルダ・ファイルサーバの場所">＋ リンクを追加</button>` : ''}`;
}
function linkFrom(el){
  const {it, fn} = find(el.dataset.item, el.dataset.fn);
  const ph = it?.phases.find(p => p.id === el.dataset.ph);
  if (!fn || !ph) return null;
  return {it, fn, ph, i: Number(el.dataset.link)};
}
function linkDialog(title, link, onOk){
  formDialog(title, [
    {name:'target', label:'場所（URL、C:\\… のパス、\\\\サーバ\\共有\\… のパス）', required:true, value:link?.target, ph:'https://… / C:\\資料\\仕様書.xlsx / \\\\fileserver\\share\\…'},
    {name:'label', label:'表示名（任意。空欄なら場所をそのまま出します）', value:link?.label, ph:'例: 外部仕様書 v1.2'}],
  v => {
    const target = linkNormalize(v.target), label = v.label.slice(0, LINK_LABEL_MAX);
    if (!linkKind(target) || target.length > LINK_TARGET_MAX){
      toast('リンクを保存しませんでした。http(s):// で始まるURL、C:\\ のようなパス、\\\\サーバ\\共有 のパスを入れてください');
      return;
    }
    onOk(label ? {label, target} : {target});
  });
}
async function linkOpen(target, reveal = false){
  const kind = linkKind(target);
  if (kind === 'web'){
    if (APP) window.__TAURI__.opener.openUrl(target).catch(err => notify('開けませんでした: ' + err));
    else window.open(target, '_blank', 'noopener');
    return;
  }
  if (!kind){ toast('開けない形式のリンクです'); return; }
  if (!APP){
    // ブラウザからはファイルやフォルダを開けないので、場所をコピーして渡す
    try { await navigator.clipboard.writeText(target); toast('ブラウザでは開けないので、場所をコピーしました。エクスプローラーに貼ってください'); }
    catch { toast('ブラウザでは開けません: ' + target); }
    return;
  }
  const trusted = linkTrustedHosts();
  try { await window.__TAURI__.core.invoke('open_link', {target, reveal, trusted}); }
  catch (err) {
    const msg = String(err?.message || err), m = /^UNTRUSTED_HOST:(.+)$/.exec(msg);
    if (!m){ toast(msg); return; }
    // 開くだけでそのサーバにサインインの情報が送られるので、このPCで初めてのサーバは人に確かめる
    if (!(await askConfirm(`ファイルサーバ「${m[1]}」の場所を開きます。このPCでは初めてのサーバです。\n\n${target}\n\n知っているサーバなら「開く」を押してください（このPCに覚えます）。知らないサーバなら、キャンセルしてください。`, {ok:'開く', danger:true}))) return;
    try { localStorage.setItem(LINK_TRUST_KEY, JSON.stringify([...trusted, m[1]])); } catch {}
    linkOpen(target, reveal);
  }
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-link-open],[data-link-reveal],[data-link-add],[data-link-edit],[data-link-del]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const ref = linkFrom(b); if (!ref) return;
  const {fn, ph, i} = ref, links = cellLinks(getCell(fn, ph.id));
  if (b.hasAttribute('data-link-open') || b.hasAttribute('data-link-reveal')){
    if (links[i]) linkOpen(links[i].target, b.hasAttribute('data-link-reveal'));
    return;
  }
  const change = next => { const c = cellForEdit(fn, ph.id); c.links = next; touch(c); };
  if (b.hasAttribute('data-link-add')) linkDialog('リンクを追加', null, l => change([...links, l]));
  else if (b.hasAttribute('data-link-edit')) linkDialog('リンクを編集', links[i], l => change(links.map((x, j) => j === i ? l : x)));
  else if (await askConfirm(`リンク「${linkText(links[i])}」を外します。よろしいですか？（ファイルそのものは消えません）`, {ok:'外す', danger:true})){
    undoPoint(`リンク「${linkText(links[i])}」の削除`);
    change(links.filter((_, j) => j !== i)); save(); render();
  }
}, true);
