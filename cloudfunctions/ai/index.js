// 拍照识读食品标签（两段式）
// 第 1 段：只看图、只提取文字和数字（不做任何判断）
// 第 2 段：拿第 1 段的结构化文本做营养判断（不看图）
// 这样每段思考都很短，耗时可预测、读数更准，失败也能分段重试。
const cloud = require('wx-server-sdk')
const https = require('https')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const API_KEY = process.env.DEEPSEEK_KEY
const API_HOST = 'api.deepseek.com'
const MODEL = 'deepseek-flash'
const TIMEOUT = 90000
const DEADLINE_MS = 100000

const EXTRACT_SYSTEM = `你是食品包装标签的 OCR 提取器。只做「读取」，绝对不做评价、分类、打分或建议。

【能不能读】
- 如果营养成分表和配料表都完全无法辨认（严重模糊、失焦、过曝、大面积反光、文字过小），才输出：
{"error":"unclear","reason":"一句话说明原因","hint":"一句话给出重拍建议"}
- 以下情况不算看不清，必须照常提取：手机截图/带黑边/有页码按钮；画面里有包装袋、桌面、手指；深色底标签（蓝底白字、黑底黄字）；配料表和营养成分表在同一张图里。

【提取规则】
- 统一换算成「每 100g」或「每 100ml」；若标签是「每份」，换算成每 100g，并在 servingNote 写明原始标注。
- 能量是 kJ 的，换算 kcal = kJ ÷ 4.184，四舍五入取整；已经是 kcal 直接用。
- 允许一位小数。标签上没写或看不清的字段填 null，绝不编造、绝不估算。
- ingredients 按标签原文逐项照抄（保留括号里的百分比、菌种、肠衣等），不要合并、不要改写、不要评论。
- name 用包装上最醒目的产品名；brand 单独提取；没有就填空字符串。

【输出】只输出一个 JSON，不要 markdown、不要解释：
{"name":"","brand":"","basis":"每100g|每100ml","nutrition":{"kcal":0,"protein":0,"fat":0,"carb":0,"sugar":0,"sodium":0,"fiber":0},"ingredients":[],"servingNote":""}`

