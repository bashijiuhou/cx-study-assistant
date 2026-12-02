// ==UserScript==
// @name               cx-study-assistant
// @version            3.4.11
// @description        自建API版 - 使用 api.bashijiuhou.com New-API后端 + 自建题库
// @match              *://*.chaoxing.com/*
// @match              *://*.edu.cn/*
// @tag                自建API
// @connect            api.bashijiuhou.com
// @connect            tiku.bashijiuhou.com
// @connect            64.83.19.67
// @run-at             document-end
// @grant              unsafeWindow
// @grant              GM_xmlhttpRequest
// @grant              GM_setValue
// @grant              GM_getValue
// @grant              GM_info
// @grant              GM_getResourceText
// @icon               https://api.bashijiuhou.com/logo.png
// @homepage           https://github.com/bashijiuhou/cx-study-assistant
// @updateURL          https://raw.githubusercontent.com/bashijiuhou/cx-study-assistant/cx-study-倍速/cx-study-assistant.user.js
// @downloadURL        https://raw.githubusercontent.com/bashijiuhou/cx-study-assistant/cx-study-倍速/cx-study-assistant.user.js
// ==/UserScript==

/* ---------------------------------------------------
   设置存取：GM 存储（跨子域/跨站共享，页面 JS 读不到）
   超星页面分散在 mooc1/mooc2-ans/i.chaoxing.com 等多个源，
   localStorage 按源隔离导致设置各存一份；GM 存储按脚本存，全站一份。
   --------------------------------------------------- */
function gget(key) { return GM_getValue(key, null); }
function gset(key, val) { GM_setValue(key, String(val)); }

// 一次性迁移：把旧版存在 localStorage 的设置拷入 GM 存储。
// 迁移标记按 origin 记：每个源首次运行各迁移一次本域旧值；
// 仅拷 GM 中尚不存在的键，避免覆盖升级后用户已改的新值。
(function ne21MigrateLocalStorage() {
    try {
        var _flag = 'GPTJsSetting.__migrated_' + location.origin;
        if (GM_getValue(_flag, false)) return;
        var _copied = 0;
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && k.indexOf('GPTJsSetting.') === 0 && GM_getValue(k) === undefined) {
                var v = localStorage.getItem(k);
                if (v !== null) { GM_setValue(k, v); _copied++; }
            }
        }
        GM_setValue(_flag, true);
        if (_copied > 0) console.log('[cx-study-assistant] 已从 localStorage 迁移 ' + _copied + ' 项设置到 GM 存储');
    } catch (e) { /* 迁移失败不影响运行 */ }
})();

/* ---------------------------------------------------
   自定义配置区（建议使用 const/let，避免全局 var）
   --------------------------------------------------- */
const setting = {
  // UI 控制
  showBox: true,        // 是否显示脚本浮窗
  maskImg: true,        // 是否显示皮卡丘装饰（仅视觉效果）

  // 功能开关
  task: false,         // 任务点处理
  video: true,
  audio: true,
  rate: 1,              // 视频/音频倍速（可在浮窗调节）
  review: false,
  work: true,           // 测验自动处理
  time: 2500,           // 作答间隔（ms）
  reqIntervalTime: 0,   // AI 搜题请求节流（秒），0 为不限制
  sub: false,           // 测验自动提交（有答案时）
  force: false,        // 强制提交测验（无论是否作答）
  decrypt: true,       // 字体解密（推荐开启）
  redo: false,         // 重做模式（不跳过已答题）
  fuzzyMatch: true,    // 相似度匹配（精确匹配失败时）
  checkAnswer: false,  // 答题核对模式：提交后不自动跳转，公布答案后核对并修正题库

  // 考试辅助
  examTurn: false,
  examTurnTime: false,
  goodStudent: true,   // 好学生模式，仅加粗选项不自动作答
  alterTitle: true,     // 将 AI 答案插入题目中（便于手动选择）

  // 自动登录（请填入有效凭证）
  autoLogin: false,
  phone: '',
  password: '',

  // AI 与题库密钥（可通过 GM 存储覆盖）
  apiKey: '',               // 默认留空，用户需要在面板中填写自己的 API Key
  tikuToken: 'tiku-self-2026'
};

/* ---------------------------------------------------
   常用全局变量（使用 const/let 替代 var）
   --------------------------------------------------- */
const _w = unsafeWindow;
const _l = location;
const _d = _w.document;
const $ = _w.jQuery || top.jQuery;
const _md5 = window.md5 || unsafeWindow.md5;
const UE = _w.UE;
const _Swal = window.Swal || unsafeWindow.Swal;

// 多域名候选及自动测速选择
// API 配置 — 使用自建 New-API
var _host = "https://api.bashijiuhou.com";
var _apiKey = gget('GPTJsSetting.apiKey') || setting.apiKey || "";
var _defaultModel = "gemini-3.8-flash-tiered";
var _tikuToken = gget('GPTJsSetting.tikuToken') || setting.tikuToken || "tiku-self-2026";








var _mlist, _defaults, _domList, $subBtn, $saveBtn, $frame_c, $okBtn;
var _currentQuestionMeta = null;
// AI 搜题请求节流：记录下一次可发起请求的时间戳（ms），由 getAnswer 内部维护
var _ne21NextAiAllowedAt = 0;

$('.navshow').find('a:contains(体验新版)')[0] ? $('.navshow').find('a:contains(体验新版)')[0].click() : '';

setting.decrypt ? decryptFont() : '';

// ── Frame 白名单守卫 ─────────────────────────────────────────────
// 超星页面重度 iframe 化：功能页（答题/考试/课件）大多在 iframe 内运行，
// 因此不能用 @noframes（会废掉功能）。这里只放行已知功能路由的 frame，
// 其余 frame 直接退出，避免重复面板 / 重复 AI 请求 / 重复写题库。
var _ne21RunRoutes = ['/login', '/mycourse/studentstudy', '/knowledge/cards', '/exam-ans/exam/test', '/exam/test/reVersionTestStartNew', '/mooc2/exam/preview', '/mooc2/work/dowork', '/work/phone/doHomeWork'];
if (!_ne21RunRoutes.some(function (p) { return _l.pathname.includes(p); })) {
    return; // 非功能 frame，直接退出（油猴管理器包裹脚本，支持顶层 return）
}

function waitForJQueryElement(selector) {
    return new Promise(function (resolve) {
        var interval = setInterval(function () {
            if ($(selector).length > 0) {
                clearInterval(interval);
                resolve();
            }
        }, 500);
    });
}

if (_l.pathname == '/login' && setting.autoLogin) {
    showBox()
    waitForJQueryElement('#phone').then(function () { autoLogin() });
} else if (_l.pathname.includes('/mycourse/studentstudy')) {
    showBox()
    $('#ne-21log', zerrorGetDocument()).html('初始化完毕！')
    setupAntiSleep()
    setupAutoRefresh()
    setupStuckWatchdog()
} else if (_l.pathname.includes('/knowledge/cards')) {
    showBox()
    setupAntiSleep()
    setupStuckWatchdog()
    var params = getTaskParams()
    var parsedParams = null;
    if (params && params !== '$mArg') {
        try { parsedParams = $.parseJSON(params); } catch (e) { parsedParams = null; }
    }
    if (!parsedParams || !parsedParams['attachments'] || parsedParams['attachments'].length <= 0) {
        logger('无任务点可处理，即将跳转页面', 'red')
        toNext()
    } else {
        waitForJQueryElement('.wrap .ans-cc .ans-attach-ct').then(function () {
            top.checkJob ? top.checkJob = () => false : true
            _domList = []
            _mlist = parsedParams['attachments']
            _defaults = parsedParams['defaults']
            $.each($('.wrap .ans-cc .ans-attach-ct'), (i, t) => {
                _domList.push($(t).find('iframe'))
            })
            missonStart()
        });
    }
} else if (_l.pathname.includes('/exam-ans/exam/test') || _l.pathname.includes('/exam/test/reVersionTestStartNew')) {
    showBox()
    waitForJQueryElement('.mark_table .whiteDiv').then(function () { missonExam() });
} else if (_l.pathname.includes('/mooc2/exam/preview')) {
    showBox()
    waitForJQueryElement('.mark_table .questionLi').then(function () { missonExamPreview() });
} else if (_l.pathname.includes('/mooc2/work/dowork')) {
    showBox()
    waitForJQueryElement('.mark_table form').then(function () { missonHomeWork() });
} else if (_l.pathname.includes('/work/phone/doHomeWork')) {
    var _oldal = _w.alert
    _w.alert = function (msg) {
        if (msg == '保存成功') {
            return;
        }
        return _oldal(msg)
    }
    var _oldcf = _w.confirm
    _w.confirm = function (msg) {
        if (msg.includes('确认提交') || msg.includes('未做完')) {
            return true
        }
        return _oldcf(msg)
    }
}

// ── 学习通复制粘贴助手 (Chaoxing Copy Helper) & 反 debugger ──
(function () {
  'use strict';

  const removeCopyLimits = () => {
    document.body.removeAttribute("onselectstart");
    document.documentElement.style.userSelect = "unset";
    if (UE && UE.instants && typeof UE.instants === "object") {
      for (const [key, instance] of Object.entries(UE.instants)) {
        try {
          if (instance.options) {
            instance.options.disablePasteImage = false;
          }
          if (typeof editorPaste !== 'undefined' && instance.removeListener) {
            instance.removeListener("beforepaste", editorPaste);
          }
        } catch (error) {
          console.error("[Chaoxing Copy Helper] Failed to remove copy limits from instance", key, error);
        }
      }
    }
    console.info("[Chaoxing Copy Helper] Removed copy limits.");
  };
  const href = window.location.href;
  const addBranding = () => {
    addExamBranding();
  };
  const addExamBranding = () => {
    if (href.includes("exam-ans/exam/test")) {
      const markInfo = document.querySelector(".mark_info");
      if (markInfo) {
        const branding = document.createElement("p");
        branding.innerHTML = `已解除复制/粘贴限制<br><span style="font-size: 12px;">- 由 <a href="https://greasyfork.org/scripts/496958" target="_blank">学习通复制粘贴助手 Chaoxing Copy Helper 提供</a> -</span>`;
        markInfo.appendChild(branding);
      }
    }
  };
  const removeDebuggerLimit = () => {
    const constructorHook = Function.prototype.constructor;
    Function.prototype.constructor = (s) => {
      if (s === "debugger") {
        return () => {
        };
      }
      return constructorHook(s);
    };
  };
  setTimeout(() => {
    removeDebuggerLimit();
    try {
      removeCopyLimits();
    } catch (error) {
      console.error("[Chaoxing Copy Helper] Failed to remove copy limits.", error);
    }
    addBranding();
  }, 1e3);

})();

function parseUrlParams() {
    let query = window.location.search.substring(1);
    let vars = query.split("&");
    let _p = {}
    for (let i = 0; i < vars.length; i++) {
        let pair = vars[i].split("=");
        _p[pair[0]] = pair[1]
    }
    return _p
}


function updateLocalStorage(event) {
    var checkbox = event.target;
    gset(checkbox.id, checkbox.checked);
}

// 判断是否开启重做模式（不跳过已答题）
function isRedoMode() {
    var stored = gget('GPTJsSetting.redo');
    if (stored !== null) return stored === 'true';
    return !!setting.redo;
}

// 判断是否开启相似度匹配
function isFuzzyMatchEnabled() {
    var stored = gget('GPTJsSetting.fuzzyMatch');
    if (stored !== null) return stored === 'true';
    return !!setting.fuzzyMatch;
}

// 计算两个字符串的相似度（基于Levenshtein距离），返回 0~1 之间的值，1表示完全相同
function stringSimilarity(s1, s2) {
    if (!s1 && !s2) return 1;
    if (!s1 || !s2) return 0;
    // 统一小写、去除首尾空白
    s1 = s1.toLowerCase().trim();
    s2 = s2.toLowerCase().trim();
    if (s1 === s2) return 1;
    var len1 = s1.length, len2 = s2.length;
    if (len1 === 0 || len2 === 0) return 0;
    // Levenshtein距离 - 空间优化版
    var prev = [], curr = [];
    for (var j = 0; j <= len2; j++) prev[j] = j;
    for (var i = 1; i <= len1; i++) {
        curr[0] = i;
        for (var j = 1; j <= len2; j++) {
            if (s1[i - 1] === s2[j - 1]) {
                curr[j] = prev[j - 1];
            } else {
                curr[j] = 1 + Math.min(prev[j], curr[j - 1], prev[j - 1]);
            }
        }
        var tmp = prev; prev = curr; curr = tmp;
    }
    var maxLen = Math.max(len1, len2);
    return 1 - prev[len2] / maxLen;
}

// 在选项数组中查找与AI回答最相似的选项，返回索引；相似度低于阈值时返回-1
// threshold 默认 0.5（50%相似度）
function findBestFuzzyMatch(optionTexts, aiAnswer, threshold) {
    if (!isFuzzyMatchEnabled()) return -1;
    if (!aiAnswer || !optionTexts || optionTexts.length === 0) return -1;
    threshold = (threshold !== undefined) ? threshold : 0.5;
    var bestIndex = -1, bestScore = 0;
    for (var i = 0; i < optionTexts.length; i++) {
        var score = stringSimilarity(optionTexts[i], aiAnswer);
        if (score > bestScore) {
            bestScore = score;
            bestIndex = i;
        }
    }
    if (bestScore >= threshold) {
        logger('相似度匹配: 最佳匹配项[' + bestIndex + '] 相似度=' + (bestScore * 100).toFixed(1) + '%', 'blue');
        return bestIndex;
    }
    logger('相似度匹配: 所有选项相似度均低于阈值(' + (threshold * 100) + '%)，最高=' + (bestScore * 100).toFixed(1) + '%', 'orange');
    return -1;
}

// 多选题模糊匹配：AI返回的答案用'|'分割后，对每个答案片段在选项中找最佳匹配
// 返回匹配到的选项索引数组
function findFuzzyMatchMultiple(optionTexts, aiAnswer, threshold) {
    if (!isFuzzyMatchEnabled()) return [];
    if (!aiAnswer || !optionTexts || optionTexts.length === 0) return [];
    threshold = (threshold !== undefined) ? threshold : 0.5;
    var parts = aiAnswer.split('|');
    var matched = [];
    for (var p = 0; p < parts.length; p++) {
        var part = parts[p].trim();
        if (!part) continue;
        var bestIndex = -1, bestScore = 0;
        for (var i = 0; i < optionTexts.length; i++) {
            var score = stringSimilarity(optionTexts[i], part);
            if (score > bestScore) {
                bestScore = score;
                bestIndex = i;
            }
        }
        if (bestScore >= threshold && matched.indexOf(bestIndex) === -1) {
            matched.push(bestIndex);
            logger('相似度匹配(多选): "' + part + '" → 选项[' + bestIndex + '] 相似度=' + (bestScore * 100).toFixed(1) + '%', 'blue');
        }
    }
    return matched;
}

// 读取播放倍速：优先 GM 存储（UI 设置），否则回退 setting.rate；范围 (0, 16]
function getRate() {
    var stored = gget('GPTJsSetting.rate');
    var n = stored !== null ? parseFloat(stored) : (setting.rate || 1);
    // 负数或 NaN 则恢复为正常速率 1
    if (!isFinite(n) || n < 0) n = 1;
    if (n > 16) n = 16;
    return n;
}

// 统一判断题答案解析：将AI回答归一为 'true' / 'false' / null
// 解决旧版 string.indexOf 子串匹配导致 "正确的"、"True"、"对的" 等变体匹配失败的问题
function parseJudgeAnswer(agrs) {
    if (!agrs) return null;
    var s = agrs.replace(/[。，.,!！\s]/g, '').toLowerCase();
    var trueWords = ['正确', '是', '对', '√', 't', 'true', 'ri', 'right', 'yes'];
    var falseWords = ['错误', '否', '错', '×', 'f', 'false', 'wr', 'wrong', 'no'];
    // 精确匹配
    for (var i = 0; i < trueWords.length; i++) {
        if (s === trueWords[i]) return 'true';
    }
    for (var i = 0; i < falseWords.length; i++) {
        if (s === falseWords[i]) return 'false';
    }
    // 包含匹配（优先判断"错"避免"正确的"误判——先检查否定词）
    for (var i = 0; i < falseWords.length; i++) {
        if (s.indexOf(falseWords[i]) !== -1) return 'false';
    }
    for (var i = 0; i < trueWords.length; i++) {
        if (s.indexOf(trueWords[i]) !== -1) return 'true';
    }
    return null;
}

// 在选项列表中查找"正确/对"或"错误/错"对应的索引
function findJudgeOptionIndex(optionTexts, isTrue) {
    var trueWords = ['正确', '是', '对', '√', 'T', 'ri'];
    var falseWords = ['错误', '否', '错', '×', 'F', 'wr'];
    var words = isTrue ? trueWords : falseWords;
    for (var i = 0; i < optionTexts.length; i++) {
        var t = optionTexts[i];
        for (var j = 0; j < words.length; j++) {
            if (t.indexOf(words[j]) !== -1) return i;
        }
    }
    return -1;
}

// 查找文本作答类题目（简答/写作/翻译/名词解释/论述题/计算题/材料题等）的 textarea。
// 按特异性优先级尝试多个选择器，最后兜底为任意 textarea。
function findAnswerTextareas($container) {
    if (!$container || $container.length === 0) return $();
    // 1) 标准 UEditor 下层 textarea，name="answerEditor{questionId}{i}"
    var $eles = $container.find('textarea[name^="answerEditor"]');
    if ($eles.length > 0) return $eles;
    // 2) 旧版/兼容路径
    $eles = $container.find('.subEditor textarea, .Answer .divText textarea, .stem_answer textarea, .edui-editor textarea');
    if ($eles.length > 0) return $eles;
    // 3) 兜底：容器内任意 textarea
    return $container.find('textarea');
}

