'use strict';
// A picker with fuzzy search, for choosing one value from a list that can grow long (tags).
// The trigger is a button that looks like a select; it opens a box with a search field and the
// matching choices. Typing narrows the list by fuzzy match (the letters in order, not
// necessarily next to each other), best match first. ↑↓ move, Enter picks, Esc closes.

// 曖昧一致：query の文字が順番どおりに含まれていれば当たり。続いている・先頭に近い・短いほど上に出す
function fuzzyMatch(text, query){
  const t = text.toLowerCase(), q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return {score:0, hits:[]};
  const hits = [];
  let score = 0, from = 0, prev = -2;
  for (const ch of q){
    const i = t.indexOf(ch, from);
    if (i < 0) return null;
    score += i === prev + 1 ? 8 : 1;          // 続いている文字
    if (i === 0 || /[\s#_\-/・（(]/.test(t[i - 1])) score += 4; // 語の頭
    hits.push(i); prev = i; from = i + 1;
  }
  score -= hits[0] * 0.5 + (t.length - q.length) * 0.1;
  return {score, hits};
}
function fuzzyHighlight(text, hits){
  if (!hits.length) return esc(text);
  const set = new Set(hits);
  return [...text].map((c, i) => set.has(i) ? `<mark>${esc(c)}</mark>` : esc(c)).join('');
}

// choices: [{value, label, count?}]。value が '' の選択肢は「すべて」として先頭に固定する
function pickerTrigger(id, {choices, value, label}){
  const cur = choices.find(c => c.value === value) || choices[0];
  return `<span class="picker" data-picker="${esc(id)}"><button type="button" class="picker-btn" aria-haspopup="listbox" aria-label="${esc(label)}" title="${esc(label)}（文字を打つと絞り込めます）">${esc(cur.label)}${cur.value && cur.count != null ? `<span class="muted">（${cur.count}）</span>` : ''}<span class="picker-caret" aria-hidden="true">▾</span></button></span>`;
}

const PICKERS = {};   // id -> {choices, value, onPick}
function pickerDefine(id, def){ PICKERS[id] = def; }

function pickerClose(){ document.querySelector('.picker-pop')?.remove(); }

function pickerOpen(wrap, initial = ''){
  pickerClose();
  const def = PICKERS[wrap.dataset.picker];
  if (!def) return;
  const pop = document.createElement('div');
  pop.className = 'picker-pop';
  pop.innerHTML = `<input type="search" class="picker-q" role="combobox" aria-expanded="true" aria-autocomplete="list" placeholder="絞り込み（例: ${esc(def.example || 'abc')}）" autocomplete="off"><ul class="picker-list" role="listbox"></ul><div class="picker-foot">↑↓ で選ぶ・Enter で決める・Esc で閉じる</div>`;
  wrap.append(pop);
  const input = pop.querySelector('input'), ul = pop.querySelector('ul');
  let shown = [], active = 0;
  const draw = () => {
    const q = input.value.trim();
    const all = def.choices.filter(c => c.value);
    shown = q
      ? all.map(c => ({c, m:fuzzyMatch(c.label, q)})).filter(x => x.m).sort((a, b) => b.m.score - a.m.score)
      : [{c:def.choices[0], m:{hits:[]}}, ...all.map(c => ({c, m:{hits:[]}}))];
    active = Math.max(0, Math.min(active, shown.length - 1));
    if (!q){ const i = shown.findIndex(x => x.c.value === def.value); if (i >= 0 && input.dataset.moved !== '1') active = i; }
    ul.innerHTML = shown.length ? shown.map((x, i) => `<li role="option" id="pk-${i}" data-i="${i}" class="${i === active ? 'on' : ''}${x.c.value === def.value ? ' cur' : ''}" aria-selected="${i === active}">
      <span>${fuzzyHighlight(x.c.label, x.m.hits)}</span>${x.c.count != null ? `<span class="muted">${x.c.count}</span>` : ''}</li>`).join('')
      : '<li class="picker-none">当てはまるものはありません</li>';
    input.setAttribute('aria-activedescendant', shown.length ? `pk-${active}` : '');
    ul.querySelector('.on')?.scrollIntoView({block:'nearest'});
  };
  const pick = i => { const x = shown[i]; if (!x) return; pickerClose(); def.onPick(x.c.value); };
  input.addEventListener('input', () => { active = 0; input.dataset.moved = '1'; draw(); });
  input.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp'){ e.preventDefault(); input.dataset.moved = '1';
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % Math.max(1, shown.length); draw(); }
    else if (e.key === 'Enter'){ e.preventDefault(); pick(active); }
    else if (e.key === 'Escape'){ e.preventDefault(); e.stopImmediatePropagation(); pickerClose(); wrap.querySelector('.picker-btn')?.focus(); }
    else if (e.key === 'Tab') pickerClose();
  });
  ul.addEventListener('pointerdown', e => e.preventDefault());
  ul.addEventListener('click', e => { const li = e.target.closest('[data-i]'); if (li) pick(+li.dataset.i); });
  input.value = initial;
  draw();
  input.focus();
}

