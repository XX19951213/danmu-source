#!/usr/bin/env node
/**
 * 把「自启动式弹幕引擎段」注入 lmentor 包（完全照搬 Mira 的接入方式）：
 *   1) __DANMU_V2_BUNDLE__ 段 → 换成上游源码打成的自启动 CJS 段（require 即起服务）
 *   2) __DANMU_V2_INJECT__ 段 → 触发自启动（把 BOOT 改名为自启动段并立即调用）
 *   3) HZn 启动函数 → 改成 Mira 式：设 env → 触发自启动 → side-effect 返回，删除 k1e 覆盖
 *
 * 只改这三处，其余字节（其他插件/修复/前端）完全不动。
 *
 * 用法：node tools/inject.js <lmentor基包index.js> <自启动段boot-self.cjs> <输出index.js>
 */
'use strict';
const fs = require('fs');
const crypto = require('crypto');

const [, , inPath, enginePath, outPath] = process.argv;
if (!inPath || !enginePath || !outPath) {
  console.error('用法: node tools/inject.js <基包index.js> <自启动段.cjs> <输出index.js>');
  process.exit(1);
}

let s = fs.readFileSync(inPath, 'utf8');
const engine = fs.readFileSync(enginePath, 'utf8');
const before = Buffer.byteLength(s);
const md5 = x => crypto.createHash('md5').update(x).digest('hex');

// ---------- 1) 替换 BOOT 段 ----------
const A = '/*__DANMU_V2_BUNDLE__*/', B = '/*__END_DANMU_V2_BUNDLE__*/';
const a = s.indexOf(A), bEnd = s.indexOf(B, a);
if (a < 0 || bEnd < 0) throw new Error('未找到 BOOT 段标记');
const oldBoot = s.slice(a, bEnd + B.length);
// 新段：自启动引擎。包成函数，供 INJECT 调用时触发（require 语义交给宿主 require）
const newBoot = [
  A,
  '/* 完全照搬 Mira：上游 danmu_api 自启动段，require 即起服务，无 BOOT 导出包装、无覆盖层 */',
  'globalThis.__danmuApiV2_ENGINE=function(require,module,exports,__dirname,__filename){',
  engine,
  '\n};',
  B,
].join('\n');
s = s.slice(0, a) + newBoot + s.slice(bEnd + B.length);
console.log('[1] BOOT段替换: ' + Buffer.byteLength(oldBoot) + ' → ' + Buffer.byteLength(newBoot) + ' 字节');

// ---------- 2) 替换 INJECT 段 ----------
// 新 INJECT：用宿主 require 触发自启动引擎；引擎读 HZn 已设好的 env 起服务
const IA = '/*__DANMU_V2_INJECT__*/', IB = '/*__END_DANMU_V2_INJECT__*/';
const ia = s.indexOf(IA), ibEnd = s.indexOf(IB, ia);
if (ia < 0 || ibEnd < 0) throw new Error('未找到 INJECT 段标记');
const oldInject = s.slice(ia, ibEnd + IB.length);
const newInject = [
  IA,
  'var __danmuEngineStarted=false;',
  'function __startDanmuEngine(){',
  '  if(__danmuEngineStarted)return {mode:"side-effect"};',
  '  __danmuEngineStarted=true;',
  '  try{',
  '    var __engMod={exports:{}};',
  '    globalThis.__danmuApiV2_ENGINE(require,__engMod,__engMod.exports,process.cwd(),process.cwd()+"/danmu_service_entry.js");',
  '    globalThis.__danmuApiV2=__engMod.exports;',
  '  }catch(e){console.error("[DanmuEngine] start failed:",e&&e.message||e)}',
  '  return {mode:"side-effect"};',
  '}',
  IB,
].join('\n');
s = s.slice(0, ia) + newInject + s.slice(ibEnd + IB.length);
console.log('[2] INJECT段替换: ' + Buffer.byteLength(oldInject) + ' → ' + Buffer.byteLength(newInject) + ' 字节');

// ---------- 3) 替换 HZn ----------
// 找到当前 HZn（在 INJECT 之后），按花括号配平整体替换
const h = s.indexOf('async function HZn(');
if (h < 0) throw new Error('未找到 HZn');
let brace = s.indexOf('{', h), depth = 0, he = -1, st = null, esc = false;
for (let k = brace; k < s.length; k++) {
  const c = s[k];
  if (st) { if (esc) { esc = false; continue; } if (c === '\\') { esc = true; continue; } if (c === st) st = null; continue; }
  if (c === '"' || c === "'" || c === '`') { st = c; continue; }
  if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) { he = k + 1; break; } }
}
if (he < 0) throw new Error('HZn 花括号未配平');
const oldHZn = s.slice(h, he);
// Mira 式：设 env → 触发自启动 → side-effect 返回。保留 kfr 状态上报与 yV 默认端口。
const newHZn = [
  'async function HZn(e=yV){',
  '  let t=_Ke();',
  '  process.env.DANMU_API_ENV_FILE=t,process.env.DANMU_API_PORT=String(e);',
  '  globalThis.__internalDanmuRuntimeEnvPath=t;',
  '  $e.info(`[DanmuRuntime] Mira式启动 danmu_api: port=${e}, env=${t}`);',
  '  __startDanmuEngine();',
  '  let r={port:e,proxyPort:5321,mode:"side-effect"};',
  '  kfr({pid:process.pid,port:r.port,proxyPort:r.proxyPort,envPath:t,startedAt:(new Date).toISOString(),entry:zN.default.join(yKe(),"vendor","danmu_api","danmu_api","server.js"),state:"running",mode:"side-effect"});',
  '  return r;',
  '}',
].join('\n');
s = s.slice(0, h) + newHZn + s.slice(he);
console.log('[3] HZn替换: ' + Buffer.byteLength(oldHZn) + ' → ' + Buffer.byteLength(newHZn) + ' 字节');

// ---------- 校验 ----------
try { new Function(s); console.log('[4] 语法检查: OK'); }
catch (e) { console.error('[4] 语法检查失败:', e.message); process.exit(1); }
const checks = {
  '自启动引擎段': s.includes('globalThis.__danmuApiV2_ENGINE=function'),
  'Mira式启动': s.includes('Mira式启动 danmu_api'),
  'k1e覆盖已移除(启动处)': !s.slice(s.indexOf('async function HZn('), s.indexOf('async function HZn(') + 900).includes('k1e()'),
  '其他插件仍在': s.includes('pikpakAuxToken') && s.includes('instantCreateByHash'),
};
for (const [k, v] of Object.entries(checks)) console.log('   ' + (v ? 'OK ' : 'FAIL ') + k);
if (Object.values(checks).some(v => !v)) { console.error('校验未通过，不写出'); process.exit(1); }

fs.writeFileSync(outPath, s);
console.log('\n===== 注入完成 =====');
console.log('改前字节:', before, '改后字节:', Buffer.byteLength(s));
console.log('改前md5:', md5(fs.readFileSync(inPath, 'utf8')));
console.log('改后md5:', md5(s));
console.log('输出:', outPath);
