/* ============================================================
 * 弹幕引擎更新 UI（注入到现有 /danmu/setting 弹幕卡片）
 * 纯原生 DOM，不碰 React bundle；try/catch 包死，出错不影响页面
 * 默认值：引擎地址空、代理 https://gh-proxy.com/
 * md5 地址 = 引擎地址 + ".md5"（后端自动拼）
 * ============================================================ */
(function () {
  var LOCK = "__lm_danmu_update_ui";
  if (window[LOCK]) return; window[LOCK] = 1;
  var D = "document";
  function C(tag, attrs, text) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) el.setAttribute(k, attrs[k]);
    if (text != null) el.textContent = text;
    return el;
  }
  function esc(s) { return String(s || "").replace(/[&<>]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]; }); }

  // 存配置到 localStorage，下次进页面回填
  var LS = "lm_danmu_update_cfg";
  function loadCfg() { try { return JSON.parse(localStorage.getItem(LS) || "{}") || {}; } catch (e) { return {}; } }
  function saveCfg(o) { try { localStorage.setItem(LS, JSON.stringify(o)); } catch (e) {} }

  function api(path, opt) {
    return fetch(path, opt).then(function (r) { return r.json(); });
  }

  function build() {
    // 找弹幕设置卡片：包含"内置弹幕UI"按钮的那个表单容器
    var target = null, btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent && btns[i].textContent.indexOf("\u5185\u7F6E\u5F39\u5E55UI") >= 0) { target = btns[i]; break; }
    }
    if (!target || document.getElementById("lm_dmu_panel")) return false;
    var container = target.closest("form") || target.parentNode.parentNode || document.body;
    var cfg = loadCfg();

    var box = C("div", { id: "lm_dmu_panel", style: "margin-top:14px;padding:12px;border:1px dashed #d9d9d9;border-radius:6px;background:#fafafa" });
    box.appendChild(C("div", { style: "font-weight:600;margin-bottom:8px;font-size:14px" }, "\u5F39\u5E55\u5F15\u64CE\u66F4\u65B0\uFF08Git\uFF09"));
    // 版本/更新状态行
    var status = C("div", { id: "lm_dmu_status", style: "font-size:12px;color:#888;margin-bottom:8px" }, "\u7248\u672C\uFF1A\u8BFB\u53D6\u4E2D\u2026");
    box.appendChild(status);
    // 重启生效横幅：更新成功后醒目提示，页面重开后自动消失（状态行反映真实加载版本）
    var reboot = C("div", { id: "lm_dmu_reboot", style: "display:none;margin:0 0 10px;padding:8px 10px;background:#fff7e6;border:1px solid #ffd591;border-radius:4px;color:#ad4e00;font-size:13px;font-weight:600" }, "\u26A0 \u5F39\u5E55\u5F15\u64CE\u5DF2\u66F4\u65B0\u5230\u78C1\u76D8\uFF0C\u5FC5\u987B\u91CD\u542F\u63D2\u4EF6\u624D\u4F1A\u52A0\u8F7D\u65B0\u5F15\u64CE\uFF08\u4E0D\u91CD\u542F\u4ECD\u8DD1\u65E7\u7248\u672C\uFF09");
    box.appendChild(reboot);
    // 引擎地址
    var row1 = C("div", { style: "margin-bottom:8px" });
    row1.appendChild(C("label", { style: "display:block;font-size:12px;color:#666;margin-bottom:3px" }, "Git \u6253\u5305\u5730\u5740\uFF08danmu-engine.cjs \u7684 raw \u5730\u5740\uFF09"));
    var inUrl = C("input", { type: "text", placeholder: "https://raw.githubusercontent.com/.../danmu-engine.cjs", style: "width:100%;box-sizing:border-box;padding:5px 8px;font-size:13px" });
    inUrl.value = cfg.url || ""; row1.appendChild(inUrl); box.appendChild(row1);
    // 代理地址
    var row2 = C("div", { style: "margin-bottom:8px" });
    row2.appendChild(C("label", { style: "display:block;font-size:12px;color:#666;margin-bottom:3px" }, "Git \u4EE3\u7406\u5730\u5740\uFF08\u7559\u7A7A\u5219\u76F4\u8FDE\uFF09"));
    var inProxy = C("input", { type: "text", placeholder: "https://gh-proxy.com/", style: "width:100%;box-sizing:border-box;padding:5px 8px;font-size:13px" });
    inProxy.value = cfg.proxy != null ? cfg.proxy : "https://gh-proxy.com/"; row2.appendChild(inProxy); box.appendChild(row2);
    // 按钮行
    var row3 = C("div", { style: "display:flex;gap:8px;align-items:center;flex-wrap:wrap" });
    var btnCheck = C("button", { style: "padding:5px 14px;font-size:13px;cursor:pointer" }, "\u68C0\u67E5\u66F4\u65B0");
    var btnUpdate = C("button", { style: "padding:5px 14px;font-size:13px;cursor:pointer;background:#1677ff;color:#fff;border:none;border-radius:4px" }, "\u66F4\u65B0\u5F39\u5E55");
    var hint = C("span", { style: "font-size:12px;color:#999" }, "");
    row3.appendChild(btnCheck); row3.appendChild(btnUpdate); row3.appendChild(hint); box.appendChild(row3);

    function curCfg() { var o = { url: inUrl.value.trim(), proxy: inProxy.value.trim() }; saveCfg(o); return o; }
    function renderStatus(d) {
      if (!d) { status.textContent = "\u7248\u672C\uFF1A\u8BFB\u53D6\u5931\u8D25"; return; }
      if (!d.installed) {
        status.textContent = "\u26A0 \u672C\u5305\u4E0D\u5185\u7F6E\u5F39\u5E55\u5F15\u64CE\uFF0C\u8BF7\u586B Git \u5730\u5740\u70B9\u300C\u66F4\u65B0\u5F39\u5E55\u300D\uFF0C\u7136\u540E\u91CD\u542F\u63D2\u4EF6\u624D\u4F1A\u751F\u6548";
        return;
      }
      var v = d.version || "?", m = d.md5 ? String(d.md5).slice(0, 8) : "-";
      var base = "\u5F53\u524D\u7248\u672C " + esc(v) + " \u00B7 md5 " + esc(m) + (d.cached ? " \u00B7 \u5DF2\u4F7F\u7528\u66F4\u65B0\u7248" : "");
      if (d.hasUpdate) base += " \u00B7 \u2705 \u6709\u65B0\u7248\uFF1A" + esc(d.remote && d.remote.version || (d.remote && d.remote.md5 || "").slice(0, 8));
      else if (d.err) base += " \u00B7 \u68C0\u67E5\u5931\u8D25\uFF1A" + esc(d.err.slice(0, 40));
      status.textContent = base;
    }
    function check(silent) {
      var c = curCfg(); if (!c.url) { if (!silent) hint.textContent = "\u8BF7\u5148\u586B\u5199 Git \u6253\u5305\u5730\u5740"; status.textContent = "\u7248\u672C\uFF1A\u672A\u914D\u7F6E\u5730\u5740"; return; }
      hint.textContent = "\u68C0\u67E5\u4E2D\u2026";
      api("/website/danmu/engine-info?url=" + encodeURIComponent(c.url) + "&proxy=" + encodeURIComponent(c.proxy))
        .then(function (j) { hint.textContent = ""; renderStatus(j && j.data); })
        .catch(function (e) { hint.textContent = ""; if (!silent) status.textContent = "\u68C0\u67E5\u5931\u8D25\uFF1A" + (e && e.message || e); });
    }
    btnCheck.onclick = function () { check(false); };
    btnUpdate.onclick = function () {
      var c = curCfg(); if (!c.url) { hint.textContent = "\u8BF7\u5148\u586B\u5199 Git \u6253\u5305\u5730\u5740"; return; }
      btnUpdate.disabled = true; hint.textContent = "\u4E0B\u8F7D\u4E2D\uFF0C\u8BF7\u7A0D\u5019\u2026";
      api("/website/danmu/update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) })
        .then(function (j) {
          btnUpdate.disabled = false;
          var ok = j && j.code === 0;
          hint.textContent = ok ? ("\u2713 " + (j.data && j.data.msg || "\u5B8C\u6210")) : ("\u2717 " + (j && j.msg || "\u5931\u8D25"));
          // 只有真正下载了新引擎才提示重启；"已是最新"不弹横幅
          if (ok && j.data && j.data.needRestart) { reboot.style.display = "block"; }
          else { reboot.style.display = "none"; }
          check(true);
        })
        .catch(function (e) { btnUpdate.disabled = false; hint.textContent = "\u2717 " + (e && e.message || e); });
    };

    try { container.appendChild(box); } catch (e) { return false; }
    check(false);
    return true;
  }

  var tries = 0, timer = setInterval(function () {
    tries++;
    try { if (build()) { clearInterval(timer); return; } } catch (e) {}
    if (tries > 150) clearInterval(timer);
  }, 400);
})();
