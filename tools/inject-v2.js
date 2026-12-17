#!/usr/bin/env node
/**
 * 完全照搬 Mira 式接入 —— v2（彻底版）
 *
 * 在 v1（只换引擎+启动）基础上，进一步切断 lmentor 私有的弹幕覆盖层：
 *   1) __DANMU_V2_BUNDLE__ 段 → 上游源码自启动 CJS 引擎段（同 v1）
 *   2) __DANMU_V2_INJECT__ 段 → __startDanmuEngine 触发自启动（同 v1）
 *   3) HZn → Mira 式启动（同 v1，删启动处 k1e）
 *   4) 移除 `await flt(e)`：不再注册 lmentor 的整套 /internal-danmu/* Fastify 代理层
 *      （正是这层把清空日志等 POST 用 application/json 空 body 转给 Fastify → 400）
 *   5) L1e 里 `globalThis.__internalDanmuOverrideDb = t, await k1e()` → 去掉 await k1e() 覆盖链路
 *   6) 新增极简路由 GET /internal-danmu/ui → 302 到弹幕原生 WebUI（http://host:port/token/）
 *      —— 让前端"内置弹幕UI"按钮仍可用，但配置完全走弹幕自带 WebUI（Mira 方式）
 *
 * 结果：lmentor 只负责自启动弹幕服务；配置 100% 在弹幕原生 WebUI 完成；
 *       lmentor 不再用 k1e 覆盖、不再用 Fastify 代理改写入口、不再 patch 前端 buildApiUrl。
 *
 * 所有改动按"精确锚点字符串"定位，改前校验唯一性；其余字节完全不动。
 *
 * 用法：node tools/inject-v2.js <lmentor原始基包index.js> <自启动段boot-self.cjs> <输出index.js>
 */
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

// 弹幕引擎 Git 更新模块（后端路由 + 前端 UI），独立文件避免转义问题
const updateRoutesJs = fs.readFileSync(path.join(__dirname, 'danmu-update-routes.js'), 'utf8');
const updateUiJs = fs.readFileSync(path.join(__dirname, 'danmu-update-ui.js'), 'utf8');

const [, , inPath, enginePath, outPath] = process.argv;
if (!inPath || !enginePath || !outPath) {
  console.error('用法: node tools/inject-v2.js <基包index.js> <自启动段.cjs> <输出.js>');
  process.exit(1);
}

let s = fs.readFileSync(inPath, 'utf8');
const engine = fs.readFileSync(enginePath, 'utf8');
const before = Buffer.byteLength(s);
const md5 = x => crypto.createHash('md5').update(x).digest('hex');

function replaceOnce(src, from, to, label) {
  const n = src.split(from).length - 1;
  if (n !== 1) throw new Error(`[${label}] 期望恰好 1 处，实际 ${n} 处`);
  return src.replace(from, to);
}

// ---------- 1) BOOT 段 ----------
{
  const A = '/*__DANMU_V2_BUNDLE__*/', B = '/*__END_DANMU_V2_BUNDLE__*/';
  const a = s.indexOf(A), bEnd = s.indexOf(B, a);
  if (a < 0 || bEnd < 0) throw new Error('未找到 BOOT 段标记');
  const oldBoot = s.slice(a, bEnd + B.length);
  const newBoot = [
    A,
    '/* 弹幕引擎外置：包内不再内嵌 3.2MB 引擎；运行时从 runtime/danmu_api/engine/danmu-engine.cjs 读取执行。',
    '   启动读路径 == 更新路由写路径（danmu-update-routes.js 的 __dmDir），故 Git 更新后重启即生效。',
    '   首次安装包内无引擎：需在配置页弹幕卡片填 Git 地址点「更新弹幕」，再重启插件。 */',
    'globalThis.__danmuApiV2_ENGINE=function(require,module,exports,__dirname,__filename){',
    '  var _path=require("path"), _fs=require("fs"), _crypto=require("crypto");',
    '  var _engPath=_path.join(yKe(),"runtime","danmu_api","engine","danmu-engine.cjs");',
    '  console.error("[DanmuEngine] 外置引擎加载 path="+_engPath);',
    '  if(!_fs.existsSync(_engPath)){',
    '    console.error("[DanmuEngine] 引擎文件不存在，请在配置页弹幕卡片点「更新弹幕」下载引擎，然后重启插件");',
    '    throw new Error("danmu-engine.cjs not found: "+_engPath);',
    '  }',
    '  var _code=_fs.readFileSync(_engPath,"utf8");',
    '  console.error("[DanmuEngine] 引擎加载 OK bytes="+Buffer.byteLength(_code)+" md5="+_crypto.createHash("md5").update(_code).digest("hex"));',
    '  var _factory=new Function("require","module","exports","__dirname","__filename",_code+"\\n//# sourceURL=danmu-engine.cjs");',
    '  _factory(require,module,exports,_path.dirname(_engPath),_engPath);',
    '};',
    B,
  ].join('\n');
  s = s.slice(0, a) + newBoot + s.slice(bEnd + B.length);
  console.log('[1] BOOT段替换: ' + Buffer.byteLength(oldBoot) + ' → ' + Buffer.byteLength(newBoot) + ' 字节');
}

