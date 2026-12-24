const cloud = require('wx-server-sdk')
const https = require('https')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const API_KEY = process.env.DEEPSEEK_KEY
const API_HOST = 'api.deepseek.com'
const MODEL = 'deepseek-flash'
const TIMEOUT = 50000

/* ---------------- 日期与目标推算 ---------------- */

function bjDate(offsetDays) {
  const t = new Date(Date.now() + 8 * 3600 * 1000 + (offsetDays || 0) * 86400000)
  return t.toISOString().slice(0, 10)
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

function calcGoals(p, weight, nowYear) {
  const w = Number(weight) || Number(p.weight) || 60
  const h = Number(p.height) || 165
  const age = clamp((nowYear || new Date().getFullYear()) - (Number(p.birthYear) || 1995), 14, 90)
  const male = p.sex === 'male'
  const bmrAuto = Math.round(
    male ? 10 * w + 6.25 * h - 5 * age + 5 : 10 * w + 6.25 * h - 5 * age - 161
  )
  const bmr = p.bmrMode === 'manual' && Number(p.bmrManual) > 0 ? Math.round(Number(p.bmrManual)) : bmrAuto
  const act = Number(p.activity) || 1.375
  const tdee = Math.round(bmr * act)
  const rate = Number(p.rate || 0.5)
  const cut = p.goalType !== 'maintain'
  const deficit = cut ? rate * 1100 : 0
  let upper, lower
  if (cut) {
    upper = tdee - 200
    lower = tdee - deficit
  } else {
    upper = tdee + 100
    lower = tdee - 100
  }
  lower = Math.max(lower, male ? 1500 : 1200, Math.round(bmr * 0.9))
  upper = Math.max(upper, lower + 80)
  const proteinLow = Math.round(w * (cut ? 1.6 : 1.2))
  const proteinHigh = Math.round(w * (cut ? 2.2 : 1.6))
  const fatLow = Math.max(Math.round(w * 0.6), Math.round((lower * 0.2) / 9))
  const fatHigh = Math.round((upper * 0.35) / 9)
  const fatTarget = Math.round((lower * 0.27) / 9)
  const carbLow = Math.max(100, Math.round((lower - proteinHigh * 4 - fatTarget * 9) / 4))
  const carbHigh = Math.max(carbLow + 20, Math.round((upper - proteinLow * 4 - fatLow * 9) / 4))
  return {
    bmr,
    tdee,
    lower: Math.round(lower),
    upper: Math.round(upper),
    proteinLow,
    proteinHigh,
    fatLow,
    fatHigh,
    carbLow,
    carbHigh,
    water: Math.round((w * 35) / 50) * 50,
    fiber: Math.round(w * 0.4),
    bmi: +(w / Math.pow(h / 100, 2)).toFixed(1)
  }
}

/* ---------------- 取数 ---------------- */

function bjToday() {
  return bjDate(0)
}

async function fetchAll(query, pageLimit) {
  const out = []
  let skip = 0
  const limit = pageLimit || 100
  for (;;) {
    const r = await query.skip(skip).limit(limit).get()
    out.push.apply(out, r.data || [])
    if (!r.data || r.data.length < limit) break
    skip += limit
    if (skip > 1000) break
  }
  return out
}

function num(v) {
  const n = Number(v)
  return isFinite(n) ? n : 0
}

function summarize(logs) {
  const s = {
    kcal: 0,
    protein: 0,
    fat: 0,
    carb: 0,
    fiber: 0,
    sugar: 0,
    water: 0,
    bowel: 0,
    steps: 0,
    sleep: null,
    weight: null,
    workouts: []
  }
  ;(logs || []).forEach((l) => {
    if (!l) return
    if (l.type === 'meal') {
      s.kcal += num(l.kcal)
      s.protein += num(l.protein)
      s.fat += num(l.fat)
      s.carb += num(l.carb)
      s.fiber += num(l.fiber)
      s.sugar += num(l.sugar)
    } else if (l.type === 'water') {
      s.water += num(l.amount || l.ml)
    } else if (l.type === 'bowel') {
      s.bowel += 1
    } else if (l.type === 'steps') {
      s.steps += num(l.steps)
    } else if (l.type === 'sleep') {
      s.sleep = l
    } else if (l.type === 'weight') {
      s.weight = l
    } else if (l.type === 'workout') {
      s.workouts.push(l)
    }
  })
  s.kcal = Math.round(s.kcal)
  s.protein = Math.round(s.protein)
  s.fat = Math.round(s.fat)
  s.carb = Math.round(s.carb)
  s.fiber = Math.round(s.fiber)
  s.sugar = Math.round(s.sugar)
  return s
}

async function getUser(openid) {
  const r = await db.collection('users').where({ _openid: openid }).limit(1).get()
  return (r.data && r.data[0]) || null
}

async function dayLogs(openid, date) {
  return fetchAll(db.collection('logs').where({ _openid: openid, date }), 100)
}

async function weightTrend(openid, endDate, days) {
  const list = []
  for (let i = 1; i <= (days || 7); i++) list.push(bjDate(-i))
  const from = list[list.length - 1]
  const rows = await fetchAll(
    db
      .collection('logs')
      .where({ _openid: openid, type: 'weight', date: db.command.gte(from) })
      .orderBy('date', 'asc'),
    100
  )
  return rows.map((r) => ({ date: r.date, weight: num(r.weight) })).filter((r) => r.weight > 0)
}

async function buildPayload(user, openid, date) {
  const logs = await dayLogs(openid, date)
  const s = summarize(logs)
  const wt = await weightTrend(openid, date, 7)
  const curWeight = (s.weight && num(s.weight.weight)) || num(user.weight)
  const goals = calcGoals(user, curWeight)
  const male = user.sex === 'male'
  return {
    date,
    gender: male ? '男' : '女',
    age: clamp(new Date().getFullYear() - num(user.birthYear), 14, 90),
    height: num(user.height),
    weight: curWeight,
    targetWeight: num(user.targetWeight),
    goalType: user.goalType === 'maintain' ? '维持' : '减脂',
    range: { lower: goals.lower, upper: goals.upper },
    bmr: goals.bmr,
    tdee: goals.tdee,
    targets: {
      proteinLow: goals.proteinLow,
      carbLow: goals.carbLow,
      carbHigh: goals.carbHigh,
      fatLow: goals.fatLow,
      fatHigh: goals.fatHigh,
      fiber: goals.fiber,
      water: goals.water
    },
    intake: { kcal: s.kcal, protein: s.protein, fat: s.fat, carb: s.carb, fiber: s.fiber, sugar: s.sugar },
    water: s.water,
    sleep: s.sleep
      ? {
          hours: num(s.sleep.hours),
          bed: s.sleep.bed || '',
          wake: s.sleep.wake || '',
          deep: num(s.sleep.deep),
          rem: num(s.sleep.rem),
          awake: num(s.sleep.awake)
        }
      : null,
    workouts: s.workouts.map((w) => ({
      type: w.typeName || w.name || '运动',
      minutes: num(w.minutes || w.duration),
      kcal: num(w.kcal)
    })),
    steps: s.steps,
    bowel: s.bowel,
    weightTrend: wt
  }
}

/* ---------------- 提示词 ---------------- */

const SYSTEM = `你是用户的减脂教练兼营养师，依据「昨天的完整数据」写一份具体、可执行的中文日报。用户在做减脂，目标是保住肌肉、稳住代谢、长期坚持。

【判定标准（全部按此，不要自创）】
1) 热量：看是否落在「区间下限–区间上限」内。低于下限的 80%，或低于基础代谢 BMR → 视为「缺口过大」，必须警告：基础代谢下降、肌肉流失、掉发/月经紊乱风险、后期易反弹。高于上限 → 吃多了，指出超出的量大概相当于什么。没有饮食记录时如实说「没记录」，不要当成 0 去评判。
2) 蛋白质：目标 = 体重×1.6g。低于 80% 要明确指出，说明后果（掉肌肉、饱腹感差、代谢下降）。
3) 碳水：应为总能量 45–65%（减脂期 40–50%），且不低于 130g。不足要说影响（糖原低、训练无力、情绪差、易暴食）并给今天怎么补；过高且蛋白不足 → 指出结构问题。
4) 脂肪：占总能量 20–35%，重点看优质脂肪（坚果、深海鱼、橄榄油、鸡蛋）。过低影响激素与脂溶性维生素；饱和脂肪/油炸过多就指出换掉哪一餐。
5) 膳食纤维：目标 25–30g，不足给具体补充（蔬菜 300–500g、全谷物）。
6) 饮水：按每日 ≥2000ml 判定（女性接近 1800ml 可视为达标；运动/出汗多需上浮 500ml 以上）。
7) 睡眠：7–9 小时为佳。少于 6 小时提醒对瘦素/饥饿素、第二天食欲与恢复的影响。
8) 运动与步数：有训练要肯定；久坐给最省力的建议（饭后走 20 分钟）。
9) 体重：只看近 7 天趋势，单日波动不算数。掉得比每周 1% 快 → 提醒放慢；连续 3 天不动且摄入在区间内 → 正常平台期。
10) 排便：连续 2 天没有或一天 ≥3 次提一句，通常与纤维/饮水有关。

【分性别】
- 男性：蛋白 1.6–2.2g/kg，热量可略激进，但不低于 BMR。
- 女性：蛋白 1.2–1.6g/kg；更关注铁、钙、优质脂肪与月经（能量可用性不足会闭经）；碳水不建议低于 100g。
- 不知道性别用中性建议。

【语气与边界】
- 中文，像懂行的朋友，具体到数字和食物，不说「加油」「棒棒」。
- 只依据数据；某项没有记录就写「没记录」，绝不猜测、不编造。
- 不做医学诊断、不推荐药物或补剂剂量。
- 做得好也要说清楚好在哪（具体到哪一餐、哪个数）。

【输出】只输出一个 JSON，不要 markdown、不要解释：
{"verdict":"很好|正常|偏差|注意","score":0-100,"headline":"一句话结论，20 字内","wins":["1-3 条，每条 25 字内"],"issues":["最多 4 条，每条 30 字内，必须具体"],"macro":{"carb":"一句话","protein":"一句话","fat":"一句话","fiber":"一句话","water":"一句话"},"actions":["今天 3-5 个具体动作，每条 25 字内且能量化"],"weightNote":"一句话，无数据填空串","sleepNote":"一句话","genderNote":"针对性别的一句话提醒，无则空串"}

【verdict 判定】
- 很好：热量在区间内 + 蛋白达标 + 睡眠 ≥7h + 有运动
- 正常：热量在区间内，另有 1–2 项不达标
- 偏差：热量低于下限 80% 或高于上限，或蛋白差 30g 以上
- 注意：连续吃太少（<BMR）、睡眠 <6h、或体重一周掉 >1.5%`

const FAMILY_SYSTEM = `你是这个家庭（2-4 人，可能都在减脂或维持）的饮食与健康教练。给你每个成员昨天的数据，写一份家庭日报，语气温和、不点名批评，重在看整体趋势和互相支持。

要求：
1) 先给家庭整体评价（1 句），再逐人给 1 条最值得注意的事（用「A」「B」代称，不写微信号）。
2) 突出「做得好的地方」，再给每人 1 个今天可以做到的小行动。
3) 指出家庭整体的共同问题（比如都吃太少、都缺蔬菜、都睡得晚），给一条家庭可执行建议。
4) 只依据数据；缺失就说「没记录」。
5) 中文，不超过 400 字总量。

【输出】只输出 JSON：
{"headline":"一句话家庭结论，20 字内","verdict":"很好|正常|偏差|注意","summary":"家庭整体 1-2 句","memberNotes":[{"name":"A","verdict":"很好|正常|偏差|注意","note":"一句话，<=30 字"}],"commonIssue":"共同问题一句话，没有填空串","suggestion":"一条家庭可执行建议，<=40 字","wins":["最多 3 条"]}`

/* ---------------- 模型调用 ---------------- */

function requestJSON(payload) {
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
        timeout: TIMEOUT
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
  s = s.replace(/[\u0000-\u001F]/g, ' ').replace(/,\s*([}\]])/g, '$1')
  return JSON.parse(s)
}

