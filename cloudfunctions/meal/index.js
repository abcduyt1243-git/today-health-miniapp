// 拍照记一餐：饭前/饭后两张照片 → 估算吃了多少 → 匹配食物库 → 返回可编辑结果
// 两阶段：identify（识别菜品+提问）→ estimate（结合回答估算分量）
const cloud = require('wx-server-sdk')
const https = require('https')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const API_KEY = process.env.DEEPSEEK_KEY
const API_HOST = 'api.deepseek.com'
const MODEL = 'deepseek-flash'
const TIMEOUT = 90000
// 单次模型调用上限；整个函数必须在 DEADLINE 内返回（云端硬超时 150s）
const ATTEMPT_TIMEOUT = 55000
const DEADLINE_MS = 110000

const SYSTEM_PROMPT = `你是一名资深中餐营养师，擅长只凭照片估算食堂和家常菜的份量与热量。用户给你同一餐的两张照片：第一张吃之前，第二张吃之后（同一角度、同一餐盘、同一位置）。你要估出每道菜吃进去多少克，并给出营养数据。

【估算规则（必须用这些参照）】
- 一次性餐盘直径约 22–25cm；家用饭碗口径约 11–12cm；筷子长约 24cm；汤勺约 15ml。照片里出现这些物体时先用它们标定尺寸。
- 常见分量：一平碗米饭约 200g，食堂一勺米饭约 100–120g；一份炒菜约 120–180g；一块红烧肉约 18–25g；一个鸡蛋约 50g；一份绿叶菜约 150g。
- 体积换算重量：米饭 0.85 g/cm³；炒菜混合 0.6；纯肉 0.9；绿叶菜 0.35；汤/粥 1.0。
- 米饭按「堆高 × 覆盖面积」估：饭堆高约 2cm 且铺满碗口 ≈ 200g；堆高 1cm ≈ 100g；少于半碗 ≈ 80g。
- 对比两张照片：先看还剩多少（按面积比例、堆高比例），用了多少 = 原来 − 剩下。剩一半就是 50%，剩 1/3 就是 67%。
- 如果只给了一张「吃之前」的照片、且用户说全部吃完了：吃掉的量 = 照片里吃之前的量（leftGrams = 0），按这个算热量。
- 两道菜混在一起分不清时，按主料占比拆分，并在 reasoning 说明。
- 烹饪用油必须单独算：先按做法估每道菜的用油量（清炒 8–10g/份、红烧/干锅/酱爆/糖醋 12–18g/份、油炸 20–25g/份、蒸/白灼/汤 0–3g/份、凉拌 3–5g/份、米饭馒头等主食 0g），整餐加总后作为单独一条 item 输出：name 固定写「烹饪用油（估算）」，eatenGrams = 用油克数，per100 写 {"kcal":900,"protein":0,"fat":100,"carb":0}，note 写「按 清炒×1、红烧×1 估算」。这一条必须输出，哪怕只有 3g。
- 菜品本身按「食材净重」估热量，不要再用百分比给做法加权（油已单列，避免重复计）；只有糖醋/拔丝/蜜汁这类额外加糖的菜，在 note 里说明并把该菜热量 +5%~10%。
- 常见中餐每 100g 参考热量（食材净重，不含额外油；调味汁热量忽略）：米饭 116、馒头 223、面条（熟）110、土豆丝 90、青菜 30、番茄炒蛋 100、宫保鸡丁 180、红烧肉 480、糖醋里脊 300、麻婆豆腐 130、清蒸鱼 110、炒肉片 200、豆腐 82、鸡蛋 144。

【识别与提问】
- 先看清有哪些菜，逐道命名（中文家常叫法，如「红烧肉」「清炒油麦菜」）。
- 置信度 confidence：0–1。低于 0.7 的菜品或分量，如果答案会显著改变热量（±100 kcal 以上），必须向用户提问。
- 提问要具体、可点选：例如「左边那盘是土豆丝还是藕片？」选项给 2–4 个；「米饭大概吃了几碗？」选项给「半碗 / 一碗 / 一碗半 / 两碗」。一次最多问 3 个问题，优先问对热量影响最大的。
- 已经能确定的事不要问。

【输出纪律】
- 只输出一个合法 JSON 对象；不要 Markdown 代码块；不要在 JSON 外写任何字；字符串内不出现换行。
- 数字：克数取整数，营养一位小数。
- reasoning 字段写中文思考过程：你看到了什么、用了什么参照物、怎么推出克数的。要具体，不要套话，但控制在 150 字以内（用户会看到这段话）。

【阶段一输出（识别）】
{"dishes":[{"id":"d1","name":"米饭","confidence":0.9,"note":"占碗口约 4/5，堆高约 2cm"},{"id":"d2","name":"红烧肉","confidence":0.85,"note":"6–7 块，带汁"}],"questions":[{"id":"q1","q":"左边那盘主食是米饭还是面条？","options":["米饭","面条","半碗米饭+半碗面条"],"why":"两者热量差 60 kcal/100g","dishId":"d1"}],"reasoning":"中文：我看到的画面……"}

【阶段二输出（估算分量）】
{"items":[{"name":"米饭","beforeGrams":200,"leftGrams":60,"eatenGrams":140,"per100":{"kcal":116,"protein":2.6,"fat":0.3,"carb":25.9},"confidence":0.85,"note":"饭后剩约 1/3"},{"name":"烹饪用油（估算）","beforeGrams":0,"leftGrams":0,"eatenGrams":12,"per100":{"kcal":900,"protein":0,"fat":100,"carb":0},"confidence":0.6,"note":"按 清炒×2 估算"}],"reasoning":"中文逐步推理：怎么标定尺寸、怎么算剩余比例、怎么换算热量、怎么估用油","confidence":0.8,"summary":"一句话总结这餐吃得怎么样（热量、蛋白、油盐），给减脂期一句建议"}

如果两张照片完全无法辨认（严重模糊、过暗、没拍到食物），阶段一只输出：{"error":"unclear","reason":"一句话原因","hint":"一句话重拍建议"}。`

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
            reject(new Error('返回解析失败: ' + chunks.slice(0, 160)))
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

