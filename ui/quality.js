'use strict';
// Quality figures and the densities derived from them. Both lists are set by the team in Settings;
// the defaults below are used until the team changes them. Values are stored under each item's id,
// so renaming an item keeps the figures already entered.
// - A figure lives on each record (a function's process) or once on the function (e.g. code size).
// - A density is one figure divided by another, judged against a per-process range.

const Q_DEFAULT_INPUTS = [
  {id:'kloc',        label:'コード量',     unit:'KLOC',   int:false, scope:'function', hint:'この機能のコード量（千行）。機能の全工程で共通'},
  {id:'pages',       label:'ページ数',     unit:'ページ', int:true,  scope:'row', hint:'設計書・仕様書のページ数', phases:['外部設計','内部設計']},
  {id:'reviewHours', label:'レビュー時間', unit:'時間',   int:false, scope:'row', hint:'レビューにかけた時間（全員の合計）', phases:['外部設計','内部設計','コーディング']},
  {id:'findings',    label:'指摘件数',     unit:'件',     int:true,  scope:'row', hint:'レビューでの指摘の数', phases:['外部設計','内部設計','コーディング']},
  {id:'testCases',   label:'試験項目数',   unit:'件',     int:true,  scope:'row', hint:'試験項目（テストケース）の数', phases:['単体テスト','結合テスト']},
  {id:'bugs',        label:'バグ件数',     unit:'件',     int:true,  scope:'row', hint:'試験で見つかったバグの数', phases:['単体テスト','結合テスト']},
];
// 指摘密度・レビュー工数密度は、ページ数のある行（設計書）ではページあたり、ない行（コード）では KLOC あたりで出す
const Q_DEFAULT_INDICATORS = [
  {id:'findingsPerPage', label:'指摘密度',         num:'findings',    den:'pages'},
  {id:'reviewPerPage',   label:'レビュー工数密度', num:'reviewHours', den:'pages'},
  {id:'findingsPerKloc', label:'指摘密度',         num:'findings',    den:'kloc', skipWhen:'pages'},
  {id:'reviewPerKloc',   label:'レビュー工数密度', num:'reviewHours', den:'kloc', skipWhen:'pages'},
  {id:'testDensity',     label:'試験密度',         num:'testCases',   den:'kloc'},
  {id:'bugDensity',      label:'バグ密度',         num:'bugs',        den:'kloc'},
];
const Q_MAX = 1e7, Q_LIST_MAX = 40, Q_LABEL_MAX = 30, Q_UNIT_MAX = 12;
const qNum = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const qRound = v => Math.round(v * 100) / 100;
const qText = v => qNum(v) ? String(qRound(v)) : '';
const Q_ROUND = /（\d+回目）$/;

// ---- 定義 ----
const qInputs = () => state.settings.quality?.inputs || Q_DEFAULT_INPUTS;
const qIndicators = () => state.settings.quality?.indicators || Q_DEFAULT_INDICATORS;
const qInput = id => qInputs().find(i => i.id === id);
// 数字を使う工程。工程の名前（2回目以降は1回目の名前）で決める。
// 決めていないとき、または決めた名前の工程がどこにもないときは、すべての工程で使う（入力欄が消えてしまわないように）
const qBase = name => name.replace(Q_ROUND, '');
// 工程の名前の一覧は、1回の描画のあいだ使い回す（行ごとに数え直さない）
let qKnownCache = null;
function qKnownPhases(){
  if (!qKnownCache){ qKnownCache = new Set(qPhaseNames()); queueMicrotask(() => { qKnownCache = null; }); }
  return qKnownCache;
}
function qApplies(def, phName){
  if (!def || def.scope === 'function' || !def.phases?.length) return true;
  if (def.phases.includes(qBase(phName))) return true;
  return !def.phases.some(n => qKnownPhases().has(n));
}
const qUnit = ind => { const n = qInput(ind.num), d = qInput(ind.den); return n && d ? `${n.unit}/${d.unit}` : ''; };
// 設定を初めて変えるときに、既定の項目を写してから変える
function qEditable(){
  const q = (state.settings.quality ||= {});
  q.inputs ||= clone(Q_DEFAULT_INPUTS);
  q.indicators ||= clone(Q_DEFAULT_INDICATORS);
  return q;
}