const JUDGE_SYSTEM = `你是注册营养师。输入是一份已经从食品标签提取好的 JSON 文本，你要判断这款食物的品质。不要再重复读数字，直接按规则下结论。

【foodType 边界】
- 主食：能当一餐主体的碳水（米饭、面条、馒头、面包、燕麦、杂粮制品）。
- 零食：非正餐主体、解馋用（饼干、蛋糕、薯片、糖、巧克力、果干、小包装坚果）。
- 饮品：液体饮用（牛奶、可饮酸奶、豆浆、果汁、奶茶）。
- 菜：需烹饪的菜肴、半成品、酱料、冷冻鱼块/肉块等食材。
- 其他：无法归类。

【category】主食|肉蛋|奶豆|蔬果|零食|饮品|外卖|其他
按食物本质归类：鱼虾肉蛋→肉蛋；奶/酸奶/豆制品→奶豆；蔬菜水果→蔬果。

【proteinQuality】
- 优质：奶蛋鱼虾、禽畜瘦肉、大豆及其制品，且蛋白 ≥10g/100g、添加剂少。
- 普通：谷物蛋白、坚果蛋白，或蛋白 5–10g/100g。
- 劣质：加工肉（香肠、火腿、培根、午餐肉、肉丸）、蛋白主要来自淀粉/明胶/非大豆植物蛋白且含量低。
- 无：蛋白 <3g/100g（饮品 <1g/100ml）。
proteinReason 用一句话说明依据（看配料前三位是否有肉蛋奶大豆）。

【additives】只从配料表里找，逐个归类：
防腐剂（苯甲酸钠、山梨酸钾、亚硝酸钠、脱氢乙酸钠、丙酸钙）、甜味剂（阿斯巴甜、安赛蜜、三氯蔗糖、甜蜜素、糖精钠、赤藓糖醇、木糖醇、麦芽糖醇）、色素（日落黄、柠檬黄、胭脂红、焦糖色、亮蓝）、增稠胶体（卡拉胶、黄原胶、瓜尔胶、果胶）、乳化剂（单双甘油脂肪酸酯、大豆磷脂、聚山梨酯）、膨松剂（碳酸氢钠、硫酸铝钾）、香精（食用香精、香兰素）、抗氧化剂（TBHQ、抗坏血酸钠）、酸度调节剂、磷酸盐。
- 天然食材（奶、水、盐、糖、鸡蛋、面粉、肉、鱼、菌种）不算添加剂。
- additiveLevel：无（0 种）/ 少（1–2 种且非争议类）/ 多（≥3 种，或含亚硝酸钠、TBHQ、铝、多种色素或甜味剂）。

【糖/油/盐】按每 100g（饮品每 100ml）：
- sugarLevel：糖 <5 低、5–15 中、>15 高。营养表没标糖时，按配料表判断：无添加糖→低；含糖/果酱/糖浆→中。
- fatLevel：脂肪 <3 低、3–17.5 中、>17.5 高（饮品 <0.5 低）。
- sodiumLevel：钠 <120 低、120–600 中、>600 高。

【评分 score 0–100】从 100 起扣：高糖 -10、高油 -10、高盐 -10；添加剂多 -20、少 -5；加工肉或劣质蛋白 -15；含氢化植物油/反式脂肪 -20。加分：优质蛋白 +5、纤维 ≥6g +5、配料表干净（≤3 种且无添加剂）+5，最多 +15。下限 0。
【verdict】≥80 推荐；60–79 适量；40–59 少吃；<40 避免。

只输出一个 JSON，不要复述输入、不要解释推理、不要 markdown：
{"category":"","foodType":"","proteinQuality":"","proteinReason":"","additives":[{"name":"","type":""}],"additiveLevel":"无|少|多","sugarLevel":"低|中|高","fatLevel":"低|中|高","sodiumLevel":"低|中|高","score":0,"verdict":"推荐|适量|少吃|避免","summary":"一到两句话：好在哪、差在哪、减脂期怎么吃"}`

// 兜底：两段式失败时回退到「一次做完」（旧逻辑，保留可用）
const LEGACY_SYSTEM = `你是注册营养师兼食品标签专家。看照片，读数字，判断品质，只输出 JSON。
读数：换算成每100g；kJ÷4.184=kcal；没写或看不清填 null，不要编造。配料表逐项照抄。
类型：能当一餐主体的碳水=主食；饼干蛋糕=零食；液体=饮品；需烹饪/食材=菜。
蛋白：奶蛋鱼虾瘦肉大豆且≥10g=优质；加工肉/淀粉蛋白=劣质；5–10g=普通；<3g=无。
添加剂：从配料表识别并归类（防腐剂/甜味剂/色素/胶体/乳化剂/膨松剂/香精/抗氧化剂/酸度调节剂/磷酸盐），天然食材不算。
等级：糖<5低/5–15中/>15高；脂肪<3低/3–17.5中/>17.5高；钠<120低/120–600中/>600高。
评分从100扣：高糖-10、高油-10、高盐-10、添加剂多-20、少-5、加工肉-15、反式脂肪-20；优质蛋白+5、纤维≥6+5、配料干净+5。≥80推荐、60–79适量、40–59少吃、<40避免。
只输出：{"name":"","brand":"","category":"","foodType":"","basis":"每100g","nutrition":{"kcal":0,"protein":0,"fat":0,"carb":0,"sugar":0,"sodium":0,"fiber":0},"servingNote":"","ingredients":[],"analysis":{"proteinQuality":"","proteinReason":"","additives":[],"additiveLevel":"","sugarLevel":"","fatLevel":"","sodiumLevel":"","score":0,"verdict":"","summary":""}}`

