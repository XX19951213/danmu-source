#!/usr/bin/env node
/**
 * 按上游 danmu_api 源码更新本工程，然后重新打包。
 *
 * 用法：
 *   node tools/update.js v1.21.10          # 从 GitHub 拉指定 tag，覆盖 vendor，重新 build
 *   node tools/update.js ./local-src-dir   # 从本地源码目录覆盖 vendor，重新 build
 *   node tools/update.js --deps-only       # 只重新安装/同步依赖
 *
 * 上游仓库：https://github.com/huangxd-/danmu_api
 * 默认走 gh-proxy 加速（可通过 DANMU_GH_PROXY 环境变量覆盖）。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const VENDOR = path.join(ROOT, 'vendor');
const TMP = path.join(ROOT, '.update-tmp');
const PROXY = process.env.DANMU_GH_PROXY || 'https://gh-proxy.com/https://github.com/huangxd-/danmu_api';
const REPO = 'huangxd-/danmu_api';

function run(cmd, args, opts = {}) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  return execFileSync(cmd, args, { stdio: 'inherit', ...opts });
}

function fetchTag(tag) {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  const url = `${PROXY}/archive/refs/tags/${tag}.tar.gz`;
  const tgz = path.join(TMP, 'src.tar.gz');
  console.log(`[update] 拉取 ${tag}: ${url}`);
  run('curl', ['-sL', '-o', tgz, '-w', 'HTTP=%{http_code} SIZE=%{size_download}\n', url]);
  run('tar', ['-xzf', tgz, '-C', TMP]);
  // 解压目录名形如 danmu_api-1.21.10
  const dirs = fs.readdirSync(TMP).filter(d => d.startsWith('danmu_api-'));
  if (!dirs.length) throw new Error('未找到解压后的源码目录');
  return path.join(TMP, dirs[0]);
}

function syncVendor(srcDir) {
  const srcApi = path.join(srcDir, 'danmu_api');
  if (!fs.existsSync(srcApi)) throw new Error(`源码目录缺少 danmu_api/: ${srcDir}`);
  console.log('[update] 覆盖 vendor/danmu_api ...');
  fs.rmSync(path.join(VENDOR, 'danmu_api'), { recursive: true, force: true });
  fs.cpSync(srcApi, path.join(VENDOR, 'danmu_api'), { recursive: true });

  const pkgSrc = path.join(srcDir, 'package.json');
  if (fs.existsSync(pkgSrc)) {
    fs.copyFileSync(pkgSrc, path.join(VENDOR, 'package.json'));
    const lock = path.join(srcDir, 'package-lock.json');
    if (fs.existsSync(lock)) fs.copyFileSync(lock, path.join(VENDOR, 'package-lock.json'));
  }
  const envSrc = path.join(srcDir, 'config', '.env.example');
  if (fs.existsSync(envSrc)) fs.copyFileSync(envSrc, path.join(VENDOR, '.env.example'));

  // 依赖按新 package.json 重装
  console.log('[update] 重装依赖 ...');
  fs.rmSync(path.join(VENDOR, 'node_modules'), { recursive: true, force: true });
  run('npm', ['install', '--registry=https://registry.npmmirror.com', '--no-audit', '--no-fund'], { cwd: VENDOR });
}

function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.log('用法: node tools/update.js <tag|本地目录> | --deps-only');
    console.log('示例: node tools/update.js v1.21.10');
    process.exit(1);
  }
  if (arg === '--deps-only') {
    run('npm', ['install', '--registry=https://registry.npmmirror.com', '--no-audit', '--no-fund'], { cwd: VENDOR });
  } else {
    const srcDir = arg.startsWith('v') ? fetchTag(arg) : path.resolve(arg);
    syncVendor(srcDir);
  }
  // 重新打包
  console.log('[update] 重新打包 ...');
  run('node', [path.join(__dirname, 'build.js')], { cwd: ROOT });
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('[update] 完成。用 node tools/verify.js 验证。');
}

main();
