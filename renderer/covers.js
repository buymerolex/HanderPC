// Cover images: resolved through the main process (no CORS / Referer problems from file://),
// cached in IndexedDB so they appear instantly and survive restarts and offline reading.
import { data, db } from './db.js'
import { icon } from './icons.js'

const api = window.hander.novels
const session = new Map() // "provider|url" -> Promise<string|null>
const MAX_CACHED = 400

// Small concurrency gate so a page of 60 cards doesn't fire 60 downloads at once.
let active = 0
const queue = []
function pump() {
  while (active < 4 && queue.length) {
    const job = queue.shift()
    active++
    job.run().then(job.resolve, () => job.resolve(null)).finally(() => { active--; pump() })
  }
}
const limited = (fn) => new Promise((resolve) => { queue.push({ run: fn, resolve }); pump() })

async function prune(keep) {
  try {
    const keys = await data('covers', 'getAllKeys')
    if (keys.length <= MAX_CACHED) return
    const drop = keys.filter((k) => k !== keep).slice(0, keys.length - Math.floor(MAX_CACHED * 0.75))
    const tx = (await db).transaction('covers', 'readwrite')
    const store = tx.objectStore('covers')
    for (const k of drop) store.delete(k)
  } catch { /* non-fatal */ }
}

// Returns a displayable source (data URL) for a remote cover, or null.
export async function coverSrc(url, provider) {
  if (!url) return null
  if (/^data:/i.test(url)) return url
  const key = (provider || '') + '|' + url
  if (session.has(key)) return session.get(key)
  const task = (async () => {
    try {
      const cached = await data('covers', 'get', key)
      if (cached) return cached
    } catch { /* fall through to network */ }
    const src = await limited(async () => {
      try { return await api('cover', url, provider) } catch { return null }
    })
    if (src) {
      try { await data('covers', 'put', src, key) } catch { /* quota */ }
      prune(key)
    }
    return src || null
  })()
  session.set(key, task)
  task.then((src) => { if (!src) session.delete(key) }) // allow a later retry for misses
  return task
}

// Fill `box` with the cover for `url`, falling back to a book-icon placeholder.
// Safe to call repeatedly on a re-rendered box: a stale async result is ignored.
export async function setCover(box, url, provider, size = 28) {
  const token = url || ''
  box.dataset.cover = token
  box.classList.add('cover-box')
  if (!url) {
    box.classList.remove('has-cover')
    box.innerHTML = `<span class="cover-ph">${icon('book', size)}</span>`
    return
  }
  if (!box.firstChild) box.innerHTML = `<span class="cover-ph">${icon('book', size)}</span>`
  const src = await coverSrc(url, provider)
  if (!src || box.dataset.cover !== token) return
  const img = new Image()
  img.alt = ''
  img.decoding = 'async'
  img.className = 'cover-img'
  img.onload = () => {
    if (box.dataset.cover !== token) return
    box.replaceChildren(img)
    box.classList.add('has-cover')
  }
  img.src = src
}