function showBox() {
    //公告&充值
    var panelDoc = zerrorGetDocument();
    if (setting.showBox && panelDoc.querySelector('#ne-21notice') == undefined) {
        // 注入样式（仅一次）
        if (!panelDoc.getElementById('ne-21style')) {
            var styleEl = panelDoc.createElement('style');
            styleEl.id = 'ne-21style';
            styleEl.textContent = `
            /* === Compact minimal UI === */
            #ne-21box{position:fixed;top:5%;right:16%;width:300px;z-index:99999;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;font-size:13px;color:#1e293b;background:rgba(255,255,255,.94);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(15,23,42,.08);border-radius:14px;box-shadow:0 8px 24px -8px rgba(15,23,42,.2);overflow:hidden;animation:ne21-in .25s ease both}
            @keyframes ne21-in{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
            #ne-21box .ne21-header{display:flex;align-items:center;justify-content:space-between;padding:9px 12px;border-bottom:1px solid rgba(15,23,42,.06);cursor:move;user-select:none}
            #ne-21box .ne21-title{display:flex;align-items:center;gap:7px;font-weight:600;font-size:13px;margin:0}
            #ne-21box .ne21-dot{width:7px;height:7px;border-radius:50%;background:#10b981;flex-shrink:0;animation:ne21-pulse 2s infinite}
            @keyframes ne21-pulse{0%{box-shadow:0 0 0 0 rgba(16,185,129,.35)}70%{box-shadow:0 0 0 5px rgba(16,185,129,0)}100%{box-shadow:0 0 0 0 rgba(16,185,129,0)}}
            #ne-21box #ne-21close{width:22px;height:22px;padding:0;display:inline-flex;align-items:center;justify-content:center;font-size:16px;line-height:1;color:#64748b;cursor:pointer;border:none;border-radius:7px;background:transparent;transition:background .15s,color .15s;font-family:inherit;user-select:none}
            #ne-21box #ne-21close:hover{background:rgba(15,23,42,.06);color:#1e293b}
            #ne-21box.ne21-collapsed .ne21-body{display:none}
            #ne-21box.ne21-collapsed .ne21-header{border-bottom:none}
            #ne-21box .ne21-body{padding:10px 12px 12px}
            #ne-21box #ne-21notice{border-top:none!important;margin:0 0 8px!important;overflow:visible}
            #ne-21box .ne21-uid{display:flex;align-items:center;gap:5px;color:#64748b;font-size:12px;margin-bottom:8px}
            #ne-21box .ne21-uid b{color:#1e293b;font-weight:600}
            #ne-21box .ne21-row{display:flex;gap:6px;align-items:center}
            #ne-21box .ne21-btn{display:inline-flex;align-items:center;justify-content:center;padding:5px 12px;font-size:12px;font-weight:500;border-radius:8px;cursor:pointer;border:1px solid transparent;transition:background .15s,color .15s;white-space:nowrap;font-family:inherit}
            #ne-21box .ne21-btn-primary{color:#fff;background:#0ea5e9}
            #ne-21box .ne21-btn-primary:hover{background:#0284c7}
            #ne-21box .ne21-btn-secondary{color:#475569;background:rgba(15,23,42,.05)}
            #ne-21box .ne21-btn-secondary:hover{background:rgba(15,23,42,.1);color:#1e293b}
            #ne-21box .ne21-select{box-sizing:border-box;padding:5px 8px;font-size:12px;border-radius:8px;border:1px solid rgba(15,23,42,.12);background:#fff;color:#1e293b;outline:none}
            #ne-21box .ne21-select:focus{border-color:#0ea5e9;box-shadow:0 0 0 2px rgba(14,165,233,.15)}
            #ne-21box #modelSelect{flex:1;min-width:0;padding:5px 8px;font-size:12px;border-radius:8px;border:1px solid rgba(15,23,42,.12);background:#fff;color:#1e293b;cursor:pointer;outline:none}
            #ne-21box #modelSelect:focus{border-color:#0ea5e9;box-shadow:0 0 0 2px rgba(14,165,233,.15)}
            #ne-21box #userInfo{margin:8px 0 0;padding:8px 10px;background:rgba(15,23,42,.03);border-radius:8px;font-size:12px;color:#64748b;line-height:1.6;overflow:hidden}
            #ne-21box #userInfo:empty{display:none}
            #ne-21box #userInfo b{color:#1e293b;font-weight:600}
            #ne-21box #moreSettings{margin:8px 0 0}
            #ne-21box #moreSettings details + details{border-top:1px solid rgba(15,23,42,.05)}
            #ne-21box #moreSettings summary{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#475569;cursor:pointer;user-select:none;padding:7px 2px;list-style:none}
            #ne-21box #moreSettings summary::-webkit-details-marker{display:none}
            #ne-21box #moreSettings summary::before{content:'▸';font-size:10px;color:#94a3b8;transition:transform .15s}
            #ne-21box #moreSettings details[open] summary::before{transform:rotate(90deg)}
            #ne-21box #moreSettings label{display:flex;flex-direction:row-reverse;align-items:center;justify-content:space-between;gap:8px;margin:0;padding:6px 2px;font-size:12px;color:#475569;cursor:pointer;user-select:none;line-height:1.4}
            #ne-21box #moreSettings label:hover{color:#1e293b}
            #ne-21box #moreSettings input[type=checkbox]{appearance:none;-webkit-appearance:none;width:32px;height:18px;border:none;border-radius:18px;background:rgba(15,23,42,.14);position:relative;cursor:pointer;transition:background .2s;margin:0;flex-shrink:0}
            #ne-21box #moreSettings input[type=checkbox]::before{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(15,23,42,.25);transition:transform .2s}
            #ne-21box #moreSettings input[type=checkbox]:checked{background:#10b981}
            #ne-21box #moreSettings input[type=checkbox]:checked::before{transform:translateX(14px)}
            #ne-21box #ne-21thinking{display:none!important}
            @keyframes ne21-spin{to{transform:rotate(360deg)}}
            @keyframes ne21-dot{0%,80%,100%{transform:scale(.5);opacity:.4}40%{transform:scale(1);opacity:1}}
            #ne-21box #ne-21log{max-height:150px;overflow-y:auto;margin:8px 0 0;padding:8px 10px;background:rgba(15,23,42,.04);border-radius:8px;font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:11px;line-height:1.6;color:#475569}
            #ne-21box #ne-21log:empty{display:none}
            #ne-21box #ne-21log::-webkit-scrollbar{width:4px}
            #ne-21box #ne-21log::-webkit-scrollbar-thumb{background:rgba(15,23,42,.15);border-radius:4px}
            #ne-21box #ne-21log p{margin:0;padding:1px 0;word-break:break-all}
            #ne-21box #ne-21log hr{display:none}
            #ne-21box #ne-21log .ne21-time{color:#94a3b8;margin-right:5px}
            #ne-21box #ne-21log .ne21-log-spinner{display:inline-block;width:8px;height:8px;margin-right:4px;border:1.5px solid rgba(15,23,42,.15);border-top-color:#475569;border-radius:50%;vertical-align:-1px;animation:ne21-spin .8s linear infinite}
            #ne-21box #ne-21log .ne21-log-dots{display:inline-flex;gap:2px;margin-left:3px;vertical-align:1px}
            #ne-21box #ne-21log .ne21-log-dots i{width:3px;height:3px;border-radius:50%;background:currentColor;opacity:.6;animation:ne21-dot 1.2s infinite ease-in-out both}
            #ne-21box #ne-21log .ne21-log-dots i:nth-child(2){animation-delay:.16s}
            #ne-21box #ne-21log .ne21-log-dots i:nth-child(3){animation-delay:.32s}
            `;
            panelDoc.head.appendChild(styleEl);
        }
        var box_html = `
            <div id="ne-21box">
                <div class="ne21-header" title="按住标题栏可拖动 / 点击右侧按钮收起">
                    <h3 class="ne21-title"><span class="ne21-dot"></span>学习通 AI 答题助手</h3>
                    <button id="ne-21close" type="button" aria-label="收起">−</button>
                </div>
                <div class="ne21-body">
                    <div id="ne-21notice"></div>
                    <div id="userInfo"></div>
                    <div id="moreSettings" style="display:none;">
                        <details open>
                            <summary>答题自动化</summary>
                            <label><input type="checkbox" id="GPTJsSetting.sub">测验自动提交</label>
                            <label><input type="checkbox" id="GPTJsSetting.force">测验强制提交</label>
                            <label><input type="checkbox" id="GPTJsSetting.examTurn">考试自动跳转</label>
                            <label><input type="checkbox" id="GPTJsSetting.redo">重做模式 (不跳过已答题)</label>
                            <label title="提交测验后不自动跳转，等答题详情页公布答案与分数，自动核对并修正题库；已提交(已完成)的测验页也会自动核对公布答案（错误答案改为公布的正确答案，置信度标记为'根据答案修改'）"><input type="checkbox" id="GPTJsSetting.checkAnswer">答题核对模式 (提交后核对修正题库 · 含已提交测验)</label>
                        </details>
                        <details>
                            <summary>显示与匹配</summary>
                            <label><input type="checkbox" id="GPTJsSetting.goodStudent">答案加粗不选择</label>
                            <label><input type="checkbox" id="GPTJsSetting.alterTitle" checked>答案插入题目后</label>
                            <label><input type="checkbox" id="GPTJsSetting.fuzzyMatch" checked>相似度匹配 (答案模糊匹配)</label>
                        </details>
                        <details>
                            <summary>高级设置</summary>
                            <label><select id="GPTJsSetting.rate" class="ne21-select"><option value="1">1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>视频/音频倍速</label>
                            <label title="两次 AI 搜题请求之间的最小间隔（秒）。0 为不节流；高并发整卷预览、小号被限流时可设 1~3"><input type="number" id="GPTJsSetting.reqIntervalTime" class="ne21-select" min="0" max="60" step="1" style="min-width:56px;width:56px;">搜题间隔 (秒)</label>
                            <label title="AI 搜题使用的 API Key，需填写后才能调用 AI 答题" style="flex-direction:column;align-items:stretch;gap:4px;">AI API Key（默认模型免填）
                                <input type="password" id="GPTJsSetting.apiKey" class="ne21-select" placeholder="选填：用其他模型时填写">
                            </label>
                            <div class="ne21-tip">若发现 AI 答题或题库答案有误，可进入管理后台修正答案</div>
                            <a href="https://tiku.bashijiuhou.com/admin" target="_blank" class="ne21-btn ne21-btn-primary" style="text-decoration:none;">📚 题库管理后台</a>
                        </details>
                    </div>
                    <div id="ne-21log"></div>
                </div>
            </div>
        `;
        $(box_html).appendTo(panelDoc.body);

        // 恢复保存的位置与收起/展开状态
        (function () {
            var $box = $('#ne-21box', panelDoc);
            // 恢复位置
            try {
                var savedPos = gget('GPTJsSetting.boxPosition');
                if (savedPos) {
                    var pos = JSON.parse(savedPos);
                    if (pos && typeof pos.left === 'number' && typeof pos.top === 'number') {
                        var vw = window.innerWidth, vh = window.innerHeight;
                        var w = $box.outerWidth() || 340;
                        // 约束：避免恢复后跑到视窗外不可见
                        var nx = Math.max(40 - w, Math.min(pos.left, vw - 40));
                        var ny = Math.max(0, Math.min(pos.top, vh - 40));
                        $box.css({ left: nx + 'px', top: ny + 'px', right: 'auto' });
                    }
                }
            } catch (_) { /* empty */ }
            // 恢复收起/展开状态
            if (gget('GPTJsSetting.boxCollapsed') === 'true') {
                $box.addClass('ne21-collapsed');
                $('#ne-21close', panelDoc).text('+').attr('aria-label', '展开');
            }
        })();

        // 收起/展开按钮：切换 .ne21-collapsed，按钮文本在 − / + 之间切换
        $('#ne-21close', panelDoc).on('mousedown', function (e) {
            e.stopPropagation(); // 避免触发标题栏拖动
        }).on('click', function (e) {
            e.stopPropagation();
            var collapsed = $('#ne-21box', panelDoc).toggleClass('ne21-collapsed').hasClass('ne21-collapsed');
            $(this).text(collapsed ? '+' : '−');
            $(this).attr('aria-label', collapsed ? '展开' : '收起');
            // 持久化收起/展开状态
            try { gset('GPTJsSetting.boxCollapsed', collapsed ? 'true' : 'false'); } catch (_) { /* empty */ }
        });
        // 标题栏拖动：拖动结束后写入 GM 存储，刷新后保持上次位置
        (function () {
            var $box = $('#ne-21box', panelDoc);
            var $header = $box.find('.ne21-header');
            var dragging = false, startX = 0, startY = 0, startLeft = 0, startTop = 0;
            $header.on('mousedown', function (e) {
                if (e.which !== 1) return; // 仅响应鼠标左键
                if ($(e.target).closest('#ne-21close').length) return; // 点在按钮上不拖动
                dragging = true;
                var rect = $box[0].getBoundingClientRect();
                startX = e.clientX;
                startY = e.clientY;
                startLeft = rect.left;
                startTop = rect.top;
                // 清空 right，把 left/top 改为像素值，避免与默认 left:66% 计算冲突
                $box.css({ left: startLeft + 'px', top: startTop + 'px', right: 'auto' });
                $('body').css('user-select', 'none');
                e.preventDefault();
            });
            $(panelDoc).on('mousemove.ne21drag', function (e) {
                if (!dragging) return;
                var nx = startLeft + (e.clientX - startX);
                var ny = startTop + (e.clientY - startY);
                var w = $box.outerWidth();
                var vw = window.innerWidth;
                var vh = window.innerHeight;
                // 约束：保留至少 40px 标题栏在视窗内，便于回拉
                nx = Math.max(40 - w, Math.min(nx, vw - 40));
                ny = Math.max(0, Math.min(ny, vh - 40));
                $box.css({ left: nx + 'px', top: ny + 'px' });
            }).on('mouseup.ne21drag', function () {
                if (!dragging) return;
                dragging = false;
                $('body').css('user-select', '');
                // 持久化位置
                try {
                    var rect = $box[0].getBoundingClientRect();
                    gset('GPTJsSetting.boxPosition', JSON.stringify({ left: rect.left, top: rect.top }));
                } catch (_) { /* empty */ }
            });
        })();

        // 设置面板切换 + 复选框监听器
        (function () {
            var moreSettings = panelDoc.getElementById('moreSettings');
            var userInfo = panelDoc.getElementById('userInfo');
            if (!moreSettings || !userInfo) return;

            // #moreSettingsBtn 由 $('#ne-21notice').html(...) 在后面动态注入，
            // 此时还不存在，且每次 showBox() 都会被重建，因此使用事件委托。
            var isSettingsVisible = false;
            $('#ne-21box', panelDoc).on('click', '#moreSettingsBtn', function () {
                userInfo.style.display = isSettingsVisible ? 'block' : 'none';
                moreSettings.style.display = isSettingsVisible ? 'none' : 'block';
                this.textContent = isSettingsVisible ? '设置' : '返回';
                isSettingsVisible = !isSettingsVisible;
            });

            // 修改题目默认开启（仅初始化一次，避免 forEach 内重复执行）
            if (gget('GPTJsSetting.alterTitle') === null) {
                gset('GPTJsSetting.alterTitle', 'true');
            }
            // 相似度匹配默认开启
            if (gget('GPTJsSetting.fuzzyMatch') === null) {
                gset('GPTJsSetting.fuzzyMatch', 'true');
            }

            ['sub', 'force', 'examTurn', 'goodStudent', 'alterTitle', 'redo', 'fuzzyMatch', 'checkAnswer'].forEach(function (settingId) {
                var checkbox = panelDoc.getElementById('GPTJsSetting.' + settingId);
                if (!checkbox) return;
                checkbox.addEventListener('change', updateLocalStorage);
                checkbox.checked = gget('GPTJsSetting.' + settingId) === 'true';
            });

            // 倍速下拉：恢复上次选择并持久化
            var rateSelect = panelDoc.getElementById('GPTJsSetting.rate');
            if (rateSelect) {
                rateSelect.value = gget('GPTJsSetting.rate') || '1';
                rateSelect.addEventListener('change', function () {
                    gset('GPTJsSetting.rate', rateSelect.value);
                });
            }
            // 搜题间隔输入框：恢复上次值并持久化（范围 0~60 秒）
            var reqIntervalInput = panelDoc.getElementById('GPTJsSetting.reqIntervalTime');
            if (reqIntervalInput) {
                var savedInterval = gget('GPTJsSetting.reqIntervalTime');
                reqIntervalInput.value = (savedInterval !== null && isFinite(parseInt(savedInterval, 10)))
                    ? savedInterval
                    : String(setting.reqIntervalTime || 0);
 reqIntervalInput.addEventListener('change', function () {
 var v = parseInt(reqIntervalInput.value, 10);
 if (!isFinite(v) || v < 0) v = 0;
 if (v > 60) v = 60;
 reqIntervalInput.value = String(v);
 gset('GPTJsSetting.reqIntervalTime', String(v));
 });
 }

 // API Key 输入框：恢复并持久化，修改后实时更新全局变量
 var apiKeyInput = panelDoc.getElementById('GPTJsSetting.apiKey');
 if (apiKeyInput) {
 var savedKey = gget('GPTJsSetting.apiKey');
 if (savedKey) apiKeyInput.value = savedKey;
 apiKeyInput.addEventListener('change', function () {
 var v = apiKeyInput.value.trim();
 gset('GPTJsSetting.apiKey', v);
 _apiKey = v || setting.apiKey || '';
 });
 }

 })();
    } else {
        $('#ne-21log', zerrorGetDocument()).html('')
    }
    let _u = getCk('_uid') || getCk('UID')
    $('#ne-21notice', panelDoc).html(`
        <div class="ne21-uid">学习通账号 UID：<b>${_u || '-'}</b></div>
        <div class="ne21-row">
            <a target="_blank" href="${_host}?uid=${_u}" style="text-decoration:none;flex:0 0 auto;">
                <button class="ne21-btn ne21-btn-primary">充值</button>
            </a>
            <select id="modelSelect">
                <option value="gemini-3.8-flash-tiered">Gemini 3.8 Flash Tiered (推荐 ⚡)</option>
                <option value="gemini-4-hydrogen-xhigh">Gemini 4 Hydrogen XHigh</option>
                <option value="gemini-3-flash">Gemini 3 Flash</option>
                <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash Lite</option>
                <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite</option>
                <option value="moonshotai/kimi-k3.1-pro">Kimi K3.1 Pro</option>
                <option value="minimaxai/minimax-m3.1-flash">Minimax M3.1 Flash</option>
                <option value="stepfun-ai/step-5-preview">Stepfun Step 5 Preview</option>
                <option value="poolside/laguna-xs-2.1">Poolside Laguna XS 2.1</option>
                <option value="nvidia/nemotron-3.5-super-vl-120b-a12b">NVIDIA Nemotron 3.5 Super VL</option>
                <option value="nvidia/nemotron-3.5-lightning-30b-a3b">NVIDIA Nemotron 3.5 Lightning</option>
                <option value="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning">NVIDIA Nemotron 3 Nano Omni</option>
                <option value="nvidia/nemotron-3.5-bolt-e4b">NVIDIA Nemotron 3.5 Bolt E4B</option>
            </select>
            <button id="moreSettingsBtn" class="ne21-btn ne21-btn-secondary">设置</button>
        </div>
    `);

    // 同步恢复上次选中的模型，避免等 window.onload 造成的闪烁
    // 旧模型名映射（向后兼容）
    var _modelCompat = {
        // 旧/已下线模型映射到当前可用模型，避免老用户 GM 存储激活坏模型
        'gemini-3.8-flash-high': 'gemini-3.8-flash-tiered',
        'gemini-3.5-flash': 'gemini-3-flash',
        'claude-sonnet-4-6': 'gemini-3.8-flash-tiered',
        'claude-opus-4-6-thinking': 'gemini-3.8-flash-tiered',
        'z-ai/glm-5.3-flash': 'gemini-3.8-flash-tiered',
        'z-ai/glm-5.1': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        'glm-4-flash': 'gemini-3.8-flash-tiered',
        'glm-5': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        'deepseek-ai/deepseek-v4.1-flash': 'gemini-3.8-flash-tiered',
        'deepseek-ai/deepseek-v4-flash': 'gemini-3.8-flash-tiered',
        'deepseek-ai/deepseek-v4-flash-0731': 'gemini-3.8-flash-tiered',
        'deepseek-default': 'gemini-3.8-flash-tiered',
        'deepseek-expert': 'gemini-3.8-flash-tiered',
        'deepseek-reasoner': 'gemini-3.8-flash-tiered',
        'gpt-oss-120b-medium': 'gemini-3.8-flash-tiered',
        'openai/gpt-oss-120b:free': 'gemini-3.8-flash-tiered',
        'openai/gpt-oss-20b': 'gemini-3.8-flash-tiered',
        'nvidia/nemotron-3-super-120b-a12b': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        'nvidia/nemotron-3-ultra-550b-a55b': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        'meta/llama-3.2-11b-vision-instruct': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        'meta/llama-3.2-90b-vision-instruct': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        'qwen/qwen3-32b': 'gemini-3.8-flash-tiered',
        'moonshotai/kimi-k2.6': 'moonshotai/kimi-k3.1-pro',
        'minimaxai/minimax-m2.7': 'minimaxai/minimax-m3.1-flash'
    };
    var lastSelectedModel = gget('GPTJsSetting.model') || _defaultModel;
    lastSelectedModel = _modelCompat[lastSelectedModel] || lastSelectedModel;
    $('#modelSelect', panelDoc).val(lastSelectedModel);
    // 同步绑定 change 监听（命名空间避免 showBox 重入时重复绑定）
    $('#modelSelect', panelDoc).off('change.gptjsModel').on('change.gptjsModel', function () {
        gset('GPTJsSetting.model', $(this).val());
    });

    //公告&积分
    
}

var _ne21LogColorMap = {
    red: '#dc2626', green: '#059669', blue: '#2563eb',
    yellow: '#ca8a04', orange: '#ea580c', purple: '#7c3aed',
    pink: '#db2777', gray: '#64748b', grey: '#64748b'
}
function logger(str, color) {
    var _time = new Date().toLocaleTimeString()
    var c = _ne21LogColorMap[color] || color || '#334155'
    var $p = $('<p><span class="ne21-time">[' + _time + ']</span><span class="ne21-msg" style="color:' + c + ';">' + str + '</span></p>')
    $('#ne-21log', zerrorGetDocument()).prepend($p)
    return $p
}
// 原地更新一条已存在的日志(由 logger 返回的 jQuery <p> 元素)。
// 用于把 "AI 思考中..." 占位行原地替换为答案/错误提示, 避免反复出现/消失。
function updateLogEntry($p, str, color) {
    if (!$p || !$p.length) return
    var c = _ne21LogColorMap[color] || color || '#334155'
    $p.find('.ne21-msg').css('color', c).html(str)
}

function getStr(str, start, end) {
    let res = str.match(new RegExp(`${start}(.*?)${end}`))
    return res ? res[1] : null
}

function getTaskParams() {
    try {
        var _iframeScripts = _d.scripts,
            _p = null;
        for (let i = 0; i < _iframeScripts.length; i++) {
            if (_iframeScripts[i].innerHTML.indexOf('mArg = "";') != -1 && _iframeScripts[i].innerHTML.indexOf('==UserScript==') == -1) {
                _p = getStr(_iframeScripts[i].innerHTML.replace(/\s/g, ""), 'try{mArg=', ';}catch');
                return _p
            }
        }
        return _p
    } catch (e) {
        return null
    }

}

function getCk(name) {
    return document.cookie.match(`[;\\s+]?${name}=([^;]*)`)?.pop();
}


function autoLogin() {
    logger('用户已设置自动登录', 'green')
    if (setting.phone.length <= 0 || setting.password.length <= 0) {
        logger('用户未设置登录信息', 'red')
        return
    }
    setTimeout(() => {
        $('#phone').val(setting.phone)
        $('#pwd').val(setting.password)
        $('#loginBtn').click()
    }, 3000)
}

function toNext() {
    refreshCourseList().then((res) => {
        // 检测当前课时是否还有未完成的页面（兼容多种 DOM 结构）
        // 返回 { activeIndex, total, hasNext, tabs } 或 null
        function detectSubTabPosition() {
            try {
                // 兼容现代版（.prev_ul）、旧版（#prev_tab）、备用版（#prevTabBox）
                var selectors = ['#prev_tab > li', '.prev_ul > li', '#prevTabBox > li'];
                for (var i = 0; i < selectors.length; i++) {
                    var nodes = top.document.querySelectorAll(selectors[i]);
                    if (!nodes || nodes.length === 0) continue;
                    var tabs = Array.prototype.slice.call(nodes);
                    var activeIdx = -1;
                    for (var j = 0; j < tabs.length; j++) {
                        if (tabs[j].classList && tabs[j].classList.contains('active')) {
                            activeIdx = j;
                            break;
                        }
                    }
                    if (activeIdx === -1) continue;
                    return {
                        activeIndex: activeIdx,
                        total: tabs.length,
                        hasNext: activeIdx < tabs.length - 1,
                        tabs: tabs
                    };
                }
                // 兼容风格：span.currents ~ span（当前页指示器后还有兄弟节点表示存在下一页）
                var currents = top.document.querySelector('span.currents');
                if (currents) {
                    var nextSibs = [];
                    var sib = currents.nextElementSibling;
                    while (sib) {
                        if (sib.tagName === 'SPAN') nextSibs.push(sib);
                        sib = sib.nextElementSibling;
                    }
                    if (nextSibs.length > 0) {
                        return { activeIndex: 0, total: nextSibs.length + 1, hasNext: true, tabs: null };
                    }
                }
            } catch (e) { /* ignore */ }
            return null;
        }

        // 点击章节内 “下一页” 按钮（仅在当前课时尚有页面时使用，避免误跳到下一章节）
        function clickNextPageBtn() {
            $('#ne-21log', zerrorGetDocument()).html('')
            var nextBtn = top.document.querySelector('#mainid > .prev_next.next')
            if (nextBtn) { nextBtn.click(); return true }
            return false
        }

        // 点击 “下一章节” 按钮：优先尝试章节内的“下一页/下一节”统一按钮，
        // 找不到时再退回 #prevNextFocusNext（仅用于章节级跳转）
        function clickNextChapterBtn() {
            $('#ne-21log', zerrorGetDocument()).html('')
            var nextBtn = top.document.querySelector('#mainid > .prev_next.next')
            if (nextBtn) { nextBtn.click(); return true }
            var focusBtn = top.document.querySelector('#prevNextFocusNext')
            if (focusBtn) { focusBtn.click(); return true }
            return false
        }

        // 优先级 1：当前课时若仍有未完成的页面，先切换到下一页，避免漏刷
        var sub = detectSubTabPosition()
        if (sub && sub.hasNext) {
            logger('当前课时存在未完成页面（' + (sub.activeIndex + 1) + '/' + sub.total + '），准备切换到下一页', 'blue')
            setTimeout(() => {
                if (!clickNextPageBtn()) {
                    logger('未找到本课时下一页按钮，回退到下一章节跳转', 'orange')
                    clickNextChapterBtn()
                }
            }, 5000)
            return
        }

        if (setting.review || !setting.work) {
            logger('本课时已无未完成页面，准备切换到下一章节', 'blue')
            setTimeout(() => { clickNextChapterBtn() }, 5000)
            return
        }
        let _t = []
        $.each($(res).find('li'), (_, t) => {
            let curid = $(t).find('.posCatalog_select').attr('id'),
                status = $(t).find('.prevHoverTips').text(),
                name = $(t).find('.posCatalog_name').attr('title');
            if (curid.indexOf('cur') != -1) {
                _t.push({ 'curid': curid, 'status': status, 'name': name })
            }
        })

        let _curChaterId = $('#coursetree', window.parent.document).find('.posCatalog_active').attr('id')
        let _curIndex = _t.findIndex((item) => item['curid'] == _curChaterId)
        for (_curIndex; _curIndex < _t.length - 1; _curIndex++) {
            // 当前章节仍标记为待完成，但章节内已无更多页面（hasNext=false 已在前面判定过）
            // 此分支保留作为兜底：万一 detectSubTabPosition 漏检，仍尝试调用一次
            if (_t[_curIndex]['status'].indexOf('待完成') != -1) {
                var subAgain = detectSubTabPosition()
                if (subAgain && subAgain.hasNext) {
                    logger('兜底检测到本课时仍有未完成页面（' + (subAgain.activeIndex + 1) + '/' + subAgain.total + '），切换到下一页', 'blue')
                    setTimeout(() => {
                        if (!clickNextPageBtn()) clickNextChapterBtn()
                    }, 5000)
                    return
                }
            }
            let t = _t[_curIndex + 1]
            if (t['status'].indexOf('待完成') != -1) {
                setTimeout(() => {
                    clickNextChapterBtn()
                    showBox()
                }, 5000)
                return
            } else if (t['status'].indexOf('闯关') != -1) {
                _ne21ManualPause = true
                logger('当前为闯关模式，存在未完成任务点，脚本已暂停运行，请手动完成并点击下一章节', 'red')
                return
            } else if (t['status'].indexOf('开放') != -1) {
                _ne21ManualPause = true
                logger('章节未开放', 'red')
                return
            }
        }
        _ne21ManualPause = true
        logger('此课程处理完毕', 'green')
        return
    })
}

function missonStart() {
    showBox()
    if (_mlist.length <= 0) {
        logger('此页面任务处理完毕，准备跳转页面', 'green')
        return toNext()
    }
    let _type = _mlist[0]['type'],
        _dom = _domList[0],
        _task = _mlist[0];
    if (_type == undefined) {
        _type = _mlist[0]['property']["module"]
    }
    switch (_type) {
        case "video":
            if (_mlist[0]['property']['module'] == 'insertvideo') {
                logger('开始处理视频', 'purple')
                missonVideo(_dom, _task)
                break
            } else if (_mlist[0]['property']['module'] == 'insertaudio') {
                logger('开始处理音频', 'purple')
                missonVideo(_dom, _task)
                break
            } else {
                logger('未知类型任务，请联系作者，跳过', 'red')
                switchMission()
                break
            }
        case "workid":
            logger('开始处理测验', 'purple')
            missonWork(_dom, _task)
            break
        case "document":
            logger('开始处理文档', 'purple')
            missonDoucument(_dom, _task)
            break
        case "read":
            logger('开始处理阅读', 'purple')
            missonRead(_dom, _task)
            break
        case "insertbook":
            logger('开始处理读书', 'purple')
            missonBook(_dom, _task)
            break
        case "live":
            logger('开始处理直播', 'purple')
            missonLive(_dom, _task)
            break
        case "microCourse":
        case "insertmicroCourse":
            logger('开始处理速课', 'purple')
            missonMicroCourse(_dom, _task)
            break
        default: {
            // 无需处理或不算任务点的占位类型：图片、答疑、分享、外链题库等
            let GarbageTasks = ['insertimage', 'insertanswerquestion', 'insertshare', 'insertquestion', 'insertdiscuss', 'insertsubject']
            if (GarbageTasks.indexOf(_type) != -1) {
                logger('发现无需处理任务（' + _type + '），跳过。', 'red')
                switchMission()
            } else {
                logger('暂不支持处理此类型:' + _type + '，跳过。', 'red')
                switchMission()
            }
        }
    }
}

function missonVideo(dom, obj) {
    const { isPassed, otherInfo, property } = obj;
    const { _jobid: jobId, name, objectid: objectId, module } = property;

    // 同一函数处理视频与音频两种任务，按 module 区分日志/开关
    const isAudioTask = module === 'insertaudio';
    const taskLabel = isAudioTask ? '音频' : '视频';

    if (isAudioTask ? !setting.audio : !setting.video) {
        logger(`用户设置不处理${taskLabel}任务，准备开始下一个任务。`, 'red');
        return setTimeout(switchMission, 3000);
    }

    if (!setting.review && isPassed === true) {
        logger(`${taskLabel}：${name} 检测已完成，准备处理下一个任务`, 'green');
        return switchMission();
    }

    // 使用传入的 dom 参数查找相关的 iframe，而不是搜索整个文档
    let target = dom.length > 0 ? dom[0] : null;
    let mediaType = isAudioTask ? 'audio' : 'video'; // 按任务类型预设，循环里再以 DOM 为准

    if (!target) {
        // 上限 40 次（约 2 分钟），防止页面空白/iframe 永不出现时无限递归重试
        const retries = (typeof missonVideo.retries === 'number') ? missonVideo.retries + 1 : 1;
        if (retries >= 40) {
            missonVideo.retries = 0;
            logger(`多次重试仍未找到${taskLabel} iframe（疑似空白页），跳过此任务`, 'red');
            return switchMission();
        }
        missonVideo.retries = retries;
        logger(`未找到${taskLabel} iframe，3 秒后重试（${retries}/40）……`, 'orange');
        return setTimeout(() => missonVideo(dom, obj), 3000);
    }
    missonVideo.retries = 0;

    logger(`处理${taskLabel}：${name}，正在解析`);
    let executed = false;
    let loadAttempts = 0;
    let reloadedOnce = false;

    const intervalId = setInterval(() => {
        // iframe 可能中途重载/替换，每轮重新获取 document，
        // 避免开始时捕获的旧引用在空白页/重载后永久查不到 video 而卡死
        let doc = null;
        try { doc = target.contentDocument || (target.contentWindow && target.contentWindow.document); } catch (_) { /* 跨域或已销毁 */ }
        // 先尝试查找视频，如果没有则尝试查找音频
        let media = doc ? doc.querySelector('video') : null;
        if (!media && doc) {
            media = doc.querySelector('audio');
            mediaType = 'audio';
        }

        if (!media) {
            loadAttempts++;
            if (loadAttempts % 24 === 0) {
                logger(`${name} 仍在等待${taskLabel}加载（${Math.round(loadAttempts * 2.5)}秒）...`, 'orange');
            }
            if (loadAttempts >= 96) { // 约 4 分钟仍未加载出
                if (!reloadedOnce) {
                    reloadedOnce = true;
                    loadAttempts = 48; // 重载后再给约 2 分钟
                    logger(`${name} 长时间未加载出${taskLabel}（疑似空白页），尝试重载任务框架...`, 'red');
                    try { const s = target.src; target.src = s; } catch (_) { /* empty */ }
                } else {
                    clearInterval(intervalId);
                    logger(`${name} 重载后仍未加载出${taskLabel}，跳过此任务`, 'red');
                    switchMission();
                }
            }
            return;
        }

        if (media && !executed) {
            executed = true;
            clearInterval(intervalId);

            // 计算最终倍速：优先用户设置；若超星禁用了倍速菜单则强制 1×
            const userRate = getRate();
            const rateDisabled = mediaType === 'video' && isPlaybackRateDisabled(doc);
            const finalRate = rateDisabled ? 1 : userRate;
            if (rateDisabled && userRate > 1) {
                logger(`${name} 超星禁用了此视频的倍速菜单，已回退至 1×（强行倍速会被清空进度）`, 'orange');
            } else if (userRate > 1) {
                logger(`已开启倍速：${userRate}×（高倍速可能被超星判定异常）`, 'orange');
            }

            logger(`${name} - ${mediaType} 播放成功，开始控制播放（${finalRate}×）`);
            media.pause();
            media.muted = true;
            hookMediaRate(media, finalRate);
            media.play();

            // 防止暂停的通用恢复函数
            const resume = () => {
                if (media.paused) {
                    media.play();
                }
            };

            media.addEventListener('pause', resume);
            if (mediaType === 'video' && media.parentElement) {
                media.parentElement.addEventListener('mouseleave', resume);
            }

            // 临近结尾自动恢复 1×（仅当当前为倍速）—— 避免任务点判定失败
            let rateRestored = finalRate <= 1;
            if (!rateRestored) {
                const onTimeUpdate = () => {
                    if (!rateRestored && isFinite(media.duration) && media.duration - media.currentTime < 10) {
                        rateRestored = true;
                        try { delete media.playbackRate; } catch (_) { /* empty */ }
                        hookMediaRate(media, 1);
                        media.removeEventListener('timeupdate', onTimeUpdate);
                    }
                };
                media.addEventListener('timeupdate', onTimeUpdate);
            }

            media.addEventListener('ended', () => {
                logger(`${name} - ${mediaType} 已播放完成`);
                media.removeEventListener('pause', resume);
                clearInterval(intervalId);
                setTimeout(switchMission, 1000);
            });
        }
    }, 2500);
}

// 强锁 playbackRate：用 Object.defineProperty 阻止超星播放器把倍速改回 1
// 失败则降级为 ratechange 监听守护，仍尽力维持倍速
function hookMediaRate(media, rate) {
    try { media.playbackRate = rate; } catch (_) { /* empty */ }
    try {
        Object.defineProperty(media, 'playbackRate', {
            configurable: true,
            get: function () { return rate; },
            set: function () { /* 阻止外部改写 */ }
        });
    } catch (_) {
        try {
            media.addEventListener('ratechange', function () {
                if (media.playbackRate !== rate) {
                    try { media.playbackRate = rate; } catch (__) { /* empty */ }
                }
            });
        } catch (___) { /* empty */ }
    }
}

// 超星 video.js 播放器若禁用了倍速，倍速菜单会无项 → 视为禁用
function isPlaybackRateDisabled(iframeDocument) {
    try {
        var items = iframeDocument.querySelectorAll('.vjs-playback-rate .vjs-menu-content .vjs-menu-item');
        return items.length === 0;
    } catch (_) {
        return false;
    }
}