// ---------------------------------------------------------------------------
// 营养评分：Nutri-Score（Santé publique France / FSAmigo，欧盟推荐的前置营养标签）
//          + NOVA 加工度分级（Monteiro 等，联合国 FAO 推荐）
// 说明：完全按规则计算，可复现，不依赖模型打分。
// Nutri-Score 2017 通用食品阈值（每 100g）；饮品用另一套阈值。
// ---------------------------------------------------------------------------
const NS_E = [335, 670, 1005, 1340, 1675, 2010, 2345, 2680, 3015, 3350]
const NS_E_DRINK = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270]
const NS_SUGAR = [4.5, 9, 13.5, 18, 22.5, 27, 31, 36, 40, 45]
const NS_SUGAR_DRINK = [0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5, 12, 13.5]
const NS_SAT = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const NS_SODIUM = [90, 180, 270, 360, 450, 540, 630, 720, 810, 900]
const NS_FIBER = [0.9, 1.9, 2.8, 3.7, 4.7]
const NS_PROTEIN = [1.6, 3.2, 4.8, 6.4, 8.0]

function nsPts(v, table) {
  if (v === null || v === undefined || v === '' || isNaN(Number(v))) return 0
  const x = Number(v)
  let i = 0
  while (i < table.length && x > table[i]) i++
  return i
}

// 纯计算：返回 {grade, points, n, p, missing}
function nutriScore(nut, isDrink) {
  const n = {}
  n.kcal = nut.kcal
  const kj = nut.kcal === null || nut.kcal === undefined ? null : Number(nut.kcal) * 4.184
  const ePts = nsPts(kj, isDrink ? NS_E_DRINK : NS_E)
  const sugarPts = nsPts(nut.sugar, isDrink ? NS_SUGAR_DRINK : NS_SUGAR)
  // 中国营养标签多为「每100g」且常不标饱和脂肪；缺失按 0 计，偏乐观，会在 missing 里标注
  const satPts = nsPts(nut.satFat === undefined || nut.satFat === null ? 0 : nut.satFat, NS_SAT)
  const sodPts = nsPts(nut.sodium, NS_SODIUM)
  const nPoints = ePts + sugarPts + satPts + sodPts

  const fiberPts = nsPts(nut.fiber, NS_FIBER)
  const protPts = nsPts(nut.protein, NS_PROTEIN)
  const fruitPts = 0 // 标签上没有果蔬比例，按 0 计
  let pPoints = fiberPts + protPts + fruitPts
  // 通用食品规则：减分 ≥11 时蛋白不计分（除非果蔬 5 分）
  if (!isDrink && nPoints >= 11) pPoints = fiberPts + fruitPts

  const points = nPoints - pPoints
  let grade
  if (isDrink) {
    grade = points <= 1 ? 'B' : points <= 5 ? 'C' : points <= 9 ? 'D' : 'E'
  } else {
    grade = points <= -1 ? 'A' : points <= 2 ? 'B' : points <= 10 ? 'C' : points <= 18 ? 'D' : 'E'
  }

  const missing = []
  if (nut.satFat === undefined || nut.satFat === null) missing.push('饱和脂肪')
  if (nut.sugar === undefined || nut.sugar === null) missing.push('糖')
  if (nut.fiber === undefined || nut.fiber === null) missing.push('膳食纤维')
  return { grade, points, n: nPoints, p: pPoints, missing }
}

const ADDITIVE_HARD = ['亚硝酸钠', '亚硝酸钾', '硝酸钠', 'TBHQ', '特丁基对苯二酚', '硫酸铝钾', '硫酸铝铵', '亮蓝', '日落黄', '柠檬黄', '胭脂红', '诱惑红']

