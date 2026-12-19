const {unzipSync,zipSync,strToU8,strFromU8}=require('fflate')
const {load}=require('cheerio')
const {paragraphs}=require('./providers')
const xml=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function pack({title,chapters}){
  const files={mimetype:[strToU8('application/epub+zip'),{level:0}]}
  const add=(name,s)=>files[name]=strToU8('<?xml version="1.0" encoding="utf-8"?>'+s)
  add('META-INF/container.xml','<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
  const html=(t,s)=>'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>'+xml(t)+'</title></head><body>'+s+'</body></html>'
  let items='',spine='',nav=''
  chapters.forEach(({title,text},i)=>{
    add(i+'.xhtml',html(title,'<h2>'+xml(title)+'</h2>'+text.map(t=>'<p>'+xml(t)+'</p>').join('')))
    items+='<item id="c'+i+'" href="'+i+'.xhtml" media-type="application/xhtml+xml"/>'
    spine+='<itemref idref="c'+i+'"/>'
    nav+='<li><a href="'+i+'.xhtml">'+xml(title)+'</a></li>'
  })
  add('nav.xhtml',html(title,'<nav epub:type="toc"><ol>'+nav+'</ol></nav>'))
  add('book.opf','<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>'+xml(title)+'</dc:title><dc:identifier id="uid">urn:uuid:'+require('crypto').randomUUID()+'</dc:identifier><dc:language>und</dc:language><meta property="dcterms:modified">'+new Date().toISOString().slice(0,19)+'Z</meta></metadata><manifest><item properties="nav" id="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>'+items+'</manifest><spine>'+spine+'</spine></package>')
  return zipSync(files)
}
function unpack(bytes){
  let total=0
  const files=unzipSync(bytes,{filter:f=>{
    if(!/\.(xml|opf|x?html?|xht)$/i.test(f.name))return false
    if((total+=f.originalSize)>64000000)throw Error('EPUB text exceeds 64 MB')
    return true
  }})
  const parse=name=>load(strFromU8(files[name]),{xml:true})
  const opf=parse('META-INF/container.xml')('rootfile').attr('full-path')
  const $=parse(opf), items=new Map(), chapters=[]
  const path='epub:'+require('crypto').createHash('sha256').update(bytes).digest('hex')
  $('item').each((_,e)=>items.set(e.attribs.id,e.attribs.href))
  $('itemref').each((i,e)=>{
    const file=decodeURIComponent(new URL(items.get(e.attribs.idref),'https://book/'+opf).pathname.slice(1))
    if(!files[file])return
    const doc=parse(file),title=doc('h1,h2,h3').first().text().trim()||'Section '+(i+1)
    const text=paragraphs(doc,doc('body'))
    if(text.length) chapters.push({path:path+'#'+i,title,text})
  })
  if(!chapters.length) throw Error('No readable EPUB text')
  return {title:$('dc\\:title').first().text()||'Imported EPUB',p:'EPUB',path,chapters}
}
module.exports={pack,unpack}
