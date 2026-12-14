'use strict';
// Days off: the weekdays the team never works (Saturday and Sunday unless changed) plus single
// dates set by hand or by a request (company holidays, public holidays, year-end break).
// They are used to count the working days left before a release and to shade the calendar.
// Stale days stay calendar days, so the status rules and the status file keep their meaning.

const HOLIDAY_MAX = 2000;            // 個別の休日として持てる日数
const HOLIDAY_NAME_MAX = 100;
const WEEK_LABELS = ['日','月','火','水','木','金','土'];

// 休みの曜日（0=日 … 6=土）。未設定なら土日
const offDays = (s = state.settings) => Array.isArray(s?.offDays) ? s.offDays : [0, 6];
const holidayMap = (s = state.settings) => isObj(s?.holidays) ? s.holidays : {};
const isHolidayDate = (k, s = state.settings) => Object.hasOwn(holidayMap(s), k);
const holidayName = (k, s = state.settings) => isHolidayDate(k, s) ? String(holidayMap(s)[k] || '') : '';
function isOffDay(k, s = state.settings){
  const d = parse(k);
  return !!d && (offDays(s).includes(d.getDay()) || isHolidayDate(k, s));
}
// 休みを1日でも決めていれば、残りは営業日で数える
const usesWorkdays = (s = state.settings) => offDays(s).length > 0 || Object.keys(holidayMap(s)).length > 0;

// 今日の翌日から k まで（k を含む）の営業日の数。k が今日以前なら 0
function workdaysUntil(k, s = state.settings){
  const end = parse(k);
  if (!end) return 0;
  let n = 0;
  for (let d = tlAdd(today(), 1), i = 0; d <= end && i < 3700; d = tlAdd(d, 1), i++) if (!isOffDay(fmt(d), s)) n++;
  return n;
}

function holidayValid(s){
  if (s.offDays != null && !(Array.isArray(s.offDays) && s.offDays.length < 7 && new Set(s.offDays).size === s.offDays.length
    && s.offDays.every(n => Number.isInteger(n) && n >= 0 && n <= 6))) return false;
  if (s.holidays != null){
    if (!isObj(s.holidays)) return false;
    const e = Object.entries(s.holidays);
    if (e.length > HOLIDAY_MAX || e.some(([k, v]) => !DATE_RE.test(k) || !parse(k) || fmt(parse(k)) !== k || typeof v !== 'string' || v.length > HOLIDAY_NAME_MAX)) return false;
  }
  return true;
}

// ---- 休日の画面 ----
// 年に何十日もあり毎年増えるので、設定の中ではなく専用の窓で、1年分のカレンダーを押して決める。
// 変更はすぐ反映し、Ctrl+Z で戻せる（設定の窓から開いたときは、設定のキャンセルでも戻る）
const HOL = {year:0, from:'', to:'', name:''};
const holDialog = () => {
  let d = $('#holDlg');
  if (!d){
    d = document.createElement('dialog');
    d.id = 'holDlg'; d.className = 'settings-dlg hol-dlg'; d.setAttribute('aria-labelledby', 'holTitle');
    document.body.append(d);
    d.addEventListener('close', () => { syncNow(); render(); });
  }
  return d;
};
const holYearDays = y => Object.entries(holidayMap()).filter(([k]) => k.startsWith(y + '-')).sort(([a], [b]) => a.localeCompare(b));

// 設定の窓に出す要約と、休日の窓を開くボタン
function holidaySettingsSection(){
  const off = offDays(), years = new Map();
  for (const k of Object.keys(holidayMap())) years.set(k.slice(0, 4), (years.get(k.slice(0, 4)) || 0) + 1);
  const thisYear = +fmt(today()).slice(0, 4);
  const ys = [...years].filter(([y]) => +y >= thisYear - 1).sort(([a], [b]) => a.localeCompare(b));
  return `<div><h3>休日</h3>
    <p class="note">リリースまでの残りを営業日で数え、カレンダーで休みの日を薄く塗ります。滞留の日数は、これまでどおり休みも含めて数えます。</p>
    <p class="hol-sum">毎週の休み：${off.length ? [1,2,3,4,5,6,0].filter(n => off.includes(n)).map(n => WEEK_LABELS[n]).join('・') : 'なし'}
      ／ 個別の休日：${ys.length ? ys.map(([y, n]) => `${y}年 ${n}日`).join('・') : 'なし'}</p>
    <button data-act="holOpen">休日を編集</button></div>`;
}