async function fileToDataUrl(fileID) {
  if (!fileID) throw new Error('缺少图片')
  const dl = await cloud.downloadFile({ fileID })
  const buf = dl.fileContent
  if (!buf || !buf.length) throw new Error('图片下载失败')
  if (buf.length > 6 * 1024 * 1024) throw new Error('图片太大')
  return 'data:' + mimeOf(fileID) + ';base64,' + buf.toString('base64')
}

async function ask(dataUrls, userText, maxTokens, temperature, system, timeoutMs, opts) {
  const content = [{ type: 'text', text: userText }]
  dataUrls.forEach((u) => content.push({ type: 'image_url', image_url: { url: u } }))
  const mode = (opts && opts.thinking) || 'low'
  const payload = {
    model: MODEL,
    max_tokens: maxTokens,
    messages: [
      { role: 'system', content: system || SYSTEM_PROMPT },
      { role: 'user', content }
    ]
  }
  if (mode === 'off') {
    // 关闭思考模式：最快，适合只做识别
    payload.thinking = { type: 'disabled' }
    payload.temperature = temperature
  } else {
    // 低强度思考：兼顾速度与准确度（high 会让模型想很久）
    payload.thinking = { type: 'enabled' }
    payload.reasoning_effort = mode === 'high' ? 'high' : 'low'
  }
  const r = await requestJSON(payload, timeoutMs)
  const choice = (r.choices && r.choices[0]) || {}
  return { text: (choice.message && choice.message.content) || '', finish: choice.finish_reason || '', usage: r.usage || {} }
}

async function parseWithRetry(dataUrls, prompts, maxTokens, temperature, system, deadline, optsList) {
  let last = ''
  const end = deadline || Date.now() + DEADLINE_MS
  for (let i = 0; i < prompts.length; i++) {
    const remain = end - Date.now()
    if (remain < 6000) break
    let out
    try {
      out = await ask(
        dataUrls,
        prompts[i],
        maxTokens,
        i === 0 ? temperature : 0,
        system,
        Math.min(ATTEMPT_TIMEOUT, remain),
        (optsList && (optsList[i] || optsList[0])) || undefined
      )
    } catch (e) {
      last = 'ERR:' + (e && e.message)
      continue
    }
    last = out.text || ''
    if (!String(last).trim()) continue
    try {
      return extractJSON(last)
    } catch (e) {
      /* 换更强的提示再试 */
    }
  }
  const err = new Error('没能解析出结果')
  err.code = /timed? ?out|超时/i.test(last) ? 'TIMEOUT' : String(last).trim() ? 'PARSE' : 'EMPTY'
  err.lastText = last
  throw err
}

function num(v, min, max, dft) {
  const n = Number(v)
  if (!isFinite(n)) return dft
  return Math.max(min, Math.min(max, n))
}

function round1(v) {
  return Math.round(Number(v) * 10) / 10
}

function normName(s) {
  return String(s || '')
    .replace(/[（）()【】\[\]「」\s·,，、/]/g, '')
    .replace(/(一份|一勺|大份|小份)/g, '')
    .toLowerCase()
}

