const {load}=require('cheerio')

// Matches the Chromium inside Electron 33 so the browser window and the page fetches look the same
// to sites that tie a "you are human" clearance to the browser's identity.
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

// Page requests go through this function. The Electron main process swaps in Chromium's own
// network stack (session.fetch) so sites see the same client that loads them in a browser tab;
// outside Electron (tests) it stays on Node's fetch. This is not a bot-check bypass: a site
// that answers with a challenge page still fails (in the app, the main process opens a small
// window so the user can pass the site's own check once, then retries).
let fetchImpl=(...a)=>globalThis.fetch(...a)
function setFetch(fn){fetchImpl=typeof fn==='function'?fn:(...a)=>globalThis.fetch(...a)}
// Reads a cookie from the browser's cookie store (Electron main provides this).
let cookieReader=null
function setCookieReader(fn){cookieReader=typeof fn==='function'?fn:null}

// Cloudflare / bot-check pages: shown with a 403 or 503 instead of the real page.
const CHALLENGE=/<title>\s*(?:Just a moment|Attention Required|Checking your browser)|cf-chl-|challenge-platform|cf-browser-verification|cf_chl_opt|__cf_chl/i
const isChallenge=(text)=>CHALLENGE.test(String(text||'').slice(0,30000))

// [host, searchRoute, titleSelector, chapterSelector, contentSelector]
// The tuple drives the plain template providers; providers with custom pages are handled by name in search/details/read.
const madara=['','/?s=%s&post_type=wp-manga','.post-title a','.wp-manga-chapter a','.reading-content']
const providers={
  NovelBin:['novelping.com','/api-web/novels?limit=24&page=1&status=all&sort=SEARCH_KEYWORD&genre=ALL&keyword=%s'],
  NovelBuddy:['novelbuddy.me','/search?q=%s','.grid a[href^="/titles/"]','.chapter-list a','div.novel-tts-content'],
  WuxiaClick:['wuxia.click','/search/%s','div.grid a[href^="/novel/"]','',''],
  WuxiaBox:['www.wuxiabox.com','/list/all/all-onclick-1.html','li.novel-item a[title]','ul.chapter-list li a','div.chapter-content'],
  MtlNovel:['mtlnovel.me','/search/?keyword=%s','div.novel-box','p.update-box-chapter a','div.content.text-break'],
  ReadOnlineFreeBook:['readonlinefreebook.com','/','div.item','div.list_chapter div.list-page-novel table tbody tr td a','div.intro_novel div.content_novel'],
  NoBadNovel:['www.nobadnovel.com','/series?keyword=%s','.grid h4 a','.chapter-list a,.chapters-list a','div.text-base[class*="text-lg"],.chapter-content,article div.content,#chapter-content'],
  ReadNovelFull:['readnovelfull.com','/novel-list/search?keyword=%s','h3.novel-title a,.list-truyen h3 a','.list-chapter a','#chr-content'],
  SonicMTL:['www.sonicmtl.com','/?s=%s&post_type=wp-manga','article.m-card--search h3.m-card__title > a','.wp-manga-chapter a','.reader-body .text-left'],
  Hiraeth:['hiraethtranslation.com',...madara.slice(1)],
  Gutenberg:['www.gutenberg.org','/ebooks/search/?query=%s','li.booklink a.link'],
  LibRead:['libread.com','/search?searchkey=%s','h3.tit a','.ul-list5 a','div.txt'],
  RoyalRoad:['www.royalroad.com','/fictions/search?title=%s','.fiction-title a','#chapters td:first-child a','.chapter-content'],
  ScribbleHub:['www.scribblehub.com','/series-finder/?sf=1&sh=%s','.search_title a,a.fp_title','.toc_ol a','#chp_raw'],
  FreeWebNovel:['freewebnovel.com','/search?keyword=%s','h3.tit a','.ul-list5 a','div.txt'],
  MeioNovels:['meionovels.com',...madara.slice(1)],
  // SakuraNovel uses the "IndoWebNovel" theme (not Madara), so its pages are parsed by name below.
  SakuraNovel:['sakuranovel.id','/?s=%s','.flexbox2-content > a','.series-flexright li a','.entry-content'],
  NovelPhoenix:['novelphoenix.com','/search/?keyword=%s','li.novel-item a[title]','','div#content'],
  Wattpad:['www.wattpad.com','/search/%s','a.story-card','',''],
  WebNovel:['www.webnovel.com','/search?keywords=%s','','','']
}

// Extra hosts a provider legitimately talks to (its own API subdomain).
const EXTRA_HOSTS={NovelBuddy:['api.novelbuddy.me']}
// These sites only serve the cover at the size they publish, so never drop the -WxH suffix.
const KEEP_COVER_SIZE=new Set(['WuxiaBox'])
const COVER_SELECTORS=[
  '.summary_image img','.fixed-img img','.content-main-image img','.book-cover img','.novel-cover img',
  'figure.cover img','.kol-series-dossier__cover img','div.images img','meta[property="og:image"]','meta[name="twitter:image"]'
]
const SUMMARY_SELECTORS=[
  '.summary__content','.description','.wi_fic_desc','.m-desc .inner','.desc-wrap','.kol-series-dossier__prose','.novel-summary__body','[itemprop=description]'
]
const AUTHOR_SELECTORS=[
  '.author-content','.auth_name_fic','a[href*="/author/"]','a[href*="/novel-author/"]','div.author [itemprop=author]','.author a','[itemprop=creator]'
]

