#!/usr/bin/env node
/**
 * 把配置页依赖的外部 CDN 库（lib.baomitu.com 的 React/ReactDOM/axios/dayjs/antd/CSS）
 * 内联进插件：以 base64 常量存储，在 /website 插件内注册同源路由返回，
 * HTML 的 script/link 引用改为同源 /website/_lib/*。彻底摆脱外网 CDN 依赖，
 * 解决设备 WebView 访问不到 lib.baomitu.com 导致的配置页白屏。
 *
 * 用法: node tools/inline-cdn-libs.js <base/index.js> <库目录>
 */
'use strict';
const fs = require('fs');
const path = require('path');

const target = process.argv[2];
const libDir = process.argv[3] || '/tmp/cdn_libs';
if (!target) { console.error('用法: node inline-cdn-libs.js <base/index.js> [库目录]'); process.exit(1); }

let s = fs.readFileSync(target, 'utf8');
if (s.includes('__LMB64=')) { console.error('已内联过，跳过'); process.exit(0); }

// 本地文件名 -> (路由名, MIME)
const MAP = {
  'react_18.2.0_umd_react.production.min.js': ['react.js', 'application/javascript; charset=utf-8'],
  'react-dom_18.2.0_umd_react-dom.production.min.js': ['react-dom.js', 'application/javascript; charset=utf-8'],
  'axios_0.26.0_axios.min.js': ['axios.js', 'application/javascript; charset=utf-8'],
  'dayjs_1.10.8_dayjs.min.js': ['dayjs.js', 'application/javascript; charset=utf-8'],
  'antd_5.25.0_antd.min.js': ['antd.js', 'application/javascript; charset=utf-8'],
  'antd_5.25.0_reset.min.css': ['reset.min.css', 'text/css; charset=utf-8'],
};
const B64 = {}, MIME = {};
for (const [file, [route, mime]] of Object.entries(MAP)) {
  const p = path.join(libDir, file);
  const buf = fs.readFileSync(p);
  if (buf.length < 100) throw new Error('库文件异常小: ' + p);
  B64[route] = buf.toString('base64');
  MIME[route] = mime;
  console.error(`  载入 ${route}: ${buf.length} 字节 -> base64 ${B64[route].length}`);
}

// 在 adt 函数体内注册同源静态路由（base64 -> Buffer）。用 JSON.stringify 生成字面量，绝对安全。
const anchor = 'async function adt(e) {';
if (s.split(anchor).length - 1 !== 1) throw new Error('adt 锚点不唯一: ' + (s.split(anchor).length - 1));
const inject = anchor +
  'const __LMB64=' + JSON.stringify(B64) + ';const __LMMIME=' + JSON.stringify(MIME) +
  ';for(const __K in __LMB64){e.get("/_lib/"+__K,(__q,__ry)=>{' +
  'try{__ry.header("Content-Type",__LMMIME[__K]);__ry.header("Cache-Control","public,max-age=31536000,immutable");' +
  '__ry.send(Buffer.from(__LMB64[__K],"base64"));}catch(__e){__ry.code(500).send("lib error");}})}';
s = s.replace(anchor, inject);

// HTML 引用改为同源（源码里闭合标签是 <\/script>，在 JS 字符串里写作 <\\/script>）
const CDN = 'https://lib.baomitu.com';
const repl = [
  [`<link rel="preload" href="${CDN}/antd/5.25.0/reset.min.css" as="style">`,
   `<link rel="preload" href="/website/_lib/reset.min.css" as="style">`],
  [`<link rel="stylesheet" href="${CDN}/antd/5.25.0/reset.min.css">`,
   `<link rel="stylesheet" href="/website/_lib/reset.min.css">`],
  [`<script crossorigin src="${CDN}/react/18.2.0/umd/react.production.min.js"><\\/script>`,
   `<script src="/website/_lib/react.js"><\\/script>`],
  [`<script crossorigin src="${CDN}/react-dom/18.2.0/umd/react-dom.production.min.js"><\\/script>`,
   `<script src="/website/_lib/react-dom.js"><\\/script>`],
  [`<script crossorigin src="${CDN}/axios/0.26.0/axios.min.js"><\\/script>`,
   `<script src="/website/_lib/axios.js"><\\/script>`],
  [`<script crossorigin src="${CDN}/dayjs/1.10.8/dayjs.min.js"><\\/script>`,
   `<script src="/website/_lib/dayjs.js"><\\/script>`],
  [`<script crossorigin src="${CDN}/antd/5.25.0/antd.min.js"><\\/script>`,
   `<script src="/website/_lib/antd.js"><\\/script>`],
];
for (const [from, to] of repl) {
  const n = s.split(from).length - 1;
  if (n < 1) { console.error('警告: 未找到引用 -> ' + from.slice(0, 70)); continue; }
  console.error(`  替换 ${n} 处: ${from.slice(0, 60)}`);
  s = s.split(from).join(to);
}

fs.writeFileSync(target, s, 'utf8');
console.error('内联完成，写入', target, '新大小', s.length);
