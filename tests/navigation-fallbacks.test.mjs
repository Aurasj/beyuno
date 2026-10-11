import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const codes = await Promise.all(['NotFoundPage', 'RouteErrorPage'].map(async name => ts.transpileModule(
  await readFile(new URL(`../src/pages/${name}.tsx`, import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
).outputText))
function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (predicate(node)) return node
  for (const child of [node.props?.children].flat(Infinity)) {
    const result = find(child, predicate)
    if (result) return result
  }
}
function harness(auth = {}, errorPage = false) {
  let returning = false, reloads = 0
  const mocks = {
    react: { useState: () => [returning, value => { returning = value }] },
    'react-router-dom': { Link: 'a', useRouteError: () => { throw new Error('Sensitive exception must not be read') } },
    '../auth/useAuth': { useAuth: () => auth },
    '../components/AuthLayout': { AuthLayout: 'main' },
    '../components/AuthResolution': { AuthResolution: 'resolution' },
  }
  const exports = {}
  runInNewContext(codes[errorPage ? 1 : 0], {
    exports, require: name => mocks[name] ?? require(name),
    window: { location: { reload: () => reloads++ } },
  })
  return { render: () => errorPage ? exports.RouteErrorPage() : exports.NotFoundPage(), reloads: () => reloads }
}
test('anonymous 404 offers home; loading does not guess a destination', () => {
  const auth = { isLoading: true }
  const page = harness(auth)
  assert.match(JSON.stringify(page.render()), /Page not found/)
  assert.ok(find(page.render(), node => node.props?.role === 'status'))
  assert.equal(find(page.render(), node => node.type === 'a'), undefined)
  auth.isLoading = false
  assert.equal(find(page.render(), node => node.type === 'a').props.to, '/')
})
test('authenticated 404 waits for intent then uses shared resolution, including auth errors and recovery', () => {
  for (const auth of [{ session: { user: { id: 'one' } } }, { error: 'Unavailable' }, { recovery: 'active' }, { recovery: 'blocked' }]) {
    const page = harness(auth)
    assert.equal(page.render().type, 'main')
    find(page.render(), node => node.type === 'button').props.onClick()
    assert.equal(page.render().type, 'resolution')
    auth.session = null; auth.error = null; auth.recovery = 'none'
    assert.equal(find(page.render(), node => node.type === 'a').props.to, '/')
  }
})
test('route error UI is generic and provides reload and home without reading exception details', () => {
  const page = harness({}, true)
  assert.match(JSON.stringify(page.render()), /Something went wrong/)
  assert.equal(find(page.render(), node => node.type === 'a').props.to, '/')
  find(page.render(), node => node.type === 'button').props.onClick()
  assert.equal(page.reloads(), 1)
})