// ---------- 2) INJECT 段 ----------
{
  const IA = '/*__DANMU_V2_INJECT__*/', IB = '/*__END_DANMU_V2_INJECT__*/';
  const ia = s.indexOf(IA), ibEnd = s.indexOf(IB, ia);
  if (ia < 0 || ibEnd < 0) throw new Error('未找到 INJECT 段标记');
  const oldInject = s.slice(ia, ibEnd + IB.length);
  const newInject = [
    IA,
    '/* 路线B：完全对齐 Mira 原版 $qn —— 传 host/proxyHost/port、await 启动、用引擎内部 _started 单例幂等（不设外层锁） */',
    'async function __startDanmuEngine(e){',
    '  var _port=Number(e||yV);',
    '  try{',
    '    var __engMod={exports:{}};',
    '    globalThis.__danmuApiV2_ENGINE(require,__engMod,__engMod.exports,process.cwd(),process.cwd()+"/danmu_service_entry.js");',
    '    globalThis.__danmuApiV2=__engMod.exports;',
    '    // 完全照搬 Mira $qn：require 后拿到导出对象，传 host/proxyHost/port，并 await 其 Promise',
    '    var _n=__engMod.exports&&typeof __engMod.exports.startDanmuApiServer=="function"?__engMod.exports.startDanmuApiServer:null;',
    '    if(_n){',
    '      var _r=await _n({host:"127.0.0.1",proxyHost:"127.0.0.1",port:_port});',
    '      return _r&&_r.port?_r:{port:_port,proxyPort:5321,mode:"in-process"};',
    '    }',
    '  }catch(e){console.error("[DanmuEngine] start failed:",e&&e.message||e)}',
    '  return {port:_port,proxyPort:5321,mode:"in-process-side-effect"};',
    '}',
    IB,
  ].join('\n');
  s = s.slice(0, ia) + newInject + s.slice(ibEnd + IB.length);
  console.log('[2] INJECT段替换: ' + Buffer.byteLength(oldInject) + ' → ' + Buffer.byteLength(newInject) + ' 字节');
}

// ---------- 3) HZn → Mira 式 ----------
{
  const h = s.indexOf('async function HZn(');
  if (h < 0) throw new Error('未找到 HZn');
  let brace = s.indexOf('{', h), depth = 0, he = -1, st = null, esc = false, lc = null;
  for (let k = brace; k < s.length; k++) {
    const c = s[k];
    if (st) { if (esc) { esc = false; continue; } if (c === '\\') { esc = true; continue; } if (c === st) st = null; continue; }
    if (lc === 'line') { if (c === '\n') lc = null; continue; }
    if (lc === 'block') { if (c === '*' && s[k+1] === '/') { lc = null; k++; } continue; }
    if (c === '/' && s[k+1] === '/') { lc = 'line'; k++; continue; }
    if (c === '/' && s[k+1] === '*') { lc = 'block'; k++; continue; }
    if (c === '"' || c === "'" || c === '`') { st = c; continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) { he = k + 1; break; } }
  }
  if (he < 0) throw new Error('HZn 花括号未配平');
  const oldHZn = s.slice(h, he);
  const newHZn = [
    'async function HZn(e=yV){',
    '  console.error("[LM-PKG-FINGERPRINT] BUILD=danmu-EXTERNAL-engine-20261217T2225 | engine=external-file | quota=fixed | cdn=inline | start=await+args | jserr=on | pikprobe=on | devid=md5(u+pw) | relogin=4126+iso | spaceretry=on | dmupdate=md5");',
    '  let t=_Ke();',
    '  process.env.DANMU_API_ENV_FILE=t,process.env.DANMU_API_PORT=String(e);',
    '  globalThis.__internalDanmuRuntimeEnvPath=t;',
    '  /* 照搬 Mira 的可用性：确保 ADMIN_TOKEN 在引擎加载前进入 process.env。',
    '     弹幕引擎 Globals.init(process.env) 以 process.env 为最高优先级；真机 App 用户无法编辑 .env，',
    '     且 lmentor 的 jre() 写文件与引擎读内存有时序差，故在此显式确保。 */',
    '  let _at=String(process.env.ADMIN_TOKEN||"").trim();',
    '  if(!_at){let _ev=D8e(t);_at=String(_ev&&_ev.ADMIN_TOKEN||"").trim();}',
    '  if(!_at){try{jre(t);let _ev2=D8e(t);_at=String(_ev2&&_ev2.ADMIN_TOKEN||"").trim();}catch(_e){}}',
    '  if(!_at){_at="87654321";}',
    '  process.env.ADMIN_TOKEN=_at;',
    '  globalThis.__danmuAdminToken=_at;',
    '  $e.info(`[DanmuRuntime] Mira式启动 danmu_api(routeB): port=${e}, env=${t}, adminReady=${!!_at}`);',
    '  let _eng=await __startDanmuEngine(e);',
    '  let r={port:_eng&&_eng.port||e,proxyPort:_eng&&_eng.proxyPort||5321,mode:_eng&&_eng.mode||"in-process"};',
    '  kfr({pid:process.pid,port:r.port,proxyPort:r.proxyPort,envPath:t,startedAt:(new Date).toISOString(),entry:zN.default.join(yKe(),"vendor","danmu_api","danmu_api","server.js"),state:"running",mode:r.mode});',
    '  return r;',
    '}',
  ].join('\n');
  s = s.slice(0, h) + newHZn + s.slice(he);
  console.log('[3] HZn替换: ' + Buffer.byteLength(oldHZn) + ' → ' + Buffer.byteLength(newHZn) + ' 字节');
}

