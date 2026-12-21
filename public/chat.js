(() => {
  const token = decodeURIComponent(location.pathname.replace(/^\/c\//, '').replace(/\/+$/, ''));
  const thread = document.getElementById('thread');
  const form = document.getElementById('composer');
  const input = document.getElementById('input');
  const sendBtn = document.getElementById('send');
  const badge = document.getElementById('chatBadge');
  const title = document.getElementById('chatTitle');
  const sub = document.getElementById('chatSub');
  const closedNote = document.getElementById('closedNote');
  const STATUS = {
    awaiting_customer: 'Waiting for reply',
    resolved: 'Resolved',
    resolved_rto: 'Return confirmed',
    opted_out: 'Opted out',
    closed: 'Closed',
    needs_human: 'With delivery team',
    human: 'Delivery team',
  };
  let current = null;
  let lastCount = -1;

  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function scrollBottom() {
    thread.scrollTop = thread.scrollHeight;
  }

  function render(data) {
    current = data;
    title.textContent = `${data.brand} support`;
    sub.textContent = `Order ${data.awb}`;
    badge.hidden = false;
    badge.textContent = STATUS[data.status] || data.status;
    badge.className = `badge chat-status st-${data.status}`;
    const closed = data.status === 'opted_out' || data.status === 'closed';
    closedNote.hidden = !closed;
    closedNote.textContent = closed
      ? data.status === 'opted_out'
        ? 'You opted out. No more messages will be sent.'
        : 'This chat is closed.'
      : '';
    form.hidden = closed;
    thread.innerHTML = data.messages
      .map((m) => {
        const who = m.sender === 'customer' ? 'You' : m.sender === 'ops' ? 'Delivery team' : `${data.brand} assistant`;
        const time = new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        return `<div class="row ${esc(m.sender)}"><div class="bubble ${esc(m.sender)}"><div class="bubble-text">${esc(m.text)}</div><div class="bubble-meta">${esc(who)} · ${esc(time)}</div></div></div>`;
      })
      .join('');
    if (data.messages.length !== lastCount) {
      lastCount = data.messages.length;
      requestAnimationFrame(scrollBottom);
    }
  }

  async function load(silent) {
    try {
      const res = await fetch(`/api/chat/${encodeURIComponent(token)}`, { headers: { accept: 'application/json' } });
      if (res.status === 404) {
        title.textContent = 'Chat not found';
        sub.textContent = 'This chat link is not valid.';
        badge.hidden = true;
        form.hidden = true;
        thread.innerHTML = '';
        return;
      }
      if (!res.ok) throw new Error('load failed');
      render(await res.json());
    } catch {
      if (!silent) sub.textContent = 'Could not load the chat. Retrying…';
    }
  }

  async function send(text) {
    sendBtn.disabled = true;
    try {
      const res = await fetch(`/api/chat/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      input.value = '';
      input.style.height = 'auto';
      render(data);
    } catch (err) {
      sub.textContent = err && err.message ? err.message : 'Could not send. Please try again.';
      setTimeout(() => {
        if (current) sub.textContent = `Order ${current.awb}`;
      }, 3500);
    } finally {
      sendBtn.disabled = false;
      input.focus();
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || sendBtn.disabled) return;
    send(text);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (input.value.trim()) form.requestSubmit();
    }
  });

  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
  });

  load(false).then(() => input.focus());
  setInterval(() => {
    if (!document.hidden) load(true);
  }, 6000);
})();
