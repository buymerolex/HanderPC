// Local storage for manga: saved manga (with chapter lists) and downloaded chapter pages.
// Kept in its own IndexedDB database so the novel library (db.js) and the manga library never
// block or break each other. Falls back to memory when IndexedDB cannot be opened.
const STORES = ['books', 'pages']

const mem = { books: new Map(), pages: new Map() }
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

const mdb = new Promise((resolve, reject) => {
  let req
  try { req = indexedDB.open('HanderManga', 1) } catch (e) { broken = true; return reject(e) }
  req.onupgradeneeded = () => {
    for (const name of STORES) {
      if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name)
    }
  }
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => { broken = true; reject(req.error || new Error('Local storage unavailable')) }
  req.onblocked = () => { broken = true; reject(new Error('Local storage is locked by another window')) }
})
mdb.catch(() => {})

export async function mdata(table, op, ...args) {
  if (broken) return memData(table, op, ...args)
  try {
    const connection = await mdb
    return await new Promise((resolve, reject) => {
      let tx
      try { tx = connection.transaction(table, op.startsWith('get') ? 'readonly' : 'readwrite') } catch (e) { return reject(e) }
      const req = tx.objectStore(table)[op](...args)
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(tx.error || new Error('Storage write failed'))
      tx.onerror = () => reject(tx.error || new Error('Storage write failed'))
    })
  } catch (e) {
    console.warn('Manga storage unavailable, keeping data in memory this session:', e && e.message)
    broken = true
    return memData(table, op, ...args)
  }
}

export { mdb }
