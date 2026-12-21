(() => {
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const el = document.getElementById('demoLinks');
  if (!el) return;
  (async () => {
    try {
      const res = await fetch('/api/demo/links');
      if (!res.ok) throw new Error('bad status');
      const data = await res.json();
      if (!data.links || !data.links.length) throw new Error('no links');
      el.innerHTML = data.links
        .map(
          (l) =>
            `<a class="lang-card" href="${esc(l.url)}"><span class="lang-name">${esc(l.label)}</span><span class="lang-meta">${esc(l.brand)} · ${esc(l.awb)}</span><span class="lang-cta">Open chat →</span></a>`,
        )
        .join('');
    } catch {
      el.innerHTML =
        '<div class="card muted">Demo chats could not load. Open the <a href="/ops">ops console</a> and create a new demo conversation.</div>';
    }
  })();
})();