async function allFoods(openid) {
  const out = []
  const MAX = 100
  const pull = async (col, where, cap) => {
    for (let skip = 0; skip < cap; skip += MAX) {
      try {
        const q = where ? db.collection(col).where(where) : db.collection(col)
        const r = await q.skip(skip).limit(MAX).get()
        out.push.apply(out, r.data || [])
        if (!r.data || r.data.length < MAX) break
      } catch (e) {
        break
      }
    }
  }
  // 1) 我的食物库（优先，名字/营养以用户自己的为准）
  await pull('foods', { _openid: openid }, 400)
  // 2) 家庭共享库
  let familyId = ''
  try {
    const u = await db.collection('users').where({ _openid: openid }).limit(1).get()
    familyId = (u.data[0] || {}).familyId || ''
  } catch (e) {
    familyId = ''
  }
  if (familyId) await pull('foods_fam', { familyId }, 200)
  // 3) 系统库
  await pull('foods_sys', null, 500)
  return out
}

function matchFood(name, foods) {
  const n = normName(name)
  if (!n) return null
  let hit = foods.find((f) => normName(f.name) === n)
  if (hit) return hit
  let best = null
  let bestLen = 0
  foods.forEach((f) => {
    const fn = normName(f.name)
    if (!fn || fn.length < 2) return
    if (fn.indexOf(n) >= 0 || n.indexOf(fn) >= 0) {
      const len = Math.min(fn.length, n.length)
      if (len > bestLen) {
        best = f
        bestLen = len
      }
    }
  })
  return bestLen >= 2 ? best : null
}

// 阶段 0：快速认菜（只为让用户尽早看到真实反馈，不做估算）
const QUICK_SYSTEM = `你是中餐图像识别助手。用户给你同一餐的两张照片（第 1 张吃之前，第 2 张吃之后）。
任务：用最快速度列出画面里所有食物，不管有没有吃完。
规则：
- 每道菜用 2-6 个汉字的中文家常叫法（如「米饭」「红烧肉」「清炒油麦菜」），不要加解释。
- 按「主食、荤菜、素菜、汤、饮料」的顺序排，最多 8 个。
- 只输出一个 JSON 对象：{"dishes":["米饭","红烧肉","清炒油麦菜"]}
- 不要 Markdown，不要任何 JSON 外的文字。`

async function quick(event) {
  const t0 = Date.now()
  const urls = []
  if (event.beforeFileID) urls.push(await fileToDataUrl(event.beforeFileID))
  if (event.afterFileID) urls.push(await fileToDataUrl(event.afterFileID))
  if (!urls.length) return { ok: false, code: 'BAD_INPUT', msg: '需要照片' }
  const prompt = urls.length < 2
    ? '快速说出这张照片（吃之前）里的所有食物，只输出 {"dishes":[...]}。'
    : '快速说出这两张照片里的所有食物，只输出 {"dishes":[...]}。'
  let data
  try {
    data = await parseWithRetry(urls, [prompt, prompt + ' 只要 JSON 对象。'], 900, 0.1, QUICK_SYSTEM, Date.now() + 18000, [
      { thinking: 'off' }
    ])
  } catch (e) {
    return { ok: false, code: 'QUICK_FAIL', msg: '快速识别失败' }
  }
  const list = (data.dishes || [])
    .map((d) => (typeof d === 'string' ? d : d && d.name))
    .filter(Boolean)
    .slice(0, 8)
    .map((s) => String(s).slice(0, 12))
  if (!list.length) return { ok: false, code: 'QUICK_FAIL', msg: '没认出菜' }
  return { ok: true, dishes: list, ms: Date.now() - t0 }
}

