'use strict';
// Skipping is an explicit decision, independent of the recorded execution date.
function stepSkipped(c,k){ return c.skipped?.[k] === true; }
function requiredSteps(c){ return STEPS.filter(s=>!stepSkipped(c,s.k)); }
function stepText(c,k){ return stepSkipped(c,k)?'省略':c.steps[k]||''; }

// A step can be held more than once in the same process (e.g. a review that ran out of time and
// continued another day). c.steps[k] is the latest round, so status and editing keep using it;
// earlier rounds are kept in c.prior[k], oldest first.
function stepPrior(c,k){ return Array.isArray(c.prior?.[k]) ? c.prior[k] : []; }
function stepDates(c,k){ return [...stepPrior(c,k), ...(c.steps[k] ? [c.steps[k]] : [])]; }
function stepCount(c,k){ return stepSkipped(c,k) ? 0 : stepDates(c,k).length; }
function stepAllText(c,k){ return stepSkipped(c,k) ? '省略' : stepDates(c,k).join(' / '); }
function stepPriorClean(c,k){
  if (c.prior && !stepPrior(c,k).length) delete c.prior[k];
  if (c.prior && !Object.keys(c.prior).length) delete c.prior;
}
// もう1回：今の日付を前の回に回して、新しい回の日付を入れる
function stepAddRound(c,k,date){
  if (c.steps[k]) ((c.prior ||= {})[k] ||= []).push(c.steps[k]);
  c.steps[k] = date;
}
// 判子を外したとき：最後の回だけを取り消し、1つ前の回に戻す
function stepUndoRound(c,k){
  const p = stepPrior(c,k);
  c.steps[k] = p.length ? p.pop() : '';
  stepPriorClean(c,k);
}
// 回の日付を直す：i は古い順の番号（最後の回は前の回の数と同じ番号）。
// 直したあとも古い順に並べ直し、いちばん新しい日付が最後の回になるようにする。空にした回は消す。
function stepSetRoundDate(c,k,i,date){
  const all = stepDates(c,k);
  if (i < 0 || i >= all.length) return;
  if (date) all[i] = date; else all.splice(i, 1);
  all.sort();
  c.steps[k] = all.pop() || '';
  if (all.length) (c.prior ||= {})[k] = all; else if (c.prior) delete c.prior[k];
  stepPriorClean(c,k);
}
function stepRemovePrior(c,k,i){
  const p = stepPrior(c,k);
  if (i < 0 || i >= p.length) return;
  p.splice(i, 1);
  stepPriorClean(c,k);
}

// 親機能：機能をもう1段まとめる名前（任意）。同じ親機能の機能は、最初に出てきた位置にまとめて並べる
function fnGroups(it){ return [...new Set(it.functions.map(f => f.group).filter(Boolean))]; }
function fnSegments(it, fns = it.functions){
  const out = [], seen = new Map();
  for (const fn of fns){
    if (!fn.group){ const last = out.at(-1); if (last && !last.group) last.fns.push(fn); else out.push({group:'', fns:[fn]}); continue; }
    if (seen.has(fn.group)) seen.get(fn.group).fns.push(fn);
    else { const seg = {group:fn.group, fns:[fn]}; seen.set(fn.group, seg); out.push(seg); }
  }
  return out;
}
function fnsInOrder(it){ return fnSegments(it).flatMap(s => s.fns); }
