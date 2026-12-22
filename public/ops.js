(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const REASONS = [
    ['CUSTOMER_NOT_REACHABLE', 'Not reachable'],
    ['ADDRESS_ISSUE', 'Address issue'],
    ['CUSTOMER_REFUSED', 'Refused at delivery'],
    ['FUTURE_DELIVERY_REQUESTED', 'Future delivery'],
    ['COD_NOT_READY', 'COD not ready'],
  ];
  const BRANDS = [
    'Bewakoof',
    'Mamaearth',
    'boAt',
    'Snitch',
    'The Souled Store',
    'Sugar Cosmetics',
    'Wakefit',
    'Bombay Shaving Co',
    'Plum',
    'Lenskart Lite',
  ];
  const LANGS = [
    ['en', 'English'],
    ['hinglish', 'Hinglish'],
    ['hi', 'हिंदी'],
    ['ta', 'தமிழ்'],
  ];
  const STATUSES = [
    ['awaiting_customer', 'Waiting for reply'],
    ['resolved', 'Resolved'],
    ['resolved_rto', 'Return confirmed'],
    ['opted_out', 'Opted out'],
    ['closed', 'Closed'],
    ['needs_human', 'Needs human'],
    ['human', 'Human takeover'],
  ];
  const STATUS_LABEL = Object.fromEntries(STATUSES);
  const REASON_LABEL = Object.fromEntries(REASONS);
  const LANG_LABEL = Object.fromEntries(LANGS);
  const ACTION_LABEL = {
    reattempt: 'Re-attempt booked',
    address_update: 'Address updated',
    prepaid: 'Switched to prepaid',
    rto: 'Return confirmed',
    opt_out: 'Opted out',
    close_politely: 'Closed politely',
  };

  const state = {
    key: localStorage.getItem('ndr_ops_key') || '',
    list: [],
    detail: null,
    selectedId: null,
    tab: 'chat',
    timer: null,
    loadingList: false,
    busy: false,
  };

  function fillSelect(el, options, placeholder) {
    el.innerHTML =
      (placeholder ? `<option value="">${esc(placeholder)}</option>` : '') +
      options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  }

  function fmtTime(at) {
    if (!at) return '—';
    return new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function timeAgo(at) {
    const s = Math.max(0, Math.round((Date.now() - at) / 1000));
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    if (h < 48) return `${h}h ago`;
    return `${Math.round(h / 24)}d ago`;
  }

  function pct(v) {
    return `${Math.round((v || 0) * 100)}%`;
  }

  let toastTimer = null;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 4200);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: {
        ...(opts.body ? { 'content-type': 'application/json' } : {}),
        'x-ops-key': state.key,
        ...(opts.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      showGate('That ops key was not accepted.');
      throw new Error('unauthorized');
    }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function stopTimer() {
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
  }

  function startTimer() {
    stopTimer();
    state.timer = setInterval(() => {
      if (document.hidden || !state.key || state.busy) return;
      loadMetrics().catch(() => {});
      loadList().catch(() => {});
    }, 15000);
  }

  function showGate(message) {
    stopTimer();
    $('#app').hidden = true;
    $('#gate').hidden = false;
    const err = $('#gateErr');
    if (message) {
      err.textContent = message;
      err.hidden = false;
    } else {
      err.hidden = true;
    }
    setTimeout(() => $('#gateKey')?.focus(), 30);
  }

  function showApp() {
    $('#gate').hidden = true;
    $('#app').hidden = false;
    startTimer();
  }

  // ---------- metrics ----------

  async function loadMetrics() {
    const m = await api('/api/ops/metrics');
    renderMetrics(m);
  }

  function renderMetrics(m) {
    const cards = [
      ['Contacted', String(m.contacted), 'NDRs messaged'],
      ['Replied', String(m.replied), `${pct(m.reply_rate)} reply rate`],
      ['Rescued', String(m.rescued), `${pct(m.rescued_pct_of_replied)} of replies`],
      ['RTO confirmed', String(m.rto), 'returned to origin'],
      ['Opted out', String(m.opted_out), 'STOP honoured'],
      ['Needs human', String(m.needs_human), `${m.human} with desk now`],
      ['Median resolve', m.median_minutes_to_resolve == null ? '—' : `${m.median_minutes_to_resolve} min`, 'NDR to write-back'],
      [
        'TMS writes',
        String(m.tms_writes_ok + m.tms_writes_replayed),
        `${m.tms_writes_replayed} replayed · ${m.tms_write_retries} retries · ${m.tms_write_failed} failed`,
      ],
      ['Reminders', String(m.reminders_sent), `${m.handoffs} handoffs · ${m.human_takeovers} takeovers`],
      [
        'Est. cost / rescue',
        m.inr_per_rescued == null ? '—' : `₹${m.inr_per_rescued}`,
        `₹${m.estimated_cost_inr} total · no model cost`,
      ],
    ];
    $('#metrics').innerHTML = cards
      .map(
        ([label, value, sub]) =>
          `<div class="metric"><span class="metric-label">${esc(label)}</span><strong class="metric-value">${esc(value)}</strong><span class="metric-sub">${esc(sub)}</span></div>`,
      )
      .join('');

    const chips = (title, obj, labels) => {
      const entries = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]);
      const body = entries.length
        ? entries
            .map(([k, n]) => `<span class="chip">${esc(labels[k] || k)} <b>${esc(n)}</b></span>`)
            .join('')
        : '<span class="muted">No data yet</span>';
      return `<div class="breakdown"><span class="breakdown-title">${esc(title)}</span><div class="chip-row">${body}</div></div>`;
    };
    $('#breakdowns').innerHTML =
      chips('By reason', m.by_reason, REASON_LABEL) +
      chips('By language', m.by_language, LANG_LABEL) +
      chips('By status', m.by_status, STATUS_LABEL);
  }

  // ---------- conversation list ----------

  async function loadList() {
    if (state.loadingList) return;
    state.loadingList = true;
    try {
      const q = new URLSearchParams();
      const pairs = [
        ['#f-status', 'status'],
        ['#f-reason', 'reason'],
        ['#f-language', 'language'],
        ['#f-brand', 'brand'],
        ['#f-q', 'q'],
      ];
      for (const [id, key] of pairs) {
        const v = $(id).value.trim();
        if (v) q.set(key, v);
      }
      q.set('limit', '150');
      const data = await api(`/api/ops/conversations?${q.toString()}`);
      state.list = data.conversations || [];
      renderList();
    } finally {
      state.loadingList = false;
    }
  }

  function renderList() {
    const el = $('#list');
    if (!state.list.length) {
      el.innerHTML = '<div class="empty small">No conversations match these filters.</div>';
      return;
    }
    el.innerHTML = state.list
      .map((c) => {
        const preview = c.preview
          ? `${c.preview.sender === 'customer' ? 'Customer' : c.preview.sender === 'ops' ? 'Desk' : 'Agent'}: ${c.preview.text}`
          : 'No messages yet';
        const ts = Math.max(c.last_customer_at || 0, c.created_at || 0);
        return `<button class="conv-row${c.id === state.selectedId ? ' active' : ''}" data-id="${esc(c.id)}" type="button">
          <div class="conv-top"><span class="conv-awb">${esc(c.awb)}</span><span class="badge st-${esc(c.status)}">${esc(STATUS_LABEL[c.status] || c.status)}</span></div>
          <div class="conv-sub">${esc(c.brand)} · ${esc(REASON_LABEL[c.reason] || c.reason)} · ${esc(LANG_LABEL[c.language] || c.language)}</div>
          <div class="conv-preview">${esc(preview)}</div>
          <div class="conv-meta"><span>${esc(c.name || '')}</span><span>${esc(timeAgo(ts))}</span></div>
        </button>`;
      })
      .join('');
  }

  // ---------- detail ----------

  async function openConversation(id, opts = {}) {
    state.selectedId = id;
    if (!opts.keepTab) state.tab = 'chat';
    const query = opts.live ? '?live=1' : '';
    const data = await api(`/api/ops/conversations/${encodeURIComponent(id)}${query}`);
    state.detail = data;
    renderList();
    renderDetail();
  }

  function bubble(m, brand) {
    const who = m.sender === 'customer' ? 'Customer' : m.sender === 'ops' ? 'NDR desk' : `${brand} agent`;
    return `<div class="row ${esc(m.sender)}"><div class="bubble ${esc(m.sender)}"><div class="bubble-text">${esc(m.text)}</div><div class="bubble-meta">${esc(who)} · ${esc(fmtTime(m.at))}</div></div></div>`;
  }

  function outcomeBits(o) {
    if (!o) return '';
    const bits = [];
    if (o.date) bits.push(`${o.date} ${o.slot || ''}`);
    if (o.line1) bits.push(`${o.line1}${o.landmark ? `, near ${o.landmark}` : ''}, ${o.city || ''} ${o.pincode || ''}`);
    if (o.mode) bits.push(o.mode);
    if (o.payment_link) bits.push(o.payment_link);
    if (o.reason) bits.push(o.reason);
    return esc(bits.join(' · ').trim());
  }

  function outcomeLine(o) {
    if (!o) return '';
    const label = ACTION_LABEL[o.action] || o.action;
    const bits = outcomeBits(o);
    return bits ? `${esc(label)} — ${bits}` : esc(label);
  }

  function tmsPanel(d) {
    const c = d.conversation;
    const cfg = d.brand_config || {};
    return `<div class="panel-grid">
      <div class="card">
        <h3>Outcome</h3>
        ${c.outcome ? `<p><strong>${outcomeLine(c.outcome)}</strong></p>` : '<p class="muted">No write-back yet. Last intent: ' + esc(c.last_intent || '—') + '</p>'}
        <dl class="kv">
          <dt>Status</dt><dd>${esc(STATUS_LABEL[c.status] || c.status)}</dd>
          <dt>Takeover</dt><dd>${c.takeover ? 'NDR desk' : 'Agent'}</dd>
          <dt>Reminders</dt><dd>${esc(c.reminders)}</dd>
          <dt>Customer</dt><dd>${esc(c.state?.name || '—')} ${esc(c.state?.phone_masked || '')}</dd>
          <dt>Order</dt><dd>${esc(c.state?.item || '—')}${c.state?.cod ? ` · COD ₹${esc(c.state.cod)}` : ''}</dd>
          <dt>Created</dt><dd>${esc(fmtTime(c.created_at))}</dd>
          <dt>Resolved</dt><dd>${c.resolved_at ? esc(fmtTime(c.resolved_at)) : '—'}</dd>
        </dl>
      </div>
      <div class="card">
        <h3>Brand rules</h3>
        <dl class="kv">
          <dt>Tone</dt><dd>${esc(cfg.tone || '—')}</dd>
          <dt>Allowed actions</dt><dd>${esc((cfg.allowedActions || []).join(', ') || '—')}</dd>
          <dt>Languages</dt><dd>${esc((cfg.languages || []).join(', ') || '—')}</dd>
          <dt>Reminder after</dt><dd>${esc(cfg.reminderAfterMinutes ?? '—')} min</dd>
        </dl>
        <p class="muted small">Idempotency key per write: <code>rescue:${esc(c.awb)}:{action}</code></p>
        <button class="btn" type="button" data-action="live">Fetch live TMS state</button>
        ${d.shipment ? `<pre class="json-box">${esc(JSON.stringify(d.shipment, null, 2))}</pre>` : ''}
      </div>
    </div>`;
  }

  function renderDetail() {
    const el = $('#detail');
    const d = state.detail;
    if (!d) {
      el.innerHTML = '<div class="empty">Select a conversation to view the chat, timeline and takeover controls.</div>';
      return;
    }
    const c = d.conversation;
    const terminal = c.status === 'opted_out' || c.status === 'closed';
    const statusLabel = STATUS_LABEL[c.status] || c.status;

    const tabs = `<div class="tabs">
      <button class="tab${state.tab === 'chat' ? ' active' : ''}" type="button" data-action="tab" data-tab="chat">Chat (${d.messages.length})</button>
      <button class="tab${state.tab === 'timeline' ? ' active' : ''}" type="button" data-action="tab" data-tab="timeline">Timeline (${d.timeline.length})</button>
      <button class="tab${state.tab === 'tms' ? ' active' : ''}" type="button" data-action="tab" data-tab="tms">TMS &amp; outcome</button>
    </div>`;

    let body = '';
    if (state.tab === 'chat') {
      body = `<div class="thread ops-thread" id="opsThread">${d.messages.map((m) => bubble(m, c.brand)).join('') || '<div class="empty small">No messages yet.</div>'}</div>`;
      if (terminal) {
        body += `<div class="closed-note">${c.status === 'opted_out' ? 'Customer opted out. No messages can be sent.' : 'Chat closed. No messages can be sent.'}</div>`;
      } else {
        body += `<form id="opsComposer" class="composer ops-composer">
          <textarea id="opsText" rows="2" maxlength="1000" placeholder="${c.takeover ? 'Reply as the NDR desk…' : 'Reply as the NDR desk (sending takes over the chat)…'}"></textarea>
          <button class="btn primary" type="submit">Send</button>
        </form>`;
      }
    } else if (state.tab === 'timeline') {
      body = `<div class="timeline">${
        d.timeline
          .map(
            (e) =>
              `<div class="tl-row"><span class="tl-dot"></span><div><div class="tl-ev">${esc(e.event)} <span class="tl-detail">${esc(e.detail)}</span></div><div class="tl-time">${esc(fmtTime(e.at))}</div></div></div>`,
          )
          .join('') || '<div class="empty small">No timeline events.</div>'
      }</div>`;
    } else {
      body = tmsPanel(d);
    }

    el.innerHTML = `<div class="detail-head">
      <div class="detail-title">
        <div>
          <h2>${esc(c.awb)} <span class="badge st-${esc(c.status)}">${esc(statusLabel)}</span>${c.demo ? '<span class="badge demo">demo</span>' : ''}</h2>
          <div class="detail-sub">${esc(c.brand)} · ${esc(REASON_LABEL[c.reason] || c.reason)} · ${esc(c.city)} · ${esc(LANG_LABEL[c.language] || c.language)} · NDR ${esc(c.ndr_id)}</div>
        </div>
        <div class="detail-actions">
          ${terminal ? '' : `<button class="btn" type="button" data-action="remind">Send reminder</button>`}
          ${terminal ? '' : `<button class="btn${c.takeover ? '' : ' primary'}" type="button" data-action="takeover">${c.takeover ? 'Hand back to agent' : 'Take over'}</button>`}
          <button class="btn ghost" type="button" data-action="refresh">Refresh</button>
        </div>
      </div>
      <div class="outcome-line">${c.outcome ? `<span class="outcome-tag">${esc(ACTION_LABEL[c.outcome.action] || c.outcome.action)}</span>${outcomeBits(c.outcome) ? ` ${outcomeBits(c.outcome)}` : ''}` : `<span class="muted">Last intent: ${esc(c.last_intent || '—')}</span>`}</div>
    </div>
    ${tabs}
    <div class="detail-body">${body}</div>`;

    if (state.tab === 'chat') {
      const th = $('#opsThread');
      if (th) th.scrollTop = th.scrollHeight;
    }
  }

  async function refreshAfterChange(id, keepTab) {
    try {
      await openConversation(id, { keepTab: keepTab !== false });
    } catch {}
    await Promise.all([loadMetrics().catch(() => {}), loadList().catch(() => {})]);
  }

  async function loadAll() {
    await Promise.all([loadMetrics(), loadList()]);
    if (state.selectedId && state.list.some((c) => c.id === state.selectedId)) {
      await openConversation(state.selectedId, { keepTab: true });
    } else if (state.list.length) {
      await openConversation(state.list[0].id);
    } else {
      state.selectedId = null;
      state.detail = null;
      renderDetail();
    }
  }

  // ---------- events ----------

  function bindEvents() {
    $('#gateForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const key = $('#gateKey').value.trim();
      if (!key) {
        showGate('Enter the ops key to continue.');
        return;
      }
      state.key = key;
      try {
        await loadAll();
        localStorage.setItem('ndr_ops_key', key);
        showApp();
      } catch (err) {
        if (err.message !== 'unauthorized') showGate(err.message || 'Could not open the console.');
      }
    });

    $('#list').addEventListener('click', (e) => {
      const row = e.target.closest('.conv-row');
      if (row) openConversation(row.dataset.id).catch((err) => toast(err.message));
    });

    $('#detail').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const c = state.detail?.conversation;
      if (!c) return;
      if (action === 'tab') {
        state.tab = btn.dataset.tab;
        renderDetail();
        return;
      }
      if (action === 'refresh') {
        await refreshAfterChange(c.id, true);
        toast('Refreshed');
        return;
      }
      if (action === 'live') {
        if (state.busy) return;
        state.busy = true;
        btn.disabled = true;
        try {
          state.tab = 'tms';
          await openConversation(c.id, { keepTab: true, live: true });
        } catch (err) {
          toast(err.message);
        } finally {
          state.busy = false;
        }
        return;
      }
      if (action === 'takeover') {
        if (state.busy) return;
        state.busy = true;
        btn.disabled = true;
        try {
          const on = !c.takeover;
          await api(`/api/ops/conversations/${encodeURIComponent(c.id)}/takeover`, {
            method: 'POST',
            body: JSON.stringify({ on }),
          });
          toast(on ? 'You took over this chat. The agent is paused.' : 'Handed back to the agent.');
          await refreshAfterChange(c.id, true);
        } catch (err) {
          toast(err.message);
          btn.disabled = false;
        } finally {
          state.busy = false;
        }
        return;
      }
      if (action === 'remind') {
        if (state.busy) return;
        state.busy = true;
        btn.disabled = true;
        try {
          const res = await api(`/api/ops/conversations/${encodeURIComponent(c.id)}/remind`, { method: 'POST' });
          toast(
            res.sent
              ? 'Reminder sent.'
              : res.status === 'needs_human'
                ? 'No reply after the reminder: handed to the desk.'
                : 'Nothing to remind on this conversation.',
          );
          await refreshAfterChange(c.id, true);
        } catch (err) {
          toast(err.message);
          btn.disabled = false;
        } finally {
          state.busy = false;
        }
      }
    });

    $('#detail').addEventListener('submit', async (e) => {
      if (e.target.id !== 'opsComposer') return;
      e.preventDefault();
      const c = state.detail?.conversation;
      const input = $('#opsText');
      const text = input ? input.value.trim() : '';
      if (!c || !text || state.busy) return;
      const btn = e.target.querySelector('button');
      state.busy = true;
      if (btn) btn.disabled = true;
      try {
        await api(`/api/ops/conversations/${encodeURIComponent(c.id)}/send`, {
          method: 'POST',
          body: JSON.stringify({ text }),
        });
        toast('Message sent as the NDR desk.');
        state.tab = 'chat';
        await refreshAfterChange(c.id, true);
      } catch (err) {
        toast(err.message);
        if (btn) btn.disabled = false;
      } finally {
        state.busy = false;
      }
    });

    let searchTimer = null;
    $('#f-q').addEventListener('input', () => {
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadList().catch(() => {}), 320);
    });
    for (const id of ['#f-status', '#f-reason', '#f-language', '#f-brand']) {
      $(id).addEventListener('change', () => loadList().catch(() => {}));
    }

    $('#btnRefresh').addEventListener('click', async () => {
      try {
        await loadAll();
        toast('Refreshed');
      } catch (err) {
        toast(err.message);
      }
    });

    $('#btnReminders').addEventListener('click', async () => {
      const btn = $('#btnReminders');
      btn.disabled = true;
      try {
        const r = await api('/api/ops/reminders/run?minutes=120', { method: 'POST' });
        toast(`${r.reminders} reminders sent, ${r.handedOff} handed to desk (${r.examined} checked).`);
        await Promise.all([loadMetrics().catch(() => {}), loadList().catch(() => {})]);
        if (state.selectedId) await openConversation(state.selectedId, { keepTab: true }).catch(() => {});
      } catch (err) {
        toast(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    $('#btnPoll').addEventListener('click', async () => {
      const btn = $('#btnPoll');
      btn.disabled = true;
      try {
        const r = await api('/api/ops/poll', { method: 'POST' });
        toast(`Polled TMS: ${r.fetched} open NDRs, ${r.started} new conversations, ${r.skipped} already known.`);
        await Promise.all([loadMetrics().catch(() => {}), loadList().catch(() => {})]);
      } catch (err) {
        toast(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    $('#btnNewDemo').addEventListener('click', () => {
      $('#newDemoDialog').showModal();
    });
    $('#nd-cancel').addEventListener('click', () => $('#newDemoDialog').close());

    $('#newDemoForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = {
        reason_code: $('#nd-reason').value,
        language: $('#nd-lang').value,
        brand: $('#nd-brand').value,
      };
      try {
        const data = await api('/api/ops/demo/conversations', { method: 'POST', body: JSON.stringify(body) });
        $('#newDemoDialog').close();
        window.open(data.chat_url, '_blank');
        toast(`New demo conversation created for ${data.awb}. Customer chat opened in a new tab.`);
        await Promise.all([loadMetrics().catch(() => {}), loadList().catch(() => {})]);
        await openConversation(data.conversation_id).catch(() => {});
      } catch (err) {
        toast(err.message);
      }
    });

    $('#btnKey').addEventListener('click', () => {
      localStorage.removeItem('ndr_ops_key');
      state.key = '';
      state.selectedId = null;
      state.detail = null;
      state.list = [];
      $('#gateKey').value = '';
      showGate();
    });
  }

  function init() {
    fillSelect($('#f-status'), STATUSES, 'All statuses');
    fillSelect($('#f-reason'), REASONS, 'All reasons');
    fillSelect($('#f-language'), LANGS, 'All languages');
    fillSelect($('#f-brand'), BRANDS.map((b) => [b, b]), 'All brands');

    fillSelect($('#nd-reason'), REASONS);
    fillSelect($('#nd-lang'), LANGS);
    fillSelect($('#nd-brand'), BRANDS.map((b) => [b, b]));
    $('#nd-reason').value = 'CUSTOMER_NOT_REACHABLE';
    $('#nd-lang').value = 'hinglish';
    $('#nd-brand').value = 'Bewakoof';

    bindEvents();

    if (!state.key) {
      showGate();
      return;
    }
    loadAll()
      .then(showApp)
      .catch((err) => {
        if (err.message !== 'unauthorized') showGate(err.message || 'Could not open the console.');
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