function missonBook(dom, obj) {
    if (setting.task) {
        if (obj['jobid'] == undefined) {
            logger("当前只处理任务点任务,跳过", 'red')
            switchMission()
            return
        }
    }
    let jobId = obj['property']['jobid'],
        name = obj['property']['bookname'],
        jtoken = obj['jtoken'],
        knowledgeId = _defaults['knowledgeid'],
        courseId = _defaults['courseid'],
        clazzId = _defaults['clazzId'];
    if (obj['job'] == undefined) {
        logger('读书：' + name + '检测已完成，准备执行下一个任务。', 'green')
        switchMission()
        return
    }
    $.ajax({
        url: _l.protocol + '//' + _l.host + '/ananas/job?jobid=' + jobId + '&knowledgeid=' + knowledgeId + '&courseid=' + courseId + '&clazzid=' + clazzId + '&jtoken=' + jtoken + '&_dc=' + String(Math.round(new Date())),
        method: 'GET',
        success: function (res) {
            if (res.status) {
                logger('读书：' + name + res.msg + ',准备执行下一个任务。', 'green')
            } else {
                logger('读书：' + name + '处理异常,跳过。', 'red')
            }
            switchMission()
            return
        },
    })
}

// 直播（live）任务：
// 1. 拉 /ananas/live/liveinfo 取 duration、timeLongValue、liveStatus
// 2. 触发一次 zhibo.chaoxing.com 的 index 请求完成鉴权
// 3. 循环上报 saveTimePc（每 30 秒一次），直到 playTime 达到剩余时长
// 注意：若 liveStatus==4 && ifReview==1 表示不允许回放，直接跳过
function missonLive(dom, obj) {
    if (!setting.video) {
        logger('用户设置不处理视频/直播任务，准备开始下一个任务。', 'red')
        return setTimeout(switchMission, 3000)
    }
    if (setting.task && obj['jobid'] == undefined) {
        logger('当前只处理任务点任务,跳过', 'red')
        return switchMission()
    }
    if (!setting.review && obj['isPassed'] === true) {
        logger('直播：' + (obj['property'] && obj['property']['title']) + ' 检测已完成，准备处理下一个任务', 'green')
        return switchMission()
    }

    let prop = obj['property'] || {}
    let name = prop['title'] || prop['name'] || '未命名'
    let liveId = prop['liveId']
    let streamName = prop['streamName']
    let vdoid = prop['vdoid']
    let jobId = obj['jobid']
    let courseId = _defaults['courseid']
    let clazzId = _defaults['clazzId']
    let knowledgeId = _defaults['knowledgeid']
    let userId = getCk('_uid') || getCk('UID')
    let liveSetEnc = obj['liveSetEnc'] || ''
    let authEnc = obj['authEnc'] || ''
    let rt = prop['rt'] ? parseFloat(prop['rt']) : 0.9

    if (!liveId || !userId) {
        logger('直播任务缺少必要参数（liveId/userId），跳过：' + name, 'red')
        return switchMission()
    }

    let liveInfoUrl = _l.protocol + '//' + _l.host + '/ananas/live/liveinfo?liveid=' + liveId + '&userid=' + userId + '&clazzid=' + clazzId + '&knowledgeid=' + knowledgeId + '&courseid=' + courseId + '&jobid=' + jobId + '&ut=s'
    logger('开始直播任务：' + name, 'purple')

    $.ajax({
        url: liveInfoUrl,
        method: 'GET',
        dataType: 'text',
        success: function (raw) {
            let info
            try { info = JSON.parse(raw) } catch (_) { info = null }
            if (!info || !info.temp || !info.temp.data) {
                logger('获取直播信息失败，跳过：' + name, 'red')
                return switchMission()
            }
            let data = info.temp.data
            let duration = data['duration'] || 0
            let timeLongValue = (data['timeLongValue'] || 0) * 60
            let liveStatus = data['liveStatus']
            let ifReview = data['ifReview']
            if (liveStatus == 4 && ifReview == 1) {
                logger('直播不允许回放，无法完成：' + name, 'orange')
                return switchMission()
            }
            // 预热 zhibo.chaoxing.com session（鉴权上下文）—跨域请求，交给浏览器处理 cookie
            let indexUrl = _l.protocol + '//zhibo.chaoxing.com/' + liveId + '?courseId=' + courseId + '&classId=' + clazzId + '&knowledgeId=' + knowledgeId + '&jobId=' + jobId + '&userId=' + userId + '&rt=' + rt + '&livesetenc=' + encodeURIComponent(liveSetEnc) + '&isjob=true&watchingInCourse=1&customPara1=' + clazzId + '_' + courseId + '&customPara2=' + encodeURIComponent(authEnc) + '&isNotDrag=1&jobfs=0'
            $.ajax({
                url: indexUrl, method: 'GET', dataType: 'text',
                xhrFields: { withCredentials: true },
                complete: function () {
                    if (rt <= 0.9) duration = duration * (rt + 0.1)
                    if (timeLongValue > duration) {
                        logger('直播时长已达标，无需继续观看：' + name, 'green')
                        return switchMission()
                    }
                    duration -= timeLongValue
                    let playTime = 0, isStart = '0'
                    function reportOnce() {
                        let reportUrl = _l.protocol + '//zhibo.chaoxing.com/saveTimePc?streamName=' + streamName + '&vdoid=' + vdoid + '&userId=' + userId + '&isStart=' + isStart + '&t=' + Date.now() + '&courseId=' + courseId
                        $.ajax({
                            url: reportUrl, method: 'GET', dataType: 'text',
                            xhrFields: { withCredentials: true },
                            success: function (resp) {
                                if (String(resp).indexOf('success') !== -1) {
                                    logger('直播进度上报成功（' + Math.round(playTime) + 's / ' + Math.round(duration) + 's）：' + name)
                                } else {
                                    logger('直播进度上报失败：' + name, 'orange')
                                }
                            },
                            error: function () { logger('直播进度上报网络失败：' + name, 'red') },
                            complete: function () {
                                isStart = '1'
                                if (playTime >= duration) {
                                    logger('直播回放完成：' + name, 'green')
                                    return switchMission()
                                }
                                playTime += 30
                                if (playTime > duration) playTime = duration
                                setTimeout(reportOnce, 30000)
                            }
                        })
                    }
                    reportOnce()
                }
            })
        },
        error: function () {
            logger('获取直播信息网络失败：' + name, 'red')
            switchMission()
        }
    })
}

// 速课（microCourse）任务：对齐九九助手的 /ananas/job/microCourse 接口
function missonMicroCourse(dom, obj) {
    if (setting.task && obj['jobid'] == undefined) {
        logger('当前只处理任务点任务,跳过', 'red')
        return switchMission()
    }
    if (!setting.review && obj['isPassed'] === true) {
        logger('速课：' + (obj['property'] && (obj['property']['title'] || obj['property']['name'])) + ' 检测已完成，准备处理下一个任务', 'green')
        return switchMission()
    }
    let prop = obj['property'] || {}
    let name = prop['title'] || prop['name'] || '未命名'
    let jobId = obj['jobid']
    let jtoken = obj['jtoken'] || ''
    let courseId = _defaults['courseid']
    let clazzId = _defaults['clazzId']
    let knowledgeId = _defaults['knowledgeid']
    let cb = 'jQuery' + Math.floor(Math.random() * 1e15) + '_' + Date.now()
    let url = _l.protocol + '//' + _l.host + '/ananas/job/microCourse?jobid=' + jobId + '&knowledgeid=' + knowledgeId + '&courseid=' + courseId + '&clazzid=' + clazzId + '&jtoken=' + jtoken + '&checkMicroTopic=true&microTopicId=undefined&jsoncallback=' + cb + '&_=' + Date.now()
    logger('开始速课任务：' + name, 'purple')
    $.ajax({
        url: url, method: 'GET', dataType: 'text',
        success: function (raw) {
            // jsonp 包装，但我们只需要判断字符串中是否含"添加考核点成功"
            if (String(raw).indexOf('添加考核点成功') !== -1) {
                logger('速课任务完成：' + name, 'green')
            } else {
                logger('速课任务响应异常：' + name, 'orange')
            }
            switchMission()
        },
        error: function () {
            logger('速课任务网络失败：' + name, 'red')
            switchMission()
        }
    })
}

function missonDoucument(dom, obj) {
    if (setting.task) {
        if (obj['jobid'] == undefined) {
            logger("当前只处理任务点任务,跳过", 'red')
            switchMission()
            return
        }
    }
    let jobId = obj['property']['jobid'],
        name = obj['property']['name'],
        jtoken = obj['jtoken'],
        knowledgeId = _defaults['knowledgeid'],
        courseId = _defaults['courseid'],
        clazzId = _defaults['clazzId'];
    if (obj['job'] == undefined) {
        logger('文档：' + name + '检测已完成，准备执行下一个任务。', 'green')
        switchMission()
        return
    }
    $.ajax({
        url: _l.protocol + '//' + _l.host + '/ananas/job/document?jobid=' + jobId + '&knowledgeid=' + knowledgeId + '&courseid=' + courseId + '&clazzid=' + clazzId + '&jtoken=' + jtoken + '&_dc=' + String(Math.round(new Date())),
        method: 'GET',
        success: function (res) {
            if (res.status) {
                logger('文档：' + name + res.msg + ',准备执行下一个任务。', 'green')
            } else {
                logger('文档：' + name + '处理异常,跳过。', 'red')
            }
            switchMission()
            return
        },
    })

}

function missonRead(dom, obj) {
    if (setting.task) {
        if (obj['jobid'] == undefined) {
            logger("当前只处理任务点任务,跳过", 'red')
            switchMission()
            return
        }
    }
    let jobId = obj['property']['jobid'],
        name = obj['property']['title'],
        jtoken = obj['jtoken'],
        knowledgeId = _defaults['knowledgeid'],
        courseId = _defaults['courseid'],
        clazzId = _defaults['clazzId'];
    if (obj['job'] == undefined) {
        logger('阅读：' + name + ',检测已完成，准备执行下一个任务。', 'green')
        switchMission()
        return
    }
    $.ajax({
        url: _l.protocol + '//' + _l.host + '/ananas/job/readv2?jobid=' + jobId + '&knowledgeid=' + knowledgeId + '&courseid=' + courseId + '&clazzid=' + clazzId + '&jtoken=' + jtoken + '&_dc=' + String(Math.round(new Date())),
        method: 'GET',
        success: function (res) {
            if (res.status) {
                logger('阅读：' + name + res.msg + ',准备执行下一个任务。', 'green')
            } else {
                logger('阅读：' + name + '处理异常,跳过。', 'red')
            }
            switchMission()
            return
        }
    })
}

// 提交后核对：公布答案的详情页是异步渲染的，且可能藏在多层 iframe 里，
// 原来固定等 4 秒只解析一次——加载慢/壳 iframe 停在提交空壳时就会"识别不到题"。
// 改为轮询等题目容器出现（每 2.5 秒一次，最多 ~25 秒）；PC 壳层迟迟无题时
// 主动把壳 iframe 换成 phone 详情页（与"已完成测验核对"同款兜底）。
function pollVerifyThenAdvance(frameEl, docFallback, advance) {
    var attempts = 0, maxAttempts = 8, swapped = false;
    function liveDoc() {
        try {
            // 优先取 iframe 的"当前"文档：提交后页面跳转时旧 doc 引用会失效，frameEl.contentDocument 始终指向最新的
            if (frameEl && frameEl.contentDocument) return $(frameEl.contentDocument);
        } catch (e) {}
        return docFallback || null;
    }
    function tryParse() {
        var doc = liveDoc();
        var hasContent = false;
        try {
            if (doc && doc.length) {
                var $deep = deepenWorkDoc(doc);
                hasContent = $deep.length && ($deep.find('.Py-mian1').length || $deep.find('.TiMu').length);
            }
        } catch (e) {}
        if (!hasContent && !swapped && attempts >= 1 && frameEl) {
            // 壳层迟迟没有题面 → 主动加载 phone 详情页（PC 提交后壳 iframe 不显示详情的兜底）
            var pw = buildPhoneWebFromIframe(frameEl);
            if (pw) {
                logger('🔎 提交后核对：当前页无题面，已改加载答题详情页...', 'blue');
                try { $(frameEl).attr('src', pw); } catch (e) {}
                swapped = true;
            }
        }
        if (hasContent || attempts >= maxAttempts) {
            verifyQuestionBankFromResultPage(liveDoc()).then(function () {
                logger('🔎 核对完成，继续下一任务。', 'green');
                advance();
            });
            return;
        }
        attempts++;
        setTimeout(tryParse, 2500);
    }
    tryParse();
}

// 从一个 doc 引用（提交后可能已失效）尽力拿到其所属 iframe 元素，供轮询取实时文档
function frameElFromDocRef(docNode) {
    try {
        if (docNode && docNode.defaultView && docNode.defaultView.frameElement) return docNode.defaultView.frameElement;
    } catch (e) {}
    return null;
}

function afterSubmitNext($okBtnRef) {
    // 提交成功后的收尾：默认切下一任务；答题核对模式开启时先核对公布答案再继续
    var next = function () {
        _mlist.splice(0, 1);
        _domList.splice(0, 1);
        setTimeout(switchMission, 3000);
    };
    if (!isCheckAnswerEnabled()) { next(); return; }
    logger('🔎 答题核对模式开启：提交后暂停跳转，等待答案公布...', 'blue');
    setTimeout(function () {
        var docFallback = null, frameEl = null;
        try {
            if ($okBtnRef && $okBtnRef[0]) {
                docFallback = $($okBtnRef[0].ownerDocument);
                frameEl = frameElFromDocRef($okBtnRef[0].ownerDocument);
            }
        } catch (e) {}
        pollVerifyThenAdvance(frameEl, docFallback, next);
    }, 4000);
}

function afterSubmitNextFrame($frameRef, index, doms) {
    // PC 版测验提交后的收尾（框架 = iframe 的 document）
    var next = function () {
        _mlist.splice(0, 1);
        _domList.splice(0, 1);
        setTimeout(function () { startDoCyWork(index + 1, doms) }, 3000);
    };
    if (!isCheckAnswerEnabled()) { next(); return; }
    logger('🔎 答题核对模式开启：提交后暂停跳转，等待答案公布...', 'blue');
    setTimeout(function () {
        var docFallback = null, frameEl = null;
        try {
            if ($frameRef && $frameRef[0]) {
                docFallback = $($frameRef[0]);
                frameEl = frameElFromDocRef($frameRef[0]);
            }
        } catch (e) {}
        pollVerifyThenAdvance(frameEl, docFallback, next);
    }, 4000);
}

// 核对模式：针对【已提交】的测验（状态=已完成，答案已公布）也做核对。
// 关键：已完成测验 iframe 初始可能是空模板或汇总横幅，答题详情是异步加载的，
// 所以这里像重做模式一样把 iframe 加载为答题详情页，然后【轮询等题目容器出现】再解析。
// 最多轮询 ~15 秒，仍加载不出才放弃并继续下一任务（绝不卡死自动流程）。
function verifyCompletedQuizThenContinue(index, doms, phoneWeb, workIframe, isPhone) {
    logger('🔎 答题核对模式：检测到已提交测验，加载答题详情页并核对公布答案...', 'blue');
    // 手机版：把已完成测验 iframe 加载为 phoneWeb 详情页（与重做模式同款入口，会显示题目+答案）
    if (isPhone && phoneWeb) {
        try { $(workIframe).attr('src', phoneWeb); } catch (e) {}
    } else if (!isPhone && workIframe) {
        // PC 版：壳 iframe 停留在已提交空壳，需主动换成 phone 详情页再轮询（修复 PC 核对解析不到题目）
        var pw = buildPhoneWebFromIframe(workIframe);
        if (pw) {
            logger('🔎 PC 核对：已构造详情页地址，加载中...', 'blue');
            try { $(workIframe).attr('src', pw); } catch (e) {}
        } else {
            logger('⚠️ PC 核对：无法从 iframe src 提取 workId，跳过详情页加载', 'yellow');
        }
    }
    var attempts = 0, maxAttempts = 6;
    function tryParse() {
        if (!isCheckAnswerEnabled()) {
            _mlist.splice(0, 1); _domList.splice(0, 1);
            var adv0 = function () { if (isPhone) startDoPhoneCyWork(index + 1, doms, phoneWeb); else startDoCyWork(index + 1, doms); };
            setTimeout(adv0, 3000);
            return;
        }
        var doc = null;
        try {
            if (workIframe && workIframe.contents && workIframe.contents().length) doc = $(workIframe.contents());
            else if (workIframe && workIframe.ownerDocument) doc = $(workIframe.ownerDocument);
        } catch (e) { doc = null; }
        var hasContent = false;
        try {
            if (doc && doc.length) {
                var $deep = deepenWorkDoc(doc);
                hasContent = $deep.length && ($deep.find('.Py-mian1').length || $deep.find('.TiMu').length);
            }
        } catch (e) {}
        if (hasContent || attempts >= maxAttempts) {
            verifyQuestionBankFromResultPage(doc).then(function () {
                logger('🔎 核对完成，继续下一任务。', 'green');
                _mlist.splice(0, 1);
                _domList.splice(0, 1);
                var adv = function () {
                    if (isPhone) startDoPhoneCyWork(index + 1, doms, phoneWeb);
                    else startDoCyWork(index + 1, doms);
                };
                setTimeout(adv, 3000);
            });
            return;
        }
        attempts++;
        setTimeout(tryParse, 2500);
    }
    setTimeout(tryParse, 2000);
}

function missonWork(dom, obj) {
    if (!setting.work) {
        logger('用户设置不自动处理测验，准备处理下一个任务', 'green')
        switchMission()
        return
    }
    let isDo;
    if (setting.task) {
        logger("当前只处理任务点任务", 'red')
        if (obj['jobid'] == undefined ? false : true) {
            isDo = true
        } else {
            isDo = false
        }
    } else {
        logger("当前默认处理所有任务（包括非任务点任务）", 'red')
        isDo = true
    }
    if (isDo) {
        if (obj['jobid'] !== undefined) {
            var phoneWeb = _l.protocol + '//' + _l.host + '/work/phone/work?workId=' + obj['jobid'].replace('work-', '') + '&courseId=' + _defaults['courseid'] + '&clazzId=' + _defaults['clazzId'] + '&knowledgeId=' + _defaults['knowledgeid'] + '&jobId=' + obj['jobid'] + '&enc=' + obj['enc']
            // setTimeout(() => { startDoCyWork(0, dom) }, 3000)
            setTimeout(() => { startDoPhoneCyWork(0, dom, phoneWeb) }, 3000)
        } else {
            setTimeout(() => { startDoCyWork(0, dom) }, 3000)
        }
        // } else if (!GM_getValue('cando')) {
        //     logger('存在未完成任务点，脚本已暂停执行，请手动处理后刷新网页。', 'red')
        //     return
    } else {
        logger('用户设置只处理属于任务点的任务，准备处理下一个任务', 'green')
        switchMission()
        return
    }
}

function doPhoneWork($dom) {
    let $cy = $dom.find('.Wrappadding form')
    $subBtn = $cy.find('.zquestions .zsubmit .btn-ok-bottom')
    $okBtn = $dom.find('#okBtn')
    $saveBtn = $cy.find('.zquestions .zsubmit .btn-save')
    let TimuList = $cy.find('.zquestions .Py-mian1')
    startDoPhoneTimu(0, TimuList)
}