function renderHolidays(){
  const d = $('#holDlg');
  if (!d?.open) return;
  const y = HOL.year, off = offDays(), tk = fmt(today()), days = holYearDays(y);
  const body = d.querySelector('.sd-body'), top = body?.scrollTop || 0;
  const month = m => {
    const first = new Date(y, m, 1), lead = (first.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
    let cells = '<i></i>'.repeat(lead);
    for (let i = 1; i <= n; i++){
      const k = `${y}-${pad(m + 1)}-${pad(i)}`, hol = isHolidayDate(k), wk = off.includes(new Date(y, m, i).getDay());
      cells += `<button type="button" class="hol-cell${hol ? ' on' : ''}${wk ? ' wk' : ''}${k === tk ? ' today' : ''}" data-hol-day="${k}" title="${esc(hol ? `${k} ${holidayName(k) || '休日'}（押すと外す）` : wk ? `${k} 毎週の休み` : `${k}（押すと休日にする）`)}">${i}</button>`;
    }
    return `<div class="hol-month"><div class="hol-mname">${m + 1}月</div><div class="hol-grid">${['月','火','水','木','金','土','日'].map((w, i) => `<b class="${off.includes((i + 1) % 7) ? 'wk' : ''}">${w}</b>`).join('')}${cells}</div></div>`;
  };
  d.innerHTML = `<div class="sd-head"><h2 id="holTitle">休日</h2>
      <span class="cal-nav"><button type="button" data-act="holYear" data-dir="-1" title="前の年">‹</button><b class="hol-y">${y}年</b><button type="button" data-act="holYear" data-dir="1" title="次の年">›</button></span>
      <button type="button" class="sd-x" data-act="holClose" title="閉じる" aria-label="閉じる">✕</button></div>
    <div class="sd-body"><div class="hol-wrap">
      <div class="hol-side">
        <div class="hol-week"><span class="lbl">毎週の休み</span>${[1,2,3,4,5,6,0].map(n => `<label><input type="checkbox" data-offday="${n}" ${off.includes(n) ? 'checked' : ''}> ${WEEK_LABELS[n]}</label>`).join('')}</div>
        <div class="hol-add"><span class="lbl">期間でまとめて足す</span>
          <div class="hol-range"><input type="date" id="holFrom" value="${esc(HOL.from)}" aria-label="始め"><span>〜</span><input type="date" id="holTo" value="${esc(HOL.to)}" aria-label="終わり（任意）"></div>
          <div class="hol-range"><input type="text" id="holName" value="${esc(HOL.name)}" placeholder="名前（任意） 例: 年末年始" maxlength="${HOLIDAY_NAME_MAX}"><button class="primary" data-act="holAdd">＋ 追加</button></div>
          <p class="note">カレンダーの日を押しても、1日ずつ休日にできます（名前は上の欄の内容）。</p></div>
        <div class="hol-list"><span class="lbl">${y}年の休日（${days.length}日）</span>
          ${days.length ? days.map(([k, v]) => `<div class="hol-row${k < tk ? ' past' : ''}"><span class="hol-date">${k.slice(5).replace('-', '/')}（${WEEK_LABELS[parse(k).getDay()]}）</span>
            <input type="text" data-hol-name="${k}" value="${esc(v)}" placeholder="名前" maxlength="${HOLIDAY_NAME_MAX}" aria-label="${k} の名前"><button class="linkbtn" data-act="holDel" data-date="${k}" title="この休日を外す">✕</button></div>`).join('')
            : '<p class="muted">この年の個別の休日はありません。</p>'}
          ${days.length ? `<button class="linkbtn danger" data-act="holDelYear" data-year="${y}">${y}年の休日をすべて外す</button>` : ''}</div>
        <div class="hol-io"><span class="lbl">ファイルでやりとり（CSV：日付,名前）</span>
          <button data-act="holExport" title="すべての年の休日を CSV で保存する">書き出す</button>
          <button data-act="holImport" title="CSV の休日を足す（同じ日は名前を上書き。今ある休日は消さない）">読み込む</button>
          <input type="file" id="holFile" accept=".csv,text/csv,.txt" hidden></div>
        <p class="note">祝日や会社の休みは、AIエージェントなどのほかのプログラムからまとめて入れることもできます。やり方は説明のファイル（${esc(HANDOFF.guidePath || '〜.guide.md')}）にあります。</p>
      </div>
      <div class="hol-year">${Array.from({length:12}, (_, m) => month(m)).join('')}</div>
    </div></div>
    <div class="sd-foot"><span class="note"></span><button type="button" class="primary" data-act="holClose">閉じる</button></div>`;
  const nb = d.querySelector('.sd-body'); if (nb) nb.scrollTop = top;
}

function holSet(h, label){
  undoPoint(label, {quiet: true});
  state.settings.holidays = h;
  save();
}

// ---- CSV での書き出しと読み込み（1行に「日付,名前」。Excel で直して読み込める） ----
function holidayCsvText(){
  // = + - @ で始まる名前は、Excel で式として動かないよう先頭に ' を付ける
  const q = v => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const lines = Object.entries(holidayMap()).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k},${q(v)}`);
  return '\ufeff' + ['日付,名前', ...lines].join('\r\n') + '\r\n';
}
// 引用符つきの CSV を行と列に分ける
function holidayCsvRows(text){
  const rows = [];
  let row = [], cell = '', quoted = false;
  text = String(text).replace(/^\ufeff/, '');
  for (let i = 0; i < text.length; i++){
    const ch = text[i];
    if (quoted){
      if (ch === '"' && text[i + 1] === '"'){ cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === ',' || ch === '\t'){ row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r'){ if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length){ row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
// 読み込んだ行を、休日の一覧と、読めなかった行に分ける（日付は 2027-01-01 も 2027/1/1 も受ける）
function holidayCsvParse(text){
  const ok = {}, bad = [];
  holidayCsvRows(text).forEach((cols, i) => {
    const raw = (cols[0] || '').trim();
    if (i === 0 && !/\d/.test(raw)) return;                       // 見出しの行
    const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(raw);
    const k = m ? `${m[1]}-${pad(m[2])}-${pad(m[3])}` : '';
    if (!m || !parse(k) || fmt(parse(k)) !== k){ bad.push(i + 1); return; }
    let name = (cols[1] || '').trim();
    if (/^'[=+\-@]/.test(name)) name = name.slice(1);
    ok[k] = name.slice(0, HOLIDAY_NAME_MAX);
  });
  return {ok, bad};
}
async function holidayImportText(text){
  const {ok, bad} = holidayCsvParse(text), cur = holidayMap();
  const keys = Object.keys(ok);
  if (!keys.length){ notify(`休日として読める行がありませんでした。1行に「日付,名前」（例：2027-01-01,元日）で書いてください。${bad.length ? `\n読めなかった行：${bad.slice(0, 10).join('、')}${bad.length > 10 ? ' ほか' : ''}` : ''}`); return; }
  const added = keys.filter(k => !Object.hasOwn(cur, k)).length, renamed = keys.filter(k => Object.hasOwn(cur, k) && cur[k] !== ok[k]).length;
  if (Object.keys({...cur, ...ok}).length > HOLIDAY_MAX){ notify(`休日は${HOLIDAY_MAX}日までです。`); return; }
  if (!added && !renamed){ toast('読み込んだ休日は、すべて登録済みでした'); return; }
  const years = [...new Set(keys.map(k => k.slice(0, 4)))].sort();
  const msg = `${years.join('・')}年の休日を読み込みます。\n新しく足す：${added}日　名前を変える：${renamed}日${bad.length ? `\n読めなかった行（足しません）：${bad.slice(0, 10).join('、')}${bad.length > 10 ? ' ほか' : ''}` : ''}\n今ある休日は消しません。よろしいですか？（Ctrl+Z で戻せます）`;
  if (!(await askConfirm(msg, {ok:'読み込む'}))) return;
  holSet({...holidayMap(), ...ok}, '休日の読み込み');
  HOL.year = +years[0];
  render();
  toast(`休日を読み込みました（足した ${added}日・名前を変えた ${renamed}日）`);
}

const holidayActions = {
  holExport: () => {
    if (!Object.keys(holidayMap()).length){ toast('書き出す休日がありません'); return false; }
    download(`休日_${fmt(today())}.csv`, holidayCsvText(), 'text/csv');
    return false;
  },
  holImport: () => { $('#holFile')?.click(); return false; },
  holOpen: () => {
    HOL.year = +fmt(today()).slice(0, 4);
    holDialog().showModal();
    renderHolidays();
  },
  holClose: () => { $('#holDlg')?.close(); return false; },
  holYear: el => { HOL.year += +el.dataset.dir; },
  holAdd: () => {
    const from = $('#holFrom')?.value || '', to = $('#holTo')?.value || '', name = ($('#holName')?.value || '').trim().slice(0, HOLIDAY_NAME_MAX);
    HOL.from = from; HOL.to = to; HOL.name = name;
    if (!DATE_RE.test(from)){ toast('期間の始めの日付を入れてください'); return false; }
    const end = DATE_RE.test(to) ? to : from;
    if (end < from){ toast('期間の終わりが始めより前です'); return false; }
    const days = [];
    for (let d = parse(from); fmt(d) <= end && days.length <= 366; d = tlAdd(d, 1)) days.push(fmt(d));
    if (days.length > 366){ toast('一度に足せるのは1年分までです'); return false; }
    const h = {...holidayMap()};
    for (const k of days) h[k] = name;
    if (Object.keys(h).length > HOLIDAY_MAX){ toast(`休日は${HOLIDAY_MAX}日までです`); return false; }
    holSet(h, '休日の追加');
    HOL.from = HOL.to = '';
    HOL.year = +from.slice(0, 4);
  },
  holDel: el => {
    const h = {...holidayMap()}; delete h[el.dataset.date];
    holSet(h, '休日を外す');
  },
  holDelYear: async el => {
    const y = el.dataset.year, n = holYearDays(y).length;
    if (!(await askConfirm(`${y}年の休日 ${n}日をすべて外します。よろしいですか？`, {ok:'外す', danger:true}))) return;
    holSet(Object.fromEntries(Object.entries(holidayMap()).filter(([k]) => !k.startsWith(y + '-'))), `${y}年の休日を外す`);
    render();
  },
};

document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-hol-day]');
  if (!b) return;
  const k = b.dataset.holDay, h = {...holidayMap()};
  if (Object.hasOwn(h, k)) delete h[k];
  else {
    if (Object.keys(h).length >= HOLIDAY_MAX){ toast(`休日は${HOLIDAY_MAX}日までです`); return; }
    h[k] = ($('#holName')?.value || '').trim().slice(0, HOLIDAY_NAME_MAX);
  }
  HOL.name = $('#holName')?.value || HOL.name;
  holSet(h, Object.hasOwn(holidayMap(), k) ? '休日を外す' : '休日の追加');
  render();
});

document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'holFile'){
    const f = t.files?.[0]; t.value = '';
    if (!f) return;
    if (f.size > 1024 * 1024){ notify('ファイルが大きすぎます（1MBまで）。'); return; }
    holidayImportText(await f.text());
    return;
  }
  if (t.matches?.('[data-offday]')){
    const set = new Set(offDays()), n = +t.dataset.offday;
    if (t.checked) set.add(n); else set.delete(n);
    if (set.size >= 7){ t.checked = false; toast('すべての曜日を休みにはできません'); return; }
    undoPoint('毎週の休みの変更', {quiet: true});
    state.settings.offDays = [...set].sort((a, b) => a - b);
    save(); render();
  } else if (t.matches?.('[data-hol-name]')){
    const k = t.dataset.holName, h = {...holidayMap()};
    if (!Object.hasOwn(h, k)) return;
    h[k] = t.value.trim().slice(0, HOLIDAY_NAME_MAX);
    holSet(h, '休日の名前の変更'); render();
  }
});
