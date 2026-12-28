import {expect, type BrowserContext, type Page} from '@playwright/test'
import {login as initialLogin} from '../ui/support'
export {shot} from '../ui/support'

// One synthetic sign-in per worker. Cookies never leave this process or the disposable loopback app.
let session: Awaited<ReturnType<BrowserContext['cookies']>>
export async function login(p:Page) {
  if(!session){
    await initialLogin(p)
    session=await p.context().cookies()
    return
  }
  await p.context().addCookies(session)
  await p.goto('./')
  await expect(p.getByLabel('Nachricht',{exact:true})).toBeVisible()
  await expect(p.locator('.modelChoose')).toContainText('Werkstatt')
}