function startDoPhoneTimu(index, TimuList) {
    if (index == TimuList.length) {
        if (gget('GPTJsSetting.sub') === 'true') {
            logger('测验处理完成，准备自动提交。', 'green')
            setTimeout(() => {
                $subBtn.click()
                setTimeout(() => {
                    $okBtn.click()
                    logger('提交成功，准备切换下一个任务。', 'green')
                    afterSubmitNext($okBtn)
                }, 3000)
            }, 5000)
        } else if (gget('GPTJsSetting.force') === 'true') {
            logger('测验处理完成，存在无答案题目,由于用户设置了强制提交，准备自动提交。', 'red')
            setTimeout(() => {
                $subBtn.click()
                setTimeout(() => {
                    $okBtn.click()
                    logger('提交成功，准备切换下一个任务。', 'green')
                    afterSubmitNext($okBtn)
                }, 3000)
            }, 5000)
        } else {
            logger('测验处理完成，存在无答案题目或用户设置不自动提交，自动保存！', 'green')
            setTimeout(() => {
                $saveBtn.click()
                setTimeout(() => {
                    logger('保存成功，准备切换下一个任务。', 'green')
                    _mlist.splice(0, 1)
                    _domList.splice(0, 1)
                    setTimeout(() => { switchMission() }, 3000)
                }, 3000)
            }, 5000)
        }
        return
    }
    // 获取当前题目所属的window对象 (可能是iframe)
    let contextWindow = TimuList[index] ? (TimuList[index].ownerDocument.defaultView || unsafeWindow) : unsafeWindow;
    let questionFull = $(TimuList[index]).find('.Py-m1-title').html()
    let _question = tidyQuestion(questionFull).replace(/.*?\[.*?题\]\s*\n\s*/, '').trim()
    let typeName = questionFull.match(/.*?\[(.*?)]|$/)[1];
    let _type = ({
        单选题: 0, 单项选择题: 0, 单选: 0, 选择题: 0,
        多选题: 1, 多项选择题: 1, 多选: 1,
        填空题: 2, 填空: 2,
        判断题: 3, 是非题: 3, 判断: 3,
        简答题: 4, 简答: 4, 问答题: 4, 名词解释: 4, 论述题: 4, 论述: 4,
        计算题: 4, 计算: 4, 分录题: 4, 资料题: 4, 作图题: 4, 其他: 4, 其它: 4, 阅读理解: 4, 阅读: 4, 阅读题: 4, 理解题: 4, 完形填空: 4, 完形: 4, 综合题: 4,
        写作题: 5,
        翻译题: 6
    })[typeName]
    let _a = []
    let _answerTmpArr
    var check_answer_flag = 0;

    // 如果题型不在预设类型中，根据DOM结构自动识别题型
    if (_type === undefined) {
        logger('未知题型: ' + typeName + '，尝试自动识别', 'blue');

        // 检查选项列表特征
        let singleChoiceList = $(TimuList[index]).find('.answerList.singleChoice li');
        let multiChoiceList = $(TimuList[index]).find('.answerList.multiChoice li');

        if (singleChoiceList && singleChoiceList.length > 0) {
            _type = 0; // 单选题
            logger('自动识别为单选题', 'green');
        } else if (multiChoiceList && multiChoiceList.length > 0) {
            _type = 1; // 多选题
            logger('自动识别为多选题', 'green');
        } else {
            // 检查是否为填空题
            let tkList = $(TimuList[index]).find('.blankList2 input');
            if (tkList && tkList.length > 0) {
                _type = 2; // 填空题
                logger('自动识别为填空题', 'green');
            } else {
                // 判断题等其他情况
                let panduanList = $(TimuList[index]).find('.answerList.panduan li');
                if (panduanList && panduanList.length > 0) {
                    _type = 3; // 判断题
                    logger('自动识别为判断题', 'green');
                } else {
                    // 检查是否为简答题或材料题
                    let textareaList = $(TimuList[index]).find('textarea');
                    let editorList = $(TimuList[index]).find('.edui-editor');

                    if ((textareaList && textareaList.length > 0) || (editorList && editorList.length > 0)) {
                        _type = 4; // 简答题
                        logger('自动识别为简答题或材料题', 'green');
                    }
                }
            }
        }
    }

    _currentQuestionMeta = { index: index, total: TimuList.length, typeName: typeName }
    switch (_type) {
        case 0: {
            //遍历选项列表
            _answerTmpArr = $(TimuList[index]).find('.answerList.singleChoice li')
            let mergedAnswers = [];
            _answerTmpArr.each(function () {
                var answerText = $(this).text().replace(/[ABCD]/g, '').trim();
                mergedAnswers.push(answerText);
            });
            mergedAnswers = mergedAnswers.join("|");

            _question = buildPrompt({ type: '单选题', question: _question, options: mergedAnswers.split('|') })
            //判断题目是否已作答
            for (let i = 0; i < _answerTmpArr.length; i++) {
                if ($(_answerTmpArr[i]).attr('aria-label')) {
                    if (!isRedoMode()) {
                        logger(index + 1 + '此题已作答，准备切换下一题', 'green')
                        check_answer_flag = 1;
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, 30)
                    } else {
                        logger(index + 1 + '此题已作答，重做模式下重新作答', 'blue')
                        // 重做模式：先取消已选选项
                        $(_answerTmpArr[i]).click()
                    }
                    break
                }
            }
            if (check_answer_flag == 0) {
                getAnswer(_type, _question).then((agrs) => {
                    _answerTmpArr = $(TimuList[index]).find('.answerList.singleChoice li')
                    $.each(_answerTmpArr, (i, t) => {
                        _a.push(tidyStr($(t).html()).replace(/^[A-Z]\s*\n\s*/, '').trim())
                    })
                    let _i = _a.findIndex((item) => item == agrs)
                    if (_i == -1) {
                        // 精确匹配失败，尝试相似度匹配
                        _i = findBestFuzzyMatch(_a, agrs)
                    }
                    if (_i == -1) {
                        logger('AI未能完美匹配正确答案，请尝试更换更高级模型或手动选择，跳过此题', 'red')
                        // setting.sub = 0
                        gset('GPTJsSetting.sub', false)
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    } else {
                        $(_answerTmpArr[_i]).click()
                        logger('自动答题成功，准备切换下一题', 'green')
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    }
                }).catch((agrs) => {
                    if (agrs['c'] == 0) {
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    }
                })
            }
        }
            break
        case 1: {
            //遍历选项列表
            _answerTmpArr = $(TimuList[index]).find('.answerList.multiChoice li')
            let mergedAnswers = [];
            _answerTmpArr.each(function () {
                var answerText = $(this).text().replace(/[ABCD]/g, '').trim();
                mergedAnswers.push(answerText);
            });
            mergedAnswers = mergedAnswers.join("|");
            _question = buildPrompt({ type: '多选题', question: _question, options: mergedAnswers.split('|'), answer_format: "用'|'分割多个答案" })
            //判断题目是否已作答
            for (let i = 0; i < _answerTmpArr.length; i++) {
                if ($(_answerTmpArr[i]).attr('aria-label')) {
                    if (!isRedoMode()) {
                        logger(index + 1 + '此题已作答，准备切换下一题', 'green')
                        check_answer_flag = 1;
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, 30)
                    } else {
                        logger(index + 1 + '此题已作答，重做模式下重新作答', 'blue')
                        // 重做模式：先取消已选选项
                        $(_answerTmpArr[i]).click()
                    }
                    break
                }
            }
            if (check_answer_flag == 0) {
                getAnswer(_type, _question).then((agrs) => {
                    if (agrs == '暂无答案') {
                        logger('AI未能完美匹配正确答案，请尝试更换更高级模型或手动选择，跳过此题', 'red')
                        // setting.sub = 0
                        gset('GPTJsSetting.sub', false)
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    } else {
                        _answerTmpArr = $(TimuList[index]).find('.answerList.multiChoice li')
                        let _multiOptions = []
                        $.each(_answerTmpArr, (i, t) => {
                            _multiOptions.push(tidyStr($(t).html()).replace(/^[A-Z]\s*\n\s*/, '').trim())
                        })
                        let _matchedAny = false
                        $.each(_answerTmpArr, (i, t) => {
                            if (agrs.indexOf(_multiOptions[i]) != -1) {
                                _matchedAny = true
                                // 累加延时逐项点击，避免多项并发点击被超星前端合并吞掉
                                setTimeout(() => { $(_answerTmpArr[i]).click() }, 200 * (i + 1))
                            }
                        })
                        // 如果精确匹配没有命中任何选项，尝试模糊匹配
                        if (!_matchedAny) {
                            let fuzzyIndices = findFuzzyMatchMultiple(_multiOptions, agrs)
                            for (var fi = 0; fi < fuzzyIndices.length; fi++) {
                                (function (idx, delay) {
                                    setTimeout(function () { $(_answerTmpArr[idx]).click() }, delay)
                                })(fuzzyIndices[fi], 200 * (fi + 1))
                            }
                        }
                        let check = 0
                        // 终检延时随选项数动态延长，防止网络卡顿时误判"未能正确选择答案"
                        setTimeout(() => {
                            $.each(_answerTmpArr, (i, t) => {
                                if (($(_answerTmpArr[i]).attr('class') || '').indexOf('cur') != -1) {
                                    check = 1
                                }
                            })
                            if (check) {
                                logger('自动答题成功，准备切换下一题', 'green')
                            } else {
                                logger('未能正确选择答案，请手动选择，跳过此题', 'red')
                                // setting.sub = 0
                                gset('GPTJsSetting.sub', false)
                            }
                            setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                        }, 200 * _answerTmpArr.length + 1000)
                    }
                }).catch((agrs) => {
                    if (agrs['c'] == 0) {
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    }
                })
            }
        }
            break
        case 2: {
            // 填空题处理 - 使用全局editors数组 (ExtJS)
            let tkList = $(TimuList[index]).find('.blankList2 input')
            // 使用属性选择器匹配包含editorIndex的元素
            let tkEditorBlocks = $(TimuList[index]).find('[data-editorindex]')

            // 检查是否使用UEditor编辑器（手机页面）
            if (tkEditorBlocks && tkEditorBlocks.length > 0) {
                let firstTextarea = $(TimuList[index]).find('textarea[name^="answer"]')
                if (firstTextarea.length > 0 && $(firstTextarea[0]).val() && $(firstTextarea[0]).val().trim() !== '' && !isRedoMode()) {
                    logger("此题已作答,跳过", "green");
                    setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, 30);
                    break
                }

                _question = buildPrompt({ type: '填空题', question: _question, answer_format: "多个填空用'|'分隔" })
                getAnswer(_type, _question).then((agrs) => {
                    if (agrs == '暂无答案') {
                        logger('AI未能完美匹配正确答案，请尝试更换更高级模型或手动选择，跳过此题', 'red')
                        gset('GPTJsSetting.sub', false)
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                        return
                    }
                    let answers = agrs.split('|')
                    let editorBlocks = $(TimuList[index]).find('[data-editorindex]')

                    $.each(editorBlocks, (i, block) => {
                        let editorIndex = $(block).attr('data-editorindex')
                        let itemId = $(block).attr('data-itemid')
                        let answerContent = answers[i] || answers[0] || agrs

                        setTimeout(() => {
                            try {
                                let ueditor = null

                                // 1. 尝试通过 contextWindow.editors 获取
                                if (contextWindow.editors && contextWindow.editors[editorIndex]) {
                                    ueditor = contextWindow.editors[editorIndex].ueditor
                                }

                                // 2. 尝试通过 contextWindow.UE.instants 获取
                                if (!ueditor && contextWindow.UE && contextWindow.UE.instants) {
                                    let instantKey = 'ueditorInstant' + editorIndex
                                    ueditor = contextWindow.UE.instants[instantKey]
                                }

                                // 3. 尝试通过标准ID获取 (ananas-editor-answer + itemId)
                                if (!ueditor && itemId && contextWindow.UE && contextWindow.UE.getEditor) {
                                    ueditor = contextWindow.UE.getEditor('ananas-editor-answer' + itemId)
                                }

                                if (ueditor) {
                                    ueditor.setContent(answerContent);
                                    ueSync(ueditor)
                                    logger(`填空题第${i + 1}空已填入 (Index: ${editorIndex})`, 'green')
                                } else {
                                    logger(`填空题第${i + 1}空未找到编辑器实例 (Index: ${editorIndex}, ItemId: ${itemId})`, 'yellow')
                                }

                                // 始终尝试更新隐藏的textarea作为兜底
                                if (itemId) {
                                    let textarea = $('#answer' + itemId)
                                    if (textarea.length > 0) {
                                        textarea.val(answerContent)
                                        try {
                                            if (textarea[0].value === answerContent) {
                                                textarea[0].dispatchEvent(new Event('change'))
                                                textarea[0].dispatchEvent(new Event('input'))
                                            }
                                        } catch (e) { /* empty */ }
                                    }
                                }
                            } catch (e) {
                                logger('填空题填入详情失败：' + e.message, 'red')
                            }
                        }, 500 * (i + 1))
                    })

                    setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time + 300 * editorBlocks.length)
                }).catch((agrs) => {
                    if (agrs['c'] == 0) {
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    }
                })
            } else if (tkList && tkList.length > 0) {
                // 普通input模式（旧版页面）
                if ($(tkList[0]).val() && $(tkList[0]).val().trim() !== '' && !isRedoMode()) {
                    logger("此题已作答,跳过", "green");
                    setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, 30);
                    break
                }
                getAnswer(_type, _question).then((agrs) => {
                    if (agrs == '暂无答案') {
                        logger('AI未能完美匹配正确答案，请尝试更换更高级模型或手动选择，跳过此题', 'red')
                        gset('GPTJsSetting.sub', false)
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                        return
                    }
                    let answers = agrs.split('|')
                    let inputList = $(TimuList[index]).find('.blankList2 input')
                    $.each(inputList, (i, t) => {
                        setTimeout(() => {
                            $(t).val(answers[i] || answers[0] || agrs)
                            // 触发input事件以确保框架能够检测到值的变化
                            $(t).trigger('input').trigger('change')
                        }, 200)
                    })
                    setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                }).catch((agrs) => {
                    if (agrs['c'] == 0) {
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    }
                })
            } else {
                logger('未找到填空题输入区域，跳过此题', 'red')
                gset('GPTJsSetting.sub', false)
                setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
            }
            break
        }
        case 3: {
            _answerTmpArr = $(TimuList[index]).find('.answerList.panduan li')
            $.each(_answerTmpArr, (i, t) => {
                _a.push($(t).text().trim())
            })
            //判断题目是否已作答
            for (let i = 0; i < _answerTmpArr.length; i++) {
                if ($(_answerTmpArr[i]).attr('aria-label')) {
                    if (!isRedoMode()) {
                        logger(index + 1 + '此题已作答，准备切换下一题', 'green')
                        check_answer_flag = 1;
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, 30)
                    } else {
                        logger(index + 1 + '此题已作答，重做模式下重新作答', 'blue')
                        // 重做模式：先取消已选选项
                        $(_answerTmpArr[i]).click()
                    }
                    break
                }
            }
            if (check_answer_flag == 0) {
                _question = buildPrompt({ type: '判断题', question: _question, answer_format: "只回答正确或错误" })
                getAnswer(_type, _question).then((agrs) => {
                    let judgeResult = parseJudgeAnswer(agrs)
                    if (judgeResult === null) {
                        logger('答案匹配出错，准备切换下一题', 'red')
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                        return
                    }
                    let _i = findJudgeOptionIndex(_a, judgeResult === 'true')
                    if (_i === -1) {
                        logger('未匹配到正确选项，跳过', 'red')
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                        return
                    }
                    setTimeout(() => {
                        $(_answerTmpArr[_i]).click()
                        logger('自动答题成功，准备切换下一题', 'green')
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    }, 300)
                }).catch((agrs) => {
                    if (agrs['c'] == 0) {
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    }
                })
            }
            break
        }
        case 4: { // 简答题或材料题
            _question = buildPrompt({ type: '简答题或材料题', question: _question })

            // 查找可能的编辑器区域（通过data-editorindex）
            let jdEditorBlocks = $(TimuList[index]).find('[data-editorindex]')
            let jdTextareas = $(TimuList[index]).find('textarea[name^="answer"]')

            // 检查是否已作答
            let jdIsAnswered = false

            // 优先处理UEditor编辑器（手机页面）
            if (jdEditorBlocks && jdEditorBlocks.length > 0) {
                if (jdTextareas.length > 0 && $(jdTextareas[0]).val() && $(jdTextareas[0]).val().trim() !== '' && !isRedoMode()) {
                    logger(index + 1 + '简答题已作答，准备切换下一题', 'green')
                    setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, 30)
                    break
                }

                getAnswer(_type, _question).then((agrs) => {
                    if (agrs == '暂无答案') {
                        logger('AI无法匹配答案，请手动完成', 'red')
                        gset('GPTJsSetting.sub', false)
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                        return
                    }

                    // 获取第一个编辑器（简答题通常只有一个）
                    let firstBlock = jdEditorBlocks.first()
                    if (firstBlock.length > 0) {
                        let editorIndex = firstBlock.attr('data-editorindex')
                        let itemId = firstBlock.attr('data-itemid')
                        // 如果container上没有itemid，尝试从子元素或关联的textarea找
                        if (!itemId && jdTextareas.length > 0) {
                            let tid = $(jdTextareas[0]).attr('id')
                            if (tid) itemId = tid.replace('answer', '')
                        }

                        setTimeout(() => {
                            try {
                                let ueditor = null

                                // 1. 尝试通过 contextWindow.editors 获取
                                if (contextWindow.editors && contextWindow.editors[editorIndex]) {
                                    ueditor = contextWindow.editors[editorIndex].ueditor
                                }

                                // 2. 尝试通过 contextWindow.UE.instants 获取
                                if (!ueditor && contextWindow.UE && contextWindow.UE.instants) {
                                    let instantKey = 'ueditorInstant' + editorIndex
                                    ueditor = contextWindow.UE.instants[instantKey]
                                }

                                // 3. 尝试通过标准ID获取 (ananas-editor-answer + itemId)
                                if (!ueditor && itemId && contextWindow.UE && contextWindow.UE.getEditor) {
                                    ueditor = contextWindow.UE.getEditor('ananas-editor-answer' + itemId)
                                }

                                if (ueditor) {
                                    ueditor.setContent(agrs);
                                    ueSync(ueditor)
                                    logger(`简答题已填入 (Index: ${editorIndex})`, 'green')
                                } else {
                                    logger(`简答题未找到编辑器实例 (Index: ${editorIndex}, ItemId: ${itemId})`, 'yellow')
                                }

                                // 兜底：更新隐藏textarea
                                if (jdTextareas.length > 0) {
                                    let ta = $(jdTextareas[0])
                                    ta.val(agrs)
                                    // 触发change/input事件
                                    try {
                                        ta[0].dispatchEvent(new Event('change'))
                                        ta[0].dispatchEvent(new Event('input'))
                                    } catch (e) { /* empty */ }
                                }
                            } catch (e) {
                                logger('简答题填入失败：' + e.message, 'red')
                                // 尝试直接设置textarea
                                if (jdTextareas.length > 0) {
                                    $(jdTextareas[0]).val(agrs)
                                    logger('简答题通过textarea填入答案', 'blue')
                                }
                            }
                        }, 500)
                    } else {
                        // Fallback direct textarea
                        if (jdTextareas.length > 0) {
                            $(jdTextareas[0]).val(agrs)
                            logger('简答题通过textarea填入答案', 'blue')
                        }
                    }

                    setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                }).catch((agrs) => {
                    if (agrs['c'] == 0) {
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    }
                })
            }
            // 如果没有编辑器，但有textarea，直接使用textarea
            else if (jdTextareas && jdTextareas.length > 0) {
                // 检查是否已作答
                if ($(jdTextareas[0]).val() && $(jdTextareas[0]).val().trim() !== '' && !isRedoMode()) {
                    logger(index + 1 + '简答题已作答，准备切换下一题', 'green')
                    jdIsAnswered = true
                    setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, 30)
                } else {
                    getAnswer(_type, _question).then((agrs) => {
                        if (agrs == '暂无答案') {
                            logger('AI无法匹配答案，请手动完成', 'red')
                            gset('GPTJsSetting.sub', false)
                        } else {
                            $(jdTextareas[0]).val(agrs)
                            $(jdTextareas[0]).trigger('input').trigger('change')
                            logger('简答题自动答题成功，准备切换下一题', 'green')
                        }
                        setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                    }).catch((agrs) => {
                        if (agrs && agrs['c'] == 0) {
                            setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                        }
                    })
                }
            }
            // 如果以上方法都失败
            else {
                logger('无法找到简答题输入区域，请手动完成', 'red')
                gset('GPTJsSetting.sub', false)
                setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
            }
            break
        }
        case 5: {
            getAnswer(_type, _question).then((agrs) => {
                // setting.sub = 0
                gset('GPTJsSetting.sub', false)
                logger('此类型题目无法区分单/多选，请手动选择答案', 'red')
                setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
            }).catch((agrs) => {
                if (agrs['c'] == 0) {
                    setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
                }
            })
            break
        }
        default:
            logger('暂不支持处理此类型题目：' + questionFull.match(/.*?\[(.*?)]|$/)[1] + '，跳过！请手动作答。', 'red')
            // setting.sub = 0
            gset('GPTJsSetting.sub', false)
            setTimeout(() => { startDoPhoneTimu(index + 1, TimuList) }, setting.time)
            break
    }
}

// 轮询方式查找iframe内的元素
// 解决getElement使用MutationObserver在iframe文档替换时失效导致脚本卡死的问题
// 第四个参数 maxAttempts：最大轮询次数，超时返回 null（上层 if(!el) 会触发自身重试），避免永久卡死
function pollForElement(iframeDom, selector, interval, maxAttempts) {
    interval = interval || 2000;
    maxAttempts = (typeof maxAttempts === 'number' && maxAttempts > 0) ? maxAttempts : 60; // 默认 60 次 ≈ 2 分钟
    return new Promise(function (resolve) {
        var attempts = 0;
        var check = function () {
            try {
                var doc = $(iframeDom).contents()[0];
                if (doc) {
                    var el = doc.querySelector(selector);
                    if (el) return resolve(el);
                }
            } catch (e) { /* iframe未就绪或跨域 */ }
            attempts++;
            if (attempts >= maxAttempts) {
                logger('框架等待超时（' + Math.round(attempts * interval / 1000) + 's），上层将重试或跳过', 'red');
                return resolve(null);
            }
            if (attempts % 15 === 0) {
                logger('框架仍在加载中，已等待' + (attempts * interval / 1000) + '秒...请耐心等待', 'orange');
            }
            setTimeout(check, interval);
        };
        check();
    });
}

// 后台标签页防休眠：用 Web Audio 静音振荡器维持音频上下文，缓解浏览器对隐藏标签页的节流。
// 已经被多个网课助手实践证明对超星视频任务在后台时进度回退/刷新不出问题有效。
// 浏览器策略要求自动播放需用户手势；首次失败时会挂监听到 click/keydown 上再试一次。
var _ne21AntiSleepStarted = false;
function setupAntiSleep() {
    if (_ne21AntiSleepStarted) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    function tryStart() {
        if (_ne21AntiSleepStarted) return;
        try {
            var ac = new AC();
            var osc = ac.createOscillator();
            var gain = ac.createGain();
            gain.gain.value = 0; // 完全静音
            osc.connect(gain);
            gain.connect(ac.destination);
            osc.start();
            _ne21AntiSleepStarted = true;
            // visibilitychange 后某些浏览器会 suspend AudioContext，主动恢复
            document.addEventListener('visibilitychange', function () {
                try { if (ac.state === 'suspended') ac.resume(); } catch (_) { /* empty */ }
            });
        } catch (_) { /* ignore */ }
    }
    tryStart();
    if (!_ne21AntiSleepStarted) {
        var onUserGesture = function () {
            tryStart();
            if (_ne21AntiSleepStarted) {
                document.removeEventListener('click', onUserGesture, true);
                document.removeEventListener('keydown', onUserGesture, true);
                document.removeEventListener('touchstart', onUserGesture, true);
            }
        };
        document.addEventListener('click', onUserGesture, true);
        document.addEventListener('keydown', onUserGesture, true);
        document.addEventListener('touchstart', onUserGesture, true);
    }
}

// 周期性自动刷新页面，防止脚本因不可恢复的 iframe 卡死/超星接口响应异常而死循环
// 默认关闭，需用户在 GM 存储写入 GPTJsSetting.autoRefresh=true 启用
// 默认 30 分钟，可通过 GPTJsSetting.autoRefreshMinutes 改写（最小 5 分钟）
function setupAutoRefresh() {
    var stored = gget('GPTJsSetting.autoRefresh');
    var enabled = stored !== null ? (stored === 'true') : false;
    if (!enabled) return;
    var minutes = parseInt(gget('GPTJsSetting.autoRefreshMinutes'), 10);
    if (!isFinite(minutes) || minutes < 5) minutes = 30;
    setTimeout(function () {
        logger('已达到自动刷新时间（' + minutes + '分钟），3 秒后刷新页面...', 'orange');
        setTimeout(function () { try { window.location.reload(); } catch (_) { /* empty */ } }, 3000);
    }, minutes * 60 * 1000);
}

/* ---------------------------------------------------
   卡死看门狗（v3.4.2）：解决页面/iframe 空白时脚本永久卡住的问题
   每 30 秒巡检一次，两类症状触发自动刷新整页自愈：
   1. 本 frame 页面空白（body 无任何子节点）持续超过 2 分钟；
   2. 当前任务是视频/音频，但全站所有可访问 frame 内长时间
      没有任何正在播放的媒体（疑似空白页/播放器加载失败）。
   排除项：闯关模式、章节未开放、课程完毕等需人工介入的暂停点
   会置 _ne21ManualPause，看门狗不介入，避免无限刷新循环。
   默认启用。GM 键：
     GPTJsSetting.stuckWatchdog=false        关闭看门狗
     GPTJsSetting.stuckWatchdogMinutes=N     无播放心跳阈值（分钟，最小 3，默认 8）
   --------------------------------------------------- */
var _ne21ManualPause = false; // 需人工介入/脚本已停止时置 true，看门狗让路

// getAnswer 401/403 属全局不可逆错误（Key 错误/欠费），
// 必须停止整套答题流程，禁止"盲目跳题交白卷"式继续
function isFatalAnswerError(agrs) {
    return agrs && agrs['c'] != null && (agrs['c'] == 401 || agrs['c'] == 403);
}

function haltOnFatalAnswerError(agrs) {
    if (!isFatalAnswerError(agrs)) return false;
    logger(agrs['c'] == 401 ? 'AI API Key 鉴权失败(401)' : 'AI 余额不足或无权限(403)', 'red');
    _ne21ManualPause = true;
    logger('脚本已暂停，请检查 API Key / 余额后刷新页面继续', 'red');
    return true;
}

function _ne21AnyPlayingMedia() {
    var docs = [document];
    try { if (window.top && window.top.document) docs.push(window.top.document); } catch (_) { /* 跨域 */ }
    try {
        var frames = document.querySelectorAll('iframe');
        for (var i = 0; i < frames.length; i++) {
            try {
                var d = frames[i].contentDocument;
                if (d) docs.push(d);
            } catch (_) { /* 跨域 */ }
        }
    } catch (_) { /* empty */ }
    for (var j = 0; j < docs.length; j++) {
        try {
            var medias = docs[j].querySelectorAll('video, audio');
            for (var k = 0; k < medias.length; k++) {
                if (!medias[k].paused && medias[k].currentTime > 0) return true;
            }
        } catch (_) { /* empty */ }
    }
    return false;
}

function setupStuckWatchdog() {
    var enabledRaw = gget('GPTJsSetting.stuckWatchdog');
    var enabled = enabledRaw !== null ? (enabledRaw === 'true') : true; // 默认启用
    if (!enabled) return;
    var minutes = parseFloat(gget('GPTJsSetting.stuckWatchdogMinutes'));
    if (!isFinite(minutes) || minutes < 3) minutes = 8;
    var mediaStallMs = minutes * 60 * 1000;
    var blankStallMs = 2 * 60 * 1000;
    var mediaStallSince = 0;
    var blankSince = 0;
    setInterval(function () {
        var now = Date.now();
        // 症状 1：页面空白（body 无子节点，连脚本浮窗都没挂上）
        try {
            if (!document.body || document.body.childElementCount === 0) {
                if (!blankSince) blankSince = now;
                else if (now - blankSince >= blankStallMs) {
                    console.log('[cx-study-assistant] 检测到页面空白超过 2 分钟，自动刷新自愈');
                    try { top.location.reload(); } catch (_) { window.location.reload(); }
                    return;
                }
            } else {
                blankSince = 0;
            }
        } catch (_) { /* empty */ }
        // 症状 2：视频/音频任务长时间无任何播放进度
        try {
            var task = (_mlist && _mlist.length > 0) ? _mlist[0] : null;
            var module = (task && task['property']) ? task['property']['module'] : null;
            if (task && !_ne21ManualPause && (module === 'insertvideo' || module === 'insertaudio')) {
                if (_ne21AnyPlayingMedia()) {
                    mediaStallSince = 0;
                } else {
                    if (!mediaStallSince) {
                        mediaStallSince = now;
                    } else if (now - mediaStallSince >= mediaStallMs) {
                        logger('看门狗：视频/音频任务超 ' + minutes + ' 分钟无任何播放进度（疑似空白页卡死），3 秒后自动刷新页面...', 'red');
                        setTimeout(function () {
                            try { top.location.reload(); } catch (_) { window.location.reload(); }
                        }, 3000);
                        return;
                    } else if (now - mediaStallSince >= 120000) {
                        logger('看门狗：' + Math.round((now - mediaStallSince) / 1000) + ' 秒未检测到播放进度，若持续超 ' + minutes + ' 分钟将自动刷新', 'orange');
                    }
                }
            } else {
                mediaStallSince = 0;
            }
        } catch (_) { /* empty */ }
    }, 30 * 1000);
}

function startDoPhoneCyWork(index, doms, phoneWeb) {
    if (index == doms.length) {
        logger('此页面全部测验已处理完毕！准备进行下一项任务')
        setTimeout(missonStart, 5000)
        return
    }
    logger('等待测验框架加载...', 'purple')
    pollForElement(doms[index], 'iframe').then(element => {
        let workIframe = element
        if (!workIframe) {
            setTimeout(() => { startDoPhoneCyWork(index, doms, phoneWeb) }, 5000)
            return
        }
        let workStatus = $(workIframe).contents().find('.newTestCon .newTestTitle .testTit_status').text().trim()
        if (!workStatus) {
            _domList.splice(0, 1)
            setTimeout(missonStart, 2000)
            return
        }
        if (isRedoMode() && workStatus.indexOf("已完成") != -1) {
            logger('测验：' + (index + 1) + ',重做模式下重新处理已完成测验', 'blue')
            $(workIframe).attr('src', phoneWeb)
            getElement($(doms[index]).contents()[0], 'iframe[src="' + phoneWeb + '"]').then((element) => {
                setTimeout(() => { doPhoneWork($(element).contents()) }, 3000)
            })
        } else if (isCheckAnswerEnabled() && workStatus.indexOf("已完成") != -1) {
            verifyCompletedQuizThenContinue(index, doms, phoneWeb, workIframe, true)
        } else if (workStatus.indexOf("待做") != -1 || workStatus.indexOf("待完成") != -1 || workStatus.indexOf("重做") != -1 || workStatus.indexOf("未达到") != -1) {
            var isRedoStatus = workStatus.indexOf("重做") != -1 || workStatus.indexOf("未达到") != -1
            logger('测验：' + (index + 1) + (isRedoStatus ? ',未达到及格线,准备重做...' : ',准备处理此测验...'), 'purple')
            $(workIframe).attr('src', phoneWeb)
            getElement($(doms[index]).contents()[0], 'iframe[src="' + phoneWeb + '"]').then((element) => {
                setTimeout(() => { doPhoneWork($(element).contents()) }, 3000)
            })
        } else if (workStatus.indexOf('待批阅') != -1) {
            _mlist.splice(0, 1)
            _domList.splice(0, 1)
            logger('测验：' + (index + 1) + ',测验待批阅,跳过', 'red')
            setTimeout(() => { startDoPhoneCyWork(index + 1, doms, phoneWeb) }, 5000)
        } else {
            _mlist.splice(0, 1)
            _domList.splice(0, 1)
            logger('测验：' + (index + 1) + ',未知状态[' + workStatus + '],跳过', 'red')
            setTimeout(() => { startDoPhoneCyWork(index + 1, doms, phoneWeb) }, 5000)
        }
    })
}

function startDoCyWork(index, doms) {
    if (index == doms.length) {
        logger('此页面全部测验已处理完毕！准备进行下一项任务')
        setTimeout(missonStart, 5000)
        return
    }
    logger('等待测验框架加载...', 'purple')
    pollForElement(doms[index], 'iframe').then(element => {
        let workIframe = element
        if (!workIframe) {
            setTimeout(() => { startDoCyWork(index, doms) }, 5000)
            return
        }
        let workStatus = $(workIframe).contents().find(".newTestCon .newTestTitle .testTit_status").text().trim()
        if (!workStatus) {
            _domList.splice(0, 1)
            setTimeout(missonStart, 2000)
            return
        }
        if (isRedoMode() && workStatus.indexOf("已完成") != -1) {
            logger('测验：' + (index + 1) + ',重做模式下重新处理已完成测验', 'blue')
            setTimeout(() => { doWork(index, doms, workIframe) }, 5000)
        } else if (isCheckAnswerEnabled() && workStatus.indexOf("已完成") != -1) {
            verifyCompletedQuizThenContinue(index, doms, null, workIframe, false)
        } else if (workStatus.indexOf("待做") != -1 || workStatus.indexOf("待完成") != -1 || workStatus.indexOf("重做") != -1 || workStatus.indexOf("未达到") != -1) {
            var isRedoStatus = workStatus.indexOf("重做") != -1 || workStatus.indexOf("未达到") != -1
            logger('测验：' + (index + 1) + (isRedoStatus ? ',未达到及格线,准备重做...' : ',准备处理此测验...'), 'purple')
            setTimeout(() => { doWork(index, doms, workIframe) }, 5000)
        } else if (workStatus.indexOf('待批阅') != -1) {
            _mlist.splice(0, 1)
            _domList.splice(0, 1)
            logger('测验：' + (index + 1) + ',测验待批阅,跳过', 'red')
            setTimeout(() => { startDoCyWork(index + 1, doms) }, 5000)
        } else {
            _mlist.splice(0, 1)
            _domList.splice(0, 1)
            logger('测验：' + (index + 1) + ',未知状态[' + workStatus + '],跳过', 'red')
            setTimeout(() => { startDoCyWork(index + 1, doms) }, 5000)
        }
    })
}



function getElement(parent, selector, timeout = 0) {
    /**
     * Author   cxxjackie
     * From     https://bbs.tampermonkey.net.cn
     */
    return new Promise(resolve => {
        var result = parent.querySelector(selector);
        if (result) return resolve(result);
        var timer;
        const mutationObserver = window.MutationObserver || window.WebkitMutationObserver || window.MozMutationObserver;
        if (mutationObserver) {
            const observer = new mutationObserver(mutations => {
                for (var mutation of mutations) {
                    for (var addedNode of mutation.addedNodes) {
                        if (addedNode instanceof Element) {
                            result = addedNode.matches(selector) ? addedNode : addedNode.querySelector(selector);
                            if (result) {
                                observer.disconnect();
                                timer && clearTimeout(timer);
                                return resolve(result);
                            }
                        }
                    }
                }
            });
            observer.observe(parent, {
                childList: true,
                subtree: true
            });
            if (timeout > 0) {
                timer = setTimeout(() => {
                    observer.disconnect();
                    return resolve(null);
                }, timeout);
            }
        } else {
            const listener = e => {
                if (e.target instanceof Element) {
                    result = e.target.matches(selector) ? e.target : e.target.querySelector(selector);
                    if (result) {
                        parent.removeEventListener('DOMNodeInserted', listener, true);
                        timer && clearTimeout(timer);
                        return resolve(result);
                    }
                }
            };
            parent.addEventListener('DOMNodeInserted', listener, true);
            if (timeout > 0) {
                timer = setTimeout(() => {
                    parent.removeEventListener('DOMNodeInserted', listener, true);
                    return resolve(null);
                }, timeout);
            }
        }
    });
}

function missonHomeWork() {
    logger('开始处理作业', 'green')
    let $_homeworktable = $('.mark_table').find('form')
    let TimuList = $_homeworktable.find('.questionLi')
    doHomeWork(0, TimuList)
}

