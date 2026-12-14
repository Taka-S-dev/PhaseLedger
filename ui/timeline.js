'use strict';
// The schedule view: a Gantt-like timeline of every row (function × process). It shows when each
// row's steps were actually done and when its review is planned, on one horizontal time axis with
// a line for today, so the whole plan can be seen at a glance.
//
// The data holds dates, not planned spans: the bar runs from the first step to the last one (or to
// today while the row is still in progress), each step is a dot on it, and the planned review date
// is a diamond. A function's planned release date is a flag on the function's first row.
// Filters and the item selector of the other views apply here too.

// level: row は機能×工程を1行ずつ、fn は機能を1行にまとめて工程ごとの帯を並べる（全体を見渡す用）
// mode: gantt は横の時間軸、calendar は月のカレンダー。month はカレンダーで見ている月（YYYY-MM）
const timeline = {range:'8', onlyDated:true, level:'row', mode:'gantt', month:'', showDone:false};
const tlModeSwitch = () => `<span class="tl-ranges tl-mode" role="group" aria-label="見せ方"><button type="button" data-tl-mode="gantt" class="${timeline.mode === 'gantt' ? 'on' : ''}">横の時間軸</button><button type="button" data-tl-mode="calendar" class="${timeline.mode === 'calendar' ? 'on' : ''}">カレンダー</button><button type="button" data-tl-mode="release" class="${timeline.mode === 'release' ? 'on' : ''}" title="機能をリリース予定日の近い順に並べる">リリース順</button></span>`;
const TL_RANGES = [['4','前後4週'], ['8','前後8週'], ['13','前後3か月'], ['all','全期間']];
const TL_COLOR = {done:'done', wip:'wip', todo:'todo', stale:'stale', overdue:'over', gap:'gap', na:'na'};

const tlMonday = d => { const x = new Date(d); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; };
const tlAdd = (d, days) => { const x = new Date(d); x.setDate(x.getDate() + days); return x; };

// 行の日付：実施した手順（同じ手順の何回目かも含む）と、レビュー予定日
function tlEvents(r){
  const ev = [];
  for (const s of STEPS){
    if (stepSkipped(r.c, s.k)) continue;
    stepDates(r.c, s.k).forEach((d, i, all) => ev.push({k:s.k, label:s.l, short:s.s, date:d, round:all.length > 1 ? i + 1 : 0}));
  }
  ev.sort((a, b) => a.date.localeCompare(b.date));
  return {steps:ev, due:!r.c.na && !stepSkipped(r.c, 'review') ? r.c.due || '' : '', rel:r.fn.release || ''};
}

function tlRange(list){
  const t = today();
  if (timeline.range !== 'all'){
    const w = +timeline.range;
    return {from:tlMonday(tlAdd(t, -7 * w)), to:tlAdd(tlMonday(tlAdd(t, 7 * w)), 7)};
  }
  const all = list.flatMap(x => [...x.ev.steps.map(e => e.date), x.ev.due, x.ev.rel].filter(Boolean)).sort();
  const lo = all.length ? parse(all[0]) : tlAdd(t, -28), hi = all.length ? parse(all.at(-1)) : tlAdd(t, 28);
  return {from:tlMonday(lo < t ? lo : t), to:tlAdd(tlMonday(hi > t ? hi : t), 7)};
}

