import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

test('Dark Calm Today states and native participation Sheet', { skip: process.env.RUN_TODAY_DESIGN_BROWSER !== '1', timeout: 90000 }, async t => {
  const { chromium } = await import('playwright')
  const server = await createServer({ configFile: false, envDir: false, appType: 'custom', plugins: [react(), tailwindcss()], logLevel: 'silent',
    resolve: { alias: [{ find: /^(?:\.\.\/)+lib\/supabase$/, replacement: resolve('tests/fixtures/navigation-auth-supabase.ts') }] },
    server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, proxy: {} } })
  const template = '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Offline Today preview</title></head><body><div id="root"></div><script type="module" src="/tests/fixtures/today-design.tsx"></script></body></html>'
  server.middlewares.use((req, res, next) => {
    if (!/^\/app\/today(?:\?|$)/.test(req.url)) return next()
    void server.transformIndexHtml(req.url, template).then(html => { res.setHeader('Content-Type', 'text/html'); res.end(html) }, next)
  })
  let browser, context
  try {
    await server.listen(); const origin = 'http://127.0.0.1:' + server.httpServer.address().port
    browser = await chromium.launch({ headless: true }); context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
    const remote = [], errors = []
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin || /^\/(?:api|auth|rest|storage)\//.test(url.pathname)) { remote.push(url.pathname); return route.abort() }
      return route.continue()
    })
    const page = await context.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message))
    const go = query => page.goto(origin + '/app/today' + (query ? '?' + query : ''))
    const status = () => page.getByRole('region', { name: 'Your daily status', exact: true })
    const sheet = () => page.getByRole('dialog', { name: 'Manage participation', exact: true })
    const open = async () => { await page.getByRole('button', { name: 'Manage participation', exact: true }).click(); await sheet().waitFor() }
    const screenshot = async name => {
      if (!process.env.DESIGN_PHASE4_SCREENSHOTS) return
      await page.evaluate(async () => { window.scrollTo(0, 0); await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
      await mkdir(process.env.DESIGN_PHASE4_SCREENSHOTS, { recursive: true })
      await page.screenshot({ path: resolve(process.env.DESIGN_PHASE4_SCREENSHOTS, name + '.png'), fullPage: true })
    }
    await t.test('all nine states have correct primary actions, confirmed dates and no invented chats', async () => {
      for (const [state, heading, action] of [
        ['disabled', 'Daily matching is not enabled yet', 'View your profile'], ['setup', 'A little setup first', 'Review disclosure choices'],
        ['paused', 'Take your time', 'Manage participation'], ['scheduled', 'Waiting for your round', 'Manage participation'],
        ['preparing', 'Getting things ready', 'Refresh'], ['delayed', 'Taking a little longer', 'Refresh'],
        ['unmatched', 'Not today. Maybe tomorrow.', 'Manage participation'], ['failed', 'This round couldn’t be completed', 'Refresh'],
        ['matched', 'Your conversation is ready', 'Open conversation'],
      ]) {
        await go('state=' + state + '&publication=1'); await status().getByRole('heading', { name: heading, exact: true }).waitFor()
        assert.equal(await page.locator('.today-actions').getByRole(['View your profile', 'Review disclosure choices', 'Open conversation'].includes(action) ? 'link' : 'button', { name: action, exact: true }).count(), 1)
        if (state === 'disabled') assert.equal(await status().locator('time').count(), 0)
        else assert.equal(await status().locator('time').getAttribute('datetime'), '2030-02-01')
        assert.equal(await page.getByRole('link', { name: 'Open conversation', exact: true }).count(), state === 'matched' ? 1 : 0)
        assert.equal(await page.locator('.today-boundary').count(), 0)
        assert.doesNotMatch(await page.locator('main').innerText(), /Retry matching|Skip match|Start matching/)
        if (['scheduled', 'unmatched', 'matched'].includes(state)) await screenshot('today-' + state + '-mobile')
      }
    })
    await t.test('Sheet is keyboard modal, restores focus, and Pause/Resume keeps an active conversation', async () => {
      await go('state=matched'); await status().waitFor()
      const conversation = await page.getByRole('link', { name: 'Open conversation', exact: true }).getAttribute('href')
      const trigger = page.getByRole('button', { name: 'Manage participation', exact: true })
      await open(); assert.equal(await sheet().evaluate(el => el.matches(':modal')), true)
      assert.equal(await page.evaluate(() => window.todayPreview.writes.length), 0)
      const refresh = sheet().getByRole('button', { name: 'Refresh', exact: true }), close = sheet().getByRole('button', { name: 'Close', exact: true })
      assert.equal(await close.evaluate(el => getComputedStyle(el).color), 'rgb(246, 243, 252)')
      await refresh.focus(); await page.keyboard.press('Tab'); assert.equal(await close.evaluate(el => el === document.activeElement), true)
      await page.keyboard.press('Shift+Tab'); assert.equal(await refresh.evaluate(el => el === document.activeElement), true)
      await sheet().getByRole('button', { name: 'Pause matching', exact: true }).click()
      await sheet().getByRole('button', { name: 'Resume matching', exact: true }).waitFor(); await screenshot('participation-paused-mobile')
      await page.keyboard.press('Escape'); await sheet().waitFor({ state: 'hidden' })
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true)
      assert.equal(await page.getByRole('link', { name: 'Open conversation', exact: true }).getAttribute('href'), conversation)
      await page.getByText('Your current conversation is still available. Pausing only affects future matching.', { exact: true }).waitFor()
      await open(); await sheet().getByRole('button', { name: 'Resume matching', exact: true }).click()
      await sheet().getByRole('button', { name: 'Pause matching', exact: true }).waitFor()
      const writes = await page.evaluate(() => window.todayPreview.writes)
      assert.deepEqual(writes.map(w => [w.enabled, w.revision]), [[false, 7], [true, 8]])
      await page.keyboard.press('Escape')
    })
    await t.test('disabled/setup Resume stays unavailable; opening or dismissing never changes participation', async () => {
      for (const state of ['disabled', 'setup']) {
        await go('state=' + state + '&paused=1'); await status().waitFor(); await open()
        assert.equal(await page.locator('time').count(), 0)
        assert.doesNotMatch(await sheet().innerText(), /2030-02-01|After 19:55/)
        assert.equal(await sheet().getByRole('button', { name: 'Resume matching', exact: true }).isDisabled(), true)
        await sheet().getByRole('button', { name: 'Close', exact: true }).click()
        assert.equal(await page.evaluate(() => window.todayPreview.writes.length), 0)
      }
    })
    await t.test('pending writes disable resubmission and unknown outcomes require a fresh read, never a matching retry', async () => {
      await go('state=scheduled&pending=1'); await status().waitFor(); await open()
      await sheet().getByRole('button', { name: 'Pause matching', exact: true }).click()
      assert.equal(await sheet().getByRole('button', { name: 'Saving…', exact: true }).isDisabled(), true)
      assert.equal(await page.evaluate(() => window.todayPreview.writes.length), 1)
      await page.evaluate(() => window.todayPreview.release()); await sheet().getByRole('button', { name: 'Resume matching', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await go('state=scheduled&uncertain=1'); await status().waitFor(); await open()
      await sheet().getByRole('button', { name: 'Pause matching', exact: true }).click(); await sheet().getByRole('heading', { name: 'Status unavailable', exact: true }).waitFor()
      assert.equal(await sheet().getByRole('button', { name: /^(Pause|Resume) matching$/ }).count(), 0)
      assert.equal(await page.evaluate(() => window.todayPreview.writes.length), 1)
      await sheet().getByRole('button', { name: 'Refresh', exact: true }).click(); await sheet().getByRole('button', { name: 'Resume matching', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.todayPreview.writes.length), 1); await page.keyboard.press('Escape')
    })
    await t.test('loading, authorization failure and offline never turn into a no-match result; reconnect performs catch-up', async () => {
      await go('transport=loading'); await page.getByRole('heading', { name: 'Checking today’s matching…', exact: true }).waitFor()
      assert.equal(await status().count(), 0)
      await go('state=unmatched&transport=error'); await page.getByRole('heading', { name: 'Status unavailable', exact: true }).waitFor()
      assert.equal(await status().count(), 0); assert.doesNotMatch(await page.locator('main').innerText(), /Not today\. Maybe tomorrow\.|private authorization detail/)
      await screenshot('today-error-mobile')
      await page.evaluate(() => window.todayPreview.recover()); await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await status().waitFor()
      const before = await page.evaluate(() => window.todayPreview.reads())
      await context.setOffline(true); await page.getByRole('heading', { name: 'You’re offline', exact: true }).waitFor()
      assert.equal(await status().count(), 0); assert.equal(await page.getByRole('button', { name: 'Refresh', exact: true }).isDisabled(), true)
      await context.setOffline(false); await status().waitFor()
      assert.ok(await page.evaluate(() => window.todayPreview.reads()) > before)
    })
    await t.test('mobile/desktop navigation, enlarged text and Sheet fit without overflow or remote requests', async () => {
      for (const [width, height] of [[320, 568], [390, 844], [1440, 900]]) {
        await page.setViewportSize({ width, height }); await go('state=matched&paused=1'); await status().waitFor()
        assert.equal(await page.getByRole('navigation', { name: 'Main navigation', exact: true }).count(), 1)
        for (const size of ['16px', '32px']) {
          await page.evaluate(size => { document.documentElement.style.fontSize = size }, size)
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
          assert.equal(await page.locator('.today-screen').evaluate(el => el.scrollWidth <= el.clientWidth), true, 'Today content exceeds its application card')
          await open(); const box = await sheet().boundingBox()
          assert.ok(box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= height + 1)
          assert.equal(await sheet().evaluate(el => el.scrollWidth <= el.clientWidth), true)
          assert.equal(await sheet().evaluate(el => getComputedStyle(el).animationName), 'none')
          const last = sheet().getByRole('button', { name: 'Refresh', exact: true }); await last.focus()
          const lastBox = await last.boundingBox(); assert.ok(lastBox.y >= box.y && lastBox.y + lastBox.height <= height + 1, 'Sheet final control scrolls into view')
          await page.keyboard.press('Escape')
        }
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = '16px' }); await screenshot('today-matched-paused-desktop')
      assert.deepEqual(remote, []); assert.deepEqual(errors, [])
    })
    await context.close()
  } finally { await browser?.close(); await server.close() }
})
