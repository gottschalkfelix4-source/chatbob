import {test,expect,type Page} from '@playwright/test'
import {shot} from '../media/session'
import {real,button,status,question,details,setup,start,minimize,burst,realPhrase} from './session'

test('T16 · denied, unreachable, and a subsequent typed reply',async({page:p})=>{
 await setup(p)
 await p.evaluate(()=>{(window as any).voiceTest.deny=true})
 await button(p,'Sprachchat').click()
 await expect.poll(async()=>(await details(p)).asked).toBe(1)
 await expect(p.locator('.voiceBox')).toContainText('Website-Einstellungen')
 await expect(p.getByRole('dialog')).toHaveCount(0)
 await expect(status(p)).toHaveText('Verbindung verloren')
 await p.evaluate(()=>{(window as any).voiceTest.deny=false})
 await p.route('**/api/voice/stt',r=>r.fulfill({status:503,json:{detail:'Sprachdienst nicht erreichbar'}}))
 await start(p)
 await burst(p)
 await expect(p.locator('.voiceBox')).toContainText('Sprachdienst nicht erreichbar')
 expect((await details(p)).tracks).toEqual(['ended'])
 await question(p).fill('Wie viel ist 2+3?')
 await question(p).press('Enter')
 await expect(p.locator('.reply .prose')).toHaveText('5')
 expect((await details(p)).asked).toBe(2)
})

test('Permission pending at hangup, no auto-resume, no audio after navigation',async({page:p})=>{
 await setup(p)
 await p.evaluate(()=>{(window as any).voiceTest.delay=true})
 await button(p,'Sprachchat').click()
 await expect.poll(async()=> (await details(p)).tracks.length).toBe(1)
 await expect(p.locator('.voiceOrb[data-state="connect"]:visible').last()).toBeVisible()
 await button(p,'Auflegen').click()
 await p.evaluate(()=>{const d=(window as any).voiceTest;d.delay=false;d.release()})
 await expect.poll(async()=> (await details(p)).tracks).toEqual(['ended'])
 await start(p)
 await p.evaluate(()=>window.dispatchEvent(new Event('offline')))
 await expect(status(p)).toHaveText('Verbindung verloren')
 await p.evaluate(()=>window.dispatchEvent(new Event('online')))
 expect((await details(p)).tracks).toEqual(['ended','ended'])
 await start(p)
 await p.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
 await expect(p.locator('.voiceBox')).toHaveCount(0)
 expect((await details(p)).tracks).toEqual(['ended','ended','ended'])
 await start(p)
 await minimize(p)
 await button(p,'Aufgaben').first().click()
 expect((await details(p)).active).toBe(0)
})

test('T15 · dictation only edits the composer and read-aloud uses no microphone',async({page:p})=>{
 await setup(p)
 await question(p).fill('Frage')
 await start(p,'Diktieren')
 if(real)await realPhrase(p,'Heute ist ein schöner Tag.')
 else await burst(p)
 await expect(question(p)).toHaveValue(real?/Frage .*tag/i:/Frage Was steht/i)
 await expect(p.locator('.question')).toHaveCount(0)
 expect((await details(p)).tracks).toEqual(['ended'])
 await question(p).press('Enter')
 await button(p,'Vorlesen').click()
 await expect(status(p)).toHaveText('Spreche')
 await expect(p.getByRole('dialog')).toHaveCount(0)
 await button(p,'Pause').click();await expect(status(p)).toHaveText('Pausiert')
 await button(p,'Fortsetzen').click();await expect(status(p)).toHaveText('Spreche')
 await button(p,'Wiedergabe stoppen').click()
 await expect(p.locator('.voiceBox')).toHaveCount(0)
 expect((await details(p)).asked).toBe(1)
})

test('T15 · interruption keeps branch and workbook, with desktop and mobile controls',async({page:p})=>{
 await setup(p)
 const sends:any[]=[],responses:any[]=[],reads:any[]=[]
 p.on('request',r=>{
   if(r.url().endsWith('/api/send'))sends.push(r.postDataJSON())
   if(r.url().endsWith('/api/voice/tts'))reads.push(r.postDataJSON())
 })
 p.on('response',async r=>{if(r.url().endsWith('/api/send')&&r.ok())responses.push(await r.json())})
 await button(p,'Dokument erstellen').click()
 await p.getByRole('dialog').locator('select').selectOption('xlsx')
 await p.getByText('Beispiel „Kosten.xlsx“',{exact:false}).click()
 await button(p,'Erstellen und öffnen').click()
 await expect(p.locator('[data-cell="D5"]')).toContainText('3.300')
 await start(p,'Sprachchat','compact')
 if(real)await realPhrase(p,'Wie hoch sind die Kosten?')
 else await burst(p)
 await expect(status(p)).toHaveText('Spreche')
 await expect(p.locator('.reply .prose table')).toBeVisible()
 await expect(p.locator('[data-cell="D5"]')).toBeVisible()
 if(process.env.CHATBOB_VOICE_SCREENSHOTS==='1')await shot(p,'voice')
 const first=(await details(p)).plays
 if(real)await realPhrase(p,'Wie hoch ist der Preis?')
 else await burst(p)
 await expect.poll(async()=> (await details(p)).pauses).toBeGreaterThan(0)
 await expect.poll(()=>responses.length).toBe(2)
 await expect(status(p)).toHaveText('Spreche')
 expect((await details(p)).plays).toBe(first+1)
 expect(sends[1].chat).toBe(responses[0].chat)
 expect(sends[1].parent).toBe(responses[0].answers[0])
 expect(sends[0].files).toHaveLength(1)
 expect(sends[1].files[0].id).toBe(sends[0].files[0].id)
 expect(reads.every(r=>!r.text.includes('|'))).toBe(true)
 await expect(p.locator('.reply').first()).toContainText('Wiedergabe unterbrochen')
 await button(p,'Fokusansicht').click()
 await expect(p.getByRole('dialog').locator('.voiceCaption')).toBeVisible()
 await p.keyboard.press('Escape')
 await button(p,'Auflegen').click()
 expect((await details(p)).active).toBe(0)
})

