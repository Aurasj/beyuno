// Pure React rendering and local asset checks. No browser, Auth, SQL or network.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url), root = fileURLToPath(new URL('../', import.meta.url)), modules = new Map()
function load(path) {
  const file = resolve(root, path)
  if (modules.has(file)) return modules.get(file)
  const exports = {}
  modules.set(file, exports)
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2023,
  } }).outputText
  runInNewContext(code, { exports, require: spec => {
    if (!spec.startsWith('.')) return require(spec)
    const dependency = resolve(dirname(file), spec)
    return load(existsSync(dependency) ? dependency : dependency + '.tsx')
  } })
  return exports
}
const { Button, IconButton } = load('src/components/ui/Button.tsx')
const { Field } = load('src/components/ui/Field.tsx')
const { Surface } = load('src/components/ui/Surface.tsx')
const { StatusMessage } = load('src/components/ui/StatusMessage.tsx')
const { Sheet } = load('src/components/ui/Sheet.tsx')
const { Wordmark } = load('src/components/Wordmark.tsx')
const html = (component, props, ...children) => renderToStaticMarkup(createElement(component, props, ...children))

test('buttons default to non-submitting actions and preserve explicit native form semantics', () => {
  assert.match(html(Button, {}, 'Continue'), /type="button"/)
  const submit = html(Button, { type: 'submit', name: 'intent', value: 'save' }, 'Save')
  assert.match(submit, /type="submit"/); assert.match(submit, /name="intent"/); assert.match(submit, /value="save"/)
})
test('loading and disabled actions remain named and cannot be submitted again', () => {
  const busy = html(Button, { loading: true }, 'Save changes')
  assert.match(busy, /disabled=""/); assert.match(busy, /aria-busy="true"/); assert.match(busy, /Save changes/)
  assert.match(html(Button, { disabled: true }, 'Continue'), /disabled=""/)
  for (const variant of ['primary', 'secondary', 'ghost', 'danger']) assert.match(html(Button, { variant }, 'Action'), new RegExp('beyuno-button--' + variant))
})
test('icon actions expose their explicit accessible name and hide decorative content', () => {
  const mark = html(IconButton, { label: 'Close details' }, '×')
  assert.match(mark, /aria-label="Close details"/); assert.match(mark, /aria-hidden="true"/); assert.match(mark, /type="button"/)
})
test('fields associate labels, hints and errors without discarding existing descriptions or native constraints', () => {
  const mark = html(Field, { id: 'email', label: 'Email', hint: 'Only used to sign in.', error: 'Check the address.',
    'aria-describedby': 'additional-help', type: 'email', name: 'email', required: true, autoComplete: 'email', disabled: true })
  for (const attribute of ['for="email"', 'id="email"', 'aria-describedby="additional-help email-hint email-error"', 'aria-invalid="true"',
    'role="alert"', 'type="email"', 'name="email"', 'required=""', 'autoComplete="email"', 'disabled=""']) assert.ok(mark.includes(attribute), attribute)
})
test('generated field IDs are distinct and select/textarea retain their native controls', () => {
  const mark = renderToStaticMarkup(createElement('div', {}, createElement(Field, { label: 'First' }), createElement(Field, { label: 'Second' })))
  const ids = [...mark.matchAll(/<input[^>]*id="([^"]+)"/g)].map(m => m[1])
  assert.equal(ids.length, 2); assert.notEqual(ids[0], ids[1])
  for (const id of ids) assert.ok(mark.includes('for="' + id + '"'))
  assert.match(html(Field, { as: 'textarea', label: 'About', rows: 4, maxLength: 500 }), /<textarea[^>]*rows="4"[^>]*maxLength="500"/)
  assert.match(html(Field, { as: 'select', label: 'Preference' }, createElement('option', { value: 'one' }, 'One')), /<select[^>]*>.*<option value="one">One<\/option>/)
})
test('fields retain caller invalid state without inventing an error', () => {
  const mark = html(Field, { label: 'Answer', 'aria-invalid': 'grammar', 'aria-describedby': 'existing-help' })
  assert.match(mark, /aria-invalid="grammar"/); assert.match(mark, /aria-describedby="existing-help"/)
  assert.doesNotMatch(mark, /role="alert"/)
})
test('surfaces preserve semantic sections and status tones use appropriate announcements', () => {
  assert.match(html(Surface, { as: 'section', elevated: true, 'aria-label': 'Details' }, 'Content'), /^<section[^>]*aria-label="Details"[^>]*beyuno-surface--elevated/)
  for (const tone of ['info', 'success', 'danger']) {
    const mark = html(StatusMessage, { tone }, '<private text>')
    assert.match(mark, new RegExp('role="' + (tone === 'danger' ? 'alert' : 'status') + '"'))
    assert.match(mark, /aria-atomic="true"/); assert.match(mark, /&lt;private text&gt;/)
  }
})
test('wordmark has one accessible name and the approved text with a separate dot', () => {
  const mark = html(Wordmark)
  assert.match(mark, /role="img" aria-label="Beyuno"/)
  assert.match(mark, /beyuno<span class="beyuno-wordmark-dot" aria-hidden="true">\.<\/span>/)
})
test('sheet has a named native dialog and an explicit non-submitting close action', () => {
  const mark = html(Sheet, { open: false, onOpenChange: () => {}, title: 'Details', description: 'Read these details.' }, 'Content')
  assert.match(mark, /^<dialog/); assert.match(mark, /aria-labelledby="[^"]+"/); assert.match(mark, /aria-describedby="[^"]+"/)
  assert.match(mark, /<h2[^>]*tabindex="-1">Details<\/h2>/); assert.match(mark, /aria-label="Close"/)
  assert.doesNotMatch(mark, /<dialog[^>]* open(?:=|\s|>)/)
})