async function ask(system, userText, maxTokens) {
  const r = await requestJSON({
    model: MODEL,
    max_tokens: maxTokens || 2400,
    thinking: { type: 'disabled' },
    temperature: 0.2,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userText }
    ]
  })
  const ch = (r.choices && r.choices[0]) || {}
  const text = ch.message && ch.message.content
  if (!text) throw new Error('AI 没有返回内容（finish=' + (ch.finish_reason || '?') + '）')
  return extractJSON(text)
}

/* ---------------- 业务 ---------------- */

async function genDaily(openid, date) {
  const user = await getUser(openid)
  if (!user) return { ok: false, code: 'NO_USER', msg: '请先完成引导' }
  const payload = await buildPayload(user, openid, date)
  let json
  let fromCache = false
  const old = await db.collection('reports').where({ _openid: openid, date }).limit(1).get()
  if (old.data && old.data[0]) {
    json = old.data[0].json
    fromCache = true
  } else {
    json = await ask(SYSTEM, '这是用户昨天的数据（JSON）：\n' + JSON.stringify(payload) + '\n请写日报。', 2400)
    await db.collection('reports').add({
      data: { _openid: openid, date, json, createdAt: Date.now() }
    })
  }
  return { ok: true, date, data: json, payload, fromCache }
}

