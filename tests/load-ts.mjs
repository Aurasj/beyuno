import { readFile } from 'node:fs/promises'
import ts from 'typescript'

// Compile pure TypeScript modules with local imports using the existing compiler.
async function moduleUrl(url) {
  const source = await readFile(url, 'utf8')
  let { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } })
  for (const match of [...outputText.matchAll(/from ['"](\.[^'"]+)['"]/g)]) {
    const dependency = await moduleUrl(new URL(/\.[cm]?[jt]s$/.test(match[1]) ? match[1] : `${match[1]}.ts`, url))
    outputText = outputText.replace(match[0], `from ${JSON.stringify(dependency)}`)
  }
  return `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
}
export async function loadTs(path) {
  return import(await moduleUrl(new URL(path, import.meta.url)))
}