// ---------- 4) 移除 `await flt(e)`，换成极简原生 WebUI 重定向路由 ----------
{
  const from = 'e.register(Wut), await Yut(e), await flt(e), await mlt(e)';
  const to = [
    'e.register(Wut), await Yut(e), await mlt(e),',
    '/* 完全照搬 Mira：不再注册 /internal-danmu/* Fastify 代理层；仅保留一个到弹幕原生 WebUI 的重定向入口 */',
    'e.get("/internal-danmu/ui",(async(e2,t2)=>{',
    '  try{',
    '    let _port=VJa(e2.server)||yV;',
    '    /* 照搬 Mira：管理页必须用 ADMIN_TOKEN 进入。引擎启动前 jre() 已把随机 ADMIN_TOKEN 写入 env 文件，',
    '       这里直接读它作为路径 token，用户点按钮即以管理员身份进入原生配置页，无需手动配置。',
    '       若 env 尚无 ADMIN_TOKEN（极端时序），回退到 k8e()/普通 TOKEN。 */',
    '    let _admin=String(globalThis.__danmuAdminToken||"").trim()||String(k8e()||"").trim();',
    '    let _tok=_admin||Wk(e2.server)||MJa;',
    '    let _url=`http://127.0.0.1:${_port}/${encodeURIComponent(_tok)}/`;',
    '    return t2.redirect(302,_url);',
    '  }catch(_e){return t2.code(500).send({error:String(_e&&_e.message||_e)})}',
    '}))',
  ].join('\n');
  s = replaceOnce(s, from, to, '4-移除flt');
  console.log('[4] 移除 flt 代理层注册，改为原生WebUI重定向');
}

// ---------- 5) L1e 里去掉 await k1e() 覆盖链路 ----------
{
  const from = 'globalThis.__internalDanmuOverrideDb = t, await k1e();\n  let n = "1" === process.env.DISABLE_SPIDER_BOOT_CHECKS;';
  const to = '/* 完全照搬 Mira：不设置 override db、不执行 k1e() 覆盖 */\n  let n = "1" === process.env.DISABLE_SPIDER_BOOT_CHECKS;';
  s = replaceOnce(s, from, to, '5-去k1e');
  console.log('[5] L1e 移除 override db 与 await k1e()');
}

