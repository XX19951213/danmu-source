# Mira 弹幕可维护源码工程（基于上游 danmu_api）

一份**可维护、可按上游更新**的弹幕源码工程。核心思想：**不反编译、不复用 lmentor 那套有问题的内嵌方式，直接用上游 danmu_api 源码做基线**，按 Mira 的「自启动 side-effect」方式接进 lmentor。

- 上游仓库：<https://github.com/huangxd-/danmu_api>
- 当前引擎版本：**1.22.3**（upstream main，2026-12-17）
- 接入方式：**完全照搬 Mira**（引擎自启动、删 k1e 覆盖层、删 Fastify 代理层、配置走弹幕原生 WebUI）
- 已修复真机 bug：**node-handler 动态 import**（改配置不再报 `Cannot find module`）、**ADMIN_TOKEN 自动注入**（点「内置弹幕UI」以管理员身份进原生配置页）

## 为什么这样做

lmentor 内置弹幕的问题出在**内嵌方式**（启动前 `k1e()` 覆盖层把上游源码行为改坏、Fastify 代理层把空 JSON body 转发成 400），不是上游源码本身。所以：

- 源码用上游原样（干净、可读、可更新）；
- 打包成自启动引擎，按 Mira 方式注入 lmentor；
- lmentor 只负责拉起服务，配置 100% 走弹幕自带 WebUI。

## 目录结构

```
danmu-source-mira/
├── vendor/
│   ├── danmu_api/          # 上游源码（原样，可维护、可改）  ← 更新就覆盖这里
│   ├── node_modules/       # 上游依赖（已装齐，工程自包含）
│   ├── package.json / package-lock.json / .env.example
├── tools/
│   ├── update.js              # 更新上游源码 → 覆盖 vendor → 重装依赖 → build
│   ├── build.js               # [独立服务线] 打包 danmu-service.mjs（自测用）
│   ├── verify.js              # [独立服务线] 真实启动 + 接口自检
│   ├── build-lmentor-boot.js  # [注入线] 上游源码 → 自启动 BOOT 段（含 3 处真机修复）
│   ├── inject-v2.js           # [注入线] BOOT + 基包 → 注入后的 lmentor index.js（Mira v2）
│   ├── harness-config-test.cjs# [回归测试] 干净目录验证改配置不再报 node-handler
│   └── package-all.js         # ★ 一键打包：上面全串起来 → 可交付的 5 文件 zip
├── base/
│   └── index.js               # 带占位符的中间基包（package-all 默认输入，14MB）
├── template/
│   ├── index.config.js        # 5 文件包里的固定配置文件
│   └── 1.txt                  # 内容 "1\n"
├── dist/
│   ├── danmu-service.mjs      # [独立服务线] 独立可运行服务
│   ├── danmu-boot.cjs         # [注入线] 自启动 BOOT 段（引擎本体）
│   ├── lmentor-index-v2.js    # [注入线] 最终注入产物 = 交付包里的 index.js
│   └── *.meta.json            # 版本/大小/MD5
├── docs/                      # 原理与排障文档
└── README.md
```

## ⭐ 一键打包（日常最常用）

把带占位符的 lmentor 中间基包，打成可直接替换的 `lmentor/` 5 文件 zip：

```bash
node tools/package-all.js                              # 用内置 base/index.js，解压即用
node tools/package-all.js <基包index.js> [输出.zip]    # 指定基包/输出
```

例如：

```bash
node tools/package-all.js
# 默认用 base/index.js，输出到 out/lmentor-mira-<时间戳>.zip
```

这一条命令自动完成 6 步：

1. `build-lmentor-boot.js` 构建自启动 BOOT 段（**3 处真机修复每次自动生效**）
2. `inject-v2.js` 注入基包（Mira v2：删 k1e / 删代理层 / 原生 WebUI 重定向 / ADMIN_TOKEN 注入）
3. **产物硬校验**（版本、段填充、无动态 node-handler import、插件修复保留）
4. **配置写入回归测试**（harness，防 node-handler bug 复发；`--no-test` 可跳过）
5. 组装 `lmentor/` 5 文件并重算 md5
6. 打 zip

任何一步失败都会**中止且不产出坏包**。

> 基包说明：必须是**带 `DANMU_V2_BUNDLE` / `DANMU_V2_INJECT` 占位符的中间基包**，不是 lmentor 原始 index.js。工程内 `base/index.js` 已内置这样一份，`package-all.js` 默认用它，解压即用；脚本会校验占位符。

## 按上游更新（核心能力）

```bash
# 看上游版本
curl -sL "https://gh-proxy.com/https://api.github.com/repos/huangxd-/danmu_api/tags" | grep '"name"'

# 拉指定 tag（走 gh-proxy，可用 DANMU_GH_PROXY 覆盖），自动覆盖 vendor + 重装依赖 + build
node tools/update.js v1.22.3

# 从本地源码目录更新
node tools/update.js /path/to/danmu_api-source

# 更新后重新打交付包
node tools/package-all.js <基包index.js>
```

**更新后必做**：`update.js` 只更新源码和独立服务线；打 lmentor 交付包仍需跑 `package-all.js`。跑完看 harness 是否全绿。

## 如何修改代码

| 想改什么 | 改哪里 | 之后跑什么 |
|---|---|---|
| 弹幕功能 / bug（上游逻辑） | `vendor/danmu_api/` 对应文件 | `package-all.js <基包>` |
| 打包适配 / 真机修复 | `tools/build-lmentor-boot.js` 的 patch 函数 | `package-all.js <基包>` |
| lmentor 接入方式（启动、重定向、token） | `tools/inject-v2.js` 对应步骤 | `package-all.js <基包>` |
| 配置页固定配置 | `template/index.config.js` | `package-all.js <基包>` |

> 不要直接改 `dist/` 下的产物——它们每次打包都会被覆盖。所有改动落到 `vendor/` 或 `tools/`，再重新打包。

## 独立服务线（自测用）

```bash
node tools/build.js      # 上游源码 → dist/danmu-service.mjs
node tools/verify.js     # 真实启动 + 接口自检，全绿才可用
cd dist && node danmu-service.mjs
# 配置页：http://127.0.0.1:<端口>/87654321
```

## 验证清单（当前实测）

| 检查项 | 结果 |
|---|---|
| 引擎版本 | 1.22.3 |
| 配置页鉴权 / 核心接口 | OK |
| 改配置 addEnv/setEnv/delEnv | OK（落盘 + 读回一致） |
| 清空日志 | OK |
| node-handler 动态 import 残留 | 0 |
| 5 文件包 md5 回读 | 全部对齐 |
| 解压后重跑 build + harness | 可复现 |

## 详细文档

见 `docs/`：
- `配置失效根因与v2彻底修复.md` — k1e 覆盖 / Fastify 代理 / node-handler / ADMIN_TOKEN 的完整排障与修复记录
- `使用与维护指南.md` — 日常修改、更新、打包、排障 step-by-step
- `lmentor接入-照搬Mira方案.md` — Mira vs lmentor 接入方式对比（原理）
