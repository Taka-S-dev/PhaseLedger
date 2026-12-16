'use strict';
// Exchange with other programs (AI agents, scripts) through files next to the data file.
// The status file carries the judged state so readers never re-implement the rules; the inbox
// takes change requests, which go through the same save and merge as edits made on screen.
// The file formats are described in docs/data-format.md.

const HANDOFF = {statusText:null, inboxBusy:false, timer:0};
// 依頼を当てているあいだの「誰が・何から」。touch() がこれを行の最終更新に残す（画面の変更なら null）
let HO_TOUCH = null;
const HO_SOURCE_MAX = 500;
const HANDOFF_OPS_MAX = 500;

// ---- 状況ファイル ----
function ticketList(t){ return String(t || '').split(/[,\s、]+/).map(x => x.replace(/^#/, '')).filter(Boolean); }
function ownerSource(it, fn, c){ return c.owner ? 'record' : fn.owner ? 'function' : it.owner ? 'item' : null; }

function handoffStatus(){
  const byStatus = Object.fromEntries(Object.keys(STATUS_INFO).map(k => [k, 0]));
  const records = [], items = [];
  let stepsRequired = 0, stepsDone = 0;
  for (const it of state.items){
    // アーカイブした開発アイテムも記録は出すが、件数の集計と要対応には入れない
    const archived = it.archived || null;
    items.push({id:it.id, name:it.name, owner:it.owner || null, tags:it.tags || [], archived,
      phases:it.phases.map(p => ({id:p.id, name:p.name})),
      functions:fnsInOrder(it).map(fn => {
        const rs = releaseState(it, fn);
        return {id:fn.id, parent:fn.group || null, name:fn.name, owner:fn.owner || null, note:fn.note || null,
          release:rs ? {date:rs.date, done:rs.done, late:!archived && rs.late, daysLeft:rs.left, workdaysLeft:rs.work} : null, metrics:qFunctionMetrics(fn)};
      })});
    for (const fn of fnsInOrder(it)) for (const ph of it.phases){
      const c = getCell(fn, ph.id), st = status(c);
      if (!archived){
        byStatus[st.code]++;
        if (!c.na) for (const s of requiredSteps(c)){ stepsRequired++; if (c.steps[s.k]) stepsDone++; }
      }
      records.push({
        itemId:it.id, item:it.name, archived:!!archived, functionId:fn.id, parent:fn.group || null, function:fn.name, release:fn.release || null, phaseId:ph.id, phase:ph.name,
        status:{code:st.code, label:st.label, ageDays:st.age ?? null, attention:!archived && st.code in ATTN},
        owner:ownerOf(it, fn, c) || null, ownerSource:ownerSource(it, fn, c),
        due:c.due || null, tickets:ticketList(c.ticket), note:c.note || null, na:!!c.na,
        steps:Object.fromEntries(STEPS.map(s => [s.k, {date:c.steps[s.k] || null, rounds:stepDates(c, s.k), skipped:stepSkipped(c, s.k), skipReason:c.skipReasons?.[s.k] || null}])),
        links:cellLinks(c).map(l => ({label:l.label || null, target:l.target, kind:linkKind(l.target)})),
        updated:c.updated || null, lastChange:c.lastChange || null,
        attachments:activeFiles(c).map(f => ({name:f.name, path:f.path, size:f.size, sha256:f.sha256, added:f.added || null, by:f.by || null})),
        metrics:Object.fromEntries(qInputs().filter(d => qApplies(d, ph.name)).map(d => [d.id, qValue(fn, c, d.id) ?? null])),
        quality:quality(fn, ph, c).map(x => ({key:x.k, label:x.l, unit:x.unit, value:x.value, min:x.min, max:x.max, state:x.state})),
        qualityJudgement:(j => j && {code:j.code, label:j.label, achieved:j.ok, outOfRange:j.out, missing:j.wait})(qJudge(fn, ph, c)),
      });
    }
  }
  const attention = records.filter(r => r.status.attention)
    .sort((a, b) => ATTN[a.status.code] - ATTN[b.status.code] || (b.status.ageDays || 0) - (a.status.ageDays || 0))
    .map(r => ({itemId:r.itemId, item:r.item, functionId:r.functionId, function:r.function, phaseId:r.phaseId, phase:r.phase, status:r.status, owner:r.owner, tickets:r.tickets}));
  const qualityAttention = records.filter(r => !r.archived).map(r => ({r, out:r.quality.filter(x => x.state === 'low' || x.state === 'high')})).filter(x => x.out.length)
    .map(({r, out}) => ({itemId:r.itemId, item:r.item, functionId:r.functionId, function:r.function, phaseId:r.phaseId, phase:r.phase, owner:r.owner, outOfRange:out}));
  // 同じフォルダにあるやりとり用のファイル。これを読んだプログラムが、説明と依頼の置き場所にたどり着けるように
  const stem = (sync.name || 'phaseledger-data.json').replace(/\.json$/i, '');
  return {
    format:'phaseledger-status', version:1,
    files:{guide:`${stem}.guide.md`, status:`${stem}.status.json`, inbox:`${stem}.inbox`, results:`${stem}.inbox/done`, attachments:`${stem}.files`},
    asOf:fmt(today()), dataSavedAt:state.savedAt || null, staleDays:state.settings.staleDays,
    calendar:{offDays:offDays(), holidays:Object.entries(holidayMap()).sort(([a], [b]) => a.localeCompare(b)).map(([date, name]) => ({date, name:name || null}))},
    steps:STEPS.map(s => ({key:s.k, label:s.l, meaning:s.hint})),
    statusCodes:Object.fromEntries(Object.entries(STATUS_INFO).map(([k, v]) => [k, {label:v.l, attention:k in ATTN}])),
    summary:{records:records.filter(r => !r.archived).length, archivedItems:items.filter(i => i.archived).length, byStatus, attention:attention.length, requiredSteps:stepsRequired, completedSteps:stepsDone, qualityOutOfRange:qualityAttention.length,
      qualityJudgement:Object.fromEntries(Object.keys(Q_JUDGE).map(k => [k, records.filter(r => !r.archived && r.qualityJudgement?.code === k).length]))},
    metrics:{inputs:qInputs().map(d => ({key:d.id, label:d.label, unit:d.unit, integer:d.int, scope:d.scope, phases:d.scope === 'function' ? null : d.phases || null})),
      indicators:qIndicators().map(i => ({key:i.id, label:i.label, unit:qUnit(i), formula:qFormula(i), numerator:i.numMore?.length ? null : i.num, denominator:i.denMore?.length ? null : i.den,
        numeratorTerms:qTerms(i, 'num').map(t => ({key:t.id, sign:t.sign})), denominatorTerms:qTerms(i, 'den').map(t => ({key:t.id, sign:t.sign})), percent:!!i.percent, phases:i.phases || null, skipWhen:i.skipWhen || null}))},
    thresholds:clone(state.settings.quality?.thresholds || {}),
    attention, qualityAttention, items, records,
  };
}

// 画面とファイルが同じ内容のときだけ書く（未保存の変更を含む状況は出さない）
async function handoffWriteStatus(){
  if (!APP || sync.mode !== 'ok' || isDirty()) return;
  const text = JSON.stringify(handoffStatus(), null, 2);
  if (text === HANDOFF.statusText) return;
  try { await invoke('write_status', {text}); HANDOFF.statusText = text; }
  catch (e) { console.error(e); }
}

// ---- 依頼の反映 ----
const HO_FIELDS = new Set(['due', 'ticket', 'owner', 'note']);
const hoDate = v => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = parse(v); return !!d && fmt(d) === v;
};
// 機能は親機能ごとに同じ名前があってよいので、名前で指すときは parent（親機能の名前）でも絞る
function hoFindFn(it, op){
  const list = op.functionId == null && typeof op.parent === 'string' ? it.functions.filter(f => (f.group || '') === op.parent.trim()) : it.functions;
  return hoFind(list, op.functionId, op.function, '機能');
}
function hoFind(list, id, name, what){
  if (id != null){
    const x = list.find(e => e.id === id);
    if (!x) throw new Error(`${what}の id「${id}」が見つかりません`);
    return x;
  }
  if (typeof name !== 'string' || !name.trim()) throw new Error(`${what}を id か名前で指定してください`);
  const m = list.filter(e => e.name === name.trim());
  if (!m.length) throw new Error(`${what}「${name}」が見つかりません`);
  if (m.length > 1) throw new Error(`${what}「${name}」は同じ名前が${m.length}つあります。id で指定してください`);
  return m[0];
}
function hoStep(v){
  const s = STEPS.find(s => s.k === v || s.l === v);
  if (!s) throw new Error(`手順「${v}」はありません（${STEPS.map(s => s.k).join(' / ')}）`);
  return s;
}
function hoRecord(data, op){
  const it = hoFind(data.items, op.itemId, op.item, '開発アイテム');
  const fn = hoFindFn(it, op);
  const ph = hoFind(it.phases, op.phaseId, op.phase, '工程');
  return {it, fn, ph, c:cellForEdit(fn, ph.id), where:`${it.name} / ${fn.name} / ${ph.name}`};
}
function hoText(v, what, max = 2000){
  if (v == null) return '';
  if (typeof v !== 'string') throw new Error(`${what}は文字列で指定してください`);
  if (v.length > max) throw new Error(`${what}が長すぎます（${max}文字まで）`);
  return v.trim();
}

// ---- 品質の項目・指標・基準値の依頼 ----
// key（id）か label（名前）で探す。名前が同じものが2つ以上あれば key を求める
function hoQuality(list, key, what){
  if (typeof key !== 'string' || !key.trim()) throw new Error(`${what}を key か名前で指定してください`);
  const v = key.trim(), x = list.find(e => e.id === v);
  if (x) return x;
  const m = list.filter(e => e.label === v);
  if (m.length > 1) throw new Error(`${what}「${v}」は同じ名前が${m.length}つあります。key で指定してください（${m.map(e => e.id).join(' / ')}）`);
  return m[0] || null;
}
function hoQualityNeed(list, key, what){
  const x = hoQuality(list, key, what);
  if (!x) throw new Error(`${what}「${key}」はありません（${list.map(e => `${e.id}：${e.label}`).join(' / ') || 'まだ1つもありません'}）`);
  return x;
}
// 足すか変えるか。key か label で今あるものを探し、なければ新しく作る（key を渡せばそれを id にする）
function hoQualityUpsert(list, op, what){
  let x = op.key != null ? (typeof op.key === 'string' && list.find(e => e.id === op.key)) || null : hoQuality(list, op.label, what);
  const label = op.label === undefined ? undefined : hoText(op.label, 'label', Q_LABEL_MAX);
  if (label === '') throw new Error('label は空にできません');
  if (x) return {x, isNew:false, label};
  if (op.key != null && (typeof op.key !== 'string' || !ID_RE.test(op.key))) throw new Error('key は英数字と _ - で64文字までにしてください');
  if (label === undefined) throw new Error(`${what}「${op.key}」はありません。新しく足すなら label を指定してください`);
  if (list.length >= Q_LIST_MAX) throw new Error(`${what}は${Q_LIST_MAX}個までです`);
  return {x:{id:op.key ?? uid(), label}, isNew:true, label};
}
function hoFlag(v, what){ if (typeof v !== 'boolean') throw new Error(`${what} は true か false で指定してください`); return v; }
function hoPhase(v){
  const names = qPhaseNames();
  if (typeof v !== 'string' || !names.includes(v.trim()) || FORBIDDEN_KEYS.has(v.trim())) throw new Error(`工程「${v}」はありません（${names.join(' / ')}）`);
  return v.trim();
}
function hoPhases(v){
  if (v === null) return null;
  if (!Array.isArray(v) || !v.length) throw new Error('phases は工程の名前の配列か null で指定してください');
  return [...new Set(v.map(hoPhase))];
}
// 式の片側。数字の key か名前を1つ、または {key, sign} の配列（状況ファイルの numeratorTerms と同じ形）
function hoTerms(v, what){
  const list = Array.isArray(v) ? v : [v];
  if (!list.length || list.length > Q_TERM_MAX + 1) throw new Error(`${what} は1〜${Q_TERM_MAX + 1}個の数字で指定してください`);
  const terms = list.map(t => {
    const o = isObj(t) ? t : {key:t}, sign = o.sign ?? 1;
    if (sign !== 1 && sign !== -1) throw new Error(`${what} の sign は 1（足す）か -1（引く）で指定してください`);
    return {id:hoQualityNeed(qInputs(), o.key, '品質の数字').id, sign};
  });
  if (terms[0].sign !== 1) throw new Error(`${what} の1つ目は足す数字にしてください`);
  if (new Set(terms.map(t => t.id)).size !== terms.length) throw new Error(`${what} に同じ数字が2回あります`);
  return terms;
}
const hoItemText = d => [d.label, `単位 ${d.unit || 'なし'}`, d.int ? '整数だけ' : '小数も可', d.scope === 'function' ? '機能に1つ' : `工程ごと（${d.phases?.length ? d.phases.join('・') : 'すべての工程'}）`].join('、');
const hoIndText = i => [`${i.label} ＝ ${qFormula(i)}`, ...(i.percent ? ['％'] : []), ...(i.phases?.length ? [`使う工程 ${i.phases.join('・')}`] : []), ...(i.skipWhen ? [`「${qInput(i.skipWhen)?.label ?? i.skipWhen}」がある行では出さない`] : [])].join('、');
const hoRangeText = r => r && (qNum(r.min) || qNum(r.max)) ? qRange({min:r.min ?? null, max:r.max ?? null}) : null;

// 1つの操作を data に当て、変わった所を返す。失敗したら例外を投げる（呼び出し側で依頼全体を取りやめる）。
function hoApplyOp(data, op){
  if (!isObj(op)) throw new Error('操作はオブジェクトで指定してください');
  // 行（hoRecord の結果）を渡したときは、画面で開けるよう id も残す
  const out = [], note = (w, field, before, after) => {
    if (eq(before, after)) return;
    out.push(typeof w === 'string' ? {where:w, field, before, after}
      : {where:w.where, itemId:w.it.id, functionId:w.fn.id, phaseId:w.ph.id, field, before, after});
  };
  switch (op.op){
    case 'setStep': {
      const r = hoRecord(data, op), s = hoStep(op.step);
      if (op.date !== null && !hoDate(op.date)) throw new Error('date は YYYY-MM-DD か null で指定してください');
      if (stepSkipped(r.c, s.k)) throw new Error(`「${s.l}」は省略中です。先に setSkip で省略をやめてください`);
      const before = r.c.steps[s.k] || null;
      r.c.steps[s.k] = op.date || ''; touch(r.c);
      note(r, `steps.${s.k}`, before, op.date || null);
      break;
    }
    case 'addStepRound': {
      const r = hoRecord(data, op), s = hoStep(op.step);
      if (!hoDate(op.date)) throw new Error('date は YYYY-MM-DD で指定してください');
      if (stepSkipped(r.c, s.k)) throw new Error(`「${s.l}」は省略中です。先に setSkip で省略をやめてください`);
      const before = stepDates(r.c, s.k);
      stepAddRound(r.c, s.k, op.date); touch(r.c);
      note(r, `rounds.${s.k}`, before, stepDates(r.c, s.k));
      break;
    }
    case 'setSkip': {
      const r = hoRecord(data, op), s = hoStep(op.step);
      if (typeof op.skipped !== 'boolean') throw new Error('skipped は true か false で指定してください');
      const before = stepSkipped(r.c, s.k);
      (r.c.skipped ||= {})[s.k] = op.skipped;
      if (op.reason !== undefined) (r.c.skipReasons ||= {})[s.k] = hoText(op.reason, 'reason', 200);
      touch(r.c);
      note(r, `skipped.${s.k}`, before, op.skipped);
      break;
    }
    case 'setNa': {
      const r = hoRecord(data, op);
      if (typeof op.na !== 'boolean') throw new Error('na は true か false で指定してください');
      const before = !!r.c.na; r.c.na = op.na; touch(r.c);
      note(r, 'na', before, op.na);
      break;
    }
    case 'setField': {
      const r = hoRecord(data, op);
      if (!HO_FIELDS.has(op.field)) throw new Error(`field は ${[...HO_FIELDS].join(' / ')} のどれかです`);
      const value = hoText(op.value, 'value');
      if (op.field === 'due' && value && !hoDate(value)) throw new Error('due は YYYY-MM-DD で指定してください');
      const before = r.c[op.field] || null; r.c[op.field] = value; touch(r.c);
      note(r, op.field, before, value || null);
      break;
    }
    case 'addLink': {
      const r = hoRecord(data, op), target = linkNormalize(hoText(op.target, 'target', LINK_TARGET_MAX));
      if (!linkKind(target)) throw new Error('target は http(s):// のURL、C:\\ のようなパス、\\\\サーバ\\共有 のパスで指定してください');
      const links = cellLinks(r.c);
      if (links.some(l => l.target === target)) break; // 同じ場所はすでにある：何もしない
      if (links.length >= LINK_MAX) throw new Error(`リンクは1行に${LINK_MAX}件までです`);
      const label = hoText(op.label, 'label', LINK_LABEL_MAX);
      r.c.links = [...links, label ? {label, target} : {target}]; touch(r.c);
      note(r, 'links', null, label ? {label, target} : {target});
      break;
    }
    case 'removeLink': {
      const r = hoRecord(data, op), target = linkNormalize(hoText(op.target, 'target', LINK_TARGET_MAX));
      const links = cellLinks(r.c), gone = links.find(l => l.target === target);
      if (!gone) throw new Error(`リンク「${target}」はこの行にありません`);
      r.c.links = links.filter(l => l !== gone); touch(r.c);
      note(r, 'links', gone, null);
      break;
    }
    case 'setMetric': {
      const def = qInputs().find(d => d.id === op.metric || d.label === op.metric);
      if (!def) throw new Error(`metric「${op.metric}」はありません（${qInputs().map(d => d.id).join(' / ')}）`);
      if (op.value !== null && typeof op.value !== 'number') throw new Error('value は数か null で指定してください');
      const n = op.value === null ? null : qParse(String(op.value), def.int);
      let fn, phId, where;
      if (def.scope === 'function'){
        const it = hoFind(data.items, op.itemId, op.item, '開発アイテム');
        fn = hoFindFn(it, op); where = `${it.name} / ${fn.name}`;
      } else {
        const r = hoRecord(data, op);
        if (!qApplies(def, r.ph.name)) throw new Error(`「${def.label}」は工程「${r.ph.name}」では使いません`);
        fn = r.fn; phId = r.ph.id; where = r.where;
      }
      const before = (def.scope === 'function' ? fn.metrics?.[def.id] : fn.cells[phId]?.metrics?.[def.id]) ?? null;
      qStore(fn, phId, def.id, n);
      note(where, `metrics.${def.id}`, before, n);
      break;
    }
    // ---- 品質の項目・指標・基準値（handoffApply が state を data に差し替えているので、qInputs などは data を見る） ----
    case 'setMetricItem': {
      const q = qEditable(), {x, isNew, label} = hoQualityUpsert(q.inputs, op, '品質の数字'), before = isNew ? null : hoItemText(x);
      if (isNew) Object.assign(x, {unit:'', int:false, scope:'row'});
      if (label !== undefined) x.label = label;
      if (op.unit !== undefined) x.unit = hoText(op.unit, 'unit', Q_UNIT_MAX);
      if (op.integer !== undefined) x.int = hoFlag(op.integer, 'integer');
      if (op.hint !== undefined) x.hint = hoText(op.hint, 'hint', 200);
      if (op.scope !== undefined && op.scope !== x.scope){
        if (!['row', 'function'].includes(op.scope)) throw new Error('scope は row（工程ごと）か function（機能に1つ）で指定してください');
        const n = isNew ? 0 : qUsage(x.id);
        if (n) throw new Error(`「${x.label}」には入力済みの数字が${n}件あるので、scope は変えられません。新しい数字として足してください`);
        x.scope = op.scope;
      }
      if (op.phases !== undefined){ const p = hoPhases(op.phases); if (p) x.phases = p; else delete x.phases; }
      if (isNew) q.inputs.push(x);
      note(`品質の数字 / ${x.label}`, `metricItem.${x.id}`, before, hoItemText(x));
      break;
    }
    case 'removeMetricItem': {
      const q = qEditable(), x = hoQualityNeed(q.inputs, op.key ?? op.label, '品質の数字');
      const used = q.indicators.filter(i => qTermIds(i).includes(x.id) || i.skipWhen === x.id), n = qUsage(x.id);
      if (used.length) throw new Error(`「${x.label}」は指標（${used.map(i => `${i.id}：${i.label}`).join(' / ')}）で使っています。先にその指標を変えるか外してください`);
      if (n) throw new Error(`「${x.label}」には入力済みの数字が${n}件あります。消すと数字も消えるので、人が画面で消してください`);
      q.inputs = q.inputs.filter(i => i !== x);
      note(`品質の数字 / ${x.label}`, `metricItem.${x.id}`, hoItemText(x), null);
      break;
    }
    case 'setIndicator': {
      const q = qEditable(), {x, isNew, label} = hoQualityUpsert(q.indicators, op, '品質の指標'), before = isNew ? null : hoIndText(x);
      if (isNew && (op.numerator === undefined || op.denominator === undefined)) throw new Error('新しい指標には numerator（分子）と denominator（分母）を指定してください');
      if (label !== undefined) x.label = label;
      for (const [k, name] of [['num', 'numerator'], ['den', 'denominator']]){
        if (op[name] === undefined) continue;
        const [first, ...more] = hoTerms(op[name], name);
        x[k] = first.id;
        if (more.length) x[Q_SIDES[k]] = more; else delete x[Q_SIDES[k]];
      }
      if (op.skipWhen !== undefined){ if (op.skipWhen === null) delete x.skipWhen; else x.skipWhen = hoQualityNeed(q.inputs, op.skipWhen, '品質の数字').id; }
      if (op.phases !== undefined){ const p = hoPhases(op.phases); if (p) x.phases = p; else delete x.phases; }
      // 選んだ工程で使わない数字が式にあると、その工程では決して出ない指標になるので断る
      for (const ph of x.phases || []) for (const id of qTermIds(x)) if (!qApplies(qInput(id), ph)) throw new Error(`「${qInput(id).label}」は工程「${ph}」では使わない数字です。先に setMetricItem の phases で使う工程に足してください`);
      const ranges = Object.entries(q.thresholds || {}).map(([ph, per]) => [ph, hoRangeText(qOwn(per, x.id))]);
      if (op.percent !== undefined) qSetPercent(q, x, hoFlag(op.percent, 'percent'));
      if (isNew) q.indicators.push(x);
      note(`品質の指標 / ${x.label}`, `indicator.${x.id}`, before, hoIndText(x));
      for (const [ph, was] of ranges) note(`品質の基準値 / ${ph} / ${x.label}`, `threshold.${x.id}`, was, hoRangeText(qOwn(q.thresholds[ph], x.id)));
      break;
    }
    case 'removeIndicator': {
      const q = qEditable(), x = hoQualityNeed(q.indicators, op.key ?? op.label, '品質の指標');
      q.indicators = q.indicators.filter(i => i !== x);
      note(`品質の指標 / ${x.label}`, `indicator.${x.id}`, hoIndText(x), null);
      for (const [ph, per] of Object.entries(q.thresholds || {})){
        const was = hoRangeText(qOwn(per, x.id));
        delete per[x.id]; if (!Object.keys(per).length) delete q.thresholds[ph];
        note(`品質の基準値 / ${ph} / ${x.label}`, `threshold.${x.id}`, was, null);
      }
      break;
    }
    case 'setThreshold': {
      const x = hoQualityNeed(qIndicators(), op.indicator, '品質の指標'), ph = hoPhase(op.phase);
      if (op.min === undefined && op.max === undefined) throw new Error('min か max を指定してください（null で消す）');
      for (const k of ['min', 'max']) if (op[k] != null && (!qNum(op[k]) || op[k] > Q_MAX)) throw new Error(`${k} は0以上の数か null で指定してください`);
      const clears = op.min == null && op.max == null;
      if (!clears && !qIndApplies(x, ph)) throw new Error(`指標「${x.label}」は工程「${ph}」では使いません`);
      const T = ((data.settings.quality ||= {}).thresholds ||= {}), was = qOwn(qOwn(T, ph), x.id), r = {...was};
      for (const k of ['min', 'max']) if (op[k] !== undefined){ if (op[k] === null) delete r[k]; else r[k] = op[k]; }
      if (qNum(r.min) && qNum(r.max) && r.min > r.max) throw new Error(`下限（${r.min}）が上限（${r.max}）より大きくなっています`);
      const per = Object.hasOwn(T, ph) ? T[ph] : (T[ph] = {});
      if (Object.keys(r).length) per[x.id] = r; else delete per[x.id];
      if (!Object.keys(per).length) delete T[ph];
      note(`品質の基準値 / ${ph} / ${x.label}`, `threshold.${x.id}`, hoRangeText(was), hoRangeText(r));
      break;
    }
    case 'addItem': {
      const name = hoText(op.name, 'name', 200);
      if (!name) throw new Error('name を指定してください');
      if (data.items.some(x => x.name === name)) throw new Error(`開発アイテム「${name}」はすでにあります`);
      const it = {id:uid(), name, owner:hoText(op.owner, 'owner', 100), tags:parseTags(Array.isArray(op.tags) ? op.tags.join(',') : op.tags),
        phases:data.settings.phases.map(p => ({id:uid(), name:p.name})), functions:[]};
      data.items.push(it);
      note(name, 'item', null, {id:it.id, name});
      break;
    }
    case 'setArchived': {
      const it = hoFind(data.items, op.itemId, op.item, '開発アイテム');
      if (typeof op.archived !== 'boolean') throw new Error('archived は true か false で指定してください');
      const before = it.archived || null, after = op.archived ? (it.archived || fmt(today())) : null;
      if (after) it.archived = after; else delete it.archived;
      note(it.name, 'archived', before, after);
      break;
    }
    // ---- 休日 ----
    case 'setOffDays': {
      if (!Array.isArray(op.days) || op.days.some(n => !Number.isInteger(n) || n < 0 || n > 6)) throw new Error('days は 0（日）〜6（土）の数の配列で指定してください');
      const days = [...new Set(op.days)].sort((a, b) => a - b);
      if (days.length >= 7) throw new Error('すべての曜日を休みにはできません');
      const before = offDays(data.settings);
      data.settings.offDays = days;
      note('休日', 'offDays', before, days);
      break;
    }
    case 'setHoliday': {
      if (!hoDate(op.date)) throw new Error('date は YYYY-MM-DD で指定してください');
      const name = hoText(op.name, 'name', HOLIDAY_NAME_MAX), h = {...holidayMap(data.settings)};
      const before = Object.hasOwn(h, op.date) ? h[op.date] : null;
      h[op.date] = name;
      if (Object.keys(h).length > HOLIDAY_MAX) throw new Error(`休日は${HOLIDAY_MAX}日までです`);
      data.settings.holidays = h;
      note('休日', `holidays.${op.date}`, before, name);
      break;
    }
    case 'removeHoliday': {
      if (!hoDate(op.date)) throw new Error('date は YYYY-MM-DD で指定してください');
      const h = {...holidayMap(data.settings)};
      if (!Object.hasOwn(h, op.date)) throw new Error(`${op.date} は休日にしていません`);
      const before = h[op.date]; delete h[op.date];
      data.settings.holidays = h;
      note('休日', `holidays.${op.date}`, before, null);
      break;
    }
    // ある年の休日を、渡した一覧で置き換える（祝日や会社のカレンダーをまるごと入れ直す用。何度送っても同じ結果になる）
    case 'setHolidays': {
      const y = op.year;
      if (!Number.isInteger(y) || y < 1900 || y > 2999) throw new Error('year は西暦の年（数）で指定してください');
      if (!Array.isArray(op.holidays) || op.holidays.length > 366) throw new Error('holidays は {date, name} の配列（366件まで）で指定してください');
      const add = {};
      for (const [i, x] of op.holidays.entries()){
        if (!isObj(x) || !hoDate(x.date)) throw new Error(`holidays[${i}].date は YYYY-MM-DD で指定してください`);
        if (!x.date.startsWith(y + '-')) throw new Error(`holidays[${i}].date（${x.date}）が ${y} 年ではありません`);
        add[x.date] = hoText(x.name, `holidays[${i}].name`, HOLIDAY_NAME_MAX);
      }
      const old = holidayMap(data.settings), keep = Object.fromEntries(Object.entries(old).filter(([k]) => !k.startsWith(y + '-')));
      const h = {...keep, ...add};
      if (Object.keys(h).length > HOLIDAY_MAX) throw new Error(`休日は${HOLIDAY_MAX}日までです`);
      const before = Object.fromEntries(Object.entries(old).filter(([k]) => k.startsWith(y + '-')).sort());
      data.settings.holidays = h;
      note('休日', `holidays.${y}`, before, Object.fromEntries(Object.entries(add).sort()));
      break;
    }
    case 'addFunction': {
      const it = hoFind(data.items, op.itemId, op.item, '開発アイテム');
      const name = hoText(op.name, 'name', 200);
      if (!name) throw new Error('name を指定してください');
      const parent = hoText(op.parent, 'parent', 100);
      if (it.functions.some(f => f.name === name && (f.group || '') === parent)) throw new Error(`機能「${parent ? parent + ' / ' : ''}${name}」は「${it.name}」にすでにあります`);
      if (op.release != null && op.release !== '' && !hoDate(op.release)) throw new Error('release は YYYY-MM-DD で指定してください');
      const fn = {id:uid(), ...(parent ? {group:parent} : {}), name, owner:hoText(op.owner, 'owner', 100), ...(op.release ? {release:op.release} : {}), note:hoText(op.note, 'note'), cells:{}};
      it.functions.push(fn);
      note(it.name, 'function', null, {id:fn.id, name, parent:parent || null});
      break;
    }
    case 'updateFunction': {
      const it = hoFind(data.items, op.itemId, op.item, '開発アイテム');
      const fn = hoFindFn(it, op);
      if (op.newParent !== undefined){
        const v = hoText(op.newParent, 'newParent', 100), before = fn.group || null;
        if (v) fn.group = v; else delete fn.group;
        note(`${it.name} / ${fn.name}`, 'parent', before, v || null);
      }
      // リリース予定日。null か空で消す
      if (op.release !== undefined){
        if (op.release !== null && op.release !== '' && !hoDate(op.release)) throw new Error('release は YYYY-MM-DD か null で指定してください');
        const before = fn.release || null;
        if (op.release) fn.release = op.release; else delete fn.release;
        note(`${it.name} / ${fn.name}`, 'release', before, op.release || null);
      }
      for (const k of ['name', 'owner', 'note']){
        if (op[k] === undefined) continue;
        const v = hoText(op[k], k, k === 'note' ? 2000 : 200);
        if (k === 'name' && !v) throw new Error('name は空にできません');
        const before = fn[k] || null; fn[k] = v;
        note(`${it.name} / ${fn.name}`, k, before, v || null);
      }
      break;
    }
    default:
      throw new Error(`op「${op.op}」はありません`);
  }
  return out;
}

// 依頼全体を、今のデータの写しに当てる。1つでも失敗したら何も変えない。
function handoffApply(text, {name = ''} = {}){
  const result = {format:'phaseledger-result', version:1, ok:false, dryRun:false, changes:[], errors:[]};
  let req;
  try { req = JSON.parse(text); }
  catch (e) { result.errors.push({message:'JSON として読めません: ' + e.message}); return {result}; }
  if (!isObj(req) || req.format !== 'phaseledger-request' || req.version !== 1){
    result.errors.push({message:'format は "phaseledger-request"、version は 1 にしてください'}); return {result};
  }
  if (typeof req.id === 'string') result.id = req.id.slice(0, 200);
  if (typeof req.by === 'string') result.by = req.by.slice(0, 100);
  // source：依頼のもとになったもの（議事録のファイルなど）。行の最終更新と履歴に残す
  if (req.source != null && (typeof req.source !== 'string' || req.source.length > HO_SOURCE_MAX)){
    result.errors.push({message:`source は${HO_SOURCE_MAX}文字までの文字列で指定してください`}); return {result};
  }
  if (req.source) result.source = req.source.trim();
  result.dryRun = req.dryRun === true;
  if (!Array.isArray(req.ops) || !req.ops.length || req.ops.length > HANDOFF_OPS_MAX){
    result.errors.push({message:`ops は1〜${HANDOFF_OPS_MAX}件の配列にしてください`}); return {result};
  }
  if (req.ifSavedAt != null && req.ifSavedAt !== state.savedAt){
    result.errors.push({message:'依頼を作ったあとにデータが変わりました。状況ファイルを読み直してから依頼してください', current:state.savedAt || null});
    return {result};
  }
  const next = clone(state), current = state;
  HO_TOUCH = {via:'request', ...(result.by ? {by:result.by} : {}), ...(result.source ? {source:result.source} : {}), ...(name ? {request:name.slice(0, 200)} : {})};
  // 品質の項目などは state から引くので、当てているあいだだけ写しに差し替える（前の操作で足した項目を、次の操作で使えるように）
  state = next;
  try {
    req.ops.forEach((op, index) => {
      try { result.changes.push(...hoApplyOp(next, op).map(c => ({index, op:op.op, ...c}))); }
      catch (e) { result.errors.push({index, op:isObj(op) ? op.op : undefined, message:e.message}); }
    });
  } finally { HO_TOUCH = null; state = current; }
  if (!result.errors.length){
    try { validate(clone(next)); }
    catch (e) { result.errors.push({message:'反映するとデータの形が崩れるため取りやめました: ' + e.message}); }
  }
  if (result.errors.length){ result.changes = []; return {result}; }
  result.ok = true;
  return {result, next};
}

async function handoffInbox(){
  if (!APP || HANDOFF.inboxBusy || sync.mode !== 'ok' || isDirty() || $('#dlg').open || $('#settingsDlg').open) return;
  HANDOFF.inboxBusy = true;
  try {
    const claimed = await invoke('inbox_claim');
    // 画面が隠れているあいだは読み直していないので、最新のデータに当てる
    if (claimed.length) await syncNow();
    for (const req of claimed){
      let outcome;
      if (req.abandoned) outcome = {result:{format:'phaseledger-result', version:1, ok:false, dryRun:false, changes:[], errors:[{message:'前に受け取ったまま処理が終わらなかった依頼です。反映済みかもしれないので、二重に反映しないよう取りやめました。状況ファイルで確かめて、必要なら置き直してください'}]}};
      else if (req.text == null) outcome = {result:{format:'phaseledger-result', version:1, ok:false, dryRun:false, changes:[], errors:[{message:req.error}]}};
      else outcome = handoffApply(req.text, {name:req.name});
      const {result, next} = outcome;
      result.request = req.name;
      result.processedAt = new Date().toISOString();
      if (next && !result.dryRun && result.changes.length){
        state = next; save(); render();
        await syncNow();
        result.saved = !isDirty();
        result.savedAt = state.savedAt;
        if (!result.saved) result.note = 'データファイルへの書き込みを待っています。アプリが保存を続けます';
        toast(`ほかのプログラムが変更を入れました（${result.changes.length}件${result.by ? `・${result.by}` : ''}）`);
      } else {
        result.saved = false;
        result.savedAt = state.savedAt || null;
      }
      try { await invoke('inbox_finish', {id:req.id, result:JSON.stringify(result, null, 2)}); }
      catch (e) { console.error(e); }
    }
    if (claimed.length) await handoffWriteStatus();
  } catch (e) {
    console.error(e);
  } finally {
    HANDOFF.inboxBusy = false;
  }
}

// 画面が隠れていても依頼は処理する（画面の再読み直しとは別の間隔）
function handoffStart(){
  if (!APP || HANDOFF.timer) return;
  // 画面での変更にも「誰が」を残すため、このPCの利用者名を先に読んでおく
  if (ATTACH.user == null) invoke('user_name').then(u => { ATTACH.user ??= u || ''; }).catch(() => { ATTACH.user ??= ''; });
  HANDOFF.timer = setInterval(() => { handoffInbox(); handoffWriteStatus(); }, POLL_MS);
}