function doHomeWork(index, TiMuList) {
    if (index == TiMuList.length) {
        logger('作业题目已全部完成', 'green')
        return
    }


    // Helper function for handling normal textareas
    function handleNormalTextarea(textareaList, jdt, index, TiMuList) {
        if (!textareaList || textareaList.length === 0) {
            setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time);
            return;
        }
        getAnswer(4, jdt).then((agrs) => {
            $.each(textareaList, (i, t) => {
                let _id = $(t).attr('id') || $(t).attr('name');
                setTimeout(() => {
                    try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                }, 300 + i * 200);
            });
            logger('自动答题成功，准备切换下一题', 'green');
            setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time + 200 * textareaList.length);
        }).catch((agrs) => {
            if (agrs && agrs['c'] == 0) {
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time);
            }
        });
    }

    let typeName = $(TiMuList[index]).attr('typename');
    let _type = ({
        单选题: 0, 单项选择题: 0, 单选: 0,
        多选题: 1, 多项选择题: 1, 多选: 1,
        填空题: 2, 填空: 2,
        判断题: 3, 是非题: 3, 判断: 3,
        简答题: 4, 简答: 4, 问答题: 4, 名词解释: 4, 论述题: 4, 论述: 4,
        计算题: 4, 计算: 4, 分录题: 4, 资料题: 4, 作图题: 4, 其他: 4, 其它: 4, 阅读理解: 4, 阅读: 4, 阅读题: 4, 理解题: 4, 完形填空: 4, 完形: 4, 综合题: 4,
        写作题: 5,
        翻译题: 6
    })[typeName]
    _currentQuestionMeta = { index: index, total: TiMuList.length, typeName: typeName }
    let _questionFull = $(TiMuList[index]).find('.mark_name').html()
    let _question = tidyQuestion(_questionFull).replace(/^[(].*?[)]/, '').trim()
    let _a = []
    let _answerTmpArr, _textareaList
    var check_answer_flag = 0;

    // 如果题型不在预设类型中，根据DOM结构自动识别题型
    if (_type === undefined) {
        logger('未知题型: ' + typeName + '，尝试自动识别', 'blue');

        // 检查是否有选择题特征
        _answerTmpArr = $(TiMuList[index]).find('.stem_answer').find('.answer_p')
        if (_answerTmpArr && _answerTmpArr.length > 0) {
            _type = 0; // 假定为单选题

            // 检查是否有多个可选项
            let multiChoiceCheck = $(TiMuList[index]).find('.stem_answer input[type="checkbox"]');
            if (multiChoiceCheck && multiChoiceCheck.length > 0) {
                _type = 1; // 多选题
                logger('自动识别为多选题', 'green');
            } else {
                logger('自动识别为单选题', 'green');
            }
        }
        // 检查是否有文本输入框特征
        else {
            _textareaList = $(TiMuList[index]).find('.stem_answer').find('.subEditor textarea, .Answer .divText textarea, .Answer .divText .textDIV textarea, textarea[name^="answerEditor"], .edui-editor textarea');
            if (_textareaList && _textareaList.length > 0) {
                _type = 4; // 简答题
                logger('自动识别为简答题', 'green');
            }
        }
    }

    switch (_type) {
        case 0: {
            _answerTmpArr = $(TiMuList[index]).find('.stem_answer').find('.answer_p')

            //遍历选项列表
            let mergedAnswers = [];
            _answerTmpArr.each(function () {
                var answerText = $(this).text().replace(/[ABCD]/g, '').trim();
                mergedAnswers.push(answerText);
            });
            mergedAnswers = mergedAnswers.join("|");
            _question = buildPrompt({ type: '单选题', question: _question, options: mergedAnswers.split('|') })
            //判断题目是否已作答
            for (let i = 0; i < _answerTmpArr.length; i++) {
                if (($(_answerTmpArr[i]).parent().find('span').attr('class') || '').indexOf('check_answer') == -1) {
                    //没有被选择
                } else {
                    if (!isRedoMode()) {
                        logger(index + 1 + '此题已作答，准备切换下一题', 'green')
                        check_answer_flag = 1;
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, 30)
                    } else {
                        logger(index + 1 + '此题已作答，重做模式下重新作答', 'blue')
                        $(_answerTmpArr[i]).parent().click()
                    }
                    break
                }
            }
            if (check_answer_flag == 0) {
                getAnswer(_type, _question).then((agrs) => {
                    $.each(_answerTmpArr, (i, t) => {
                        _a.push(tidyStr($(t).html()))
                    })
                    if (gget('GPTJsSetting.alterTitle') === 'true') {
                        //修改题目将答案插入
                        let timuele = $(TiMuList[index]).find('.mark_name')
                        // logger("timuele题目标签:"+timuele.html())
                        timuele.html(timuele.html() + "<p></p>" + agrs)
                    }
                    let _i = _a.findIndex((item) => item == agrs)

                    if (_i == -1) {
                        // 精确匹配失败，尝试相似度匹配
                        _i = findBestFuzzyMatch(_a, agrs)
                    }
                    if (_i == -1) {
                        logger('AI未能完美匹配正确答案，请尝试更换更高级模型或手动选择，跳过此题', 'red')
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                    } else {
                        setTimeout(() => {
                            let check = $(_answerTmpArr[_i]).parent().find('span').attr('class') || ''
                            if (check.indexOf('check_answer') == -1) {
                                $(_answerTmpArr[_i]).parent().click()
                            }
                            logger('自动答题成功，准备切换下一题', 'green')
                            setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                        }, 300)
                    }
                }).catch((agrs) => {
                    if (agrs['c'] == 0) {
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                    }
                })
            }
        }
            break

        case 1: {
            _answerTmpArr = $(TiMuList[index]).find('.stem_answer').find('.answer_p')
            //遍历选项列表
            let mergedAnswers = [];
            _answerTmpArr.each(function () {
                var answerText = $(this).text().replace(/[ABCD]/g, '').trim();
                mergedAnswers.push(answerText);
            });
            mergedAnswers = mergedAnswers.join("|");
            _question = buildPrompt({ type: '多选题', question: _question, options: mergedAnswers.split('|'), answer_format: "用'|'分割多个答案" })
            //判断题目是否已作答
            for (let i = 0; i < _answerTmpArr.length; i++) {
                if (($(_answerTmpArr[i]).parent().find('span').attr('class') || '').indexOf('check_answer') == -1) {
                    //没有被选择
                } else {
                    if (!isRedoMode()) {
                        logger(index + 1 + '此题已作答，准备切换下一题', 'green')
                        check_answer_flag = 1;
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, 30)
                        break
                    } else {
                        logger(index + 1 + '此题已作答，重做模式下取消旧答案', 'blue')
                        $(_answerTmpArr[i]).parent().click()
                        // 不break，继续取消其他已选选项
                    }
                }
            }
            if (check_answer_flag == 0) {
                getAnswer(_type, _question).then((agrs) => {
                    if (gget('GPTJsSetting.alterTitle') === 'true') {
                        //修改题目将答案插入
                        let timuele = $(TiMuList[index]).find('.mark_name')
                        // logger("timuele题目标签:"+timuele.html())
                        timuele.html(timuele.html() + "<p></p>" + agrs)
                    }
                    let _multiOptions = []
                    $.each(_answerTmpArr, (i, t) => {
                        _multiOptions.push(tidyStr($(t).html()))
                    })
                    let _matchedAny = false
                    $.each(_answerTmpArr, (i, t) => {
                        if (agrs.indexOf(_multiOptions[i]) != -1) {
                            _matchedAny = true
                            setTimeout(() => {
                                let check = $(_answerTmpArr[i]).parent().find('span').attr('class') || ''
                                if (check.indexOf('check_answer_dx') == -1) {
                                    $(_answerTmpArr[i]).parent().click()
                                }
                            }, 300)
                        }
                    });
                    // 如果精确匹配没有命中任何选项，尝试模糊匹配
                    if (!_matchedAny) {
                        let fuzzyIndices = findFuzzyMatchMultiple(_multiOptions, agrs)
                        for (var fi = 0; fi < fuzzyIndices.length; fi++) {
                            (function (idx) {
                                setTimeout(function () {
                                    let check = $(_answerTmpArr[idx]).parent().find('span').attr('class') || ''
                                    if (check.indexOf('check_answer_dx') == -1) {
                                        $(_answerTmpArr[idx]).parent().click()
                                    }
                                }, 300)
                            })(fuzzyIndices[fi])
                        }
                    }
                    logger('自动答题成功，准备切换下一题', 'green')
                    setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                }).catch((agrs) => {
                    if (agrs['c'] == 0) {
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                    }
                })
            }
        }
            break
        case 2: {
            _question = buildPrompt({ type: '填空题', question: _question, answer_format: "用'|'分割多个答案" });
            _textareaList = findAnswerTextareas($(TiMuList[index]));
            if (!_textareaList || _textareaList.length === 0) {
                logger('未找到填空题输入区域，跳过此题', 'red');
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time);
                break
            }
            // 判断题目是否已作答（用 try/catch 防止 UE.getEditor 抛错；id 为空则回退 name）
            let _id = $(_textareaList[0]).attr('id') || $(_textareaList[0]).attr('name');
            let firstAnswered = false;
            try {
                if (_id && UE.getEditor(_id) && UE.getEditor(_id).getContent && UE.getEditor(_id).getContent() !== '') firstAnswered = true;
            } catch (e) { firstAnswered = false; }
            if (firstAnswered && !isRedoMode()) {
                logger(index + 1 + '此题已作答，准备切换下一题', 'green');
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, 30);
            } else {
                getAnswer(_type, _question).then((agrs) => {
                    let _answerTmpArr = (agrs || '').split('|');
                    $.each(_textareaList, (i, t) => {
                        let _currentId = $(t).attr('id') || $(t).attr('name');
                        let val = _answerTmpArr[i] !== undefined ? _answerTmpArr[i] : (_answerTmpArr[0] || agrs);
                        setTimeout(() => {
                            try { UE.getEditor(_currentId).setContent(val) } catch (e) { /* ignore */ }
                        }, 300 + i * 200);
                    });
                    setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time + 200 * _textareaList.length);
                    logger('自动答题成功，准备切换下一题', 'green');
                }).catch((agrs) => {
                    if (agrs && agrs['c'] == 0) {
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time);
                    }
                });
            }
            break
        }
        case 3: {
            _answerTmpArr = $(TiMuList[index]).find('.stem_answer').find('.answer_p')
            $.each(_answerTmpArr, (i, t) => {
                _a.push($(t).text().trim())
            })
            //判断题目是否已作答
            for (let i = 0; i < _answerTmpArr.length; i++) {
                if (($(_answerTmpArr[i]).parent().find('span').attr('class') || '').indexOf('check_answer') == -1) {
                    //没有被选择
                } else {
                    if (!isRedoMode()) {
                        logger(index + 1 + '此题已作答，准备切换下一题', 'green')
                        check_answer_flag = 1;
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, 30)
                    } else {
                        logger(index + 1 + '此题已作答，重做模式下重新作答', 'blue')
                        $(_answerTmpArr[i]).parent().click()
                    }
                    break
                }
            }
            if (check_answer_flag == 0) {
                _question = buildPrompt({ type: '判断题', question: _question, answer_format: "只回答正确或错误" })
                getAnswer(_type, _question).then((agrs) => {
                    if (gget('GPTJsSetting.alterTitle') === 'true') {
                        let timuele = $(TiMuList[index]).find('.mark_name')
                        timuele.html(timuele.html() + "<p></p>" + agrs)
                    }
                    let judgeResult = parseJudgeAnswer(agrs)
                    if (judgeResult === null) {
                        logger('答案匹配出错，准备切换下一题', 'red')
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                        return
                    }
                    let _i = findJudgeOptionIndex(_a, judgeResult === 'true')
                    if (_i === -1) {
                        logger('未匹配到正确选项，跳过', 'red')
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                        return
                    }
                    setTimeout(() => {
                        let check = $(_answerTmpArr[_i]).parent().find('span').attr('class') || ''
                        if (check.indexOf('check_answer') == -1) {
                            $(_answerTmpArr[_i]).parent().click()
                        }
                    }, 300)
                    logger('自动答题成功，准备切换下一题', 'green')
                    setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                }).catch((agrs) => {
                    if (agrs['c'] == 0) {
                        setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                    }
                })
            }
            break
        }
        case 4: {
            let _answerEle = findAnswerTextareas($(TiMuList[index]))
            if (!_answerEle || _answerEle.length === 0) {
                logger((index + 1) + ' 未找到文本作答区域，跳过此题', 'red')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                break
            }
            let _isAnswered4 = false
            $.each(_answerEle, function (i, t) {
                let _eid = $(t).attr('id') || $(t).attr('name')
                try { if (_eid && UE.getEditor(_eid) && UE.getEditor(_eid).getContent && UE.getEditor(_eid).getContent() !== '') _isAnswered4 = true } catch (e) { /* ignore */ }
            })
            if (_isAnswered4 && !isRedoMode()) {
                logger((index + 1) + ' 此题已作答，准备切换下一题', 'green')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, 30)
                break
            }
            let jdt = buildPrompt({ type: typeName || '简答题', question: _question, answer_format: "用50字简要回答" })
            getAnswer(_type, jdt).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    let timuele = $(TiMuList[index]).find('.mark_name')
                    timuele.html(timuele.html() + "<p></p>" + agrs)
                }
                $.each(_answerEle, (i, t) => {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    setTimeout(() => {
                        try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                    }, 300 + i * 200);
                });
                logger('自动答题成功，准备切换下一题', 'green')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time + 200 * _answerEle.length);
            }).catch((agrs) => {
                if (haltOnFatalAnswerError(agrs)) return;
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
            });
        }
            break
        case 5: {
            let _answerEle5 = findAnswerTextareas($(TiMuList[index]))
            if (!_answerEle5 || _answerEle5.length === 0) {
                logger((index + 1) + ' 未找到写作题文本框，跳过此题', 'red')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                break
            }
            // 已作答检测
            let _isAnswered5 = false
            $.each(_answerEle5, function (i, t) {
                let _eid = $(t).attr('id') || $(t).attr('name')
                try { if (_eid && UE.getEditor(_eid) && UE.getEditor(_eid).getContent && UE.getEditor(_eid).getContent() !== '') _isAnswered5 = true } catch (e) { /* ignore */ }
            })
            if (_isAnswered5 && !isRedoMode()) {
                logger((index + 1) + ' 此题已作答，准备切换下一题', 'green')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, 30)
                break
            }
            let jdt5 = buildPrompt({ type: typeName || '写作题', question: _question, answer_format: "用英文根据题目进行写作" })
            getAnswer(_type, jdt5).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    let timuele = $(TiMuList[index]).find('.mark_name')
                    timuele.html(timuele.html() + "<p></p>" + agrs)
                }
                $.each(_answerEle5, (i, t) => {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    setTimeout(() => {
                        try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                    }, 300 + i * 200);
                });
                logger('自动答题成功，准备切换下一题', 'green')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time + 200 * _answerEle5.length);
            }).catch((agrs) => {
                if (haltOnFatalAnswerError(agrs)) return;
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
            });
        }
            break
        case 6: {
            let _answerEle6 = findAnswerTextareas($(TiMuList[index]))
            if (!_answerEle6 || _answerEle6.length === 0) {
                logger((index + 1) + ' 未找到翻译题文本框，跳过此题', 'red')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
                break
            }
            // 已作答检测
            let _isAnswered6 = false
            $.each(_answerEle6, function (i, t) {
                let _eid = $(t).attr('id') || $(t).attr('name')
                try { if (_eid && UE.getEditor(_eid) && UE.getEditor(_eid).getContent && UE.getEditor(_eid).getContent() !== '') _isAnswered6 = true } catch (e) { /* ignore */ }
            })
            if (_isAnswered6 && !isRedoMode()) {
                logger((index + 1) + ' 此题已作答，准备切换下一题', 'green')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, 30)
                break
            }
            let jdt6 = buildPrompt({ type: typeName || '翻译题', question: _question, answer_format: "中文英文互译" })
            getAnswer(_type, jdt6).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    let timuele = $(TiMuList[index]).find('.mark_name')
                    timuele.html(timuele.html() + "<p></p>" + agrs)
                }
                $.each(_answerEle6, (i, t) => {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    setTimeout(() => {
                        try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                    }, 300 + i * 200);
                });
                logger('自动答题成功，准备切换下一题', 'green')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time + 200 * _answerEle6.length);
            }).catch((agrs) => {
                if (haltOnFatalAnswerError(agrs)) return;
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
            });
        }
            break
        default: {
            if (_type === undefined) {
                logger('无法识别题型：' + typeName + '，跳过此题', 'red')
                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time)
            } else {
                // 尝试获取文本输入区域
                _textareaList = $(TiMuList[index]).find('.stem_answer').find('textarea, .subEditor textarea, .divText textarea, .eidtDiv textarea, .divText .edui-editor, textarea[name^="answerEditor"]');
                if (_textareaList && _textareaList.length > 0) {
                    logger('检测到文本输入区域，尝试回答', 'green');
                    let jdt = buildPrompt({ type: typeName || '未知题型', question: _question, answer_format: "请根据题目作答" })

                    // 检查是否有富文本编辑器特有的textarea
                    let editorTextareas = $(TiMuList[index]).find('.stem_answer textarea[name^="answerEditor"]');
                    if (editorTextareas && editorTextareas.length > 0) {
                        // 使用富文本编辑器ID
                        let editorId = $(editorTextareas[0]).attr('id');
                        if (editorId) {
                            getAnswer(_type || 4, jdt).then((agrs) => {
                                setTimeout(() => { UE.getEditor(editorId).setContent(agrs) }, 300);
                                logger('使用富文本编辑器ID回答成功，准备切换下一题', 'green');
                                setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time);
                            }).catch((agrs) => {
                                if (agrs['c'] == 0) {
                                    setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time);
                                }
                            });
                        } else {
                            logger('找到富文本编辑器但无法获取ID，改用普通方法', 'yellow');
                            // 如果没有ID，退回到常规处理
                            handleNormalTextarea(_textareaList, jdt, index, TiMuList);
                        }
                    } else {
                        // 处理普通文本输入区域
                        handleNormalTextarea(_textareaList, jdt, index, TiMuList);
                    }


                } else {
                    logger('无法处理此题型：' + typeName + '，跳过此题', 'red');
                    setTimeout(() => { doHomeWork(index + 1, TiMuList) }, setting.time);
                }
            }
        }
    }
}

