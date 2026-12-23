'use strict';
/* 画面: あさの きょり
   ・行ける/途中まで/別室/家で過ごす の4択を、同じ大きさ・同じ色のボタンで(順位・色分けをしない)
   ・保存: api.save('kyori.v1', { 'YYYY-MM-DD': 0..3 })
   ・「家で過ごす」を選んだら連絡文づくりを開く(それ以外でもボタンで開ける)
     あいて(学校/職場)・書く人(本人/家族)・ようけん(遅れる/きょう休む/数日/しばらく)を選ぶだけで文ができ、
     コピー(navigator.clipboard → だめなら execCommand → それでもだめなら欄を全部選んで長押しを案内)と
     共有(Play版=ネイティブの共有プラグイン @capacitor/share / Web版=navigator.share がある端末だけ。どちらも無ければボタンを出さない)
   ・コピーできたときだけ、欄の下に「メールやメッセージにはりつけてください」を残す(トーストは1.8秒で消えるので・2026-11-11)
   ・「家で過ごす」を押して欄が開いたら、欄の先頭へ画面を寄せる(動きを抑える設定のときは即移動・2026-11-11)
   ・言語・もじの大きさ などを変えて描き直したとき(api.rerender)は、開いていた欄を開いたまま あいて・書く人・ようけん・書類の一言の選びを引き継ぐ(なおした文は引き継がない・2026-11-11)
   ・書類の一言: 「必要な書類があれば、教えてください。」を末尾に入れる/入れないをチップで選ぶ(はじめは入れない・2026-11-11)
   ・これまでの記録は日付ごとの一覧だけ(数える・比べる表示はしない)
   ・Android の戻るボタン(Play版・2026-09-29): 連絡文の欄を なおしたまま(コピー・共有の前)なら確かめを出す。
     コピーできた・送り先を選べた・文を作り直した(あいて等を選び直した)ら出さない。名前の欄は入れるたびに保存なので数えない */
