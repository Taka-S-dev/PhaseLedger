'use strict';
// Evidence files attached to a record (a function's process). The desktop app copies each file into
// a folder next to the data file and records its size and SHA-256 so it can be checked later.
// Nothing stored is ever deleted or overwritten: detaching only hides the file from the record.

const ATTACH = {user:null, checks:{}, dropTarget:null, started:false};
const ATTACH_MAX = 200;
const SHA_RE = /^[0-9a-f]{64}$/;

const cellFiles = c => Array.isArray(c?.files) ? c.files : [];
const activeFiles = c => cellFiles(c).filter(f => !f.removed);

function filesValid(list){
  const okPath = p => typeof p === 'string' && p.length <= 1000 && !p.includes('\\') && !p.includes(':') && !p.startsWith('/')
    && p.split('/').every(s => s && s !== '.' && s !== '..');
  const okText = (v, max) => v == null || (typeof v === 'string' && v.length <= max);
  return Array.isArray(list) && list.length <= ATTACH_MAX && list.every(f => f && typeof f === 'object' && !Array.isArray(f)
    && typeof f.id === 'string' && ID_RE.test(f.id) && typeof f.name === 'string' && f.name.length <= 255 && okPath(f.path)
    && typeof f.size === 'number' && f.size >= 0 && typeof f.sha256 === 'string' && SHA_RE.test(f.sha256)
    && okText(f.added, 40) && okText(f.by, 100) && okText(f.removed, 40) && okText(f.removedBy, 100));
}