function viewTimeline(){
  if (timeline.mode === 'calendar') return viewCalendar();
  if (timeline.mode === 'release') return viewReleases();
  const R = rows().map(r => ({...r, ev:tlEvents(r)}));
  const dated = R.filter(x => x.ev.steps.length || x.ev.due || x.ev.rel);
  const list = timeline.onlyDated ? dated : R;
  const {from, to} = tlRange(list);
  const span = daysBetween(from, to) || 1;
  const x = d => (daysBetween(from, parse(d)) / span) * 100;
  const inRange = d => d >= fmt(from) && d < fmt(to);
  const clamp = v => Math.max(0, Math.min(100, v));
  const t = today(), todayX = x(fmt(t));

  // 目盛り：週の線と、月の名前
  let grid = '', months = '';
  for (let d = new Date(from); d < to; d = tlAdd(d, 7)){
    const p = x(fmt(d));
    grid += `<i class="tl-week" style="left:${p}%"></i>`;
    months += `<span class="tl-tick" style="left:${p}%">${d.getMonth() + 1}/${d.getDate()}</span>`;
  }
  // 休みの日を薄く塗る。期間が長いと細かすぎて見えないので、半年までにする
  let off = '';
  if (span <= 190) for (let d = new Date(from); d < to; d = tlAdd(d, 1)){
    const k = fmt(d);
    if (isOffDay(k)) off += `<i class="tl-off" style="left:${x(k)}%;width:${100 / span}%"${isHolidayDate(k) ? ` title="${esc(`休日 ${k}${holidayName(k) ? ' ' + holidayName(k) : ''}`)}"` : ''}></i>`;
  }
  const rules = `${off}${grid}${todayX >= 0 && todayX <= 100 ? `<i class="tl-today" style="left:${todayX}%" title="今日 ${fmt(t)}"></i>` : ''}`;

  const controls = `<div class="tl-controls">
    <span class="tl-ranges" role="group" aria-label="表示する期間">${TL_RANGES.map(([k, l]) => `<button type="button" data-tl-range="${k}" class="${timeline.range === k ? 'on' : ''}" ${timeline.range === k ? 'aria-pressed="true"' : ''}>${l}</button>`).join('')}</span>
    <span class="tl-ranges" role="group" aria-label="行のまとめ方"><button type="button" data-tl-level="row" class="${timeline.level === 'row' ? 'on' : ''}" title="機能×工程を1行ずつ。手順ごとの日付が見える">工程ごと</button><button type="button" data-tl-level="fn" class="${timeline.level === 'fn' ? 'on' : ''}" title="機能を1行にまとめ、工程の帯を横に並べる。全体を見渡す用">機能ごと</button></span>
    <label class="tl-only"><input type="checkbox" data-tl-only ${timeline.onlyDated ? 'checked' : ''}> 日付のある行だけ${R.length - dated.length ? `<span class="muted">（日付のない ${R.length - dated.length} 行を隠す）</span>` : ''}</label></div>`;
  const legend = `<div class="tl-legend"><span><i class="tl-bar-sample"></i>最初の手順から最後の手順まで（進行中は今日まで）</span><span><i class="tl-dot-sample"></i>手順を行った日</span><span><i class="tl-due-sample"></i>レビュー予定日</span><span><i class="tl-rel-sample"></i>リリース予定日（過ぎて未完了は赤）</span><span><i class="tl-today-sample"></i>今日</span></div>`;

  if (!list.length) return `<section class="panel timeline"><div class="tl-head"><h2>日程</h2>${tlModeSwitch()}${controls}</div><div class="empty">表示する行がありません。手順の日付・レビュー予定日・機能のリリース予定日を入れると、ここに並びます。</div></section>`;

  // 1行に描く中身：工程ごとの帯（実施の範囲）、手順の点、レビュー予定日
  const marksFor = (r, dots) => {
    const {steps, due} = r.ev;
    let m = '';
    if (steps.length){
      const start = steps[0].date, end = r.st.code === 'done' ? steps.at(-1).date : fmt(t) > steps.at(-1).date ? fmt(t) : steps.at(-1).date;
      const a = clamp(x(start)), b = clamp(x(end));
      if (b > 0 && a < 100 && end >= fmt(from) && start < fmt(to))
        m += `<i class="tl-bar${r.st.code === 'done' ? '' : ' open'}" style="left:${a}%;width:${Math.max(0.4, b - a)}%;--sc:var(--${TL_COLOR[r.st.code] || 'todo'})" title="${esc(`${r.ph.name}：${r.st.label}（${start} 〜 ${r.st.code === 'done' ? end : '今日'}）`)}">${dots ? '' : `<span class="tl-bar-label">${esc(r.ph.name)}</span>`}</i>`;
      if (dots) for (const e of steps) if (inRange(e.date))
        m += `<i class="tl-dot" style="left:${x(e.date)}%" title="${esc(e.label)}${e.round ? ` ${e.round}回目` : ''} ${esc(e.date)}">${esc(e.short)}</i>`;
    }
    if (due && inRange(due)){
      const late = r.st.code === 'overdue';
      m += `<i class="tl-due${late ? ' late' : ''}" style="left:${x(due)}%" title="${esc(r.ph.name)} レビュー予定日 ${esc(due)}${late ? '（超過）' : ''}"></i>`;
    }
    return m;
  };
  // 機能のリリース予定日の旗。機能の最初の行（機能ごとの表示ではその行）にだけ立てる
  const relFlag = r => {
    const rs = releaseState(r.it, r.fn);
    if (!rs || !inRange(rs.date)) return '';
    const cls = rs.done ? ' done' : rs.late ? ' late' : '';
    return `<i class="tl-rel${cls}" style="left:${x(rs.date)}%" title="${esc(`${r.fn.name} リリース予定日 ${rs.date}${rs.done ? '（工程はすべて完了）' : rs.late ? '（過ぎて、終わっていない工程あり）' : ''}`)}"></i>`;
  };

  let body = '', prevItem = null, prevFn = null, prevGroup = null;
  if (timeline.level === 'fn'){
    // 機能ごと：同じ機能の工程を1行に重ねる
    const fns = [];
    for (const r of list){ const last = fns.at(-1); if (last && last.fn === r.fn) last.rows.push(r); else fns.push({it:r.it, fn:r.fn, rows:[r]}); }
    for (const f of fns){
      if (f.it !== prevItem){ body += `<div class="tl-row tl-item"><div class="tl-label">${esc(f.it.name)}</div><div class="tl-track">${rules}</div></div>`; prevItem = f.it; prevGroup = null; }
      if (f.fn.group && f.fn.group !== prevGroup){ body += `<div class="tl-row tl-group"><div class="tl-label">${esc(f.fn.group)}</div><div class="tl-track">${rules}</div></div>`; prevGroup = f.fn.group; }
      else if (!f.fn.group) prevGroup = null;
      const r0 = f.rows[0];
      body += `<div class="tl-row fn-start tl-fnrow${f.fn.group ? ' in-group' : ''}"><div class="tl-label"><span class="tl-fn">${esc(f.fn.name)}</span><span class="tl-ph">${f.rows.length}工程</span></div>
        <button type="button" class="tl-track" data-act="open" data-item="${esc(r0.it.id)}" data-fn="${esc(r0.fn.id)}" data-ph="${esc(r0.ph.id)}">${rules}${f.rows.map(r => marksFor(r, false)).join('')}${relFlag(r0)}</button></div>`;
    }
  } else for (const r of list){
    if (r.it !== prevItem){
      body += `<div class="tl-row tl-item"><div class="tl-label">${esc(r.it.name)}</div><div class="tl-track">${rules}</div></div>`;
      prevItem = r.it; prevFn = null; prevGroup = null;
    }
    if (r.fn.group && r.fn.group !== prevGroup){
      body += `<div class="tl-row tl-group"><div class="tl-label">${esc(r.fn.group)}</div><div class="tl-track">${rules}</div></div>`;
      prevGroup = r.fn.group;
    } else if (!r.fn.group) prevGroup = null;
    const first = r.fn !== prevFn; prevFn = r.fn;
    const {steps, due} = r.ev, col = TL_COLOR[r.st.code] || 'todo';
    const marks = marksFor(r, true) + (first ? relFlag(r) : '');
    const outside = [...steps.map(e => e.date), due, first ? r.ev.rel : ''].filter(Boolean).some(d => !inRange(d));
    body += `<div class="tl-row${first ? ' fn-start' : ''}${r.fn.group ? ' in-group' : ''}" style="--sc:var(--${col})">
      <div class="tl-label"><span class="tl-fn">${first ? esc(r.fn.name) : ''}</span><span class="tl-ph">${esc(r.ph.name)}</span></div>
      <button type="button" class="tl-track" data-act="open" data-item="${esc(r.it.id)}" data-fn="${esc(r.fn.id)}" data-ph="${esc(r.ph.id)}" title="${esc(`${r.fn.name} ／ ${r.ph.name}：${r.st.label}${outside ? '（期間の外にも日付があります）' : ''}`)}">${rules}${marks}</button></div>`;
  }
  return `<section class="panel timeline"><div class="tl-head"><h2>日程 <span class="muted">${list.length}行</span></h2>${tlModeSwitch()}${controls}</div>
    <div class="tl-scroll"><div class="tl-grid">
      <div class="tl-row tl-axis"><div class="tl-label"><span class="muted">${fmt(from).replace(/-/g, '/')} 〜 ${fmt(tlAdd(to, -1)).replace(/-/g, '/')}</span></div><div class="tl-track">${months}</div></div>
      ${body}
    </div></div>${legend}</section>`;
}