// ---------- 6) 物理删除 flt 函数体（整套 /internal-danmu/* 代理层定义）----------
// 唯一调用点 `await flt(e)` 已在第 4 步删除；此处删除函数定义本体，包内不再残留这套路由。
{
  const h = s.indexOf('async function flt(e)');
  if (h < 0) throw new Error('未找到 flt 函数定义');
  let brace = s.indexOf('{', h), depth = 0, he = -1, st = null, esc = false, lc = null;
  for (let k = brace; k < s.length; k++) {
    const c = s[k];
    if (st) { if (esc) { esc = false; continue; } if (c === '\\') { esc = true; continue; } if (c === st) st = null; continue; }
    if (lc === 'line') { if (c === '\n') lc = null; continue; }
    if (lc === 'block') { if (c === '*' && s[k+1] === '/') { lc = null; k++; } continue; }
    if (c === '/' && s[k+1] === '/') { lc = 'line'; k++; continue; }
    if (c === '/' && s[k+1] === '*') { lc = 'block'; k++; continue; }
    if (c === '"' || c === "'" || c === '`') { st = c; continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) { he = k + 1; break; } }
  }
  if (he < 0) throw new Error('flt 花括号未配平');
  const removed = he - h;
  // 连同紧邻的前置注释块一起删除（若有）
  let start = h;
  const cm = s.lastIndexOf('// === flt', h);
  if (cm >= 0 && h - cm < 200) start = cm;
  s = s.slice(0, start) + s.slice(he);
  console.log('[6] 物理删除 flt 代理层函数体: ' + removed + ' 字节');
}

// ---------- 7) 配置页链路诊断探针（全部 console.error → stderr，真机 logcat 必抓）----------
// 目的：一次导出日志即可定位"配置页空白"卡在哪一环：
//   PROBE1 = 下发给 FM 的配置页 URL（含端口）
//   PROBE2 = 服务实际监听地址/端口
//   PROBE3 = /website 是否真的收到 WebView 请求
// 只加日志，不改任何功能逻辑。
{
  const probes = [];

  // 探针1a：JQa 分支下发 URL（最小侵入：只在 await 前加逗号表达式，不动原结构）
  const a1 = 'await Na.dispatch("openInternalWebview", { opt: { url: `${e.server.address().url}/website` } })';
  if (s.split(a1).length - 1 !== 1) throw new Error('[probe1a] 锚点非唯一');
  const a1n = 'console.error("[CFG-PROBE1a] url=" + e.server.address().url + "/website"),' + a1;
  s = s.replace(a1, a1n);
  probes.push(['1a', a1n]);

  // 探针1b：主路由下发 URL（FKe 生成的 t2）
  const a2 = 'return await Na.dispatch("openInternalWebview", { opt: { url: t2 } })';
  if (s.split(a2).length - 1 !== 1) throw new Error('[probe1b] 锚点非唯一');
  const a2n = 'return console.error("[CFG-PROBE1b] url=" + t2), await Na.dispatch("openInternalWebview", { opt: { url: t2 } })';
  s = s.replace(a2, a2n);
  probes.push(['1b', a2n]);

  // 探针2：catServerFactory 的 listen —— 服务起来后打印实际监听地址
  const a3 = 'return C.listen=(...A)=>P({port:0,host:"127.0.0.1"},[...A].reverse().find(W=>typeof W=="function")),_.push(C),C';
  if (s.split(a3).length - 1 !== 1) throw new Error('[probe2] 锚点非唯一');
  const a3n = 'return C.listen=(...A)=>{let __srv=P({port:0,host:"127.0.0.1"},[...A].reverse().find(W=>typeof W=="function"));try{console.error("[CFG-PROBE2] server.address=" + JSON.stringify(__srv&&__srv.address&&__srv.address()))}catch(_e){console.error("[CFG-PROBE2] address err " + _e.message)}return __srv},_.push(C),C';
  s = s.replace(a3, a3n);
  probes.push(['2', a3n]);

  // 探针3：/website 路由收到请求时打印
  const a4 = 'let r = String(globalThis.websiteBundle || "").replace(/<\\/script>/gi, "<\\\\/script>");';
  if (s.split(a4).length - 1 !== 1) throw new Error('[probe3] 锚点非唯一');
  const a4n = 'console.error("[CFG-PROBE3] /website HIT host=" + String(t&&t.headers&&t.headers.host||""));' + a4;
  s = s.replace(a4, a4n);
  probes.push(['3', a4n]);

  // ===== 探针4：WebView 侧 JS 错误捕获 → 通过 img 上报到 /website/__err，服务端用 stderr 打印 =====
  // 插到实际 send 模板的 <head> 最早处（用 color-scheme meta + 首个 script 的唯一锚点）
  const jsErrHtml = [
    '<meta name="color-scheme" content="light dark">',
    '<script>',
    '(function(){',
    'function R(t,m){try{var i=new Image();i.src="/website/__err?t="+encodeURIComponent(t)+"&m="+encodeURIComponent(String(m).slice(0,500))}catch(e){}}',
    'R("BOOT","inline-jserr-probe-alive");',
    'window.onerror=function(m,src,l,c,e){R("ONERROR",String(m)+" @"+String(src)+":"+l+":"+c+(e&&e.stack?" | "+e.stack:""));return false};',
    'window.addEventListener("unhandledrejection",function(ev){try{R("REJECT",(ev.reason&&(ev.reason.stack||ev.reason.message))||String(ev.reason))}catch(e){}});',
    'document.addEventListener("error",function(ev){try{if(ev.target&&(ev.target.src||ev.target.href))R("RESERR",ev.target.src||ev.target.href)}catch(e){}},true);',
    '})();',
    '<\/script>',
    // 弹幕引擎 Git 更新 UI：独立 script，内部自带轮询等待卡片出现；不碰 React bundle
    '<script>',
    updateUiJs.replace(/<\/script>/gi, '<\\/script>'),
    '<\/script>',
    '<script>',
  ].join('\n          ');
  const a5 = '<meta name="color-scheme" content="light dark">\n\n        <script>';
  if (s.split(a5).length - 1 !== 1) throw new Error('[probe4a] HTML锚点非唯一');
  s = s.replace(a5, jsErrHtml);
  probes.push(['4a-html', 'danmu-update-ui']);

  // 服务端 /website/__err 路由（adt 插件内），console.error → stderr
  const a6 = 'for(const __K in __LMB64){e.get("/_lib/"+__K,';
  if (s.split(a6).length - 1 !== 1) throw new Error('[probe4b] 路由锚点非唯一');
  // 后端路由：__err 探针 + 弹幕引擎 Git 更新（md5 比对判定更新），一次替换同一锚点
  const errRoute =
    'e.get("/__err",(__q,__ry)=>{try{console.error("[JSERR] t="+String(__q.query.t||"")+" m="+String(__q.query.m||""))}catch(_e){}__ry.type("text/plain").send("ok")});\n' +
    updateRoutesJs + '\n' + a6;
  s = s.replace(a6, errRoute);
  probes.push(['4b-route', 'danmu-update-route']);

  console.log('[7] 配置页链路探针注入: ' + probes.map(p => p[0]).join(',') + '（均 console.error/stderr）');
}

