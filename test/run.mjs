/**
 * 测试运行器：Electron 的 GUI 子系统不会把子进程 stdout 交回 PowerShell，
 * 因此这里捕获 console 输出并写入 .result.txt，由调用方轮询读取。
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const lines = []
const originalLog = console.log
console.log = (...args) => { lines.push(args.map(String).join(' ')) }
console.error = (...args) => { lines.push('[stderr] ' + args.map(String).join(' ')) }

let status = 'PASS'
try {
  await import('./logic.test.mjs')
} catch (error) {
  status = 'FAIL'
  lines.push(String(error && error.stack ? error.stack : error))
}

const resultPath = fileURLToPath(new URL('./.result.txt', import.meta.url))
writeFileSync(resultPath, status + '\n' + lines.join('\n') + '\n', 'utf8')
console.log = originalLog