// ---- リリース順：機能をリリース予定日の近い順に並べ、残りの営業日と、終わっていない工程を出す ----
// 工程マップの機能の並びは手で決めた順なので崩さず、ここで開発アイテムをまたいで並べる
function viewReleases(){
  const seen = new Set(), fns = [];
  for (const r of rows()) if (!seen.has(r.fn)){ seen.add(r.fn); fns.push({it:r.it, fn:r.fn}); }
  const list = fns.map(({it, fn}) => {
    const phs = it.phases.map(ph => ({ph, st:status(getCell(fn, ph.id))})).filter(x => x.st.code !== 'na');
    const done = phs.filter(x => x.st.code === 'done').length;
    return {it, fn, rs:releaseState(it, fn), phs, done, total:phs.length, complete:phs.length > 0 && done === phs.length};
  });
  const hidden = timeline.showDone ? 0 : list.filter(x => x.complete).length;
  const shown = list.filter(x => timeline.showDone || !x.complete);
  const dated = shown.filter(x => x.rs).sort((a, b) => a.rs.date.localeCompare(b.rs.date) || a.it.name.localeCompare(b.it.name, 'ja'));
  const undated = shown.filter(x => !x.rs);
  const wd = k => WEEK_LABELS[parse(k).getDay()];
  const ty = fmt(today()).slice(0, 4);
  const open = (it, fn, ph) => `data-act="open" data-item="${esc(it.id)}" data-fn="${esc(fn.id)}" data-ph="${esc(ph.id)}"`;
  const line = x => {
    const {it, fn, rs} = x;
    const cls = !rs ? '' : rs.done ? 'done' : rs.late ? 'late' : rs.soon ? 'soon' : '';
    const left = !rs ? '' : rs.done ? '' : rs.late ? `${-rs.left}日超過` : rs.left === 0 ? '今日' : rs.byWork ? `あと${rs.work}営業日` : `あと${rs.left}日`;
    const rest = x.phs.filter(p => p.st.code !== 'done'), next = rest[0];
    // 工程ごとに1つずつの区切り。色は状態（完了は塗りつぶし）。押すとその工程の詳細が開く
    const seg = x.phs.map(p => `<button type="button" class="rl-seg-${p.st.code}" style="--sc:var(--${TL_COLOR[p.st.code] || 'todo'})" ${open(it, fn, p.ph)} title="${esc(`${p.ph.name}：${p.st.label}`)}"></button>`).join('');
    const date = rs ? `<span class="rl-md">${+rs.date.slice(5, 7)}/${+rs.date.slice(8)}</span><span class="rl-wd">（${wd(rs.date)}）</span>${rs.date.slice(0, 4) !== ty ? `<span class="rl-y">${rs.date.slice(0, 4)}</span>` : ''}` : '<span class="muted">—</span>';
    return `<tr class="${cls ? 'rl-' + cls : ''}">
      <td class="rl-date">${date}</td>
      <td class="rl-left">${left ? `<span class="rel-mark ${cls}"><b>${left}</b></span>` : rs?.done ? '<span class="muted">✓ 工程完了</span>' : ''}</td>
      <td class="rl-fn"><button type="button" class="rl-name" ${open(it, fn, next?.ph || it.phases[0] || {id:''})}>${esc(fn.name)}</button><span class="rl-where">${esc(it.name)}${fn.group ? ` › ${esc(fn.group)}` : ''}</span></td>
      <td class="rl-prog"><div class="rl-seg">${seg || '<i class="muted">工程なし</i>'}</div><span class="rl-count">${x.done}/${x.total}</span></td>
      <td class="rl-next">${next ? `<button type="button" class="rl-ph" style="--sc:var(--${TL_COLOR[next.st.code] || 'todo'})" ${open(it, fn, next.ph)}><span class="muted">次</span> ${esc(next.ph.name)} <small>${esc(next.st.label)}</small></button>${rest.length > 1 ? `<span class="rl-more">ほか${rest.length - 1}工程</span>` : ''}` : '<span class="muted">すべて完了</span>'}</td></tr>`;
  };
  // 月ごとに見出しを立てる
  let rowsHtml = '', month = '';
  for (const x of dated){
    const m = x.rs.date.slice(0, 7);
    if (m !== month){ month = m; rowsHtml += `<tr class="rl-sep"><th colspan="5">${+m.slice(0, 4)}年${+m.slice(5)}月</th></tr>`; }
    rowsHtml += line(x);
  }
  if (undated.length) rowsHtml += `<tr class="rl-sep"><th colspan="5">リリース予定日なし<span class="muted">（${undated.length}件）</span></th></tr>${undated.map(line).join('')}`;
  const head = `<thead><tr><th>リリース予定日</th><th>残り</th><th>機能</th><th>工程の進み具合</th><th>次に終わらせる工程</th></tr></thead>`;
  const controls = `<div class="tl-controls"><label class="tl-only"><input type="checkbox" data-rl-done ${timeline.showDone ? 'checked' : ''}> 工程がすべて完了した機能も出す${hidden ? `<span class="muted">（${hidden}件を隠す）</span>` : ''}</label></div>`;
  const body = rowsHtml ? `<div class="tablewrap"><table class="rl-table">${head}<tbody>${rowsHtml}</tbody></table></div>` : `<div class="empty">表示する機能がありません。</div>`;
  return `<section class="panel timeline releases"><div class="tl-head"><h2>リリース順 <span class="muted">${dated.length}件</span></h2>${tlModeSwitch()}${controls}</div>${body}
    <div class="tl-legend"><span><i class="rl-key" style="--sc:var(--done)"></i>完了</span><span><i class="rl-key" style="--sc:var(--wip)"></i>進行中</span><span><i class="rl-key" style="--sc:var(--stale)"></i>滞留</span><span><i class="rl-key" style="--sc:var(--over)"></i>期限超過・抜け</span><span><i class="rl-key" style="--sc:var(--todo)"></i>未着手</span><span>残りは今日を除いた営業日。札は 青＝10営業日以内、赤＝過ぎて未完了。</span></div></section>`;
}

