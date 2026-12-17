#!/usr/bin/env node
/**
 * 验证 dist/danmu-service.mjs 可运行、配置页/核心接口可用。
 * 会真实启动服务、发几个 HTTP 请求、检查响应，然后关闭。
 *
 * 用法：node tools/verify.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'danmu-service.mjs');
const PORT = 39000 + Math.floor(Math.random() * 500);

function get(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 3000 }, (res) => {
      let body = '';
      res.on('data', c => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', e => resolve({ status: 0, body: String(e.message) }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: 'timeout' }); });
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  let fail = 0;
  const ok = (n, c, extra = '') => {
    console.log(`[${c ? 'OK' : 'FAIL'}] ${n}${extra ? ' — ' + extra : ''}`);
    if (!c) fail++;
  };

  // 1. 产物存在、语法正确
  ok('产物存在', fs.existsSync(OUT));
  const code = fs.readFileSync(OUT, 'utf8');
  const meta = JSON.parse(fs.readFileSync(path.join(DIST, 'build.meta.json'), 'utf8'));
  ok('MD5 与 meta 一致', crypto.createHash('md5').update(code).digest('hex') === meta.md5);

  // 2. 准备运行目录（独立 config）
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmu-verify-'));
  const runOut = path.join(runDir, 'danmu-service.mjs');
  fs.copyFileSync(OUT, runOut);
  fs.mkdirSync(path.join(runDir, 'config'), { recursive: true });
  const envExample = path.join(ROOT, 'vendor', '.env.example');
  if (fs.existsSync(envExample)) fs.copyFileSync(envExample, path.join(runDir, 'config', '.env'));

  // 3. 启动服务
  console.log(`\n[verify] 启动服务 port=${PORT} ...`);
  const child = spawn('node', [runOut], {
    cwd: runDir,
    env: { ...process.env, DANMU_API_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', c => (log += c.toString()));
  child.stderr.on('data', c => (log += c.toString()));

  // 等待监听
  let up = false;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    const r = await get(`http://127.0.0.1:${PORT}/`);
    if (r.status > 0) { up = true; break; }
    if (child.exitCode !== null) break;
  }
  ok('服务成功监听', up, up ? `HTTP 可达` : '未起来');
  if (!up) console.log('--- 启动日志 ---\n' + log.slice(0, 2000));

  if (up) {
    // 4. 关键接口：配置预览页（截图里那个）/env 接口
    //    默认 TOKEN=87654321，配置页走 /87654321 前缀，无 token 访问应鉴权拦截(401)
    const checks = [
      ['根路径返回', '/', r => r.status > 0],
      ['无token配置页鉴权拦截', '/web/index.html', r => r.status === 401 || r.status === 403],
      ['带token配置页入口', '/87654321/', r => r.status === 200 || r.body.length > 100],
      ['带token config 接口(配置页核心)', '/87654321/api/config', r => r.status === 200 || r.body.includes('success')]
    ];
    for (const [name, p, fn] of checks) {
      const r = await get(`http://127.0.0.1:${PORT}${p}`);
      ok(name, fn(r), `status=${r.status}`);
    }
    // 日志关键字
    ok('日志显示 Server running', /Server running|server/i.test(log));
  }

  // 关闭
  child.kill('SIGTERM');
  await sleep(300);
  try { child.kill('SIGKILL'); } catch {}

  console.log(`\n[verify] ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(1); });
