'use strict';
// Confirmations and messages drawn in the page. The desktop app's dialog plugin replaces
// window.confirm and window.alert with versions that return before the person answers, so
// `if (!confirm(...)) return` would delete without waiting. These wait for the answer.

function askDialog(message, buttons){
  return new Promise(resolve => {
    let d = document.getElementById('askDlg');
    if (!d){ d = document.createElement('dialog'); d.id = 'askDlg'; d.className = 'ask'; document.body.append(d); }
    d.innerHTML = `<form method="dialog"><p class="ask-msg"></p><div class="dbtn">${buttons.map(b =>
      `<button value="${b.value}" class="${b.cls || ''}">${esc(b.label)}</button>`).join('')}</div></form>`;
    d.querySelector('.ask-msg').textContent = message;
    d.returnValue = '';
    d.onclose = () => resolve(d.returnValue);
    d.showModal();
    // 消すかどうかを聞くときは、うっかり Enter で消さないよう、キャンセルを選んだ状態で開く
    d.querySelector(`button[value="${buttons.find(b => b.focus)?.value || buttons.at(-1).value}"]`)?.focus();
  });
}

// OK なら true。Esc やキャンセルなら false
async function askConfirm(message, {ok = 'OK', danger = false} = {}){
  const v = await askDialog(message, [
    {value:'cancel', label:'キャンセル', focus:danger},
    {value:'ok', label:ok, cls:danger ? 'danger primary' : 'primary', focus:!danger},
  ]);
  return v === 'ok';
}

// 知らせるだけ。閉じたら終わる
async function notify(message){
  await askDialog(message, [{value:'ok', label:'OK', cls:'primary', focus:true}]);
}