function check(p,url){
  const u=new URL(url)
  const ok=Object.hasOwn(providers,p)&&(u.origin==='https://'+providers[p][0]||(EXTRA_HOSTS[p]||[]).includes(u.hostname))
  if(!ok||u.username||u.password) throw Error('Unsupported source')
  return u.href
}
function fullsize(src,p){
  // ReadNovelFull / FreeWebNovel search lists use a tiny 200x89 banner crop; the same file exists as a proper 2:3 cover.
  if(p==='ReadNovelFull'||p==='FreeWebNovel') return src.replace(/\/thumb\/t-\d+x\d+\//,'/thumb/t-300x439/')
  return src.replace(/-(\d+)x(\d+)(?=\.(jpe?g|png|webp)(\?.*)?$)/i,'')
}
function imgSrc($img,p){
  const img=$img.first()
  if(!img.length)return null
  const src=(img.attr('data-src')||img.attr('data-lazy-src')||img.attr('data-original')||img.attr('src')||img.attr('content')||'').trim()
  if(!src||/^data:/i.test(src))return null
  return KEEP_COVER_SIZE.has(p)?src:fullsize(src,p)
}
function absUrl(src,base){
  try{return src?new URL(src,base).href:null}catch{return null}
}
function nearestImg($,a,p){
  let node=a
  for(let i=0;i<6&&node&&node.length;i++){
    const el0=node[0]
    if(!el0||el0.type==='root'||el0.name==='body'||el0.name==='html')break
    const img=node.find('img').first()
    if(img.length){const src=imgSrc(img,p);if(src)return src}
    node=node.parent()
  }
  return null
}
function firstText($,selectors,limit=3000){
  for(const sel of selectors){
    const t=$(sel).first().text().replace(/\s+/g,' ').trim()
    if(t)return t.slice(0,limit)
  }
  return ''
}
function pageCover($,base,p){
  for(const sel of COVER_SELECTORS){
    const url=absUrl(imgSrc($(sel),p),base)
    if(url)return url
  }
  return null
}
function fromNextData($){
  try{return JSON.parse($('#__NEXT_DATA__').html()||'null')}catch{return null}
}
function clean(s,limit=3000){
  return String(s||'').replace(/\s+/g,' ').trim().slice(0,limit)
}

// Session cookies per provider (some sites hand out a session on the homepage and
// expect it back, otherwise they answer 403).
const cookieJar={}
function cookieHeader(p){
  return Object.entries(cookieJar[p]||{}).map(([k,v])=>k+'='+v).join('; ')
}
function storeCookies(p,r){
  let list=[]
  try{list=r.headers.getSetCookie?r.headers.getSetCookie():[]}catch{}
  if(!list.length){const one=r.headers.get('set-cookie');if(one)list=[one]}
  for(const c of list){
    const kv=String(c).split(';')[0],i=kv.indexOf('=')
    if(i>0)(cookieJar[p]??={})[kv.slice(0,i).trim()]=kv.slice(i+1).trim()
  }
}

async function page(p,url,form,redirects=0,headers={},warm=false){
  const cookie=cookieHeader(p)
  const r=await fetchImpl(check(p,url),{redirect:'manual',signal:AbortSignal.timeout(25000),
    headers:{
      'User-Agent':UA,
      'Accept':'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language':'en-US,en;q=0.9',
      ...(form?{Origin:'https://'+providers[p][0],Referer:'https://'+providers[p][0]+'/'}:{}),
      ...(cookie?{Cookie:cookie}:{}),
      ...headers
    },
    ...(form?{method:'POST',body:new URLSearchParams(form)}:{})})
  storeCookies(p,r)
  // A 403 often just means "visit the homepage first": grab the session cookie and retry once.
  if(r.status===403&&!warm&&redirects<4){
    await r.body?.cancel()
    try{
      const home=await fetchImpl('https://'+providers[p][0]+'/',{redirect:'follow',signal:AbortSignal.timeout(15000),
        headers:{'User-Agent':UA,'Accept':'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8','Accept-Language':'en-US,en;q=0.9'}})
      storeCookies(p,home)
      await home.body?.cancel()
    }catch{}
    return page(p,url,form,0,headers,true)
  }
  if([301,302,303,307,308].includes(r.status)&&redirects<4&&r.headers.has('location')){
    await r.body?.cancel()
    return page(p,new URL(r.headers.get('location'),url).href,[307,308].includes(r.status)?form:null,redirects+1,headers,warm)
  }
  // arrayBuffer() works the same on Node fetch and Chromium's fetch.
  const buf=Buffer.from(await r.arrayBuffer())
  if(buf.length>16000000) throw Error('Page too large')
  const text=buf.toString('utf8')
  // A "verify you are human" page (Cloudflare and friends) is not the novel page.
  // In the app a small browser window opens for the check; searching this provider on its own
  // (or opening one of its novels) starts it. Hander never solves the check itself.
  if((!r.ok&&isChallenge(text))||/<title>\s*Just a moment/i.test(text)){
    const e=Error(p+' is asking for a browser check ("verify you are human"). Choose '+p+' as the source and search again — finish the check in the window that opens.')
    e.challenge=true
    throw e
  }
  if(!r.ok) throw Error(p+' returned HTTP '+r.status+'. Try another provider or retry later.')
  return text
}

// ---------------------------------------------------------------- WebNovel helpers
// WebNovel's JSON API wants the _csrfToken cookie it hands out on the homepage, both as a cookie
// (sent by the browser session) and as a query parameter.
async function webnovelToken(p='WebNovel'){
  const host='https://www.webnovel.com'
  const cached=()=>cookieJar[p]&&cookieJar[p]._csrfToken
  const fromStore=async()=>{
    if(cached()) return cached()
    if(cookieReader){ try{ const v=await cookieReader(host+'/', '_csrfToken'); if(v) return v }catch{} }
    return ''
  }
  let t=await fromStore()
  if(t) return t
  try{ await page(p,host+'/',undefined,0,{},true) }catch{}
  return await fromStore()
}
function webnovelCover(b){
  const id=b&&b.bookId
  const direct=b&&(b.bookCover||b.cover||b.bookCoverUrl||b.image)
  if(typeof direct==='string'&&/^https?:\/\//i.test(direct)) return direct
  return id?'https://img.webnovel.com/bookcover/'+encodeURIComponent(id)+'/600/600.jpg':null
}

// `selector` may be the link itself (a[href]) or a card that contains the link + cover.
function links($,selector,p,url,pick,coverPick){
  const found=new Map()
  $(selector).each((_,e)=>{
    const card=$(e)
    const holder=(card.attr('href')||card.attr('value'))?card:card.find('a[href]').first()
    const href=holder.attr('href')||holder.attr('value')
    const title=((pick?pick(card,holder):(holder.find('.title').first().text()||holder.attr('title')||holder.text()))||'').trim().replace(/\s+/g,' ')
    if(!href||!title||href.startsWith('#'))return
    try{
      const path=check(p,new URL(href,url))
      const cover=absUrl(coverPick?coverPick(card,holder):nearestImg($,card,p),url)
      if(!found.has(path))found.set(path,{p,title,path,cover})
    }catch{}
  })
  return [...found.values()]
}

async function search(p,q){
  const host=providers[p][0]
  const home='https://'+host
  if(p==='NovelBin'){
    const url=home+providers[p][1].replace('%s',encodeURIComponent(q)).replace('SEARCH_KEYWORD',q?'SEARCH_KEYWORD':'HOT')
    const json=JSON.parse(await page(p,url))
    return (json.items||[]).map(n=>({
      p,path:home+'/novel/'+encodeURIComponent(n.novel_id),
      title:n.novel_name,author:n.novel_author||'',
      cover:absUrl(n.novel_image||n.novel_cover||n.cover||n.image||n.novel_image_url||n.poster||'',home)||null,
      summary:load(n.novel_desc||'').text().slice(0,2000)
    }))
  }
  if(p==='NovelBuddy'){
    const url='https://api.novelbuddy.me/titles/search?page=1&limit=24&'+(q?'q='+encodeURIComponent(q):'sort=popular')
    const json=JSON.parse(await page(p,url))
    return ((json.data&&json.data.items)||[]).map(n=>({
      p,path:absUrl(n.url,home),title:n.name,author:'',cover:n.cover||null,
      summary:clean(n.summary,2000)
    }))
  }
  if(p==='WuxiaClick'){
    const url=home+(q?'/search/'+encodeURIComponent(q):'/browse?order_by=rating&page=1')
    const $=load(await page(p,url))
    return links($,'div.grid a[href^="/novel/"]',p,url,(c,h)=>h.find('h3').first().text(),(c,h)=>imgSrc(h.find('img'),p)).slice(0,60)
  }
  if(p==='WuxiaBox'){
    const html=q
      ?await page(p,home+'/e/search/index.php',{keyboard:q,show:'title',tempid:'1',tbname:'news'},0,{Referer:home+'/'})
      :await page(p,home+'/list/all/all-onclick-1.html')
    return links(load(html),'li.novel-item a[title]',p,home+'/').slice(0,60)
  }
  if(p==='MtlNovel'){
    const url=home+(q?'/search/?keyword='+encodeURIComponent(q):'/list/?page=1')
    const $=load(await page(p,url))
    return links($,'div.novel-box',p,url,(c,h)=>c.find('h3').first().text(),(c,h)=>imgSrc(c.find('img'),p)).slice(0,60)
  }
  if(p==='ReadOnlineFreeBook'){
    const url=home+(q?'/index/search/q/'+encodeURIComponent(q):'/')
    const $=load(await page(p,url))
    return links($,'div.item',p,url,(c,h)=>c.find('.title').text().replace(/\s*\([\d,]+ view\)\s*$/,''),(c,h)=>imgSrc(c.find('.images img'),p)).slice(0,60)
  }
  if(p==='SakuraNovel'){
    // "IndoWebNovel" theme: cards are .flexbox2-item (search) / .flexbox3-item (front page).
    const url=home+(q?'/page/1/?s='+encodeURIComponent(q):'/')
    const $=load(await page(p,url))
    return links($,'.flexbox2-item, .flexbox3-item, .popular .flexbox-item',p,url,
      (c,h)=>clean(c.find('.flexbox2-title span, .title a, .flexbox-title').first().text()||h.attr('title')),
      (c)=>imgSrc(c.find('img'),p)).slice(0,60)
  }
  if(p==='NovelPhoenix'){
    // Same engine as NovelFire: search page, or the popular listing when no search term is typed.
    const url=home+(q?'/search/?keyword='+encodeURIComponent(q).replace(/%20/g,'+')+'&page=1':'/genre-all/sort-popular/status-all/all-novel?page=1')
    const $=load(await page(p,url))
    return links($,'li.novel-item',p,url,
      (c,h)=>clean(h.attr('title')||c.find('h4, h5').first().text()),
      (c)=>imgSrc(c.find('img'),p)).slice(0,60)
  }
  if(p==='Wattpad'){
    // Wattpad's own story list API (api/v3): query=… for search, filter=hot for the front page.
    const params={limit:'30',offset:'0',language:'1',fields:'stories(id,title,cover)',...(q?{query:q}:{filter:'hot'})}
    const json=JSON.parse(await page(p,home+'/api/v3/stories?'+new URLSearchParams(params),undefined,0,{Accept:'application/json'}))
    return (json.stories||[]).filter(s=>s&&s.id&&s.title).map(s=>({p,path:home+'/story/'+s.id,title:clean(s.title),cover:absUrl(s.cover,home)||null}))
  }
  if(p==='WebNovel'){
    if(!q) return []
    let items=null
    try{
      const token=await webnovelToken(p)
      const url=home+'/go/pcm/search/result?'+new URLSearchParams({_csrfToken:token,keywords:q,type:'novel',pageIndex:'1'})
      const json=JSON.parse(await page(p,url,undefined,0,{Accept:'application/json, text/plain, */*',Referer:home+'/'}))
      items=(json&&json.data&&json.data.bookInfo&&json.data.bookInfo.bookItems)||null
    }catch(e){
      if(!e||!e.challenge) items=null; else throw e
    }
    if(Array.isArray(items))
      return items.filter(b=>b&&b.bookId&&b.bookName).map(b=>({p,path:home+'/book/'+encodeURIComponent(b.bookId),title:clean(b.bookName),author:clean(b.authorName||''),cover:webnovelCover(b),summary:clean(b.description||'',300)}))
    // Fallback: the website's own search results page.
    const url=home+'/search?keywords='+encodeURIComponent(q)
    const $=load(await page(p,url))
    return links($,'.search-result-container li',p,url,
      (c,h)=>clean(h.attr('data-bookname')||c.find('[data-bookname]').first().attr('data-bookname')||h.attr('title')||h.text()),
      (c)=>imgSrc(c.find('img'),p)).filter(x=>/\/book\//.test(x.path)).slice(0,40)
  }
  const route=providers[p][1]
  const url=home+(q||p==='Gutenberg'?route.replace('%s',encodeURIComponent(q)):p==='RoyalRoad'?'/fictions/best-rated':p==='ReadNovelFull'?'/novel-list/most-popular':p==='NoBadNovel'?'/series':'/')
  return links(load(await page(p,url)),providers[p][2],p,url).slice(0,60)
}

function paragraphs($,el){
  el.find('script,style,nav,button,iframe,.ads,.slot-frame,.reader-ad-skip,[hidden]').remove()
  el.find('br').replaceWith('\n')
  el.find('p,div,h1,h2,h3,li').after('\n')
  return el.text().split(/\n+/).map(s=>s.trim()).filter(Boolean)
}

// Genres / tags shown on the novel info page: the usual genre and tag link lists on the page.
function genresFrom($){
  const out=[], seen=new Set()
  const push=(t)=>{
    t=clean(t,40); if(!t||t.length<2||t.length>34) return
    if(/^(all|genre|genres|tags?|show more|more|view more|see all)$/i.test(t)) return
    const k=t.toLowerCase(); if(seen.has(k)) return
    seen.add(k); out.push(t)
  }
  $('.genres-content a,.manga-genre a,.genres a,.genre a,.tags a,.tags-list a,.series-genres a,.series_tags a,.wi_fic_genre,.genre-li a,a[href*="/genre/"],a[href*="/genero/"],a[href*="/genres/"],a[href*="/genre-"]').each((_,e)=>{push($(e).text())})
  return out.slice(0,10)
}

async function details(book){
  const {p,path,title}=book
  const host=providers[p][0],home='https://'+host

  if(p==='NovelBin'){
    const url=path.replace('/novel/','/api-web/novels/')+'/chapters'
    const chapters=JSON.parse(await page(p,url+'?sort=asc')).items
      .filter(c=>!c.premium_content&&!c.platinum_content&&!c.coin_price)
      .map(c=>({title:c.chapter_name,path:url+'/'+encodeURIComponent(c.chapter_id)}))
    if(!chapters.length)throw Error('No free chapters')
    return {...book,chapters}
  }

  if(p==='NovelBuddy'){
    const $=load(await page(p,path))
    const meta=fromNextData($)?.props?.pageProps?.initialManga
    if(!meta||!meta.id)throw Error('NovelBuddy page changed')
    const chapters=(JSON.parse(await page(p,'https://api.novelbuddy.me/titles/'+encodeURIComponent(meta.id)+'/chapters')).data?.chapters||[])
      .map(c=>({title:c.name,path:absUrl(c.url,home)}))
      .reverse()
    if(!chapters.length)throw Error('No readable chapters found. The source may have changed.')
    const nbTags=(Array.isArray(meta.genres)?meta.genres.map(g=>clean(g&&(g.name||g),40)).filter(Boolean):[]).concat(Array.isArray(meta.tags)?meta.tags.map(t=>clean(t&&(t.name||t),40)).filter(Boolean):[])
    return {...book,p,path,title:meta.name||title,summary:clean(meta.summary||book.summary),
      author:(meta.authors||[]).map(a=>a.name).filter(Boolean).join(', '),
      cover:meta.cover||book.cover||null,tags:(nbTags.length?[...new Set(nbTags)].slice(0,10):genresFrom($)),chapters}
  }

  if(p==='WuxiaClick'){
    const $=load(await page(p,path))
    const data=fromNextData($)?.props?.pageProps
    const novel=data?.novel
    if(!novel||!novel.slug)throw Error('WuxiaClick page changed')
    const total=novel.chapterCount||0
    if(!total)throw Error('No chapters listed')
    const names=new Map((data.toc?.items||[]).map(i=>[i.number,i.title]))
    const chapters=[]
    for(let number=novel.firstChapterNumber||1;chapters.length<total;number++){
      chapters.push({title:names.get(number)||'Chapter '+number,path:home+'/chapter/'+novel.slug+'-'+number})
    }
    const cover=novel.coverKey?'https://cdn.wuxiaworld.eu/'+novel.coverKey+'-480.webp':null
    return {...book,p,path,title:novel.title||title,summary:clean(novel.description||book.summary),
      author:novel.author?.name||book.author||'',cover:cover||pageCover($,path,p)||book.cover||null,chapters}
  }

  if(p==='WuxiaBox'){
    const $=load(await page(p,path))
    const name=firstText($,['h1.novel-title'],300)
    if(!name)throw Error('WuxiaBox page changed')
    const slug=path.split('/').pop().split('.html')[0]
    const chapters=[]
    const fyUrl=n=>home+'/e/extend/fy.php?page='+n+'&wjm='+encodeURIComponent(slug)+'&X-Requested-With=XMLHttpRequest'
    const fy=async n=>load(await page(p,fyUrl(n),undefined,0,{'X-Requested-With':'XMLHttpRequest',Referer:path}))
    const firstPage=await fy(0)
    // Pagination links tell us how many pages exist; cap huge serials so a book never queues thousands of requests.
    let pages=1
    firstPage('a[href*="fy.php?page="]').each((_,e)=>{const m=(firstPage(e).attr('href')||'').match(/page=(\d+)/);if(m)pages=Math.max(pages,+m[1]+1)})
    for(let n=0;n<Math.min(pages,120);n++){
      const page$=n===0?firstPage:await fy(n)
      const batch=links(page$, 'ul.chapter-list li a', p, path, (c,h)=>h.find('strong.chapter-title').text()||h.text())
      if(!batch.length)break
      chapters.push(...batch)
    }
    if(!chapters.length)throw Error('No readable chapters found. The source may have changed.')
    return {...book,p,path,title:name,
      summary:firstText($,['div.summary','div.desc','#intro'],3000).replace(/^Summary\s*/i,'')||clean($('meta[itemprop=description]').attr('content')),
      author:firstText($,['div.author [itemprop=author]','div.author a'],200),
      cover:pageCover($,path,p)||book.cover||null,chapters}
  }

  if(p==='MtlNovel'){
    const html=await page(p,path)
    const $=load(html)
    const name=firstText($,['h5'],300)||title
    const slug=clean(html.match(/\?slug=([^'&"]+)/)?.[1]||path.split('/info/').pop().replace(/\/+$/,''),200)
    const chapters=links(load(await page(p,home+'/ajax/chapters/?slug='+encodeURIComponent(slug),undefined,0,{Referer:path})),'p.update-box-chapter a',p,path)
    if(!chapters.length)throw Error('No readable chapters found. The source may have changed.')
    const author=clean(clean($('div.m-card li').filter((i,e)=>$(e).text().includes('Author')).first().text(),400).replace(/^.*?Author\s*:?\s*/i,''),200)
    return {...book,p,path,title:name,
      summary:clean($('div.m-card.text-break').first().text().replace(/^\s*Novel Summary\s*/i,'')),
      author:author||book.author||'',cover:pageCover($,path,p)||book.cover||null,chapters}
  }

  if(p==='ReadOnlineFreeBook'){
    const $=load(await page(p,path))
    const chapters=links($,providers[p][3],p,path,(c,h)=>h.text().replace(/^Read\s+/i,''))
    if(!chapters.length)throw Error('No readable chapters found. The source may have changed.')
    const author=clean(clean($('div.desc').text(),400).match(/Author\s*:\s*(.+?)\s*(?:Category|Series|Published|Status|$)/i)?.[1],200)
    return {...book,p,path,title:firstText($,['div.title'],300)||title,
      summary:'',author:author||book.author||'',
      cover:pageCover($,path,p)||book.cover||null,tags:genresFrom($),chapters}
  }

  if(p==='Wattpad'){
    const id=(path.match(/\/story\/(\d+)/)||path.match(/\/(\d{4,})/)||[])[1]
    if(!id) throw Error('Wattpad link not recognised')
    const d=JSON.parse(await page(p,home+'/api/v3/stories/'+id,undefined,0,{Accept:'application/json'}))
    if(!d||!d.title) throw Error('Wattpad story not found')
    const chapters=(d.parts||[]).filter(x=>x&&x.id&&!x.draft)
      .map((x,i)=>({title:clean(x.title)||('Part '+(i+1)),path:home+'/apiv2/storytext?id='+x.id}))
    if(!chapters.length) throw Error('No readable chapters found. The source may have changed.')
    return {...book,p,path:home+'/story/'+id,title:clean(d.title)||title,
      summary:clean(d.description),author:clean(d.user&&d.user.name)||book.author||'',
      cover:absUrl(d.cover,home)||book.cover||null,
      tags:(Array.isArray(d.tags)?d.tags.map(t=>clean(t,40)).filter(Boolean).slice(0,10):[]),chapters}
  }

  if(p==='SakuraNovel'){
    // "IndoWebNovel" theme (not Madara): .series-title, .series-flexright chapter list, .series-synops.
    const $=load(await page(p,path))
    const name=firstText($,['.series-title h2','.series-titlex h2','h1.entry-title','h1'],300)||title
    const syn=$('.series-synops').first().clone()
    syn.find('div').remove()
    const summary=clean(syn.text())||clean($('meta[name="description"]').attr('content')||$('meta[property="og:description"]').attr('content'))
    let author=''
    const pickAuthor=(sel)=>{
      let out=''
      $(sel).each((_,e)=>{
        if(out) return
        const li=$(e), t=clean(li.text(),300)
        if(!/author/i.test(t)||t.length>90) return
        const rest=clean(t.replace(/^.*?author\s*:?\s*/i,''),200)
        if(rest&&!/^(status|type|genres?|rating|language|country)\b/i.test(rest)){out=rest;return}
        const alt=clean(li.find('span, a').map((i,el)=>clean($(el).text(),200)).get().filter(x=>x&&!/^author\b/i.test(x)).join(' '),200)
        if(alt) out=alt
      })
      return out
    }
    author=pickAuthor('.series-infolist li')||pickAuthor('.series-info li, .m-info li')
    let chapters=links($,'.series-flexright li a, .flexch-infoz > a',p,path,
      (c,h)=>clean(h.find('span').not('.date').first().text()||h.attr('title')||h.text()))
    chapters.reverse()
    if(!chapters.length) throw Error('No readable chapters found. The source may have changed.')
    return {...book,p,path,title:name,summary:summary||book.summary||'',author:author||book.author||'',
      cover:absUrl(imgSrc($('.series-thumb img'),p),path)||pageCover($,path,p)||book.cover||null,tags:genresFrom($),chapters}
  }

  if(p==='NovelPhoenix'){
    // Same engine as NovelFire: .novel-info header, chapters via listChapterDataAjax.
    const $=load(await page(p,path))
    const name=firstText($,['div.novel-info h1.novel-title','h1.novel-title','h1'],300)||title
    const cover=absUrl(imgSrc($('figure.cover img'),p),path)||pageCover($,path,p)||book.cover||null
    const author=firstText($,['div.novel-info div.author a','div.novel-info div.author','div.author a'],200)||book.author||''
    const summary=clean($('meta[itemprop=description]').attr('content')||$('div.summary > div').first().text()||$('meta[name="description"]').attr('content'),3000)
    const postId=clean($('a#novel-report').attr('report-post_id')||$('#novel-report').attr('data-post-id')||'',40)
    let chapters=[]
    if(postId){
      const slug=path.replace(/\/+$/,'').split('/').pop()
      const params=new URLSearchParams({draw:'1','columns[0][data]':'n_sort','columns[0][name]':'cmm_posts_detail.n_sort','columns[0][searchable]':'true','columns[0][orderable]':'true','columns[0][search][value]':'','columns[0][search][regex]':'false','columns[1][data]':'bookmark_created_at','columns[1][name]':'bookmark_chapters.created_at','columns[1][searchable]':'false','columns[1][orderable]':'true','columns[1][search][value]':'','columns[1][search][regex]':'false','order[0][column]':'0','order[0][dir]':'asc','order[0][name]':'cmm_posts_detail.n_sort',start:'0',length:'-1','search[value]':'','search[regex]':'false',post_id:postId,only_bookmark:'false'})
      try{
        const json=JSON.parse(await page(p,home+'/ajax/listChapterDataAjax?'+params,undefined,0,{Accept:'application/json, text/javascript, */*; q=0.01','X-Requested-With':'XMLHttpRequest',Referer:path}))
        chapters=(json.data||[]).filter(x=>x&&x.n_sort!=null)
          .map(x=>({title:'Ch '+x.n_sort+'. '+clean(x.title||''),path:home+'/novel/'+encodeURIComponent(slug)+'/chapter-'+x.n_sort}))
      }catch(e){ if(e&&e.challenge) throw e; chapters=[] }
    }
    if(!chapters.length) chapters=links($,'.chapter-list a, ul.novel-list li.novel-item a, ul.chapters li a',p,path)
    if(!chapters.length) throw Error('No readable chapters found. The source may have changed.')
    return {...book,p,path,title:name,summary:summary||book.summary||'',author,cover,tags:genresFrom($),chapters}
  }

  if(p==='WebNovel'){
    const bookId=(path.match(/\/book\/(?:[^/]*_)?(\d+)/)||[])[1]
    if(!bookId) throw Error('WebNovel link not recognised')
    const base=home+'/book/'+bookId
    let name=title,author='',summary='',cover=null
    // The reader's JSON endpoint with chapterId=0 returns the book header (name, author, description).
    try{
      const token=await webnovelToken(p)
      const api=home+'/go/pcm/chapter/getContent?'+new URLSearchParams({_csrfToken:token,bookId,chapterId:'0',encryptType:'3',_fsae:'0'})
      const j=JSON.parse(await page(p,api,undefined,0,{Accept:'application/json, text/plain, */*',Referer:base}))
      const bi=(j&&j.data&&j.data.bookInfo)||{}
      if(bi.bookName) name=clean(bi.bookName)
      if(bi.authorName) author=clean(bi.authorName,200)
      else if(Array.isArray(bi.authorItems)) author=clean(bi.authorItems.map(x=>x&&x.name).filter(Boolean).join(', '),200)
      summary=clean(bi.description||bi.bookDesc||'',3000)
      cover=webnovelCover({...bi,bookId})
    }catch(e){ if(e&&e.challenge) throw e }
    // Every chapter is listed, free or paid — paid ones simply have no readable text later.
    const $=load(await page(p,base+'/catalog'))
    const seen=new Set(), chapters=[]
    $('.j_catalog_list li, .volume-item li').each((_,e)=>{
      const li=$(e), a=li.find('a[href]').first(), href=a.attr('href')
      if(!href) return
      const abs=absUrl(href,base+'/')
      if(!abs||!abs.startsWith(home+'/book/')||seen.has(abs)) return
      const cid=clean(li.attr('data-report-cid')||'')||(abs.match(/_(\d+)\/?$/)||[])[1]||''
      if(!cid) return
      seen.add(abs)
      chapters.push({title:clean(a.attr('title')||a.text())||('Chapter '+(chapters.length+1)),path:abs})
    })
    if(!chapters.length) throw Error('No readable chapters found. The source may have changed.')
    if(!name||name===title) name=firstText($,['.book-title h1','h1.book-title','h1'],300)||title
    if(!summary) summary=clean($('meta[name="description"]').attr('content')||$('meta[property="og:description"]').attr('content'),3000)
    return {...book,p,path,title:name,summary:summary||book.summary||'',author:author||book.author||'',
      cover:cover||pageCover($,path,p)||book.cover||null,chapters}
  }

  const $=load(await page(p,path))
  let summary=firstText($,SUMMARY_SELECTORS)||clean($('meta[name="description"]').attr('content')||$('meta[property="og:description"]').attr('content'))
  // SonicMTL opens its synopsis with a site notice ("You are reading “…” on www.sonicmtl.com. Description:").
  if(p==='SonicMTL') summary=clean(summary.replace(/^You are reading\b[\s\S]*?Description:\s*/i,''),3000)
  let author=firstText($,AUTHOR_SELECTORS,200)
  let chapters=links($,providers[p][3]||'none',p,path)
  if(p==='Gutenberg'){
    const authorRow=clean($('tr').filter((i,e)=>/^\s*Author\b/i.test(clean($(e).text(),200))).first().text(),200)
    if(authorRow)author=authorRow.replace(/^Author\s*:?\s*/i,'')
    const id=path.match(/ebooks\/(\d+)/)[1]
    const url='https://www.gutenberg.org/cache/epub/'+id+'/pg'+id+'.txt'
    const raw=(await page(p,url)).replace(/\r/g,'').replace(/^[\s\S]*?\*\*\* START OF [^\n]*\n/i,'').split(/\*\*\* END OF /i)[0]
    chapters=[]
    let block=[]
    for(const para of raw.split(/\n\s*\n/)){
      if(block.length&&block.join('').length>7000){chapters.push(block);block=[]}
      if(para.trim()) block.push(para.trim().replace(/\n/g,' '))
    }
    if(block.length) chapters.push(block)
    chapters=chapters.map((text,i)=>({path:url+'#'+i,title:'Part '+(i+1),text}))
  }else if(p==='ReadNovelFull'){
    const id=$('#rating').attr('data-novel-id')||$('#chapter-archive').attr('data-novel-id')
    if(id) chapters=links(load(await page(p,home+'/ajax/chapter-archive?novelId='+encodeURIComponent(id))),'.list-chapter a',p,path)
  }else if(p==='LibRead'){
    const pages=links($,'select option',p,path).filter(x=>x.path.startsWith(path))
    if(pages.length) chapters=pages.map(x=>({...x,range:true}))
  }else if(p==='ScribbleHub'){
    const id=path.match(/series\/(\d+)/)[1]
    const html=await page(p,home+'/wp-admin/admin-ajax.php',{action:'wi_getreleases_pagination',pagenum:1,mypostid:id})
    chapters=links(load(html),'.toc_ol a',p,path).reverse()
  }else if(p==='FreeWebNovel'){
    const aid=$('[data-articleid]').attr('data-articleid'),acode=path.split('/').filter(Boolean).pop()
    if(aid){
      const data=JSON.parse(await page(p,home+'/api/chapterlist.php',{aid,acode,cid:1}))
      chapters=links(load(data.html),'option',p,path+'/')
    }
  }else if(providers[p][3]===madara[3]) {
    if(!chapters.length) chapters=links(load(await page(p,path.replace(/\/?$/,'/ajax/chapters/'),{})),madara[3],p,path)
    chapters.reverse()
  }
  if(!chapters.length) throw Error('No readable chapters found. The source may have changed.')
  return {...book,p,path,title,summary:summary||book.summary||'',author:author||book.author||'',
    cover:pageCover($,path,p)||book.cover||null,tags:genresFrom($),chapters}
}

async function read(p,c){
  if(c.text)return c.text
  if(p==='NovelBin'){
    const info=JSON.parse(await page(p,c.path)).item.chapterInfo
    if(!info.chapter_content||info.premium_content||info.platinum_content||info.coin_price)throw Error('Chapter unavailable')
    const doc=load(info.chapter_content)
    return paragraphs(doc,doc('body'))
  }
  if(p==='WuxiaClick'){
    const $=load(await page(p,c.path))
    const paras=fromNextData($)?.props?.pageProps?.data?.chapter?.paragraphs
    if(Array.isArray(paras)&&paras.length)return paras.map(s=>String(s).trim()).filter(Boolean)
    const text=paragraphs($,$('main article, article').first())
    if(text.length)return text
    throw Error('Chapter unavailable or restricted')
  }
  if(p==='WuxiaBox'){
    const $=load(await page(p,c.path))
    const el=$('div.chapter-content').first()
    el.find('img,script,style,div[align=center]').remove()
    const text=paragraphs($,el)
    if(text.length)return text
    throw Error('Chapter unavailable or restricted')
  }
  if(p==='SonicMTL'){
    // Custom Madara child theme: chapter text sits in .reader-body .text-left.
    const $=load(await page(p,c.path))
    for(const sel of ['.reader-body .text-left','.reader-body','.reading-content']){
      const text=paragraphs($,$(sel).first())
      if(text.length)return text
    }
    throw Error('Chapter unavailable or restricted')
  }
  if(p==='Wattpad'){
    // The storytext endpoint returns the whole chapter as an HTML fragment of paragraphs.
    const doc=load(await page(p,c.path))
    const body=doc('body')
    body.find('script,style,ins,noscript,iframe').remove()
    body.find('img').filter((i,e)=>!String(doc(e).attr('src')||'').trim()).remove()
    const text=paragraphs(doc,body)
    if(text.length) return text
    throw Error('Chapter unavailable or restricted')
  }
  if(p==='SakuraNovel'){
    const $=load(await page(p,c.path))
    $('script,style,ins,noscript').remove()
    const PROMO='Baca novel lain di sakuranovel'
    const fromEl=(el)=>{
      if(!el||!el.length) return []
      el.find('p').filter((i,e)=>$(e).text().includes(PROMO)).remove()
      return paragraphs($,el)
    }
    // 1) themed chapter body, 2) markdown-style paragraphs, 3) the block between the two nav bars.
    for(const sel of ['.tldariinggrissendiribrojangancopy .entry-content','.entry-content']){
      const t=fromEl($(sel).first())
      if(t.length) return t
    }
    const md=$('p.ds-markdown-paragraph').filter((i,e)=>!$(e).text().includes(PROMO))
    if(md.length){
      const t=md.map((i,e)=>clean($(e).text())).get().filter(Boolean)
      if(t.length) return t
    }
    const leg=$('.entry-pagination').first().nextUntil('.entry-pagination')
      .filter((i,e)=>{const s=$(e);return !!s.text().trim()||s.find('img').length>0}).first()
    const lt=fromEl(leg)
    if(lt.length) return lt
    throw Error('Chapter unavailable or restricted')
  }
  if(p==='NovelPhoenix'){
    const $=load(await page(p,c.path))
    const el=$('div#content').first()
    el.find('img[src*="disable-blocker"]').remove()
    let text=paragraphs($,el)
    const chTitle=clean($('span.chapter-title').first().text())
    if(text.length&&chTitle&&text[0].toLowerCase()!==chTitle.toLowerCase()) text=[chTitle,...text]
    if(text.length) return text
    throw Error('Chapter unavailable or restricted')
  }
  if(p==='WebNovel'){
    const $=load(await page(p,c.path))
    for(const sel of ['.cha-words','.cha-content','.j_chapterContent','#chaptercontent']){
      const text=paragraphs($,$(sel).first())
      if(text.length) return text
    }
    // Paid (VIP) chapters have no text in the page. Try the JSON endpoint once in case only the page is empty.
    const m=c.path.match(/\/book\/(?:[^/]*_)?(\d+)\/[^/]*_(\d+)/)
    if(m){
      try{
        const token=await webnovelToken(p)
        const api=home+'/go/pcm/chapter/getContent?'+new URLSearchParams({_csrfToken:token,bookId:m[1],chapterId:m[2],encryptType:'3',_fsae:'0'})
        const j=JSON.parse(await page(p,api,undefined,0,{Accept:'application/json, text/plain, */*',Referer:c.path}))
        const info=(j&&j.data&&j.data.chapterInfo)||{}
        const html=info.content||(Array.isArray(info.contents)?info.contents.map(x=>x&&x.content).filter(Boolean).join(''):'')
        if(html){ const doc=load(html); const text=paragraphs(doc,doc('body')); if(text.length) return text }
      }catch(e){ if(e&&e.challenge) throw e }
    }
    throw Error('This chapter is paid on WebNovel and cannot be read here')
  }
  const $=load(await page(p,c.path))
  if(c.range){
    const list=links($,'.ul-list5 a',p,c.path)
    if(!list.length)throw Error('No chapter links in this range')
    return list
  }
  const text=paragraphs($,$(providers[p][4]).first())
  if(!text.length) throw Error('Chapter unavailable or restricted')
  return text
}
function providerIcon(p){
  return Object.hasOwn(providers,p)?'https://www.google.com/s2/favicons?sz=64&domain='+providers[p][0]:null
}
module.exports={providers,search,details,read,paragraphs,providerIcon,setFetch,setCookieReader,UA}
