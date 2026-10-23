// Opt-in, isolated presentation preview. No app env, route, backend or service worker.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

test('Dark Calm native UI browser checks', { skip: process.env.RUN_UI_FOUNDATIONS_BROWSER !== '1', timeout: 90000 }, async t => {
  const { chromium } = await import('playwright')
  const server = await createServer({ configFile: false, envDir: false, appType: 'custom', plugins: [react(), tailwindcss()], logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, proxy: {} } })
  const template = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offline foundation preview</title>
    <style>body{margin:0;background:var(--beyuno-background);color:var(--beyuno-text);font-family:var(--beyuno-font-family)}
    .foundation-preview{max-width:48rem;margin:0 auto;padding:1rem;min-width:0;overflow-wrap:anywhere}.foundation-preview h1{font-size:1.75rem;margin:1rem 0}
    .foundation-stack{display:grid;gap:1rem;min-width:0}.foundation-actions{display:flex;flex-wrap:wrap;gap:.75rem}</style></head>
    <body><div id="root"></div><script type="module" src="/tests/fixtures/ui-foundations.tsx"></script></body></html>`
  server.middlewares.use((req, res, next) => {
    if (req.url !== '/__foundation-preview') return next()
    void server.transformIndexHtml(req.url, template).then(html => { res.setHeader('Content-Type', 'text/html'); res.end(html) }, next)
  })
  let browser
  try {
    await server.listen()
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`
    browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
    const errors = [], remote = [], fonts = []
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin || /^\/(?:api|auth|rest|storage)\//.test(url.pathname)) { remote.push(url.pathname); return route.abort() }
      if (url.pathname.startsWith('/fonts/')) fonts.push(url.pathname)
      return route.continue()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000); page.on('pageerror', e => errors.push(e.message))
    await page.goto(origin + '/__foundation-preview')
    await page.getByRole('heading', { name: 'Dark Calm foundations' }).waitFor()

    await t.test('self-hosted Manrope, accessible labels, field descriptions and focus are available', async () => {
      await page.evaluate(() => document.fonts.load('600 16px Manrope'))
      assert.ok(fonts.includes('/fonts/Manrope-Variable.ttf'))
      assert.equal(await page.evaluate(() => document.fonts.check('600 16px Manrope')), true)
      assert.equal(await page.getByRole('img', { name: 'Beyuno' }).count(), 1)
      const invalid = page.getByLabel('Invalid answer', { exact: true })
      assert.equal(await invalid.getAttribute('aria-invalid'), 'true')
      const ids = (await invalid.getAttribute('aria-describedby')).split(' ')
      assert.equal(ids.length, 2)
      for (const id of ids) assert.equal(await page.locator(`[id="${id}"]`).count(), 1)
      await page.getByLabel('Email', { exact: true }).focus(); await page.keyboard.press('Tab')
      assert.equal(await page.getByLabel('About', { exact: true }).evaluate(el => el === document.activeElement), true)
      assert.equal(await page.getByLabel('About', { exact: true }).evaluate(el => getComputedStyle(el).outlineStyle), 'solid')
      assert.equal(await page.getByRole('button', { name: 'Saving changes' }).isDisabled(), true)
      assert.equal(await page.getByRole('button', { name: 'Example icon' }).count(), 1)
    })

    await t.test('sheet traps keyboard focus, keeps the background inert, handles Escape and restores focus', async () => {
      const opener = page.getByRole('button', { name: 'Open sheet', exact: true })
      await opener.click()
      const sheet = page.getByRole('dialog', { name: 'Details', exact: true })
      await sheet.waitFor()
      assert.equal(await sheet.evaluate(el => el.matches(':modal')), true)
      assert.equal(await sheet.getByRole('heading', { name: 'Details' }).evaluate(el => el === document.activeElement), true)
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), 'hidden')
      const close = sheet.getByRole('button', { name: 'Close', exact: true }), done = sheet.getByRole('button', { name: 'Done', exact: true })
      await done.focus(); await page.keyboard.press('Tab')
      assert.equal(await close.evaluate(el => el === document.activeElement), true)
      await page.keyboard.press('Shift+Tab')
      assert.equal(await done.evaluate(el => el === document.activeElement), true)
      await sheet.getByLabel('Sheet answer').fill('A local draft')
      await sheet.getByRole('button', { name: /^Rerender / }).click()
      assert.equal(await sheet.getByLabel('Sheet answer').inputValue(), 'A local draft')
      assert.equal(await page.getByRole('button', { name: /^Count / }).evaluate(el => { el.focus(); return el === document.activeElement }), false)
      await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'hidden' })
      assert.equal(await opener.evaluate(el => el === document.activeElement), true)
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), 'hidden')
    })

    await t.test('close and unmount restore focus, and centered dialogs support initial focus and native forms', async () => {
      const opener = page.getByRole('button', { name: 'Open sheet', exact: true })
      await opener.click(); await page.getByRole('dialog', { name: 'Details', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('dialog', { name: 'Details', exact: true }).waitFor({ state: 'hidden' })
      assert.equal(await opener.evaluate(el => el === document.activeElement), true)
      await opener.click(); await page.getByRole('button', { name: 'Unmount sheet', exact: true }).click()
      assert.equal(await page.getByRole('dialog', { name: 'Details', exact: true }).count(), 0)
      assert.equal(await opener.evaluate(el => el === document.activeElement), true)
      const center = page.getByRole('button', { name: 'Open dialog', exact: true })
      await center.click()
      const dialog = page.getByRole('dialog', { name: 'Focused dialog', exact: true })
      assert.equal(await dialog.getByLabel('Initial answer').evaluate(el => el === document.activeElement), true)
      await dialog.getByRole('button', { name: 'Submit preview form' }).click()
      assert.equal(await dialog.isVisible(), true)
      await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
      assert.equal(await center.evaluate(el => el === document.activeElement), true)
    })

    await t.test('mobile, desktop and enlarged text fit without horizontal overflow; long sheets scroll', async () => {
      for (const [width, height] of [[320, 568], [390, 844], [1280, 900]]) {
        await page.setViewportSize({ width, height })
        for (const size of ['16px', '32px']) {
          await page.evaluate(size => { document.documentElement.style.fontSize = size }, size)
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
          await page.getByRole('button', { name: 'Open sheet', exact: true }).click()
          const sheet = page.getByRole('dialog', { name: 'Details', exact: true })
          const geometry = await sheet.evaluate(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, top: r.top, overflow: el.scrollWidth > el.clientWidth } })
          assert.ok(geometry.left >= 0 && geometry.right <= width && geometry.top >= 0 && geometry.bottom <= height + 1)
          assert.equal(geometry.overflow, false)
          if (width === 320 && size === '32px') {
            assert.equal(await sheet.evaluate(el => el.scrollHeight > el.clientHeight), true)
            assert.equal(await sheet.evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop > 0 }), true)
          }
          await sheet.getByRole('button', { name: 'Done', exact: true }).click()
        }
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = '16px' })
      await page.setViewportSize({ width: 390, height: 844 })
    })

    await t.test('reduced motion disables sheet animation and control transitions; no backend requests occur', async () => {
      await page.getByRole('button', { name: 'Open sheet', exact: true }).click()
      const sheet = page.getByRole('dialog', { name: 'Details', exact: true })
      assert.equal(await sheet.evaluate(el => getComputedStyle(el).animationName), 'none')
      assert.equal(await sheet.getByRole('button', { name: 'Done' }).evaluate(el => getComputedStyle(el).transitionDuration), '0s')
      await page.keyboard.press('Escape')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.getByRole('button', { name: 'Open sheet', exact: true }).click()
      assert.equal(await sheet.evaluate(el => getComputedStyle(el).animationName), 'beyuno-sheet-enter')
      await page.keyboard.press('Escape')
      await page.emulateMedia({ reducedMotion: 'reduce' })
      assert.deepEqual(remote, []); assert.deepEqual(errors, [])
      if (process.env.UI_FOUNDATIONS_SCREENSHOT) await page.screenshot({ path: process.env.UI_FOUNDATIONS_SCREENSHOT, fullPage: true })
    })
    await context.close()
  } finally { await browser?.close(); await server.close() }
})
