'use strict';
// Spreadsheet interaction stays separate from the shared data/sync model.
// 詳細を開くボタンは左端に置き、名前の列と一緒に横スクロールしても見えるようにする
const GRID_BASE = [
  ['detail','詳細',70], ['item','開発アイテム',160], ['fn','機能',150], ['phase','工程',120], ['tags','タグ',120],
  ['status','状態',170], ['review','レビュー',125], ['minutes','議事録',125],
  ['circulate','回覧',125], ['approve','検認',125], ['due','予定日',125],
  ['owner','担当',130], ['ticket','Redmine',140], ['note','備考',260], ['updated','更新日',130], ['links','リンク',200], ['files','添付',120],
  // 親機能は使う人だけが出せばよいので、ふだんは隠しておく（機能の列には親機能の名前を添えて出す）
  ['fngroup','親機能',140],
  // リリース予定日は機能に1つ。同じ機能の行には同じ日付が出る
  ['release','リリース予定',125]
];
// 品質の数字の列は設定で決まるので、描くたびに作り直す（キーは m:項目のid）
const GRID_TAIL = [['quality','品質',260]];
// 左に固定する列の数（詳細・開発アイテム・機能・工程）
const GRID_FROZEN = 4;
let GRID_COLS = [...GRID_BASE, ...GRID_TAIL];
const GRID_DATES = new Set(['review','minutes','circulate','approve','due','release']);
// 手順の日付の列（予定日とリリース予定日は手順ではない）
const gridIsStep = k => GRID_DATES.has(k) && k !== 'due' && k !== 'release';
const GRID_READONLY = new Set(['status','updated','links','files','quality','detail']);
const gridMetric = k => typeof k === 'string' && k.startsWith('m:') ? qInput(k.slice(2)) : null;
// 品質の数字の列が、この行の工程で使うものか（ほかの列は常に使う）
const gridUsable = (k, ph) => !String(k).startsWith('m:') || (!!gridMetric(k) && qApplies(gridMetric(k), ph.name));
const gridFnLevel = k => k === 'fn' || k === 'fngroup' || k === 'release' || gridMetric(k)?.scope === 'function';
const grid = {rows:[], selected:null, anchor:null, editor:null, widths:{}, draft:{}};
const GRID_REQUIRED=new Set(['item','fn','phase','status','detail']);
const GRID_DEFAULT_HIDDEN=['tags','due','owner','ticket','note','updated','quality','fngroup','release'];
grid.hidden=new Set(GRID_DEFAULT_HIDDEN);grid.history=[];
try{const saved=JSON.parse(localStorage.getItem('phaseledger.grid.hidden'));if(Array.isArray(saved))grid.hidden=new Set(saved.filter(k=>typeof k==='string'&&!GRID_REQUIRED.has(k)));}catch{}
// 品質の数字の列は、初めて出てきたときは隠しておく（「表示列」で出す）
try{grid.seen=new Set(JSON.parse(localStorage.getItem('phaseledger.grid.seen'))||[]);}catch{grid.seen=new Set();}
function gridColumns(){
  const cols=[...GRID_BASE,...qInputs().map(d=>[`m:${d.id}`,d.scope==='function'?`${d.label}（機能）`:d.label,100]),...GRID_TAIL];
  let fresh=false;
  for(const [k] of cols)if((k.startsWith('m:')||k==='fngroup'||k==='release')&&!grid.seen.has(k)){grid.seen.add(k);grid.hidden.add(k);fresh=true;}
  if(fresh){gridRememberColumns();try{localStorage.setItem('phaseledger.grid.seen',JSON.stringify([...grid.seen]));}catch{}}
  return cols;
}
function gridVisible(){return GRID_COLS.map((c,i)=>i).filter(i=>!grid.hidden.has(GRID_COLS[i][0]));}
function gridRememberColumns(){try{localStorage.setItem('phaseledger.grid.hidden',JSON.stringify([...grid.hidden]));}catch{}}
function gridColumnMenu(){return `<details class="popmenu"><summary>表示列</summary><div class="menu-panel column-panel"><div class="column-presets"><button data-grid-preset="input">入力用</button><button data-grid-preset="quality">品質</button><button data-grid-preset="owner">担当・期限</button><button data-grid-preset="all">すべて</button></div>${GRID_COLS.filter(c=>!GRID_REQUIRED.has(c[0])).map(([k,l])=>`<label><input type="checkbox" data-grid-column="${esc(k)}" ${grid.hidden.has(k)?'':'checked'}> ${esc(l)}</label>`).join('')}<small>このPCに表示設定を保存します。</small></div></details>`;}
try { grid.widths = JSON.parse(localStorage.getItem('phaseledger.grid.widths') || '{}'); } catch {}
if (!grid.widths || typeof grid.widths !== 'object' || Array.isArray(grid.widths)) grid.widths = {};
function gridCapture(){
  const wrap=document.querySelector('.sheet-scroll'), td=document.activeElement?.closest('td[data-gr]');
  return {x:wrap?.scrollLeft||0,y:wrap?.scrollTop||0,ref:td?grid.rows[+td.dataset.gr]:null,c:td?+td.dataset.gc:0};
}
function gridRestore(mark){
  const wrap=document.querySelector('.sheet-scroll');if(!wrap)return;
  wrap.scrollLeft=mark.x;wrap.scrollTop=mark.y;
  if(mark.ref){const i=grid.rows.findIndex(r=>r.it.id===mark.ref.it.id&&r.fn.id===mark.ref.fn.id&&r.ph.id===mark.ref.ph.id);if(i>=0)gridSelect(i,mark.c);}
}
function gridWidth(k, fallback){ return Math.max(70, Math.min(600, Number(grid.widths?.[k]) || fallback)); }
function gridValue(r, k){
  if (k === 'item') return r.it.name;
  if (k === 'tags') return (r.it.tags || []).join(', ');
  if (k === 'fn') return r.fn.name;
  if (k === 'fngroup') return r.fn.group || '';
  if (k === 'release') return r.fn.release || '';
  if (k === 'phase') return r.ph.name;
  if (k === 'status') return status(getCell(r.fn, r.ph.id)).label;
  if (k === 'links') return cellLinks(getCell(r.fn, r.ph.id)).map(linkText).join(', ');
  if (k === 'files') return activeFiles(getCell(r.fn, r.ph.id)).map(f => f.name).join(', ');
  if (k === 'quality'){ const c = getCell(r.fn, r.ph.id), j = qJudge(r.fn, r.ph, c), s = qSummary(r.fn, r.ph, c); return j ? j.label + (s ? `：${s}` : '') : s; }
  const md = gridMetric(k);
  if (md){ if (!qApplies(md, r.ph.name)) return ''; const v = qValue(r.fn, getCell(r.fn, r.ph.id), md.id); return v == null ? '' : String(v); }
  const c = getCell(r.fn, r.ph.id);
  return gridIsStep(k) ? c.steps[k] || '' : c[k] || '';
}
function gridResolve(r){
  const {it, fn} = find(r.it.id, r.fn.id);
  const ph = it?.phases.find(p => p.id === r.ph.id);
  if (!fn || !ph) throw new Error('この行は他の人によって削除されました。');
  return {it,fn,ph};
}
function gridNormalize(k, value){
  const s = String(value).trim();
  if (GRID_READONLY.has(k)) throw new Error('状態・更新日・詳細は編集できません。');
  if (['item','fn','phase'].includes(k) && !s) throw new Error('名前は空欄にできません。');
  if (k === 'fngroup' && s.length > 100) throw new Error('親機能の名前が長すぎます。');
  if (k === 'tags' && s.split(',').some(t => t.trim().length > TAG_MAX)) throw new Error('タグが長すぎます。');
  if (k === 'tags') return [...new Set(s.split(',').map(t=>t.trim()).filter(Boolean))].join(', ');
  const md = gridMetric(k);
  if (md){ const n = qParse(s, md.int); return n == null ? '' : String(n); }
  if (!GRID_DATES.has(k) || !s) return s;
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (!m) throw new Error('日付は YYYY-MM-DD または YYYY/MM/DD で入力してください。');
  const [, y, mo, d] = m.map(Number), date = new Date(0);
  date.setFullYear(y, mo - 1, d); date.setHours(0,0,0,0);
  if (y < 1 || date.getFullYear() !== y || date.getMonth() !== mo-1 || date.getDate() !== d) throw new Error('存在しない日付です。');
  return `${String(y).padStart(4,'0')}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}
function gridSet(r,k,v){
  if (k === 'item') r.it.name = v;
  else if (k === 'fn') r.fn.name = v;
  else if (k === 'fngroup'){ if (v) r.fn.group = v; else delete r.fn.group; }
  else if (k === 'release'){ if (v) r.fn.release = v; else delete r.fn.release; }
  else if (k === 'phase') r.ph.name = v;
  else if (k === 'tags') r.it.tags = [...new Set(v.split(',').map(t=>t.trim()).filter(Boolean))];
  else if (gridMetric(k)) qStore(r.fn, r.ph.id, k.slice(2), v === '' ? null : Number(v));
  else {
    const c = cellForEdit(r.fn,r.ph.id);
    if (gridIsStep(k)) c.steps[k] = v; else c[k] = v;
    touch(c);
  }
}
function gridView(R){
  GRID_COLS = gridColumns();
  grid.rows = R;let band=false;
  const widths = GRID_COLS.map(([k,,w])=>grid.hidden.has(k)?0:gridWidth(k,w));
  const constrained=!!(ui.query||ui.tag||ui.phase||ui.owner||ui.todoOnly||ui.completion);
  const completion=ui.completion?`<div class="completion-filter"><span>${ui.completion.kind==='invalid'?'日付・手順に不整合のある記録':`検認完了日：${ui.completion.from} 〜 ${ui.completion.to}`}</span><button data-act="clearCompletion">解除</button><button data-act="tab" data-tab="analysis">分析に戻る</button></div>`:'';
  return `${completion}<section class="panel sheet-panel"><div class="sheet-heading"><h2>一覧 <span class="muted">${R.length}件</span></h2><button data-act="addFunction">＋ 機能</button><div class="sheet-tools">${undoAvailable()?'<button data-grid-undo title="Ctrl+Z">元に戻す</button>':''}${gridColumnMenu()}${workspaceHelp()}</div></div>
  <div class="sheet-scroll"><table class="sheet" role="grid" aria-label="開発プロセス編集表" style="width:${widths.reduce((a,b)=>a+b,0)}px;${gridFrozenVars(widths)}">
  <colgroup>${widths.map(w=>`<col ${!w?'hidden':''} style="width:${w}px">`).join('')}</colgroup>
  <thead><tr>${GRID_COLS.map(([k,l],i)=>k==='detail'
    // 見出しは押せるものに見えないよう、文字を出さない（読み上げには名前を渡す）
    ? `<th scope="col" class="th-detail"><span class="vh">${esc(l)}</span></th>`
    : `<th ${grid.hidden.has(k)?'hidden':''} scope="col">${esc(l)}<span class="col-resize" data-col="${i}" title="ドラッグして列幅を変更"></span></th>`).join('')}</tr></thead>
  <tbody>${R.map((r,ri)=>{
    const prev=R[ri-1],newItem=!prev||prev.it!==r.it,newFn=newItem||prev.fn!==r.fn;
    if(newFn)band=!band;
    const rowClass=[ri&&newItem?'item-start':ri&&newFn?'fn-start':'',band?'band':''].filter(Boolean).join(' ');
    return `<tr class="${rowClass}">${GRID_COLS.map(([k,l],ci)=>{
    let v = gridValue(r,k), content = esc(v);
    const repeat=(k==='item'&&!newItem)||((k==='fn'||k==='fngroup'||k==='release')&&!newFn);
    if(k==='fn'&&r.fn.group)content=`<span class="fn-parent">${esc(r.fn.group)} ›</span> ${content}`;
    const skipped=gridIsStep(k)&&stepSkipped(getCell(r.fn,r.ph.id),k);
    if(skipped){v='省略';content='<span class="skipped-label">省略</span>';}
    else if(gridIsStep(k)&&stepCount(getCell(r.fn,r.ph.id),k)>1)content+=`<span class="rcount" title="${esc(stepAllText(getCell(r.fn,r.ph.id),k))}">${stepCount(getCell(r.fn,r.ph.id),k)}回</span>`;
    if (k === 'owner' && !v) content = `<span class="muted">${esc(ownerOf(r.it,r.fn,getCell(r.fn,r.ph.id)))}</span>`;
    if (k === 'status') content = `<span class="badge st-${status(getCell(r.fn,r.ph.id)).code}">${content}</span>`;
    if (k === 'links') content = linkChips(r.it,r.fn,r.ph,getCell(r.fn,r.ph.id));
    if (k === 'files' && v) content = `<span title="${esc(v)}">📎 ${activeFiles(getCell(r.fn,r.ph.id)).length}</span>`;
    const unusable = !gridUsable(k, r.ph);
    if (unusable) content = '<span class="q-na" title="この工程では使わない数字です">·</span>';
    if (k === 'quality' && v) content = `<span class="${qOut(quality(r.fn,r.ph,getCell(r.fn,r.ph.id))).length?'qout-text':''}">${esc(v)}</span>`;
    if (k === 'detail') content = `<button tabindex="-1" data-act="open" data-item="${esc(r.it.id)}" data-fn="${esc(r.fn.id)}" data-ph="${esc(r.ph.id)}" title="備考・対象外などの詳細">詳細</button>`;
    return `<td ${grid.hidden.has(k)?'hidden':''} ${repeat?'class="repeat"':''} role="gridcell" tabindex="${ri===0&&ci===0?0:-1}" data-gr="${ri}" data-gc="${ci}" aria-label="${esc(l)} ${esc(v)}" aria-readonly="${GRID_READONLY.has(k)||skipped||unusable}" title="${esc(skipped?'省略：'+(r.c.skipReasons?.[k]||'理由未記入')+'（詳細から変更）':v)}">${content || '<span class="muted">—</span>'}</td>`;
  }).join('')}</tr>`;}).join('')}${gridNewRow(R.length)}</tbody></table></div>
  ${R.length?'':`<div class="empty"><p>${constrained?'条件に合う記録がありません。':'機能を追加すると、工程ごとの行が表示されます。'}</p>${constrained?'<button data-act="clearFilters">絞り込みを解除</button>':'<button data-act="addFunction">機能を追加</button>'}</div>`}</section>`;
}
// 新しい行は「開発アイテム」と「機能」の2つがそろうと増える。どちらを入れればよいかを欄の中に示し、
// 片方だけ入れた状態では、残りの欄を強調して次に入れる場所をはっきりさせる。
const GRID_DRAFT_HINT = {item:'開発アイテム名', fn:'機能名'};
function gridNewRow(ri){
  const started = !!(grid.draft.item || grid.draft.fn);
  return `<tr class="new-row${started?' started':''}">${GRID_COLS.map(([k,l],ci)=>{
    const key=k==='item'||k==='fn', v=key?grid.draft[k]||'':'';
    const need=key&&started&&!v;
    const content=v?esc(v):!key?'':need?`<span class="draft-need">${GRID_DRAFT_HINT[k]}を入力</span>`
      :`<span class="muted draft-hint">${k==='item'?'＋ ':''}${GRID_DRAFT_HINT[k]}</span>`;
    return `<td ${grid.hidden.has(k)?'hidden':''} ${need?'class="need"':''} role="gridcell" tabindex="${ri===0&&ci===0?0:-1}" data-gr="${ri}" data-gc="${ci}" aria-label="${esc(l)}（新しい行）" ${key?'title="開発アイテム名と機能名を入れると行が増えます。Excelの行を貼り付けても増やせます"':''}>${content}</td>`;
  }).join('')}</tr>`;
}
// 新しい行で片方だけ入れて Enter / Tab を押したら、残りの欄の入力に進む
function gridDraftNext(r){
  if(r<grid.rows.length)return false;
  const k=grid.draft.item&&!grid.draft.fn?'fn':grid.draft.fn&&!grid.draft.item?'item':'';
  const c=k?GRID_COLS.findIndex(x=>x[0]===k):-1;
  if(c<0||grid.hidden.has(k))return false;
  gridBegin(gridCell(r,c));return true;
}
// 左に固定する列の位置（それぞれ左隣までの幅の合計）
function gridFrozenVars(widths){
  let x=0,out='';
  for(let i=0;i<GRID_FROZEN;i++){out+=`--frozen-${i}:${x}px;`;x+=widths[i]||0;}
  return out;
}
function gridCell(r,c){ return document.querySelector(`td[data-gr="${r}"][data-gc="${c}"]`); }
function gridSelect(r,c,focus=true,extend=false){
  r=Math.max(0,Math.min(grid.rows.length,r)); c=Math.max(0,Math.min(GRID_COLS.length-1,c));
  if(grid.hidden.has(GRID_COLS[c][0]))c=gridVisible().find(i=>i>=c)??0;
  if(!extend||!grid.anchor||grid.hidden.has(GRID_COLS[grid.anchor.c][0]))grid.anchor={r,c};
  grid.anchor.r=Math.min(grid.anchor.r,grid.rows.length);
  document.querySelectorAll('.sheet td[tabindex="0"]').forEach(t=>{t.tabIndex=-1;t.classList.remove('active-cell');});
  grid.selected={r,c}; gridPaintRange(); const td=gridCell(r,c);
  if(td){
    td.tabIndex=0;td.classList.add('active-cell');if(focus)td.focus({preventScroll:true});
    const wrap=td.closest('.sheet-scroll'),box=wrap.getBoundingClientRect(),cell=td.getBoundingClientRect();
    const header=wrap.querySelector('thead').getBoundingClientRect();
    if(cell.top<header.bottom)wrap.scrollTop-=header.bottom-cell.top;
    else if(cell.bottom>box.bottom-16)wrap.scrollTop+=cell.bottom-box.bottom+16;
    if(c>=GRID_FROZEN){
      const left=gridCell(r,GRID_FROZEN-1).getBoundingClientRect().right;
      const right=box.right-16;
      if(cell.left<left)wrap.scrollLeft-=left-cell.left;
      else if(cell.right>right)wrap.scrollLeft+=cell.right-right;
    }
  }
}
// The rectangle between the anchor and the selected cell, in visible columns.
function gridRange(){
  const s=grid.selected;if(!s)return null;
  const a=grid.anchor||s,visible=gridVisible(),i1=visible.indexOf(a.c),i2=visible.indexOf(s.c);
  return {r1:Math.min(a.r,s.r),r2:Math.max(a.r,s.r),cols:visible.slice(Math.min(i1,i2),Math.max(i1,i2)+1)};
}
function gridPaintRange(){
  document.querySelectorAll('.sheet td.in-range').forEach(t=>t.classList.remove('in-range','rt','rb','rl','rr'));
  const g=gridRange();if(!g||(g.r1===g.r2&&g.cols.length===1))return;
  const first=g.cols[0],last=g.cols.at(-1);
  for(let r=g.r1;r<=g.r2;r++)for(const c of g.cols){
    const td=gridCell(r,c);if(!td)continue;
    td.classList.add('in-range');
    if(r===g.r1)td.classList.add('rt');if(r===g.r2)td.classList.add('rb');
    if(c===first)td.classList.add('rl');if(c===last)td.classList.add('rr');
  }
}
function gridQuote(v){ return /[\t\r\n"]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; }
function gridCopyText(){
  const g=gridRange();
  const lines=[];
  for(let ri=g.r1;ri<=g.r2;ri++){
    const ref=grid.rows[ri];
    lines.push(g.cols.map(ci=>{
      const k=GRID_COLS[ci][0];
      if(!ref)return gridQuote(k==='item'||k==='fn'?grid.draft[k]||'':'');
      if(k==='detail')return '';
      const r=gridResolve(ref);
      return gridQuote(gridIsStep(k)&&stepSkipped(getCell(r.fn,r.ph.id),k)?'省略':gridValue(r,k));
    }).join('\t'));
  }
  return lines.join('\r\n');
}
// Delete over a range empties every cell that can be empty; names, 状態 and skipped steps stay.
function gridClearRange(){
  const g=gridRange(),plan=[];
  for(let ri=g.r1;ri<=Math.min(g.r2,grid.rows.length-1);ri++){
    const r=gridResolve(grid.rows[ri]);
    for(const ci of g.cols){
      const k=GRID_COLS[ci][0];
      if(GRID_READONLY.has(k)||['item','fn','phase'].includes(k))continue;
      if(gridIsStep(k)&&stepSkipped(getCell(r.fn,r.ph.id),k))continue;
      plan.push({r,k,v:''});
    }
  }
  if(!plan.length)return;
  gridApply(plan);gridRefresh();gridSelect(grid.selected.r,grid.selected.c,true,true);
}
function gridAddRows(append){
  if(!append.rows)return 0;
  const created=gridInsert(append);
  gridApply(append.plan,created);
  return append.rows;
}
function gridRefresh(){
  const wrap=document.querySelector('.sheet-scroll'), x=wrap?.scrollLeft || 0,y=wrap?.scrollTop || 0;
  render(); const next=document.querySelector('.sheet-scroll');if(next){next.scrollLeft=x;next.scrollTop=y;}
}
function gridBegin(td, initial){
  if(grid.editor || !td) return;
  const r=+td.dataset.gr,c=+td.dataset.gc,k=GRID_COLS[c][0];
  // リンクの列は、編集の操作で詳細を開いてそこで足し引きする
  if((k==='links'||k==='files')&&grid.rows[r]){const x=grid.rows[r];ui.open={item:x.it.id,fn:x.fn.id,ph:x.ph.id};render();return;}
  if(GRID_READONLY.has(k)||grid.hidden.has(k))return;
  if(grid.rows[r]&&!gridUsable(k,grid.rows[r].ph)){toast('この工程では使わない品質の数字です。「設定 → 品質の項目」の「使う工程」で変えられます');return;}
  if(r>=grid.rows.length){
    if(k!=='item'&&k!=='fn'){toast('新しい行は、先に開発アイテムと機能を入力してください');return;}
    grid.editor={r,c,k,draft:true,original:grid.draft[k]||''};gridSelect(r,c,false);
    td.classList.add('editing');td.innerHTML='';
    const input=document.createElement('input');input.className='grid-input';input.type='text';
    input.setAttribute('aria-label',GRID_COLS[c][1]);input.placeholder=GRID_DRAFT_HINT[k];input.value=initial ?? grid.draft[k] ?? '';td.append(input);
    input.focus();input.select();return;
  }
  const ref=grid.rows[r], original=gridValue(gridResolve(ref),k);
  if(stepSkipped(getCell(ref.fn,ref.ph.id),k)){toast('この手順は省略されています。「詳細」で省略を解除すると日付を編集できます');return;}
  grid.editor={r,c,k,ref,original}; gridSelect(r,c,false);
  td.classList.add('editing'); td.innerHTML='';
  const input=document.createElement('input'); input.className='grid-input';input.type=GRID_DATES.has(k)?'date':'text';
  input.setAttribute('aria-label',GRID_COLS[c][1]);input.value=initial ?? original;td.append(input);
  if(GRID_DATES.has(k)){
    const todayButton=document.createElement('button');todayButton.textContent='今日';todayButton.className='grid-today';todayButton.type='button';
    todayButton.addEventListener('pointerdown',e=>e.preventDefault());
    todayButton.addEventListener('click',()=>{input.value=fmt(today());input.focus();});td.append(todayButton);
  }
  input.focus(); if(input.type==='text')input.select();
}
function gridCommit(cancel=false, refresh=true){
  const ed=grid.editor;if(!ed)return true;
  const input=document.querySelector('.grid-input');
  try {
    if(!cancel){
      if(input.validity.badInput)throw new Error('日付を最後まで入力してください。');
      if(ed.draft){
        grid.draft[ed.k]=input.value.trim();
        if(grid.draft.item&&grid.draft.fn){
          const ap=gridAppendPlan([{item:grid.draft.item,fn:grid.draft.fn}],{reuse:true}),isNew=ap.fns.length>0;
          gridAddRows(ap);grid.draft={};toast(isNew?'行を追加しました':'その機能はすでにあります');
        }
        grid.editor=null;if(refresh)gridRefresh();else grid.pendingRefresh=true;return true;
      }
      const r=gridResolve(ed.ref),v=gridNormalize(ed.k,input.value);
      if(gridValue(r,ed.k)!==ed.original)throw new Error('編集中に他の人が変更しました。Escで編集を取り消して最新版を確認してください。');
      if(v!==ed.original)gridApply([{r,k:ed.k,v}]);
    }
    grid.editor=null;if(refresh)gridRefresh();else grid.pendingRefresh=true;return true;
  }catch(e){toast(e.message);input.setAttribute('aria-invalid','true');input.focus();return false;}
}
// Parse Excel TSV including quoted tabs/newlines and doubled quotes.
function gridParseTSV(text){
  const rows=[[]];let value='',quoted=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(ch==='"' && (quoted || value==='')){if(quoted&&text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
    else if(!quoted && (ch==='\t'||ch==='\r'||ch==='\n')){
      rows.at(-1).push(value);value='';if(ch!=='\t'){if(ch==='\r'&&text[i+1]==='\n')i++;rows.push([]);}
    }else value+=ch;
  }
  if(quoted)throw new Error('貼り付けデータの引用符が閉じていません。');
  rows.at(-1).push(value);if(rows.length>1&&rows.at(-1).length===1&&rows.at(-1)[0]==='')rows.pop();
  return rows;
}
const gridIsSkipMark=(k,value)=>gridIsStep(k)&&String(value).trim()==='省略';
// Map one pasted line onto the visible columns, starting at column c.
function gridLineCols(line,c){
  const visible=gridVisible(),start=visible.indexOf(c),cols={};
  line.forEach((value,dx)=>{
    const ci=visible[start+dx];
    if(ci===undefined)throw new Error('貼り付け範囲が表の右端を超えています。範囲を小さくしてください。');
    cols[GRID_COLS[ci][0]]=value;
  });
  return cols;
}
// Lines that land on existing rows overwrite them; lines below the last row become new rows.
function gridPastePlan(matrix,start){
  if(matrix.reduce((n,r)=>n+r.length,0)>10000)throw new Error('一度に貼り付けできるのは10,000セルまでです。');
  const plan=[],shared=new Map(),extra=[];
  matrix.forEach((line,dy)=>{
    const ri=start.r+dy,cols=gridLineCols(line,start.c);
    if(ri>=grid.rows.length){extra.push(cols);return;}
    const r=gridResolve(grid.rows[ri]);
    for(const [k,value] of Object.entries(cols)){
      if(GRID_READONLY.has(k))continue; // 状態・更新日は自動計算なので、行ごと貼っても読み飛ばす
      if(!gridUsable(k,r.ph))continue; // この工程で使わない品質の数字も読み飛ばす
      if(gridIsSkipMark(k,value)){
        if(stepSkipped(getCell(r.fn,r.ph.id),k))continue;
        throw new Error('手順の省略は「詳細」から指定してください。');
      }
      gridCheckRequired(r,k);
      const v=gridNormalize(k,value);
      const key=k==='item'||k==='tags'?`${r.it.id}:${k}`:gridFnLevel(k)?`${r.it.id}:${r.fn.id}:${k}`:k==='phase'?`${r.it.id}:${r.ph.id}:${k}`:null;
      if(key && shared.has(key) && shared.get(key)!==v)throw new Error('同じアイテム・機能・工程に異なる名前やタグを貼り付けることはできません。');
      if(key)shared.set(key,v);plan.push({r,k,v});
    }
  });
  plan.append=gridAppendPlan(extra);
  return plan;
}
// Rows added below the table: the item is found by name (or created), and each function
// is always created, so a copied row can be pasted as a new one. A name already in use gets
// a number, e.g. "test (2)". Lines naming the same function in one paste share it.
// With reuse, an existing function of that name is used instead (typing a name into the blank row).
// Nothing is changed here; the plan holds the objects to insert.
function gridAppendPlan(lines,{reuse=false}={}){
  const out={items:[],fns:[],plan:[],skips:[],rows:0};
  if(!lines.length)return out;
  const newItems=new Map(),pasted=new Map();
  const taken=(it,name)=>it.functions.some(f=>f.name===name)||out.fns.some(f=>f.it===it&&f.fn.name===name);
  lines.forEach((cols,n)=>{
    const at=`追加する${n+1}行目`;
    if(Object.values(cols).every(v=>!String(v).trim()))return;
    if(!('item' in cols)||!('fn' in cols))throw new Error('表の下に行を足すときは、開発アイテムの列から貼り付けてください。');
    const itemName=String(cols.item).trim(),fnName=String(cols.fn).trim(),phName=String(cols.phase??'').trim();
    if(!itemName||!fnName)throw new Error(`${at}：開発アイテムと機能は空欄にできません。`);
    let it=state.items.find(x=>x.name===itemName)||newItems.get(itemName);
    if(!it){
      it={id:uid(),name:itemName,owner:'',tags:[],phases:state.settings.phases.map(p=>({id:uid(),name:p.name})),functions:[]};
      newItems.set(itemName,it);out.items.push(it);
    }
    const key=it.id+'\u0000'+fnName;
    let fn=pasted.get(key)||(reuse?it.functions.find(x=>x.name===fnName):null);
    const isNew=!fn||!it.functions.includes(fn);
    if(!fn){
      let name=fnName;for(let n=2;taken(it,name);n++)name=`${fnName} (${n})`;
      fn={id:uid(),name,owner:'',note:'',cells:{}};out.fns.push({it,fn});pasted.set(key,fn);
    }
    let ph=null;
    if(phName){
      ph=it.phases.find(p=>p.name===phName);
      if(!ph)throw new Error(`${at}：工程「${phName}」は「${itemName}」にありません。`);
    }
    const r={it,fn,ph};
    for(const [k,value] of Object.entries(cols)){
      if(['item','fn','phase'].includes(k)||GRID_READONLY.has(k)||!String(value).trim())continue;
      if(ph&&!gridUsable(k,ph))continue;
      if(k!=='tags'&&!ph)throw new Error(`${at}：工程の列も貼り付けてください（日付・担当などは工程ごとの記録です）。`);
      if(gridIsSkipMark(k,value)){
        if(isNew)out.skips.push({fn,phId:ph.id,k});
        else if(!stepSkipped(getCell(fn,ph.id),k))throw new Error('手順の省略は「詳細」から指定してください。');
        continue;
      }
      if(!isNew)gridCheckRequired(r,k);
      out.plan.push({r,k,v:gridNormalize(k,value)});
    }
    out.rows++;
  });
  return out;
}
function gridInsert(append){
  append.items.forEach(it=>state.items.push(it));
  append.fns.forEach(({it,fn})=>{if(!it.functions.includes(fn))it.functions.push(fn);});
  append.skips.forEach(({fn,phId,k})=>{const c=cellForEdit(fn,phId);(c.skipped||={})[k]=true;});
  if(!append.items.length&&!append.fns.length)return null;
  return {items:append.items.map(it=>it.id),fns:append.fns.map(({it,fn})=>[it.id,fn.id])};
}

function gridApply(plan,created=null){
  plan.forEach(({r,k})=>gridCheckRequired(r,k));
  const batch=[],seen=new Map();
  for(const {r,k,v} of plan){
    const key=k==='item'||k==='tags'?`${r.it.id}:${k}`:gridFnLevel(k)?`${r.it.id}:${r.fn.id}:${k}`:k==='phase'?`${r.it.id}:${r.ph.id}:${k}`:`${r.it.id}:${r.fn.id}:${r.ph.id}:${k}`;
    if(seen.has(key)){seen.get(key).after=v;continue;}
    const entry={ref:r,k,before:gridValue(r,k),after:v};seen.set(key,entry);batch.push(entry);
  }
  const changes=batch.filter(e=>e.before!==e.after);if(!changes.length&&!created)return;
  changes.forEach(e=>gridSet(e.ref,e.k,e.after));gridHistory({changes,created});save();
}
function gridUndo(){
  const entry=grid.history.at(-1);if(!entry)return;
  if(entry.undo){
    try{entry.undo();}catch(e){toast(e.message);return;}
    grid.history.pop();save();gridRefresh();toast('直前の操作を取り消しました');return;
  }
  if(entry.removed){
    for(const {itemId,fn,index} of [...entry.removed].reverse()){
      const {it}=find(itemId);if(!it||it.functions.some(f=>f.id===fn.id))continue;
      it.functions.splice(Math.min(index,it.functions.length),0,fn);
    }
    grid.history.pop();save();gridRefresh();toast('削除した機能を元に戻しました');return;
  }
  try{
    const created=entry.created||{items:[],fns:[]};
    const isNew=ref=>created.items.includes(ref.it.id)||created.fns.some(([i,f])=>i===ref.it.id&&f===ref.fn.id);
    const plan=entry.changes.filter(e=>!isNew(e.ref)).map(e=>({...e,r:gridResolve(e.ref)}));
    plan.forEach(e=>gridCheckRequired(e.r,e.k));
    if(plan.some(e=>gridValue(e.r,e.k)!==e.after))throw new Error('その後に変更された項目があるため取り消せません。最新の内容を確認してください。');
    plan.forEach(e=>gridSet(e.r,e.k,e.before));
    for(const [itemId,fnId] of created.fns){const {it}=find(itemId);if(it)it.functions=it.functions.filter(f=>f.id!==fnId);}
    state.items=state.items.filter(it=>!(created.items.includes(it.id)&&!it.functions.length));
    grid.history.pop();save();gridRefresh();toast('直前の編集を取り消しました');
  }catch(e){toast(e.message);}
}
function gridCheckRequired(r,k){
  if(gridIsStep(k)&&stepSkipped(getCell(r.fn,r.ph.id),k))throw new Error('省略中の手順には日付を入力できません。「詳細」で省略を解除してください。');
}

document.addEventListener('pointerdown',e=>{
  const resize=e.target.closest('.col-resize');
  if(resize){
    e.preventDefault();const ci=+resize.dataset.col, table=resize.closest('table'), col=table.querySelectorAll('col')[ci],start=e.clientX,w=parseFloat(col.style.width);
    resize.setPointerCapture(e.pointerId);
    resize.onpointermove=ev=>{const width=Math.max(70,Math.min(600,w+ev.clientX-start));col.style.width=width+'px';grid.widths[GRID_COLS[ci][0]]=width;table.style.width=[...table.querySelectorAll('col')].reduce((n,c)=>n+parseFloat(c.style.width),0)+'px';if(ci<GRID_FROZEN)table.setAttribute('style',`width:${table.style.width};${gridFrozenVars([...table.querySelectorAll('col')].map(c=>parseFloat(c.style.width)))}`);};
    resize.onpointerup=()=>{resize.onpointermove=null;try{localStorage.setItem('phaseledger.grid.widths',JSON.stringify(grid.widths));}catch{}};return;
  }
  if(e.target.closest('.grid-input,.grid-today'))return;
  const td=e.target.closest('td[data-gr]');
  // Keep the clicked button in the DOM until its click event has started.
  if(grid.editor && !gridCommit(false,false)){e.preventDefault();e.stopImmediatePropagation();return;}
  if(!e.target.closest('.grid-menu'))gridCloseMenu();
  if(td&&e.button===2){if(!td.classList.contains('in-range'))gridSelect(+td.dataset.gr,+td.dataset.gc);return;}
  if(td&&!e.target.closest('button,a')){e.preventDefault();gridSelect(+td.dataset.gr,+td.dataset.gc,true,e.shiftKey);grid.dragging=true;}
},true);
document.addEventListener('pointerover',e=>{
  if(!grid.dragging||grid.editor)return;
  const td=e.target.closest('td[data-gr]');if(td)gridSelect(+td.dataset.gr,+td.dataset.gc,true,true);
});
document.addEventListener('pointerup',()=>{grid.dragging=false;});
document.addEventListener('click',()=>{if(grid.pendingRefresh){grid.pendingRefresh=false;gridRefresh();}});
document.addEventListener('dblclick',e=>gridBegin(e.target.closest('td[data-gr]')));
document.addEventListener('keydown',e=>{
  if(e.isComposing)return;
  const td=e.target.closest('td[data-gr]');if(!td)return;
  const r=+td.dataset.gr,c=+td.dataset.gc;
  if(!grid.editor&&GRID_COLS[c][0]==='detail'&&['Enter',' '].includes(e.key)){e.preventDefault();td.querySelector('button')?.click();return;}
  if(grid.editor){
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();gridCommit(true);gridSelect(r,c);}
    else if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();if(gridCommit()&&!gridDraftNext(r))gridMove(r,c,e.key,e.shiftKey);}
    return;
  }
  if(e.key==='F2'){e.preventDefault();gridBegin(td);}
  else if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter','Tab'].includes(e.key)){e.preventDefault();gridMove(r,c,e.key,e.shiftKey);}
  else if(e.key==='Delete'||e.key==='Backspace'){
    e.preventDefault();const g=gridRange();
    if(g&&(g.r1!==g.r2||g.cols.length>1))gridClearRange();else gridBegin(td,'');
  }
  else if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();gridBegin(td,e.key);}
});
function gridMove(r,c,key,shift){
  const visible=gridVisible();let index=visible.indexOf(c);
  if(key==='Tab'){index+=shift?-1:1;if(index>=visible.length){index=0;r++;}if(index<0){index=visible.length-1;r--;}c=visible[index];}
  else if(key==='Enter')r+=shift?-1:1;
  else if(key==='ArrowUp')r--;else if(key==='ArrowDown')r++;else if(key==='ArrowLeft')c=visible[Math.max(0,index-1)];else if(key==='ArrowRight')c=visible[Math.min(visible.length-1,index+1)];
  gridSelect(r,c,true,shift&&key.startsWith('Arrow'));
}
document.addEventListener('paste',e=>{
  const td=e.target.closest('td[data-gr]');if(!td)return;
  const text=e.clipboardData.getData('text/plain');
  if(grid.editor&&!/[\t\r\n]/.test(text)&&!GRID_DATES.has(grid.editor.k))return;
  e.preventDefault();gridPasteText(text,td);
});
function gridPasteText(text,td){
  try{
    let start={r:+td.dataset.gr,c:+td.dataset.gc},matrix=gridParseTSV(text);
    const g=gridRange();
    // 範囲を選んでいるときは、Excelと同じく範囲の左上から貼る
    const inRange=g&&grid.selected.r===start.r&&grid.selected.c===start.c;
    if(!grid.editor&&inRange)start={r:g.r1,c:g.cols[0]};
    // 1つの値を範囲に貼ると、範囲全体を埋める（新しい行は除く）
    if(!grid.editor&&matrix.length===1&&matrix[0].length===1&&inRange&&(g.r1!==g.r2||g.cols.length>1)){
      const last=Math.min(g.r2,grid.rows.length-1);
      matrix=Array.from({length:Math.max(0,last-g.r1+1)},()=>g.cols.map(()=>matrix[0][0]));
      start={r:g.r1,c:g.cols[0]};
    }
    const plan=gridPastePlan(matrix,start); // Validate everything before changing anything.
    if(grid.editor&&!gridCommit(false,false))return;
    const added=plan.append.rows?gridAddRows(Object.assign(plan.append,{plan:[...plan,...plan.append.plan]})):(gridApply(plan),0);
    gridRefresh();gridSelect(start.r,start.c);
    toast(added?`${added}行を追加しました`:`${plan.length}セルを貼り付けました`);
  }catch(err){toast('貼り付けませんでした: '+err.message);}
}
document.addEventListener('change',e=>{
  const k=e.target.dataset.gridColumn;if(!k)return;
  if(e.target.checked)grid.hidden.delete(k);else grid.hidden.add(k);gridRememberColumns();gridRefresh();
  const menu=document.querySelector('.column-panel')?.closest('details');if(menu){menu.open=true;menu.querySelector(`[data-grid-column="${CSS.escape(k)}"]`)?.focus();}
});
document.addEventListener('click',e=>{
  if(e.target.closest('[data-grid-undo]')){undoLatest();return;}
  const preset=e.target.dataset.gridPreset;if(!preset)return;
  const keep={input:null,owner:['owner','due','release','ticket'],quality:[...GRID_COLS.map(c=>c[0]).filter(k=>k.startsWith('m:')),'quality']}[preset];
  grid.hidden=new Set(preset==='input'?GRID_DEFAULT_HIDDEN:keep?GRID_COLS.map(c=>c[0]).filter(k=>!GRID_REQUIRED.has(k)&&!keep.includes(k)):[]);
  gridRememberColumns();gridRefresh();
});
document.addEventListener('copy',e=>{
  const td=e.target.closest('td[data-gr]');if(!td||grid.editor||!gridRange())return;
  e.clipboardData.setData('text/plain',gridCopyText());e.preventDefault();
});

// ---- right-click menu ----
// Functions touched by the selected range (the blank row is left out).
function gridRangeFunctions(){
  const g=gridRange(),out=[];if(!g)return out;
  for(let ri=g.r1;ri<=Math.min(g.r2,grid.rows.length-1);ri++){
    const {it,fn}=grid.rows[ri];if(!out.some(x=>x.fn===fn))out.push({it,fn});
  }
  return out;
}
async function gridDeleteFunctions(list){
  if(!list.length)return;
  const rows=list.reduce((n,{it})=>n+it.phases.length,0);
  const what=list.length===1?`機能「${list[0].fn.name}」`:`選んだ${list.length}件の機能`;
  const ids=list.map(({it,fn})=>[it.id,fn.id]);
  if(!(await askConfirm(`${what}と、その記録（${rows}行）を削除します。よろしいですか？\nCtrl+Z で元に戻せます。`,{ok:'削除する',danger:true})))return;
  // 確認を待つあいだに、保存や同期でデータが読み直されていることがあるので、id で探し直す
  const removed=[];
  for(const {it,fn} of ids.map(([i,f])=>find(i,f)).filter(x=>x.fn)){
    const index=it.functions.indexOf(fn);if(index<0)continue;
    it.functions.splice(index,1);removed.push({itemId:it.id,fn,index});
    if(ui.open?.fn===fn.id)ui.open=null;
  }
  gridHistory({changes:[],created:null,removed});
  save();gridRefresh();gridSelect(Math.min(grid.selected?.r??0,grid.rows.length),grid.selected?.c??0);
  toastUndo(`${rows}行を削除しました`);
}
function gridCloseMenu(){document.querySelector('.grid-menu')?.remove();}
function gridOpenMenu(x,y,td){
  gridCloseMenu();
  const fns=gridRangeFunctions(),single=fns.length===1;
  const rows=fns.reduce((n,{it})=>n+it.phases.length,0);
  const items=[
    ['copy','コピー','Ctrl+C'],['paste','貼り付け','Ctrl+V'],['clear','内容を消す','Delete'],null,
    ...(fns.length?[['delete',single?`機能「${fns[0].fn.name}」を削除（${rows}行）`:`選んだ${fns.length}件の機能を削除（${rows}行）`,'']]:[]),
    ...(single&&+td.dataset.gr<grid.rows.length?[['detail','詳細を開く','']]:[]),
  ];
  const ref=grid.rows[+td.dataset.gr],rangeRows=gridRangeRows();
  if(ref){
    const rest=[];
    if(single)rest.push(['repeat',`「${ref.ph.name.replace(/（\d+回目）$/,'')}」をもう1回入れる（この機能だけ）`,'']);
    const allNa=rangeRows.every(r=>getCell(r.fn,r.ph.id).na);
    const what=rangeRows.length>1?`選んだ${rangeRows.length}行`:'この行';
    rest.push(['na',allNa?`${what}を対象に戻す`:`${what}を対象外にする`,'']);
    if(rangeRows.length===1&&gridRowDeletable(ref))rest.push(['delrow','この行を削除','']);
    items.splice(4,0,...rest,null);
  }
  const menu=document.createElement('div');menu.className='grid-menu';menu.setAttribute('role','menu');
  menu.innerHTML=items.map(i=>i?`<button type="button" role="menuitem" data-grid-menu="${i[0]}"><span>${esc(i[1])}</span><kbd>${i[2]}</kbd></button>`:'<hr>').join('');
  document.body.append(menu);
  const box=menu.getBoundingClientRect();
  menu.style.left=Math.min(x,innerWidth-box.width-8)+'px';menu.style.top=Math.min(y,innerHeight-box.height-8)+'px';
  menu.onclick=async e=>{
    const b=e.target.closest('[data-grid-menu]');if(!b)return;
    const act=b.dataset.gridMenu;gridCloseMenu();
    if(act==='copy'){try{await navigator.clipboard.writeText(gridCopyText());toast('コピーしました');}catch{toast('コピーできませんでした。Ctrl+C を使ってください');}}
    else if(act==='paste'){
      let text;try{text=await navigator.clipboard.readText();}catch{toast('貼り付けできませんでした。Ctrl+V を使ってください');return;}
      gridPasteText(text,gridCell(grid.selected.r,grid.selected.c)||td);
    }
    else if(act==='clear'){const g=gridRange();if(g.r1!==g.r2||g.cols.length>1)gridClearRange();else{const c=gridCell(grid.selected.r,grid.selected.c);gridBegin(c,'');gridCommit();}}
    else if(act==='delete')gridDeleteFunctions(fns);
    else if(act==='repeat')gridRepeatPhase(ref);
    else if(act==='na')gridToggleNa(rangeRows);
    else if(act==='delrow')gridDeleteRow(ref);
    else if(act==='detail'){const r=grid.rows[+td.dataset.gr];ui.open={item:r.it.id,fn:r.fn.id,ph:r.ph.id};render();}
  };
  menu.querySelector('button')?.focus();
}
document.addEventListener('contextmenu',e=>{
  const td=e.target.closest('.sheet td[data-gr]');if(!td||grid.editor)return;
  e.preventDefault();gridOpenMenu(e.clientX,e.clientY,td);
});
document.addEventListener('keydown',e=>{
  const menu=document.querySelector('.grid-menu');if(!menu)return;
  if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();gridCloseMenu();if(grid.selected)gridCell(grid.selected.r,grid.selected.c)?.focus();}
  else if(['ArrowDown','ArrowUp'].includes(e.key)){
    e.preventDefault();e.stopImmediatePropagation();
    const bs=[...menu.querySelectorAll('button')],i=bs.indexOf(document.activeElement);
    bs[(i+(e.key==='ArrowDown'?1:bs.length-1))%bs.length].focus();
  }
},true);
window.addEventListener('blur',gridCloseMenu);
document.addEventListener('wheel',e=>{if(!e.target.closest('.grid-menu'))gridCloseMenu();},{passive:true});

// Rows (function x process) touched by the selected range.
function gridRangeRows(){
  const g=gridRange(),out=[];if(!g)return out;
  for(let ri=g.r1;ri<=Math.min(g.r2,grid.rows.length-1);ri++)out.push(grid.rows[ri]);
  return out;
}
function gridHistory(entry){entry.time=Date.now();grid.history.push(entry);if(grid.history.length>20)grid.history.shift();}
// Processes belong to the item, so a second round is added to the item right after the
// clicked one; the item's other functions get it as 対象外, which leaves them as they were.
function gridRepeatPhase(ref){
  const {it,fn}=gridResolve(ref),i=it.phases.findIndex(p=>p.id===ref.ph.id);if(i<0)return;
  const round=/（\d+回目）$/,base=it.phases[i].name.replace(round,'');
  const n=it.phases.filter(p=>p.name.replace(round,'')===base).length+1;
  const ph={id:uid(),name:`${base}（${n}回目）`};
  let last=i;while(last+1<it.phases.length&&it.phases[last+1].name.replace(round,'')===base)last++;
  it.phases.splice(last+1,0,ph);
  for(const other of it.functions)if(other!==fn)cellForEdit(other,ph.id).na=true;
  gridHistory({undo:()=>{
    const cur=find(it.id).it;if(!cur)return;
    const used=cur.functions.some(f=>{const c=f.cells[ph.id];return c&&(Object.values(c.steps||{}).some(Boolean)||c.due||c.ticket||c.owner||c.note||cellLinks(c).length||cellFiles(c).length||c.metrics||(f!==fn&&!c.na)||(f===fn&&c.na));});
    if(used)throw new Error(`「${ph.name}」に記録が入ったので取り消せません。不要なら工程の設定から削除してください。`);
    cur.phases=cur.phases.filter(p=>p.id!==ph.id);for(const f of cur.functions)delete f.cells[ph.id];
  }});
  save();gridRefresh();
  const at=grid.rows.findIndex(r=>r.fn.id===fn.id&&r.ph.id===ph.id);if(at>=0)gridSelect(at,2);
  toast(`「${ph.name}」を入れました。同じアイテムのほかの機能では対象外になっています`);
}
function gridToggleNa(list){
  if(!list.length)return;
  const value=!list.every(r=>getCell(r.fn,r.ph.id).na);
  const before=list.map(r=>{const c=cellForEdit(r.fn,r.ph.id);const b={ref:r,na:c.na,updated:c.updated,lastChange:c.lastChange};c.na=value;touch(c);return b;});
  gridHistory({undo:()=>{
    const cells=before.map(b=>{const r=gridResolve(b.ref);return cellForEdit(r.fn,r.ph.id);});
    if(cells.some(c=>c.na!==value))throw new Error('その後に変更された行があるため取り消せません。');
    cells.forEach((c,i)=>{c.na=before[i].na;c.updated=before[i].updated;if(before[i].lastChange)c.lastChange=before[i].lastChange;else delete c.lastChange;});
  }});
  save();gridRefresh();toast(value?`${list.length}行を対象外にしました`:`${list.length}行を対象に戻しました`);
}

// A row is one process of one function. Processes belong to the item, so a row can be removed
// only when no other function of the item uses that process (each has it as 対象外 with nothing recorded).
function gridCellBlank(c){return !Object.values(c.steps||{}).some(Boolean)&&!c.due&&!c.ticket&&!c.owner&&!c.note&&!cellLinks(c).length&&!cellFiles(c).length&&!c.metrics;}
function gridRowDeletable(ref){
  return ref.it.functions.every(f=>{if(f===ref.fn)return true;const c=f.cells[ref.ph.id];return c&&c.na&&gridCellBlank(c);});
}
async function gridDeleteRow(ref){
  const {it,fn,ph}=gridResolve(ref);
  if(!gridRowDeletable({it,fn,ph})){toast('この工程はほかの機能でも使っているので削除できません。「対象外にする」を使ってください');return;}
  const own=fn.cells[ph.id];
  if(own&&!gridCellBlank(own)){
    if(!(await askConfirm(`「${fn.name}」の「${ph.name}」の行と、その記録を削除します。よろしいですか？
Ctrl+Z で元に戻せます。`,{ok:'削除する',danger:true})))return;
    // 確認を待つあいだにデータが読み直されていることがあるので、探し直す
    let now;try{now=gridResolve(ref);}catch(e){toast(e.message);return;}
    return gridDeleteRowNow(now);
  }
  gridDeleteRowNow({it,fn,ph});
}
function gridDeleteRowNow({it,fn,ph}){
  if(!gridRowDeletable({it,fn,ph})){toast('この工程はほかの機能でも使っているので削除できません。「対象外にする」を使ってください');return;}
  const index=it.phases.indexOf(ph),saved=it.functions.map(f=>[f.id,f.cells[ph.id]]);
  it.phases.splice(index,1);for(const f of it.functions)delete f.cells[ph.id];
  if(ui.open?.ph===ph.id)ui.open=null;
  gridHistory({undo:()=>{
    const cur=find(it.id).it;if(!cur)throw new Error('開発アイテムが削除されたため戻せません。');
    if(cur.phases.some(p=>p.id===ph.id))return;
    cur.phases.splice(Math.min(index,cur.phases.length),0,ph);
    for(const [fid,c] of saved){const f=cur.functions.find(x=>x.id===fid);if(f&&c)f.cells[ph.id]=c;}
  }});
  save();gridRefresh();toastUndo(`「${ph.name}」の行を削除しました`);
}
