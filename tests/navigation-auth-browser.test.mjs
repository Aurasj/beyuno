// Explicit opt-in; real Chromium rendering, fake Auth, inert feature page bodies.
// No application environment, service worker, backend, or operational runner.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

test('Phase 2 responsive navigation, Landing and guarded Auth previews', { skip: process.env.RUN_NAVIGATION_AUTH_BROWSER !== '1', timeout: 90000 }, async t => {
  const { chromium } = await import('playwright')
  const server = await createServer({ configFile: false, envDir: false, appType: 'custom', plugins: [react(), tailwindcss()], logLevel: 'silent',
    resolve: { alias: [{ find: /^(?:\.\.\/)+lib\/supabase$/, replacement: resolve('tests/fixtures/navigation-auth-supabase.ts') }] },
    define: { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://127.0.0.1:56321') },
    server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, proxy: {} } })
  const template = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Offline Phase 2 preview</title></head>
    <body><div id="root"></div><script type="module" src="/tests/fixtures/navigation-auth.tsx"></script></body></html>`
  server.middlewares.use((req, res, next) => {
    if (!/^\/(?:\?|$|login(?:\?|$)|signup(?:\?|$)|verify-email(?:\?|$)|forgot-password(?:\?|$)|reset-password(?:\?|$)|auth\/callback(?:\?|$)|onboarding(?:\?|$)|app\/|account-privacy(?:\?|$))/.test(req.url)) return next()
    void server.transformIndexHtml(req.url, template).then(html => { res.setHeader('Content-Type', 'text/html'); res.end(html) }, next)
  })
  let browser
  try {
    await server.listen()
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`
    browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
    const remote = [], errors = []
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin || /^\/(?:api|rest|storage)\//.test(url.pathname)) { remote.push(url.pathname); return route.abort() }
      return route.continue()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message))
    const nav = () => page.getByRole('navigation', { name: 'Main navigation', exact: true })
    const go = path => page.goto(origin + path)
    const login = async () => {
      await page.getByRole('heading', { name: 'Welcome back', exact: true }).waitFor()
      await page.getByLabel('Email', { exact: true }).fill('preview@example.invalid')
      await page.getByLabel('Password', { exact: true }).fill('offline-preview')
      await page.getByRole('button', { name: 'Log in', exact: true }).click()
    }
    const screenshot = async name => {
      if (!process.env.DESIGN_PHASE2_SCREENSHOTS) return
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
      await mkdir(process.env.DESIGN_PHASE2_SCREENSHOTS, { recursive: true })
      await page.screenshot({ path: resolve(process.env.DESIGN_PHASE2_SCREENSHOTS, name + '.png'), fullPage: true })
    }
    await t.test('Landing provides accessible branding, real entry links and honest product explanations', async () => {
      await go('/')
      await page.getByRole('heading', { name: 'One person. One day. No swiping.', exact: true }).waitFor()
      assert.equal(await page.getByRole('img', { name: 'Beyuno' }).count(), 1)
      for (const heading of ['One a day', 'Talk first', 'Keep what matters']) assert.equal(await page.getByRole('heading', { name: heading, exact: true }).count(), 1)
      assert.match(await page.locator('main').innerText(), /Up to one compatible person/)
      await page.getByRole('link', { name: 'Create account', exact: true }).click()
      await page.getByRole('heading', { name: 'Create your account' }).waitFor()
      assert.equal(await page.getByLabel('I confirm I am at least 18 years old.').count(), 1)
      assert.match(await page.locator('#signup-environment').innerText(), /Local development only/)
      await screenshot('signup-mobile')
      await page.getByRole('link', { name: 'Beyuno home' }).click()
      await page.getByRole('heading', { name: 'One person. One day. No swiping.', exact: true }).waitFor()
      await screenshot('landing-mobile')
      await page.getByRole('link', { name: 'Log in', exact: true }).click()
      await page.getByRole('heading', { name: 'Welcome back' }).waitFor()
      await screenshot('login-mobile')
    })
    await t.test('mobile bottom navigation and desktop sidebar share canonical links and active state', async () => {
      await go('/app/today?mode=complete'); await nav().waitFor()
      assert.deepEqual(await nav().getByRole('link').allTextContents(), ['Today', 'Connections', 'Profile'])
      assert.equal(await nav().getByRole('link', { name: 'Today' }).getAttribute('aria-current'), 'page')
      const mobile = await nav().boundingBox()
      assert.ok(mobile.y > 700 && mobile.y + mobile.height <= 845)
      await screenshot('navigation-mobile')
      await go('/app/today/?mode=complete'); await nav().waitFor()
      assert.equal(await nav().getByRole('link', { name: 'Today' }).getAttribute('aria-current'), 'page')
      await nav().getByRole('link', { name: 'Connections' }).click()
      await page.getByRole('heading', { name: 'Connections', exact: true }).waitFor()
      assert.equal(await nav().getByRole('link', { name: 'Connections' }).getAttribute('aria-current'), 'page')
      await page.setViewportSize({ width: 1280, height: 900 })
      const desktop = await nav().boundingBox(), main = await page.locator('#app-content').boundingBox()
      assert.ok(desktop.x === 0 && desktop.width < 300 && main.x >= desktop.width)
      await screenshot('navigation-desktop')
      await nav().getByRole('link', { name: 'Profile' }).click()
      await page.getByRole('link', { name: 'Settings', exact: true }).click()
      await page.getByRole('heading', { name: 'Settings sentinel' }).waitFor()
      assert.equal(await nav().count(), 0)
      await page.getByRole('link', { name: 'Back to Profile' }).click(); await nav().waitFor()
      assert.equal(await page.getByRole('button', { name: 'Log out', exact: true }).count(), 0)
      await page.getByRole('link', { name: 'Settings', exact: true }).click()
      await page.getByRole('button', { name: 'Log out', exact: true }).click()
      await page.getByRole('heading', { name: 'Welcome back' }).waitFor()
      assert.equal(await nav().count(), 0)
    })
    await t.test('daily/permanent chat, onboarding and secondary pages do not render primary navigation', async () => {
      for (const [path, heading] of [['/app/chat/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?mode=complete', 'Chat sentinel'], ['/app/match/example?mode=complete', 'Match sentinel'], ['/onboarding?mode=incomplete', 'Onboarding sentinel'], ['/app/settings?mode=complete', 'Settings sentinel']]) {
        await go(path); await page.getByRole('heading', { name: heading, exact: true }).waitFor()
        assert.equal(await nav().count(), 0)
      }
    })
    await t.test('touch navigation works at Android and iPhone-sized viewports without overflow',async()=>{
      // Chromium touch/viewport emulation, not Safari or real mobile OS evidence.
      for(const [width,height]of [[360,640],[390,844]]){
        const touch=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'})
        try{
          await touch.route('**/*',route=>{
            const url=new URL(route.request().url())
            if(url.origin!==origin||/^\/(?:api|rest|storage|auth\/v1)\//.test(url.pathname)){remote.push(url.pathname);return route.abort()}
            return route.continue()
          })
          const mobile=await touch.newPage();mobile.setDefaultTimeout(8000)
          await mobile.goto(origin+'/app/today?mode=complete')
          const navigation=mobile.getByRole('navigation',{name:'Main navigation',exact:true})
          await navigation.waitFor()
          for(const name of ['Connections','Profile','Today']){
            const link=navigation.getByRole('link',{name,exact:true});await link.tap()
            await mobile.getByRole('heading',{name,exact:true}).waitFor()
            assert.equal(await link.getAttribute('aria-current'),'page')
            assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
            const box=await navigation.boundingBox();assert.ok(box.y>=0&&box.y+box.height<=height+1)
          }
          await navigation.getByRole('link',{name:'Profile',exact:true}).tap()
          await mobile.getByRole('link',{name:'Settings',exact:true}).tap()
          await mobile.getByRole('heading',{name:'Settings sentinel',exact:true}).waitFor()
          assert.equal(await navigation.count(),0)
          await mobile.getByRole('link',{name:'Back to Profile',exact:true}).tap();await navigation.waitFor()
        }finally{await touch.close()}
      }
    })
    await t.test('pending, unverified and incomplete sessions never expose protected page bodies or primary navigation', async () => {
      for (const [mode, heading] of [['loading', 'Checking your account…'], ['stale', 'Unable to continue'], ['incomplete', 'Onboarding sentinel']]) {
        await go('/app/profile?mode=' + mode); await page.getByRole('heading', { name: heading, exact: true }).waitFor()
        assert.equal(await nav().count(), 0); assert.equal(await page.getByRole('heading', { name: 'Profile', exact: true }).count(), 0)
      }
      await go('/app/connections'); await login()
      await page.getByRole('heading', { name: 'Connections', exact: true }).waitFor()
      await nav().waitFor()
      await go('/app/profile?mode=login-incomplete'); await login()
      await page.getByRole('heading', { name: 'Onboarding sentinel' }).waitFor()
      assert.equal(await nav().count(), 0)
    })
    await t.test('Safety conversation and independent Account Privacy Login returns stay intact', async () => {
      const conversation = 'abcdef12-3456-4789-abcd-1234567890ab'
      await go('/app/safety?conversation=' + conversation); await login()
      await page.getByRole('heading', { name: 'Safety sentinel' }).waitFor()
      assert.equal(new URL(page.url()).search, '?conversation=' + conversation)
      assert.equal(await nav().count(), 0)
      await go('/account-privacy?mode=login-incomplete'); await login()
      await page.getByRole('heading', { name: 'Account privacy', exact: true }).waitFor()
      assert.equal(new URL(page.url()).pathname, '/account-privacy'); assert.equal(await nav().count(), 0)
    })
    await t.test('invalid callback and reset links show safe recovery without protected access or URL remnants', async () => {
      await go('/auth/callback?mode=invalid-callback&error_description=untrusted-value#access_token=offline-invalid')
      await page.getByRole('heading', { name: 'Unable to continue' }).waitFor()
      assert.equal(await nav().count(), 0)
      assert.equal(new URL(page.url()).search, ''); assert.equal(new URL(page.url()).hash, '')
      assert.doesNotMatch(await page.locator('body').innerText(), /untrusted-value|offline-invalid/)
      await go('/reset-password')
      await page.getByRole('heading', { name: 'Reset link unavailable' }).waitFor()
      await page.getByRole('link', { name: 'Request a new reset link' }).click()
      await page.getByRole('heading', { name: 'Forgot your password?' }).waitFor()
    })
    await t.test('keyboard focus and validation feedback remain accessible with reduced motion', async () => {
      await go('/login')
      await page.getByLabel('Email', { exact: true }).focus(); await page.keyboard.press('Tab')
      assert.equal(await page.getByLabel('Password', { exact: true }).evaluate(el => el === document.activeElement), true)
      assert.equal(await page.getByLabel('Password', { exact: true }).evaluate(el => getComputedStyle(el).outlineStyle), 'solid')
      await page.getByRole('button', { name: 'Log in', exact: true }).click()
      assert.equal(await page.getByLabel('Email', { exact: true }).getAttribute('aria-invalid'), 'true')
      assert.equal(await page.getByLabel('Email', { exact: true }).evaluate(el => el === document.activeElement), true)
      assert.equal(await page.getByLabel('Email', { exact: true }).evaluate(el => getComputedStyle(el).transitionDuration), '0s')
      await go('/app/today?mode=complete'); await nav().waitFor()
      await page.keyboard.press('Tab')
      assert.equal(await page.getByRole('link', { name: 'Skip to content' }).evaluate(el => el === document.activeElement), true)
      await page.keyboard.press('Enter')
      assert.equal(await page.locator('#app-content').evaluate(el => el === document.activeElement), true)
    })
    await t.test('all entry screens and main navigation fit mobile, desktop and enlarged text without overflow', async () => {
      for (const [width, height] of [[320, 568], [390, 844], [1280, 900]]) {
        await page.setViewportSize({ width, height })
        for (const path of ['/', '/login', '/signup', '/verify-email', '/forgot-password', '/reset-password', '/app/today?mode=complete']) {
          await go(path); await page.getByRole('heading').first().waitFor()
          for (const size of ['16px', '32px']) {
            await page.evaluate(size => { document.documentElement.style.fontSize = size }, size)
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${path}, ${width}px, ${size}`)
            if (path.startsWith('/app/today')) {
              // At enlarged text the mobile navigation is taller; the final control
              // must remain scrollable above it rather than being covered forever.
              await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
              const footer = await page.locator('#app-content .auth-card').boundingBox(), navigation = await nav().boundingBox()
              if (width < 768) assert.ok(footer.y + footer.height <= navigation.y, 'Bottom navigation covers the final control')
            }
          }
        }
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = '16px' })
      await go('/'); await page.getByRole('heading').first().waitFor(); await screenshot('landing-desktop')
      assert.deepEqual(remote, []); assert.deepEqual(errors, [])
    })
    await context.close()
  } finally { await browser?.close(); await server.close() }
})
