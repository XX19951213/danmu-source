# danmu-source 弹幕引擎每日构建

每天自动拉取上游 [danmu_api](https://github.com/huangxd-/danmu_api) 最新源码，
打包成单文件引擎 `danmu-engine.cjs` 并发布到本仓库的 `latest` Release。

- 引擎版本：跟随上游 main，构建时自动记录到 [build_state.json](build_state.json)
- 产物：`releases/download/latest/danmu-engine.cjs`（+ 配套 `.md5` 校验文件）

## 自动化行为

工作流每天北京时间 08:00 运行一次（支持手动触发）：

1. 拉取上游最新源码，覆盖 `vendor/danmu_api/`
2. 与上次构建的内容指纹比对：
   - **有变化** → `npm ci` 重建依赖 → esbuild 打包 → 产物校验 → 发布 Release → 记录指纹
   - **无变化** → 当天直接跳过，不重复构建
3. 构建产物 md5 记录在 `build_state.json`，Release 附件里的 `danmu-engine.cjs.md5` 供下游校验

## 使用

下载地址（`.md5` 地址在后面加 `.md5` 即可）：

```
https://github.com/XX19951213/danmu-source/releases/download/latest/danmu-engine.cjs
```

## 目录结构

```
├── vendor/
│   ├── danmu_api/        # 上游源码（工作流每日自动同步）
│   ├── package.json      # 打包依赖（esbuild 等）
│   └── package-lock.json
├── tools/
│   └── build-engine-boot.js   # 打包脚本：上游源码 → 单文件 CJS 引擎
├── .github/workflows/
│   └── danmu-daily.yml        # 每日构建工作流
└── build_state.json           # 上次构建指纹与版本信息
```

## 手动更新上游

工作流已全自动，通常无需手动操作。如需手动触发：仓库 **Actions → 每日打包弹幕引擎 → Run workflow**。
