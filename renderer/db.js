// Shared IndexedDB for online novels: saved books, downloaded chapter text, and cached covers.
// Version 2 adds the `covers` store; existing v1 data (books, text) is kept on upgrade.
const STORES = ['books', 'text', 'covers']

// In-memory stand-in used when IndexedDB cannot be opened (locked profile, denied
// disk access, corrupt quota database). Keeps the current session usable instead of
// failing every action with "Internal error".
const mem = { books: new Map(), text: new Map(), covers: new Map() }
let broken = false

function memData(table, op, ...args) {
  const m = mem[table] || (mem[table] = new Map())
  if (op === 'get') return m.get(args[0])
  if (op === 'getAll') return [...m.values()]
  if (op === 'getAllKeys') return [...m.keys()]
  if (op === 'put') { m.set(args[1] !== undefined ? args[1] : args[0] && args[0].id, args[0]); return args[1] }
  if (op === 'delete') { m.delete(args[0]); return undefined }
  throw Error('Unsupported storage operation: ' + op)
}

const db = new Promise((resolve, reject) => {
  let req
  try { req = indexedDB.open('HanderNovels', 2) } catch (e) { broken = true; return reject(e) }
  req.onupgradeneeded = () => {
    for (const name of STORES) {
      if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name)
    }
  }
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => { broken = true; reject(req.error || new Error('Local storage unavailable')) }
  req.onblocked = () => { broken = true; reject(new Error('Local storage is locked by another Hander window')) }
})
db.catch(() => {})

export async function data(table, op, ...args) {
  if (broken) return memData(table, op, ...args)
  try {
    const connection = await db
    return await new Promise((resolve, reject) => {
      let tx
      try { tx = connection.transaction(table, op.startsWith('get') ? 'readonly' : 'readwrite') } catch (e) { return reject(e) }
      const req = tx.objectStore(table)[op](...args)
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(tx.error || new Error('Storage write failed'))
      tx.onerror = () => reject(tx.error || new Error('Storage write failed'))
    })
  } catch (e) {
    console.warn('Hander storage unavailable, keeping data in memory this session:', e && e.message)
    broken = true
    return memData(table, op, ...args)
  }
}

export { db }