test('Mobile speech bar keeps all controls inside viewport',async({page:p})=>{
 await p.setViewportSize({width:360,height:800})
 await setup(p);await start(p);await minimize(p)
 if(real)await realPhrase(p,'Was brauche ich für meine Planung?')
 else await burst(p)
 await expect(status(p)).toHaveText('Spreche')
 await expect(p.locator('.reply .prose')).toBeVisible()
 const overflows=await p.locator('.voiceBox button').evaluateAll(els=>els.some(el=>{
   const r=el.getBoundingClientRect()
   return r.right>innerWidth||r.left<0||r.top<0||r.bottom>innerHeight
 }))
 expect(overflows).toBe(false)
 if(process.env.CHATBOB_VOICE_SCREENSHOTS==='1')await shot(p,'voice')
 await button(p,'Mikrofon stummschalten').click()
 expect((await details(p)).active).toBe(0)
 await button(p,'Mikrofon einschalten').click()
 await button(p,'Auflegen').click()
 expect((await details(p)).tracks).toEqual(['ended'])
})

test.describe('Synthetic timing and failure controls',()=>{
 test.skip(real,'Deterministic fault injection uses the loopback speech fixture')
 test('Delivery waits for the end of a longer phrase by default',async({page:p})=>{
   await setup(p)
   let stt=0
   await p.route('**/api/voice/stt',r=>{stt++;return r.fulfill({json:{text:'Ein einziger Satz.'}})})
   await start(p)
   await burst(p,4350)
   await p.waitForTimeout(3850)
   expect(stt).toBe(0)
   await expect(p.locator('.bubble')).toHaveText('Ein einziger Satz.')
   expect(stt).toBe(1)
   await button(p,'Auflegen').click()
 })
 test('Opt-in interim correction never submits a duplicate question',async({page:p})=>{
   await setup(p,true)
   let stt=0,sent=0
   p.on('request',r=>{if(r.url().endsWith('/api/send'))sent++})
   await p.route('**/api/voice/stt',r=>r.fulfill({json:{text:++stt===1?'Zwischenstand':'Korrigierter Satz.'}}))
   await start(p)
   await burst(p,4600)
   await expect(p.locator('.voiceCaption')).toContainText('Zwischenstand')
   expect(sent).toBe(0)
   await expect(p.locator('.bubble')).toHaveText('Korrigierter Satz.')
   expect(stt).toBe(2)
   expect(sent).toBe(1)
   await button(p,'Auflegen').click()
 })

 test('Speaker failure preserves the transcript and allows a second turn',async({page:p})=>{
   await setup(p)
   let attempts=0
   await p.route('**/api/voice/tts',r=>{attempts++;return r.fulfill({status:503,json:{detail:'Ausgabe nicht erreichbar'}})})
   await start(p);await burst(p)
   await expect(p.locator('.voiceBox')).toContainText('Ausgabe nicht erreichbar')
   await expect(p.locator('.question')).toHaveCount(1)
   expect((await details(p)).active).toBe(1)
   await burst(p)
   await expect(p.locator('.question')).toHaveCount(2)
   await expect(status(p)).toHaveText('Höre zu')
   expect(attempts).toBe(1)
   await button(p,'Auflegen').click()
 })

 test('Late synthesis cannot play after a replacement session or a hidden page',async({page:p})=>{
   await setup(p)
   await p.evaluate(()=>{(window as any).voiceTest.ignoreAbort=true})
   let dispatched!:()=>void,release!:()=>void,done!:()=>void
   const first=new Promise<void>(r=>{dispatched=r}),resume=new Promise<void>(r=>{release=r}),served=new Promise<void>(r=>{done=r})
   await p.route('**/api/voice/tts',async r=>{
     const response=await r.fetch()
     dispatched();await resume;await r.fulfill({response});done()
   })
   await startVoiceTurn(p);await first
   await button(p,'Auflegen').click()
   await start(p);release();await served
   await p.waitForTimeout(250)
   expect((await details(p)).plays).toBe(0)
   await p.evaluate(()=>{
     Object.defineProperty(document,'hidden',{value:true,configurable:true})
     document.dispatchEvent(new Event('visibilitychange'))
   })
   expect((await details(p)).tracks).toEqual(['ended','ended'])
 })

 test('Delayed transcription is discarded on mute',async({page:p})=>{
   await setup(p)
   await p.evaluate(()=>{(window as any).voiceTest.ignoreAbort=true})
   let dispatched!:()=>void,release!:()=>void,done!:()=>void
   const first=new Promise<void>(r=>{dispatched=r}),resume=new Promise<void>(r=>{release=r}),served=new Promise<void>(r=>{done=r})
   await p.route('**/api/voice/stt',async r=>{
     dispatched();await resume;await r.fulfill({json:{text:'Verspätet'}});done()
   })
   await startVoiceTurn(p);await first
   await button(p,'Mikrofon stummschalten').click()
   release();await served
   await expect(status(p)).toHaveText('Stumm')
   await p.waitForTimeout(250)
   await expect(p.locator('.question')).toHaveCount(0)
   await expect(question(p)).toHaveValue('')
   await button(p,'Auflegen').click()
 })

 test('No confirmed echo cancellation switches to a manual capture key',async({page:p})=>{
   await setup(p)
   let stt=0
   p.on('request',r=>{if(r.url().endsWith('/api/voice/stt'))stt++})
   await p.evaluate(()=>{(window as any).voiceTest.echo=false})
   await start(p)
   await expect(p.locator('.voiceBox')).toContainText('Echounterdrückung')
   const key=button(p,'Zum Sprechen halten')
   await burst(p)
   await p.waitForTimeout(900)
   expect(stt).toBe(0)
   await key.focus();await p.keyboard.down('Space');await burst(p)
   await p.waitForTimeout(380);await p.keyboard.up('Space')
   await expect(p.locator('.question')).toHaveCount(1)
   expect(stt).toBe(1)
   await button(p,'Auflegen').click()
 })

 test('T15 · p95 from detection to HTML audio pause',async({page:p})=>{
   test.setTimeout(150000)
   await setup(p);await start(p)
   await p.evaluate(async()=>{
     const d=(window as any).voiceTest
     const url='/web/audioGate.ts'
     const {VoiceActivity}=await import(url)
     const step=VoiceActivity.prototype.step
     VoiceActivity.prototype.step=function(...args:any[]){
        const event=step.call(this,...args)
        if(event.onset){d.last=performance.now();d.detected.push(d.last)}
        return event
     }
   })
   await burst(p)
   const count=20
   for(let i=0;i<count;i++){
     await p.waitForFunction(i=>(window as any).voiceTest.plays.length===i+1,i,{timeout:15000})
     await burst(p)
     await p.waitForFunction(i=>(window as any).voiceTest.pauses.length===i+1,i,{timeout:4000})
   }
   await button(p,'Auflegen').click()
   const data=await details(p)
   const p95=(xs:number[])=>xs.slice().sort((a,b)=>a-b)[Math.ceil(.95*xs.length)-1]
   expect(data.stops).toHaveLength(count)
   expect(data.plays).toBe(count)
   expect(p95(data.stops)).toBeLessThan(300)
   console.log(JSON.stringify({n:count,detected_to_pause_ms_p95:p95(data.stops),input_to_pause_ms_p95:p95(data.totals),
                               max_after_detection_ms:Math.max(...data.stops),browser:await p.evaluate(()=>navigator.userAgent)}))
 })
})