// NOVA：按添加剂数量 + 是否加工肉/氢化油推断加工度
function novaGroup(judge, nutrition, name) {
  const list = (judge && Array.isArray(judge.additives)) ? judge.additives : []
  const names = list.map((a) => (typeof a === 'string' ? a : a && a.name) || '')
  const hard = names.some((x) => ADDITIVE_HARD.some((h) => x.indexOf(h) >= 0))
  const txt = (name || '') + ' ' + ((judge && judge.proteinQuality) || '')
  const processedMeat = /香肠|火腿|培根|午餐肉|肉丸|肉肠|腊肠|肉干|鱼丸|蟹棒/.test(txt)
  const hydro = /氢化|植脂末|人造奶油|起酥油/.test(txt)
  let group
  if (hard || names.length >= 3 || processedMeat || hydro) group = 4
  else if (names.length >= 1) group = 3
  else group = 1
  const label = group === 4 ? '超加工食品' : group === 3 ? '加工食品' : group === 2 ? '加工原料' : '未加工/天然食物'
  return { group, label, additives: names }
}

// 综合：Nutri-Score 等级 + NOVA 加工度 → 中文档位与 0-100 分
function gradeIndex(g) {
  return 'ABCDE'.indexOf(g) < 0 ? 2 : 'ABCDE'.indexOf(g)
}

function combineScore(nut, isDrink, judge, name) {
  const ns = nutriScore(nut, isDrink)
  const nova = novaGroup(judge, nut, name)
  let idx = gradeIndex(ns.grade)
  // 超加工食品：档位至少降到「少吃」
  if (nova.group === 4) idx = Math.max(idx, 3)
  const verdicts = ['推荐', '推荐', '适量', '少吃', '避免']
  const scores = [92, 80, 65, 45, 25]
  return {
    score: scores[idx],
    verdict: verdicts[idx],
    grade: 'ABCDE'[idx],
    nutri: ns,
    nova
  }
}

// 判断是否按「饮品」阈值算：官方 Nutri-Score 里牛奶/酸奶按食品算，只有真饮料才用饮品表
function isBeverage(d) {
  const name = (d && d.name) || ''
  const cat = (d && d.category) || ''
  const basis = (d && d.basis) || ''
  if (/奶|酸奶|乳|豆浆|豆奶/.test(name)) return false
  if (/饮料|汽水|可乐|果汁|奶茶|咖啡|茶饮|气泡水|能量饮|运动饮料|电解质/.test(name)) return true
  return cat === '饮品' && basis === '每100ml'
}

function requestJSON(payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload)
    const req = https.request(
      {
        host: API_HOST,
        path: '/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + API_KEY,
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: timeoutMs || TIMEOUT
      },
      (res) => {
        let chunks = ''
        res.setEncoding('utf8')
        res.on('data', (d) => (chunks += d))
        res.on('end', () => {
          try {
            const json = JSON.parse(chunks)
            if (res.statusCode >= 200 && res.statusCode < 300) resolve(json)
            else reject(new Error((json.error && json.error.message) || 'HTTP ' + res.statusCode))
          } catch (e) {
            reject(new Error('返回解析失败: ' + chunks.slice(0, 200)))
          }
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('AI 超时')))
    req.on('error', reject)
    req.write(body)
    req.end()
  })
}

function extractJSON(text) {
  if (!text) throw new Error('AI 没有返回内容')
  let s = String(text).trim()
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  const a = s.indexOf('{')
  const b = s.lastIndexOf('}')
  if (a >= 0 && b > a) s = s.slice(a, b + 1)
  s = s.replace(/[\u0000-\u001F]/g, ' ')
  s = s.replace(/,\s*([}\]])/g, '$1')
  return JSON.parse(s)
}

function mimeOf(fileID) {
  const ext = String(fileID).split('.').pop().toLowerCase()
  if (ext === 'png') return 'image/png'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'heic') return 'image/heic'
  return 'image/jpeg'
}