function missonExam() {
    let $_examtable = $('.mark_table').find('.whiteDiv')
    let _questionFull = tidyStr($_examtable.find('h3.mark_name').html().trim())
    let typeName = _questionFull.match(/[(](.*?),.*?分[)]|$/)[1];
    let _qType = ({
        单选题: 0, 单项选择题: 0, 单选: 0,
        多选题: 1, 多项选择题: 1, 多选: 1,
        填空题: 2, 填空: 2,
        判断题: 3, 是非题: 3, 判断: 3,
        简答题: 4, 简答: 4, 问答题: 4, 名词解释: 4, 论述题: 4, 论述: 4,
        计算题: 4, 计算: 4, 分录题: 4, 资料题: 4, 作图题: 4, 其他: 4, 其它: 4, 阅读理解: 4, 阅读: 4, 阅读题: 4, 理解题: 4, 完形填空: 4, 完形: 4, 综合题: 4,
        写作题: 5,
        翻译题: 6
    })[typeName]
    // 尝试从导航栏获取当前题号
    let _examCurIdx = null
    try {
        let $curLi = $('.mark_table .mark_li_list li.active, .mark_table .mark_li_list li.current')
        if ($curLi.length) _examCurIdx = parseInt($curLi.text().trim()) - 1
    } catch (_) { /* empty */ }
    _currentQuestionMeta = { index: isFinite(_examCurIdx) ? _examCurIdx : null, total: null, typeName: typeName }
    let _question = tidyQuestion(_questionFull.replace(/[(].*?分[)]/, '').replace(/^\s*/, ''))
    let $_ansdom = $_examtable.find('#submitTest').find('.stem_answer')
    let _answerTmpArr;
    let _a = []

    function handleStandardExamTextarea(standardTextareas, _question) {
        logger('检测到标准文本输入区域，尝试回答', 'green');
        let jdt = buildPrompt({ type: typeName || '未知题型', question: _question, answer_format: "请根据题目作答" })
        getAnswer(4, jdt).then((agrs) => {
            $.each(standardTextareas, (i, t) => {
                let _id = $(t).attr('id')
                setTimeout(() => { UE.getEditor(_id).setContent(agrs) }, 300)
            })
            logger('自动答题成功，准备切换下一题', 'green')
            toNextExam()
        }).catch((agrs) => {
            if (agrs['c'] == 0) {
                toNextExam()
            }
        })
    }

    // 如果题型不在预设类型中，根据DOM结构自动识别题型
    if (_qType === undefined) {
        logger('未知题型: ' + typeName + '，尝试自动识别', 'blue');

        // 检查是否有选择题特征
        _answerTmpArr = $_ansdom.find('.clearfix.answerBg .fl.answer_p');
        if (_answerTmpArr && _answerTmpArr.length > 0) {
            _qType = 0; // 假定为单选题

            // 检查是否有多个可选项
            let multiChoiceCheck = $_ansdom.find('.clearfix.answerBg input[type="checkbox"]');
            if (multiChoiceCheck && multiChoiceCheck.length > 0) {
                _qType = 1; // 多选题
                logger('自动识别为多选题', 'green');
            } else {
                logger('自动识别为单选题', 'green');
            }
        }
        // 检查是否有文本输入框特征
        else {
            let _textareaList = $_ansdom.find('.Answer .divText .subEditor textarea, .Answer .divText .edui-editor, .Answer .divText textarea, textarea[name^="answerEditor"]');
            if (_textareaList && _textareaList.length > 0) {
                _qType = 4; // 简答题
                logger('自动识别为简答题', 'green');
            }
        }
    }

    switch (_qType) {
        case 0: {
            _answerTmpArr = $_ansdom.find('.clearfix.answerBg .fl.answer_p')
            // 已作答前置检查：兼容 check_answer 与 check_answer_dx（indexOf('check_answer') 都能命中）
            let _answeredIdxE0 = -1
            for (let _ai = 0; _ai < _answerTmpArr.length; _ai++) {
                let _cls = $(_answerTmpArr[_ai]).parent().find('span').attr('class') || ''
                if (_cls.indexOf('check_answer') !== -1) { _answeredIdxE0 = _ai; break }
            }
            if (_answeredIdxE0 !== -1 && !isRedoMode()) {
                logger('此题已作答，准备切换下一题', 'green')
                toNextExam()
                break
            }
            if (_answeredIdxE0 !== -1 && isRedoMode()) {
                logger('此题已作答，重做模式下重新作答', 'blue')
                $(_answerTmpArr[_answeredIdxE0]).parent().click()
            }
            //遍历选项列表
            let mergedAnswers = [];
            _answerTmpArr.each(function () {
                var answerText = $(this).text().replace(/[ABCD]/g, '').trim();
                mergedAnswers.push(answerText);
            });
            mergedAnswers = mergedAnswers.join("|");
            _question = buildPrompt({ type: '单选题', question: _question, options: mergedAnswers.split('|') })
            getAnswer(_qType, _question).then((agrs) => {
                $.each(_answerTmpArr, (i, t) => {
                    _a.push(tidyStr($(t).html()))
                })
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    //修改题目将答案插入
                    let timuele = $_examtable.find('h3.mark_name')
                    // logger(timuele.html())
                    timuele.html(timuele.html() + agrs)
                }

                let _i = _a.findIndex((item) => item == agrs)
                if (_i == -1) {
                    // 精确匹配失败，尝试相似度匹配
                    _i = findBestFuzzyMatch(_a, agrs)
                }
                if (_i == -1) {
                    logger('AI未能完美匹配正确答案，请尝试更换更高级模型或手动选择，跳过此题', 'red')
                    setTimeout(toNextExam, 5000)
                } else {
                    setTimeout(() => {
                        if (($(_answerTmpArr[_i]).parent().find('span').attr('class') || '').indexOf('check_answer') == -1) {
                            //好学生模式,ABCD加粗
                            if (gget('GPTJsSetting.goodStudent') === 'true') {
                                $(_answerTmpArr[_i]).parent().find('span').css('font-weight', 'bold');
                            } else {
                                setTimeout(() => { $(_answerTmpArr[_i]).parent().click() }, 300)
                            }
                            logger('自动答题成功，准备切换下一题', 'green')
                            toNextExam()
                        } else {
                            logger('此题已作答，准备切换下一题', 'green')
                            toNextExam()
                        }
                    }, 300)
                }
            }).catch((agrs) => {
                if (agrs['c'] == 0) {
                    toNextExam()
                }
            })
        }
            break
        case 1: {
            _answerTmpArr = $_ansdom.find('.clearfix.answerBg .fl.answer_p')
            // 已作答前置检查（多选用 check_answer_dx）
            let _alreadyAnsweredE1 = $_ansdom.find('.clearfix.answerBg span.check_answer_dx, .clearfix.answerBg span.check_answer').length > 0
            if (_alreadyAnsweredE1 && !isRedoMode()) {
                logger('此题已作答，准备切换下一题', 'green')
                toNextExam()
                break
            }
            if (_alreadyAnsweredE1 && isRedoMode()) {
                logger('此题已作答，重做模式下重新作答', 'blue')
                $.each(_answerTmpArr, function (_i2, _t2) {
                    var _cls2 = $(_t2).parent().find('span').attr('class') || ''
                    if (_cls2.indexOf('check_answer') !== -1) {
                        $(_t2).parent().click()
                    }
                })
            }
            //遍历选项列表
            let mergedAnswers = [];
            _answerTmpArr.each(function () {
                var answerText = $(this).text().replace(/[ABCD]/g, '').trim();
                mergedAnswers.push(answerText);
            });
            mergedAnswers = mergedAnswers.join("|");
            _question = buildPrompt({ type: '多选题', question: _question, options: mergedAnswers.split('|'), answer_format: "用'|'分割多个答案" })
            getAnswer(_qType, _question).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    //修改题目将答案插入
                    let timuele = $_examtable.find('h3.mark_name')
                    // logger(timuele.html())
                    timuele.html(timuele.html() + agrs)
                }

                {
                    let _multiOptions = []
                    $.each(_answerTmpArr, (i, t) => {
                        _multiOptions.push(tidyStr($(t).html()))
                    })
                    let _matchedAny = false
                    $.each(_answerTmpArr, (i, t) => {
                        if (agrs.indexOf(_multiOptions[i]) != -1) {
                            _matchedAny = true
                            //好学生模式,ABCD加粗
                            if (gget('GPTJsSetting.goodStudent') === 'true') {
                                $(_answerTmpArr[i]).parent().find('span').css('font-weight', 'bold');
                            } else {
                                setTimeout(() => { $(_answerTmpArr[i]).parent().click() }, 300)
                            }
                        }
                    });
                    // 如果精确匹配没有命中任何选项，尝试模糊匹配
                    if (!_matchedAny) {
                        let fuzzyIndices = findFuzzyMatchMultiple(_multiOptions, agrs)
                        for (var fi = 0; fi < fuzzyIndices.length; fi++) {
                            (function (idx) {
                                if (gget('GPTJsSetting.goodStudent') === 'true') {
                                    $(_answerTmpArr[idx]).parent().find('span').css('font-weight', 'bold');
                                } else {
                                    setTimeout(function () { $(_answerTmpArr[idx]).parent().click() }, 300)
                                }
                            })(fuzzyIndices[fi])
                        }
                    }
                    logger('自动答题成功，准备切换下一题', 'green')
                    toNextExam()
                }
            }).catch((agrs) => {
                if (agrs['c'] == 0) {
                    toNextExam()
                }
            })
        }
            break
        case 2: {
            let _textareaList = $_ansdom.find('.Answer .divText .subEditor textarea')
            // 已作答前置检查：任一 textarea 已有内容即视为已作答
            let _alreadyAnsweredE2 = false
            $.each(_textareaList, function (_i2, _t2) {
                let _eid = $(_t2).attr('id')
                try {
                    if (_eid && typeof UE !== 'undefined' && UE.getEditor(_eid) && UE.getEditor(_eid).getContent && UE.getEditor(_eid).getContent() !== '') {
                        _alreadyAnsweredE2 = true
                    }
                } catch (_e) { /* ignore */ }
            })
            if (_alreadyAnsweredE2 && !isRedoMode()) {
                logger('此题已作答，准备切换下一题', 'green')
                toNextExam()
                break
            }
            if (_alreadyAnsweredE2 && isRedoMode()) {
                logger('此题已作答，重做模式下重新作答', 'blue')
                $.each(_textareaList, function (_i2, _t2) {
                    let _eid = $(_t2).attr('id')
                    try { if (_eid && UE.getEditor(_eid)) UE.getEditor(_eid).setContent('') } catch (_e) { /* ignore */ }
                })
            }
            _question = buildPrompt({ type: '填空题', question: _question, answer_format: "用'|'分割多个答案" });
            // logger(_textareaList)
            getAnswer(_qType, _question).then((agrs) => {
                let _answerTmpArr = agrs.split('|')
                $.each(_textareaList, (i, t) => {
                    let _id = $(t).attr('id')
                    setTimeout(() => { UE.getEditor(_id).setContent(_answerTmpArr[i]) }, 300)
                })
                logger('自动答题成功，准备切换下一题', 'green')
                toNextExam()
            }).catch((agrs) => {
                if (agrs && agrs['c'] == 0) { toNextExam() }
            })
            break
        }
        case 3: {
            _answerTmpArr = $_ansdom.find('.clearfix.answerBg .fl.answer_p')
            // 已作答前置检查
            let _answeredIdxE3 = -1
            for (let _ai = 0; _ai < _answerTmpArr.length; _ai++) {
                let _cls = $(_answerTmpArr[_ai]).parent().find('span').attr('class') || ''
                if (_cls.indexOf('check_answer') !== -1) { _answeredIdxE3 = _ai; break }
            }
            if (_answeredIdxE3 !== -1 && !isRedoMode()) {
                logger('此题已作答，准备切换下一题', 'green')
                toNextExam()
                break
            }
            if (_answeredIdxE3 !== -1 && isRedoMode()) {
                logger('此题已作答，重做模式下重新作答', 'blue')
                $(_answerTmpArr[_answeredIdxE3]).parent().click()
            }
            _question = buildPrompt({ type: '判断题', question: _question, answer_format: "只回答正确或错误" });
            $.each(_answerTmpArr, (i, t) => {
                _a.push($(t).text().trim())
            })
            getAnswer(_qType, _question).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    //修改题目将答案插入
                    let timuele = $_examtable.find('h3.mark_name')
                    timuele.html(timuele.html() + agrs)
                }

                let judgeResult = parseJudgeAnswer(agrs)
                if (judgeResult === null) {
                    logger('答案匹配出错，准备切换下一题', 'red')
                    toNextExam()
                    return
                }
                let _i = findJudgeOptionIndex(_a, judgeResult === 'true')
                if (_i === -1) {
                    logger('未匹配到正确选项，跳过', 'red')
                    toNextExam()
                    return
                }
                if (($(_answerTmpArr[_i]).parent().find('span').attr('class') || '').indexOf('check_answer') == -1) {
                    //好学生模式,ABCD加粗
                    if (gget('GPTJsSetting.goodStudent') === 'true') {
                        setTimeout(() => { $(_answerTmpArr[_i]).parent().find('span').css('font-weight', 'bold'); }, 300)
                    } else {
                        $(_answerTmpArr[_i]).parent().click()
                    }
                    logger('自动答题成功，准备切换下一题', 'green')
                    toNextExam()
                } else {
                    logger('此题已作答，准备切换下一题', 'green')
                    toNextExam()
                }
            }).catch((agrs) => {
                if (agrs['c'] == 0) {
                    toNextExam()
                }
            })
            break
        }
        case 4: {
            let _answerEle = findAnswerTextareas($_ansdom)
            if (!_answerEle || _answerEle.length === 0) { toNextExam(); break }
            // 已作答检测
            let _isAnsweredE4 = false
            $.each(_answerEle, function (i, t) {
                let _eid = $(t).attr('id') || $(t).attr('name')
                try { if (_eid && UE.getEditor(_eid) && UE.getEditor(_eid).getContent && UE.getEditor(_eid).getContent() !== '') _isAnsweredE4 = true } catch (e) { /* ignore */ }
            })
            if (_isAnsweredE4 && !isRedoMode()) {
                logger('此题已作答，准备切换下一题', 'green')
                toNextExam()
                break
            }
            let jdt = buildPrompt({ type: typeName || '简答题', question: _question, answer_format: "用50字简要回答" })
            getAnswer(_qType, jdt).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    let timuele = $_examtable.find('h3.mark_name')
                    timuele.html(timuele.html() + agrs)
                }
                $.each(_answerEle, (i, t) => {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    setTimeout(() => {
                        try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                    }, 300 + i * 200);
                });
                setTimeout(toNextExam, 300 + 200 * _answerEle.length);
            }).catch((agrs) => { if (!haltOnFatalAnswerError(agrs)) toNextExam(); });
        }
            break
        case 5: {
            let _answerEle = findAnswerTextareas($_ansdom)
            if (!_answerEle || _answerEle.length === 0) { toNextExam(); break }
            // 已作答检测
            let _isAnsweredE5 = false
            $.each(_answerEle, function (i, t) {
                let _eid = $(t).attr('id') || $(t).attr('name')
                try { if (_eid && UE.getEditor(_eid) && UE.getEditor(_eid).getContent && UE.getEditor(_eid).getContent() !== '') _isAnsweredE5 = true } catch (e) { /* ignore */ }
            })
            if (_isAnsweredE5 && !isRedoMode()) {
                logger('此题已作答，准备切换下一题', 'green')
                toNextExam()
                break
            }
            let jdt = buildPrompt({ type: typeName || '写作题', question: _question, answer_format: "用英文根据题目进行写作" })
            getAnswer(_qType, jdt).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    let timuele = $_examtable.find('h3.mark_name')
                    timuele.html(timuele.html() + agrs)
                }
                $.each(_answerEle, (i, t) => {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    setTimeout(() => {
                        try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                    }, 300 + i * 200);
                });
                setTimeout(toNextExam, 300 + 200 * _answerEle.length);
            }).catch((agrs) => { if (!haltOnFatalAnswerError(agrs)) toNextExam(); });
        }
            break
        case 6: {
            let _answerEle = findAnswerTextareas($_ansdom)
            if (!_answerEle || _answerEle.length === 0) { toNextExam(); break }
            // 已作答检测
            let _isAnsweredE6 = false
            $.each(_answerEle, function (i, t) {
                let _eid = $(t).attr('id') || $(t).attr('name')
                try { if (_eid && UE.getEditor(_eid) && UE.getEditor(_eid).getContent && UE.getEditor(_eid).getContent() !== '') _isAnsweredE6 = true } catch (e) { /* ignore */ }
            })
            if (_isAnsweredE6 && !isRedoMode()) {
                logger('此题已作答，准备切换下一题', 'green')
                toNextExam()
                break
            }
            let jdt = buildPrompt({ type: typeName || '翻译题', question: _question, answer_format: "中文英文互译" })
            getAnswer(_qType, jdt).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    let timuele = $_examtable.find('h3.mark_name')
                    timuele.html(timuele.html() + agrs)
                }
                $.each(_answerEle, (i, t) => {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    setTimeout(() => {
                        try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                    }, 300 + i * 200);
                });
                setTimeout(toNextExam, 300 + 200 * _answerEle.length);
            }).catch((agrs) => { if (!haltOnFatalAnswerError(agrs)) toNextExam(); });
        }
            break
        default: {
            if (_qType === undefined) {
                logger('无法识别题型：' + typeName + '，跳过此题', 'red')
                toNextExam()
            } else {
                // 尝试获取文本输入区域
                // 查找所有可能的文本输入区域
                let standardTextareas = $_ansdom.find('.Answer .divText .subEditor textarea');
                let richEditors = $_ansdom.find('.Answer .divText .edui-editor');

                // 首先检查是否有材料题特有的富文本编辑器textarea
                let editorTextareas = $_ansdom.find('textarea[name^="answerEditor"]');

                if (editorTextareas && editorTextareas.length > 0) {
                    logger('检测到材料题富文本编辑器，尝试回答', 'green');
                    let editorId = $(editorTextareas[0]).attr('id');
                    if (editorId) {
                        let jdt = buildPrompt({ type: '材料题', question: _question, answer_format: "请根据材料详细回答" })
                        getAnswer(4, jdt).then((agrs) => {
                            setTimeout(() => { UE.getEditor(editorId).setContent(agrs) }, 300);
                            logger('材料题自动答题成功，准备切换下一题', 'green');
                            toNextExam();
                        }).catch((agrs) => {
                            if (agrs['c'] == 0) {
                                toNextExam();
                            }
                        });
                    } else {
                        logger('找到材料题编辑器但无法获取ID，尝试其他方法', 'yellow');
                        handleStandardExamTextarea(standardTextareas, _question);
                    }
                }
                // 处理标准文本区域
                else if (standardTextareas && standardTextareas.length > 0) {
                    handleStandardExamTextarea(standardTextareas, _question);
                }
                // 处理其他类型的富文本编辑器
                else if (richEditors && richEditors.length > 0) {
                    logger('检测到富文本编辑器，尝试查找编辑器ID', 'green');

                    // 尝试在页面中查找所有可能的编辑器ID
                    let editorScripts = $('script:contains("UE.getEditor")');
                    let editorIdMatch = null;

                    if (editorScripts && editorScripts.length > 0) {
                        // 从脚本中提取编辑器ID
                        let scriptContent = editorScripts.text();
                        let matches = scriptContent.match(/UE\.getEditor\(['"](.*?)['"]/);
                        if (matches && matches.length > 1) {
                            editorIdMatch = matches[1];
                            logger('从脚本中发现编辑器ID: ' + editorIdMatch, 'green');
                        }
                    }

                    if (editorIdMatch) {
                        let jdt = buildPrompt({ type: '材料题', question: _question, answer_format: "请根据材料详细回答" })
                        getAnswer(4, jdt).then((agrs) => {
                            setTimeout(() => { UE.getEditor(editorIdMatch).setContent(agrs) }, 300);
                            logger('使用脚本找到的编辑器ID回答成功，准备切换下一题', 'green');
                            toNextExam();
                        }).catch((agrs) => {
                            if (agrs['c'] == 0) {
                                toNextExam();
                            }
                        });
                    } else {
                        logger('无法找到有效的编辑器ID，跳过此题', 'red');
                        toNextExam();
                    }
                }
                else {
                    logger('无法处理此题型：' + typeName + '，跳过此题', 'red');
                    toNextExam();
                }


            }
        }
    }
}


function toNextExam() {
    if (gget('GPTJsSetting.examTurn') === 'true') {
        let $_examtable = $('.mark_table').find('.whiteDiv')
        let $nextbtn = $_examtable.find('.nextDiv a.jb_btn')
        setTimeout(() => {
            $nextbtn.click()
        }, setting.examTurnTime ? 2000 + (Math.floor(Math.random() * 5 + 1) * 1000) : 2000)
    } else {
        logger('用户设置不自动跳转下一题，请手动点击', 'blue')
    }
}

// ============== 整卷预览页面（一页多题）自动答题 ==============
// 适配 /mooc-ans/mooc2/exam/preview 与 /ans/mooc2/exam/preview
// 不自动跳转、不自动交卷；叠加随机抖动
function missonExamPreview() {
    logger('进入整卷预览页面，开始处理考试', 'green')
    let TiMuList = $('.mark_table').find('.questionLi')
    if (!TiMuList || TiMuList.length === 0) {
        logger('未解析到题目，请确认页面已渲染', 'red')
        return
    }
    logger('共解析到 ' + TiMuList.length + ' 道题', 'blue')
    doExamPreview(0, TiMuList)
}

// 题间间隔：基础 setting.time + 0~1500ms 抖动，模仿真人节奏
function getExamPreviewDelay() {
    let base = (setting && setting.time) ? setting.time : 2500
    return base + Math.floor(Math.random() * 1500)
}

// 解析 questionLi 题型：返回 { type: 0~6 | undefined, typeName: string }
function getExamPreviewType($timu) {
    let typeMap = {
        单选题: 0, 单项选择题: 0, 单选: 0,
        多选题: 1, 多项选择题: 1, 多选: 1,
        填空题: 2, 填空: 2,
        判断题: 3, 是非题: 3, 判断: 3,
        简答题: 4, 简答: 4, 问答题: 4, 名词解释: 4, 论述题: 4, 论述: 4,
        计算题: 4, 计算: 4, 分录题: 4, 资料题: 4, 作图题: 4, 其他: 4, 其它: 4, 阅读理解: 4, 阅读: 4, 阅读题: 4, 理解题: 4, 完形填空: 4, 完形: 4, 综合题: 4,
        写作题: 5,
        翻译题: 6
    }
    let typeName = $timu.attr('typename')
    if (typeName && typeMap[typeName] !== undefined) {
        return { type: typeMap[typeName], typeName: typeName }
    }
    let prefixText = $timu.find('.colorShallow').text() || $timu.find('.mark_name').text() || ''
    let m = prefixText.match(/(单选题|多选题|填空题|判断题|简答题|论述题|写作题|翻译题)/)
    if (m && typeMap[m[1]] !== undefined) {
        return { type: typeMap[m[1]], typeName: m[1] }
    }
    let qid = $timu.attr('data') || $timu.find('.questionId').val() || $timu.find('input.questionId').val()
    if (qid) {
        let typeVal = $('[name="type' + qid + '"]').val()
        if (typeVal !== undefined && typeVal !== null && typeVal !== '') {
            let n = parseInt(typeVal)
            if (!isNaN(n) && n >= 0 && n <= 6) {
                return { type: n, typeName: typeName || ('类型' + n) }
            }
        }
    }
    let $opts = $timu.find('.answerBg .answer_p')
    if ($opts && $opts.length > 0) {
        let hasCheckbox = $timu.find('.answerBg input[type="checkbox"]').length > 0
        return { type: hasCheckbox ? 1 : 0, typeName: typeName || (hasCheckbox ? '多选题' : '单选题') }
    }
    let $textareas = $timu.find('textarea[name^="answerEditor"], .subEditor textarea')
    if ($textareas && $textareas.length > 0) {
        return { type: 4, typeName: typeName || '简答题' }
    }
    return { type: undefined, typeName: typeName || '未知' }
}

function doExamPreview(index, TiMuList) {
    if (index >= TiMuList.length) {
        logger('整卷预览答题已完成，请人工核对后手动交卷', 'green')
        return
    }
    let $timu = $(TiMuList[index])
    let typeInfo = getExamPreviewType($timu)
    let _type = typeInfo.type
    let typeName = typeInfo.typeName
    let _questionFull = $timu.find('.mark_name').html() || ''
    let _question = tidyQuestion(_questionFull).replace(/^[(].*?[)]/, '').trim()
    let _a = []
    let _answerTmpArr, _textareaList
    let alreadyAnswered = 0
    let prefix = '第' + (index + 1) + '题: '

    function nextSoon() {
        setTimeout(function () { doExamPreview(index + 1, TiMuList) }, getExamPreviewDelay())
    }
    function nextFast() {
        setTimeout(function () { doExamPreview(index + 1, TiMuList) }, 30)
    }

    _currentQuestionMeta = { index: index, total: TiMuList.length, typeName: typeName }

    if (_type === undefined) {
        logger(prefix + '无法识别题型(' + typeName + ')，跳过此题', 'red')
        return nextSoon()
    }

    switch (_type) {
        case 0: {
            _answerTmpArr = $timu.find('.answerBg .answer_p')
            if (!_answerTmpArr || _answerTmpArr.length === 0) {
                logger(prefix + '未找到选项，跳过', 'red')
                return nextSoon()
            }
            let mergedAnswers = []
            _answerTmpArr.each(function () {
                mergedAnswers.push($(this).text().replace(/[ABCD]/g, '').trim())
            })
            let prompt = buildPrompt({ type: '单选题', question: _question, options: mergedAnswers })
            for (let i = 0; i < _answerTmpArr.length; i++) {
                let cls = $(_answerTmpArr[i]).parent().find('span').attr('class') || ''
                if (cls.indexOf('check_answer') !== -1) {
                    if (!isRedoMode()) {
                        logger(prefix + '已作答，跳过', 'green')
                        alreadyAnswered = 1
                    } else {
                        logger(prefix + '已作答，重做模式下重新作答', 'blue')
                        $(_answerTmpArr[i]).parent().click()
                    }
                    break
                }
            }
            if (alreadyAnswered) return nextFast()
            getAnswer(_type, prompt).then(function (agrs) {
                $.each(_answerTmpArr, function (i, t) { _a.push(tidyStr($(t).html())) })
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    let timuele = $timu.find('.mark_name')
                    timuele.html(timuele.html() + '<p></p>' + agrs)
                }
                let _i = _a.findIndex(function (item) { return item === agrs })
                if (_i === -1) {
                    // 精确匹配失败，尝试相似度匹配
                    _i = findBestFuzzyMatch(_a, agrs)
                }
                if (_i === -1) {
                    logger(prefix + 'AI无法完美匹配正确答案，请手动选择', 'red')
                    return nextSoon()
                }
                setTimeout(function () {
                    let cls = $(_answerTmpArr[_i]).parent().find('span').attr('class') || ''
                    if (cls.indexOf('check_answer') === -1) {
                        if (gget('GPTJsSetting.goodStudent') === 'true') {
                            $(_answerTmpArr[_i]).parent().find('span').css('font-weight', 'bold')
                        } else {
                            $(_answerTmpArr[_i]).parent().click()
                        }
                    }
                    logger(prefix + '自动答题成功', 'green')
                    nextSoon()
                }, 300)
            }).catch(function () { nextSoon() })
            break
        }
        case 1: {
            _answerTmpArr = $timu.find('.answerBg .answer_p')
            if (!_answerTmpArr || _answerTmpArr.length === 0) {
                logger(prefix + '未找到选项，跳过', 'red')
                return nextSoon()
            }
            let mergedAnswers = []
            _answerTmpArr.each(function () {
                mergedAnswers.push($(this).text().replace(/[ABCD]/g, '').trim())
            })
            let prompt = buildPrompt({ type: '多选题', question: _question, options: mergedAnswers, answer_format: "用'|'分割多个答案" })
            for (let i = 0; i < _answerTmpArr.length; i++) {
                let cls = $(_answerTmpArr[i]).parent().find('span').attr('class') || ''
                if (cls.indexOf('check_answer') !== -1) {
                    if (!isRedoMode()) {
                        logger(prefix + '已作答，跳过', 'green')
                        alreadyAnswered = 1
                        break
                    } else {
                        logger(prefix + '已作答，重做模式下取消旧答案', 'blue')
                        $(_answerTmpArr[i]).parent().click()
                    }
                }
            }
            if (alreadyAnswered) return nextFast()
            getAnswer(_type, prompt).then(function (agrs) {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    let timuele = $timu.find('.mark_name')
                    timuele.html(timuele.html() + '<p></p>' + agrs)
                }
                let _multiOptions = []
                $.each(_answerTmpArr, function (i, t) {
                    _multiOptions.push(tidyStr($(t).html()))
                })
                let _matchedAny = false
                $.each(_answerTmpArr, function (i, t) {
                    if (agrs.indexOf(_multiOptions[i]) !== -1) {
                        _matchedAny = true
                        if (gget('GPTJsSetting.goodStudent') === 'true') {
                            $(_answerTmpArr[i]).parent().find('span').css('font-weight', 'bold')
                        } else {
                            let cls = $(_answerTmpArr[i]).parent().find('span').attr('class') || ''
                            if (cls.indexOf('check_answer_dx') === -1) {
                                setTimeout(function () { $(_answerTmpArr[i]).parent().click() }, 300)
                            }
                        }
                    }
                })
                // 如果精确匹配没有命中任何选项，尝试模糊匹配
                if (!_matchedAny) {
                    let fuzzyIndices = findFuzzyMatchMultiple(_multiOptions, agrs)
                    for (var fi = 0; fi < fuzzyIndices.length; fi++) {
                        (function (idx) {
                            if (gget('GPTJsSetting.goodStudent') === 'true') {
                                $(_answerTmpArr[idx]).parent().find('span').css('font-weight', 'bold')
                            } else {
                                let cls = $(_answerTmpArr[idx]).parent().find('span').attr('class') || ''
                                if (cls.indexOf('check_answer_dx') === -1) {
                                    setTimeout(function () { $(_answerTmpArr[idx]).parent().click() }, 300)
                                }
                            }
                        })(fuzzyIndices[fi])
                    }
                }
                logger(prefix + '自动答题成功', 'green')
                nextSoon()
            }).catch(function () { nextSoon() })
            break
        }
        case 2: {
            _textareaList = $timu.find('textarea[name^="answerEditor"]')
            if (!_textareaList || _textareaList.length === 0) {
                _textareaList = $timu.find('.subEditor textarea')
            }
            if (!_textareaList || _textareaList.length === 0) {
                logger(prefix + '未找到填空文本框，跳过', 'red')
                return nextSoon()
            }
            let isAnswered = false
            $.each(_textareaList, function (i, t) {
                let _id = $(t).attr('id') || $(t).attr('name')
                try {
                    if (_id && UE.getEditor(_id) && UE.getEditor(_id).getContent && UE.getEditor(_id).getContent() !== '') {
                        isAnswered = true
                    }
                } catch (e) { /* ignore */ }
            })
            if (isAnswered && !isRedoMode()) {
                logger(prefix + '已作答，跳过', 'green')
                return nextFast()
            }
            let prompt = buildPrompt({ type: '填空题', question: _question, answer_format: "用'|'分割多个答案" })
            getAnswer(_type, prompt).then(function (agrs) {
                let parts = (agrs || '').split('|')
                $.each(_textareaList, function (i, t) {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    let val = parts[i] !== undefined ? parts[i] : (parts[parts.length - 1] || '')
                    setTimeout(function () {
                        try { UE.getEditor(_id).setContent(val) } catch (e) { /* ignore */ }
                    }, 300 + i * 200)
                })
                logger(prefix + '自动答题成功', 'green')
                nextSoon()
            }).catch(function () { nextSoon() })
            break
        }
        case 3: {
            _answerTmpArr = $timu.find('.answerBg .answer_p')
            if (!_answerTmpArr || _answerTmpArr.length === 0) {
                logger(prefix + '未找到判断选项，跳过', 'red')
                return nextSoon()
            }
            $.each(_answerTmpArr, function (i, t) { _a.push($(t).text().trim()) })
            for (let i = 0; i < _answerTmpArr.length; i++) {
                let cls = $(_answerTmpArr[i]).parent().find('span').attr('class') || ''
                if (cls.indexOf('check_answer') !== -1) {
                    if (!isRedoMode()) {
                        logger(prefix + '已作答，跳过', 'green')
                        alreadyAnswered = 1
                    } else {
                        logger(prefix + '已作答，重做模式下重新作答', 'blue')
                        $(_answerTmpArr[i]).parent().click()
                    }
                    break
                }
            }
            if (alreadyAnswered) return nextFast()
            let prompt = buildPrompt({ type: '判断题', question: _question, answer_format: "只回答正确或错误" })
            getAnswer(_type, prompt).then(function (agrs) {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    let timuele = $timu.find('.mark_name')
                    timuele.html(timuele.html() + '<p></p>' + agrs)
                }
                let judgeResult = parseJudgeAnswer(agrs)
                let _i = judgeResult !== null ? findJudgeOptionIndex(_a, judgeResult === 'true') : -1
                if (_i === -1) {
                    logger(prefix + '答案匹配出错，跳过', 'red')
                    return nextSoon()
                }
                setTimeout(function () {
                    let cls = $(_answerTmpArr[_i]).parent().find('span').attr('class') || ''
                    if (cls.indexOf('check_answer') === -1) {
                        if (gget('GPTJsSetting.goodStudent') === 'true') {
                            $(_answerTmpArr[_i]).parent().find('span').css('font-weight', 'bold')
                        } else {
                            $(_answerTmpArr[_i]).parent().click()
                        }
                    }
                    logger(prefix + '自动答题成功', 'green')
                    nextSoon()
                }, 300)
            }).catch(function () { nextSoon() })
            break
        }
        case 4: {
            let _answerEle = findAnswerTextareas($timu)
            if (!_answerEle || _answerEle.length === 0) {
                logger(prefix + '未找到答题文本框，跳过', 'red')
                return nextSoon()
            }
            let isAnswered = false
            $.each(_answerEle, function (i, t) {
                let _id = $(t).attr('id') || $(t).attr('name')
                try {
                    if (_id && UE.getEditor(_id) && UE.getEditor(_id).getContent && UE.getEditor(_id).getContent() !== '') {
                        isAnswered = true
                    }
                } catch (e) { /* ignore */ }
            })
            if (isAnswered && !isRedoMode()) {
                logger(prefix + '已作答，跳过', 'green')
                return nextFast()
            }
            let prompt = buildPrompt({ type: typeName || '简答题', question: _question, answer_format: "用50字简要回答" })
            getAnswer(_type, prompt).then(function (agrs) {
                $.each(_answerEle, function (i, t) {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    setTimeout(function () {
                        try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                    }, 300 + i * 200)
                })
                logger(prefix + '自动答题成功', 'green')
                nextSoon()
            }).catch(function () { nextSoon() })
            break
        }
        case 5: {
            let _answerEle = findAnswerTextareas($timu)
            if (!_answerEle || _answerEle.length === 0) {
                logger(prefix + '未找到答题文本框，跳过', 'red')
                return nextSoon()
            }
            // 已作答检测
            let isAnswered5 = false
            $.each(_answerEle, function (i, t) {
                let _id = $(t).attr('id') || $(t).attr('name')
                try {
                    if (_id && UE.getEditor(_id) && UE.getEditor(_id).getContent && UE.getEditor(_id).getContent() !== '') {
                        isAnswered5 = true
                    }
                } catch (e) { /* ignore */ }
            })
            if (isAnswered5 && !isRedoMode()) {
                logger(prefix + '已作答，跳过', 'green')
                return nextFast()
            }
            let prompt = buildPrompt({ type: typeName || '写作题', question: _question, answer_format: "用英文根据题目进行写作" })
            getAnswer(_type, prompt).then(function (agrs) {
                $.each(_answerEle, function (i, t) {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    setTimeout(function () {
                        try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                    }, 300 + i * 200)
                })
                logger(prefix + '自动答题成功', 'green')
                nextSoon()
            }).catch(function () { nextSoon() })
            break
        }
        case 6: {
            let _answerEle = findAnswerTextareas($timu)
            if (!_answerEle || _answerEle.length === 0) {
                logger(prefix + '未找到答题文本框，跳过', 'red')
                return nextSoon()
            }
            // 已作答检测
            let isAnswered6 = false
            $.each(_answerEle, function (i, t) {
                let _id = $(t).attr('id') || $(t).attr('name')
                try {
                    if (_id && UE.getEditor(_id) && UE.getEditor(_id).getContent && UE.getEditor(_id).getContent() !== '') {
                        isAnswered6 = true
                    }
                } catch (e) { /* ignore */ }
            })
            if (isAnswered6 && !isRedoMode()) {
                logger(prefix + '已作答，跳过', 'green')
                return nextFast()
            }
            let prompt = buildPrompt({ type: typeName || '翻译题', question: _question, answer_format: "中文英文互译" })
            getAnswer(_type, prompt).then(function (agrs) {
                $.each(_answerEle, function (i, t) {
                    let _id = $(t).attr('id') || $(t).attr('name')
                    setTimeout(function () {
                        try { var _ue = UE.getEditor(_id); _ue.setContent(agrs); ueSync(_ue); } catch (e) { /* ignore */ }
                    }, 300 + i * 200)
                })
                logger(prefix + '自动答题成功', 'green')
                nextSoon()
            }).catch(function () { nextSoon() })
            break
        }
        default: {
            logger(prefix + '无法处理此题型: ' + typeName + '，跳过', 'red')
            nextSoon()
        }
    }
}

