/* Everything here is an extra. Every page and form works without it. */
(() => {
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)]
  const user = document.body.dataset.user
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)) } catch {} },
  }
  // Signed out: clear anything the last person left on a shared phone.
  if (!user) {
    try { Object.keys(localStorage).forEach((k) => /^(draft|outbox):/.test(k) && localStorage.removeItem(k)) } catch {}
    if (window.caches) caches.delete('pages')
  }
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))

  // ---- connection banner
  const bar = $('#offline')
  const banner = (t) => { bar.textContent = t; bar.hidden = !t }
  const saved = $('meta[name=saved-at]')
  const status = () => banner(navigator.onLine ? (saved ? 'Slow connection. This is a saved copy of the page.' : '') : 'You’re offline. Showing what’s saved on this phone.')
  addEventListener('online', status); addEventListener('offline', status); status()

  // ---- confirm, and stop double taps
  addEventListener('submit', (e) => {
    const f = e.target
    if (f.dataset.confirm && !confirm(f.dataset.confirm)) return e.preventDefault()
    if (e.defaultPrevented || f.method !== 'post') return
    if (!navigator.onLine) { e.preventDefault(); return banner('You’re offline. Your text is kept here. Send it when you’re back online.') }
    const drafts = $$('[data-draft]', f).filter((t) => t.dataset.draft)
    if (drafts.length && user) store.set('sent', { once: f.elements._once.value, keys: drafts.map((t) => `draft:${user}:${t.dataset.draft}`) })
    const b = e.submitter || $('button', f)
    setTimeout(() => { if (b && !e.defaultPrevented) { b.disabled = true; if (b.textContent.trim() && !b.classList.contains('act')) { b.dataset.label = b.innerHTML; b.textContent = 'Sending…' } } })
  })
  addEventListener('pageshow', (e) => { if (e.persisted) $$('button[disabled]').forEach((b) => { b.disabled = false; if (b.dataset.label) b.innerHTML = b.dataset.label }) })

  // ---- drafts survive a dropped connection or a closed browser
  $$('[data-draft]').forEach((t) => {
    if (!t.dataset.draft || !user) return
    const key = `draft:${user}:${t.dataset.draft}`, was = store.get(key)
    if (was && !t.value) { t.value = was; const d = t.closest('details'); if (d) d.open = true }
    t.addEventListener('input', () => store.set(key, t.value || null))
  })
  // A draft goes only when the server names the exact form it saved, never on a guess.
  const sent = store.get('sent'), done = document.cookie.match(/(?:^|; )done=([^;]+)/)?.[1]
  if (sent && done === sent.once) {
    store.set('sent', null)
    for (const key of sent.keys) { store.set(key, null); $$('[data-draft]').forEach((t) => { if (`draft:${user}:${t.dataset.draft}` === key) t.value = '' }) }
  }

  // ---- shrink photos before upload, to save data
  $$('input[data-shrink]').forEach((inp) => inp.addEventListener('change', async () => {
    const file = inp.files[0]
    if (!file || file.size < 250000 || !window.createImageBitmap || !window.DataTransfer) return
    try {
      const img = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 1200 / Math.max(img.width, img.height)), cv = document.createElement('canvas')
      cv.width = img.width * k; cv.height = img.height * k; cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height)
      const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.75))
      if (!blob || blob.size >= file.size || inp.files[0] !== file) return
      const dt = new DataTransfer(); dt.items.add(new File([blob], 'photo.jpg', { type: 'image/jpeg' })); inp.files = dt.files
    } catch {}
  }))

  // ---- tap to load, and likes without reloading
  addEventListener('click', (e) => {
    const p = e.target.closest('[data-photo]')
    if (!p) return
    e.preventDefault()
    const a = document.createElement('a'), i = new Image(+p.dataset.w, +p.dataset.h)
    a.className = 'photo'; a.href = p.href; i.alt = p.dataset.alt; i.src = p.dataset.photo; a.append(i); p.replaceWith(a)
  })
  const post = (url, body) => fetch(url, { method: 'POST', body, headers: { 'X-Fetch': '1' }, credentials: 'same-origin' })
  addEventListener('submit', async (e) => {
    const f = e.target
    if (!('like' in f.dataset) || !navigator.onLine) return
    e.preventDefault()
    const b = $('button', f), n = $('span', b), on = b.classList.toggle('on'), was = +n.textContent || 0
    b.setAttribute('aria-pressed', on); n.textContent = Math.max(0, was + (on ? 1 : -1)) || ''; b.disabled = true
    try {
      const data = new FormData(f); data.delete('_once')
      const r = await post(f.action, new URLSearchParams(data)); if (!r.ok) throw 0
      const j = await r.json(); b.classList.toggle('on', j.liked); b.setAttribute('aria-pressed', j.liked); n.textContent = j.likes || ''
    } catch { b.classList.toggle('on', !on); b.setAttribute('aria-pressed', !on); n.textContent = was || '' }
    b.disabled = false
  }, true)

  // ---- phone alerts
  const alerts = $('#push')
  if (alerts && 'PushManager' in window && 'serviceWorker' in navigator && 'Notification' in window) {
    const b = $('button', alerts), note = $('#push-note'), f = $('form', alerts)
    const blocked = 'Alerts are blocked for this site. Allow notifications in your browser’s site settings, then come back.'
    b.hidden = Notification.permission === 'denied'
    if (b.hidden) note.textContent = blocked; else note.hidden = true
    b.addEventListener('click', async () => {
      b.disabled = true; note.hidden = true
      try {
        if (await Notification.requestPermission() !== 'granted') { note.textContent = blocked; note.hidden = false; b.disabled = false; return }
        const reg = await navigator.serviceWorker.ready, key = Uint8Array.from(atob(alerts.dataset.key.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0))
        // Start clean, so a subscription left by someone else on this phone is never reused.
        await (await reg.pushManager.getSubscription())?.unsubscribe()
        const s = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON()
        f.elements.endpoint.value = s.endpoint; f.elements.p256dh.value = s.keys.p256dh; f.elements.auth.value = s.keys.auth
        f.submit()
      } catch { note.textContent = 'Alerts couldn’t be turned on. Check your connection and try again.'; note.hidden = false; b.disabled = false }
    })
  }
  $('.share-link input')?.addEventListener('focus', (e) => e.target.select())

  // ---- unread counts, only while the page is in view
  if (user) setInterval(async () => {
    if (document.hidden || !navigator.onLine) return
    try {
      const r = await fetch('/badges', { headers: { 'X-Fetch': '1' } }); if (!r.ok) return
      const j = await r.json()
      $$('[data-badge]').forEach((b) => { const n = j[b.dataset.badge]; b.hidden = !n; b.textContent = n > 99 ? '99+' : n })
    } catch {}
  }, 60000)

  // ---- one voice note at a time, and a plain answer when a phone can't play one
  document.addEventListener('play', (e) => $$('audio').forEach((a) => { if (a !== e.target) a.pause() }), true)
  document.addEventListener('error', (e) => {
    const label = e.target.tagName === 'AUDIO' && e.target.nextElementSibling
    if (label) label.textContent = navigator.onLine ? 'This voice note can’t be played on this phone.' : 'Connect to the internet to hear this.'
  }, true)

  // ---- chat: quick checks when busy, slow ones when quiet; unsent messages wait in an outbox
  const list = $('#msgs'), form = $('#chat')
  if (!list) return
  const box = form && form.elements.body, url = list.dataset.url, key = `outbox:${user}:${url}`
  const old = 'old' in list.dataset
  const last = () => $$('[data-id]', list).reduce((m, x) => Math.max(m, +x.dataset.id), 0)
  const day = () => $$('.day', list).pop()?.dataset.day || ''
  const bottom = () => scrollTo(0, document.body.scrollHeight)
  const nearBottom = () => innerHeight + scrollY > document.body.scrollHeight - 200
  if (!old) { document.documentElement.style.scrollBehavior = 'auto'; bottom() }

  function add(markup) {
    const stick = nearBottom(), t = document.createElement('template')
    t.innerHTML = markup
    for (const li of [...t.content.children]) {
      if (li.dataset.id && $(`[data-id="${li.dataset.id}"]`, list)) continue
      if (li.dataset.cid) $(`.pending[data-cid="${CSS.escape(li.dataset.cid)}"]`, list)?.remove()
      list.insertBefore(li, $('.pending', list))
    }
    if (stick) bottom()
  }
  function pending(m) {
    const li = document.createElement('li'), d = document.createElement('div'), s = document.createElement('span')
    li.className = 'msg mine pending'; li.dataset.cid = m.id; d.className = 'prose'; d.textContent = m.body; s.className = 'meta'; s.textContent = 'Sending…'
    li.append(d, s); list.append(li)
  }
  const note = (id, text, bad) => { const li = $(`.pending[data-cid="${CSS.escape(id)}"]`, list); if (li) { $('.meta', li).textContent = text; li.classList.toggle('failed', !!bad) } }

  let flushing = false
  async function flush() {
    if (flushing || !form) return
    flushing = true
    let queue
    while ((queue = store.get(key) || []).length) {
      const m = queue[0]
      try {
        const r = await post(url, new URLSearchParams({ _csrf: form.elements._csrf.value, client_id: m.id, body: m.body, after: last(), day: day() }))
        if (r.status === 429 || r.status >= 500) throw 0
        if (r.ok) add(await r.text())
        else note(m.id, r.status === 401 || r.status === 403 ? 'Not sent. Copy it, refresh the page and try again.' : 'Not sent: ' + (await r.text()).slice(0, 120), true)
        store.set(key, (store.get(key) || []).filter((x) => x.id !== m.id))
      } catch { queue.forEach((x) => note(x.id, 'Waiting for connection')); break }
    }
    flushing = false
  }
  // ---- voice notes. The recording stays on screen until it is sent or cancelled, so a bad connection never loses it.
  const mic = $('#mic'), panel = $('#rec')
  if (mic && window.MediaRecorder && navigator.mediaDevices?.getUserMedia) {
    // AAC plays on every phone, old iPhones included. Opus is the fallback.
    const type = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t))
    const [cancel, send] = $$('button', panel), says = $('p', panel), time = $('time', panel), max = +panel.dataset.max
    let rec, note = null, busy = false
    const secs = () => Math.min(max, Math.round((rec.ended || Date.now()) - rec.began) / 1000)
    const clock = () => { const s = Math.floor(secs()); time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
    const leave = (e) => { e.preventDefault(); e.returnValue = '' }
    const show = (on) => { panel.hidden = !on; form.hidden = on; (on ? addEventListener : removeEventListener)('beforeunload', leave) }
    const close = () => { const r = rec; rec = note = null; if (r) { clearInterval(r.tick); if (r.state !== 'inactive') r.stop(); r.stream.getTracks().forEach((t) => t.stop()) } show(false); mic.focus() }
    const fit = () => { mic.hidden = !type || !!box.value.trim() }
    fit(); box.addEventListener('input', fit)
    mic.addEventListener('click', async () => {
      if (mic.disabled) return
      mic.disabled = true
      let stream
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }) } catch (e) {
        mic.disabled = false
        return alert(e.name === 'NotFoundError' ? 'No microphone was found.' : 'The microphone is blocked. Allow it for this site in your browser’s settings, then try again.')
      }
      mic.disabled = false
      $$('audio', list).forEach((a) => a.pause())
      const r = rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 24000 }), parts = []
      r.began = Date.now()
      r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
      r.done = new Promise((ok) => { r.onstop = () => {
        r.ended = Date.now(); clearInterval(r.tick); stream.getTracks().forEach((t) => t.stop()); ok()
        // Stopped by the time limit or a phone call: keep it and let the person decide.
        if (rec === r && !busy) { clock(); says.textContent = 'Recording stopped'; panel.className = 'rec' }
      } })
      r.tick = setInterval(() => { clock(); if (secs() >= max && r.state !== 'inactive') r.stop() }, 250)
      r.start(1000)
      note = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 10), parts }
      says.textContent = 'Recording'; panel.className = 'rec live'; send.textContent = 'Send'; clock(); show(true); send.focus()
    })
    cancel.addEventListener('click', () => { if (!busy) close() })
    send.addEventListener('click', async () => {
      if (busy || !note) return
      busy = true; send.disabled = cancel.disabled = true; says.textContent = 'Sending…'; panel.className = 'rec'
      if (rec.state !== 'inactive') rec.stop()
      await rec.done
      clock()
      const kind = type.split(';')[0], data = new FormData()
      for (const [k, v] of Object.entries({ _csrf: form.elements._csrf.value, client_id: note.id, seconds: secs(), after: last(), day: day() })) data.append(k, v)
      data.append('voice', new Blob(note.parts, { type: kind }), 'voice')
      let problem = 'Not sent. Check your connection.'
      try {
        const r = await post(url, data)
        if (r.ok) { add(await r.text()); problem = '' } else if (r.status < 500) problem = r.status === 401 ? 'You’re logged out.' : (await r.text()).slice(0, 120)
      } catch {}
      busy = false; send.disabled = cancel.disabled = false
      if (!problem) { close(); if (old) return void (location.href = url); bottom(); wait = 4000; plan() } else { says.textContent = problem; panel.className = 'rec bad'; send.textContent = 'Try again' }
    })
  }

  if (form) {
    ;(store.get(key) || []).forEach(pending)
    form.addEventListener('submit', (e) => {
      const body = box.value.trim(), pic = form.elements.photo.files.length
      if (pic && !old) return // photos go as an ordinary form
      e.preventDefault(); e.stopPropagation()
      if (!body) return
      if (old) return void (location.href = url)
      const m = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 10), body }
      store.set(key, [...(store.get(key) || []), m])
      if (!(store.get(key) || []).some((x) => x.id === m.id)) return form.submit() // storage is full or off
      pending(m); box.value = ''; box.dispatchEvent(new Event('input')); bottom(); flush(); wait = 4000; plan()
    })
    form.elements.photo.addEventListener('change', (e) => e.target.parentNode.classList.toggle('on', !!e.target.files.length))
    const grow = () => { box.style.height = 'auto'; box.style.height = Math.min(130, box.scrollHeight + 2) + 'px' }
    box.addEventListener('input', grow); grow()
    // Enter sends on a computer. On a phone it starts a new line, and the button sends.
    if (matchMedia('(hover:hover) and (pointer:fine)').matches) box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit() } })
    addEventListener('online', flush); flush()
  }
  if (old) return
  let wait = 4000, timer
  async function check() {
    if (!document.hidden && navigator.onLine) {
      if ((store.get(key) || []).length) await flush()
      try {
        const r = await fetch(`${url}/new?after=${last()}&day=${day()}`, { headers: { 'X-Fetch': '1' } })
        if (r.status === 200) { add(await r.text()); wait = 4000 } else wait = Math.min(30000, wait * 1.4)
      } catch { wait = Math.min(30000, wait * 2) }
    }
    plan()
  }
  function plan() { clearTimeout(timer); timer = setTimeout(check, wait) }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { wait = 4000; clearTimeout(timer); check() } })
  plan()
})()
