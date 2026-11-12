import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

test('Phase 5 compact chats, persistent choices, private photos and Connections', { skip: process.env.RUN_CHAT_DESIGN_BROWSER !== '1', timeout: 120000 }, async t => {
  const { chromium } = await import('playwright')
  const server = await createServer({ configFile: false, envDir: false, appType: 'custom', plugins: [react(), tailwindcss()], logLevel: 'silent',
    resolve: { alias: [{ find: /^(?:\.\.\/)+lib\/supabase$/, replacement: resolve('tests/fixtures/navigation-auth-supabase.ts') }, { find: '../chat/relationship-service', replacement: resolve('tests/fixtures/chat-design-connections.ts') }] },
    server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, proxy: {} } })
  const template = '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content"><title>Offline chat preview</title></head><body><div id="root"></div><script type="module" src="/tests/fixtures/chat-design.tsx"></script></body></html>'
  server.middlewares.use((req, res, next) => { if (!/^\/app\/(?:chat\/|connections)/.test(req.url)) return next(); void server.transformIndexHtml(req.url, template).then(html => { res.setHeader('Content-Type', 'text/html'); res.end(html) }, next) })
  let browser
  try {
    await server.listen(); const origin = 'http://127.0.0.1:' + server.httpServer.address().port
    browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
    const remote = [], errors = []
    await context.route('**/*', route => { const url = new URL(route.request().url()); if (url.origin !== origin || /^\/(?:auth|api|rest|storage)\//.test(url.pathname)) { remote.push(url.pathname); return route.abort() }; return route.continue() })
    const page = await context.newPage(); page.setDefaultTimeout(9000); page.on('pageerror', e => errors.push(e.stack))
    const chat = async (query = '') => { await page.goto(origin + '/app/chat/00000000-0000-4000-8000-000000000001' + query); await page.getByLabel('Your message', { exact: true }).waitFor(); await page.locator('.chat-message').first().waitFor(); await page.locator('.chat-discover progress').waitFor() }
    const discover = () => page.getByRole('dialog', { name: 'Discover', exact: true })
    const openDiscover = async () => { await page.getByRole('button', { name: 'Discover', exact: true }).click(); await discover().waitFor() }
    const screenshot = async name => {
      if (!process.env.DESIGN_PHASE5_SCREENSHOTS) return
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
      await mkdir(process.env.DESIGN_PHASE5_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: resolve(process.env.DESIGN_PHASE5_SCREENSHOTS, name + '.png') })
    }
    await t.test('compact mobile order, composer, pagination and event-triggered incoming messages', async () => {
      await chat(); await page.getByRole('button', { name: 'Discover' }).waitFor()
      assert.equal(await page.getByRole('navigation', { name: 'Main navigation' }).count(), 0)
      assert.equal(await page.getByRole('region', { name: 'Conversation milestones' }).count(), 0)
      const layout = await page.evaluate(() => ['.chat-header','.chat-discover','.chat-messages','.chat-decision','.chat-composer'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height } }))
      for (let i = 1; i < layout.length; i++) assert.ok(layout[i].top >= layout[i - 1].bottom - 1)
      assert.ok(layout[2].height > 200); assert.ok(layout.at(-1).bottom <= 845)
      await screenshot('daily-chat-mobile')
      await page.getByRole('button', { name: 'Load earlier messages', exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll('.chat-message').length === 60)
      await page.evaluate(() => window.chatDesign.incoming()); await page.getByText('Incoming synthetic message', { exact: true }).waitFor()
      assert.equal(await page.getByText('Incoming synthetic message', { exact: true }).count(), 1)
    })
    await t.test('Discover is modal and locked progress never creates photos or reveals higher fields', async () => {
      await chat('?locked=1'); await openDiscover()
      await discover().getByText('Level 0 of 4', { exact: true }).waitFor()
      assert.equal(await discover().evaluate(el => el.matches(':modal')), true)
      assert.equal(await page.locator('.peer-photos').count(), 0); assert.equal(await page.locator('.chat-peer-name').count(), 0)
      assert.equal(await page.locator('img').count(), 0)
      await page.keyboard.press('Escape'); assert.equal(await page.getByRole('button', { name: 'Discover', exact: true }).evaluate(el => el === document.activeElement), true)
    })
    await t.test('closing the decision Sheet preserves submitted Keep and private revision semantics', async () => {
      await chat(); await page.getByRole('button', { name: 'Your decision', exact: true }).click()
      const choice = page.getByRole('dialog', { name: 'Your decision', exact: true })
      await choice.getByRole('button', { name: 'Keep', exact: true }).waitFor(); await page.waitForFunction(() => !document.querySelector('.relationship-panel button')?.disabled)
      await page.evaluate(() => window.chatDesign.holdDecision()); await choice.getByRole('button', { name: 'Keep', exact: true }).click(); await page.keyboard.press('Escape')
      assert.equal(await choice.isVisible(), false)
      await page.evaluate(() => window.chatDesign.releaseDecision())
      await page.getByRole('button', { name: 'Your decision', exact: true }).click(); await choice.getByText('Your choice: Keep. Nothing becomes permanent before expiration.', { exact: true }).waitFor()
      assert.equal(await choice.getByRole('button', { name: 'Let go', exact: true }).isEnabled(), true)
      await choice.getByRole('button', { name: 'Let go', exact: true }).click(); await choice.getByText('Your choice: Let go. Nothing becomes permanent before expiration.', { exact: true }).waitFor()
      const intents = await page.evaluate(() => window.chatDesign.decisions)
      assert.deepEqual(intents.map(i => [i.action, i.revision]), [['keep', 0], ['let_go', 1]])
      await screenshot('decision-mobile'); await page.keyboard.press('Escape')
    })
    await t.test('photos require bilateral access, live only in Discover, and clear URLs on close and revocation', async () => {
      await chat(); await openDiscover(); const photos = discover().getByRole('region', { name: 'Photo sharing', exact: true })
      await photos.getByRole('button', { name: 'Approve sharing my current photos', exact: true }).waitFor()
      assert.equal(await page.locator('img').count(), 0)
      await page.evaluate(() => window.chatDesign.holdPhoto()); await photos.getByRole('button', { name: 'Approve sharing my current photos', exact: true }).click()
      await page.keyboard.press('Escape'); await page.evaluate(() => window.chatDesign.releasePhoto())
      await page.waitForFunction(() => window.chatDesign.model.approved === true)
      assert.equal(await page.evaluate(() => window.chatDesign.model.aborts), 0)
      assert.equal(await page.evaluate(() => window.chatDesign.model.galleryReads), 0)
      await openDiscover(); await photos.getByRole('button', { name: 'Withdraw photo approval', exact: true }).waitFor(); assert.equal(await page.locator('img').count(), 0)
      await page.evaluate(() => window.chatDesign.peerApprove()); await page.keyboard.press('Escape')
      const createdBeforeRace = await page.evaluate(() => window.chatDesign.created.length)
      await page.evaluate(() => window.chatDesign.holdGallery()); await openDiscover(); await page.waitForFunction(() => window.chatDesign.model.galleryRelease !== null)
      await page.keyboard.press('Escape'); await page.evaluate(() => window.chatDesign.releaseGallery())
      await page.waitForTimeout(50)
      assert.equal(await page.evaluate(() => window.chatDesign.created.length), createdBeforeRace)
      assert.equal(await page.locator('img').count(), 0)
      await openDiscover()
      await photos.getByRole('button', { name: 'View shared photo 1', exact: true }).waitFor(); await photos.getByRole('button', { name: 'View shared photo 1', exact: true }).click()
      const viewer = page.getByRole('dialog', { name: 'Shared photo 1', exact: true }); await viewer.waitFor()
      assert.equal(await viewer.getByRole('img').count(), 1); assert.equal(await viewer.getByRole('link', { name: /download/i }).count(), 0)
      await screenshot('authorized-photo-viewer'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
      assert.equal(await page.locator('img').count(), 0)
      assert.equal(await page.evaluate(() => window.chatDesign.created.every(url => window.chatDesign.revoked.includes(url))), true)
      await openDiscover(); await photos.getByRole('button', { name: 'View shared photo 1', exact: true }).waitFor()
      await page.evaluate(() => window.chatDesign.peerWithdraw()); await photos.getByText('Your approval is saved. Photos remain hidden until sharing is authorized for both of you.', { exact: true }).waitFor()
      assert.equal(await page.locator('img').count(), 0)
      await page.evaluate(() => window.chatDesign.peerApprove()); await page.keyboard.press('Escape'); await openDiscover(); await photos.getByRole('button', { name: 'View shared photo 1', exact: true }).waitFor()
      await page.evaluate(() => window.chatDesign.revoke()); await page.getByText('This conversation is unavailable', { exact: true }).waitFor()
      assert.equal(await page.locator('img,.chat-peer-name,.chat-message,#chat-message').count(), 0)
    })
    await t.test('incoming synchronization preserves photo choices, exact retries and explicit reload', async () => {
      await chat(); await openDiscover()
      const photos = discover().getByRole('region', { name: 'Photo sharing', exact: true })
      await photos.getByRole('button', { name: 'Approve sharing my current photos', exact: true }).waitFor()
      await page.evaluate(() => { window.chatDesign.holdPhoto(); window.chatDesign.losePhotoAcknowledgment() })
      await photos.getByRole('button', { name: 'Approve sharing my current photos', exact: true }).click()
      await page.waitForFunction(() => window.chatDesign.model.photoRelease !== null)
      await page.evaluate(() => window.chatDesign.incoming())
      await page.waitForFunction(() => !document.querySelector('.chat-messages')?.getAttribute('aria-busy')?.includes('true') && document.querySelector('.chat-discover progress'))
      assert.equal(await page.evaluate(() => window.chatDesign.model.aborts), 0)
      await page.keyboard.press('Escape'); await page.evaluate(() => window.chatDesign.releasePhoto())
      await page.waitForFunction(() => window.chatDesign.model.approved)
      await openDiscover(); await photos.getByRole('button', { name: 'Retry same photo choice', exact: true }).waitFor()
      await page.evaluate(() => window.chatDesign.incoming())
      await photos.getByRole('button', { name: 'Retry same photo choice', exact: true }).waitFor()
      assert.equal(await photos.getByRole('button', { name: 'Withdraw photo approval', exact: true }).isEnabled(), false)
      await photos.getByRole('button', { name: 'Retry same photo choice', exact: true }).click()
      await photos.getByRole('button', { name: 'Withdraw photo approval', exact: true }).waitFor()
      await page.waitForFunction(() => !document.querySelector('.peer-photos')?.getAttribute('aria-busy')?.includes('true'))
      assert.deepEqual(await page.evaluate(() => window.chatDesign.photoChoices[0]), await page.evaluate(() => window.chatDesign.photoChoices[1]))
      assert.equal(await page.evaluate(() => window.chatDesign.model.revision), 1)
      await page.evaluate(() => { window.chatDesign.holdPhoto(); window.chatDesign.losePhotoAcknowledgment() })
      await photos.getByRole('button', { name: 'Withdraw photo approval', exact: true }).click()
      await page.waitForFunction(() => window.chatDesign.model.photoRelease !== null)
      await page.evaluate(() => window.chatDesign.incoming()); await page.keyboard.press('Escape'); await page.evaluate(() => window.chatDesign.releasePhoto())
      await openDiscover(); await photos.getByRole('button', { name: 'Reload photo sharing', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.chatDesign.model.aborts), 0)
      await photos.getByRole('button', { name: 'Reload photo sharing', exact: true }).click()
      await photos.getByRole('button', { name: 'Approve sharing my current photos', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.chatDesign.photoChoices.length), 3)
      assert.equal(await page.evaluate(() => window.chatDesign.model.revision), 2)
      // Terminal authorization loss still disposes the pending client operation.
      await page.evaluate(() => window.chatDesign.holdPhoto()); await photos.getByRole('button', { name: 'Approve sharing my current photos', exact: true }).click()
      await page.waitForFunction(() => window.chatDesign.model.photoRelease !== null)
      await page.evaluate(() => window.chatDesign.revoke()); await page.getByText('This conversation is unavailable', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.chatDesign.model.aborts), 1)
      await page.evaluate(() => window.chatDesign.releasePhoto()); assert.equal(await page.locator('img,.peer-photos').count(), 0)
    })
    await t.test('tab visibility during a pending photo choice cannot strand retries or retain previews', async () => {
      // Isolate the existing photo component so parent reconciliation cannot
      // conceal a stuck pending flag by unmounting/remounting it.
      await page.goto(origin + '/app/chat/00000000-0000-4000-8000-000000000001?photosOnly=1')
      const photos = page.getByRole('region', { name: 'Photo sharing', exact: true })
      const visibility = async value => page.evaluate(value => { Object.defineProperty(document, 'visibilityState', { configurable: true, value }); document.dispatchEvent(new Event('visibilitychange')) }, value)
      await photos.getByRole('button', { name: 'Approve sharing my current photos', exact: true }).waitFor()
      await page.evaluate(() => { window.chatDesign.holdPhoto(); window.chatDesign.losePhotoAcknowledgment() })
      await photos.getByRole('button', { name: 'Approve sharing my current photos', exact: true }).click()
      await page.waitForFunction(() => window.chatDesign.model.photoRelease !== null)
      await visibility('hidden'); await page.evaluate(() => window.chatDesign.releasePhoto())
      await photos.getByRole('button', { name: 'Retry same photo choice', exact: true }).waitFor()
      await visibility('visible'); await photos.getByRole('button', { name: 'Retry same photo choice', exact: true }).click()
      await photos.getByRole('button', { name: 'Withdraw photo approval', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.chatDesign.model.aborts), 0)
      assert.equal(await page.evaluate(() => window.chatDesign.photoChoices.length), 2)
      assert.deepEqual(await page.evaluate(() => window.chatDesign.photoChoices[0]), await page.evaluate(() => window.chatDesign.photoChoices[1]))
      await page.evaluate(() => window.chatDesign.peerApprove()); await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await photos.getByRole('button', { name: 'View shared photo 1', exact: true }).waitFor()
      await visibility('hidden'); await page.waitForFunction(() => document.querySelectorAll('img').length === 0)
      assert.equal(await page.evaluate(() => window.chatDesign.created.every(url => window.chatDesign.revoked.includes(url))), true)
      await visibility('visible'); await photos.getByRole('button', { name: 'View shared photo 1', exact: true }).waitFor()
    })
    await t.test('permanent chat omits daily decisions/expiry, keeps separate photo approval and End confirmation', async () => {
      await chat('?permanent=1')
      assert.equal(await page.getByRole('button', { name: 'Your decision', exact: true }).count(), 0)
      assert.doesNotMatch(await page.locator('.chat-header').innerText(), /Ends |remaining|expires/i)
      await openDiscover(); await discover().getByRole('button', { name: 'Approve sharing my current photos', exact: true }).waitFor(); assert.equal(await page.locator('img').count(), 0)
      await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Conversation menu', exact: true }).click()
      const menu = page.getByRole('dialog', { name: 'Conversation menu', exact: true })
      assert.equal(await menu.getByRole('link', { name: 'Report this person', exact: true }).count(), 1); assert.equal(await menu.getByRole('link', { name: 'Block this person', exact: true }).count(), 1)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await menu.getByText('Checking your conversation choice…', { exact: true }).waitFor()
      assert.equal(await menu.getByRole('button', { name: 'Keep', exact: true }).count(), 0)
      assert.equal(await menu.getByRole('button', { name: 'Let go', exact: true }).count(), 0)
      assert.doesNotMatch(await menu.innerText(), /until expiration|before expiration|two final Keep/)
      await menu.getByRole('button', { name: 'End Connection', exact: true }).waitFor()
      await menu.getByRole('button', { name: 'End Connection', exact: true }).click(); await menu.getByRole('button', { name: 'Stay connected', exact: true }).click()
      assert.equal(await page.evaluate(() => window.chatDesign.decisions.length), 0)
      await menu.getByRole('button', { name: 'End Connection', exact: true }).click(); await menu.getByRole('button', { name: 'Yes, end Connection', exact: true }).click(); await page.keyboard.press('Escape')
      await page.getByText('This conversation is unavailable', { exact: true }).waitFor(); assert.equal(await page.locator('.chat-message').count(), 0)
    })
    await t.test('network loss stays retryable; remount clears old private UI; resized keyboard-sized viewport keeps composer visible', async () => {
      await chat(); await page.evaluate(() => window.chatDesign.network()); await page.getByText('We couldn’t refresh the conversation. Check your connection and try again.', { exact: true }).waitFor()
      assert.equal(await page.getByLabel('Your message', { exact: true }).count(), 1)
      await page.evaluate(() => window.chatDesign.switchAccount()); await page.getByLabel('Your message', { exact: true }).waitFor(); assert.equal(await discover().isVisible(), false)
      await page.locator('.chat-message').first().waitFor(); await page.locator('.chat-discover progress').waitFor()
      for (const [width, height] of [[320,640],[390,420],[1280,900]]) {
        await page.setViewportSize({ width, height }); await page.getByLabel('Your message', { exact: true }).focus()
        // setViewportSize can resolve before visualViewport's resize listener
        // updates the shell. Wait for that observable layout boundary.
        await page.waitForFunction(({width,height})=>{
          const shell=document.querySelector('.chat-shell'),viewport=window.visualViewport
          return shell&&viewport&&innerWidth===width&&innerHeight===height&&
            Math.abs(parseFloat(getComputedStyle(shell).getPropertyValue('--chat-visible-height'))-viewport.height)<1&&
            Math.abs(shell.getBoundingClientRect().height-viewport.height)<1
        },{width,height})
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        const box = await page.locator('.chat-composer').boundingBox(); assert.ok(box.y >= 0 && box.y + box.height <= height + 1, JSON.stringify({width,height,box,viewport:await page.evaluate(()=>({height:visualViewport?.height,shell:document.querySelector('.chat-shell')?.getBoundingClientRect().height}))}))
      }
      await screenshot('daily-chat-desktop')
    })
    await t.test('Connections expose only anonymous navigation, distinct states and the existing next-page replacement', async () => {
      await page.goto(origin + '/app/connections'); await page.getByRole('link', { name: 'Connection 1 Open conversation', exact: true }).waitFor()
      assert.equal(await page.locator('img,time').count(), 0); assert.doesNotMatch(await page.locator('main').innerText(), /Demo Alex|online|last seen|Books|Incoming synthetic/)
      const before = await page.getByRole('link', { name: 'Connection 1 Open conversation', exact: true }).getAttribute('href')
      await page.getByRole('button', { name: 'Next page', exact: true }).click(); await page.waitForFunction(() => !document.querySelector('.connections-actions button')?.disabled)
      assert.notEqual(await page.getByRole('link', { name: 'Connection 1 Open conversation', exact: true }).getAttribute('href'), before)
      await screenshot('connections-desktop')
      await context.setOffline(true); await page.getByRole('heading', { name: 'You’re offline', exact: true }).waitFor(); assert.equal(await page.locator('.connection-open').count(), 0)
      await context.setOffline(false); await page.locator('.connection-open').waitFor()
      await page.evaluate(() => window.listDesign.switchAccount()); await page.waitForFunction(() => document.querySelector('.connection-open')?.getAttribute('href')?.endsWith('000000000009'))
      for (const [mode, text] of [['empty','No active Connections on this page yet'],['error','Connections are unavailable. Please retry.'],['loading','Checking your Connections…']]) {
        await page.goto(origin + '/app/connections?list=' + mode); await page.getByText(text, { exact: true }).waitFor(); assert.equal(await page.locator('.connection-open').count(), 0)
      }
      assert.deepEqual(remote, []); assert.deepEqual(errors, [])
    })
    await context.close()
  } finally { await browser?.close(); await server.close() }
})
