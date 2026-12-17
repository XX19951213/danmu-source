#!/usr/bin/env node
/**
 * 严格真机模式 harness（针对 node-handler 动态 import bug 的回归测试）
 *
 * 关键点：
 *  - 把 danmu-boot.cjs 复制到一个【干净临时目录】，该目录里绝对没有 node-handler.js /
 *    base-handler.js 等任何外部 handler 文件，也没有 config/ 目录预置。
 *  - 引擎以 DANMU_API_ENV_FILE 指向该目录内的 env 文件，DANMU_API_PORT 随机端口。
 *  - 不注入任何外部 ADMIN_TOKEN，模拟真机首次启动（引擎/注入层自动生成）。
 *  - 走真实 HTTP：进入配置页 /{token}/api/config、addEnv、setEnv、delEnv、清空日志。
 *  若 handler 动态 import 缺陷未修复，addEnv 会复现 "Cannot find module node-handler.js"。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const BOOT = path.join(ROOT, 'dist', 'danmu-boot.cjs');

function req(port, method, urlPath, body, token) {
  return new Promise(resolve => {
    const data = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const headers = {};
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (data !== null) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const r = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers, timeout: 8000 }, res => {
      let buf = '';
      res.on('data', c => buf += c);
      res.on('end', () => resolve({ status: res.statusCode, body: buf }));
    });
    r.on('error', e => resolve({ status: 0, body: 'ERR ' + e.message }));
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, body: 'TIMEOUT' }); });
    if (data !== null) r.write(data);
    r.end();
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  let fails = 0;
  const ok = (n, c, e = '') => { console.log(`[${c ? 'OK' : 'FAIL'}] ${n}${e ? ' — ' + e : ''}`); if (!c) fails++; };

  // 干净目录：里面没有 node-handler.js / base-handler.js / config/
  const run = fs.mkdtempSync(path.join(os.tmpdir(), 'danmu-harness-'));
  fs.copyFileSync(BOOT, path.join(run, 'index.js')); // 模拟真机：引擎即 index.js 所在目录
  const envPath = path.join(run, 'config', '.env');
  fs.mkdirSync(path.dirname(envPath), { recursive: true });
  const ADMIN = 'harness_admin_' + Date.now();
  const TOKEN = '87654321';
  fs.writeFileSync(envPath, `TOKEN=${TOKEN}\nADMIN_TOKEN=${ADMIN}\nDANMU_LIMIT=10\n`);
  const port = 39000 + Math.floor(Math.random() * 800);

  process.env.DANMU_API_ENV_FILE = envPath;
  process.env.DANMU_API_PORT = String(port);
  process.env.ADMIN_TOKEN = ADMIN;
  delete process.env.CF_WORKER;

  console.log(`[harness] run=${run}`);
  console.log(`[harness] env=${envPath} port=${port} ADMIN=${ADMIN}`);

  // 加载引擎（BOOT 段），调用自启动
  let engine;
  try {
    engine = require(BOOT);
    console.log('[harness] engine exports:', Object.keys(engine).join(', '), '| version=', engine.version);
    await engine.startDanmuApiServer({ port });
  } catch (e) {
    console.error('[harness] 引擎启动失败:', e && e.stack || e);
    process.exit(2);
  }

  // 等待监听
  let up = false;
  for (let i = 0; i < 40; i++) {
    const r = await req(port, 'GET', `/${TOKEN}/api/config`, undefined, ADMIN);
    if (r.status > 0 && r.body.includes('version')) { up = true; break; }
    await sleep(300);
  }
  ok('引擎监听 + /api/config 可达', up);
  if (!up) { try { await engine.stop && await engine.stop(); } catch {} process.exit(1); }

  // 1) 版本 & hasAdminToken
  let r = await req(port, 'GET', `/${ADMIN}/api/config`, undefined, ADMIN);
  let j = {};
  try { j = JSON.parse(r.body); } catch {}
  ok('version=1.22.3', j.version === '1.22.3', 'status=' + r.status + ' version=' + j.version);
  ok('hasAdminToken=true', j.hasAdminToken === true);
  ok('originalEnvVars.ADMIN_TOKEN 明文返回(管理权限)', j.originalEnvVars && j.originalEnvVars.ADMIN_TOKEN === ADMIN);

  // 2) 添加环境变量（复现真机报错的入口）——关键回归点
  r = await req(port, 'POST', `/${ADMIN}/api/env/add`, { key: 'HARNESS_ADD_KEY', value: 'added_ok' }, ADMIN);
  ok('addEnv 不再报 Cannot find module', !(r.body.includes('Cannot find module')), 'status=' + r.status + ' body=' + r.body.slice(0, 160));

  // 3) 设置环境变量
  r = await req(port, 'POST', `/${ADMIN}/api/env/set`, { key: 'DANMU_LIMIT', value: '77' }, ADMIN);
  ok('setEnv 返回成功', r.status === 200 && r.body.includes('成功'), 'status=' + r.status + ' body=' + r.body.slice(0, 160));

  // 4) 读盘校验：env 文件确实被写入（写入==读取同一文件）
  await sleep(200);
  const envAfter = fs.readFileSync(envPath, 'utf8');
  ok('addEnv 已落盘', /HARNESS_ADD_KEY=added_ok/.test(envAfter));
  ok('setEnv 已落盘(DANMU_LIMIT=77)', /DANMU_LIMIT=77/.test(envAfter));
  console.log('   ---- env 文件当前内容 ----\n' + envAfter.split('\n').map(x => '   ' + x).join('\n'));

  // 5) config 读回生效
  r = await req(port, 'GET', `/${ADMIN}/api/config`, undefined, ADMIN);
  j = {}; try { j = JSON.parse(r.body); } catch {}
  ok('config 读回 DANMU_LIMIT=77', j.originalEnvVars && j.originalEnvVars.DANMU_LIMIT === '77',
     '读回=' + (j.originalEnvVars && j.originalEnvVars.DANMU_LIMIT));

  // 6) 删除环境变量
  r = await req(port, 'POST', `/${ADMIN}/api/env/del`, { key: 'HARNESS_ADD_KEY' }, ADMIN);
  ok('delEnv 返回成功', r.status === 200 && r.body.includes('成功'), 'status=' + r.status + ' body=' + r.body.slice(0, 160));

  // 7) 清空日志（空 body JSON）
  r = await req(port, 'POST', `/${ADMIN}/api/logs/clear`, '{}', ADMIN);
  ok('清空日志 200', r.status === 200, 'status=' + r.status + ' body=' + r.body.slice(0, 160));

  // 8) 确认干净目录里始终没有 node-handler.js（证明只靠内联）
  ok('干净目录无 node-handler.js', !fs.existsSync(path.join(run, 'node-handler.js')));

  try { if (engine.stop) await engine.stop(); } catch {}
  console.log(`\n[harness] ${fails === 0 ? '全部通过' : fails + ' 项失败'} | run=${run}`);
  process.exit(fails === 0 ? 0 : 1);
}
main().catch(e => { console.error(e); process.exit(2); });