// 阶段一：识别菜品 + 生成追问
async function identify(event) {
  const t0 = Date.now()
  const urls = []
  if (event.beforeFileID) urls.push(await fileToDataUrl(event.beforeFileID))
  if (event.afterFileID) urls.push(await fileToDataUrl(event.afterFileID))
  if (!urls.length) return { ok: false, code: 'BAD_INPUT', msg: '需要饭前照片' }
  const oneShot = urls.length < 2

  const prompt = oneShot
    ? '只提供了一张照片：吃之前的样子。用户确认这餐全部吃完了（光盘，没有剩余）。请只做「识别」：列出你看到的菜，给出置信度；对会影响热量判断且你不确定的点，提出最多 3 个可点选的问题。按阶段一格式输出 JSON。'
    : '这是同一餐的两张照片：第 1 张是吃之前，第 2 张是吃之后。请只做「识别」：列出你看到的菜，给出置信度；对会影响热量判断且你不确定的点，提出最多 3 个可点选的问题。按阶段一格式输出 JSON。'

  let data
  try {
    data = await parseWithRetry(
      urls,
      [prompt, prompt + ' 只输出 JSON，不要任何多余文字。'],
      8000,
      0.2,
      null,
      t0 + DEADLINE_MS,
      [{ thinking: 'high' }, { thinking: 'low' }]
    )
  } catch (e) {
    return {
      ok: false,
      code: e.code || 'ERROR',
      msg: e.code === 'TIMEOUT' ? 'AI 看图超时了' : '没能识别这两张照片',
      hint: e.code === 'TIMEOUT' ? '网络慢或照片太大，重试一次通常就好' : '换到光线充足处，保持同一角度重拍',
      debug: { lastHead: String(e.lastText || '').slice(0, 160) }
    }
  }

  if (data && data.error) {
    return { ok: false, code: 'UNCLEAR', msg: data.reason || '照片看不清', hint: data.hint || '光线充足、食物完整入镜后再拍' }
  }
  const dishes = (data.dishes || []).slice(0, 8).map((d, i) => ({
    id: 'd' + (i + 1),
    name: String(d.name || '').slice(0, 20),
    confidence: num(d.confidence, 0, 1, 0.6),
    note: String(d.note || '').slice(0, 60)
  }))
  if (!dishes.length) return { ok: false, code: 'UNCLEAR', msg: '没看出盘子里是什么', hint: '把餐盘完整拍进去，最好带上筷子和碗' }
  const questions = (data.questions || []).slice(0, 3).map((q, i) => ({
    id: 'q' + (i + 1),
    q: String(q.q || '').slice(0, 60),
    options: (q.options || []).slice(0, 5).map((o) => String(o).slice(0, 20)),
    why: String(q.why || '').slice(0, 40),
    dishId: String(q.dishId || '')
  }))
  return {
    ok: true,
    dishes,
    questions,
    reasoning: String(data.reasoning || '').slice(0, 400),
    ms: Date.now() - t0
  }
}