function fmtSize(n){
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
const fmtWhen = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${fmt(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fileStamp = () => { const d = new Date(); return `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; };

// ---- 添付する ----
// files は、アプリが預かったファイルの札と名前（[{token, name}]）。ファイルの場所は画面に来ない
async function attachTo(itemId, fnId, phId, files){
  if (!APP){ toast('ファイルの添付はデスクトップアプリで使えます'); return; }
  if (!files?.length) return;
  const first = find(itemId, fnId), ph = first.it?.phases.find(p => p.id === phId);
  if (!first.fn || !ph) return;
  if (activeFiles(getCell(first.fn, phId)).length + files.length > ATTACH_MAX){ toast(`添付は1行に${ATTACH_MAX}個までです`); return; }
  if (ATTACH.user == null) ATTACH.user = await invoke('user_name').catch(() => '');
  toast(`${files.length}個のファイルを保管しています…`);
  let results;
  try { results = await invoke('attach_store', {tokens:files.map(f => f.token), folders:[first.it.name, first.fn.name, ph.name], stamp:fileStamp()}); }
  catch (e) { toast('添付できませんでした: ' + e.message); return; }
  // 保管のあいだにほかの人の変更を読み直していることがあるので、行を探し直す
  const {it, fn} = find(itemId, fnId);
  if (!fn || !it.phases.some(p => p.id === phId)){ toast('添付先の行がなくなりました。ファイルは保管フォルダに残っています'); return; }
  const ok = results.filter(r => r.stored), bad = results.filter(r => r.error);
  if (ok.length){
    const c = cellForEdit(fn, phId), now = new Date().toISOString();
    c.files = [...cellFiles(c), ...ok.map(r => ({id:uid(), name:r.stored.name, path:r.stored.path, size:r.stored.size, sha256:r.stored.sha256, added:now, ...(ATTACH.user ? {by:ATTACH.user} : {})}))];
    touch(c); save(); render();
  }
  if (bad.length) notify(`添付できなかったファイルがあります。\n\n${bad.map(r => `${r.source || '（名前不明）'}\n  ${r.error}`).join('\n')}`);
  else {
    toast(`${ok.length}個のファイルを添付しました`);
    const t = $('#toast'), b = document.createElement('button');
    b.type = 'button'; b.textContent = 'フォルダを開く';
    b.addEventListener('click', () => { t.hidden = true; attachOpenFolder(itemId, fnId, phId); });
    t.append(' ', b); t.classList.add('has-action');
  }
}

// 行の保管フォルダを開く。添付があれば最後に入れたファイルのフォルダ（名前を変えたあとでも確かな場所）
async function attachOpenFolder(itemId, fnId, phId){
  if (!APP){ toast('フォルダを開くのはデスクトップアプリで使えます'); return; }
  const {it, fn} = find(itemId, fnId), ph = it?.phases.find(p => p.id === phId);
  if (!fn || !ph) return;
  const last = activeFiles(getCell(fn, phId)).at(-1) || cellFiles(getCell(fn, phId)).at(-1);
  try { await invoke('attach_open_folder', {path:last?.path ?? null, folders:[it.name, fn.name, ph.name]}); }
  catch (e) { toast(e.message); }
}

// ---- 画面 ----
function attachMark(c){
  const n = activeFiles(c).length;
  return n ? `<span class="attmark" title="添付 ${n}件">📎${n}</span>` : '';
}

function attachSection(it, fn, ph, c){
  const attrs = `data-item="${esc(it.id)}" data-fn="${esc(fn.id)}" data-ph="${esc(ph.id)}"`;
  const live = activeFiles(c), gone = cellFiles(c).filter(f => f.removed);
  const check = f => {
    const r = ATTACH.checks[f.id];
    if (!r) return '';
    return `<span class="attcheck att-${r}">${{ok:'照合済み：記録したときと同じ', changed:'中身が変わっています', missing:'ファイルがありません', busy:'照合中…'}[r]}</span>`;
  };
  const row = f => `<li>
      <button type="button" class="linkchip" data-att="open" data-id="${esc(f.id)}" ${attrs} title="${esc(f.path)}">📄 ${esc(f.name)}</button>
      <span class="attmeta">${esc(fmtSize(f.size))}　${esc(fmtWhen(f.added))}${f.by ? `　${esc(f.by)}` : ''}</span>
      <span class="attbtns"><button type="button" class="linkbtn" data-att="reveal" data-id="${esc(f.id)}" ${attrs} title="保管フォルダを開く">📂</button><button type="button" class="linkbtn" data-att="verify" data-id="${esc(f.id)}" ${attrs} title="記録したときから変わっていないか確かめる">照合</button><button type="button" class="linkbtn" data-att="remove" data-id="${esc(f.id)}" ${attrs} title="この行から外す（ファイルは保管フォルダに残る）">外す</button></span>
      ${check(f)}</li>`;
  return `<div class="dsec attsec" ${attrs} data-dropzone>
    <div class="dsec-head"><h3>添付</h3><span class="hint">エビデンスとして保管フォルダにコピーし、照合用の値を残します</span>${APP ? `<button type="button" class="linkbtn attfolder" data-att="folder" ${attrs} title="この行の保管フォルダをエクスプローラーで開く">📂 フォルダを開く</button>` : ''}</div>
    ${live.length ? `<ul class="attlist">${live.map(row).join('')}</ul>` : ''}
    <div class="dropzone">${APP ? `<button type="button" data-att="pick" ${attrs}>ファイルを選ぶ</button><span>か、ここにドラッグ＆ドロップ</span>` : '<span>ファイルの添付はデスクトップアプリで使えます</span>'}</div>
    ${gone.length ? `<details class="attgone"><summary>外した添付（${gone.length}）</summary><ul class="attlist">${gone.map(f => `<li>
      <button type="button" class="linkchip" data-att="open" data-id="${esc(f.id)}" ${attrs} title="${esc(f.path)}">📄 ${esc(f.name)}</button>
      <span class="attmeta">外した日 ${esc(fmtWhen(f.removed))}${f.removedBy ? `　${esc(f.removedBy)}` : ''}</span>
      <span class="attbtns"><button type="button" class="linkbtn" data-att="restore" data-id="${esc(f.id)}" ${attrs}>戻す</button></span></li>`).join('')}</ul></details>` : ''}
  </div>`;
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-att]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const {it, fn} = find(b.dataset.item, b.dataset.fn), phId = b.dataset.ph;
  if (!fn) return;
  const act = b.dataset.att;
  if (act === 'folder'){ attachOpenFolder(it.id, fn.id, phId); return; }
  if (act === 'pick'){
    try { attachTo(it.id, fn.id, phId, await invoke('attach_pick')); } catch (err) { toast(err.message); }
    return;
  }
  const c = getCell(fn, phId), f = cellFiles(c).find(x => x.id === b.dataset.id);
  if (!f) return;
  if (act === 'open' || act === 'reveal'){
    if (!APP){ toast('ファイルを開くのはデスクトップアプリで使えます'); return; }
    try {
      const direct = await invoke('attach_open', {path:f.path, reveal:act === 'reveal'});
      if (act === 'open' && !direct) toast('安全のため、この種類のファイルは直接開かず、入っているフォルダを開きました');
    } catch (err) { toast(err.message); }
  } else if (act === 'verify'){
    if (!APP){ toast('照合はデスクトップアプリで使えます'); return; }
    ATTACH.checks[f.id] = 'busy'; render();
    try { ATTACH.checks[f.id] = (await invoke('attach_verify', {path:f.path, sha256:f.sha256})).state; }
    catch (err) { delete ATTACH.checks[f.id]; toast(err.message); }
    render();
  } else if (act === 'remove'){
    undoPoint(`添付「${f.name}」を外す`);
    if (ATTACH.user == null && APP) ATTACH.user = await invoke('user_name').catch(() => '');
    const cc = cellForEdit(fn, phId);
    cc.files = cellFiles(cc).map(x => x.id === f.id ? {...x, removed:new Date().toISOString(), ...(ATTACH.user ? {removedBy:ATTACH.user} : {})} : x);
    touch(cc); save(); render();
  } else if (act === 'restore'){
    const cc = cellForEdit(fn, phId);
    cc.files = cellFiles(cc).map(x => { if (x.id !== f.id) return x; const {removed, removedBy, ...rest} = x; return rest; });
    touch(cc); save(); render();
  }
}, true);

// ---- ドラッグ＆ドロップ ----
// 落とした場所の行に添付する：工程マップのセル、一覧の行、要対応の行、開いている詳細パネル
function dropRecord(x, y){
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const zone = el.closest('#drawer') ? document.querySelector('#drawer [data-dropzone]') : null;
  const hit = zone || el.closest('[data-item][data-fn][data-ph]');
  if (hit) return {el:zone || hit, item:hit.dataset.item, fn:hit.dataset.fn, ph:hit.dataset.ph};
  const td = el.closest('td[data-gr]'), r = td && grid.rows[+td.dataset.gr];
  if (r) return {el:td.closest('tr'), item:r.it.id, fn:r.fn.id, ph:r.ph.id};
  return null;
}
function dropHighlight(target){
  if (ATTACH.dropTarget && ATTACH.dropTarget !== target?.el) ATTACH.dropTarget.classList.remove('drop-target');
  ATTACH.dropTarget = target?.el || null;
  ATTACH.dropTarget?.classList.add('drop-target');
}
// アプリ本体が落としたファイルを預かり、場所の代わりに札を知らせてくる
function attachStart(){
  const listen = window.__TAURI__?.event?.listen;
  if (!APP || ATTACH.started || !listen) return;
  ATTACH.started = true;
  listen('attach-drag', ev => {
    const p = ev.payload, dpr = window.devicePixelRatio || 1;
    const at = p.kind === 'leave' ? null : dropRecord(p.x / dpr, p.y / dpr);
    if (p.kind === 'over'){ document.body.classList.add('dragging-files'); dropHighlight(at); return; }
    document.body.classList.remove('dragging-files'); dropHighlight(null);
    if (p.kind !== 'drop') return;
    if (!at){ toast('工程マップのセル、一覧の行、または開いた詳細パネルの上に落としてください'); return; }
    attachTo(at.item, at.fn, at.ph, p.files || []);
  }).catch(e => console.error(e));
}
