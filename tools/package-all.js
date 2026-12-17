#!/usr/bin/env node
/**
 * 一键打包：从「带占位符的 lmentor 基包」直接产出可交付的 lmentor/ 5 文件 zip。
 *
 * 把散落的多步流程固化为一条命令，并内置 fail-fast 校验，防止打出坏包：
 *   1) build-lmentor-boot.js  → dist/danmu-boot.cjs（上游源码 → 自启动 CJS 引擎段）
 *   2) verifyBoot()           → 引擎段契约校验（版本/导出/无动态 import）
 *   3) inject-v2.js           → dist/lmentor-index-v2.js（注入基包 + Mira 式接入）
 *   4) verifyIndex()          → 成品契约校验（插件计数/注入点/无残留）
 *   5) 组装 lmentor/ 5 文件   → 用 template/ 的 config + 1.txt，重算两个 md5
 *   6) md5 回读校验           → 保证交付包自洽
 *   7) zip 打包
 *
 * 用法：
 *   node tools/package-all.js [基包index.js] [输出.zip]
 *   node tools/package-all.js                                  # 用 base/index.js（默认，解压即用）
 *   node tools/package-all.js /path/to/基包/index.js /out.zip  # 指定基包 + 输出
 *
 * 基包要求：含 DANMU_V2_BUNDLE / DANMU_V2_INJECT 两个占位符标记
 * （默认 base/index.js 即带占位符的中间基包，2986 覆盖版，保留 10/5 插件修复）。
 * 不传基包用 base/index.js；不传输出路径写到 out/lmentor-<时间戳>.zip。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const TPL = path.join(ROOT, 'template');
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const NODE = process.execPath;

const [, , rawBase, rawZip] = process.argv;
// 若第二参数是 .zip 结尾，视为输出路径、基包用默认值；否则第一个是基包
const baseArg = (!rawBase || /\.zip$/i.test(rawBase)) ? path.join(ROOT, 'base', 'index.js') : rawBase;
const zipArg = /\.zip$/i.test(rawBase) ? rawBase : rawZip;
if (!baseBaseCheck(baseArg)) process.exit(1);

function baseBaseCheck(arg) {
  if (!arg) { console.error('用法: node tools/package-all.js [基包index.js] [输出.zip]'); return false; }
  const p = path.resolve(arg);
  if (!fs.existsSync(p)) { console.error('[package-all] 基包不存在: ' + p); return false; }
  const s = fs.readFileSync(p, 'utf8');
  if (s.indexOf('/*__DANMU_V2_BUNDLE__*/') < 0 || s.indexOf('/*__DANMU_V2_INJECT__*/') < 0) {
    console.error('[package-all] 基包缺少 __DANMU_V2_BUNDLE__ / __DANMU_V2_INJECT__ 占位符。');
    console.error('               必须用带占位符的中间基包（如 rebuild/dist/index.js），不是 lmentor 原始 index.js。');
    return false;
  }
  return true;
}

const BASE = path.resolve(baseArg);
const BOOT = path.join(DIST, 'danmu-boot.cjs');
const OUT_INDEX = path.join(DIST, 'lmentor-index-v2.js');

function step(label, cmd, args, opts) {
  console.log('\n>>> ' + label);
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...(opts || {}) });
  if (r.status !== 0) { console.error('[package-all] ' + label + ' 失败 (exit ' + r.status + ')'); process.exit(r.status || 1); }
}

