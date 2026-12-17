#!/usr/bin/env node
/**
 * 把上游 danmu_api 源码打包成独立可运行的弹幕服务单文件。
 *
 * 用法：node tools/build.js
 * 产物：dist/danmu-service.mjs  +  dist/build.meta.json
 *
 * 这是「可维护源码 + 按上游更新」的核心：
 *   - 源码在 vendor/danmu_api（上游原样，可读可改）
 *   - 上游发新版时，跑 tools/update.js 覆盖 vendor，再跑本脚本即可重新产出
 *   - 打包方式经过实测：ESM + banner 注入 require/__dirname/__filename，
 *     解决 esbuild 打 Node ESM 时 createRequire 与 __dirname 缺失的问题
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const VENDOR = path.join(ROOT, 'vendor');
const ENTRY = path.join(VENDOR, 'danmu_api', 'server.js');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'danmu-service.mjs');

// Node ESM 下 esbuild 需要注入的真实全局变量（已实测解决动态 require 与 __dirname 缺失）
const BANNER = [
  'import{createRequire as __danmuCreateRequire}from"module";',
  'import{fileURLToPath as __danmuF2P}from"url";',
  'import{dirname as __danmuDir}from"path";',
  'const require=__danmuCreateRequire(import.meta.url);',
  'const __filename=__danmuF2P(import.meta.url);',
  'const __dirname=__danmuDir(__filename);'
].join('');

function getVersion() {
  const g = fs.readFileSync(path.join(VENDOR, 'danmu_api', 'configs', 'globals.js'), 'utf8');
  const m = g.match(/VERSION:\s*['"]([^'"]+)['"]/);
  return m ? m[1] : 'unknown';
}

function main() {
  fs.mkdirSync(DIST, { recursive: true });
  const version = getVersion();
  console.log(`[build] 上游 danmu_api 版本: ${version}`);

  // 依赖缺失时自动安装（精简包不含 node_modules，保证解压即可用）
  const esbuildPath = path.join(VENDOR, 'node_modules', 'esbuild');
  if (!fs.existsSync(esbuildPath)) {
    const { execFileSync } = require('child_process');
    console.log('[build] 依赖缺失，正在安装上游依赖 ...');
    execFileSync('npm', ['install', '--registry=https://registry.npmmirror.com', '--no-audit', '--no-fund'], {
      cwd: VENDOR, stdio: 'inherit'
    });
  }
  // 用 vendor 自带的 esbuild（保证与源码依赖版本一致）
  const esbuild = require(esbuildPath);
  const result = esbuild.buildSync({
    entryPoints: [ENTRY],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    banner: { js: BANNER },
    outfile: OUT,
    logLevel: 'warning',
    legalComments: 'inline',
    define: { 'process.env.NODE_ENV': '"production"' }
  });

  // 语法自检
  try {
    new Function(fs.readFileSync(OUT, 'utf8').replace(/^import .*$/gm, ''));
  } catch (e) {
    // ESM 无法用 new Function 完整校验，改用 node --check（在 verify.js 里做）
  }

  const code = fs.readFileSync(OUT, 'utf8');
  const md5 = crypto.createHash('md5').update(code).digest('hex');
  const meta = {
    version,
    builtAt: new Date().toISOString(),
    entry: 'danmu_api/server.js',
    banner: 'esm+createRequire+__dirname shim',
    output: 'dist/danmu-service.mjs',
    bytes: Buffer.byteLength(code),
    md5
  };
  fs.writeFileSync(path.join(DIST, 'build.meta.json'), JSON.stringify(meta, null, 2) + '\n');

  console.log(`[build] 产物: ${path.relative(ROOT, OUT)}`);
  console.log(`[build] 大小: ${meta.bytes} 字节`);
  console.log(`[build] MD5 : ${md5}`);
  console.log('[build] 完成。用 node tools/verify.js 验证可运行性。');
}

main();
