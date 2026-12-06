const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const asof=new Date('2026-12-06T00:00:00');
const fmt=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const ctx={document:{addEventListener(){}},STEPS:['review','minutes','circulate','approve'].map(k=>({k})),today:()=>new Date(asof),fmt,daysBetween:(a,b)=>Math.round((b-a)/86400000)};
vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui/steps.js'),'utf8'),ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui/insights.js'),'utf8'),ctx);
function record(date,extra={}){return {c:{na:false,steps:{review:date,minutes:date,circulate:date,approve:date},...extra}};}
test('Monday buckets include both boundaries, zero weeks, and cumulative totals',()=>{
  const model=ctx.insightModel(['2026-11-08','2026-11-09','2026-11-15','2026-11-16','2026-12-06'].map(d=>record(d)),4,asof);
  assert.equal(model.start,'2026-11-09');assert.equal(model.end,'2026-12-06');
  assert.deepEqual(Array.from(model.buckets,b=>b.count),[2,1,0,1]);
  assert.deepEqual(Array.from(model.buckets,b=>b.cumulative),[2,3,3,4]);
  assert.equal(model.total,4);assert.equal(model.median,0);
});
test('future, invalid dates, missing steps and reversed steps are excluded; NA is not an error',()=>{
  const R=[record('2026-12-06'),record('2026-12-07'),record('2026-11-31'),record('2026-12-06',{steps:{approve:'2026-12-06'}}),record('2026-12-06',{steps:{review:'2026-12-05',minutes:'2026-12-04',circulate:'2026-12-06',approve:'2026-12-06'}}),record('2026-12-06',{na:true})];
  const m=ctx.insightModel(R,4,asof);assert.equal(m.total,1);assert.equal(m.invalid,4);
  assert.equal(ctx.insightMatches(R[1],{kind:'invalid'}),true);
  assert.equal(ctx.insightMatches(R[5],{kind:'invalid'}),false);
});
test('median uses completed records in the selected period',()=>{
  const R=[record('2026-12-06',{steps:{review:'2026-12-02',minutes:'2026-12-03',circulate:'2026-12-04',approve:'2026-12-06'}}),record('2026-12-06')];
  assert.equal(ctx.insightModel(R,4,asof).median,2);
  const empty=ctx.insightModel([],4,asof);assert.equal(empty.total,0);assert.equal(empty.median,null);
});
test('year boundary and leap dates are handled; current week ends today',()=>{
  const m=ctx.insightModel([record('2025-12-29'),record('2026-01-01')],4,new Date('2026-01-01T00:00:00'));
  assert.equal(m.buckets.at(-1).from,'2025-12-29');assert.equal(m.buckets.at(-1).to,'2026-01-01');assert.equal(m.total,2);
  assert.equal(ctx.insightDate('2025-02-29'),null);assert.ok(ctx.insightDate('2024-02-29'));
});
test('waived circulation counts as approval; waived review is excluded from duration sample',()=>{
  const circulation=record('2026-12-06',{skipped:{circulate:true},steps:{review:'2026-12-02',minutes:'2026-12-03',circulate:'',approve:'2026-12-06'}});
  const review=record('2026-12-06',{skipped:{review:true},steps:{review:'',minutes:'2026-12-03',circulate:'2026-12-04',approve:'2026-12-06'}});
  const approval=record('2026-12-06',{skipped:{approve:true}});
  const m=ctx.insightModel([circulation,review,approval],4,asof);
  assert.equal(m.total,2);assert.equal(m.invalid,0);assert.equal(m.median,4);assert.equal(m.durationCount,1);
});
