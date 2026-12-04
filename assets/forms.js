// Sends every site form (contact, quote, newsletter) to the studio inbox via FormSubmit.
// Runs in the capture phase so Webflow's own form handler (which only works on Webflow hosting) never fires.
(function () {
  var INBOX = 'connect@kloutkrew.in';
  var ENDPOINT = 'https://formsubmit.co/ajax/' + INBOX;
  // Everyone on the team gets a copy of every form submission.
  var CC = 'aditya.kloutkrew@gmail.com,kartik.kloutkrew@gmail.com,shudhanshu.kloutkrew@gmail.com,aditya.anand.kloutkrew@gmail.com,mayank.kloutkrew@gmail.com,aditya.anand1101@gmail.com';

  var LOADED_AT = Date.now(), FIRST_INPUT = 0;
  // Start the bot timer on the first real interaction, not on page load, so autofill works.
  document.addEventListener('input', function (e) {
    if (!FIRST_INPUT && e.target && e.target.closest && e.target.closest('.w-form')) FIRST_INPUT = Date.now();
  }, true);
  function show(el, on) { if (el) el.style.display = on ? 'block' : 'none'; }

  document.addEventListener('submit', function (ev) {
    var form = ev.target;
    if (!form || !form.closest || !form.closest('.w-form')) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();

    var wrap = form.closest('.w-form');
    var done = wrap.querySelector('.w-form-done');
    var fail = wrap.querySelector('.w-form-fail');
    var btn = form.querySelector('[type="submit"]');
    var label = btn && (btn.value || btn.textContent);

    var data = new FormData(form);
    if (data.get('_honey')) return; // bot filled the hidden field
    if (FIRST_INPUT && Date.now() - FIRST_INPUT < 3000) {
      if (fail) { fail.textContent = 'Please try again.'; show(fail, true); }
      return;
    }
    var isNewsletter = form.classList.contains('footer_cta_form') || form.id === 'email-form';
    var payload = { _subject: isNewsletter ? 'New newsletter signup - kloutkrew.in' : 'New enquiry - kloutkrew.in', _template: 'table', _captcha: 'false', _cc: CC, page: location.href };
    try {
      var ft = JSON.parse(localStorage.getItem('kk_first_touch') || 'null');
      if (ft) { payload['First visit from'] = ft.source; payload['First page visited'] = ft.landing + ' (' + ft.date + ')'; }
      var jr = JSON.parse(localStorage.getItem('kk_journey') || 'null');
      if (jr) { payload['Visits to the site'] = jr.visits; payload['Pages viewed (latest last)'] = jr.pages.join('  >  '); }
    } catch (e) {}
    data.forEach(function (v, k) { if (k !== '_honey' && k !== 'cf-turnstile-response') payload[k === 'field' ? 'Message' : k] = v; });

    var setLabel = function (t) { if (!btn) return; if (btn.tagName === 'INPUT') btn.value = t; else { var tx = btn.querySelectorAll('.button_text, .cta_button_text'); if (tx.length) tx.forEach(function (n) { n.textContent = t; }); else btn.textContent = t; } };
    var origLabels = btn ? Array.prototype.map.call(btn.querySelectorAll('.button_text, .cta_button_text'), function (n) { return n.textContent; }) : [];
    var restoreLabel = function () { if (!btn) return; if (btn.tagName === 'INPUT') btn.value = label; else { var tx = btn.querySelectorAll('.button_text, .cta_button_text'); if (tx.length) tx.forEach(function (n, i) { n.textContent = origLabels[i]; }); else btn.textContent = label; } };
    if (btn) { btn.disabled = true; setLabel('Sending...'); }
    show(fail, false);
    // The form service can be slow. After 8 s, reassure the visitor and offer WhatsApp without cancelling the send.
    var slow = setTimeout(function () {
      var note = wrap.querySelector('.kk-slow-note');
      if (!note) { note = document.createElement('p'); note.className = 'kk-slow-note'; note.style.cssText = 'margin:10px 0 0;font-size:14px;opacity:.85'; form.appendChild(note); }
      var lines = []; Object.keys(payload).forEach(function (k) { if (k.charAt(0) !== '_' && k !== 'page') lines.push(k + ': ' + payload[k]); });
      note.innerHTML = 'Still sending, this can take up to a minute. Or <a target="_blank" rel="noopener" style="text-decoration:underline;font-weight:600" href="https://wa.me/918375035325?text=' + encodeURIComponent('Hi KloutKrew, here are my details:\n' + lines.join('\n')) + '">send it on WhatsApp</a>.';
    }, 8000);
    var clearSlow = function () { clearTimeout(slow); var n = wrap.querySelector('.kk-slow-note'); if (n) n.remove(); };

    function send() {
      return fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload) })
        .then(function (r) { return r.text().then(function (t) { var j = {}; try { j = JSON.parse(t); } catch (e) { throw new Error('bad response ' + r.status); } if (!r.ok || String(j.success) === 'false') throw new Error(j.message || ('status ' + r.status)); }); });
    }
    // One automatic retry; if it still fails, keep the lead by offering WhatsApp with their details filled in.
    send().catch(function () { return new Promise(function (res) { setTimeout(res, 1500); }).then(send); })
      .then(function () { clearSlow(); form.style.display = 'none'; show(done, true); if (window.gtag) gtag('event', isNewsletter ? 'sign_up' : 'generate_lead', { form_location: location.pathname }); if (!isNewsletter && window.kkLeadPixel) window.kkLeadPixel(); })
      .catch(function (err) {
        clearSlow();
        if (window.gtag) gtag('event', 'form_error', { form_location: location.pathname, error: String(err && err.message || err).slice(0, 90) });
        if (fail) {
          var lines = []; Object.keys(payload).forEach(function (k) { if (k.charAt(0) !== '_' && k !== 'page') lines.push(k + ': ' + payload[k]); });
          var wa = 'https://wa.me/918375035325?text=' + encodeURIComponent('Hi KloutKrew, your website form didn\u2019t go through, so here are my details:\n' + lines.join('\n'));
          var link = fail.querySelector('.kk-wa-fallback');
          if (!link) { link = document.createElement('a'); link.className = 'kk-wa-fallback'; link.target = '_blank'; link.rel = 'noopener'; link.textContent = 'Send it on WhatsApp instead'; link.style.cssText = 'display:inline-block;margin-top:8px;text-decoration:underline;font-weight:600'; fail.appendChild(link); }
          link.href = wa;
        }
        show(fail, true);
      })
      .finally(function () { if (btn) { btn.disabled = false; restoreLabel(); } });
  }, true);
})();

// Prefill the contact message when arriving from the budget calculator (?brief=...).
(function () {
  try {
    var b = new URLSearchParams(location.search).get('brief');
    if (!b) return;
    var go = function () {
      var t = document.getElementById('message-area') || document.querySelector('textarea[name="field"]');
      if (t && !t.value) t.value = 'From the budget calculator, I need: ' + b.slice(0, 600) + '\n\nAbout my brand: ';
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
  } catch (e) {}
})();