// ---- 値 ----
const qFunctionMetrics = fn => Object.fromEntries(qInputs().filter(d => d.scope === 'function').map(d => [d.id, fn.metrics?.[d.id] ?? null]));
function qValue(fn, c, id){
  const def = qInput(id);
  if (!def) return undefined;
  return def.scope === 'function' ? fn.metrics?.[id] : c.metrics?.[id];
}
function qStore(fn, phId, id, n){
  const def = qInput(id);
  if (!def) throw new Error('品質の項目がありません');
  const holder = def.scope === 'function' ? fn : cellForEdit(fn, phId);
  if (n == null){ if (holder.metrics) delete holder.metrics[id]; if (holder.metrics && !Object.keys(holder.metrics).length) delete holder.metrics; }
  else (holder.metrics ||= {})[id] = n;
  if (def.scope !== 'function') touch(holder);
}

// 「外部設計（2回目）」のような工程は、その回の基準がなければ1回目と同じ基準を使う
// 基準値は「工程の名前 → 密度の id」で引く。名前は利用者が付けるので、__proto__ のような名前で
// Object の仕組みそのものを引いてしまわないよう、自分の持つ値だけを見る
function qOwn(o, k){ return o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined; }
function qThreshold(phName, id){
  const T = state.settings.quality?.thresholds || {};
  return qOwn(qOwn(T, phName), id) || qOwn(qOwn(T, phName.replace(Q_ROUND, '')), id) || null;
}

function quality(fn, ph, c){
  const out = [];
  for (const ind of qIndicators()){
    if (!qApplies(qInput(ind.num), ph.name) || !qApplies(qInput(ind.den), ph.name)) continue;
    const num = qValue(fn, c, ind.num), den = qValue(fn, c, ind.den);
    if (!qNum(num) || !qNum(den) || den === 0) continue;
    if (ind.skipWhen && qNum(qValue(fn, c, ind.skipWhen)) && qValue(fn, c, ind.skipWhen) > 0) continue;
    const value = qRound(num / den), th = qThreshold(ph.name, ind.id);
    const min = qNum(th?.min) ? th.min : null, max = qNum(th?.max) ? th.max : null;
    const state = min != null && value < min ? 'low' : max != null && value > max ? 'high' : (min != null || max != null) ? 'ok' : 'none';
    out.push({k:ind.id, l:ind.label, unit:qUnit(ind), value, min, max, state});
  }
  return out;
}
const qOut = q => q.filter(x => x.state === 'low' || x.state === 'high');
const qDesc = x => `${x.l} ${x.value} ${x.unit}${x.state === 'low' ? `（下限 ${x.min} 未満）` : x.state === 'high' ? `（上限 ${x.max} 超え）` : ''}`;
function qSummary(fn, ph, c){
  const q = quality(fn, ph, c), bad = qOut(q);
  return (bad.length ? bad : q).map(qDesc).join('、');
}

// 入力をそろえる。空欄は「未入力」、それ以外は0以上の数（整数の項目は整数だけ）
function qParse(raw, int){
  const s = String(raw ?? '').trim().replace(/,/g, '');
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > Q_MAX) throw new Error('0以上の数を入れてください');
  if (int && !Number.isInteger(n)) throw new Error('この項目は整数で入れてください');
  return n;
}

