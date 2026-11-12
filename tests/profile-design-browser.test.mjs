// Real pinned Chromium + real frontend components; all services are local fakes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

test('Phase 3 onboarding, owner profile and gallery previews', { skip: process.env.RUN_PROFILE_DESIGN_BROWSER !== '1', timeout: 120000 }, async t => {
  const { chromium } = await import('playwright')
  const server = await createServer({ configFile: false, envDir: false, appType: 'custom', plugins: [react(), tailwindcss()], logLevel: 'silent',
    resolve: { alias: [{ find: './preference-consent-service', replacement: resolve('tests/fixtures/profile-design-services.ts') },{ find: /^(?:\.\.\/)+(?:lib\/supabase|onboarding\/profile-service|profile\/(?:profile-service|interests-service|photo-service|disclosure-enrollment-service)|preferences\/preferences-service|privacy\/preference-consent-service)$/, replacement: resolve('tests/fixtures/profile-design-services.ts') }] },
    server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false, proxy: {} } })
  const template = '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Offline Profile preview</title></head><body><div id="root"></div><script type="module" src="/tests/fixtures/profile-design.tsx"></script></body></html>'
  server.middlewares.use((req, res, next) => {
    if (!/^\/(?:app\/|onboarding(?:\?|$)|login(?:\?|$))/.test(req.url)) return next()
    void server.transformIndexHtml(req.url, template).then(html => { res.setHeader('Content-Type', 'text/html'); res.end(html) }, next)
  })
  let browser, page, origin
  const remote = [], errors = []
  const go = path => page.goto(origin + path)
  const snapshot = () => page.evaluate(() => window.design3Preview.snapshot())
  const screenshot = async name => {
    if (!process.env.DESIGN_PHASE3_SCREENSHOTS) return
    await page.evaluate(async () => { window.scrollTo(0, 0); await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
    await mkdir(process.env.DESIGN_PHASE3_SCREENSHOTS, { recursive: true })
    await page.screenshot({ path: resolve(process.env.DESIGN_PHASE3_SCREENSHOTS, name + '.png'), fullPage: true })
  }
  const check = (name, fn) => t.test(name, async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin || /^\/(?:api|rest|storage|auth)\//.test(url.pathname)) { remote.push(url.pathname); return route.abort() }
      return route.continue()
    })
    page = await context.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message))
    try { await fn() } finally { await context.close() }
  })
  try {
    await server.listen(); origin = 'http://127.0.0.1:' + server.httpServer.address().port
    browser = await chromium.launch({ headless: true })
    await check('three groups save narrow patches, resume after reload, and never enroll disclosure automatically', async () => {
      await go('/onboarding?mode=new'); await page.getByRole('heading', { name: 'About You', exact: true }).waitFor()
      assert.equal(await page.locator('input[type=date]').count(), 0)
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      assert.equal(await page.getByLabel('First name', { exact: true }).getAttribute('aria-invalid'), 'true')
      await page.getByLabel('First name', { exact: true }).fill(' Ana ')
      await page.getByRole('radio', { name: 'Let me describe', exact: true }).check()
      await page.getByLabel('In your own words', { exact: true }).fill('Agender')
      await page.getByLabel('City', { exact: true }).fill('Bucharest'); await screenshot('onboarding-about')
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByRole('heading', { name: 'Interests & About', exact: true }).waitFor()
      assert.equal((await snapshot()).profile.onboarding_completed_at, null)
      await page.getByLabel('A little about you (optional)', { exact: true }).fill('Books, music and long walks.')
      await page.getByRole('checkbox', { name: 'Reading', exact: true }).check()
      await screenshot('onboarding-interests')
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByRole('heading', { name: 'Dating Preferences', exact: true }).waitFor()
      await page.reload(); await page.getByRole('heading', { name: 'Dating Preferences', exact: true }).waitFor()
      assert.equal((await snapshot()).profile.bio, 'Books, music and long walks.')
      assert.deepEqual((await snapshot()).interests.ids, ['reading'])
      const sensitiveChoice=page.getByRole('checkbox',{name:/I explicitly consent to Beyuno/});await sensitiveChoice.waitFor();assert.equal(await sensitiveChoice.isChecked(),false);await sensitiveChoice.check();await page.getByRole('button',{name:'Give explicit preference consent',exact:true}).click()
      await page.getByRole('checkbox', { name: 'Woman', exact: true }).check()
      await page.getByLabel('Minimum age', { exact: true }).fill('25'); await page.getByLabel('Maximum age', { exact: true }).fill('40')
      await page.getByRole('radio', { name: /Long-term relationship/ }).check(); await screenshot('onboarding-preferences')
      await page.getByRole('button',{name:'Withdraw preference consent and remove current preferences',exact:true}).click();await sensitiveChoice.waitFor();assert.equal(await sensitiveChoice.isChecked(),false);await sensitiveChoice.check();await page.getByRole('button',{name:'Give explicit preference consent',exact:true}).click();await page.getByLabel('Maximum age',{exact:true}).waitFor();assert.equal(await page.getByLabel('Maximum age',{exact:true}).inputValue(),'99');assert.equal(await page.getByRole('checkbox',{name:'Woman',exact:true}).isChecked(),false);await page.getByRole('checkbox',{name:'Woman',exact:true}).check();await page.getByLabel('Minimum age',{exact:true}).fill('25');await page.getByLabel('Maximum age',{exact:true}).fill('40');await page.getByRole('radio',{name:/Long-term relationship/}).check()
      await page.getByRole('button', { name: 'Complete profile', exact: true }).click()
      await page.getByRole('heading', { name: 'Getting to know each other', exact: true }).waitFor()
      assert.ok((await snapshot()).profile.onboarding_completed_at)
      assert.equal(await page.locator('.disclosure-choice input').isChecked(), false)
      assert.equal(await page.getByRole('button', { name: 'Choose automatic profile disclosure', exact: true }).isDisabled(), true)
    })
    await check('partial saves and Back preserve input; a reload resumes the correct incomplete group', async () => {
      await go('/onboarding?mode=new'); await page.getByLabel('First name', { exact: true }).fill('Ana')
      await page.getByRole('radio', { name: 'Woman', exact: true }).check(); await page.getByLabel('City', { exact: true }).fill('Bucharest')
      await page.evaluate(() => window.design3Preview.fail('profile-step-2'))
      await page.getByRole('button', { name: 'Continue', exact: true }).click(); await page.getByRole('alert').waitFor()
      assert.equal((await snapshot()).profile.first_name, 'Ana'); assert.equal((await snapshot()).profile.city, null)
      assert.equal(await page.getByLabel('City', { exact: true }).inputValue(), 'Bucharest')
      await page.reload(); await page.getByRole('heading', { name: 'About You', exact: true }).waitFor()
      assert.equal(await page.getByLabel('First name', { exact: true }).inputValue(), 'Ana')
      await page.getByLabel('City', { exact: true }).fill('Bucharest'); await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByLabel('A little about you (optional)', { exact: true }).fill('Unsaved biography')
      await page.getByRole('button', { name: 'Back', exact: true }).click(); await page.getByRole('button', { name: 'Continue', exact: true }).click()
      assert.equal(await page.getByLabel('A little about you (optional)', { exact: true }).inputValue(), 'Unsaved biography')
    })
    await check('Profile Hub has no private photos; edit warns, restores focus, keeps drafts and saves safely', async () => {
      await go('/app/profile'); await page.getByRole('region', { name: 'Your profile summary' }).waitFor()
      assert.equal(await page.locator('img').count(), 0); await screenshot('profile-hub-mobile')
      await page.getByRole('link', { name: /Edit Profile Your personal/ }).click()
      // Navigation and authenticated profile loading finish after the click.
      await page.getByRole('heading', { name: 'Edit Profile', exact: true }).waitFor()
      assert.equal(await page.getByRole('link', { name: 'Back to Profile', exact: true }).count(), 1)
      assert.equal(await page.getByRole('button', { name: 'Log out', exact: true }).count(), 0)
      await page.getByLabel('City', { exact: true }).fill('Unsaved Cluj')
      await screenshot('edit-profile-mobile')
      const back = page.getByRole('link', { name: 'Back to Profile', exact: true }).last()
      await back.click(); const dialog = page.getByRole('dialog', { name: 'Leave without saving?' }); await dialog.waitFor()
      await page.getByRole('button', { name: 'Stay and edit', exact: true }).click()
      assert.equal(await page.getByLabel('City', { exact: true }).inputValue(), 'Unsaved Cluj')
      assert.equal(await back.evaluate(el => el === document.activeElement), true)
      assert.equal(await page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }), true)
      await page.goBack(); await dialog.waitFor()
      await page.getByRole('button', { name: 'Stay and edit', exact: true }).click()
      assert.equal(await page.getByLabel('City', { exact: true }).inputValue(), 'Unsaved Cluj')
      await back.click(); await dialog.waitFor(); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
      await back.click(); await page.getByRole('button', { name: 'Leave without saving', exact: true }).click()
      await page.getByRole('heading', { name: 'My Profile', exact: true }).waitFor(); assert.equal((await snapshot()).profile.city, 'Bucharest')
      await page.getByRole('link', { name: /Edit Profile Your personal/ }).click(); await page.getByLabel('City', { exact: true }).fill('Cluj')
      await page.evaluate(() => window.design3Preview.fail('profile-save'))
      await page.getByRole('button', { name: 'Save Changes', exact: true }).click(); await page.getByRole('alert').waitFor()
      assert.equal(await page.getByLabel('City', { exact: true }).inputValue(), 'Cluj')
      await page.getByRole('button', { name: 'Save Changes', exact: true }).click(); await page.getByText('Your profile has been updated.', { exact: true }).waitFor()
      assert.equal((await snapshot()).profile.city, 'Cluj'); await screenshot('edit-profile-saved')
    })
    await check('navigation waits for save confirmation; account changes discard another account’s in-memory draft', async () => {
      await go('/app/profile/edit'); await page.getByLabel('City', { exact: true }).fill('Saving Cluj')
      await page.evaluate(() => window.design3Preview.hold()); await page.getByRole('button', { name: 'Save Changes', exact: true }).click()
      await page.getByRole('link', { name: 'Back to Profile', exact: true }).last().click()
      await page.getByRole('dialog', { name: 'Saving your profile…' }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Leave without saving', exact: true }).isDisabled(), true)
      await page.evaluate(() => window.design3Preview.release()); await page.getByRole('heading', { name: 'My Profile', exact: true }).waitFor()
      await page.getByRole('link', { name: /Edit Profile Your personal/ }).click(); await page.getByLabel('City', { exact: true }).fill('Another unsaved city')
      await page.evaluate(() => window.design3Preview.switchAccount())
      await page.getByLabel('City', { exact: true }).waitFor(); await page.waitForFunction(() => document.getElementById('city')?.value === 'Cluj')
      assert.equal(await page.getByLabel('First name', { exact: true }).inputValue(), 'Other')
    })
    await check('interests and disclosure remain separate; maximum selections and explicit choice are preserved', async () => {
      await go('/app/profile/interests'); const region = page.getByRole('region', { name: 'Your interests', exact: true })
      for (const name of ['Music', 'Live music', 'Concerts', 'Cinema', 'Series', 'Reading', 'Podcasts', 'Hiking']) await region.getByRole('checkbox', { name, exact: true }).check()
      assert.equal(await region.getByRole('checkbox', { name: 'Nature', exact: true }).isDisabled(), true)
      await region.getByRole('button', { name: 'Save interests', exact: true }).click(); await region.getByText('Interests saved.', { exact: true }).waitFor()
      await region.getByRole('button', { name: 'Clear selections', exact: true }).click()
      assert.equal((await snapshot()).interests.ids.length, 8, 'Clear changes only the draft')
      assert.equal(await region.locator('input:checked').count(), 0)
      await screenshot('interests-mobile'); await page.getByRole('link', { name: 'Review disclosure choices', exact: true }).click()
      await page.locator('.disclosure-choice input').waitFor(); assert.equal(await page.locator('.disclosure-choice input').isChecked(), false)
      await screenshot('disclosure-mobile')
    })
    await check('persisted upload recovery blocks new actions and supports reselection, resume and uncertain cleanup', async () => {
      await go('/app/profile/photos'); await page.locator('.private-photo-preview').first().waitFor()
      await page.evaluate(() => window.design3Preview.uploadPending()); await page.getByRole('button', { name: 'Reload gallery', exact: true }).click()
      await page.getByRole('button', { name: 'Resume same upload', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Add photo 3', exact: true }).isDisabled(), true)
      assert.equal(await page.locator('#private-photo-3').isDisabled(), false)
      await page.locator('#private-photo-3').setInputFiles({ name: 'original.png', mimeType: 'image/png', buffer: Buffer.from('controlled original') })
      await page.getByRole('button', { name: 'Resume same upload', exact: true }).click()
      await page.waitForFunction(() => !document.body.textContent.includes('Resume same upload'))
      assert.ok((await page.evaluate(() => window.design3Preview.calls)).some(c => c.kind === 'gallery-resume'))
      await page.evaluate(() => { window.design3Preview.uploadPending(true); window.design3Preview.fail('gallery-cancel') })
      await page.getByRole('button', { name: 'Reload gallery', exact: true }).click()
      await page.getByRole('button', { name: 'Cancel upload', exact: true }).click(); await page.getByRole('alert').waitFor()
      assert.equal(await page.locator('.private-photo-preview').count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Cancel upload', exact: true }).isVisible(), true)
    })
    await check('owner gallery keeps upload, ordering, primary, removal and fail-closed preview behavior', async () => {
      await go('/app/profile/photos'); await page.locator('.private-photo-preview').first().waitFor()
      assert.equal(await page.locator('.private-photo-preview').count(), 2)
      await screenshot('private-photos-mobile')
      await page.getByRole('button', { name: 'Move photo 2 earlier', exact: true }).click(); await page.getByText('Your private gallery is saved.', { exact: true }).waitFor()
      assert.deepEqual((await snapshot()).gallery.photos.map(p => p.slot), [2, 1])
      await page.locator('#private-photo-3').setInputFiles({ name: 'offline.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6xQAAAAASUVORK5CYII=', 'base64') })
      await page.getByRole('button', { name: 'Add photo 3', exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll('.private-photo-preview').length === 3)
      await page.getByRole('button', { name: 'Set photo 3 as primary', exact: true }).click()
      await page.getByRole('region', { name: 'Photo slot 3', exact: true }).locator('.private-photo-primary').waitFor()
      assert.equal(await page.getByRole('button', { name: 'Set photo 3 as primary', exact: true }).isDisabled(), true)
      await page.getByRole('button', { name: 'Remove photo 3', exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll('.private-photo-preview').length === 2)
      await page.evaluate(() => window.design3Preview.fail('gallery-load')); await page.getByRole('button', { name: 'Reload gallery', exact: true }).click()
      await page.getByRole('alert').waitFor(); assert.equal(await page.locator('.private-photo-preview').count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Add photo 3', exact: true }).isDisabled(), true)
      await page.evaluate(() => window.design3Preview.cleanupPending()); await page.getByRole('button', { name: 'Reload gallery', exact: true }).click()
      await page.getByText('Photo cleanup is pending. Reload after the service has recovered.', { exact: true }).waitFor()
      assert.equal(await page.locator('#private-photo-3').isDisabled(), true)
    })
    await check('sensitive preference consent is separate, reversible, and refresh preserves drafts', async () => {
      await go('/app/preferences');await page.getByLabel('Maximum age',{exact:true}).fill('48')
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByLabel('Maximum age',{exact:true}).waitFor();assert.equal(await page.getByLabel('Maximum age',{exact:true}).inputValue(),'48')
      await page.getByRole('button',{name:'Withdraw preference consent and remove current preferences',exact:true}).click()
      const choice=page.getByRole('checkbox',{name:/I explicitly consent to Beyuno/});await choice.waitFor();assert.equal(await choice.isChecked(),false);assert.equal(await page.getByLabel('Maximum age',{exact:true}).count(),0);assert.equal((await snapshot()).preferences,null)
      await page.evaluate(()=>window.design3Preview.fail('consent-lost-ack'));await choice.check();await page.getByRole('button',{name:'Give explicit preference consent',exact:true}).click();await page.getByRole('alert').filter({hasText:'Your choice is not confirmed.'}).waitFor()
      assert.equal(await page.getByLabel('Maximum age',{exact:true}).isVisible(),false)
      await page.getByRole('button',{name:'Reload preference consent',exact:true}).click();await page.getByLabel('Maximum age',{exact:true}).waitFor();assert.equal(await page.getByLabel('Maximum age',{exact:true}).inputValue(),'99')
      const calls=await page.evaluate(()=>window.design3Preview.calls);assert.equal(calls.filter(c=>c.kind==='preference-consent-grant').length,1)
    })
    await check('every new child route retains Login return and onboarding guards', async () => {
      for (const path of ['/app/profile/edit', '/app/profile/interests', '/app/profile/photos']) {
        await go(path + '?mode=anonymous'); await page.getByRole('heading', { name: 'Welcome back' }).waitFor()
        assert.equal(await page.getByRole('navigation', { name: 'Main navigation', exact: true }).count(), 0)
        await page.getByLabel('Email', { exact: true }).fill('offline@example.invalid'); await page.getByLabel('Password', { exact: true }).fill('offline-password')
        await page.getByRole('button', { name: 'Log in', exact: true }).click(); await page.waitForURL(origin + path)
        assert.equal(await page.getByRole('navigation', { name: 'Main navigation', exact: true }).count(), 0)
      }
      // Separate fake incomplete account state, not a mutation of the old fixture.
      await page.evaluate(() => sessionStorage.clear()); await go('/app/profile/edit?mode=new')
      await page.getByRole('heading', { name: 'About You', exact: true }).waitFor()
      assert.equal(new URL(page.url()).pathname, '/onboarding')
    })
    await check('mobile, desktop, enlarged text and focus have no overflow or remote requests', async () => {
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        for (const path of ['/app/profile', '/app/profile/edit', '/app/profile/interests', '/app/profile/photos', '/app/preferences', '/app/disclosure']) {
          await go(path); await page.getByRole('heading').first().waitFor()
          for (const size of ['16px', '32px']) {
            await page.evaluate(size => { document.documentElement.style.fontSize = size }, size)
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, path + ' ' + width + ' ' + size)
          }
        }
      }
      await go('/app/profile'); await page.getByRole('region', { name: 'Your profile summary' }).waitFor(); await screenshot('profile-hub-desktop')
      await go('/app/preferences'); await page.getByLabel('Minimum age', { exact: true }).focus()
      assert.equal(await page.getByLabel('Minimum age', { exact: true }).evaluate(el => getComputedStyle(el).outlineStyle), 'solid')
      assert.deepEqual(remote, []); assert.deepEqual(errors, [])
    })
  } finally { await browser?.close(); await server.close() }
})