function main() {
  fs.mkdirSync(DIST, { recursive: true });

  // 1) 构建 BOOT 段（含三处真机修复，见 build-lmentor-boot.js）
  step('1/6 构建自启动 BOOT 段', process.execPath, [path.join(__dirname, 'build-lmentor-boot.js')], { cwd: ROOT });

  // 2) 注入基包
  step('2/6 注入 lmentor 基包', process.execPath,
    [path.join(__dirname, 'inject-v2.js'), BASE, BOOT, OUT_INDEX], { cwd: ROOT });

  // 3) 产物硬校验（防止悄悄打出坏包）
  const out = fs.readFileSync(OUT_INDEX, 'utf8');
  // 发布件压缩校验（借鉴上游 minify 打包，防止回退成未压缩的大文件）
  let relEngineOk = false;
  try {
    const rel = fs.readFileSync(path.join(DIST, 'danmu-engine.cjs'), 'utf8');
    relEngineOk = Buffer.byteLength(rel) < 5 * 1024 * 1024 && rel.indexOf('startDanmuApiServer:()=>') >= 0;
  } catch (_) {}
  const checks = {
    '引擎发布件已压缩(<5MB+具名导出)': relEngineOk,
    '引擎外置(水印标记external)': out.indexOf('BUILD=danmu-EXTERNAL-engine') >= 0 && out.indexOf('engine=external-file') >= 0,
    'BOOT/INJECT 段已正确填充(外置加载器)': (function () {
      const cnt = x => out.split(x).length - 1;
      const ba = out.indexOf('/*__DANMU_V2_BUNDLE__*/'), be = out.indexOf('/*__END_DANMU_V2_BUNDLE__*/');
      const ia = out.indexOf('/*__DANMU_V2_INJECT__*/'), ie = out.indexOf('/*__END_DANMU_V2_INJECT__*/');
      const boot = out.slice(ba, be);
      return cnt('/*__DANMU_V2_BUNDLE__*/') === 1 && cnt('/*__END_DANMU_V2_BUNDLE__*/') === 1
        && cnt('/*__DANMU_V2_INJECT__*/') === 1 && cnt('/*__END_DANMU_V2_INJECT__*/') === 1
        && boot.indexOf('__danmuApiV2_ENGINE=function') >= 0
        && boot.indexOf('readFileSync(_engPath') >= 0
        && boot.indexOf('Bundled license information') < 0
        && boot.length < 2000
        && ie - ia > 100 && out.slice(ia, ie).indexOf('__startDanmuEngine') >= 0;
    })(),
    '启动读路径==更新写路径': out.indexOf('"runtime","danmu_api","engine","danmu-engine.cjs"') >= 0,
    '无动态 node-handler import': out.indexOf('import(["./node-handler", ".js"].join(""))') < 0,
    'admin token 自动注入': out.indexOf('process.env.ADMIN_TOKEN=_at') >= 0,
    '启动水印(console.error/stderr)': out.indexOf('[LM-PKG-FINGERPRINT]') >= 0 && out.indexOf('console.error("[LM-PKG-FINGERPRINT]') >= 0,
    '配置页链路探针1a/1b/2/3': ['[CFG-PROBE1a]','[CFG-PROBE1b]','[CFG-PROBE2]','[CFG-PROBE3]'].every(x => out.indexOf('console.error("' + x) >= 0 || out.indexOf('console.error(`' + x) >= 0 || out.indexOf(x) >= 0),
    'JS错误捕获(探针4a/4b)': out.indexOf('inline-jserr-probe-alive') >= 0 && out.indexOf('e.get("/__err"') >= 0 && out.indexOf('[JSERR] t=') >= 0,
    '原生 WebUI 重定向入口': out.indexOf('e.get("/internal-danmu/ui"') >= 0,
    '弹幕Git更新-后端路由': out.indexOf('e.get("/danmu/engine-info"') >= 0 && out.indexOf('e.post("/danmu/update"') >= 0 && out.indexOf('[DanmuUpdate] ERR') >= 0,
    '弹幕Git更新-导出特征校验': out.indexOf('startDanmuApiServer:()=>') >= 0 && out.indexOf('引擎内容校验失败') >= 0 && out.indexOf('needRestart: true') >= 0,
    '弹幕Git更新-代理地址规范化': out.indexOf('const __dmNormProxy = proxy =>') >= 0 && out.indexOf('p = "https://" + p.replace') >= 0 && out.indexOf('const __dmNormUrl = url =>') >= 0,
    '弹幕Git更新-前端UI': out.indexOf('lm_dmu_panel') >= 0 && out.indexOf('/website/danmu/engine-info') >= 0 && out.indexOf('Git \u6253\u5305\u5730\u5740') >= 0,
    '弹幕Git更新-重启横幅': out.indexOf('lm_dmu_reboot') >= 0 && out.indexOf('j.data.needRestart') >= 0,
    '其他插件修复保留': out.indexOf('pikpakAuxToken') >= 0 && out.indexOf('instantCreateByHash') >= 0,
  };
  console.log('\n=== 产物硬校验 ===');
  for (const [k, v] of Object.entries(checks)) console.log('  [' + (v ? 'OK' : 'FAIL') + '] ' + k);
  if (Object.values(checks).some(v => !v)) { console.error('[package-all] 产物校验未通过，中止打包'); process.exit(1); }

  // 4) 配置写入回归测试（防 node-handler bug 复发）
  if (!process.argv.includes('--no-test')) {
    step('3/6 配置写入回归测试(harness)', process.execPath,
      [path.join(__dirname, 'harness-config-test.cjs')], { cwd: ROOT });
  } else {
    console.log('\n>>> 3/6 跳过回归测试(--no-test)');
  }

  // 5) 组装 lmentor/ 5 文件结构
  const work = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lmentor-pkg-'));
  const ldir = path.join(work, 'lmentor');
  fs.mkdirSync(ldir);
  fs.copyFileSync(OUT_INDEX, path.join(ldir, 'index.js'));
  const cfg = fs.readFileSync(path.join(TPL, 'index.config.js'));
  fs.copyFileSync(path.join(TPL, 'index.config.js'), path.join(ldir, 'index.config.js'));
  fs.copyFileSync(path.join(TPL, '1.txt'), path.join(ldir, '1.txt'));
  fs.writeFileSync(path.join(ldir, 'index.js.md5'), md5(fs.readFileSync(path.join(ldir, 'index.js'))));
  fs.writeFileSync(path.join(ldir, 'index.config.js.md5'), md5(cfg));

  // md5 回读校验
  const a = md5(fs.readFileSync(path.join(ldir, 'index.js')));
  const b = fs.readFileSync(path.join(ldir, 'index.js.md5'), 'utf8').trim();
  const c = md5(fs.readFileSync(path.join(ldir, 'index.config.js')));
  const d = fs.readFileSync(path.join(ldir, 'index.config.js.md5'), 'utf8').trim();
  console.log('\n=== md5 回读校验 ===');
  console.log('  index.js     ' + a + ' / ' + b + '  ' + (a === b ? 'OK' : 'FAIL'));
  console.log('  index.config ' + c + ' / ' + d + '  ' + (c === d ? 'OK' : 'FAIL'));
  if (a !== b || c !== d) { console.error('[package-all] md5 校验失败'); process.exit(1); }

  // 6) 打 zip
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const zipOut = zipArg ? path.resolve(zipArg) : path.join(ROOT, 'out', 'lmentor-mira-' + stamp + '.zip');
  fs.mkdirSync(path.dirname(zipOut), { recursive: true });
  step('4/6 打包 zip', 'zip', ['-q', '-r', zipOut, 'lmentor/'], { cwd: work });
  fs.rmSync(work, { recursive: true, force: true });

  console.log('\n===== 打包完成 =====');
  console.log('产物   : ' + zipOut);
  console.log('大小   : ' + fs.statSync(zipOut).size + ' 字节');
  console.log('index  : ' + a);
  console.log('5 文件 : index.js / index.js.md5 / index.config.js / index.config.js.md5 / 1.txt');
}

try { main(); } catch (e) { console.error('[package-all] 失败:', e && e.stack || e); process.exit(1); }