const theme = readFileSync(resolve(root, 'src/styles/theme.css'), 'utf8')
const tokens = Object.fromEntries([...theme.matchAll(/--beyuno-([a-z-]+):\s*(#[a-f0-9]{6});/gi)].map(m => [m[1], m[2].toUpperCase()]))
test('Dark Calm color tokens match the owner-approved palette', () => {
  assert.deepEqual(tokens, { background: '#0F1018', surface: '#191925', elevated: '#252436', primary: '#A994EA', text: '#F6F3FC',
    'text-secondary': '#B9B4CA', border: '#343248', success: '#6BC7AF', danger: '#E8798F' })
})
test('text, action labels and focus colors retain accessible contrast on their intended backgrounds', () => {
  const luminance = color => color.slice(1).match(/../g).map(v => parseInt(v, 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
  const contrast = (a, b) => { const x = luminance(tokens[a]), y = luminance(tokens[b]); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05) }
  for (const background of ['background', 'surface', 'elevated']) {
    for (const foreground of ['text', 'text-secondary', 'success', 'danger']) assert.ok(contrast(foreground, background) >= 4.5, foreground + '/' + background)
    assert.ok(contrast('primary', background) >= 3, 'Focus outline')
  }
  assert.ok(contrast('background', 'primary') >= 4.5); assert.ok(contrast('background', 'danger') >= 4.5)
})
test('Manrope is self-hosted with swap/fallback and its license and asset checksums', () => {
  assert.match(theme, /url\("\/fonts\/Manrope-Variable\.ttf"\)/); assert.match(theme, /font-display: swap/)
  assert.match(theme, /font-weight: 200 800/); assert.match(theme, /"Manrope", ui-sans-serif, system-ui, sans-serif/)
  assert.doesNotMatch(theme, /https?:\/\//)
  const readme = readFileSync(resolve(root, 'public/fonts/README.md'), 'utf8')
  for (const file of ['Manrope-Variable.ttf', 'Manrope-OFL.txt']) {
    const bytes = readFileSync(resolve(root, 'public/fonts/' + file))
    assert.ok(readme.includes(createHash('sha256').update(bytes).digest('hex')))
  }
  assert.match(readFileSync(resolve(root, 'public/fonts/Manrope-OFL.txt'), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/)
})
