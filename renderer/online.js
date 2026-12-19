const api=window.hander.novels
const db=new Promise((resolve,reject)=>{
  const req=indexedDB.open('HanderNovels',1)
  req.onupgradeneeded=()=>['books','text'].forEach(k=>req.result.createObjectStore(k))
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(req.error)
})
async function data(table,op,...args){
  const connection=await db
  return new Promise((resolve,reject)=>{
    const tx=connection.transaction(table,op.startsWith('get')?'readonly':'readwrite')
    const req=tx.objectStore(table)[op](...args)
    tx.oncomplete=()=>resolve(req.result)
    tx.onabort=()=>reject(tx.error)
  })
}
export const lookup=path=>data('books','get',path)
const key=(b,c)=>b.path+'|'+c.path
export async function chapter(b,i,save=false){
  const c=b.chapters[i], id=key(b,c)
  const cached=await data('text','get',id)
  if(cached)return cached
  const text=await api('read',b.p,c)
  if(save)await data('text','put',text,id)
  return text
}
function el(tag,text,cls){
  const e=document.createElement(tag)
  if(text)e.textContent=text
  if(cls)e.className=cls
  return e
}
export async function setup(open,toast,favorite,isFav,forget){
  const root=document.querySelector('#view-libraries')
  const tools=el('div','','online-tools'), panel=el('div','','online-list'), queue=el('div','','online-status')
  const input=el('input'),select=el('select')
  input.placeholder='Search novels by title'
  select.setAttribute('aria-label','Provider')
  const safe=fn=>async()=>{try{await fn()}catch(e){toast(e.message)}}
  function button(label,fn,cls){
    const b=el('button',label,cls)
    b.onclick=safe(fn)
    return b
  }
  const sources=await api('sources')
  const icons=await api('icons')
  for(const p of ['All sources',...sources])select.add(new Option(p,p))
  select.value=localStorage.getItem('provider')||'NovelBin'
  select.onchange=()=>{localStorage.setItem('provider',select.value);safe(search)()}
  input.onkeydown=e=>{if(e.key==='Enter')safe(search)()}
  tools.append(select,input,button('Search',search,'primary'),button('My novels',shelf),button('Import EPUB',async()=>{
    const b=await api('import')
    if(b)await saveBook(b)
  }))
  const strip=el('div','','provider-strip')
  for(const p of sources){
    const b=el('button','','prov-btn')
    const img=new Image()
    img.src=icons[p]; img.alt=p; img.title=p; img.referrerPolicy='no-referrer'
    b.append(img)
    b.onclick=safe(()=>{select.value=p;localStorage.setItem('provider',p);return search()})
    strip.append(b)
  }
  root.append(tools,strip,queue,panel)
  let back=shelf,version=0,current,job
  function reset(...nodes){
    current=null
    panel.replaceChildren(...nodes)
    panel.scrollTop=0
    return ++version
  }
  async function search(){
    const q=input.value.trim(), list=select.selectedIndex?[select.value]:sources
    const results=[],errors=[]
    const draw=()=>{
      back=draw
      reset(el('h2',q?'Results for “'+q+'”':'Discover'),el('small',errors.join(' · ')))
      const grid=el('div','','online-grid')
      panel.append(grid)
      for(const a of results){
        const card=button('',async()=>{
          const id=reset(button('← Back',draw),el('p','Loading chapters…'))
          try{
            const saved=await lookup(a.path)
            const b=saved||await api('details',a)
            if(id===version)await saveBook(b)
          }catch(e){if(id===version)panel.append(el('p',e.message))}
        },'novel-card')
        const cover=el('div','','cover')
        if(a.cover){
          const img=new Image()
          img.alt=''; img.loading='lazy'; img.referrerPolicy='no-referrer'
          img.src=a.cover
          img.onerror=()=>{img.remove();cover.innerHTML='<div class="cover-ph">📕</div>'}
          cover.append(img)
        }else{
          cover.innerHTML='<div class="cover-ph">📕</div>'
        }
        const body=el('div','','card-body')
        const meta=el('div','','card-meta')
        if(icons[a.p]){const pi=new Image();pi.className='prov-icon';pi.src=icons[a.p];pi.referrerPolicy='no-referrer';meta.append(pi)}
        meta.append(el('small',a.p))
        body.append(el('strong',a.title),meta)
        card.append(cover,body)
        grid.append(card)
      }
      if(!results.length)panel.append(el('p','No titles found. Try another source or search term.'))
    }
    const id=reset(el('p','Searching…'))
    await Promise.all(list.map(async p=>{
      try{results.push(...await api('search',p,q))}catch(e){errors.push(p+': '+e.message)}
    }))
    if(version===id)draw()
  }
  async function shelf(){
    back=shelf
    const id=reset(el('h2','My novels'))
    const books=await data('books','getAll'),keys=new Set(await data('text','getAllKeys'))
    if(id!==version)return
    if(!books.length)panel.append(el('p','Open a title in Discover or import an EPUB to start your library.'))
    const filter=el('select')
    for(const name of ['All novels','Downloaded','Reading','Plan to read','Completed','On hold','Dropped'])filter.add(new Option(name,name))
    const list=el('div')
    panel.append(filter,list)
    filter.onchange=()=>{for(const row of list.children)row.hidden=filter.selectedIndex===1?!Number(row.dataset.saved):filter.selectedIndex>1&&row.dataset.status!==filter.value}
    for(const b of books.sort((a,b)=>b.updated-a.updated)){
      const n=b.chapters.filter(c=>keys.has(key(b,c))).length
      const row=button(b.title+'    ·    '+b.p+'    ·    '+n+' / '+b.chapters.length+' saved'+(b.status?'    ·    '+b.status:''),()=>detail(b),'chapter-row')
      row.dataset.saved=n
      row.dataset.status=b.status||''
      list.append(row)
    }
  }
  async function saveBook(b){
    if(b.chapters[0].range){
      reset(button('← Results',back),el('h2',b.title))
      for(const range of b.chapters)panel.append(button(range.title,async()=>{
        const chapters=(await api('read',b.p,range)).filter(c=>{
          const n=Number(c.title.match(/\d+/)?.[0]),[lo,hi]=range.title.match(/\d+/g).map(Number)
          return n>=lo&&n<=hi
        })
        if(!chapters.length)throw Error('No chapters available')
        await saveBook({...b,title:b.title+' · '+range.title,path:range.path+'#range',chapters})
      },'chapter-row'))
      return
    }
    b.updated=Date.now()
    const embedded=b.chapters.filter(c=>c.text)
    if(embedded.length){
      const tx=(await db).transaction('text','readwrite')
      for(const c of embedded){tx.objectStore('text').put(c.text,key(b,c));delete c.text}
      await new Promise((res,rej)=>{tx.oncomplete=res;tx.onabort=()=>rej(tx.error)})
    }
    await data('books','put',b,b.path)
    await detail(b)
  }
  async function download(b,start,end){
    if(job)throw Error('Pause the current download first.')
    const task=job={stop:false}
    const pause=button('Pause',()=>{task.stop=true;pause.disabled=true})
    try{
      const keys=new Set(await data('text','getAllKeys'))
      for(let i=start;i<=end&&!task.stop;i++){
        if(keys.has(key(b,b.chapters[i])))continue
        queue.replaceChildren(el('span',b.title+' · Saving '+(i+1)+' / '+(end+1)),pause)
        await chapter(b,i,true)
        if(current===b.path)panel.querySelector('[data-index="'+i+'"]')?.classList.add('saved')
        await new Promise(r=>setTimeout(r,1000))
      }
      queue.textContent=task.stop?'Paused · Download again to resume':'Saved for offline reading'
    }catch(e){queue.textContent=e.message+' · Download again to resume'}
    finally{job=null}
  }
  async function detail(b){
    const hero=el('div','','continue')
    const hc=el('div','','hero-cover')
    const hb=el('div','','hero-body')
    hb.append(el('div',b.p,'eyebrow'),el('div',b.title,'hero-title'),
      el('div',[b.author,b.chapters.length+' chapters'].filter(Boolean).join(' · '),'hero-sub'))
    hero.append(hc,hb)
    if(b.cover){
      const img=new Image(); img.alt=''; img.referrerPolicy='no-referrer'; img.src=b.cover
      img.onerror=()=>{img.remove();hc.textContent='📕'}
      hc.append(img)
    }else{
      hc.textContent='📕'
    }
    const id=reset(button('← Back',back),hero)
    current=b.path
    const keys=new Set(await data('text','getAllKeys'))
    if(id!==version)return
    const bar=el('div','','online-tools')
    const fav=button(isFav(b.path)?'♥ Favorite':'♡ Favorite',()=>{favorite(b);fav.textContent=isFav(b.path)?'♥ Favorite':'♡ Favorite'})
    bar.append(button('Read / resume',()=>open(b),'primary'),fav,button('Download all',()=>download(b,0,b.chapters.length-1)),button('Export saved EPUB',async()=>{
      const chapters=[]
      for(const c of b.chapters){
        const text=await data('text','get',key(b,c))
        if(text)chapters.push({title:c.title,text})
      }
      if(!chapters.length)throw Error('Download chapters before exporting.')
      if(await api('export',{title:b.title,chapters}))toast('EPUB saved')
    }))
    if(!['LibRead','EPUB','Gutenberg'].includes(b.p))bar.append(button('Check updates',async()=>{
      if(job)throw Error('Pause downloads first')
      const fresh=await api('details',{p:b.p,title:b.title,path:b.path,summary:b.summary,author:b.author})
      const known=new Set(b.chapters.map(c=>c.path))
      const added=fresh.chapters.filter(c=>!known.has(c.path))
      b.chapters.push(...added)
      await saveBook(b)
      toast(added.length+' new chapters')
    }))
    const remove=button('Remove',async()=>{
      if(job)throw Error('Pause downloads first')
      if(remove.textContent==='Remove'){remove.textContent='Confirm removal';return}
      const tx=(await db).transaction(['books','text'],'readwrite')
      tx.objectStore('books').delete(b.path)
      for(const c of b.chapters)tx.objectStore('text').delete(key(b,c))
      await new Promise((res,rej)=>{tx.oncomplete=res;tx.onabort=()=>rej(tx.error)})
      forget(b)
      await shelf()
    })
    const status=el('select')
    for(const name of ['Set status','Reading','Plan to read','Completed','On hold','Dropped'])status.add(new Option(name,name))
    status.value=b.status||'Set status'
    status.onchange=safe(async()=>{
      b.status=status.selectedIndex?status.value:''
      await data('books','put',b,b.path)
    })
    bar.append(status,remove)
    panel.append(el('p',b.summary),bar)
    const filter=el('input'),rows=el('div')
    filter.placeholder='Filter chapters'
    filter.oninput=()=>{for(const row of rows.children)row.hidden=!row.textContent.toLowerCase().includes(filter.value.toLowerCase())}
    const from=el('input'),to=el('input')
    for(const f of [from,to]){f.type='number';f.min=1;f.max=b.chapters.length}
    from.value=1;to.value=Math.min(10,b.chapters.length)
    const range=el('div','','online-tools')
    range.append(filter,from,el('span','to'),to,button('Save range',()=>{
      if(!from.value||!to.value||!from.checkValidity()||!to.checkValidity()||+from.value>+to.value)throw Error('Invalid chapter range')
      return download(b,+from.value-1,+to.value-1)
    }))
    panel.append(range,rows)
    b.chapters.forEach((c,i)=>{
      const row=button((i+1)+'    '+c.title,()=>open(b,i),'chapter-row')
      row.dataset.index=i
      if(keys.has(key(b,c)))row.classList.add('saved')
      rows.append(row)
    })
  }
  reset(el('h2','Discover'),el('p','Choose a provider and search, or browse its catalog.'),
    button('Browse catalog',search,'primary'))
}