// 阶段二：结合回答估算分量 + 匹配食物库
async function estimate(event) {
  const t0 = Date.now()
  const openid = cloud.getWXContext().OPENID || ''
  const urls = []
  if (event.beforeFileID) urls.push(await fileToDataUrl(event.beforeFileID))
  if (event.afterFileID) urls.push(await fileToDataUrl(event.afterFileID))
  if (!urls.length) return { ok: false, code: 'BAD_INPUT', msg: '需要照片' }
  const oneShot = urls.length < 2

  const dishes = (event.dishes || []).slice(0, 8)
  const answers = event.answers || []
  const ansText = answers.length
    ? '用户回答了这些问题：' +
      answers
        .map((a) => '【' + String(a.q || '').slice(0, 40) + '】→ ' + String(a.answer || '').slice(0, 40))
        .join('；') +
      '。请以用户回答为准，不要再用你原来的猜测。'
    : '用户没有补充信息，请按你的判断估算。'

  const dishText = dishes.length ? '已识别到的菜品：' + dishes.map((d) => d.name).join('、') + '。' : ''

  const prompt = oneShot
    ? '只提供了一张照片：吃之前的样子。用户确认这餐**全部吃完了**（光盘、没有剩余）。' +
      dishText +
      ansText +
      ' 所以每道菜「吃掉的量 = 照片里吃之前的量」。请据此估算克数，给出每 100g 营养，按阶段二格式输出 JSON（leftGrams 一律写 0）。'
    : '这是同一餐的两张照片：第 1 张吃之前，第 2 张吃之后。' +
      dishText +
      ansText +
      ' 现在估算每道菜吃了多少克（用参照物和剩余比例），给出每 100g 营养，按阶段二格式输出 JSON。'

  let data
  try {
    data = await parseWithRetry(
      urls,
      [prompt, prompt + ' 只输出 JSON，不要多余文字。'],
      7000,
      0.2,
      null,
      t0 + DEADLINE_MS,
      [{ thinking: 'high' }, { thinking: 'low' }]
    )
  } catch (e) {
    return {
      ok: false,
      code: e.code || 'ERROR',
      msg: e.code === 'TIMEOUT' ? 'AI 估算超时了' : '估算失败，请重试',
      hint: e.code === 'TIMEOUT' ? '照片可能太大或网络慢，点重试通常就能成功' : '换个网络或稍后再试',
      debug: { lastHead: String(e.lastText || '').slice(0, 160) }
    }
  }

  if (data && data.error) {
    return { ok: false, code: 'UNCLEAR', msg: data.reason || '照片看不清', hint: data.hint || '重拍后再试' }
  }

  const rawItems = (data.items || []).slice(0, 12)
  if (!rawItems.length) return { ok: false, code: 'EMPTY_RESULT', msg: '没有估出吃了什么', hint: '重拍一张更清晰的饭后照片' }

  let foods = []
  try {
    foods = await allFoods(openid)
  } catch (e) {
    foods = []
  }

  const items = rawItems.map((it, i) => {
    const name = String(it.name || '食物').slice(0, 20)
    const eaten = Math.round(num(it.eatenGrams, 0, 2000, 100))
    const before = Math.round(num(it.beforeGrams, 0, 3000, eaten))
    const left = Math.round(num(it.leftGrams, 0, 3000, Math.max(0, before - eaten)))
    const p = it.per100 || {}
    const aiPer100 = {
      kcal: round1(num(p.kcal, 0, 900, 100)),
      protein: round1(num(p.protein, 0, 100, 0)),
      fat: round1(num(p.fat, 0, 100, 0)),
      carb: round1(num(p.carb, 0, 100, 0))
    }
    const food = matchFood(name, foods)
    const exact = food && normName(food.name) === normName(name)
    const per100 = food
      ? {
          kcal: round1(num(food.kcal, 0, 900, aiPer100.kcal)),
          protein: round1(num(food.protein, 0, 100, aiPer100.protein)),
          fat: round1(num(food.fat, 0, 100, aiPer100.fat)),
          carb: round1(num(food.carb, 0, 100, aiPer100.carb))
        }
      : aiPer100
    return {
      id: 'i' + (i + 1),
      name: exact ? food.name : name,
      matched: !!food,
      foodId: food ? food._id : '',
      grams: eaten,
      beforeGrams: before,
      leftGrams: left,
      per100,
      kcal: Math.round((per100.kcal * eaten) / 100),
      protein: round1((per100.protein * eaten) / 100),
      fat: round1((per100.fat * eaten) / 100),
      carb: round1((per100.carb * eaten) / 100),
      confidence: num(it.confidence, 0, 1, 0.6),
      note: String(it.note || '').slice(0, 60),
      aiName: name
    }
  })

  const total = { kcal: 0, protein: 0, fat: 0, carb: 0 }
  items.forEach((i) => {
    total.kcal += i.kcal
    total.protein += i.protein
    total.fat += i.fat
    total.carb += i.carb
  })
  total.protein = round1(total.protein)
  total.fat = round1(total.fat)
  total.carb = round1(total.carb)

  return {
    ok: true,
    items,
    total,
    reasoning: String(data.reasoning || '').slice(0, 600),
    summary: String(data.summary || '').slice(0, 200),
    confidence: num(data.confidence, 0, 1, 0.6),
    ms: Date.now() - t0
  }
}

exports.main = async (event) => {
  const action = (event && event.action) || 'identify'
  const t0 = Date.now()
  let out = null
  try {
    if (action === 'quick') out = await quick(event)
    else if (action === 'identify') out = await identify(event)
    else if (action === 'estimate') out = await estimate(event)
    else if (action === 'cleanup') {
      const list = [event.beforeFileID, event.afterFileID].filter(Boolean)
      if (list.length) {
        try {
          await cloud.deleteFile({ fileList: list })
        } catch (e) {
          /* ignore */
        }
      }
      out = { ok: true }
    } else if (action === 'logs') {
      const r = await db.collection('ai_logs').orderBy('createdAt', 'desc').limit(Number(event.limit) || 20).get()
      return { ok: true, rows: r.data || [] }
    } else out = { ok: false, msg: 'unknown action' }
  } catch (e) {
    out = { ok: false, code: 'FUNC_ERR', msg: (e && e.message) || '分析失败' }
  } finally {
    // 估算成功后删临时照片；失败时保留，方便用户直接点重试
    if (action === 'estimate' && out && out.ok && !event.keepFile) {
      const list = [event.beforeFileID, event.afterFileID].filter(Boolean)
      if (list.length) {
        try {
          await cloud.deleteFile({ fileList: list })
        } catch (e) {
          /* 删不掉不影响结果 */
        }
      }
    }
    // 自建日志（云端 CLS 日志未开通，便于排障）
    try {
      await db.collection('ai_logs').add({
        data: {
          action,
          ms: Date.now() - t0,
          ok: !!(out && out.ok),
          code: (out && out.code) || '',
          msg: (out && out.msg) || '',
          ms1: out && out.ms,
          createdAt: new Date()
        }
      })
    } catch (e) {
      /* 日志失败不影响主流程 */
    }
  }
  return out
}