(function(){
  var KEY = 'kyori.v1';
  var HOME = 3;   // 「家で過ごす」の添字
  var KIND_ID = ['late', 'today', 'days', 'long'];
  var keep = null;   // 描き直しをまたいで持つ連絡文の欄の状態 { open, target, writer, kind, docs }(画面を開き直したら捨てる)
  var histMonth = '';   // これまでの記録で選んでいる月 'YYYY-MM'(''=さいきんの30件)。画面を開き直したら '' に戻る
  var RECENT = 30;

  /* 正しい形のものだけ残す(壊れたバックアップを読んでも画面が落ちないように)。日付キーで値が 0〜3 のものだけ */
  function loadAll(api){
    var K = window.KIROKU_KINDS;
    var d = api.load(KEY, {}), out = {};
    if(!d || typeof d !== 'object' || Array.isArray(d)) return out;
    Object.keys(d).forEach(function(k){ var v = d[k]; if(K.isDateKey(k) && (v === 0 || v === 1 || v === 2 || v === 3)) out[k] = v; });
    return out;
  }

  /* 韓国語の主題の助詞(은/는)。ハングルで終わる名前は最後の字のパッチムで決め、それ以外は 은(는) と両方書く */
  function koTopic(n){
    var c = n.charCodeAt(n.length - 1);
    if(c >= 0xAC00 && c <= 0xD7A3) return n + (((c - 0xAC00) % 28) ? '은' : '는');
    return n + '은(는)';
  }

  /* 連絡文を組み立てる(相手に見せる文なので漢字)
     ・家族が書くときは、休む/遅れる人を主語にした文(tpl.fam)を使う。書いている家族のことだと読まれないように
       (ヒロさん判断 2026-09-28「誤解が無いように表現するしかない」)。名前が空なら tpl.fam.noName(ja=本人) */
  function buildLetter(api, o){
    var K = window.KIROKU_KINDS;
    var tpl = api.T('screen.kyori.tpl');
    var side = o.target === 1 ? 'Work' : 'School';
    var id = KIND_ID[o.kind] + side;
    var lines = [];
    lines.push(tpl['open' + side]);
    var name = String(o.name || '').trim();
    if(o.writer === 1){
      lines.push(name ? K.fill(tpl.family, { name:name }) : tpl.familyNoName);
      var who = name || tpl.fam.noName;
      lines.push(K.fill(tpl.fam[id], { name:who, nameWa:koTopic(who) }));
    } else {
      if(name) lines.push(K.fill(tpl.self, { name:name }));
      lines.push(tpl[id]);
    }
    if(o.docs === 1 && tpl.docs) lines.push(tpl.docs);   // 書類の一言(入れると選んだときだけ・末尾のあいさつの前)
    lines.push(tpl.close);
    var always = String(o.always || '').trim();   // いつも付ける自分の一言(空なら付けない)
    if(always) lines.push(always);
    return lines.join('\n');
  }

  /* navigator.clipboard が使えない/断られた端末は、見えない textarea + execCommand('copy') で試す(10代の情報室と同じ) */
  function legacyCopy(text){
    try{
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.top = '0'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      return !!ok;
    }catch(_){ return false; }
  }
  /* それでもだめなら、連絡文の欄を全部選んでおき、長押しでコピーできることを欄の下に出す(トーストは消えるので残る文で) */
  function copyText(api, out, help, next){
    var T = api.T, text = out.value;
    function done(ok){
      help.classList.toggle('hidden', ok);
      if(next) next.classList.toggle('hidden', !ok);   // コピーできたときだけ、次の行き先を残す(トーストは消えるので・2026-11-11)
      if(ok){ if(api.markSaved) api.markSaved(); api.toast(T('screen.kyori.copied')); return; }   // コピーできた=戻るボタンで確かめを出さない
      try{ out.focus(); out.select(); }catch(_){}
      api.toast(T('screen.kyori.copyFail'));
    }
    try{
      if(navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(text).then(function(){ done(true); }, function(){ done(legacyCopy(text)); });
        return;
      }
    }catch(_){}
    done(legacyCopy(text));
  }
  /* Play版(Capacitor の WebView)の共有: ネイティブが注入する window.Capacitor.Plugins.Share を使う。
     🔴 Capacitor.registerPlugin は @capacitor/core(JS)の関数で、WebView の注入には入っていないので使わない(点検 kiroku-15・2026-09-29) */
  function nativeShare(){
    try{
      var c = window.Capacitor;
      if(c && typeof c.isNativePlatform === 'function' && c.isNativePlatform() &&
         typeof c.isPluginAvailable === 'function' && c.isPluginAvailable('Share') &&
         c.Plugins && c.Plugins.Share && typeof c.Plugins.Share.share === 'function') return c.Plugins.Share;
    }catch(_){}
    return null;
  }
  function canShare(){ return !!nativeShare() || (typeof navigator !== 'undefined' && typeof navigator.share === 'function'); }
  /* 利用者が共有を閉じた(Web=AbortError / ネイティブ="Share canceled")・共有の画面がもう出ている("...in progress")ときは何も出さない */
  function shareQuiet(err){
    var m = String((err && (err.message || err.errorMessage)) || err || '');
    return !!err && (err.name === 'AbortError' || /cancel|in progress/i.test(m));
  }
  function shareText(api, text){
    var T = api.T;
    function failed(err){ if(!shareQuiet(err)) api.toast(T('screen.kyori.shareFail')); }
    function shared(){ if(api.markSaved) api.markSaved(); }   // 送り先を選べた=戻るボタンで確かめを出さない(閉じた・失敗は そのまま)
    try{
      var ns = nativeShare();
      if(ns){ Promise.resolve(ns.share({ text:text, dialogTitle:T('screen.kyori.share') })).then(shared, failed); return; }
      if(typeof navigator !== 'undefined' && typeof navigator.share === 'function'){ navigator.share({ text:text }).then(shared, failed); return; }
    }catch(err){ failed(err); return; }
    api.toast(T('screen.kyori.shareNone'));
  }

  /* 'YYYY-MM' → 見せる形(dateLabel と同じ並び) */
  function monthLabel(m, lang){
    return lang === 'ja' ? m.slice(0, 4) + '年' + Number(m.slice(5)) + '月' : m;
  }

  window.SCREENS.register('kyori', {
    render: function(c, api){
      var K = window.KIROKU_KINDS;   // 読み込み順に依らないよう描くときに参照
      var T = api.T;
      var today = api.today();   // 記録の日付(app.js と同じ決め方・せっていの よなかの扱いも見る)
      var all = loadAll(api);
      var opts = T('screen.kyori.opts');
      var letterOpen = false;
      var restore = (api.rerender && keep && keep.open) ? keep : null;   // 言語などを変えた描き直しなら、開いていた欄を引き継ぐ
      keep = null;

      c.appendChild(api.el('h1', 'scr-title', T('screen.kyori.title')));
      c.appendChild(api.el('p', 'hint', K.dateLabel(today, api.lang)));
      c.appendChild(api.el('p', 'note', T('screen.kyori.hint')));

      /* 4択(同じ見た目) */
      var grid = api.el('div', 'grid2 kyori-grid');
      var state = api.el('div', 'kyori-state');
      var letterBox = api.el('div', 'card');
      letterBox.setAttribute('id', 'kyori-letter');
      letterBox.classList.add('hidden');

      function drawState(){
        state.textContent = '';
        var v = all[today];
        if(v === undefined || v === null) return;
        state.appendChild(api.el('p', 'chosen', K.fill(T('screen.kyori.chosen'), { v: opts[v] })));
        var clr = api.el('button', 'btn', T('screen.kyori.clear'));
        clr.setAttribute('type', 'button');
        api.Tap.bind(clr, function(){
          if(api.dayGuard(today)) return;   // 日をまたいでいたら消さない(前の日の記録を守る・2026-10-30)
          delete all[today];
          if(!api.save(KEY, all)) api.toast(T('common.saveFail'));
          api.go('kyori');
        });
        state.appendChild(clr);
      }
      opts.forEach(function(lb, i){
        var b = api.el('button', 'big-btn kyori-opt' + (all[today] === i ? ' on' : ''));
        b.setAttribute('type', 'button');
        b.setAttribute('id', 'kyori-opt-' + i);
        b.setAttribute('aria-pressed', all[today] === i ? 'true' : 'false');
        b.appendChild(api.el('span', 'lbl', lb));
        api.Tap.bind(b, function(){
          if(api.dayGuard(today)) return;   // 日をまたいでいたら保存せず、今日の日付で描き直す(前の日の記録を上書きしない・2026-10-30)
          var old = all[today];
          all[today] = i;
          if(!api.save(KEY, all)){   // 保存できなければ、画面の中の記録も前のまま(下の一覧から今日が消えないように)
            api.toast(T('common.storageFull'));
            if(old === undefined) delete all[today]; else all[today] = old;
            return;
          }
          var btns = grid.querySelectorAll('.kyori-opt');
          for(var k = 0; k < btns.length; k++){ btns[k].classList.toggle('on', k === i); btns[k].setAttribute('aria-pressed', k === i ? 'true' : 'false'); }
          drawState();
          if(histMonth && histMonth !== today.slice(0, 7)) histMonth = '';   // 前の月を見ていたら「さいきん」に戻して、いま押した記録を見せる
          drawHistory();
          if(i === HOME){ openLetter(); scrollToLetter(); }
          api.toast(T('common.saved'));
        });
        grid.appendChild(b);
      });
      c.appendChild(grid);
      c.appendChild(state);
      drawState();

      /* 連絡文 */
      var lb = api.el('button', 'btn wide', T('screen.kyori.letterBtn'));
      lb.setAttribute('type', 'button');
      lb.setAttribute('id', 'kyori-letter-btn');
      api.Tap.bind(lb, function(){ openLetter(); });
      c.appendChild(lb);
      c.appendChild(letterBox);

      /* 連絡文の欄が開いたことに気づけるよう、欄の先頭へ画面を寄せる(動きを抑える設定のときは即移動) */
      function scrollToLetter(){
        try{
          if(typeof letterBox.scrollIntoView !== 'function') return;
          var calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          letterBox.scrollIntoView({ block:'start', behavior: calm ? 'auto' : 'smooth' });
        }catch(_){}
      }

      function openLetter(){
        if(letterOpen){ letterBox.classList.remove('hidden'); return; }
        letterOpen = true;
        letterBox.classList.remove('hidden');
        var o = {
          target: api.getExtra('target', 0) === 1 ? 1 : 0,
          writer: api.getExtra('writer', 0) === 1 ? 1 : 0,
          kind: 1,
          docs: 0,
          name: String(api.getExtra('name', '') || ''),
          always: String(api.getExtra('always', '') || '')
        };
        if(restore){
          if(restore.target === 0 || restore.target === 1) o.target = restore.target;
          if(restore.writer === 0 || restore.writer === 1) o.writer = restore.writer;
          if(restore.kind >= 0 && restore.kind <= 3) o.kind = restore.kind;
          if(restore.docs === 0 || restore.docs === 1) o.docs = restore.docs;
        }
        keep = { open:true, target:o.target, writer:o.writer, kind:o.kind, docs:o.docs };
        letterBox.appendChild(api.el('h2', 'sec-h', T('screen.kyori.letterTitle')));
        letterBox.appendChild(api.el('p', 'hint', T('screen.kyori.letterHint')));

        var out = api.el('textarea', 'letter-out');
        out.setAttribute('id', 'kyori-letter-out');
        out.rows = 7;
        /* 文を作り直すと、なおした文は消える(今までどおり)。消えたあとは書きかけ無し=戻るボタンで確かめを出さない */
        var next;   // コピーできたときだけ出す「はりつけてください」(下で作る)
        function refresh(){
          out.value = buildLetter(api, o); if(api.markSaved) api.markSaved();
          if(next) next.classList.add('hidden');   // 文が変わったら、コピーずみの案内は消す
          keep = { open:true, target:o.target, writer:o.writer, kind:o.kind, docs:o.docs };
        }

        function chipField(label, labels, key){
          var f = api.el('div', 'field');
          f.appendChild(api.el('label', null, label));
          var row;
          function draw(){
            if(row) f.removeChild(row);
            row = K.chipRow(api, labels, o[key], function(i){ o[key] = i; draw(); refresh(); });
            f.appendChild(row);
          }
          draw();
          return f;
        }
        letterBox.appendChild(chipField(T('screen.kyori.target'), T('screen.kyori.targets'), 'target'));
        letterBox.appendChild(chipField(T('screen.kyori.writer'), T('screen.kyori.writers'), 'writer'));
        letterBox.appendChild(chipField(T('screen.kyori.kind'), T('screen.kyori.kinds'), 'kind'));
        letterBox.appendChild(chipField(T('screen.kyori.docs'), T('screen.kyori.docsOpts'), 'docs'));

        var nf = api.el('div', 'field');
        nf.setAttribute('data-nodirty', '');   // 名前は入れるたびに保存(setExtra)=戻るボタンの書きかけに数えない
        var nl = api.el('label', null, T('screen.kyori.name'));
        nl.setAttribute('for', 'kyori-name');
        nf.appendChild(nl);
        var ni = api.el('input');
        ni.setAttribute('type', 'text');
        ni.setAttribute('id', 'kyori-name');
        ni.placeholder = T('screen.kyori.namePh');
        ni.value = o.name;
        ni.addEventListener('input', function(){ o.name = ni.value; api.setExtra('name', ni.value); refresh(); });
        nf.appendChild(ni);
        letterBox.appendChild(nf);

        /* いつも付ける一言(名前と同じく 入れるたびに保存・空にすれば付かない) */
        var af = api.el('div', 'field');
        af.setAttribute('data-nodirty', '');
        var al = api.el('label', null, T('screen.kyori.always'));
        al.setAttribute('for', 'kyori-always');
        af.appendChild(al);
        var ai = api.el('input');
        ai.setAttribute('type', 'text');
        ai.setAttribute('id', 'kyori-always');
        ai.placeholder = T('screen.kyori.alwaysPh');
        ai.value = o.always;
        ai.addEventListener('input', function(){ o.always = ai.value; api.setExtra('always', ai.value); refresh(); });
        af.appendChild(ai);
        letterBox.appendChild(af);

        var rf = api.el('div', 'field');
        var rl = api.el('label', null, T('screen.kyori.result'));
        rl.setAttribute('for', 'kyori-letter-out');
        rf.appendChild(rl);
        rf.appendChild(out);
        letterBox.appendChild(rf);
        refresh();

        var row = api.el('div', 'btn-row');
        var help = api.el('p', 'hint hidden', T('screen.kyori.copyHelp'));   // コピーできなかったときだけ出す
        help.setAttribute('id', 'kyori-copy-help');
        var cp = api.el('button', 'btn primary', T('screen.kyori.copy'));
        cp.setAttribute('type', 'button'); cp.setAttribute('id', 'kyori-copy');
        next = api.el('p', 'hint hidden', T('screen.kyori.copyNext'));   // コピーできたときだけ出す
        next.setAttribute('id', 'kyori-copy-next');
        api.Tap.bind(cp, function(){ copyText(api, out, help, next); });
        row.appendChild(cp);
        /* 共有は ネイティブの共有プラグインか navigator.share がある端末だけ(無い端末ではコピーが横いっぱいになる) */
        if(canShare()){
          var sh = api.el('button', 'btn', T('screen.kyori.share'));
          sh.setAttribute('type', 'button'); sh.setAttribute('id', 'kyori-share');
          api.Tap.bind(sh, function(){ shareText(api, out.value); });
          row.appendChild(sh);
        }
        letterBox.appendChild(row);
        letterBox.appendChild(help);
        letterBox.appendChild(next);
      }
      if(all[today] === HOME || restore) openLetter();

      /* これまでの記録(日付ごと・数えない)。4択を押したら すぐ描き直す */
      c.appendChild(api.el('h2', 'sec-h', T('screen.kyori.histTitle')));
      var histBox = api.el('div');
      c.appendChild(histBox);
      if(!api.rerender) histMonth = '';
      drawHistory();

      function drawHistory(){
        histBox.textContent = '';
        var keys = Object.keys(all).sort().reverse();
        if(!keys.length){ histBox.appendChild(api.el('p', 'empty', T('screen.kyori.histEmpty'))); return; }
        var months = [];
        keys.forEach(function(k){ var m = k.slice(0, 7); if(months.indexOf(m) < 0) months.push(m); });
        if(months.indexOf(histMonth) < 0) histMonth = '';
        var ul = api.el('ul', 'list');
        ul.setAttribute('id', 'kyori-hist');
        function drawList(){
          ul.textContent = '';
          var show = histMonth ? keys.filter(function(k){ return k.slice(0, 7) === histMonth; }) : keys.slice(0, RECENT);
          show.forEach(function(k){
            var li = api.el('li');
            li.appendChild(api.el('span', 'grow', K.dateLabel(k, api.lang)));
            li.appendChild(api.el('span', 'tag', opts[all[k]] || ''));
            ul.appendChild(li);
          });
        }
        /* 月をまたいで記録があるとき(か30件より多いとき)だけ、月を選べるようにする */
        if(months.length > 1 || keys.length > RECENT){
          var mf = api.el('div', 'field');
          var ml = api.el('label', null, T('screen.kyori.monthLabel'));
          ml.setAttribute('for', 'kyori-month');
          mf.appendChild(ml);
          var sel = api.el('select', 'month-sel');
          sel.setAttribute('id', 'kyori-month');
          [''].concat(months).forEach(function(m){
            var o = api.el('option', null, m ? monthLabel(m, api.lang) : T('screen.kyori.monthRecent'));
            o.setAttribute('value', m);
            o.value = m;
            sel.appendChild(o);
          });
          sel.value = histMonth;
          sel.addEventListener('change', function(){ histMonth = sel.value; drawList(); });
          mf.appendChild(sel);
          histBox.appendChild(mf);
        }
        drawList();
        histBox.appendChild(ul);
      }
    }
  });
})();