function refreshCourseList() {
    let _p = parseUrlParams()
    return new Promise((resolve, reject) => {
        $.ajax({
            url: _l.protocol + '//' + _l.host + '/mycourse/studentstudycourselist?courseId=' + _p['courseid'] + '&chapterId=' + _p['knowledgeid'] + '&clazzid=' + _p['clazzid'] + '&mooc2=1',
            type: 'GET',
            dateType: 'html',
            success: function (res) {
                resolve(res)
            }
        })
    })

}

var _ne21ThinkingCount = 0;
function showThinking() {
    _ne21ThinkingCount++;
    if (_ne21ThinkingCount === 1) {
        $('#ne-21thinking', zerrorGetDocument()).addClass('ne21-active');
    }
}
function hideThinking() {
    if (_ne21ThinkingCount > 0) _ne21ThinkingCount--;
    if (_ne21ThinkingCount === 0) {
        $('#ne-21thinking', zerrorGetDocument()).removeClass('ne21-active');
    }
}

// 构造结构化提示词，使 AI 能更精确地理解题目并回答。
// 入参 opts:
//   - type:          题型(如 单选题/多选题/判断题/填空题/简答题/写作题/翻译题)
//   - question:      题干
//   - options:       选项数组(可选)
//   - answer_format: 答案格式说明(可选,如 "用'|'分割多个答案"、"只回答正确或错误")
// 返回 { payload, display }:
//   - payload: 发送给 AI 的 JSON 字符串(更精确,便于 AI 解析)
//   - display: 用于用户日志展示的简洁文本(仅含题干与选项,不含题型/答案格式等元信息)
function buildPrompt(opts) {
    opts = opts || {}
    let q = opts.question != null ? String(opts.question) : ''
    let payloadObj = {}
    if (opts.type) payloadObj.type = String(opts.type)
    if (opts.answer_format) payloadObj.answer_format = String(opts.answer_format)
    payloadObj.question = q
    if (Array.isArray(opts.options) && opts.options.length > 0) {
        payloadObj.options = opts.options.map(function (s) { return String(s == null ? '' : s).trim() })
    }
    let payload = JSON.stringify(payloadObj, null, 2)
    let display = q
    if (payloadObj.options && payloadObj.options.length) {
        display += '\n' + payloadObj.options.join(' | ')
    }
    return { payload: payload, display: display }
}

// AI答案后处理：去除引导语、序号、标点后缀等


// 从 buildPrompt 的 JSON payload 中提取题库需要的 title/options/type
function buildZePayload(_t, _payload, _display) {
    var title = _display || _payload || '';
    var options = '';
    try {
        var obj = JSON.parse(_payload || '{}');
        if (obj.question) title = String(obj.question).trim();
        if (Array.isArray(obj.options)) options = obj.options.map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean).join('|');
    } catch (e) {
        // 兼容旧字符串调用：无法解析时使用 display/payload 作为题干，options 留空
    }
    return {
        title: String(title || '').replace(/^\s*[\.、]\s*/, '').trim(),   // 题号 "1." 渲染残留的 ". " 会破坏题库精确匹配，统一去
        options: String(options || '').trim(),
        type: String(_t)
    };
}

function cleanupAiAnswer(questionType, answerText, questionText) {
    let answer = String(answerText || '').trim();
    answer = answer.replace(/^```[\w-]*\s*/, '').replace(/```$/, '').trim();
    answer = answer.replace(/^[A-ZＡ-Ｚ]\s*[\.．、:：]?\s*/i, '').trim();
    answer = answer.replace(/^(答案|回答|答|结果)\s*[：:]\s*/i, '').trim();
    if (String(questionType) === '4') {
        answer = answer.replace(/^第[一二三四五六七八九十百千万0-9]+个问题\s*[：:]\s*/i, '')
            .replace(/^(就是|即|因此|所以|故|应为|应该是)\s*/i, '')
            .replace(/[。．]+$/g, '').trim();
    }
    return answer;
}

// ═══════════════════════════════════════════════════════════════════
// 本地题库缓存 — md5 哈希问题，命中直接返回，未命中 AI 答题后存入
// ═══════════════════════════════════════════════════════════════════
var QUESTION_BANK_KEY = 'GPTJsQuestionBank';
var QUESTION_BANK_MAX = 5000;  // 最多缓存 5000 题

function isQuestionBankEnabled() {
    var stored = gget('GPTJsSetting.questionBank');
    if (stored !== null) return stored === 'true';
    return true;  // 默认开启
}

function getQuestionBank() {
    try { return JSON.parse(GM_getValue(QUESTION_BANK_KEY, '{}')); }
    catch(e) { return {}; }
}

function saveQuestionBank(bank) {
    // 超过上限时删除最旧的条目
    var keys = Object.keys(bank);
    if (keys.length > QUESTION_BANK_MAX) {
        keys.sort(function(a, b) { return bank[a].t - bank[b].t; });
        for (var i = 0; i < keys.length - QUESTION_BANK_MAX; i++) {
            delete bank[keys[i]];
        }
    }
    try { GM_setValue(QUESTION_BANK_KEY, JSON.stringify(bank)); }
    catch(e) { logger('题库存储失败，可能容量已满', 'red'); }
}

function questionHash(_t, _payload) {
    return _md5(String(_t) + '|' + String(_payload).replace(/\s+/g, ' ').trim());
}

function questionBankLookup(_t, _payload) {
    var key = questionHash(_t, _payload);
    var bank = getQuestionBank();
    var entry = bank[key];
    if (entry) {
        // 更新命中统计
        entry._hits = (entry._hits || 0) + 1;
        entry._lastHit = Date.now();
        saveQuestionBank(bank);
        return entry.a;
    }
    return null;
}

function questionBankSave(_t, _payload, _answer) {
    var key = questionHash(_t, _payload);
    var bank = getQuestionBank();
    bank[key] = { a: _answer, t: Date.now(), _hits: 0 };
    saveQuestionBank(bank);
}

function getBankStats() {
    var bank = getQuestionBank();
    var keys = Object.keys(bank);
    var totalHits = 0;
    for (var i = 0; i < keys.length; i++) {
        totalHits += (bank[keys[i]]._hits || 0);
    }
    return { total: keys.length, hits: totalHits };
}

function clearQuestionBank() {
    GM_setValue(QUESTION_BANK_KEY, '{}');
}

// ═══════════════════════════════════════════════════════════════════
// Ze 题库集成
// ═══════════════════════════════════════════════════════════════════

// Ze 题库查询

// ZError/在这学登录集成：复用官网“验证码 + 轮询”登录逻辑
function zerrorGetDocument() {
    try {
        if (top && top.document) return top.document;
    } catch (e) {}
    return document;
}

function zeQuery(title, options, type) {
 return new Promise(function(resolve) {
 GM_xmlhttpRequest({
 method: 'POST',
 url: 'https://tiku.bashijiuhou.com/api/query',
 headers: {
 'Content-Type': 'application/json',
 'Authorization': 'Bearer ' + _tikuToken
 },
 data: JSON.stringify({
 title: title || '',
 options: options || '',
 type: type
 }),
 timeout: 8000,
 onload: function(response) {
 try {
 var res = JSON.parse(response.responseText);
 if (res.code === 0 && res.data) {
 var answer = res.data;
 if (typeof answer === 'object') {
 if (typeof answer.data === 'string' && answer.data.trim()) answer = answer.data.trim();
 else if (Array.isArray(answer.data) && answer.data.length) answer = answer.data.join('|');
 else if (answer.answer && String(answer.answer).trim()) answer = String(answer.answer).trim();
 else answer = JSON.stringify(answer);
 }
 if (typeof answer === 'string') answer = answer.trim();
 // 统一多选分隔符：| → #
 answer = answer.replace(/\s*\|\s*/g, '#');
 // 判断题合法答案白名单：对/错/正确/错误 本身就是答案，不能被异常词黑名单误杀
 var isJudgmentAnswer = /^(对|错|正确|错误|√|×|T|F|true|false|正确答案|错误答案)$/i.test(answer.trim());
 if (answer && (isJudgmentAnswer || !/解析失败|请求体|未找到|不存在|error|错误/i.test(answer))) {
 resolve({hit: true, answer: answer});
 } else {
 resolve({hit: false, msg: '未找到答案'});
 }
 } else {
 resolve({hit: false, msg: res.msg || '未找到答案'});
 }
 } catch (e) {
 resolve({hit: false, msg: '响应解析失败'});
 }
 },
 onerror: function() { resolve({hit: false, msg: '网络失败'}); },
 ontimeout: function() { resolve({hit: false, msg: '超时'}); }
 });
 });
}

// 将答案回写到自建题库
function tikuSaveAnswer(title, options, type, answer, confidence) {
 try {
 // 判断题(type=3)入库答案统一归一为"对/错"（AI 记"正确/错误"与公布页"对/错"是同一答案的写法差异）
 if (String(type) === '3' && answer) answer = normalizeJudgeAnswer(answer);
 GM_xmlhttpRequest({
 method: 'POST',
 url: 'https://tiku.bashijiuhou.com/api/upsert',
 headers: {
 'Content-Type': 'application/json',
 'Authorization': 'Bearer ' + _tikuToken
 },
 data: JSON.stringify({
 title: title || '',
 options: options || '',
 type: type,
 answer: answer,
 confidence: confidence || 'model',
 platform: 'chaoxing'
 }),
 timeout: 5000,
 onload: function() {},
 onerror: function() {},
 ontimeout: function() {}
 });
 } catch(e) {}
}

// ═══════════════════════════════════════════════════════════════════
// 答题核对模式 — 提交后不自动跳转，从"答题详情"页抓取公布的正确答案，
// 与自建题库逐一比对，不同则用公布答案修正题库（置信度标记为"根据答案修改"）
// ═══════════════════════════════════════════════════════════════════

function isCheckAnswerEnabled() {
    var v = gget('GPTJsSetting.checkAnswer');
    if (v !== null) return v === 'true';
    return false;
}

// 从 DOM 中提取一题的题干文本(去选项、去题号、去括号题型/分数)
function extractQuestionTitle($block, typeName) {
    var title = '';
    try {
        title = $block.find('.Py-m1-title').first().text() ||
                $block.find('.Zy_TItle').first().text() ||
                $block.find('h3').first().text() ||
                $block.text() || '';
    } catch (e) {}
    var cleaned = String(title).replace(/&nbsp;/g, '').replace(/\u200B/g, '');
    // 去掉题型标记：【单选题】 / [单选题] / [Single Choice]（新旧两种括号）
    var hadTypeMark = false;
    cleaned = cleaned.replace(/[【\[]\s*[^【】\[\]]*?\s*[】\]]/, function () { hadTypeMark = true; return ' '; });
    if (hadTypeMark) {
        // 新版题型序号是独立 <i> 渲染（如 "1【Single Choice】xxx"），紧邻题型标记的孤立题号直接去
        cleaned = cleaned.replace(/^\s*\d+\s*/, '');
        // 题号渲染为 "1." / "1、" 时上一条只去数字，只剩 ". " 残留 → 一并去掉
        cleaned = cleaned.replace(/^\s*[\.、]\s*/, '');
    }
    return cleaned
        .replace(/\[.*?题\]\s*\n?\s*/, '')   // 去掉 [单选题] 等
        .replace(/^\s*\d+[\.、]\s*/, '')      // 去掉题号
        .replace(/\s*（[\d.]+分）\s*$/, '')    // 去掉分值
        .replace(/\s+/g, ' ').trim();
}

// 从一题 block 中抓取"公布的正确答案"文本。策略：查找带 right/正确/答对 标记的元素。
function extractPublishedCorrectAnswer($block) {
    var out = '';
    try {
        // 新版已批阅页(mooc2)：答错 → .correctAnswerBx .correctAnswer .answerCon（"Right answer：B"）
        var $ca = $block.find('.correctAnswerBx .correctAnswer .answerCon').first();
        if ($ca && $ca.length) {
            var t = tidyStr($ca.text()).trim();
            if (t) out = t;
        }
        // 答对(dui/半对bandui)不展示正确答案 → My Answer 即公布答案（同样可核对修正题库）
        if (!out && $block.find('.marking_dui, .marking_bandui').length) {
            var $ma = $block.find('.myAnswerBx .myAnswer .answerCon').first();
            if ($ma && $ma.length) {
                var mt = tidyStr($ma.text()).trim();
                if (mt) out = mt;
            }
        }
        // 常见标记：li.bool / .right / .true / .correct / 或 文本含"正确答案"/"答案："
        var marked = $block.find('.bool.right, li.right, li.true, li.correct, li.bool, .answerList li, .mark, .correctAnswer, .rightAnswer, .choose_answer');
        if (marked && marked.length) {
            var texts = [];
            marked.each(function (i, el) {
                var $el = $(el);
                var hasRight = $el.hasClass('right') || $el.hasClass('true') || $el.hasClass('correct') || $el.hasClass('bool');
                // 需要带 .right/.true/.correct/.bool 标记，否则不加
                if (!hasRight) return;
                texts.push(tidyStr($el.text()).replace(/^[A-Z]\s*[\n.．、]*\s*/, '').trim());
            });
            if (texts.length) out = texts.join('#');
        }
        if (!out) {
            // 兜底：text 含 正确答案：
            var m = $block.text().match(/正确答案\s*[:：]?\s*(.{1,200})/);
            if (m && m[1]) out = m[1].trim();
        }
    } catch (e) {}
    return out;
}

// 解析整份"答题详情"结果页，返回题目列表 [{title, options, type, published}]
function parseAnswerDetailPage($scope) {
    var questions = [];
    if (!$scope || !$scope.length) return questions;
    var $blocks = $scope.find('.Py-mian1, .TiMu, .questionLi, .timuItem');
    if (!$blocks || !$blocks.length) return questions;
    $blocks.each(function (i, el) {
        var $b = $(el);
        var full = ($b.find('.Py-m1-title').html() || $b.find('.Zy_TItle').html() || $b.html() || '');
        var typeName = String(full).match(/[【\[](.*?)[】\]]/);   // 兼容【单选题】和 [Single Choice]
        typeName = typeName ? typeName[1].trim() : '';
        var _type = ({
            单选: 0, 单选题: 0, 多选: 1, 多选题: 1, 填空: 2, 填空题: 2, 判断: 3, 判断题: 3, 是非: 3, 是非题: 3, 简答: 4, 简答题: 4, 问答: 4, 问答题: 4, 名词解释: 4, 论述: 4, 论述题: 4, 计算: 4, 计算题: 4, 分录: 4, 资料: 4, 作图: 4, 其它: 4, 其他: 4, 阅读理解: 4, 阅读: 4, 完形: 4, 完形填空: 4, 综合: 4, 综合题: 4, 写作: 5, 写作题: 5, 翻译: 6, 翻译题: 6,
            'Single Choice': 0, 'Multiple Choice': 1, 'Fill in the blank': 2, 'Fill in Blank': 2, 'True or false': 3, 'True or False': 3, 'Judgment': 3, 'Short answer': 4, 'Short Answer': 4, 'Essay': 4, 'Comprehensive': 4
        })[typeName];
        var title = extractQuestionTitle($b, typeName);
        if (!title) return;
        // options
        var options = [];
        $b.find('.Zy_ulTop li, .answerList li, .singleChoice li, .multiChoice li, .pdSide li, .clearfix li').each(function (i, o) {
            var t = tidyStr($(o).text()).trim();
            if (t) options.push(t);
        });
        var published = extractPublishedCorrectAnswer($b);
        questions.push({
            title: title,
            options: options,
            type: _type === undefined ? '' : _type,
            typeName: typeName || '',
            published: published
        });
    });
    return questions;
}

// 测验题面在多层嵌套 iframe 里：外层任务 iframe → ananas 壳(ananas/modules/work/index.html，只有弹窗模板)
// → #frame_content(/mooc-ans/api/work?api=1&workId=...，真正的题面)。
// 传入的 doc 若是壳层(本层无题目容器)，则钻到题面层；本层已有题面则原样返回。
function deepenWorkDoc($doc) {
    try {
        if (!$doc || !$doc.length) return $doc;
        if ($doc.find('.TiMu, .Py-mian1, .questionLi, .timuItem').length) return $doc;
        var $fc = $doc.find('#frame_content');
        if ($fc.length && $fc.contents && $fc.contents().length) return $fc.contents();
        var $subs = $doc.find('iframe');
        for (var i = 0; i < $subs.length; i++) {
            try {
                var $c = $($subs[i].contentDocument);
                if ($c.length && $c.find('.TiMu, .Py-mian1, .questionLi, .timuItem').length) return $c;
            } catch (e) {}
        }
    } catch (e) {}
    return $doc;
}

// PC 版：已完成测验的壳 iframe 不会自己显示详情页，需像手机版一样换成 phone 详情页。
// 参数从壳层 src / 内层 #frame_content src 提取（workId/courseId/clazzId/knowledgeId/jobId/enc）。
function buildPhoneWebFromIframe(workIframe) {
    try {
        if (!workIframe || !workIframe.length) return '';
        var sources = [String($(workIframe).attr('src') || '')];
        try {
            var $fc = $(workIframe).contents().find('#frame_content');
            if ($fc.length) sources.push(String($fc.attr('src') || ''));
        } catch (e) {}
        var params = {};
        for (var s = 0; s < sources.length; s++) {
            var qs = sources[s].split('?')[1] || '';
            var kvs = qs.split('&');
            for (var k = 0; k < kvs.length; k++) {
                var p = kvs[k].split('=');
                if (p.length >= 2 && p[0]) params[p[0]] = p.slice(1).join('=');
            }
        }
        var jobId = params['jobId'] || params['jobid'] || '';
        var workId = params['workId'] || params['workid'] || jobId.replace('work-', '');
        if (!workId || workId === 'work-') return '';
        return _l.protocol + '//' + _l.host + '/work/phone/work?workId=' + workId
            + '&courseId=' + (params['courseId'] || params['courseid'] || (_defaults && _defaults['courseid']) || '')
            + '&clazzId=' + (params['clazzId'] || params['clazzid'] || (_defaults && _defaults['clazzId']) || '')
            + '&knowledgeId=' + (params['knowledgeId'] || params['knowledgeid'] || (_defaults && _defaults['knowledgeid']) || '')
            + '&jobId=' + (jobId || ('work-' + workId))
            + '&enc=' + (params['enc'] || '');
    } catch (e) { return ''; }
}

