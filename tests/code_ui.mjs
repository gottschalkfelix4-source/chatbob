import {chromium,expect} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {mkdirSync} from 'node:fs'
const project='chatbob-code-proof'
const url='http://127.0.0.1:18657/'
const browser=await chromium.launch()
const p=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:900}})
p.setDefaultTimeout(7500)
try{
 await p.goto(url)
 await p.locator('[name=email]').waitFor()
 const setup=await p.locator('[name=code]').count()
 if(setup){
   await p.screenshot({path:'docs/screens/desktop/setup.png'})
   const code=execFileSync('docker',['compose','-p',project,'exec','-T','app','python','-m','server.maintenance','setup-code'],{windowsHide:true,encoding:'utf8'}).trim()
   await p.locator('[name=code]').fill(code)
   await p.locator('[name=name]').fill('Testlabor')
 }
 await p.locator('[name=email]').fill('labor@example.test')
 await p.locator('[name=password]').fill('Test only! local 390')
 await p.locator('button[type=submit]').click()
 if(!setup)await p.getByRole('button',{name:'Verwaltung'}).click()
 await p.getByRole('button',{name:'Richtlinien'}).click()
 await p.getByLabel('Python und JavaScript im isolierten Code-Dienst erlauben').check()
 await p.getByRole('button',{name:'Speichern',exact:true}).click()
 await expect(p.getByText('Gespeichert',{exact:true})).toBeVisible()
 await p.getByRole('button',{name:'Neuer Chat'}).click()
 await p.getByRole('button',{name:'Anhänge und Werkzeuge'}).click()
 await p.getByRole('button',{name:'Code-Arbeitsbereich'}).click()
 const confirm=p.getByRole('checkbox',{name:'Code und Dateiauswahl für diesen Lauf geprüft'})
 const run=p.getByRole('button',{name:'Isoliert ausführen'})
 const edit=p.getByRole('textbox',{name:'Code',exact:true})
 for(const [lang,code] of [['py','mengen = [2, 4, 1]\npreise = [1200, 150, 300]\nprint(sum(m * p for m, p in zip(mengen, preise)), "Euro")'],['js','const mengen = [2, 4, 1];\nconst preise = [1200, 150, 300];\nconsole.log(mengen.reduce((s, m, i) => s + m * preise[i], 0), "Euro");']]){
   await p.getByRole('dialog').locator('select').first().selectOption(lang)
   await edit.fill(code)
   await expect(run).toBeDisabled()
   await confirm.check()
   await run.click()
   await expect(p.getByRole('dialog').locator('pre')).toContainText('3300 Euro')
   await expect(confirm).not.toBeChecked()
   if(lang==='py')await p.screenshot({path:'docs/screens/desktop/code.png'})
 }
 const outside=[]
 p.on('request',r=>{if(r.url().includes('external.invalid'))outside.push(r.url())})
 await p.getByRole('dialog').locator('select').first().selectOption('html')
 await edit.fill('<h2>Vorschau</h2><details><summary>Test</summary>Eintrag</details><script>alert(1)</script><img src="https://external.invalid/pixel"><a href="https://external.invalid/">Link</a>')
 await p.getByRole('button',{name:'Vorschau',exact:true}).click()
 const frame=p.frameLocator('iframe[title="HTML-Vorschau"]')
 await expect(frame.getByRole('heading')).toHaveText('Vorschau')
 await frame.locator('summary').click()
 await expect(frame.locator('details[open]')).toBeVisible()
 expect(await frame.locator('script,img,a').count()).toEqual(0)
 expect(outside).toEqual([])
 console.log('Setup, permission, actual Python + JS over socket, HTML isolation: passed')
} catch(err) {
 mkdirSync('.local',{recursive:true})
 await p.screenshot({path:'.local/code-fail.png'})
 throw err
} finally {
 await browser.close()
}