// ---- カレンダー：月ごとに、手順を行った日とレビュー予定日を日の枠に並べる ----
const CAL_MAX = 4;
const tlOrder = e => ({rel:0, step:1, due:2})[e.kind];   // 日の枠の中の並び：リリース、手順、レビュー予定   // 1日の枠に出す件数。超えた分は「ほか N 件」を押すと全部出る
function viewCalendar(){
  const t = today(), tk = fmt(t);
  if (!/^\d{4}-\d{2}$/.test(timeline.month)) timeline.month = tk.slice(0, 7);
  const [y, m] = timeline.month.split('-').map(Number);
  const first = new Date(y, m - 1, 1), start = tlMonday(first);
  const last = new Date(y, m, 0), end = tlAdd(tlMonday(last), 7);
  // 日付ごとの出来事
  const byDay = new Map(), add = (d, e) => { if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(e); };
  // 同じ行の手順が同じ日に重なったら（議事録・回覧・検認を同じ日に、など）1つにまとめて印を並べる
  const stepAt = new Map();
  let monthCount = 0;
  const relSeen = new Set();
  for (const r of rows()){
    const ev = tlEvents(r), col = TL_COLOR[r.st.code] || 'todo';
    const where = `${r.fn.group ? r.fn.group + ' › ' : ''}${r.fn.name} ／ ${r.ph.name}`;
    for (const e of ev.steps){
      const text = `${e.label}${e.round ? `（${e.round}回目）` : ''}`, key = `${e.date}|${r.it.id}|${r.fn.id}|${r.ph.id}`;
      if (stepAt.has(key)){ const x = stepAt.get(key); x.texts.push(text); x.shorts.push(e.short); x.n++; continue; }
      const x = {kind:'step', r, col, where, texts:[text], shorts:[e.short], n:1};
      stepAt.set(key, x); add(e.date, x);
    }
    if (ev.due) add(ev.due, {kind:'due', r, col, where, text:'レビュー予定', late:r.st.code === 'overdue'});
    // リリース予定日は機能に1つなので、機能の最初の行で1回だけ出す
    if (ev.rel && !relSeen.has(r.fn)){
      relSeen.add(r.fn);
      const rs = releaseState(r.it, r.fn);
      add(ev.rel, {kind:'rel', r, col:rs.late ? 'over' : 'accent', where:`${r.fn.group ? r.fn.group + ' › ' : ''}${r.fn.name}`, text:'リリース予定', late:rs.late, done:rs.done});
    }
  }
  for (const [d, list] of byDay) if (d.startsWith(timeline.month)) monthCount += list.reduce((n, e) => n + (e.n || 1), 0);
  const head = ['月','火','水','木','金','土','日'].map((w, i) => `<div class="cal-wd${offDays().includes((i + 1) % 7) ? ' we' : ''}">${w}</div>`).join('');
  let cells = '';
  for (let d = new Date(start); d < end; d = tlAdd(d, 1)){
    const k = fmt(d), list = (byDay.get(k) || []).sort((a, b) => tlOrder(a) - tlOrder(b));
    const open = timeline.dayOpen === k, shown = open ? list : list.slice(0, CAL_MAX);
    const ev = shown.map(e => `<button type="button" class="cal-ev ${e.kind}${e.late ? ' late' : ''}" style="--sc:var(--${e.col})" data-act="open" data-item="${esc(e.r.it.id)}" data-fn="${esc(e.r.fn.id)}" data-ph="${esc(e.r.ph.id)}" title="${esc(`${e.texts ? e.texts.join('・') : e.text}：${e.r.it.name} ／ ${e.where}${e.kind === 'rel' ? (e.late ? '（過ぎて、終わっていない工程あり）' : e.done ? '（工程はすべて完了）' : '') : `（${e.r.st.label}）`}`)}">
        ${e.kind === 'due' ? '<i class="cal-due"></i>' : e.kind === 'rel' ? '<i class="cal-rel"></i>' : `<em class="cal-stamps">${e.shorts.map(x => `<i class="cal-stamp">${esc(x)}</i>`).join('')}</em>`}${e.kind === 'rel'
          ? `<span><b>リリース</b> ${esc(e.r.fn.name)}${e.late ? '<small>未完了</small>' : e.done ? '<small>工程完了</small>' : ''}</span>`
          : `<span>${esc(e.r.fn.name)}<small>${esc(e.r.ph.name)}</small></span>`}</button>`).join('');
    const more = list.length > CAL_MAX ? `<button type="button" class="linkbtn cal-more" data-cal-day="${k}">${open ? '閉じる' : `ほか ${list.length - CAL_MAX} 件`}</button>` : '';
    cells += `<div class="cal-day${k.startsWith(timeline.month) ? '' : ' other'}${k === tk ? ' today' : ''}${isOffDay(k) ? ' we' : ''}${isHolidayDate(k) ? ' hol' : ''}">
      <div class="cal-date">${d.getDate() === 1 || d.getTime() === start.getTime() ? `${d.getMonth() + 1}/` : ''}${d.getDate()}${k === tk ? '<span class="cal-today">今日</span>' : ''}${isHolidayDate(k) ? `<span class="cal-hol" title="休日">${esc(holidayName(k) || '休日')}</span>` : ''}</div>${ev}${more}</div>`;
  }
  const nav = `<button type="button" class="cal-holbtn" data-act="holOpen" title="休日を決める（毎週の休みと個別の休日）">休日</button><span class="cal-nav"><button type="button" data-cal-move="-1" title="前の月">‹</button><button type="button" data-cal-move="0" title="今月に戻る">今月</button><button type="button" data-cal-move="1" title="次の月">›</button></span>`;
  return `<section class="panel timeline calendar"><div class="tl-head"><h2>${y}年${m}月 <span class="muted">${monthCount}件</span></h2>${tlModeSwitch()}${nav}</div>
    <div class="cal-grid">${head}${cells}</div>
    <div class="tl-legend"><span><i class="cal-stamp cal-sample">レ</i>手順を行った日（色は状態）</span><span><i class="cal-due"></i>レビュー予定日</span><span><i class="cal-due late"></i>予定日を過ぎて未実施</span><span><i class="cal-rel"></i>機能のリリース予定日</span></div></section>`;
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-tl-range],[data-tl-level],[data-tl-mode],[data-cal-move],[data-cal-day]');
  if (!b) return;
  if (b.dataset.tlRange) timeline.range = b.dataset.tlRange;
  else if (b.dataset.tlLevel) timeline.level = b.dataset.tlLevel;
  else if (b.dataset.tlMode) timeline.mode = b.dataset.tlMode;
  else if (b.dataset.calDay) timeline.dayOpen = timeline.dayOpen === b.dataset.calDay ? '' : b.dataset.calDay;
  else {
    const n = +b.dataset.calMove;
    if (!n) timeline.month = fmt(today()).slice(0, 7);
    else { const [y, m] = timeline.month.split('-').map(Number), d = new Date(y, m - 1 + n, 1); timeline.month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
    timeline.dayOpen = '';
  }
  render();
});
document.addEventListener('change', e => {
  if (e.target.matches('[data-rl-done]')){ timeline.showDone = e.target.checked; render(); return; }
  if (!e.target.matches('[data-tl-only]')) return;
  timeline.onlyDated = e.target.checked; render();
});
