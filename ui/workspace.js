'use strict';
function workspaceMatches(it,fn,ph,c){
  if(ui.phase && ph.name!==ui.phase)return false;
  const q=ui.query.trim().toLocaleLowerCase();
  return !q || [it.name,fn.group||'',fn.name,fn.note,ph.name,ownerOf(it,fn,c),c.ticket,c.note,...cellLinks(c).flatMap(l=>[l.label||'',l.target]),...activeFiles(c).map(f=>f.name),...(it.tags||[])].join(' ').toLocaleLowerCase().includes(q);
}
function workspaceFilters(){
  const phases=[...new Set(state.items.filter(it=>!ui.item||it.id===ui.item).flatMap(it=>it.phases.map(p=>p.name)))];
  if(!phases.includes(ui.phase))ui.phase='';
  const el=$('#fPhase');el.innerHTML='<option value="">すべての工程</option>'+phases.map(p=>`<option>${esc(p)}</option>`).join('');el.value=ui.phase;
  $('#fSearch').value=ui.query;$('#fOwner').value=ui.owner;
  const n=[ui.phase,ui.owner,ui.tag,ui.todoOnly&&['list','matrix','timeline'].includes(ui.tab)].filter(Boolean).length;
  $('#filterCount').textContent=n?` ${n}`:'';
  $('#clearFilters').hidden=![ui.item,ui.query,ui.phase,ui.owner,ui.tag,ui.todoOnly,ui.completion&&ui.tab==='list'].some(Boolean);
}
function workspaceAfterRender(){
  document.body.classList.toggle('list-view',ui.tab==='list');
  document.body.classList.toggle('archive-view',ui.tab==='archive');
  const labels={query:'検索',item:'アイテム',phase:'工程',owner:'担当',tag:'タグ',todoOnly:'要対応のみ'};
  const chips=Object.entries(labels).filter(([k])=>ui[k]&&(k!=='todoOnly'||['list','matrix','timeline'].includes(ui.tab))).map(([k,l])=>{
    const value=k==='item'?state.items.find(it=>it.id===ui.item)?.name:k==='todoOnly'?'':ui[k];
    return `<button data-act="clearOneFilter" data-filter="${k}" title="この条件を解除">${l}${value?`：${esc(value)}`:''} <span aria-hidden="true">×</span></button>`;
  });
  $('#filterChips').innerHTML=chips.join('');$('#filterChips').hidden=!chips.length;
  const scroll=document.querySelector('.sheet-scroll');if(scroll)scroll.style.maxHeight=Math.max(180,window.innerHeight-scroll.getBoundingClientRect().top-24)+'px';
}
function workspaceHelp(){
  return `<details class="popmenu"><summary>操作ガイド</summary><div class="menu-panel help-panel">
    <h3>セルを直接編集</h3><p>ダブルクリック / F2 で編集。Enter で確定して下へ、Tab で次へ、Shift+Tab で前へ。Esc で編集中の入力を取り消します。</p>
    <h3>範囲の選択とコピー</h3><p>Shift+矢印キー、Shift+クリック、ドラッグで範囲を選べます。Ctrl+C で範囲をコピーし、そのままExcelに貼れます。Delete で範囲の中身を消します（名前の列は消しません）。1つの値を範囲に貼ると、範囲全体がその値になります。</p>
    <h3>リンク</h3><p>「詳細」の「＋ リンクを追加」で、Webページ・ファイル・フォルダ・ファイルサーバ（\\\\サーバ\\共有\\…）の場所を、表示名を付けていくつでも添付できます。一覧の「リンク」列から直接開けます。ファイルは、安全のため文書・画像など決まった種類だけを開きます。それ以外は 📂 で入っているフォルダを開いてください。</p>
    <h3>右クリック</h3><p>コピー・貼り付け・内容を消す・機能の削除ができます。削除は機能ごとで、その機能の全工程の行が消えます。「もう1回入れる」で、同じ工程の2回目の行をその機能の下に足せます（同じアイテムのほかの機能では対象外になります）。入れた2回目が要らなくなったら「この行を削除」で消せます（ほかの機能でも使っている工程は消せないので、「対象外にする」で集計から外します）。どれも Ctrl+Z で戻せます。</p>
    <h3>Excelから貼り付け</h3><p>開始セルを選んで貼り付け。表示中の列の順に入力します。状態・更新日の列は読み飛ばします。不正な日付が含まれる場合は、全体を反映しません。日付は YYYY-MM-DD / YYYY/MM/DD。</p>
    <h3>行を追加</h3><p>表の一番下の「＋ 行を追加」に、開発アイテムと機能の名前を入力すると機能が増えます。この表やExcelの行をコピーし、ここの開発アイテムの列に貼ると、まとめて追加できます。開発アイテムは同じ名前があればそこに入ります。機能は毎回新しく作り、同じ名前があれば「test (2)」のように番号を付けます。日付などを入れるときは工程の列も含めてください。空欄のセルは書き込みません。</p>
    <h3>変更が反映される範囲</h3><p>名前・タグは同じアイテム／機能／工程の全行に反映されます。担当を空欄にすると上位の担当を使用。状態と更新日は自動計算です。</p>
    <p>列の境界をドラッグすると幅を変更できます。「詳細」から対象外の指定や長い備考を編集できます。</p>
    <p>Ctrl+Z または「元に戻す」で、直前の編集・貼り付け・削除を順に取り消せます。工程マップや設定での削除、JSONの読み込みも戻せます。その後にほかの人や自分の変更が入っていると、それを消さないよう取り消しません。</p>
  </div></details>`;
}
const workspaceActions={
  clearOneFilter:el=>{const k=el.dataset.filter;if(['query','item','phase','owner','tag','todoOnly'].includes(k))ui[k]=k==='todoOnly'?false:'';},
  clearFilters:()=>{Object.assign(ui,{item:'',tag:'',owner:'',phase:'',query:'',todoOnly:false,completion:null});},
  clearCompletion:()=>{ui.completion=null;},
  importJson:()=>{$('#fileImport').click();return false;},
  addFunction:()=>{
    const items=state.items;
    if(!items.length){actions.addItem();return false;}
    const selected=items.find(it=>it.id===ui.item)||(items.length===1?items[0]:null);
    if(selected){actions.addFn({dataset:{item:selected.id}});return false;}
    const dlg=$('#dlg');dlg.onclick=null;
    dlg.innerHTML=`<form method="dialog"><h3>機能を追加するアイテム</h3><label>開発アイテム<select name="item">${items.map(it=>`<option value="${esc(it.id)}">${esc(it.name)}</option>`).join('')}</select></label><div class="dbtn"><button value="cancel">キャンセル</button><button value="ok" class="primary">次へ</button></div></form>`;
    dlg.returnValue='';dlg.onclose=()=>{if(dlg.returnValue==='ok'){const id=dlg.querySelector('select').value;actions.addFn({dataset:{item:id}});}};dlg.showModal();return false;
  },
};
document.addEventListener('input',e=>{if(e.target.id==='fSearch'){ui.query=e.target.value;render();}});
document.addEventListener('change',e=>{if(e.target.id==='fPhase'){ui.phase=e.target.value;render();}});
document.addEventListener('click',e=>{
  document.querySelectorAll('.popmenu[open]').forEach(d=>{
    if(!d.contains(e.target)||e.target.closest('[data-act]'))d.open=false;
  });
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||grid.editor)return;
  const menu=document.querySelector('.popmenu[open]');if(menu){menu.open=false;menu.querySelector('summary').focus();e.stopImmediatePropagation();}
});
window.addEventListener('resize',()=>{if(typeof ui!=='undefined')workspaceAfterRender();});
