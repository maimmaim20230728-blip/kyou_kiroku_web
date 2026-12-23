'use strict';
/* 画面: のこり元気
   ・きょうの予定を1行ずつ足し、それぞれの消耗を3段階×3(ひと/さわがしさ/「ふつう」を演じた)で選ぶ
   ・電池の目盛り(5段階の絵)が減る。数字・点数は一切出さない
   ・保存: api.save('genki.v1', { 'YYYY-MM-DD': [ { t:'予定', f:[0,0,0] } ] })(日付ごとに残る。きょうの分だけを書き換える)
   ・「登録したサインが重なっています」の判定は作らない。「手順を開く」のリンクだけ置く(新1「ひとつずつ・そよぎ」の公開Web版へ)
   ・画面の下に「きのうの よてい」を読むだけで小さく出す(0時を過ぎても前の日の予定と電池が見える・書き換えない・無ければ出さない。
     点検 kiroku-13 案a・2026-09-29。日付の切り替えは はじめは0時。せっていで よなか0時〜4時を前の日に入れられる・2026-10-30) */
(function(){
  var KEY = 'genki.v1';
  var STEPS_URL = 'https://maimmaim20230728-blip.github.io/soyogi_anshin_web/';   // 新1「ひとつずつ・そよぎ」の公開Web版(2026-09-28 HTTP 200 確認)
  var SEG = 5;

  /* 正しい形のものだけ残す(壊れたバックアップを読んでも画面が落ちないように)。
     日付キーの配列で、t が文字列の予定だけ。f は 0〜2 の整数3つにそろえる */
  function loadAll(api){
    var K = window.KIROKU_KINDS;
    var d = api.load(KEY, {}), out = {};
    if(!d || typeof d !== 'object' || Array.isArray(d)) return out;
    Object.keys(d).forEach(function(k){
      if(!K.isDateKey(k) || !Array.isArray(d[k])) return;
      out[k] = d[k].filter(function(p){ return p && typeof p === 'object' && typeof p.t === 'string'; }).map(function(p){
        var f = Array.isArray(p.f) ? p.f : [];
        return { t:p.t, f:[0, 1, 2].map(function(i){ var v = f[i]; return (v === 0 || v === 1 || v === 2) ? v : 0; }) };
      });
    });
    return out;
  }

  /* 目盛り: 消耗の合計から残りの段数(数字は表示しない) */
  function remainSegments(plans){
    var total = 0;
    plans.forEach(function(p){ var f = p.f || [0,0,0]; total += (f[0] || 0) + (f[1] || 0) + (f[2] || 0); });
    return Math.max(0, SEG - Math.round(total / 3));
  }

  /* 電池の目盛りの意味を読み上げに伝える(2026-11-11)。目盛りは span の並びで何も読まれないので、
     role=img と aria-label に「ことば」(ほとんど ない/すこし/半分くらい/たっぷり)を付ける。数字は見せない方針なので数字は使わない */
  function battWord(api, r){
    var w = api.T('screen.genki.battLevels');
    if(!Array.isArray(w) || w.length < 4) return '';
    return w[r <= 0 ? 0 : r <= 2 ? 1 : r === 3 ? 2 : 3];
  }

  /* 電池の目盛りを描く(数字は出さない)。labelKey=読み上げの見出し(いまの 電池 / きのうの 電池) */
  function fillBatt(api, batt, plans, labelKey){
    batt.textContent = '';
    var r = remainSegments(plans);
    batt.setAttribute('data-remain', String(r));
    batt.setAttribute('role', 'img');
    batt.setAttribute('aria-label', api.T(labelKey || 'screen.genki.battLabel') + ': ' + battWord(api, r));
    for(var i = 0; i < SEG; i++) batt.appendChild(api.el('span', 'seg' + (i < r ? ' on' : '')));
    batt.appendChild(api.el('span', 'cap'));
  }

  /* きのうの よてい(読むだけ): 予定の1行と小さな電池。ボタンも入力欄も置かない */
  function drawPrev(c, api, K, all, today){
    /* 「きのう」は いまの記録の日付(today)の前の日(よなかを前の日に入れる設定でも、ずれない・2026-10-30) */
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
    var key = K.dateKey(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1));
    var plans = Array.isArray(all[key]) ? all[key] : [];
    if(!plans.length) return;
    var T = api.T;
    var box = api.el('div', 'card genki-prev');
    box.setAttribute('id', 'genki-prev');
    box.appendChild(api.el('h2', 'prev-h', T('screen.genki.prevTitle')));
    box.appendChild(api.el('p', 'hint prev-date', K.dateLabel(key, api.lang)));
    box.appendChild(api.el('div', 'batt-label', T('screen.genki.prevBatt')));
    var batt = api.el('div', 'batt small');
    batt.setAttribute('id', 'genki-prev-batt');
    fillBatt(api, batt, plans, 'screen.genki.prevBatt');
    box.appendChild(batt);
    var ul = api.el('ul', 'prev-list');
    plans.forEach(function(p){ ul.appendChild(api.el('li', 'prev-item', p.t)); });
    box.appendChild(ul);
    c.appendChild(box);
    return box;
  }

  /* 前に入れた予定から 6つまで(2026-12-23): 2回以上 使った物を多い順に3つまで、残りは最近の物。
     いま書いている日(skip)の分は数えない=足しても並びは動かない */
  var OFTEN_MAX = 6;
  function oftenPlans(all, skip){
    var map = {}, items = [], seq = 0;
    Object.keys(all).sort().forEach(function(day){
      if(day === skip) return;
      all[day].forEach(function(p){
        var t = p.t.trim();
        if(!t) return;
        var key = '=' + t;
        if(!map[key]){ map[key] = { t:t, n:0, seq:0 }; items.push(map[key]); }
        map[key].n++; map[key].seq = ++seq;
      });
    });
    var top = items.filter(function(x){ return x.n >= 2; }).sort(function(a, b){ return (b.n - a.n) || (b.seq - a.seq); }).slice(0, 3);
    var rest = items.filter(function(x){ return top.indexOf(x) < 0; }).sort(function(a, b){ return b.seq - a.seq; });
    return top.concat(rest).slice(0, OFTEN_MAX).map(function(x){ return x.t; });
  }

  window.SCREENS.register('genki', {
    render: function(c, api){
      var K = window.KIROKU_KINDS;   // 読み込み順に依らないよう描くときに参照
      var T = api.T;
      var today = api.today();   // 記録の日付(app.js と同じ決め方・せっていの よなかの扱いも見る)
      var all = loadAll(api);
      var bar = K.dayBar(api, today, 'genki', function(){ pickDay(); redraw(); });   // きょうの分 / きのうの分
      var day, plans, lastAdded;   // lastAdded = 「前に入れた予定」で いま足した1件(とりけす 用)
      function pickDay(){
        day = bar.key();
        plans = Array.isArray(all[day]) ? all[day] : [];
        lastAdded = null;
      }
      pickDay();

      function persist(){
        all[day] = plans;
        if(!api.save(KEY, all)){ api.toast(T('common.storageFull')); return false; }
        return true;
      }

      c.appendChild(api.el('h1', 'scr-title', T('screen.genki.title')));
      c.appendChild(bar.el);
      var hintP = api.el('p', 'note', T('screen.genki.hint'));
      c.appendChild(hintP);

      /* 電池の絵 */
      var battWrap = api.el('div', 'batt-wrap');
      var battLabel = api.el('div', 'batt-label');
      battWrap.appendChild(battLabel);
      var batt = api.el('div', 'batt');
      batt.setAttribute('id', 'genki-batt');
      battWrap.appendChild(batt);
      c.appendChild(battWrap);
      function drawBatt(){
        var key = bar.isY() ? 'screen.genki.prevBatt' : 'screen.genki.battLabel';
        battLabel.textContent = T(key);
        fillBatt(api, batt, plans, key);
      }

      /* 予定を足す */
      var addRow = api.el('div', 'row add-row');
      var inp = api.el('input');
      inp.setAttribute('type', 'text');
      inp.setAttribute('id', 'genki-input');
      inp.placeholder = T('screen.genki.addPh');
      var addBtn = api.el('button', 'btn primary', T('screen.genki.add'));
      addBtn.setAttribute('type', 'button');
      addBtn.setAttribute('id', 'genki-add');
      function addPlan(){
        var t = String(inp.value || '').trim();
        if(!t) return;
        if(api.dayGuard(today)) return;   // 日をまたいでいたら足さず、今日の日付で描き直す(入れた文字は欄に残る・2026-10-30)
        plans.push({ t:t, f:[0,0,0] });
        if(!persist()){ plans.pop(); return; }
        inp.value = '';
        lastAdded = null;
        if(api.markSaved) api.markSaved();   // 足せた=戻るボタンで「まだ保存していません」を出さない(2026-09-29)
        drawList(); drawBatt(); drawOften();
      }
      api.Tap.bind(addBtn, addPlan);
      K.onEnter(inp, addPlan);   // 完了キーでも足せる(変換の確定では足さない)
      /* 欄を空にしたら書きかけ無し(戻るボタンの確かめを出さない) */
      inp.addEventListener('input', function(){ if(!String(inp.value || '').trim() && api.markSaved) api.markSaved(); });
      addRow.appendChild(inp); addRow.appendChild(addBtn);
      c.appendChild(addRow);

      /* 前に入れた予定を1回で足す。もう入っている物は ✓(もう一度押しても増えない・並びも動かない) */
      var often = api.el('div', 'often');
      often.setAttribute('id', 'genki-often');
      c.appendChild(often);
      function drawOften(){
        often.textContent = '';
        var names = oftenPlans(all, day);
        if(!names.length) return;
        often.appendChild(api.el('p', 'hint', T('screen.genki.often')));
        var chips = api.el('div', 'chips');
        names.forEach(function(name){
          var has = plans.some(function(p){ return p.t.trim() === name; });
          var chip = api.el('button', 'chip' + (has ? ' on' : ''), (has ? '✓ ' : '') + name);
          chip.setAttribute('type', 'button');
          chip.setAttribute('aria-pressed', has ? 'true' : 'false');
          api.Tap.bind(chip, function(){
            if(api.dayGuard(today)) return;
            if(plans.some(function(p){ return p.t.trim() === name; })){ api.toast(T('screen.genki.already')); return; }
            var rec = { t:name, f:[0,0,0] };
            plans.push(rec);
            if(!persist()){ plans.pop(); return; }
            lastAdded = rec;
            drawList(); drawBatt(); drawOften();
          });
          chips.appendChild(chip);
        });
        often.appendChild(chips);
        /* まちがえたら すぐ とりけせる(いま足した1件だけ) */
        if(lastAdded && plans.indexOf(lastAdded) >= 0){
          var undo = api.el('div', 'often-undo');
          var msg = api.el('span', 'grow', K.fill(T('screen.genki.added'), { t: lastAdded.t }));
          msg.setAttribute('role', 'status');
          undo.appendChild(msg);
          var ub = api.el('button', 'btn small', T('screen.genki.undo'));
          ub.setAttribute('type', 'button');
          ub.setAttribute('id', 'genki-undo');
          api.Tap.bind(ub, function(){
            if(api.dayGuard(today)) return;
            var i = plans.indexOf(lastAdded);
            if(i < 0) return;
            var rec = lastAdded;
            plans.splice(i, 1);
            if(!persist()){ plans.splice(i, 0, rec); return; }
            lastAdded = null;
            drawList(); drawBatt(); drawOften();
          });
          undo.appendChild(ub);
          often.appendChild(undo);
        }
      }

      /* 予定の一覧(それぞれに3段階×3) */
      var list = api.el('div', 'plan-list');
      list.setAttribute('id', 'genki-list');
      c.appendChild(list);
      function drawList(){
        list.textContent = '';
        if(!plans.length){ list.appendChild(api.el('p', 'empty', T('screen.genki.empty'))); return; }
        plans.forEach(function(p){
          var card = api.el('div', 'card plan');
          var head = api.el('div', 'row between');
          head.appendChild(api.el('div', 'plan-t grow', p.t));
          /* けすは2回タップ(できたことと同じ。1回目は「ほんとうに けす」を出すだけ・数秒で元に戻る=K.armDelete) */
          var del = api.el('button', 'btn small', T('screen.genki.del'));
          del.setAttribute('type', 'button');
          K.armDelete(api, del, function(){
            if(api.dayGuard(today)) return;
            var i = plans.indexOf(p);
            if(i < 0) return;
            plans.splice(i, 1);
            if(!persist()){ plans.splice(i, 0, p); return; }   // 保存できなければ消さない(「けしました」も出さない)
            drawList(); drawBatt(); drawOften();
            api.toast(T('common.deleted'));
          });
          head.appendChild(del);
          card.appendChild(head);
          [1, 2, 3].forEach(function(n, fi){
            var f = api.el('div', 'field');
            f.appendChild(api.el('label', null, T('screen.genki.f' + n)));
            var row;
            function draw(){
              if(row) f.removeChild(row);
              row = K.chipRow(api, T('screen.genki.f' + n + 'v'), p.f[fi], function(i){
                if(api.dayGuard(today)) return;
                var old = p.f[fi];
                p.f[fi] = i;
                if(!persist()){ p.f[fi] = old; return; }   // 保存できなければ選んだ印も動かさない
                draw(); drawBatt();
                if(p === lastAdded){ lastAdded = null; drawOften(); }   // 中身を選んだあとは「とりけす」を出さない
              });
              f.appendChild(row);
            }
            draw();
            card.appendChild(f);
          });
          list.appendChild(card);
        });
      }
      var prevNode = null;   // 画面のいちばん下の「きのうの よてい」
      /* 日を切りかえた/はじめに描く */
      function redraw(){
        hintP.classList.toggle('hidden', bar.isY());   // 説明は「きょうの よてい」の文なので、きのうを書いている間は出さない
        drawList(); drawBatt(); drawOften();
        if(prevNode){ c.removeChild(prevNode); prevNode = null; }
        if(!bar.isY()) prevNode = drawPrev(c, api, K, all, today) || null;   // きのうを書いているときは 読むだけの「きのうの よてい」は出さない
      }

      /* 手順を開く(判定はしない・リンクだけ。ホームの相談先リンクと同じ <a target=_blank rel=noopener>) */
      c.appendChild(api.el('p', 'hint', T('screen.genki.stepsHint')));
      var st = api.el('a', 'btn wide', T('screen.genki.steps'));
      st.setAttribute('id', 'genki-steps');
      st.setAttribute('href', STEPS_URL);
      st.setAttribute('target', '_blank');
      st.setAttribute('rel', 'noopener');
      c.appendChild(st);

      redraw();
    }
  });
})();
