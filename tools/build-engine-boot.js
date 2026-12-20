#!/usr/bin/env node
/**
 * 把上游 danmu_api 源码打包成「lmentor BOOT 契约」的 CJS 段。
 *
 * 上游源码本身是 ESM 且有 top-level await + 自启动，不能直接塞进 lmentor 的
 * globalThis.__danmuApiV2_BOOT = function(require,module,exports,...) 契约。
 * 本脚本在【临时副本】上做最小打包适配（不动 vendor 原件，保证上游源码可维护）：
 *   1) 去掉顶层 await（esm-shim 未命中时是空函数）
 *   2) 把自启动 startServer().catch() 改成导出 startServer
 *   3) 删除 fileURLToPath/createRequire 三行（BOOT 注入 __filename/require）
 *   4) [真机bug修复] handler-factory.js 的字符串拼接动态 import 改为静态 import
 *      —— 否则 esbuild 不内联，运行时去 index.js 所在目录找 node-handler.js → 真机改配置报
 *         "Cannot find module .../active/node-handler.js"
 *   5) [真机bug修复] node-handler.js / server.js 的 env 路径改用 process.env.DANMU_API_ENV_FILE
 *      —— 打包后 import.meta.url 定位失效；统一到 HZn 设置的 runtime env 路径，保证写入=读取同一文件
 * 然后由 boot-entry.js 导出 startDanmuApiServer / globals / version。
 *
 * 用法：node tools/build-lmentor-boot.js
 * 产物：dist/danmu-boot.cjs  （可注入 lmentor __DANMU_V2_BUNDLE__ 段）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const VENDOR = path.join(ROOT, 'vendor');
const SRC = path.join(VENDOR, 'danmu_api');
const DIST = path.join(ROOT, 'dist');
const TMP = path.join(VENDOR, '.boot-build');
const OUT = path.join(DIST, 'danmu-boot.cjs');

function adapterPatch(serverPath) {
  let s = fs.readFileSync(serverPath, 'utf8');
  const before = s;
  s = s.replace('await global.loadNodeFetch();', 'global.loadNodeFetch();');
  s = s.replace(/startServer\(\)\.catch\(error => \{[\s\S]*?\}\);/, 'export { startServer };');
  s = s.replace(/const __filename = fileURLToPath\(import\.meta\.url\);/, '// adapter: __filename from BOOT');
  s = s.replace(/const __dirname = path\.dirname\(__filename\);/, '// adapter: __dirname from BOOT');
  s = s.replace(/const require = createRequire\(import\.meta\.url\);/, '// adapter: require from BOOT');
  const checks = {
    '顶层await清零': (s.match(/^await /gm) || []).length === 0,
    '导出startServer': s.includes('export { startServer }'),
  };
  for (const [k, v] of Object.entries(checks)) if (!v) throw new Error('适配检查失败: ' + k);
  fs.writeFileSync(serverPath, s);
  return before.length - s.length;
}

/**
 * [真机bug修复] 把 handler-factory.js 的动态 import 静态化。
 * 上游用 `await import(['./node-handler', '.js'].join(''))` 这类字符串拼接，
 * esbuild 无法静态解析 → 原样保留为运行时 import → 注入 lmentor 单文件后
 * 相对路径指向 index.js 所在目录，真机上没有 node-handler.js → 改配置报错。
 * 静态 import 可被 esbuild 全部内联进 bundle，彻底消除外部文件依赖。
 */
function patchHandlerFactory(factoryPath) {
  let s = fs.readFileSync(factoryPath, 'utf8');
  const before = s;
  const header = [
    "import { CloudflareHandler } from './cloudflare-handler.js';",
    "import { VercelHandler } from './vercel-handler.js';",
    "import { NetlifyHandler } from './netlify-handler.js';",
    "import { EdgeoneHandler } from './edgeone-handler.js';",
    "import { HuggingfaceHandler } from './huggingface-handler.js';",
    "import { NodeHandler } from './node-handler.js';",
    '',
  ].join('\n');
  // 去掉内部的动态 import 语句（静态 import 已在 header）
  s = s.replace(/^\s*const \{[^}]+\} = await import\([^\n]+\);\s*$/gm, '');
  s = header + s;
  if (s.includes('await import(')) throw new Error('handler-factory 仍有动态 import 未清除');
  console.log('[patch] handler-factory 动态import静态化: ' + (before.length - s.length) + ' 字节变化');
  fs.writeFileSync(factoryPath, s);
}

/**
 * [真机bug修复] node-handler.js 用 import.meta.url 定位 .env，打包成单文件后失效。
 * 统一改用 process.env.DANMU_API_ENV_FILE（HZn 启动前设置为 runtime env 路径），
 * 保证配置写入的文件 == server 读取的文件。
 */