async function callModel(opts) {
  const effort = opts.effort || 'low'
  const payload = {
    model: MODEL,
    max_tokens: opts.maxTokens || 2000,
    messages: opts.messages
  }
  if (effort === 'off') {
    // 关掉思考：不出 reasoning，token 全给正文，最快
    payload.thinking = { type: 'disabled' }
    payload.temperature = 0.1
  } else {
    payload.thinking = { type: 'enabled' }
    payload.reasoning_effort = effort
  }
  const r = await requestJSON(payload, opts.timeoutMs)
  const choice = (r.choices && r.choices[0]) || {}
  return {
    text: choice.message && choice.message.content,
    finish: choice.finish_reason || '',
    usage: r.usage || {},
    hasReasoning: !!(choice.message && choice.message.reasoning_content)
  }
}

async function readImage(event) {
  if (event.imageBase64) {
    const b64 = String(event.imageBase64).replace(/^data:image\/\w+;base64,/, '')
    return { b64, mime: event.mime || 'image/jpeg' }
  }
  const fileID = event.fileID
  if (!fileID) throw new Error('缺少图片')
  const dl = await cloud.downloadFile({ fileID })
  const buf = dl.fileContent
  if (!buf || !buf.length) throw new Error('图片下载失败')
  if (buf.length > 6 * 1024 * 1024) throw new Error('图片太大，请重拍')
  return { b64: buf.toString('base64'), mime: mimeOf(fileID) }
}

// 第一阶段：看图只提取（先关思考求快，失败再开低思考）
async function stageExtract(dataUrl, deadline) {
  const plans = [
    { effort: 'off', maxTokens: 4000 },
    { effort: 'low', maxTokens: 5000 }
  ]
  const prompts = [
    '读取这张食品标签，按约定输出 JSON。只提取，不要评价。',
    '再仔细看一遍：只把标签上的文字和数字照实填进 JSON，看不清的填 null。除了 JSON 不要输出任何字。'
  ]
  let last = null
  let lastErr = ''
  for (let i = 0; i < plans.length; i++) {
    const remain = deadline - Date.now()
    if (remain < 12000) break
    let out
    try {
      out = await callModel({
        maxTokens: plans[i].maxTokens,
        effort: plans[i].effort,
        timeoutMs: Math.min(45000, remain - 2000),
        messages: [
          { role: 'system', content: EXTRACT_SYSTEM },
          {
            role: 'user',
            content: [
              { type: 'text', text: prompts[i] },
              { type: 'image_url', image_url: { url: dataUrl } }
            ]
          }
        ]
      })
    } catch (e) {
      lastErr = String((e && e.message) || e).slice(0, 160)
      continue
    }
    last = out
    if (!String(out.text || '').trim()) continue
    try {
      return { data: extractJSON(out.text), meta: out }
    } catch (e) {
      lastErr = 'JSON: ' + String((e && e.message) || e).slice(0, 120)
    }
  }
  return { data: null, meta: last, err: lastErr }
}

// 第二阶段：只对文本做判断
async function stageJudge(extract, deadline) {
  const input = JSON.stringify(extract)
  let last = null
  const efforts = ['low', 'off']
  for (let i = 0; i < efforts.length; i++) {
    const remain = deadline - Date.now()
    if (remain < 8000) break
    const out = await callModel({
      maxTokens: 2600,
      effort: efforts[i],
      timeoutMs: Math.min(30000, remain - 1500),
      messages: [
        { role: 'system', content: JUDGE_SYSTEM },
        { role: 'user', content: '标签数据：' + input + '\n请按约定输出 JSON。' }
      ]
    })
    last = out
    if (!String(out.text || '').trim()) continue
    try {
      return { data: extractJSON(out.text), meta: out }
    } catch (e) {
      /* 再试一次 */
    }
  }
  return { data: null, meta: last }
}