document.addEventListener('click', e => {
  const btn = e.target.closest('.picker-btn');
  if (btn){ e.preventDefault(); const wrap = btn.closest('.picker');
    if (wrap.querySelector('.picker-pop')) pickerClose(); else pickerOpen(wrap); return; }
  if (!e.target.closest('.picker-pop')) pickerClose();
});
// ボタンに選んだまま文字を打つと、その文字で絞り込みを始める
document.addEventListener('keydown', e => {
  const btn = e.target.closest?.('.picker-btn');
  if (!btn || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (e.key.length === 1 || e.key === 'ArrowDown'){ e.preventDefault(); pickerOpen(btn.closest('.picker'), e.key.length === 1 ? e.key : ''); }
});

// 入力欄の下に候補を出す（自由に入力もできる）。打った文字で曖昧一致の絞り込みをし、
// ↑↓ で選んで Enter で入れる。候補を選んでいないときの Enter は、ふだんどおりフォームを送る。
function suggestAttach(input, options){
  if (!input) return;
  const ul = document.createElement('ul');
  ul.className = 'suggest-list'; ul.setAttribute('role', 'listbox'); ul.hidden = true;
  input.after(ul);
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false');
  let shown = [], active = -1;
  const close = () => { ul.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); };
  const draw = () => {
    const q = input.value.trim();
    shown = q ? options.map(o => ({o, m:fuzzyMatch(o, q)})).filter(x => x.m).sort((a, b) => b.m.score - a.m.score)
              : options.map(o => ({o, m:{hits:[]}}));
    // 打った文字が候補とぴったり同じなら、もう出さない
    if (!shown.length || (shown.length === 1 && shown[0].o === q)){ close(); return; }
    ul.innerHTML = shown.map((x, i) => `<li role="option" data-i="${i}" class="${i === active ? 'on' : ''}" aria-selected="${i === active}">${fuzzyHighlight(x.o, x.m.hits)}</li>`).join('');
    ul.hidden = false; input.setAttribute('aria-expanded', 'true');
    ul.querySelector('.on')?.scrollIntoView({block:'nearest'});
  };
  const choose = i => { const x = shown[i]; if (!x) return; input.value = x.o; close(); };
  // ダイアログを開いた直後は最初の欄に入るので、入っただけでは出さない（ほかの欄を隠してしまう）。
  // 欄を押したとき・文字を打ったとき・↓ を押したときに出す
  input.addEventListener('click', () => { if (ul.hidden){ active = -1; draw(); } else close(); });
  input.addEventListener('input', () => { active = -1; draw(); });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp'){
      e.preventDefault();
      if (ul.hidden){ draw(); if (ul.hidden) return; }
      const n = shown.length;
      active = active < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      draw();
    } else if (e.key === 'Enter' && !ul.hidden && active >= 0){
      e.preventDefault(); e.stopPropagation(); choose(active);
    } else if (e.key === 'Escape' && !ul.hidden){
      // ダイアログは閉じずに、候補だけを閉じる
      e.preventDefault(); e.stopPropagation(); close();
    } else if (e.key === 'Tab') close();
  });
  ul.addEventListener('pointerdown', e => e.preventDefault());
  ul.addEventListener('click', e => { const li = e.target.closest('[data-i]'); if (li){ e.preventDefault(); choose(+li.dataset.i); } });
}