function patchNodeHandlerEnv(nodeHandlerPath) {
  let s = fs.readFileSync(nodeHandlerPath, 'utf8');
  const oldFilename = 'const __filename = fileURLToPath(import.meta.url);\n    const __dirname = path.dirname(__filename);';
  const oldEnvPath = "const envPath = path.join(__dirname, '..', '..', '..', 'config', '.env');";
  const newEnvPath = 'const envPath = process.env.DANMU_API_ENV_FILE || path.join(process.cwd(), "config", ".env");';
  const n1 = s.split(oldFilename).length - 1;
  const n2 = s.split(oldEnvPath).length - 1;
  if (n1 !== 2 || n2 !== 2) throw new Error(`node-handler env 定位锚点异常: filename=${n1} envPath=${n2}`);
  s = s.split(oldFilename).join('// adapter: envPath from DANMU_API_ENV_FILE');
  s = s.split(oldEnvPath).join(newEnvPath);
  fs.writeFileSync(nodeHandlerPath, s);
  console.log('[patch] node-handler env 路径统一到 DANMU_API_ENV_FILE');
}

/**
 * [真机bug修复] server.js 的 envPath 也优先用 DANMU_API_ENV_FILE，与 node-handler 写同一文件。
 */
function patchServerEnv(serverPath) {
  let s = fs.readFileSync(serverPath, 'utf8');
  const from = "const envPath = path.join(configDir, '.env');";
  const to = 'const envPath = process.env.DANMU_API_ENV_FILE || path.join(configDir, ".env");';
  const n = s.split(from).length - 1;
  if (n !== 1) throw new Error(`server envPath 锚点异常: ${n}`);
  s = s.replace(from, to);
  fs.writeFileSync(serverPath, s);
  console.log('[patch] server envPath 优先 DANMU_API_ENV_FILE');
}

function main() {
  fs.mkdirSync(DIST, { recursive: true });
  // 临时副本
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.cpSync(SRC, TMP, { recursive: true });
  const serverPath = path.join(TMP, 'server.js');
  const changed = adapterPatch(serverPath);
  patchServerEnv(serverPath);
  patchHandlerFactory(path.join(TMP, 'configs', 'handlers', 'handler-factory.js'));
  patchNodeHandlerEnv(path.join(TMP, 'configs', 'handlers', 'node-handler.js'));

  // boot 入口（放在 vendor 下以便解析 node_modules）
  const entry = path.join(VENDOR, '.boot-entry.js');
  fs.writeFileSync(entry, [
    "import { startServer } from './.boot-build/server.js';",
    "import { Globals, globals } from './.boot-build/configs/globals.js';",
    'let _started = null;',
    'async function startDanmuApiServer(cfg) {',
    '  if (_started) return _started;',
    '  cfg = cfg || {};',
    '  if (cfg.port) process.env.DANMU_API_PORT = String(cfg.port);',
    '  if (cfg.envPath) process.env.DANMU_API_ENV_FILE = cfg.envPath;',
    '  await startServer();',
    "  _started = { port: cfg.port || 9321, proxyPort: 5321, mode: 'in-process' };",
    '  return _started;',
    '}',
    'export { startDanmuApiServer, globals, Globals };',
    'export const version = Globals.VERSION;',
    '',
  ].join('\n'));

  const esbuild = path.join(VENDOR, 'node_modules', '.bin', 'esbuild');
  if (!fs.existsSync(esbuild)) {
    console.error('缺少 esbuild，请先 npm install（见 build.js 的自动安装逻辑）');
    process.exit(1);
  }
  execFileSync(esbuild, [
    path.basename(entry), '--bundle', '--platform=node', '--format=cjs',
    '--target=node18', '--minify', '--keep-names', '--outfile=' + OUT, '--log-level=warning',
  ], { cwd: VENDOR, stdio: 'inherit' });

  // 校验产物
  const code = fs.readFileSync(OUT, 'utf8');
  const api = require(OUT);
  const version = api.version;
  const okVersion = /^1\./.test(version);
  const okApi = typeof api.startDanmuApiServer === 'function' && !!api.globals;
  const md5 = crypto.createHash('md5').update(code).digest('hex');

  // 清理临时
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.rmSync(entry, { force: true });

  if (!okVersion || !okApi) throw new Error('产物导出校验失败');

  const meta = {
    source: 'danmu_api', version, adapterPatchBytes: changed,
    bytes: Buffer.byteLength(code), md5,
    exports: Object.keys(api),
    builtAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(DIST, 'danmu-boot.meta.json'), JSON.stringify(meta, null, 2));

  // ---- 供 GitHub 每日打包上传的发布件：danmu-engine.cjs + danmu-engine.cjs.md5 ----
  // 插件更新路由只拉这两个 raw 文件；.md5 内容 = JSON{md5,version,builtAt}，地址自动 = 引擎地址 + ".md5"
  const relEngine = path.join(DIST, 'danmu-engine.cjs');
  const relMd5 = path.join(DIST, 'danmu-engine.cjs.md5');
  if (relEngine !== OUT) fs.copyFileSync(OUT, relEngine);
  fs.writeFileSync(relMd5, JSON.stringify({ md5, version, builtAt: meta.builtAt }));
  console.log('[release] 可上传件: ' + relEngine + ' + ' + relEngine + '.md5');

  console.log('\n===== 打包完成 =====');
  console.log('产物:', OUT);
  console.log('版本:', version, '| 字节:', meta.bytes, '| md5:', md5);
  console.log('导出:', meta.exports.join(', '));
}

try { main(); } catch (e) { console.error('[build-lmentor-boot] 失败:', e.message); process.exit(1); }