// 兜底：一次做完
async function legacyAnalyze(dataUrl, deadline) {
  const remain = deadline - Date.now()
  const out = await callModel({
    maxTokens: 8000,
    effort: 'high',
    timeoutMs: Math.min(60000, Math.max(15000, remain - 2000)),
    messages: [
      { role: 'system', content: LEGACY_SYSTEM },
      {
        role: 'user',
        content: [
          { type: 'text', text: '读取这张食品包装照片，按约定输出 JSON。' },
          { type: 'image_url', image_url: { url: dataUrl } }
        ]
      }
    ]
  })
  if (!String(out.text || '').trim()) return null
  try {
    const d = extractJSON(out.text)
    // 兼容旧结构：把 analysis 摊平
    if (d && d.analysis) {
      const a = d.analysis
      return Object.assign({}, d, {
        category: d.category,
        foodType: d.foodType,
        proteinQuality: a.proteinQuality,
        proteinReason: a.proteinReason,
        additives: a.additives,
        additiveLevel: a.additiveLevel,
        sugarLevel: a.sugarLevel,
        fatLevel: a.fatLevel,
        sodiumLevel: a.sodiumLevel,
        score: a.score,
        verdict: a.verdict,
        summary: a.summary
      })
    }
    return d
  } catch (e) {
    return null
  }
}

async function analyzeFood(event) {
  const t0 = Date.now()
  const deadline = t0 + DEADLINE_MS
  const img = await readImage(event)
  if (img.b64.length < 100) return { ok: false, msg: '图片无效' }
  const dataUrl = 'data:' + img.mime + ';base64,' + img.b64

  let dbg = { ms: 0 }

  // 1) 看图提取
  let ext = null
  try {
    const r1 = await stageExtract(dataUrl, deadline)
    ext = r1.data
    dbg.stage1 = r1.meta
      ? { finish: r1.meta.finish, usage: r1.meta.usage, hasReasoning: r1.meta.hasReasoning }
      : null
    if (r1.err) dbg.stage1Err = r1.err
  } catch (e) {
    ext = null
  }

  if (ext && ext.error) {
    return {
      ok: false,
      code: 'UNCLEAR',
      msg: ext.reason || '照片看不清',
      hint: ext.hint || '靠近一些，光线充足、避免反光后再拍一次',
      debug: dbg
    }
  }

  // 2) 文本判断
  let judge = null
  if (ext) {
    try {
      const r2 = await stageJudge(ext, deadline)
      judge = r2.data
      dbg.stage2 = r2.meta
        ? { finish: r2.meta.finish, usage: r2.meta.usage, hasReasoning: r2.meta.hasReasoning }
        : null
    } catch (e) {
      judge = null
    }
  }

  // 3) 兜底：整条重来一次（一次做完）
  if (!ext || !judge) {
    try {
      const legacy = await legacyAnalyze(dataUrl, deadline)
      if (legacy && legacy.nutrition) {
        const nut0 = legacy.nutrition || {}
        const analysis = {
          proteinQuality: legacy.proteinQuality || '普通',
          proteinReason: legacy.proteinReason || '',
          additives: Array.isArray(legacy.additives) ? legacy.additives : [],
          additiveLevel: legacy.additiveLevel || '无',
          sugarLevel: legacy.sugarLevel || '中',
          fatLevel: legacy.fatLevel || '中',
          sodiumLevel: legacy.sodiumLevel || '中',
          score: Number(legacy.score) || 0,
          verdict: legacy.verdict || '适量',
          summary: legacy.summary || ''
        }
        const isDrink0 = isBeverage(legacy)
        const combo0 = combineScore(nut0, isDrink0, legacy, legacy.name)
        analysis.score = combo0.score
        analysis.verdict = combo0.verdict
        analysis.grade = combo0.grade
        analysis.nutri = combo0.nutri
        analysis.nova = combo0.nova
        const data0 = {
          name: legacy.name || '',
          brand: legacy.brand || '',
          category: legacy.category || '其他',
          foodType: legacy.foodType || '其他',
          basis: legacy.basis || '每100g',
          nutrition: nut0,
          servingNote: legacy.servingNote || '',
          ingredients: Array.isArray(legacy.ingredients) ? legacy.ingredients : [],
          analysis
        }
        return { ok: true, data: data0, ms: Date.now() - t0, mode: 'legacy', debug: dbg }
      }
    } catch (e) {
      /* ignore */
    }
    return {
      ok: false,
      code: ext ? 'JUDGE_FAIL' : 'EMPTY',
      msg: ext ? '读数成功但判断失败，请重试一次' : '没能读出标签，可能是照片不够清晰',
      hint: ext ? '再点一次识别即可，这次不用重拍' : '把手机靠近营养成分表，保证光线充足、不反光、文字完整入镜',
      debug: dbg
    }
  }

  const nut = ext.nutrition || {}
  const data = {
    name: ext.name || '',
    brand: ext.brand || '',
    category: judge.category || '其他',
    foodType: judge.foodType || '其他',
    basis: ext.basis || '每100g',
    nutrition: {
      kcal: nut.kcal === undefined ? null : nut.kcal,
      protein: nut.protein === undefined ? null : nut.protein,
      fat: nut.fat === undefined ? null : nut.fat,
      carb: nut.carb === undefined ? null : nut.carb,
      sugar: nut.sugar === undefined ? null : nut.sugar,
      sodium: nut.sodium === undefined ? null : nut.sodium,
      fiber: nut.fiber === undefined ? null : nut.fiber
    },
    servingNote: ext.servingNote || '',
    ingredients: Array.isArray(ext.ingredients) ? ext.ingredients : [],
    analysis: {
      proteinQuality: judge.proteinQuality || '普通',
      proteinReason: judge.proteinReason || '',
      additives: Array.isArray(judge.additives) ? judge.additives : [],
      additiveLevel: judge.additiveLevel || '无',
      sugarLevel: judge.sugarLevel || '中',
      fatLevel: judge.fatLevel || '中',
      sodiumLevel: judge.sodiumLevel || '中',
      score: Number(judge.score) || 0,
      verdict: judge.verdict || '适量',
      summary: judge.summary || ''
    }
  }

  // 用 Nutri-Score + NOVA 覆盖分数与档位（规则可复现，不再依赖模型打分）
  const combo = combineScore(data.nutrition, isBeverage(data), judge, data.name)
  data.analysis.score = combo.score
  data.analysis.verdict = combo.verdict
  data.analysis.grade = combo.grade
  data.analysis.nutri = combo.nutri
  data.analysis.nova = combo.nova
  dbg.ms = Date.now() - t0
  return { ok: true, data, ms: Date.now() - t0, mode: 'two-stage', debug: dbg }
}