async function startVoiceTurn(p:Page){await start(p);await burst(p)}

test('settings save a local device and push-to-talk without opening it',async({page:p})=>{
 await setup(p)
 await p.getByRole('button',{name:/Profil und Einstellungen/}).click()
 await p.getByRole('menuitem',{name:'Einstellungen',exact:true}).click()
 await button(p,'Sprache').click()
 await expect(p.getByLabel('Zusätzliche Teilaufnahmen',{exact:false})).not.toBeChecked()
 await p.getByRole('combobox',{name:'Mikrofon',exact:false}).selectOption('mock')
 await p.getByLabel('Sprechtaste statt Freisprechen').check()
 const saved=p.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().endsWith('/api/profile'))
 await button(p,'Speichern').click()
 const result=await saved
 expect(result.ok()).toBe(true)
 expect(result.request().postData()).not.toContain('mock')
 await expect(p.getByText('Einstellungen gespeichert')).toBeVisible()
 expect((await details(p)).asked).toBe(0)
 await button(p,'Neuer Chat').click()
 await start(p)
 await expect(button(p,'Zum Sprechen halten')).toBeVisible()
 expect(await p.evaluate(()=>(window as any).voiceTest.options.audio.deviceId)).toEqual({exact:'mock'})
 await button(p,'Auflegen').click()
})