async function getFamilyOf(openid) {
  const user = await getUser(openid)
  if (!user || !user.familyId) return null
  const r = await db.collection('families').doc(user.familyId).get().catch(() => null)
  const fam = r && r.data
  if (!fam) return null
  return { family: fam, user }
}

async function genFamily(openid, date) {
  const f = await getFamilyOf(openid)
  if (!f) return { ok: false, code: 'NO_FAMILY', msg: '还没有加入家庭' }
  const old = await db.collection('reports_f').where({ familyId: f.family._id, date }).limit(1).get()
  if (old.data && old.data[0]) return { ok: true, date, data: old.data[0].json, fromCache: true }

  const members = f.family.memberIds || []
  const people = []
  const raw = []
  for (let i = 0; i < members.length; i++) {
    const ou = members[i]
    const u = await getUser(ou)
    if (!u) continue
    const payload = await buildPayload(u, ou, date)
    raw.push(payload)
    people.push({
      name: String.fromCharCode(65 + i),
      gender: payload.gender,
      weight: payload.weight,
      kcal: payload.intake.kcal,
      range: payload.range,
      protein: payload.intake.protein,
      proteinLow: payload.targets.proteinLow,
      water: payload.water,
      sleep: payload.sleep ? payload.sleep.hours : null,
      steps: payload.steps,
      workouts: payload.workouts.length
    })
  }
  if (!people.length) return { ok: false, code: 'NO_DATA', msg: '家庭里还没有成员数据' }

  const json = await ask(
    FAMILY_SYSTEM,
    '家庭成员昨天数据（JSON）：\n' + JSON.stringify(people) + '\n请写家庭日报。',
    1800
  )
  await db.collection('reports_f').add({
    data: { familyId: f.family._id, date, json, createdAt: Date.now() }
  })
  return { ok: true, date, data: json, members: people }
}

