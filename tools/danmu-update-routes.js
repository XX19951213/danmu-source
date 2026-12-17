/* ============================================================
 * 弹幕引擎 Git 更新后端路由（由 inject-v2.js 注入到插件路由注册处）
 * 更新判定：远程 danmu-engine.cjs.md5 与本地引擎 md5 比对
 * 只填引擎地址，md5 地址自动 = 地址 + ".md5"；代理对两者都生效
 * ============================================================ */
{
  const __dmFs = require("fs"), __dmPath = require("path"), __dmCrypto = require("crypto");
  const __dmDir = () => __dmPath.join(yKe(), "runtime", "danmu_api", "engine");
  const __dmEngine = () => __dmPath.join(__dmDir(), "danmu-engine.cjs");
  const __dmMeta = () => __dmPath.join(__dmDir(), "engine-meta.json");
  const __dmMd5Of = buf => __dmCrypto.createHash("md5").update(buf).digest("hex");
  const __dmLocalMd5 = () => { try { return __dmMd5Of(__dmFs.readFileSync(__dmEngine())); } catch (_) { return ""; } };
  // 代理规范化：去尾斜杠；缺协议补 https；去掉末尾误粘的路径分隔。
  const __dmNormProxy = proxy => {
    let p = String(proxy || "").trim().replace(/[\\/]+$/, "");
    if (!p) return "";
    if (!/^https?:\/\//i.test(p)) p = "https://" + p.replace(/^\/+/, "");
    return p;
  };
  // 引擎地址规范化：去首尾空白与尾斜杠；去掉用户误带的 .md5 后缀（我们统一派生）。
  const __dmNormUrl = url => {
    let u = String(url || "").trim().replace(/[\\/]+$/, "");
    u = u.replace(/\.md5$/i, "");
    return u;
  };
  const __dmFull = (url, proxy) => {
    const u = __dmNormUrl(url), p = __dmNormProxy(proxy);
    if (p && /^https?:\/\//i.test(u)) return p + "/" + u;
    return u;
  };
  // md5 地址 = 引擎地址 + ".md5"；先规范化再派生，避免 "xx.md5.md5" 或漏协议。
  // 注意：这里直接拼代理，不走 __dmFull（它内部会再次 normUrl，把 .md5 误删）。
  const __dmMd5Url = (url, proxy) => {
    const u = __dmNormUrl(url) + ".md5", p = __dmNormProxy(proxy);
    return (p && /^https?:\/\//i.test(u)) ? p + "/" + u : u;
  };
  const __dmRemote = async (url, proxy) => {
    const u = __dmMd5Url(url, proxy);
    if (!/^https?:\/\//i.test(u)) throw new Error("请填写有效的引擎地址(http/https)");
    const resp = await fetch(u, { headers: { "User-Agent": "lmentor-danmu-updater" } });
    if (!resp || !resp.ok) throw new Error("读取 md5 失败 HTTP " + (resp && resp.status));
    const txt = String(await resp.text()).trim();
    let md5v = "", version = "", builtAt = "";
    try { const j = JSON.parse(txt); md5v = String(j.md5 || j.hash || ""); version = String(j.version || ""); builtAt = String(j.builtAt || ""); }
    catch (_) { md5v = txt.split(/\s+/)[0]; }
    md5v = md5v.toLowerCase().replace(/[^0-9a-f]/g, "");
    if (md5v.length !== 32) throw new Error("md5 格式无效: " + txt.slice(0, 60));
    return { md5: md5v, version, builtAt };
  };

  e.get("/danmu/engine-info", async (q, r) => {
    // 包内不再内嵌引擎：默认 installed=false。只有 runtime 引擎文件真实存在才算 installed。
    let local = { version: "", cached: false, md5: "", updatedAt: "", installed: false };
    try { local = Object.assign(local, JSON.parse(__dmFs.readFileSync(__dmMeta(), "utf8")), { cached: true }); } catch (_) {}
    local.md5 = __dmLocalMd5();
    local.installed = !!local.md5;
    console.error("[DanmuUpdate] engine-info local md5=" + (local.md5 || "(未安装)") + " installed=" + local.installed);
    const url = String(q.query.url || "").trim(), proxy = String(q.query.proxy || "").trim();
    let remote = null, hasUpdate = false, err = "";
    if (url) {
      try { remote = await __dmRemote(url, proxy); hasUpdate = !!remote.md5 && remote.md5 !== local.md5; }
      catch (ex) { err = String(ex && ex.message || ex); }
    }
    r.send({ code: 0, data: Object.assign({}, local, { remote, hasUpdate, err }) });
  });

  e.post("/danmu/update", async (q, r) => {
    try {
      const b = q.body || {}, url = String(b.url || "").trim(), proxy = String(b.proxy || "").trim();
      if (!url) throw new Error("请填写 Git 打包地址");
      const remote = await __dmRemote(url, proxy);
      const localMd5 = __dmLocalMd5();
      if (remote.md5 === localMd5) {
        r.send({ code: 0, data: { msg: "已是最新", md5: localMd5, version: remote.version || "1.22.3", unchanged: true } });
        return;
      }
      const u = __dmFull(url, proxy);
      const resp = await fetch(u, { headers: { "User-Agent": "lmentor-danmu-updater" } });
      if (!resp || !resp.ok) throw new Error("下载引擎失败 HTTP " + (resp && resp.status));
      const txt = await resp.text();
      const got = __dmMd5Of(Buffer.from(txt));
      if (got !== remote.md5) throw new Error("引擎 md5 不符，已放弃（期望 " + remote.md5 + "，实际 " + got + "）");
      try { new Function("require", "module", "exports", "__dirname", "__filename", txt); }
      catch (se) { throw new Error("引擎语法校验失败: " + String(se && se.message || se)); }
      // 导出特征校验：md5 一致也可能打包错文件（如误传前端 bundle 或自启动包）。
      // 必须是 esbuild 产出的「库形态 CJS 引擎」：含 startDanmuApiServer:()=> 具名导出定义。
      // 该格式前端 bundle 与自启动包都没有，且不受 minify / 版本升级影响，是可靠的区分特征。
      if (txt.indexOf("startDanmuApiServer:()=>") < 0) {
        throw new Error("引擎内容校验失败：不含 startDanmuApiServer 具名导出，疑似打包错文件，已放弃");
      }
      __dmFs.mkdirSync(__dmDir(), { recursive: true });
      __dmFs.writeFileSync(__dmEngine(), txt, "utf8");
      __dmFs.writeFileSync(__dmMeta(), JSON.stringify({ version: remote.version || "custom", builtAt: remote.builtAt || new Date().toISOString(), source: u, md5: got }), "utf8");
      console.error("[DanmuUpdate] OK md5=" + got + " version=" + (remote.version || "custom") + " size=" + txt.length);
      r.send({ code: 0, data: { msg: "更新成功，请重启插件后生效", md5: got, version: remote.version || "custom", size: txt.length, needRestart: true } });
    } catch (ex) {
      console.error("[DanmuUpdate] ERR " + String(ex && ex.message || ex));
      r.send({ code: 1, msg: String(ex && ex.message || ex) });
    }
  });
}