exports.main = async (event) => {
  const action = (event && event.action) || 'analyzeFood'
  const t0 = Date.now()
  let out = null
  try {
    if (action === 'analyzeFood') out = await analyzeFood(event)
    else if (action === 'logs') {
      const r = await db.collection('ai_logs').orderBy('createdAt', 'desc').limit(Number(event.limit) || 20).get()
      return { ok: true, rows: r.data || [] }
    } else out = { ok: false, msg: 'unknown action' }
    return out
  } catch (e) {
    out = { ok: false, msg: (e && e.message) || '识别失败' }
    return out
  } finally {
    // 自建日志（CLS 未开通，排障靠这张表）
    try {
      const st1 = out && out.debug && out.debug.stage1 && out.debug.stage1.usage
      const st2 = out && out.debug && out.debug.stage2 && out.debug.stage2.usage
      await db.collection('ai_logs').add({
        data: {
          action,
          ok: !!(out && out.ok),
          mode: (out && out.mode) || '',
          code: (out && out.code) || '',
          ms: Date.now() - t0,
          s1: st1 ? st1.completion_tokens : null,
          s2: st2 ? st2.completion_tokens : null,
          e1: (out && out.debug && out.debug.stage1Err) || '',
          msg: ((out && out.msg) || '').slice(0, 120),
          createdAt: new Date()
        }
      })
    } catch (e) {
      /* ignore */
    }
    if (event && event.fileID && !event.keepFile) {
      try {
        await cloud.deleteFile({ fileList: [event.fileID] })
      } catch (e) {
        /* 删不掉不影响识别结果 */
      }
    }
  }
}