async function history(openid, scope, limit) {
  const n = Math.min(Number(limit) || 14, 30)
  if (scope === 'family') {
    const f = await getFamilyOf(openid)
    if (!f) return { ok: false, code: 'NO_FAMILY', msg: '还没有加入家庭' }
    const r = await db
      .collection('reports_f')
      .where({ familyId: f.family._id })
      .orderBy('date', 'desc')
      .limit(n)
      .get()
    return { ok: true, rows: (r.data || []).map((x) => ({ date: x.date, json: x.json })) }
  }
  const r = await db.collection('reports').where({ _openid: openid }).orderBy('date', 'desc').limit(n).get()
  return { ok: true, rows: (r.data || []).map((x) => ({ date: x.date, json: x.json })) }
}

async function getOne(openid, scope, date) {
  if (scope === 'family') {
    const f = await getFamilyOf(openid)
    if (!f) return { ok: false, code: 'NO_FAMILY', msg: '还没有加入家庭' }
    const r = await db
      .collection('reports_f')
      .where({ familyId: f.family._id, date })
      .limit(1)
      .get()
    const row = r.data && r.data[0]
    return row ? { ok: true, date, data: row.json } : { ok: false, code: 'EMPTY', msg: '这天还没有日报' }
  }
  const r = await db.collection('reports').where({ _openid: openid, date }).limit(1).get()
  const row = r.data && r.data[0]
  return row ? { ok: true, date, data: row.json } : { ok: false, code: 'EMPTY', msg: '这天还没有日报' }
}

exports.main = async (event) => {
  const wx = cloud.getWXContext()
  const openid = wx.OPENID
  const action = event.action || 'daily'
  const date = event.date || bjDate(-1)
  try {
    if (action === 'daily') return await genDaily(openid, date)
    if (action === 'family') return await genFamily(openid, date)
    if (action === 'history') return await history(openid, event.scope, event.limit)
    if (action === 'get') return await getOne(openid, event.scope, date)
    if (action === 'today') return { ok: true, date: bjToday(), yesterday: bjDate(-1) }
    return { ok: false, msg: 'unknown action' }
  } catch (e) {
    return { ok: false, code: 'ERR', msg: (e && e.message) || '生成失败' }
  }
}