// ---------- 校验 ----------
try { new Function(s); console.log('[6] 语法检查: OK'); }
catch (e) { console.error('[6] 语法检查失败:', e.message); process.exit(1); }

const HZnSlice = s.slice(s.indexOf('async function HZn('), s.indexOf('async function HZn(') + 1200);
const bootSlice = s.slice(s.indexOf('/*__DANMU_V2_BUNDLE__*/'), s.indexOf('/*__END_DANMU_V2_BUNDLE__*/'));
const checks = {
  '自启动引擎段(外置加载器)': s.includes('globalThis.__danmuApiV2_ENGINE=function'),
  'BOOT段为外置加载器(读文件执行)': bootSlice.includes('readFileSync(_engPath') && bootSlice.includes('new Function("require","module","exports"') && bootSlice.length < 2000,
  '包内无内联引擎(3.2MB已删)': !bootSlice.includes('Bundled license information') && !bootSlice.includes('web-streams-polyfill'),
  '启动读路径==更新写路径': s.includes('"runtime","danmu_api","engine","danmu-engine.cjs"'),
  'Mira式启动': s.includes('Mira式启动 danmu_api'),
  '启动处k1e覆盖已移除': !HZnSlice.includes('k1e()'),
  'flt代理层未注册': !s.includes('await flt(e)'),
  'flt函数体已删除': !s.includes('async function flt(e)'),
  'L1e覆盖db未设置': !s.includes('globalThis.__internalDanmuOverrideDb = t, await k1e()'),
  '原生WebUI重定向入口': s.includes('e.get("/internal-danmu/ui"') && s.includes('t2.redirect(302,_url)'),
  '其他插件仍在': s.includes('pikpakAuxToken') && s.includes('instantCreateByHash'),
  '路线B-传host/proxyHost/port': s.includes('host:"127.0.0.1",proxyHost:"127.0.0.1",port:_port'),
  '路线B-await引擎启动': s.includes('var _r=await _n(') && HZnSlice.includes('await __startDanmuEngine(e)'),
  '路线B-无外层锁': !s.includes('__danmuEngineStarted'),
};
for (const [k, v] of Object.entries(checks)) console.log('   ' + (v ? 'OK ' : 'FAIL ') + k);
if (Object.values(checks).some(v => !v)) { console.error('校验未通过，不写出'); process.exit(1); }

fs.writeFileSync(outPath, s);
console.log('\n===== 注入完成（完全照搬 Mira v2） =====');
console.log('改前字节:', before, '改后字节:', Buffer.byteLength(s));
console.log('改前md5:', md5(fs.readFileSync(inPath, 'utf8')));
console.log('改后md5:', md5(s));
console.log('输出:', outPath);
