import {test,expect,type Page} from '@playwright/test'
import {login,shot} from './session'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
async function setup(p:Page,opts:{denied?:boolean;delayed?:boolean;unsupported?:boolean}={}){
 const sends:string[]=[]
 p.on('request',r=>{if(r.method()==='POST'&&/\/api\/(files|send|plan|voice\/stt)$/.test(r.url()))sends.push(new URL(r.url()).pathname)})
 await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
 if(opts.unsupported)await p.route('**/api/catalog',async r=>{
    const response=await r.fetch(),data=await response.json()
    for(const m of data.models)m.caps.vision={state:'unknown'}
    await r.fulfill({response,json:data})
 })
 await p.addInitScript(options=>{
   const d=(window as any).captureTest={sources:[] as string[],audio:[] as boolean[],tracks:[] as MediaStreamTrack[]} as any
   async function synthetic(name:string,constraints:any){
     d.sources.push(name);d.audio.push(constraints.audio)
     if(options.denied)throw new DOMException('Denied','NotAllowedError')
     // A local, generated test chart. Never enumerate or access physical devices.
     const canvas=document.createElement('canvas')
     canvas.width=960;canvas.height=540
     const g=canvas.getContext('2d')!
     const paint=()=>{
       for(const [i,tone] of ['#f1e7d6','#e9b571','#ba7144','#673e34','#323336'].entries()){
         g.fillStyle=tone;g.fillRect(i*192,0,192,540)
       }
       g.fillStyle='#25241f';g.fillRect(0,395,960,145)
       g.fillStyle='#fff';g.font='36px sans-serif';g.fillText('Synthetisches Testbild',42,475)
     }
     paint()
     const media=canvas.captureStream(5),track=media.getVideoTracks()[0]
     Object.defineProperty(track,'label',{value:'Testquelle '+name})
     d.tracks.push(track)
     const interval=setInterval(()=>{if(track.readyState!=='live')clearInterval(interval);else paint()},140)
     if(options.delayed)await new Promise<void>(resolve=>{d.release=resolve})
     return media
   }
   Object.defineProperty(navigator,'mediaDevices',{value:{
     enumerateDevices:async()=>[],
     getUserMedia:(constraints:any)=>synthetic('Kamera',constraints),
     getDisplayMedia:(constraints:any)=>synthetic('Bildschirm',constraints)
   }})
 },opts)
 await login(p)
 return sends
}
const states=(p:Page)=>p.evaluate(()=>{const d=(window as any).captureTest
 return {sources:d.sources,audio:d.audio,tracks:d.tracks.map((t:MediaStreamTrack)=>t.readyState)}})
async function open(p:Page,screen:boolean){
 await button(p,'Anhänge und Werkzeuge').click()
 await button(p,screen?'Bildschirmfoto aufnehmen':'Foto aufnehmen').click()
 await expect(p.locator('.captureDialog')).toBeVisible()
}

for(const screen of [false,true])test((screen?'Screen':'Camera')+' uses separate opt-in and one reviewed image only',async({page:p})=>{
 const requests=await setup(p)
 await open(p,screen)
 expect((await states(p)).sources).toEqual([])
 await button(p,screen?'Bildschirm auswählen':'Kamera starten').click()
 await expect(button(p,'Einzelbild aufnehmen')).toBeEnabled()
 await expect(p.locator('.captureDialog')).toContainText(screen?'Testquelle Bildschirm':'Testquelle Kamera')
 expect(await states(p)).toEqual({sources:[screen?'Bildschirm':'Kamera'],audio:[false],tracks:['live']})
 if(screen&&process.env.CHATBOB_MEDIA_SCREENSHOTS==='1')await shot(p,'capture')
 expect(requests).toEqual([])
 await button(p,'Einzelbild aufnehmen').click()
 await expect(p.locator('.captureDialog img')).toBeVisible()
 expect((await states(p)).tracks).toEqual(['ended'])
 expect(requests).toEqual([])
 await button(p,'Bild anhängen').click()
 await expect(p.locator('.chiprow')).toContainText(screen?'Bildschirmfoto.jpg':'Foto.jpg')
 expect(requests).toEqual(['/api/files'])
 await expect(p.locator('.captureDialog')).toHaveCount(0)
})

test('Small preview always exposes stop, including when scrolled',async({page:p})=>{
 await p.setViewportSize({width:360,height:800})
 const requests=await setup(p)
 await open(p,true)
 await button(p,'Bildschirm auswählen').click()
 await expect(button(p,'Einzelbild aufnehmen')).toBeEnabled()
 if(process.env.CHATBOB_MEDIA_SCREENSHOTS==='1')await shot(p,'capture')
 await p.setViewportSize({width:600,height:320})
 await p.locator('.captureContent').evaluate(el=>el.scrollTop=el.scrollHeight)
 await expect(button(p,'Stopp')).toBeInViewport({ratio:1})
 await button(p,'Stopp').click()
 expect((await states(p)).tracks).toEqual(['ended'])
 await button(p,'Bildschirm auswählen').click()
 await expect(button(p,'Einzelbild aufnehmen')).toBeEnabled()
 await p.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true});document.dispatchEvent(new Event('visibilitychange'))})
 expect((await states(p)).tracks).toEqual(['ended','ended'])
 expect(requests).toEqual([])
})

test('Late browser permission released on cancel',async({page:p})=>{
 const requests=await setup(p,{delayed:true})
 await open(p,false)
 await button(p,'Kamera starten').click()
 await expect.poll(async()=> (await states(p)).tracks.length).toBe(1)
 await button(p,'Stopp').click()
 await p.evaluate(()=>(window as any).captureTest.release())
 await expect.poll(async()=> (await states(p)).tracks).toEqual(['ended'])
 expect(requests).toEqual([])
})

test('Device denial allows local file preview, unknown vision blocks attachment',async({page:p})=>{
 const requests=await setup(p,{denied:true,unsupported:true})
 await open(p,true)
 await button(p,'Bildschirm auswählen').click()
 await expect(p.locator('.captureDialog')).toContainText('Freigabe abgelehnt')
 const image=await p.evaluate(()=>{
   const c=document.createElement('canvas');c.width=64;c.height=48
   c.getContext('2d')!.fillRect(5,5,20,20)
   return c.toDataURL('image/png').split(',')[1]
 })
 await p.locator('.captureDialog input[type=file]').setInputFiles({name:'Test.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
 await expect(p.locator('.captureDialog img')).toBeVisible()
 await expect(button(p,'Bild anhängen')).toBeDisabled()
 await button(p,'Bild verwerfen').click()
 await p.keyboard.press('Escape')
 expect(requests).toEqual([])
})
