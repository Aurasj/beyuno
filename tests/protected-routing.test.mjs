import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { matchRoutes } from 'react-router-dom'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = await readFile(new URL('../src/app/router.tsx', import.meta.url), 'utf8')
const exports = {}
runInNewContext(ts.transpileModule(source.replaceAll('import.meta.env.DEV', 'false'), { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText, {
  exports,
  require: name => {
    if (name === 'react-router-dom') return { createBrowserRouter: routes => routes }
    if (name.startsWith('../pages/') || name === '../auth/ProtectedRoute') return new Proxy({}, { get: (_, property) => property })
    return require(name)
  },
})

test('all app routes and onboarding are nested under the appropriate guard', () => {
  for (const path of ['/onboarding', '/app/today', '/app/chat', '/app/chat/test-id', '/app/match/test-id', '/app/connections', '/app/profile', '/app/profile/edit', '/app/profile/interests', '/app/profile/photos', '/app/settings', '/app/preferences', '/app/disclosure']) {
    const matches = matchRoutes(exports.router, path)
    assert.equal(matches.length, 2, path)
    assert.equal(matches[0].route.element.type, 'ProtectedRoute', path)
    assert.equal(matches[0].route.element.props.destination, path === '/onboarding' ? '/onboarding' : '/app/today')
  }
})
test('public auth, callback, landing and legal routes remain outside guards', () => {
  for (const path of ['/', '/login', '/signup', '/verify-email', '/auth/callback', '/forgot-password', '/reset-password', '/terms', '/privacy']) {
    const matches = matchRoutes(exports.router, path)
    assert.equal(matches.length, 1, path)
    assert.notEqual(matches[0].route.element.type, 'ProtectedRoute', path)
  }
})
test('unknown URLs including register use the branded 404 without a guard redirect', () => {
  for (const path of ['/missing', '/app/missing', '/register', '/signup/extra']) {
    const matches = matchRoutes(exports.router, path)
    assert.equal(matches.length, 1)
    assert.equal(matches[0].route.element.type, 'NotFoundPage')
  }
})
test('every route has a safe error boundary, including protected child routes', () => {
  for (const path of ['/', '/signup', '/auth/callback', '/onboarding', '/app/today', '/missing']) {
    assert.equal(matchRoutes(exports.router, path)[0].route.errorElement.type, 'RouteErrorPage')
  }
})

// Same lightweight component mocks used by the existing routing tests; no Auth
// requests or browser/database services are invoked.
const landingCode = ts.transpileModule(await readFile(new URL('../src/pages/LandingPage.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText
function landingHarness(resolve) {
  const auth = { session: null, isAuthenticated: false }
  let verified = null, effect, snapshot
  const page = {}
  runInNewContext(landingCode, { exports: page, require: name => ({
    react: { useState: () => [verified, value => { verified = value }], useEffect: fn => { effect = fn } },
    'react-router-dom': { Link: 'a' },
    '../auth/useAuth': { useAuth: () => {
      // AuthProvider emits a new context value when the store changes.
      if (!snapshot || snapshot.session !== auth.session || snapshot.isAuthenticated !== auth.isAuthenticated) snapshot = { ...auth }
      return snapshot
    } },
    '../auth/auth-destination': { createDestinationResolver: () => resolve },
    '../lib/supabase': { supabase: {} },
    '../components/Wordmark': { Wordmark: 'wordmark' },
    '../components/ui/Surface': { Surface: 'section' },
    '../styles/navigation-auth.css': {},
  })[name] ?? require(name) })
  const links = () => {
    const found = []
    const visit = node => {
      if (!node || typeof node !== 'object') return
      if (node.type === 'footer') return
      if (node.type === 'a') found.push([node.props.children, node.props.to])
      for (const child of [node.props?.children].flat(Infinity)) visit(child)
    }
    visit(page.LandingPage())
    return found
  }
  return { auth, links, check: () => effect() }
}
const publicLinks = [['Create account', '/signup'], ['Log in', '/login']]
test('landing offers public navigation without querying Auth for logged-out or unresolved sessions', () => {
  const page = landingHarness(() => assert.fail('No session verification before auth is ready'))
  assert.deepEqual(page.links(), publicLinks); page.check()
  page.auth.session = { user: { id: 'cached' } }
  assert.deepEqual(page.links(), publicLinks); page.check()
})
test('landing exposes Today only after shared verification; onboarding stays delegated to its route guard', async () => {
  for (const destination of ['/app/today', '/onboarding']) {
    const page = landingHarness(async () => ({ destination }))
    page.auth.session = { user: { id: 'verified' } }; page.auth.isAuthenticated = true
    assert.deepEqual(page.links(), publicLinks)
    page.check(); await Promise.resolve()
    assert.deepEqual(page.links(), [['Go to Today', '/app/today']])
    page.auth.isAuthenticated = false
    assert.deepEqual(page.links(), publicLinks)
    page.auth.isAuthenticated = true
    assert.deepEqual(page.links(), publicLinks)
  }
})
test('landing rejects stale, failed and cancelled verification results', async () => {
  const failed = landingHarness(async () => ({ error: 'Session not verified' }))
  failed.auth.session = { user: { id: 'invalid' } }; failed.auth.isAuthenticated = true
  failed.links(); failed.check(); await Promise.resolve()
  assert.deepEqual(failed.links(), publicLinks)
  let finish
  const page = landingHarness(() => new Promise(resolve => { finish = resolve }))
  page.auth.session = { user: { id: 'old' } }; page.auth.isAuthenticated = true
  page.links(); const cancel = page.check()
  cancel(); page.auth.session = { user: { id: 'new' } }
  finish({ destination: '/app/today' }); await Promise.resolve()
  assert.deepEqual(page.links(), publicLinks)
})
