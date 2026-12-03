/**
 * 语法与清单自检（Electron 的 GUI 子系统拿不到 node --check 的输出，这里写入文件）。
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

const root = new URL('../', import.meta.url)
const lines = []
let status = 'PASS'

try {
  const client = readFileSync(new URL('client.js', root), 'utf8')
  new vm.Script(client, { filename: 'client.js' })
  lines.push('ok - client.js 语法通过')

  const host = await import(pathToFileURL(fileURLToPath(new URL('index.js', root))).href)
  if (typeof host.apply !== 'function') throw new Error('index.js 必须导出 apply()')
  lines.push('ok - index.js 可加载且导出 apply')

  const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
  if (pkg.name !== 'dsh-session-sidebar') throw new Error('package.json name 不符')
  if (pkg.private === true) throw new Error('package.json 不能是 private')
  if (pkg.type !== 'module') throw new Error('package.json 必须 type: module')
  for (const key of ['.', './client', './locale/*.json', './icon']) {
    if (!pkg.exports || !pkg.exports[key]) throw new Error('package.json 缺少 exports ' + key)
  }
  for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'docs']) {
    if (!pkg.files.includes(file)) throw new Error('package.json files 缺少 ' + file)
  }
  if (!pkg.dsh || !pkg.dsh.bundle || pkg.dsh.bundle.patch !== './cordis.patch.yml') throw new Error('缺少 dsh.bundle.patch')
  if (!pkg.dsh.client || pkg.dsh.client.platform !== 'web') throw new Error('缺少 dsh.client.platform')
  lines.push('ok - package.json 字段完整')

  const patch = readFileSync(new URL('cordis.patch.yml', root), 'utf8')
  if (!patch.includes("name: 'dsh-session-sidebar'")) throw new Error('cordis.patch.yml 未插入插件行')
  lines.push('ok - cordis.patch.yml 已插入插件行')

  for (const locale of ['zh', 'en']) {
    const data = JSON.parse(readFileSync(new URL('locale/' + locale + '.json', root), 'utf8'))
    const meta = data.meta || {}
    if (!meta.title || !meta.description || !meta.detail) throw new Error('locale/' + locale + '.json 缺少 meta 字段')
    if (!existsSync(new URL(meta.detail, root))) throw new Error('locale/' + locale + '.json 指向的 detail 文件不存在: ' + meta.detail)
  }
  lines.push('ok - 本地化与详情文档路径有效')

  if (!existsSync(new URL('icon.svg', root))) throw new Error('缺少 icon.svg')
  const icon = readFileSync(new URL('icon.svg', root), 'utf8')
  if (!icon.includes('<svg')) throw new Error('icon.svg 不是 SVG')
  lines.push('ok - 图标存在且为 SVG')
} catch (error) {
  status = 'FAIL'
  lines.push(String(error && error.stack ? error.stack : error))
}

writeFileSync(new URL('.check.txt', import.meta.url), status + '\n' + lines.join('\n') + '\n', 'utf8')
