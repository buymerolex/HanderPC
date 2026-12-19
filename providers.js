const {load}=require('cheerio')
const madara=['','/?s=%s&post_type=wp-manga','.post-title a','.wp-manga-chapter a','.reading-content']
const providers={
  NovelBin:['novelping.com','/api-web/novels?limit=24&page=1&status=all&sort=SEARCH_KEYWORD&genre=ALL&keyword=%s'],
  NoBadNovel:['www.nobadnovel.com','/series?keyword=%s','.grid h4 a','.chapter-list a,.chapters-list a','div.text-base[class*="text-lg"],.chapter-content,article div.content,#chapter-content'],
  ReadNovelFull:['readnovelfull.com','/novel-list/search?keyword=%s','h3.novel-title a,.list-truyen h3 a','.list-chapter a','#chr-content'],
  SonicMTL:['www.sonicmtl.com',...madara.slice(1)],
  Hiraeth:['hiraethtranslation.com',...madara.slice(1)],
  Gutenberg:['www.gutenberg.org','/ebooks/search/?query=%s','li.booklink a.link'],
  LibRead:['libread.com','/search?searchkey=%s','h3.tit a','.ul-list5 a','div.txt'],
  RoyalRoad:['www.royalroad.com','/fictions/search?title=%s','.fiction-title a','#chapters td:first-child a','.chapter-content'],
  ScribbleHub:['www.scribblehub.com','/series-finder/?sf=1&sh=%s','.search_title a,a.fp_title','.toc_ol a','#chp_raw'],
  FreeWebNovel:['freewebnovel.com','/search?keyword=%s','h3.tit a','.ul-list5 a','div.txt'],
  MeioNovels:['meionovels.com',...madara.slice(1)],
  SakuraNovel:['sakuranovel.id',...madara.slice(1)]
}
function check(p,url){
  const u=new URL(url)
  if(!Object.hasOwn(providers,p)||u.origin!=='https://'+providers[p][0]||u.username||u.password) throw Error('Unsupported source')
  return u.href
}
function fullsize(src){
  return src.replace(/-(\d+)x(\d+)(?=\.(jpe?g|png|webp)(\?.*)?$)/i,'')
}
function nearestImg($,a){
  let node=a
  for(let i=0;i<6&&node&&node.length;i++){
    const el0=node[0]
    if(!el0||el0.type==='root'||el0.name==='body'||el0.name==='html')break
    const img=node.find('img').first()
    if(img.length){
      const src=img.attr('data-src')||img.attr('data-lazy-src')||img.attr('data-original')||img.attr('src')
      if(src&&!src.startsWith('data:'))return fullsize(src)
    }
    node=node.parent()
  }
  return null
}
async function page(p,url,form,redirects=0){
  const r=await fetch(check(p,url),{redirect:'manual',signal:AbortSignal.timeout(25000),
    headers:{
      'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept':'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language':'en-US,en;q=0.9'
    },
    ...(form?{method:'POST',body:new URLSearchParams(form)}:{})})
  if([301,302,303,307,308].includes(r.status)&&redirects<4&&r.headers.has('location')){
    await r.body?.cancel()
    return page(p,new URL(r.headers.get('location'),url).href,[307,308].includes(r.status)?form:null,redirects+1)
  }
  if(!r.ok) throw Error(p+' returned HTTP '+r.status+'. Try another provider or retry later.')
  let size=0, chunks=[]
  for await(const c of r.body){
    if((size+=c.length)>16000000) throw Error('Page too large')
    chunks.push(c)
  }
  return Buffer.concat(chunks).toString()
}
function links($,selector,p,url){
  const found=new Map()
  $(selector).each((_,e)=>{
    const a=$(e), href=a.attr('href')||a.attr('value')
    const title=(a.find('.title').first().text()||a.text()||a.attr('title')||'').trim().replace(/\s+/g,' ')
    if(!href||!title||href.startsWith('#'))return
    try{
      const path=check(p,new URL(href,url))
      let cover=null
      try{const c=nearestImg($,a); if(c)cover=new URL(c,url).href}catch{}
      found.set(path,{p,title,path,cover})
    }catch{}
  })
  return [...found.values()]
}
async function search(p,q){
  const [host,route,selector]=providers[p]
  if(p==='NovelBin'){
    const url='https://'+host+route.replace('%s',encodeURIComponent(q)).replace('SEARCH_KEYWORD',q?'SEARCH_KEYWORD':'HOT')
    const json=JSON.parse(await page(p,url))
    // TODO: one-time debug — remove after confirming the cover key
    if(!globalThis.__nbLogged){globalThis.__nbLogged=true;console.log('NovelBin item[0]:',JSON.stringify(json.items[0]))}
    return json.items.map(n=>({
      p,path:'https://'+host+'/novel/'+encodeURIComponent(n.novel_id),
      title:n.novel_name,author:n.novel_author,
      cover:n.novel_image||n.novel_cover||n.cover||n.image||null,
      summary:load(n.novel_desc||'').text().slice(0,2000)
    }))
  }
  const url='https://'+host+(q||p==='Gutenberg'?route.replace('%s',encodeURIComponent(q)):p==='RoyalRoad'?'/fictions/best-rated':p==='ReadNovelFull'?'/novel-list/most-popular':p==='NoBadNovel'?'/series':'/')
  return links(load(await page(p,url)),selector,p,url).slice(0,60)
}
function paragraphs($,el){
  el.find('script,style,nav,button,iframe,.ads,.slot-frame,.reader-ad-skip,[hidden]').remove()
  el.find('br').replaceWith('\n')
  el.find('p,div,h1,h2,h3,li').after('\n')
  return el.text().split(/\n+/).map(s=>s.trim()).filter(Boolean)
}
async function details(book){
  const {p,path,title}=book
  if(p==='NovelBin'){
    const url=path.replace('/novel/','/api-web/novels/')+'/chapters'
    const chapters=JSON.parse(await page(p,url+'?sort=asc')).items
      .filter(c=>!c.premium_content&&!c.platinum_content&&!c.coin_price)
      .map(c=>({title:c.chapter_name,path:url+'/'+encodeURIComponent(c.chapter_id)}))
    if(!chapters.length)throw Error('No free chapters')
    return {...book,chapters}
  }
  const $=load(await page(p,path))
  const summary=$('.summary__content,.description,.wi_fic_desc,.m-desc .inner,[itemprop=description]').first().text().trim().slice(0,3000)
  const author=$('.author-content,.auth_name_fic,a[href*="/author/"],[itemprop=creator]').first().text().trim()
  let chapters=links($,providers[p][3]||'none',p,path)
  if(p==='Gutenberg'){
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
    if(id) chapters=links(load(await page(p,'https://readnovelfull.com/ajax/chapter-archive?novelId='+encodeURIComponent(id))),'.list-chapter a',p,path)
  }else if(p==='LibRead'){
    const pages=links($,'select option',p,path).filter(x=>x.path.startsWith(path))
    if(pages.length) chapters=pages.map(x=>({...x,range:true}))
  }else if(p==='ScribbleHub'){
    const id=path.match(/series\/(\d+)/)[1]
    const html=await page(p,'https://www.scribblehub.com/wp-admin/admin-ajax.php',{action:'wi_getreleases_pagination',pagenum:1,mypostid:id})
    chapters=links(load(html),'.toc_ol a',p,path).reverse()
  }else if(p==='FreeWebNovel'){
    const aid=$('[data-articleid]').attr('data-articleid'),acode=path.split('/').filter(Boolean).pop()
    if(aid){
      const data=JSON.parse(await page(p,'https://freewebnovel.com/api/chapterlist.php',{aid,acode,cid:1}))
      chapters=links(load(data.html),'option',p,path+'/')
    }
  }else if(providers[p][3]===madara[3]) {
    if(!chapters.length) chapters=links(load(await page(p,path.replace(/\/?$/,'/ajax/chapters/'),{})),madara[3],p,path)
    chapters.reverse()
  }
  if(!chapters.length) throw Error('No readable chapters found. The source may have changed.')
  return {...book,p,path,title,summary,author,chapters}
}
async function read(p,c){
  if(c.text)return c.text
  if(p==='NovelBin'){
    const info=JSON.parse(await page(p,c.path)).item.chapterInfo
    if(!info.chapter_content||info.premium_content||info.platinum_content||info.coin_price)throw Error('Chapter unavailable')
    const doc=load(info.chapter_content)
    return paragraphs(doc,doc('body'))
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
module.exports={providers,search,details,read,paragraphs,providerIcon}