// 共有のデータは、ほかの人が項目を消した直後に数字が入ることもある。知らない項目の数字は読み込みを止めずに無視する
function qValidate(obj, bad){
  const s = obj.settings, isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const okId = v => typeof v === 'string' && ID_RE.test(v);
  const okText = (v, max) => typeof v === 'string' && v.length <= max;
  if (s.quality != null){
    const q = s.quality;
    if (!isPlain(q)) bad('品質の設定');
    if (q.inputs != null){
      if (!Array.isArray(q.inputs) || q.inputs.length > Q_LIST_MAX) bad('品質の項目');
      for (const i of q.inputs){
        if (!isPlain(i) || !okId(i.id) || !okText(i.label, Q_LABEL_MAX) || !okText(i.unit, Q_UNIT_MAX) || typeof i.int !== 'boolean' || !['row', 'function'].includes(i.scope)) bad('品質の項目');
        if (i.hint != null && !okText(i.hint, 200)) bad('品質の項目');
        if (i.phases != null && (!Array.isArray(i.phases) || i.phases.length > 100 || !i.phases.every(n => okText(n, 200)))) bad('品質の項目');
      }
      if (new Set(q.inputs.map(i => i.id)).size !== q.inputs.length) bad('品質の項目');
    }
    if (q.indicators != null){
      if (!Array.isArray(q.indicators) || q.indicators.length > Q_LIST_MAX) bad('品質の密度');
      for (const i of q.indicators){
        if (!isPlain(i) || !okId(i.id) || !okText(i.label, Q_LABEL_MAX) || !okId(i.num) || !okId(i.den) || (i.skipWhen != null && !okId(i.skipWhen))) bad('品質の密度');
      }
    }
    if (q.thresholds != null){
      if (!isPlain(q.thresholds)) bad('品質の基準値');
      for (const per of Object.values(q.thresholds)){
        if (!isPlain(per)) bad('品質の基準値');
        for (const r of Object.values(per)) if (!isPlain(r) || [r.min, r.max].some(v => v != null && !qNum(v))) bad('品質の基準値');
      }
    }
  }
  const okMetrics = m => m == null || (isPlain(m) && Object.entries(m).every(([k, v]) => okId(k) && qNum(v)));
  for (const it of obj.items) for (const fn of it.functions){
    // 項目を設定で決められるようになる前の形（機能のコード量）を移す
    if (fn.kloc != null){
      if (!qNum(fn.kloc)) bad('コード量');
      (fn.metrics ||= {}).kloc ??= fn.kloc; delete fn.kloc;
    }
    if (!okMetrics(fn.metrics)) bad('品質の数字');
    for (const c of Object.values(fn.cells)) if (!okMetrics(c.metrics)) bad('品質の数字');
  }
}

// ---- 画面：記録 ----
function qMark(fn, ph, c){
  const bad = qOut(quality(fn, ph, c));
  if (!bad.length) return '';
  return `<span class="qmark" title="${esc(bad.map(qDesc).join('\n'))}">品質</span>`;
}

function qDrawerSection(it, fn, ph, c){
  const q = quality(fn, ph, c), defs = qInputs().filter(d => qApplies(d, ph.name) || qValue(fn, c, d.id) != null);
  const field = def => `<label class="frow"><span class="flbl" title="${esc(def.hint || '')}">${esc(def.label)}${def.scope === 'function' ? '<span class="qscope">機能</span>' : ''}</span>
    <span class="fval qfield"><input type="text" inputmode="decimal" data-qm="${esc(def.id)}" value="${esc(qText(qValue(fn, c, def.id)))}" placeholder="${esc(def.hint || (def.scope === 'function' ? 'この機能に1つ（全工程で共通）' : ''))}"><span class="qunit">${esc(def.unit)}</span></span></label>`;
  return `<div class="dsec dform qsec">
    <div class="dsec-head"><h3>品質</h3><span class="hint">入れた数字から密度を出し、設定の基準値と比べます</span></div>
    ${defs.length ? defs.map(field).join('') : '<p class="step-hint">この工程で使う品質の数字はありません。「設定 → 品質の項目」の「使う工程」で決められます</p>'}
    ${q.length ? `<ul class="qlist">${q.map(x => `<li class="q-${x.state}"><span>${esc(x.l)}</span><b>${x.value}</b><span class="qunit">${esc(x.unit)}</span><span class="qrange">${x.min != null || x.max != null ? `基準 ${x.min ?? '—'}〜${x.max ?? '—'}` : '基準なし'}</span><span class="qstate">${{low:'下限未満', high:'上限超え', ok:'範囲内', none:''}[x.state]}</span></li>`).join('')}</ul>`
      : defs.length ? '<p class="step-hint">分子と分母の両方を入れると、ここに密度が出ます</p>' : ''}
  </div>`;
}

