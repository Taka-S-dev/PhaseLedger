'use strict';
const insights={weeks:8};
function insightDate(s){
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return null;
  const d=new Date(s+'T00:00:00');return Number.isFinite(+d)&&fmt(d)===s?d:null;
}
function insightCompletion(r,asof=today()){
  // This chart counts actual approvals; a waived approval has no approval date.
  if(r.c.na || stepSkipped(r.c,'approve') || !r.c.steps?.approve)return {date:null,invalid:false};
  const dates=requiredSteps(r.c).map(s=>insightDate(r.c.steps[s.k]));
  const invalid=dates.some(d=>!d)||dates.some((d,i)=>d && (+d>+asof || (i>0&&dates[i-1]&&+d<+dates[i-1])));
  return {date:invalid?null:r.c.steps.approve,invalid};
}
function insightMatches(r,filter){
  const c=insightCompletion(r);
  return filter.kind==='invalid'?c.invalid:!!c.date&&c.date>=filter.from&&c.date<=filter.to;
}
function insightModel(R,weeks,asof=today()){
  const end=new Date(asof), monday=new Date(asof);monday.setDate(monday.getDate()-(monday.getDay()+6)%7);monday.setDate(monday.getDate()-(weeks-1)*7);
  const buckets=Array.from({length:weeks},(_,i)=>{const from=new Date(monday);from.setDate(from.getDate()+i*7);const to=new Date(from);to.setDate(to.getDate()+6);return {from:fmt(from),to:fmt(to>end?end:to),count:0,cumulative:0};});
  let invalid=0;const durations=[];
  for(const r of R){const c=insightCompletion(r,asof);if(c.invalid){invalid++;continue;}if(!c.date)continue;
    const b=buckets.find(b=>c.date>=b.from&&c.date<=b.to);if(!b)continue;b.count++;
    if(!stepSkipped(r.c,'review'))durations.push(daysBetween(insightDate(r.c.steps.review),insightDate(c.date)));
  }
  let total=0;buckets.forEach(b=>{total+=b.count;b.cumulative=total;});durations.sort((a,b)=>a-b);
  const n=durations.length,median=n?(n%2?durations[(n-1)/2]:(durations[n/2-1]+durations[n/2])/2):null;
  return {buckets,total,invalid,median,durationCount:n,start:buckets[0].from,end:fmt(end)};
}
function insightDrillButton(b,label,extra=''){
  return `<button data-act="analysisDrill" data-from="${b.from}" data-to="${b.to}" ${extra}>${label}</button>`;
}
function viewInsights(){
  const m=insightModel(rows({withArchived:true}),insights.weeks),max=Math.max(1,...m.buckets.map(b=>b.count));
  const options=[4,8,12,26].map(n=>`<option value="${n}" ${n===insights.weeks?'selected':''}>直近${n}週間</option>`).join('');
  const chart=m.total?`<div class="insight-charts">
    <section class="panel chart-panel"><h2>週ごとの検認完了 <small>棒を押すと対象の一覧へ</small></h2>
      <div class="bar-chart" style="--weeks:${insights.weeks}" aria-label="週ごとの検認完了件数">
      ${m.buckets.map((b,i)=>insightDrillButton(b,`<span class="bar-count">${b.count}</span><span class="week-bar" style="height:${Math.max(2,b.count/max*150)}px"></span><span class="week-label">${b.from.slice(5).replace('-','/')}</span>`,`class="week-button ${i===m.buckets.length-1?'current-week':''}" title="${b.from}〜${b.to}：${b.count}件${i===m.buckets.length-1?'（今週は途中）':''}" aria-label="${b.from}〜${b.to}：${b.count}件の一覧"`)).join('')}
      </div><p class="chart-caption">週の開始は月曜日。右端の今週は本日までの件数です。</p>
    </section>
    <section class="panel chart-panel"><h2>期間内の累積完了 <small>${m.total}件</small></h2>${insightLine(m)}<p class="chart-caption">選んだ期間の開始から積み上げた件数。全期間の総数ではありません。</p></section>
  </div>`:`<section class="panel empty"><h2>この期間の検認完了はまだありません</h2><p>一覧でレビューから検認までの実施日を記録すると、ここに推移を表示します。</p><button data-act="tab" data-tab="list">一覧で記録する</button></section>`;
  return `<section class="analysis-heading"><div><h2>完了の傾向</h2><p>1件＝機能×工程の検認完了。機能全体の完成数ではありません。</p></div><label>期間 <select id="analysisWeeks">${options}</select></label></section>
    <div class="insight-summary"><span>期間内の検認完了 <strong>${m.total}<small>件</small></strong></span><span>レビューから検認までの中央値 <strong>${m.median===null?'—':m.median+'<small>日</small>'}</strong></span><span class="muted">${m.start} 〜 ${m.end}</span></div>
    ${m.invalid?`<p class="analysis-warning">日付の前後関係・未来日・手順の抜けがある ${m.invalid}件は集計に含めていません。<button data-act="analysisInvalid">記録を確認</button></p>`:''}
    ${chart}
    ${viewQualityRate(rows({withArchived:true}))}
    <details class="analysis-details"><summary>集計値と数え方</summary><p>対象外の工程は除外。省略していない手順の日付が揃い、順番どおりで、本日以前に実際に検認した記録を数えます。検認そのものを省略した記録は、このグラフには含めません。中央値はレビューと検認を実施した${m.durationCount}件が対象です。過去の未完了・滞留件数は復元していません。</p>
    <div class="tablewrap"><table><thead><tr><th>週（月曜〜）</th><th>完了件数</th><th>期間内累積</th></tr></thead><tbody>${m.buckets.map(b=>`<tr><td>${b.from} 〜 ${b.to}</td><td>${insightDrillButton(b,b.count+'件')}</td><td>${b.cumulative}件</td></tr>`).join('')}</tbody></table></div></details>
    <details class="analysis-details"><summary>工程別の現在の実施状況</summary>${viewPhaseSummary()}</details>`;
}
function insightLine(m){
  const W=560,H=200,L=42,R=18,T=20,B=35,points=[[L,H-B],...m.buckets.map((b,i)=>[L+(W-L-R)*(i+1)/m.buckets.length,H-B-(H-T-B)*b.cumulative/Math.max(1,m.total)])];
  const line=points.map(p=>p.join(',')).join(' ');
  return `<svg class="cumulative-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${m.start}から${m.end}までの累積完了は${m.total}件。週ごとの値は集計値と数え方を開いて確認できます。">
    ${[...new Set([0,Math.ceil(m.total/2),m.total])].map(n=>{const y=H-B-(H-T-B)*n/Math.max(1,m.total);return `<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" class="chart-grid"/><text x="${L-8}" y="${y+4}" text-anchor="end">${n}</text>`;}).join('')}
    <polyline points="${line}" fill="none" class="chart-line"/>${points.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="3" class="chart-point"><title>${i?`${m.buckets[i-1].to}まで：${m.buckets[i-1].cumulative}件`:`${m.start} 集計開始：0件`}</title></circle>`).join('')}
    <text x="${L}" y="${H-8}">${m.start.slice(5)}</text><text x="${W-R}" y="${H-8}" text-anchor="end">${m.end.slice(5)}</text>
  </svg>`;
}
const insightActions={
  analysisDrill:el=>{ui.completion={from:el.dataset.from,to:el.dataset.to};ui.todoOnly=false;ui.tab='list';ui.open=null;rememberUi();},
  analysisInvalid:()=>{ui.completion={kind:'invalid'};ui.todoOnly=false;ui.tab='list';ui.open=null;rememberUi();},
};
document.addEventListener('change',e=>{if(e.target.id==='analysisWeeks'){const n=Number(e.target.value);if([4,8,12,26].includes(n)){insights.weeks=n;render();}}});
