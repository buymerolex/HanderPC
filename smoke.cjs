const {app,BrowserWindow}=require('electron')
app.setPath('userData',require('fs').mkdtempSync(require('path').join(app.getPath('temp'),'hander-test-')))
BrowserWindow.prototype.show=()=>{}
app.on('browser-window-created',(_,w)=>{
 w.webContents.on('console-message',(_,level,m)=>{if(level>=3)console.log(m)})
 w.webContents.once('did-finish-load',async()=>{
 try{
 console.log(await w.webContents.executeJavaScript('('+test.toString()+')()'))
 global.fetch=async()=>{throw Error('Offline test')}
 await w.webContents.reload()
 await new Promise(r=>w.webContents.once('did-finish-load',r))
 console.log(await w.webContents.executeJavaScript('('+offline.toString()+')()'))
 app.exit(0)
 }catch(e){console.error(e);app.exit(1)}
 })
})
setTimeout(()=>app.exit(2),45000)
require('./main')
async function test(){
 const $=s=>document.querySelector(s)
 async function wait(s){
 for(let i=0;i<250;i++){if($(s))return $(s);await new Promise(r=>setTimeout(r,100))}
 throw Error(s+' '+document.body.innerText.slice(0,400))
 }
 $('[data-nav=libraries]').click()
 const p=await wait('.online-tools select')
 p.value='NovelBin'
 $('.online-tools input').value='lord'
 $('.online-tools button').click()
 ;(await wait('.novel-card')).click()
 await wait('.chapter-row')
 const [start,end]=document.querySelectorAll('.online-tools input[type=number]')
 start.value=end.value=2
 end.nextElementSibling.click()
 await wait('.chapter-row.saved')
 document.querySelectorAll('.chapter-row')[1].click()
 await wait('#page .w')
 $('#btn-back').click()
 $('#nav-home').click()
 $('#continue .btn').click()
 await wait('#page .w')
 if(!$('#page-chip').innerText.includes('2 /'))throw Error($('#page-chip').innerText)
 return 'PASS '+$('#rd-title').innerText+' '+$('#page-chip').innerText
}
async function offline(){
 document.querySelector('#continue .btn').click()
 for(let i=0;i<50;i++){
   if(document.querySelectorAll('#page .w').length>50)return 'PASS offline restart'
   await new Promise(r=>setTimeout(r,100))
 }
 throw Error('Offline reading failed')
}