// ---- 画面：設定 ----
function qPhaseNames(){
  const names = [...state.settings.phases, ...state.items.flatMap(it => it.phases)].map(p => p.name.replace(Q_ROUND, ''));
  return [...new Set(names)];
}
function qUsage(id){
  let n = 0;
  for (const it of state.items) for (const fn of it.functions){
    if (fn.metrics?.[id] != null) n++;
    for (const c of Object.values(fn.cells)) if (c.metrics?.[id] != null) n++;
  }
  return n;
}
function qPhasePicker(d, i){
  const names = qPhaseNames(), on = d.phases?.length ? d.phases : [];
  const label = !on.length ? 'すべての工程' : on.join('、');
  return `<details class="popmenu qphases"><summary title="${esc(label)}">${esc(label)}</summary><div class="menu-panel">
    ${names.map(n => `<label><input type="checkbox" data-qdef="input" data-i="${i}" data-f="phase" data-ph="${esc(n)}" ${on.includes(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}
    <small>どれも選ばないと、すべての工程で使います</small></div></details>`;
}
function qSettingsSection(){
  const inputs = qInputs(), inds = qIndicators(), T = state.settings.quality?.thresholds || {};
  const opt = (sel, allowNone) => (allowNone ? `<option value="">なし</option>` : '') + inputs.map(i => `<option value="${esc(i.id)}" ${i.id === sel ? 'selected' : ''}>${esc(i.label)}（${esc(i.unit)}）</option>`).join('');
  const move = (kind, i, n) => `<button data-act="qMove" data-kind="${kind}" data-i="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="上へ">↑</button><button data-act="qMove" data-kind="${kind}" data-i="${i}" data-dir="1" ${i === n - 1 ? 'disabled' : ''} aria-label="下へ">↓</button>`;
  const cell = (ph, k, side) => `<input type="text" inputmode="decimal" class="qth" data-qth="${esc(ph)}" data-qind="${esc(k)}" data-qside="${side}" value="${esc(qText(qOwn(qOwn(qOwn(T, ph), k), side)))}" aria-label="${esc(ph)} ${side === 'min' ? '下限' : '上限'}">`;
  return `<div class="qsettings"><h3>品質の項目</h3>
    <p class="note">入れる数字と、そこから出す密度を決めます。名前を変えても、入力済みの数字は残ります。</p>
    <h4>数字</h4>
    <div class="tablewrap"><table class="qdefs"><thead><tr><th>名前</th><th>単位</th><th>整数だけ</th><th>入れる場所</th><th>使う工程</th><th></th></tr></thead><tbody>
    ${inputs.map((d, i) => `<tr ${reorderAttrs('qinput', d.id)}>
      <td class="qname">${reorderHandle()}<input type="text" data-qdef="input" data-i="${i}" data-f="label" value="${esc(d.label)}" maxlength="${Q_LABEL_MAX}" aria-label="名前"></td>
      <td><input type="text" data-qdef="input" data-i="${i}" data-f="unit" value="${esc(d.unit)}" maxlength="${Q_UNIT_MAX}" class="qunit-in" aria-label="単位"></td>
      <td class="qc"><input type="checkbox" data-qdef="input" data-i="${i}" data-f="int" ${d.int ? 'checked' : ''} aria-label="整数だけ"></td>
      <td><select data-qdef="input" data-i="${i}" data-f="scope" aria-label="入れる場所"><option value="row" ${d.scope === 'row' ? 'selected' : ''}>工程ごと</option><option value="function" ${d.scope === 'function' ? 'selected' : ''}>機能に1つ</option></select></td>
      <td>${d.scope === 'function' ? '<span class="note">全工程で共通</span>' : qPhasePicker(d, i)}</td>
      <td class="qbtns">${move('input', i, inputs.length)}<button class="danger" data-act="qDelInput" data-i="${i}">削除</button></td></tr>`).join('')}
    </tbody></table></div>
    ${inputs.length < Q_LIST_MAX ? '<button data-act="qAddInput">＋ 数字を追加</button>' : ''}
    <h4>密度</h4>
    <div class="tablewrap"><table class="qdefs"><thead><tr><th>名前</th><th>分子</th><th></th><th>分母</th><th title="この数字が入っている行では、この密度を出さない">出さない行</th><th></th></tr></thead><tbody>
    ${inds.map((d, i) => `<tr ${reorderAttrs('qind', d.id)}>
      <td class="qname">${reorderHandle()}<input type="text" data-qdef="ind" data-i="${i}" data-f="label" value="${esc(d.label)}" maxlength="${Q_LABEL_MAX}" aria-label="名前"></td>
      <td><select data-qdef="ind" data-i="${i}" data-f="num" aria-label="分子">${opt(d.num)}</select></td><td class="qc">÷</td>
      <td><select data-qdef="ind" data-i="${i}" data-f="den" aria-label="分母">${opt(d.den)}</select></td>
      <td><select data-qdef="ind" data-i="${i}" data-f="skipWhen" aria-label="この数字が入っている行では出さない">${opt(d.skipWhen, true)}</select></td>
      <td class="qbtns">${move('ind', i, inds.length)}<button class="danger" data-act="qDelInd" data-i="${i}">削除</button></td></tr>`).join('')}
    </tbody></table></div>
    ${inds.length < Q_LIST_MAX && inputs.length ? '<button data-act="qAddInd">＋ 密度を追加</button>' : ''}
    </div>
    <div><h3>品質の基準値</h3>
    <p class="note">工程ごとに、密度の下限と上限を決めます。外れた行は「要対応」と工程マップに出ます。空欄の基準は判定しません。2回目以降の工程は、基準がなければ1回目と同じ基準を使います。</p>
    ${inds.length ? `<div class="tablewrap"><table class="qtable"><thead><tr><th>工程</th>${inds.map(i => `<th>${esc(i.label)}<br><span class="qunit">${esc(qUnit(i))}</span></th>`).join('')}</tr></thead>
    <tbody>${qPhaseNames().map(ph => `<tr><th>${esc(ph)}</th>${inds.map(i => `<td>${cell(ph, i.id, 'min')}<span class="qdash">〜</span>${cell(ph, i.id, 'max')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="note">密度がありません。</p>'}</div>`;
}

// Merged into the screen's action table, like the other parts of the screen.
const qualityActions = {
  qAddInput: () => { undoPoint('品質の数字の追加'); qEditable().inputs.push({id:uid(), label:'新しい数字', unit:'件', int:true, scope:'row'}); save(); },
  qAddInd: () => {
    const q = qEditable(); undoPoint('品質の密度の追加');
    q.indicators.push({id:uid(), label:'新しい密度', num:q.inputs[0].id, den:(q.inputs[1] || q.inputs[0]).id}); save();
  },
  qMove: el => {
    const q = qEditable(), list = el.dataset.kind === 'input' ? q.inputs : q.indicators, i = +el.dataset.i, j = i + +el.dataset.dir;
    if (j < 0 || j >= list.length) return false;
    [list[i], list[j]] = [list[j], list[i]]; save();
  },
  qDelInput: async el => {
    const q = qEditable(), d = q.inputs[+el.dataset.i]; if (!d) return false;
    const used = q.indicators.filter(i => i.num === d.id || i.den === d.id);
    if (used.length){ notify(`「${d.label}」は密度（${used.map(i => i.label).join('、')}）で使っています。先にその密度を消すか、別の数字に変えてください。`); return; }
    const n = qUsage(d.id);
    if (n && !(await askConfirm(`「${d.label}」と、入力済みの数字 ${n} 件を消します。よろしいですか？（Ctrl+Z で戻せます）`, {ok:'消す', danger:true}))) return;
    undoPoint(`品質の数字「${d.label}」の削除`);
    q.inputs = q.inputs.filter(x => x !== d);
    for (const i of q.indicators) if (i.skipWhen === d.id) delete i.skipWhen;
    for (const it of state.items) for (const fn of it.functions){
      if (fn.metrics){ delete fn.metrics[d.id]; if (!Object.keys(fn.metrics).length) delete fn.metrics; }
      for (const c of Object.values(fn.cells)) if (c.metrics){ delete c.metrics[d.id]; if (!Object.keys(c.metrics).length) delete c.metrics; }
    }
    save(); render();
  },
  qDelInd: el => {
    const q = qEditable(), d = q.indicators[+el.dataset.i]; if (!d) return false;
    undoPoint(`品質の密度「${d.label}」の削除`);
    q.indicators = q.indicators.filter(x => x !== d);
    for (const per of Object.values(q.thresholds || {})) delete per[d.id];
    save();
  },
};

document.addEventListener('change', e => {
  const t = e.target;
  try {
    if (t.dataset.qdef){
      const q = qEditable(), list = t.dataset.qdef === 'input' ? q.inputs : q.indicators, d = list[+t.dataset.i], f = t.dataset.f;
      if (!d) return;
      if (f === 'label' || f === 'unit'){
        const v = t.value.trim();
        if (f === 'label' && !v) throw new Error('名前は空にできません');
        d[f] = v.slice(0, f === 'label' ? Q_LABEL_MAX : Q_UNIT_MAX);
      } else if (f === 'int') d.int = t.checked;
      else if (f === 'phase'){
        const set = new Set(d.phases || []);
        if (t.checked) set.add(t.dataset.ph); else set.delete(t.dataset.ph);
        if (set.size) d.phases = [...set]; else delete d.phases;
        save(); render();
        // 選び続けられるよう、開いていたメニューを開いたままにする
        const box = document.querySelector(`[data-qdef="input"][data-i="${t.dataset.i}"][data-f="phase"]`)?.closest('details'); if (box) box.open = true;
        return;
      }
      else if (f === 'scope'){
        // 入れる場所を変えると、入力済みの数字の置き場所が合わなくなるので、空のときだけ変えられる
        if (qUsage(d.id)) throw new Error(`「${d.label}」には入力済みの数字があるので、入れる場所は変えられません。新しい数字として足してください`);
        d.scope = t.value;
      } else if (f === 'skipWhen'){ if (t.value) d.skipWhen = t.value; else delete d.skipWhen; }
      else d[f] = t.value;
      save(); render();
      return;
    }
    if (t.dataset.qth != null){
      const n = qParse(t.value, false), ph = t.dataset.qth, k = t.dataset.qind, side = t.dataset.qside;
      // 工程の名前と id はそのまま入れ物の名前になるので、Object の仕組みの名前は入れ物にしない
      if (FORBIDDEN_KEYS.has(ph) || FORBIDDEN_KEYS.has(k) || !['min', 'max'].includes(side)) throw new Error('この名前の工程には基準値を入れられません。工程の名前を変えてください');
      const T = ((state.settings.quality ||= {}).thresholds ||= {});
      const per = Object.hasOwn(T, ph) ? T[ph] : (T[ph] = {});
      const r = Object.hasOwn(per, k) ? per[k] : (per[k] = {});
      if (n == null) delete r[side]; else r[side] = n;
      if (r.min != null && r.max != null && r.min > r.max){ delete r[side]; throw new Error('下限が上限より大きくなっています'); }
      if (!Object.keys(r).length) delete T[ph][k];
      if (!Object.keys(T[ph]).length) delete T[ph];
      save(); render();
      return;
    }
    if (!t.dataset.qm || !ui.open || ui.open.kind) return;
    const {fn} = find(ui.open.item, ui.open.fn);
    const def = qInput(t.dataset.qm);
    if (!fn || !def) return;
    qStore(fn, ui.open.ph, def.id, qParse(t.value, def.int));
    save(); render();
  } catch (err) {
    toast(err.message); render();
  }
});
