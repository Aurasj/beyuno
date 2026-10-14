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
  for (const path of ['/onboarding', '/app/today', '/app/chat', '/app/chat/test-id', '/app/match/test-id', '/app/connections', '/app/profile', '/app/settings', '/app/preferences']) {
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
