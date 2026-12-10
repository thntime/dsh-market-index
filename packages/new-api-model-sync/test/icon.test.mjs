import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, root)))

// thntime.fun:13000 的 new-api logo（/logo.png 原图，180×180 PNG）
const EXPECTED_SHA256 = '5b20392caae1c558b6d04743f9c0a731237914433c216caf91fd44564a8f5f2b'
const png = read('icon.png')
assert.equal(createHash('sha256').update(png).digest('hex'), EXPECTED_SHA256, 'icon.png 必须就是站点那份 logo')
assert.ok(png.length <= 256 * 1024, 'DSH 的图标上限是 256 KiB，实际 ' + png.length + ' 字节')
assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], '必须是 PNG 字节')

// 市场索引里的 base64 必须是同一份字节
const index = JSON.parse(readFileSync(fileURLToPath(new URL('../../index.json', root)), 'utf8'))
const entry = index.plugins.find((plugin) => plugin.name === 'dsh-new-api-model-sync')
assert.ok(entry, 'index.json 里必须有这个插件')
assert.match(entry.icon, /^data:image\/png;base64,/)
assert.deepEqual(Buffer.from(entry.icon.replace(/^data:image\/png;base64,/, ''), 'base64'), png, 'index.json 的图标字节必须与包内 icon.png 相同')

// package.json 的声明必须指向图标与浏览器半边
const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('package.json', root)), 'utf8'))
assert.match(pkg.version, /^\d+\.\d+\.\d+$/, '版本号必须是三段 semver')
assert.equal(pkg.exports['./icon'], './icon.png')
assert.equal(pkg.exports['./client'], './client.js')
assert.ok(pkg.files.includes('icon.png'), 'files 必须包含 icon.png')
assert.ok(pkg.files.includes('client.js'), 'files 必须包含 client.js')
assert.ok(!pkg.files.includes('icon.svg'), '旧图标不该再打包')
assert.equal(pkg.dsh.client.platform, 'web')
assert.equal(pkg.dsh.client.immediately, true)
assert.ok(Array.isArray(pkg.dsh.client.inject) && pkg.dsh.client.inject.length > 0)

// 版本与索引条目对齐
assert.equal(entry.versions[0].version, pkg.version)
assert.equal(entry.versions[0].source.type, 'npm')

console.log('icon tests passed: icon.png 与 index.json 同字节，package.json 声明齐')
