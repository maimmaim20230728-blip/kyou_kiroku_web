'use strict';
/* 共通の小道具(画面をまたいで使う・登録はしない)
   ・記録の種類3つ(kyori / genki / dekita)の ON/OFF は api.getExtra('kind_<id>')(既定=ON)
   ・OFF の種類はホームに出さず、下ナビからも隠す(.nav-btn.hidden)
   ・日付キーは端末の現地時刻で 'YYYY-MM-DD'。dateKey(d) は d の暦の日付をそのまま形にするだけ。
     「きょう」の記録の日付は api.today()(app.js。せっていの「よなか 0時〜4時の きろく」を見る・2026-10-30)を使う */
(function(){
  var KINDS = ['kyori', 'genki', 'dekita'];

  function isOn(api, id){ return api.getExtra('kind_' + id, true) !== false; }
  function setOn(api, id, on){ api.setExtra('kind_' + id, !!on); }

  /* 下ナビの表示/非表示を、いまの ON/OFF に合わせる */
  function applyNav(api){
    for(var i = 0; i < KINDS.length; i++){
      var b = document.getElementById('nav-' + KINDS[i]);
      if(b) b.classList.toggle('hidden', !isOn(api, KINDS[i]));
    }
  }

  function pad(n){ return (n < 10 ? '0' : '') + n; }
  function dateKey(d){
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  /* 'YYYY-MM-DD' の形か(壊れたバックアップを読んでも画面が落ちないよう、各画面の loadAll で使う) */
  function isDateKey(k){ return typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k); }
  /* 1行入力で Enter(スマホの完了キー)を押したら fn。日本語の変換を確定する Enter(isComposing / keyCode 229)では何もしない */
  function onEnter(input, fn){
    input.addEventListener('keydown', function(e){
      if(!e || e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      if(e.preventDefault) e.preventDefault();
      fn();
    });
  }
  /* 'YYYY-MM-DD' → 見せる形(言語ごと) */
  function dateLabel(key, lang){
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
    if(!m) return key || '';
    if(lang === 'ja') return m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日';
    return m[1] + '-' + m[2] + '-' + m[3];
  }

  /* 「{v}」などの差し込み */
  function fill(str, map){
    return String(str).replace(/\{(\w+)\}/g, function(_, k){ return (map && map[k] !== undefined) ? map[k] : ''; });
  }

  /* 同じ大きさ・同じ色のチップ列(順位や色分けをしない)。onPick(index) */
  function chipRow(api, labels, selected, onPick){
    var wrap = api.el('div', 'chips');
    labels.forEach(function(lb, i){
      var c = api.el('button', 'chip' + (i === selected ? ' on' : ''), lb);
      c.setAttribute('type', 'button');
      c.setAttribute('aria-pressed', i === selected ? 'true' : 'false');   // 選んだ状態を読み上げに伝える
      api.Tap.bind(c, function(){ onPick(i); });
      wrap.appendChild(c);
    });
    return wrap;
  }

  /* 「けす」は2回タップ: 1回目は「ほんとうに けす」に変えるだけ。DEL_WAIT ミリ秒 何もしなければ元の「けす」に戻る
     (1回目のまま残ると、あとで何気なく触っただけで消えていた・2026-10-30。ひとつずつ・そよぎ の bindDelete と同じ4秒) */
  var DEL_WAIT = 4000;
  function armDelete(api, btn, doDelete){
    var armed = false, timer = 0, label = btn.textContent;
    function disarm(){ armed = false; clearTimeout(timer); btn.textContent = label; btn.classList.remove('danger'); }
    api.Tap.bind(btn, function(){
      if(!armed){
        armed = true;
        btn.textContent = api.T('screen.dekita.delSure');
        btn.classList.add('danger');
        clearTimeout(timer);
        timer = setTimeout(disarm, DEL_WAIT);
        return;
      }
      disarm();
      doDelete();
    });
  }

  /* 'YYYY-MM-DD' の前の日 */
  function prevKey(key){
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
    return m ? dateKey(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1)) : '';
  }

  /* いま どちらの日の分を書いているか(きょう / きのう)を大きく出す帯と、切りかえのボタン(できたこと・のこり元気)。
     画面を開き直す・日が変わる と きょうに戻る(言語を変えた描き直し api.rerender のときだけ引き継ぐ)。
     today=この描き直しの「きょう」/ id=画面 / onChange=切りかえたあとの描き直し */
  var yMode = {};
  function dayBar(api, today, id, onChange){
    var yesterday = prevKey(today);
    var isY = !!(api.rerender && yMode[id] === today);
    var box = api.el('div', 'card day-bar');
    box.setAttribute('id', id + '-daybar');
    var head = api.el('div', 'day-head');
    head.setAttribute('role', 'status');
    var now = api.el('p', 'day-now');
    var date = api.el('p', 'day-date');
    head.appendChild(now); head.appendChild(date);
    var b = api.el('button', 'btn wide');
    b.setAttribute('type', 'button');
    b.setAttribute('id', id + '-day');
    box.appendChild(head); box.appendChild(b);
    function draw(){
      yMode[id] = isY ? today : '';
      now.textContent = api.T(isY ? 'screen.day.yesterday' : 'screen.day.today');
      date.textContent = dateLabel(isY ? yesterday : today, api.lang);
      b.textContent = api.T(isY ? 'screen.day.back' : 'screen.day.addYesterday');
      box.classList.toggle('yesterday', isY);
    }
    api.Tap.bind(b, function(){
      if(api.dayGuard(today)) return;   // 日をまたいでいたら切りかえず、今日の日付で描き直す
      isY = !isY;
      draw();
      onChange();
    });
    draw();
    return { el: box, isY: function(){ return isY; }, key: function(){ return isY ? yesterday : today; } };
  }

  window.KIROKU_KINDS = { dayBar: dayBar, prevKey: prevKey, list: KINDS, isOn: isOn, setOn: setOn, applyNav: applyNav, dateKey: dateKey, isDateKey: isDateKey, onEnter: onEnter, dateLabel: dateLabel, fill: fill, chipRow: chipRow, armDelete: armDelete, DEL_WAIT: DEL_WAIT };
})();
