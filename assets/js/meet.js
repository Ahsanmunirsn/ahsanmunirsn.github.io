/* =============================================================================
   Meeting request form (contact section).

   GitHub Pages has no server, so by default the form opens the visitor's own
   email app with the request written out and addressed to Ahsan. With a form
   endpoint set in the form's data-endpoint attribute (index.html), the request
   is sent from the page and arrives in Ahsan's inbox; no email app is needed.
   ========================================================================== */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const form = document.getElementById('meetForm');
if (form) init(form);

function init(form) {
  const $ = (s) => form.querySelector(s);
  const MIN = 40;                                      // minimum message length
  const email = form.dataset.email;
  const endpoint = (form.dataset.endpoint || '').trim();
  const f = {
    name: $('#mName'), email: $('#mEmail'), format: $('#mFormat'), when: $('#mWhen'), dateWrap: $('#mDateWrap'), date: $('#mDate'), time: $('#mTime'),
    msg: $('#mMsg'), count: $('#mCount'), status: $('#mStatus'),
    send: $('#mSend'), done: $('#mDone'), doneH: $('#mDoneH'), doneP: $('#mDoneP'),
    copy: $('#mCopy'), again: $('#mAgain'), trap: $('[name="_gotcha"]'),
  };
  form.noValidate = true;                               // our messages replace the browser's bubbles

  // dates from today on; the visitor's time zone goes into the request
  const now = new Date();
  f.date.min = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}

  // ------------------------------------------------------------ validation
  const checks = {
    name:  () => f.name.value.trim() ? '' : 'Please enter your name.',
    email: () => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.value.trim()) ? '' : 'Please enter a valid email address.',
    topic: () => form.querySelector('[name="topic"]:checked') ? '' : 'Please choose what the meeting is about.',
    msg:   () => {
      const left = MIN - f.msg.value.trim().length;
      return left > 0 ? `Please write a little more (${left} more character${left === 1 ? '' : 's'} needed).` : '';
    },
  };
  const targets = { name: f.name, email: f.email, msg: f.msg, topic: form.querySelector('[name="topic"]') };
  const errEl = { name: $('#mNameErr'), email: $('#mEmailErr'), topic: $('#mTopicErr'), msg: $('#mMsgErr') };

  function show(key) {
    const msg = checks[key]();
    errEl[key].textContent = msg;
    const field = key === 'topic' ? $('#mTopic') : targets[key];
    field.classList.toggle('is-invalid', !!msg);
    field.setAttribute('aria-invalid', msg ? 'true' : 'false');
    return !msg;
  }
  // check a field once the visitor leaves it, then keep its message live
  const touched = new Set();
  ['name', 'email', 'msg'].forEach((k) => {
    targets[k].addEventListener('blur', () => { if (targets[k].value.trim()) { touched.add(k); show(k); } });
    targets[k].addEventListener('input', () => { if (touched.has(k)) show(k); });
  });
  form.querySelectorAll('[name="topic"]').forEach((r) => r.addEventListener('change', () => show('topic')));

  function count() {
    const n = f.msg.value.trim().length;
    f.count.textContent = n >= MIN ? `${n} characters` : `${n} / ${MIN} minimum characters`;
    f.count.classList.toggle('is-ok', n >= MIN);
  }
  // "Preferred date" is a flexible choice; a calendar only appears if the visitor wants a specific day
  f.when.addEventListener('change', () => {
    const pick = f.when.value === 'date';
    f.dateWrap.hidden = !pick;
    if (pick) f.date.focus(); else f.date.value = '';
  });
  f.msg.addEventListener('input', count);
  count();

  // --------------------------------------------------------------- request
  const val = (n) => (form.querySelector(`[name="${n}"]:checked`) || {}).value || '';
  function compose() {
    const name = f.name.value.trim(), topic = val('topic'), format = f.format.value;
    let when = f.when.value && f.when.value !== 'date' ? f.when.value : '';
    if (f.when.value === 'date' && f.date.value) {
      const d = new Date(`${f.date.value}T12:00:00`);
      when = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    }
    if (f.time.value) when = when ? `${when}, around ${f.time.value}` : `Flexible day, around ${f.time.value}`;
    const subject = `Meeting request: ${topic} — ${name}`;
    const lines = [
      'Hello Ahsan,', '', f.msg.value.trim(), '', '—',
      `Name: ${name}`,
      `Email: ${f.email.value.trim()}`,
      `Topic: ${topic}`,
      format ? `Preferred format: ${format}` : null,
      `Preferred time: ${when || 'Flexible'}`,
      zone ? `Time zone: ${zone}` : null,
      '', 'Sent from the meeting request form on your portfolio.',
    ];
    return { subject, body: lines.filter((l) => l !== null).join('\n') };
  }

  let last = null;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    f.status.textContent = '';
    ['name', 'email', 'topic', 'msg'].forEach((k) => touched.add(k));
    const ok = ['name', 'email', 'topic', 'msg'].map(show);
    const firstBad = ['name', 'email', 'topic', 'msg'][ok.indexOf(false)];
    if (firstBad) { targets[firstBad].focus(); return; }

    last = compose();
    if (f.trap && f.trap.value) { finish('sent'); return; }        // a bot filled the hidden field

    if (!endpoint) {
      location.href = `mailto:${email}?subject=${encodeURIComponent(last.subject)}&body=${encodeURIComponent(last.body)}`;
      finish('mail');
      return;
    }
    f.send.disabled = true;
    f.send.querySelector('span').textContent = 'Sending…';
    const data = new FormData(form);
    data.append('_subject', last.subject);
    data.append('summary', last.body);
    data.append('_captcha', 'false');
    data.append('_template', 'table');
    const ctl = new AbortController();
    const kill = setTimeout(() => ctl.abort(), 45000);
    // the mail service can take many seconds to answer, so the visitor sees the
    // confirmation after a moment; if the send then fails, the screen says so
    const request = fetch(endpoint, { method: 'POST', body: data, headers: { Accept: 'application/json' }, signal: ctl.signal })
      .then(async (res) => {
        const reply = await res.json().catch(() => ({}));
        if (!res.ok || reply.success === false || reply.success === 'false' || reply.ok === false) throw new Error(String(res.status));
      })
      .finally(() => clearTimeout(kill));
    const early = await Promise.race([request.then(() => 'ok', () => 'fail'), wait(1500).then(() => 'slow')]);
    f.send.disabled = false;
    f.send.querySelector('span').textContent = 'Send request';
    if (early === 'fail') {
      f.status.textContent = `Sorry, that didn't go through. Please try again, or email ${email} directly.`;
      return;
    }
    finish('sent');
    if (early === 'slow') request.catch(() => failed());
  });

  function failed() {
    f.doneH.textContent = 'That did not go through';
    f.doneP.textContent = 'Sorry, your request could not be sent. Please copy it and email it to ' + email + ', or try again.';
    f.copy.hidden = false;
  }

  function finish(how) {
    const first = f.name.value.trim().split(/\s+/)[0];
    if (how === 'mail') {
      f.doneH.textContent = 'Your email is ready';
      f.doneP.textContent = 'Your email app should now be open with the request written out. Just press send. If nothing opened, copy the request and email it to ' + email + '.';
      f.copy.hidden = false;
    } else {
      f.doneH.textContent = `Thank you${first ? ', ' + first : ''}`;
      f.doneP.textContent = 'Your request has been sent. I\'ll reply by email to find a time that works for both of us.';
      f.copy.hidden = true;
    }
    form.classList.add('is-done');
    f.done.hidden = false;
    f.doneH.focus();
  }

  f.copy.addEventListener('click', async () => {
    if (!last) return;
    const text = `To: ${email}\nSubject: ${last.subject}\n\n${last.body}`;
    try {
      await navigator.clipboard.writeText(text);
      f.copy.textContent = 'Copied';
    } catch (e) {
      f.copy.textContent = 'Copy failed';
    }
    setTimeout(() => { f.copy.textContent = 'Copy the request'; }, 2200);
  });

  f.again.addEventListener('click', () => {
    form.reset();
    f.dateWrap.hidden = true;
    touched.clear();
    Object.keys(errEl).forEach((k) => { errEl[k].textContent = ''; });
    form.querySelectorAll('.is-invalid').forEach((n) => n.classList.remove('is-invalid'));
    count();
    form.classList.remove('is-done');
    f.done.hidden = true;
    f.name.focus();
  });
}
