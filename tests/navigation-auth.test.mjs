import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
async function load(path, mocks) {
  const exports = {}
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, { exports, require: name => name.endsWith('.css') ? {} : mocks[name] ?? require(name) })
  return exports
}
function findAll(node, type) {
  if (!node || typeof node !== 'object') return []
  return [...(node.type === type ? [node] : []), ...[node.props?.children].flat(Infinity).flatMap(child => findAll(child, type))]
}
let pathname = '/app/today'
const { AppShell } = await load('../src/components/AppShell.tsx', {
  'react-router-dom': { useLocation: () => ({ pathname }), Link: 'link', NavLink: 'navlink' },
  'lucide-react': { CalendarDays: 'svg', Heart: 'svg', UserRound: 'svg' },
  './Wordmark': { Wordmark: 'wordmark' }, './ui/Surface': { Surface: 'surface' },
})
test('only the three canonical primary pages (and trailing slashes) show the same labeled navigation', () => {
  for (pathname of ['/app/today', '/app/connections', '/app/profile', '/app/today/', '/app/connections/', '/app/profile/']) {
    const tree = AppShell({ children: 'Authorized content' })
    const nav = findAll(tree, 'nav')
    assert.equal(nav.length, 1); assert.equal(nav[0].props['aria-label'], 'Main navigation')
    assert.deepEqual(findAll(nav[0], 'navlink').map(n => n.props.to), ['/app/today', '/app/connections', '/app/profile'])
    for (const link of findAll(nav[0], 'navlink')) {
      assert.equal(findAll(link, 'svg')[0].props['aria-hidden'], 'true')
    }
    assert.equal(findAll(tree, 'main')[0].props.id, 'app-content')
    assert.equal(findAll(tree, 'a')[0].props.href, '#app-content')
  }
})
test('secondary, chat, onboarding and unknown paths never select primary navigation', () => {
  for (pathname of ['/app/chat', '/app/chat/00000000-0000-4000-8000-000000000007', '/app/match/example', '/app/settings', '/app/disclosure', '/app/preferences', '/app/safety', '/app/moderation', '/account-privacy', '/onboarding', '/app/profile/extra', '/app/today-extra']) {
    assert.equal(findAll(AppShell({ children: 'Content' }), 'nav').length, 0, pathname)
  }
})
const { ProtectedRoute } = await load('../src/auth/ProtectedRoute.tsx', {
  'react-router-dom': { Outlet: 'outlet', useLocation: () => ({ pathname }) },
  '../components/AuthResolution': { AuthResolution: 'guard' },
  '../components/AuthLayout': { AuthLayout: 'auth-layout' },
  '../components/AppShell': { AppShell: 'app-shell' },
  '../components/LogoutButton': { LogoutButton: 'logout' },
})
test('the shell stays inside the verified guard; logout appears only in Settings and standalone onboarding', () => {
  pathname = '/app/profile'
  const tree = ProtectedRoute({ destination: '/app/today' })
  assert.equal(tree.type, 'guard'); assert.equal(tree.props.requiredDestination, '/app/today')
  assert.equal(tree.props.returnTo, '/app/profile')
  assert.equal(tree.props.children.type, 'app-shell')
  assert.equal(findAll(tree, 'outlet').length, 1); assert.equal(findAll(tree, 'logout').length, 0)
  for (pathname of ['/app/today', '/app/connections', '/app/profile/edit', '/app/preferences', '/app/disclosure', '/app/profile/photos']) assert.equal(findAll(ProtectedRoute({ destination: '/app/today' }), 'logout').length, 0)
  for (pathname of ['/app/settings', '/app/settings/']) assert.equal(findAll(ProtectedRoute({ destination: '/app/today' }), 'logout').length, 1)
  pathname = '/onboarding'
  assert.equal(findAll(ProtectedRoute({ destination: '/onboarding' }), 'logout').length, 1)
})
test('chat and onboarding retain their existing layouts with no application shell', () => {
  for (const props of [{ destination: '/app/today', layout: 'chat' }, { destination: '/onboarding' }]) {
    const tree = ProtectedRoute(props)
    assert.equal(tree.type, 'guard'); assert.equal(tree.props.children.type, 'auth-layout')
    assert.equal(findAll(tree, 'app-shell').length, 0)
    assert.equal(tree.props.children.props.variant, props.layout ?? 'entry')
  }
})
const { AuthLayout } = await load('../src/components/AuthLayout.tsx', {
  'react-router-dom': { Link: 'link' }, './Wordmark': { Wordmark: 'wordmark' }, './ui/Surface': { Surface: 'surface' },
})
test('entry styling and home link are opt-in; default and full-screen chat framing remain independent', () => {
  const entry = AuthLayout({ variant: 'entry', children: 'Form' })
  assert.match(entry.props.className, /auth-entry/)
  assert.equal(findAll(entry, 'link')[0].props.to, '/')
  assert.equal(findAll(entry, 'surface')[0].props.as, 'section')
  for (const variant of ['default', 'chat']) {
    const tree = AuthLayout({ variant, children: 'Content' })
    assert.doesNotMatch(tree.props.className, /auth-entry/)
    assert.equal(findAll(tree, 'link').length, 0)
    assert.equal(findAll(tree, 'section').length, 1)
  }
})