// 公布答案(字母如 B / ABC，或已是文本) → 选项文本，与题库保存格式一致（防选项换位错位）
function publishedToOptionText(pub, options) {
    var s = String(pub || '').trim();
    if (!s) return s;
    if (!/^[A-Za-z#、,，\s]+$/.test(s)) return s;   // 已是文本，原样返回
    var letters = s.split(/[#,、,，\s]+/).join('').split('');
    var texts = [];
    for (var i = 0; i < letters.length; i++) {
        var L = letters[i].toUpperCase();
        var idx = L.charCodeAt(0) - 65;   // A=0
        var opt = (options && options[idx] != null) ? String(options[idx]) : '';
        opt = opt.replace(/^[A-Za-z]\s*[.．、:：]?\s*/, '').trim();
        texts.push(opt || L);
    }
    return texts.join('#');
}

// 判断题答案归一化：AI 答题入库记"正确/错误"，公布页显示"对/错"（另有√/×/T/F等变体），
// 语义相同但字符串不同，直接比对会每次核对都误判"答案不同"而复写题库。统一归一为 对/错。
function normalizeJudgeAnswer(s) {
    var t = String(s || '').trim().replace(/[。．.;；\s]+$/g, '');
    if (!t) return t;
    var low = t.toLowerCase();
    if (/^(对|是|正确|√|t|true|ri|right|yes)$/.test(low)) return '对';
    if (/^(错|否|错误|×|x|f|false|wr|wrong|no)$/.test(low)) return '错';
    return t;
}

// 判断题类型识别（q.type 可能未知，兜底看 typeName 文本）
function isJudgmentQuestion(q) {
    if (q.type === 3) return true;
    var tn = String(q && q.typeName || '');
    return /判断|是非|true\s*or\s*false|judgment/i.test(tn);
}

// 主流程：抓到答题详情页后，逐题核对 tiku，不同则修正
async function verifyQuestionBankFromResultPage($scope) {
    if (!isCheckAnswerEnabled()) return;
    $scope = deepenWorkDoc($scope);
    var questions = parseAnswerDetailPage($scope);
    if (!questions.length) {
        // 诊断：打印已完成测验页的实际结构，便于调整选择器（不依赖控制台，直接进浮窗日志）
        var d = { TiMu: 0, Py_mian1: 0, questionLi: 0, timuItem: 0, pdSide: 0, Zy_TItle: 0, answerLi: 0, keyLi: 0, otherAns: 0 };
        var structure = [];
        try {
            if ($scope && $scope.length) {
                d.TiMu = $scope.find('.TiMu').length;
                d.Py_mian1 = $scope.find('.Py-mian1').length;
                d.questionLi = $scope.find('.questionLi').length;
                d.timuItem = $scope.find('.timuItem').length;
                d.pdSide = $scope.find('.pdSide').length;
                d.Zy_TItle = $scope.find('.Zy_TItle').length;
                d.answerLi = $scope.find('.answerList li').length;
                d.keyLi = $scope.find('ul.key li, .key li').length;
                d.otherAns = $scope.find('.choose_answer, .correctAnswer, .rightAnswer, .mark, .bool').length;
                // 结构摘要：.newTestCon 的直接子节点 tag.class
                var $nc = $scope.find('.newTestCon').first();
                (($nc.length ? $nc : $scope).children().each(function () {
                    var cn = (this.className || '').toString().replace(/\s+/g, ' ');
                    structure.push(this.tagName.toLowerCase() + '.' + cn.slice(0, 50));
                }));
                if (!structure.length) {
                    $scope.children().slice(0, 12).each(function () {
                        var cn = (this.className || '').toString().replace(/\s+/g, ' ');
                        structure.push(this.tagName.toLowerCase() + '.' + cn.slice(0, 50));
                    });
                }
                // 顺带把详情页 HTML 存一份到 GM 存储，方便完整排查
                try { gset('GPTJsSetting.debugResultHTML', (($nc.length ? $nc.html() : $scope.html()) || '').slice(0, 8000)); } catch (e) {}
            }
        } catch (e) {}
        logger('🔎 答题详情页未解析到题目。容器探测=' + JSON.stringify(d) + ' 结构→ ' + (structure.join(' | ') || '(空)'), 'orange');
        return;
    }
    logger('🔎 答题核对模式：解析到 ' + questions.length + ' 题，开始对比题库...', 'blue');
    var corrected = 0, matched = 0, noPub = 0, miss = 0;
    for (var i = 0; i < questions.length; i++) {
        var q = questions[i];
        if (!q.published) { noPub++; continue; }
        // 构造 payload(复用 buildZePayload)
        var payload = { question: q.title, options: q.options };
        var zePayload = buildZePayload(q.type, JSON.stringify(payload), q.title);
        var res = await zeQuery(zePayload.title, zePayload.options, zePayload.type);
        if (!res.hit || !res.answer) {
            // 失败诊断：打印原因(网络/超时/token/API msg) + 题干前段，便于定位（前8条防刷屏）
            miss++;
            if (miss <= 8) logger('⚠️ 第' + (i + 1) + '题 题库未命中[' + (res.msg || '未知') + '] type=' + zePayload.type + '：' + (q.title.length > 40 ? q.title.slice(0, 40) + '…' : q.title), 'yellow');
            // 未命中但有公布答案 → 自动入库（新增题目），下次查询即可命中
            var pubTextNew = publishedToOptionText(q.published, q.options);
            if (isJudgmentQuestion(q)) pubTextNew = normalizeJudgeAnswer(pubTextNew);   // 判断题统一记 对/错
            if (pubTextNew && zePayload.title) {
                tikuSaveAnswer(zePayload.title, zePayload.options, zePayload.type, pubTextNew, '根据答案修改');
                logger('📥 第' + (i + 1) + '题 题库未命中，已按公布答案入库：〔' + (q.title.length > 28 ? q.title.slice(0, 28) + '…' : q.title) + '〕 → ' + pubTextNew, 'blue');
            }
            continue;
        }
        var storedAns = String(res.answer).replace(/\s*#\s*/g, '#').trim();
        // 公布答案(字母) → 选项文本，与题库保存格式一致（防选项换位错位）
        var pubText = publishedToOptionText(q.published, q.options);
        // 判断题：题库存"正确/错误"、公布页记"对/错"等变体，归一化后再比较，
        // 语义相同视为一致，不再每次核对都复写题库
        var rawStored = storedAns, rawPub = pubText;
        if (isJudgmentQuestion(q)) {
            storedAns = normalizeJudgeAnswer(storedAns);
            pubText = normalizeJudgeAnswer(pubText);
        }
        var pubAnsNorm = String(pubText).replace(/\s*#\s*/g, '#').trim();
        matched++;
        if (storedAns !== pubAnsNorm) {
            // 公布答案与题库不同 → 用公布答案(选项文本)修正题库
            tikuSaveAnswer(zePayload.title, zePayload.options, zePayload.type, pubText, '根据答案修改');
            logger('✏️ 第' + (i + 1) + '题 题库答案与公布不同，已修正：〔' + (q.title.length > 28 ? q.title.slice(0, 28) + '…' : q.title) + '〕 ' + storedAns + ' → ' + pubText, 'green');
            corrected++;
        } else {
            logger('✅ 第' + (i + 1) + '题 题库答案与公布一致' + ((rawStored !== storedAns || rawPub !== pubText) ? '（写法不同已归一：' + rawStored + ' / ' + rawPub + '）' : ''), 'gray');
        }
    }
    logger('🔎 答案核对完成：共 ' + matched + ' 题命中题库，修正 ' + corrected + ' 题，未命中 ' + miss + ' 题，无公布答案 ' + noPub + ' 题。' + (corrected ? '(已按公布答案更新题库)' : (miss ? '(未命中原因见上方⚠️日志)' : '')), (miss && !matched) ? 'orange' : 'green');
    return corrected;
}


// ═══════════════════════════════════════════════════════════════════
async function getAnswer(_t, _q, retryCount = 0) {
    // 兼容: _q 既可为字符串(旧调用),也可为 buildPrompt() 返回的 { payload, display } 对象
    let _payload, _display
    if (_q && typeof _q === 'object' && (_q.payload != null || _q.display != null)) {
        _payload = _q.payload != null ? String(_q.payload) : ''
        _display = _q.display != null ? String(_q.display) : _payload
    } else {
        _payload = _q == null ? '' : String(_q)
        _display = _payload
    }
    let _qPrefix = ''
    if (_currentQuestionMeta) {
        var _m = _currentQuestionMeta
        _qPrefix = '第' + ((_m.index != null ? _m.index : -1) + 1)
        if (_m.total) _qPrefix += '/' + _m.total
        _qPrefix += '题 [' + (_m.typeName || '未知') + '] '
    }
    logger(_qPrefix + '题目:' + _display, 'pink')

 // === 自建题库查询（仅限首次尝试）===
 var zePayload = buildZePayload(_t, _payload, _display);
 var zeHitAnswer = null;
 if (retryCount === 0) {
 try {
 var zeRes = await zeQuery(zePayload.title, zePayload.options, zePayload.type);
 if (zeRes.hit) {
 logger(_qPrefix + '📚 自建题库命中: ' + zeRes.answer, 'green');
 // 添加修正按钮
 try {
 var _fixBtn = document.createElement('a');
 _fixBtn.textContent = ' ✏️修正';
 _fixBtn.style.cssText = 'color:#f59e0b;cursor:pointer;font-size:12px;text-decoration:underline;vertical-align:middle;';
 _fixBtn.title = '修正此题答案';
 (function(_t2, _op2, _tp2, _ans2){
 _fixBtn.addEventListener('click', function() {
 var newAns = prompt('修正答案（当前: ' + _ans2 + '）:', _ans2);
 if (newAns !== null && newAns.trim() && newAns.trim() !== _ans2) {
 tikuSaveAnswer(_t2, _op2, _tp2, newAns.trim(), 'human');
 logger(_qPrefix + '✅ 答案已修正为: ' + newAns.trim(), 'green');
 }
 });
 })(zePayload.title, zePayload.options, zePayload.type, zeRes.answer);
 var _logs = document.querySelectorAll('.ne21-log-entry');
 if (_logs.length) _logs[_logs.length-1].appendChild(_fixBtn);
 } catch(e){}
 zeHitAnswer = zeRes.answer;
                // 不直接 return，让后续逻辑判断是否需要 AI 补充
                // 对选择题：如果 Ze 答案能在选项中匹配到，直接返回；否则继续 AI
                if (String(_t) === '0' || String(_t) === '1' || String(_t) === '3') {
                    // 选择/多选/判断题：尝试匹配选项
                    var _optTexts = [];
                    try {
                        var _pObj = JSON.parse(_payload || '{}');
                        if (Array.isArray(_pObj.options)) _optTexts = _pObj.options.map(function(o){return String(o||'').trim()});
                    } catch(e){}
                    if (_optTexts.length > 0) {
                        var _bestIdx;
                        if (String(_t) === '1') {
                            // 多选题：题库答案是 # 分隔的多段，逐段在选项中找匹配，任一段命中即用题库答案
                            // （整串 vs 单个选项的相似度必然低，会误判回退AI）
                            var _parts = zeHitAnswer.split('#');
                            var _anyHit = false;
                            for (var _pi = 0; _pi < _parts.length; _pi++) {
                                if (_parts[_pi].trim() && findBestFuzzyMatch(_optTexts, _parts[_pi].trim(), 0.4) >= 0) { _anyHit = true; break; }
                            }
                            _bestIdx = _anyHit ? 0 : -1;
                        } else {
                            _bestIdx = findBestFuzzyMatch(_optTexts, zeHitAnswer, 0.4);
                        }
                        if (_bestIdx >= 0) {
                            return zeHitAnswer; // 匹配成功，直接用 Ze 答案
                        }
                        logger(_qPrefix + '📚 自建题库答案与选项不匹配，回退AI答题', 'orange');
                    } else {
                        return zeHitAnswer; // 无选项时直接返回（判断题等）
                    }
                } else {
                    // 填空/简答：直接返回 Ze 答案
                    return zeHitAnswer;
                }
            }
        } catch (e) {
            // Ze 查询出错，继续走 AI
        }
    }
    let _thinkingHtml = '<span class="ne21-log-spinner"></span>AI 思考中<span class="ne21-log-dots"><i></i><i></i><i></i></span>' + (retryCount > 0 ? '（第' + (retryCount + 1) + '次）' : '')
    let $thinkingLog = logger(_thinkingHtml, 'gray')
    return new Promise((resolve, reject) => {
        let requestCompleted = false;
        let longWaitTimer = null;

        // 按用户设置的搜题间隔节流
        let _intervalSec = parseInt(gget('GPTJsSetting.reqIntervalTime'), 10)
        if (!isFinite(_intervalSec) || _intervalSec < 0) _intervalSec = (setting && setting.reqIntervalTime) || 0
        let _intervalMs = Math.min(60000, _intervalSec * 1000)
        let _nowTs = Date.now()
        let _waitMs = Math.max(0, _ne21NextAiAllowedAt - _nowTs)
        _ne21NextAiAllowedAt = Math.max(_nowTs, _ne21NextAiAllowedAt) + _intervalMs
        if (_waitMs > 0) {
            updateLogEntry($thinkingLog, '搜题间隔限制，等待 ' + Math.round(_waitMs / 1000) + 's 后发起请求...', 'gray')
        }

        longWaitTimer = setTimeout(() => {
            if (!requestCompleted) {
                requestCompleted = true;
                updateLogEntry($thinkingLog, '请求超过5分钟未响应，正在重新发起请求...（第' + (retryCount + 1) + '次重试）', 'orange')
                if (retryCount < 3) {
                    getAnswer(_t, _q, retryCount + 1).then(resolve).catch(reject)
                } else {
                    logger('重试次数已用尽，跳过此题', 'red')
                    reject({ 'c': 0 })
                }
            }
        }, 300000 + _waitMs);

        setTimeout(function () {
        if (requestCompleted) return;

        if (_waitMs > 0) {
            let _resumeHtml = '<span class="ne21-log-spinner"></span>AI 思考中<span class="ne21-log-dots"><i></i><i></i><i></i></span>' + (retryCount > 0 ? '（第' + (retryCount + 1) + '次）' : '')
            updateLogEntry($thinkingLog, _resumeHtml, 'gray')
        }

        // 旧模型名映射（向后兼容）
var _modelCompat = { 'gemini-3.8-flash-high': 'gemini-3.8-flash-tiered', 'gemini-3.5-flash': 'gemini-3-flash', 'claude-sonnet-4-6': 'gemini-3.8-flash-tiered', 'claude-opus-4-6-thinking': 'gemini-3.8-flash-tiered', 'z-ai/glm-5.3-flash': 'gemini-3.8-flash-tiered', 'z-ai/glm-5.1': 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'glm-4-flash': 'gemini-3.8-flash-tiered', 'glm-5': 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'deepseek-ai/deepseek-v4.1-flash': 'gemini-3.8-flash-tiered', 'deepseek-ai/deepseek-v4-flash': 'gemini-3.8-flash-tiered', 'deepseek-ai/deepseek-v4-flash-0731': 'gemini-3.8-flash-tiered', 'deepseek-default': 'gemini-3.8-flash-tiered', 'deepseek-expert': 'gemini-3.8-flash-tiered', 'deepseek-reasoner': 'gemini-3.8-flash-tiered', 'gpt-oss-120b-medium': 'gemini-3.8-flash-tiered', 'openai/gpt-oss-120b:free': 'gemini-3.8-flash-tiered', 'openai/gpt-oss-20b': 'gemini-3.8-flash-tiered', 'nvidia/nemotron-3-super-120b-a12b': 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia/nemotron-3-ultra-550b-a55b': 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'meta/llama-3.2-11b-vision-instruct': 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'meta/llama-3.2-90b-vision-instruct': 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'qwen/qwen3-32b': 'gemini-3.8-flash-tiered', 'moonshotai/kimi-k2.6': 'moonshotai/kimi-k3.1-pro', 'minimaxai/minimax-m2.7': 'minimaxai/minimax-m3.1-flash' };
 let _model = gget('GPTJsSetting.model') || _defaultModel;
 _model = _modelCompat[_model] || _model;

 // 默认 key 仅允许默认模型，其他模型需要用户自填 key
 var _defaultApiKey = setting.apiKey;
 var _userApiKey = gget('GPTJsSetting.apiKey') || '';
 var _allowedDefaultModels = ['gemini-3.8-flash-tiered', 'gemini-4-hydrogen-xhigh', 'gemini-3-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'moonshotai/kimi-k3.1-pro', 'minimaxai/minimax-m3.1-flash', 'stepfun-ai/step-5-preview', 'poolside/laguna-xs-2.1', 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia/nemotron-3.5-lightning-30b-a3b', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'nvidia/nemotron-3.5-bolt-e4b'];
 if (!_allowedDefaultModels.includes(_model) && !_userApiKey) {
 logger('当前模型「' + _model + '」需要填写你自己的 API Key，默认 Key 仅限默认模型使用，跳过', 'red');
 setTimeout(switchMission, 2000);
 return;
 }
 let questionTypeLabels = { '0': '单选题', '1': '多选题', '2': '填空题', '3': '判断题', '4': '简答题' };
        let questionTypeLabel = questionTypeLabels[String(_t)] || '未知题型';

        let systemPrompt = '你是一个学习通作业考试助手。请严格按照以下规则回答：\n' +
            '1. 单选题：只回答选项的文本内容（不含A/B/C/D字母），不要解释\n' +
            '2. 多选题：用"#"分割多个答案，每个答案只写选项文本内容\n' +
            '3. 填空题：用"|"分割多个空的答案\n' +
            '4. 判断题：只回答"正确"或"错误"\n' +
            '5. 简答题：只输出可直接填入答题框的最终答案，不超过50字\n' +
            '6. 只输出答案本身，不要有任何前缀、解释或多余内容';

        let userPrompt = '题型：' + questionTypeLabel + '\n' + _payload;
        if (String(_t) === '4') {
            userPrompt += '\n请直接给出可填写的最终答案，不要使用序号、冒号、引导句或解释。';
        }

        GM_xmlhttpRequest({
            method: 'POST',
            url: _host + '/v1/chat/completions',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + _apiKey
            },
            data: JSON.stringify({
                model: _model,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ],
                temperature: 0.3,
                max_tokens: 1024
            }),
            timeout: 120000,
            onload: function (xhr) {
                if (requestCompleted) {
                    logger('收到已超时请求的响应，已忽略', 'gray')
                    return;
                }

                requestCompleted = true;
                clearTimeout(longWaitTimer);

                try {
                    var obj = $.parseJSON(xhr.responseText);
                } catch (e) {
                    updateLogEntry($thinkingLog, '响应解析失败: ' + xhr.responseText.substring(0, 200), 'red')
                    reject({ 'c': 0 })
                    return;
                }

                if (xhr.status == 200) {
                    try {
                        var _answer = obj.choices[0].message.content.trim();
                        _answer = cleanupAiAnswer(_t, _answer, _payload);
 if (_answer) {
 updateLogEntry($thinkingLog, "答案:" + _answer, 'purple')
 // AI 答题成功，回写到自建题库
 if (zePayload && zePayload.title) {
 tikuSaveAnswer(zePayload.title, zePayload.options, zePayload.type, _answer);
 }
 resolve(_answer)
                        } else {
                            updateLogEntry($thinkingLog, 'AI返回空答案', 'red')
                            reject({ 'c': 0 })
                        }
                    } catch (e) {
                        updateLogEntry($thinkingLog, '解析AI回复失败: ' + JSON.stringify(obj).substring(0, 200), 'red')
                        reject({ 'c': 0 })
                    }
                } else if (xhr.status == 401) {
                    updateLogEntry($thinkingLog, 'API认证失败(401)，请检查API Key配置', 'red')
                    _ne21ManualPause = true
                    logger('AI API Key 鉴权失败(401)，脚本已暂停，请检查设置中的 API Key', 'red')
                    reject({ 'c': 401 })
                } else if (xhr.status == 429 || xhr.status == 500 || xhr.status == 503) {
                    // 429/500/503 多为上游限流，退避重试而非直接放弃
                    if (retryCount < 3) {
                        var _backoffMs = [2000, 5000, 10000][Math.min(retryCount, 2)];
                        updateLogEntry($thinkingLog, '服务器繁忙(' + xhr.status + ')，' + (_backoffMs / 1000) + 's 后自动重试（第' + (retryCount + 2) + '/4 次）...', 'orange')
                        setTimeout(function () {
                            getAnswer(_t, _q, retryCount + 1).then(resolve).catch(reject)
                        }, _backoffMs);
                    } else {
                        updateLogEntry($thinkingLog, '重试次数已用尽（持续返回 ' + xhr.status + '），跳过此题', 'red')
                        reject({ 'c': xhr.status })
                    }
                } else if (xhr.status == 403) {
                    updateLogEntry($thinkingLog, '请求被拒绝(403)，可能是余额不足', 'red')
                    _ne21ManualPause = true
                    logger('AI 请求被拒绝(403，余额不足或无权限)，脚本已暂停', 'red')
                    reject({ 'c': 403 })
                } else {
                    var errMsg = obj.error ? obj.error.message : '未知错误';
                    updateLogEntry($thinkingLog, '请求异常(' + xhr.status + '): ' + errMsg, 'red')
                    reject({ 'c': xhr.status })
                }
            },
            ontimeout: function () {
                if (requestCompleted) return;
                requestCompleted = true;
                clearTimeout(longWaitTimer);
                if (retryCount < 3) {
                    var _backoffMs = [2000, 5000, 10000][Math.min(retryCount, 2)];
                    updateLogEntry($thinkingLog, '请求超时(120s)，' + (_backoffMs / 1000) + 's 后自动重试（第' + (retryCount + 2) + '/4 次）...', 'orange')
                    setTimeout(function () {
                        getAnswer(_t, _q, retryCount + 1).then(resolve).catch(reject)
                    }, _backoffMs);
                } else {
                    updateLogEntry($thinkingLog, '重试次数已用尽（超时），跳过此题', 'red')
                    reject({ 'c': 666 })
                }
            }
        });
        }, _waitMs);
    })
}


function doWork(index, doms, dom) {
    $frame_c = $(dom).contents();
    let $CyHtml = $frame_c.find('.CeYan')
    let TiMuList = $CyHtml.find('.TiMu')
    $subBtn = $frame_c.find(".ZY_sub").find(".btnSubmit");
    $saveBtn = $frame_c.find(".ZY_sub").find(".btnSave");
    startDoWork(index, doms, 0, TiMuList)
}

function startDoWork(index, doms, c, TiMuList) {
    if (c == TiMuList.length) {
        if (gget('GPTJsSetting.sub') === 'true') {
            logger('测验处理完成，准备自动提交。', 'green')
            setTimeout(() => {
                $subBtn.click()
                setTimeout(() => {
                    $frame_c.find('#confirmSubWin > div > div > a.bluebtn').click()
                    logger('提交成功，准备切换下一个任务。', 'green')
                    afterSubmitNextFrame($frame_c, index, doms)
                }, 3000)
            }, 5000)
        } else if (gget('GPTJsSetting.force') === 'true') {
            logger('测验处理完成，存在无答案题目,由于用户设置了强制提交，准备自动提交。', 'red')
            setTimeout(() => {
                $subBtn.click()
                setTimeout(() => {
                    $frame_c.find('#confirmSubWin > div > div > a.bluebtn').click()
                    logger('提交成功，准备切换下一个任务。', 'green')
                    afterSubmitNextFrame($frame_c, index, doms)
                }, 3000)
            }, 5000)
        } else {
            logger('测验处理完成，存在无答案题目或者用户设置不提交。', 'red')
        }
        return
    }
    let questionFull = $(TiMuList[c]).find('.Zy_TItle.clearfix > div').html()
    questionFull = tidyQuestion(questionFull).replace(/<span.*?>.*?<\/span>/g, "");
    let _question = tidyQuestion(questionFull)
    let typeName = questionFull.match(/^【(.*?)】|$/)[1];
    let _TimuType = {
        单选题: 0, 单项选择题: 0, 单选: 0,
        多选题: 1, 多项选择题: 1, 多选: 1,
        填空题: 2, 填空: 2,
        判断题: 3, 是非题: 3, 判断: 3,
        简答题: 4, 简答: 4, 问答题: 4, 名词解释: 4, 论述题: 4, 论述: 4,
        计算题: 4, 计算: 4, 分录题: 4, 资料题: 4, 作图题: 4, 其他: 4, 其它: 4, 阅读理解: 4, 阅读: 4, 阅读题: 4, 理解题: 4, 完形填空: 4, 完形: 4, 综合题: 4
    }[typeName]
    _currentQuestionMeta = { index: c, total: TiMuList.length, typeName: typeName }
    let _a = []
    let _answerTmpArr

    // 如果题型不在预设类型中，根据DOM结构自动识别题型
    if (_TimuType === undefined) {
        logger('未知题型: ' + typeName + '，尝试自动识别', 'blue');

        // 检查是否有选择题特征
        let choiceList = $(TiMuList[c]).find('.Zy_ulTop li');
        if (choiceList && choiceList.length > 0) {
            // 检查是否为判断题
            if (choiceList.length === 2 &&
                ($(choiceList[0]).text().includes('对') || $(choiceList[0]).text().includes('√')) &&
                ($(choiceList[1]).text().includes('错') || $(choiceList[1]).text().includes('×'))) {
                _TimuType = 3; // 判断题
                logger('自动识别为判断题', 'green');
            }
            // 检查是否为选择题
            else {
                // 默认为单选题，后续可根据页面特征判断是否为多选题
                _TimuType = 0;
                logger('自动识别为单选题', 'green');
            }
        }
        // 检查是否有填空题特征
        else {
            let fillBlankList = $(TiMuList[c]).find('.Zy_ulTk .XztiHover1');
            if (fillBlankList && fillBlankList.length > 0) {
                _TimuType = 2; // 填空题
                logger('自动识别为填空题', 'green');
            } else {
                // 检查是否有富文本编辑器
                let editorList = $(TiMuList[c]).find('.edui-editor');
                if (editorList && editorList.length > 0) {
                    _TimuType = 4; // 简答题
                    logger('检测到富文本编辑器，识别为简答题', 'green');
                } else {
                    // 默认当作简答题处理
                    _TimuType = 4;
                    logger('无法准确判断题型，按简答题处理', 'blue');
                }
            }
        }
    }

    switch (_TimuType) {
        case 0: {
            _answerTmpArr = $(TiMuList[c]).find('.Zy_ulTop li').find('a')
            //遍历选项列表
            let mergedAnswers = [];
            _answerTmpArr.each(function () {
                var answerText = $(this).text().replace(/[ABCD]/g, '').trim();
                mergedAnswers.push(answerText);
            });
            mergedAnswers = mergedAnswers.join("|");
            _question = buildPrompt({ type: '单选题', question: _question, options: mergedAnswers.split('|') })
            $.each(_answerTmpArr, (i, t) => {
                _a.push(tidyStr($(t).html()))
            })
            getAnswer(_TimuType, _question).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    //修改题目将答案插入
                    let timuele = $(TiMuList[c]).find('.Zy_TItle.clearfix > div')
                    timuele.html(timuele.html() + agrs)
                }
                let _i = _a.findIndex((item) => item == agrs)
                if (_i == -1) {
                    // 精确匹配失败，尝试相似度匹配
                    _i = findBestFuzzyMatch(_a, agrs)
                }
                if (_i == -1) {
                    logger('AI无法完美匹配正确答案,请手动选择，跳过', 'red')
                    gset('GPTJsSetting.sub', false)
                } else {
                    $(_answerTmpArr[_i]).parent().click();
                }
                setTimeout(() => { startDoWork(index, doms, c + 1, TiMuList) }, setting.time)
            }).catch((agrs) => {
                setTimeout(() => { startDoWork(index, doms, c + 1, TiMuList) }, setting.time)
            })
            break
        }
        case 1: {
            _answerTmpArr = $(TiMuList[c]).find('.Zy_ulTop li').find('a')
            //遍历选项列表
            let mergedAnswers = [];
            _answerTmpArr.each(function () {
                var answerText = $(this).text().replace(/[ABCD]/g, '').trim();
                mergedAnswers.push(answerText);
            });
            mergedAnswers = mergedAnswers.join("|");
            _question = buildPrompt({ type: '多选题', question: _question, options: mergedAnswers.split('|'), answer_format: "用'|'分割多个答案" })
            getAnswer(_TimuType, _question).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    //修改题目将答案插入
                    let timuele = $(TiMuList[c]).find('.Zy_TItle.clearfix > div')
                    timuele.html(timuele.html() + agrs)
                }
                let _multiOptions = []
                $.each(_answerTmpArr, (i, t) => {
                    _multiOptions.push(tidyStr($(t).html()))
                })
                let _matchedAny = false
                $.each(_answerTmpArr, (i, t) => {
                    if (agrs.indexOf(_multiOptions[i]) != -1) {
                        _matchedAny = true
                        $(_answerTmpArr[i]).parent().click();
                        _a.push(['A', 'B', 'C', 'D', 'E', 'F', 'G'][i])
                    }
                })
                // 如果精确匹配没有命中任何选项，尝试模糊匹配
                if (!_matchedAny) {
                    let fuzzyIndices = findFuzzyMatchMultiple(_multiOptions, agrs)
                    for (var fi = 0; fi < fuzzyIndices.length; fi++) {
                        $(_answerTmpArr[fuzzyIndices[fi]]).parent().click();
                        _a.push(['A', 'B', 'C', 'D', 'E', 'F', 'G'][fuzzyIndices[fi]])
                    }
                }
                let id = getStr($(TiMuList[c]).find('.Zy_ulTop li:nth-child(1)').attr('onclick'), 'addcheck(', ');').replace('(', '').replace(')', '')
                if (_a.length <= 0) {
                    logger('AI无法完美匹配正确答案,请手动选择，跳过', 'red')
                    // setting.sub = 0
                    gset('GPTJsSetting.sub', false)
                } else {
                    $(TiMuList[c]).find('.Zy_ulTop').parent().find('#answer' + id).val(_a.join(""))
                }
                setTimeout(() => { startDoWork(index, doms, c + 1, TiMuList) }, setting.time)
            }).catch((agrs) => {
                setTimeout(() => { startDoWork(index, doms, c + 1, TiMuList) }, setting.time)
            })
            break
        }
        case 2: {
            _question = buildPrompt({ type: '填空题', question: _question, answer_format: "多个填空用'|'分隔" })
            let _textareaList = $(TiMuList[c]).find('.Zy_ulTk .XztiHover1')
            getAnswer(_TimuType, _question).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    //修改题目将答案插入
                    let timuele = $(TiMuList[c]).find('.Zy_TItle.clearfix > div')
                    timuele.html(timuele.html() + agrs)
                }
                let _answerList = agrs.split("|")
                $.each(_textareaList, (i, t) => {
                    setTimeout(() => {
                        $(t).find('#ueditor_' + i).contents().find('.view p').html(_answerList[i]);
                        $(t).find('textarea').html('<p>' + _answerList[i] + '</p>')
                    }, 300)
                })
                setTimeout(() => { startDoWork(index, doms, c + 1, TiMuList) }, setting.time)
            }).catch((agrs) => {
                setTimeout(() => { startDoWork(index, doms, c + 1, TiMuList) }, setting.time)
            })
            break
        }
        case 3: {
            _answerTmpArr = $(TiMuList[c]).find(".Zy_ulTop li").find("a");
            let _true = "正确|是|对|√|T|ri";
            $.each(_answerTmpArr, (i, t) => {
                _a.push(tidyStr($(t).html()));
            });
            _question = buildPrompt({ type: '判断题', question: _question, answer_format: "只回答正确或错误" })
            getAnswer(_TimuType, _question).then((agrs) => {
                if (gget('GPTJsSetting.alterTitle') === 'true') {
                    //修改题目将答案插入
                    let timuele = $(TiMuList[c]).find('.Zy_TItle.clearfix > div')
                    timuele.html(timuele.html() + agrs)
                }
                agrs = _true.indexOf(agrs) != -1 ? "对" : "错";
                let _i = _a.findIndex((item) => item == agrs);
                if (_i == -1) {
                    // 精确匹配失败，尝试相似度匹配
                    _i = findBestFuzzyMatch(_a, agrs)
                }
                if (_i == -1) {
                    logger("未匹配到正确答案，跳过", "red");
                    gset('GPTJsSetting.sub', false)
                } else {
                    $(_answerTmpArr[_i]).parent().click();
                }
                setTimeout(() => {
                    startDoWork(index, doms, c + 1, TiMuList);
                }, setting.time);
            }).catch((agrs) => {
                setTimeout(() => {
                    startDoWork(index, doms, c + 1, TiMuList);
                }, setting.time);
            });
            break;
        }
        case 4: {
            let _textareaLista = $(TiMuList[c]).find('.Zy_ulTk .XztiHover1')
            getAnswer(_TimuType, _question).then((agrs) => {
                if (agrs == '暂无答案') {
                    // setting.sub = 0
                    gset('GPTJsSetting.sub', false)
                }
                let _answerList = agrs.split("#")
                $.each(_textareaLista, (i, t) => {
                    setTimeout(() => {
                        $(t).find('#ueditor_' + i).contents().find('.view p').html(_answerList[i]);
                        $(t).find('textarea').html('<p>' + _answerList[i] + '</p>')
                    }, 300)
                })
                setTimeout(() => { startDoWork(index, doms, c + 1, TiMuList) }, setting.time)
            }).catch((agrs) => {
                setTimeout(() => { startDoWork(index, doms, c + 1, TiMuList) }, setting.time)
            })
            break
        }
    }
}

function switchMission() {
    _mlist.splice(0, 1)
    _domList.splice(0, 1)
    setTimeout(missonStart, 5000)
}

function tidyStr(s) {
    if (s) {
        let str = s.replace(/<(?!img).*?>/g, "").replace(/^【.*?】\s*/, '').replace(/\s*（\d+\.\d+分）$/, '').trim().replace(/&nbsp;/g, '').replace(new RegExp("&nbsp;", ("gm")), '').replace(/^\s+/, '').replace(/\s+$/, '');
        return str
    } else {
        return null
    }
}

function tidyQuestion(s) {
    if (s) {
        let str = s.replace(/<(?!img).*?>/g, "").replace(/^【.*?】\s*/, '').replace(/\s*（\d+\.\d+分）$/, '').replace(/^\d+[.、]/, '').trim().replace(/&nbsp;/g, '').replace('javascript:void(0);', '').replace(new RegExp("&nbsp;", ("gm")), '').replace(/^\s+/, '').replace(/\s+$/, '');
        return str
    } else {
        return null
    }
}


function decryptFont() {
    /**
    * Author   wyn665817
    * From     https://greasyfork.org/zh-CN/scripts/445007
    */
    // 容错：本脚本未引入 Typr.js 与 Table 资源（无 @require/@resource），
    // 命中 font-cxsecret 加密页时缺依赖会抛 ReferenceError 中断整段执行，先静默跳过
    if (typeof Typr === 'undefined') {
        console.warn('[cx-study-assistant] 缺少 Typr.js 依赖，跳过字体解密');
        return;
    }
    var _tableRaw = null;
    try { _tableRaw = GM_getResourceText('Table'); } catch (_) { /* 资源未声明 */ }
    if (!_tableRaw) {
        console.warn('[cx-study-assistant] 缺少 Table 资源，跳过字体解密');
        return;
    }
    try {
    var $tip = $('style:contains(font-cxsecret)');
    if (!$tip.length) return;
    var fontMatch = $tip.text().match(/base64,([\w\W]+?)'/);
    if (!fontMatch) return;
    var font = Typr.parse(base64ToUint8Array(fontMatch[1]))[0];
    if (!font) return;
    var table = JSON.parse(_tableRaw);
    var match = {};
    for (var i = 19968; i < 40870; i++) {
        $tip = Typr.U.codeToGlyph(font, i);
        if (!$tip) continue;
        $tip = Typr.U.glyphToPath(font, $tip);
        $tip = _md5(JSON.stringify($tip)).slice(24);
        match[i] = table[$tip];
    }
    $('.font-cxsecret').html(function (index, html) {
        $.each(match, function (key, value) {
            key = String.fromCharCode(key);
            key = new RegExp(key, 'g');
            value = String.fromCharCode(value);
            html = html.replace(key, value);
        });
        return html;
    }).removeClass('font-cxsecret');
    } catch (e) {
        console.warn('[cx-study-assistant] 字体解密异常，已跳过: ' + e.message);
    }
}

// UEditor setContent 后必须显式触发同步：
// 新版超星富文本中仅 setContent 不会同步到隐藏 textarea，交卷时服务端会收到空内容
function ueSync(editor) {
    try { editor.fireEvent('contentChange'); } catch (_) { /* 旧版无此事件 */ }
    try { if (editor.sync) editor.sync(); } catch (_) { /* empty */ }
}

function base64ToUint8Array(base64) {
    var data = window.atob(base64);
    var buffer = new Uint8Array(data.length);
    for (var i = 0; i < data.length; ++i) {
        buffer[i] = data.charCodeAt(i);
    }
    return buffer;
}
