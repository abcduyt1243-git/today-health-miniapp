const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

function pad(n) {
  return n < 10 ? '0' + n : '' + n
}

// 统一转成北京时间（云函数默认 UTC）
function bj(d) {
  const t = new Date(d.getTime() + 8 * 3600 * 1000)
  return {
    date:
      t.getUTCFullYear() +
      '-' +
      pad(t.getUTCMonth() + 1) +
      '-' +
      pad(t.getUTCDate()),
    time: pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes())
  }
}

function parseDate(s) {
  if (!s) return null
  const str = String(s).trim()
  const m = str.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\s*([+-]\d{2}:?\d{2}))?$/
  )
  if (m) {
    const tz = (m[7] || '+08:00').replace(/([+-]\d{2})(\d{2})/, '$1:$2')
    const d = new Date(
      m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + (m[6] || '00') + tz
    )
    return isNaN(d.getTime()) ? null : d
  }
  const d = new Date(str)
  return isNaN(d.getTime()) ? null : d
}

function num(v) {
  const n = Number(v)
  return isFinite(n) ? n : 0
}

// 把 HAE 的时长统一成小时
function hours(v) {
  const n = num(v)
  if (!n) return 0
  return n > 24 ? Math.round((n / 60) * 10) / 10 : Math.round(n * 10) / 10
}

// 把 HAE 的能量统一换算成 kcal（可能是 kJ）
function toKcal(q) {
  if (q == null) return 0
  const v = num(typeof q === 'object' ? q.qty : q)
  const u = String((typeof q === 'object' && q.units) || '').toLowerCase()
  if (u === 'kj') return v / 4.184
  if (u === 'cal') return v / 1000
  return v
}

function getToken(event) {
  const h = event.headers || {}
  const pick = (k) => h[k] || h[k.toLowerCase()] || h[k.toUpperCase()]
  const auth = pick('authorization') || pick('Authorization')
  if (auth) {
    return cleanToken(String(auth))
  }
  const t = pick('x-ingest-token')
  if (t) return cleanToken(String(t))
  const q = event.queryStringParameters || event.queryString || {}
  if (q.token) return cleanToken(String(q.token))
  return ''
}

// 兼容 "Bearer xxx"、"Bearerxxx"、带引号、带空格等写法
function cleanToken(s) {
  let t = String(s || '').trim()
  t = t.replace(/^["'`]|["'`]$/g, '').trim()
  if (/^bearer/i.test(t)) t = t.replace(/^bearer/i, '').trim()
  if (/^token/i.test(t)) t = t.replace(/^token/i, '').trim()
  return t
}

async function findUserByToken(token) {
  if (!token || token.length < 16) return null
  let r = await db.collection('users').where({ ingestToken: token }).limit(1).get()
  if (r.data[0]) return r.data[0]
  const lower = token.toLowerCase()
  if (lower !== token) {
    r = await db.collection('users').where({ ingestToken: lower }).limit(1).get()
    return r.data[0] || null
  }
  return null
}

function collectMetrics(body) {
  const out = []
  const push = (arr) => {
    if (Array.isArray(arr)) arr.forEach((x) => out.push(x))
  }
  const data = body.data || body
  push(data.metrics)
  if (body.metrics) push(body.metrics)
  return out
}

function collectWorkouts(body) {
  const data = body.data || body
  if (Array.isArray(data.workouts)) return data.workouts
  if (Array.isArray(body.workouts)) return body.workouts
  return []
}

// 一天一条：同一晚重复上传就覆盖
async function upsertSleep(openid, item) {
  const start = parseDate(item.sleepStart || item.start || item.date)
  const end = parseDate(item.sleepEnd || item.end)
  const d = bj(parseDate(item.date) || start || new Date())
  const deepH = hours(item.deep)
  const coreH = hours(item.core)
  const remH = hours(item.rem)
  const awakeH = hours(item.awake)
  // HAE v2 有时 asleep/inBed 为 0，用阶段之和兜底
  const stageSum = Math.round((deepH + coreH + remH) * 100) / 100
  const hrs = hours(
    num(item.totalSleep) || num(item.asleep) || stageSum || num(item.inBed) || num(item.duration)
  )
  if (!hrs || hrs > 24) return false

  const doc = {
    type: 'sleep',
    date: d.date,
    hours: hrs,
    bed: start ? bj(start).time : '',
    wake: end ? bj(end).time : '',
    deep: deepH,
    core: coreH,
    rem: remH,
    awake: awakeH,
    source: 'hae',
    startAt: start ? start.getTime() : 0,
    updatedAt: Date.now()
  }

  const col = db.collection('logs')
  const ex = await col.where({ _openid: openid, type: 'sleep', date: d.date }).limit(1).get()
  if (ex.data.length) {
    await col.doc(ex.data[0]._id).update({ data: doc })
  } else {
    doc._openid = openid
    doc.createdAt = Date.now()
    await col.add({ data: doc })
  }
  return true
}

async function upsertWorkout(openid, item) {
  const start = parseDate(item.start || item.date)
  if (!start) return false
  const end = parseDate(item.end)
  // HAE v2 的 duration 单位是秒；旧格式/简化格式是分钟
  let durationMin = 0
  if (end) durationMin = Math.round((end - start) / 60000)
  if (!durationMin) {
    const raw = num(item.duration)
    durationMin = raw > 600 ? Math.round(raw / 60) : Math.round(raw)
  }
  // 能量统一换算成 kcal（HAE 可能给 kJ）
  let kcal = 0
  if (item.activeEnergyBurned) {
    kcal = toKcal(item.activeEnergyBurned)
  } else if (Array.isArray(item.activeEnergy)) {
    item.activeEnergy.forEach((x) => (kcal += toKcal(x)))
  } else {
    kcal = num(item.calories)
  }
  const totalKcal = item.totalEnergy ? toKcal(item.totalEnergy) : 0

  // 距离统一成 km
  let distanceKm = 0
  if (item.distance) {
    const dv = num(item.distance.qty)
    const du = String(item.distance.units || '').toLowerCase()
    if (du === 'mi') distanceKm = dv * 1.609
    else if (du === 'm') distanceKm = dv / 1000
    else distanceKm = dv
  }

  // 步数：stepCount 是时间序列数组
  let steps = 0
  if (Array.isArray(item.stepCount)) {
    item.stepCount.forEach((x) => (steps += num(x.qty)))
  } else if (item.stepCount) {
    steps = num(item.stepCount.qty || item.stepCount)
  }

  const d = bj(start)
  const name = item.name || (item.workoutActivityType && item.workoutActivityType.name) || item.workoutType || '运动'
  const doc = {
    type: 'workout',
    date: d.date,
    time: d.time,
    workoutType: name,
    minutes: durationMin,
    kcal: Math.round(kcal),
    totalKcal: Math.round(totalKcal),
    distanceKm: Math.round(distanceKm * 100) / 100,
    steps: Math.round(steps),
    source: 'hae',
    startAt: start.getTime(),
    updatedAt: Date.now()
  }

  const col = db.collection('logs')
  const ex = await col
    .where({ _openid: openid, type: 'workout', startAt: start.getTime() })
    .limit(1)
    .get()
  if (ex.data.length) {
    await col.doc(ex.data[0]._id).update({ data: doc })
  } else {
    doc._openid = openid
    doc.createdAt = Date.now()
    await col.add({ data: doc })
  }
  return true
}

// 每天一条步数
async function upsertSteps(openid, date, steps) {
  if (!date || !steps) return false
  const col = db.collection('logs')
  const ex = await col.where({ _openid: openid, type: 'steps', date: date }).limit(1).get()
  const doc = {
    type: 'steps',
    date: date,
    steps: Math.round(steps),
    source: 'hae',
    updatedAt: Date.now()
  }
  if (ex.data.length) {
    await col.doc(ex.data[0]._id).update({ data: doc })
  } else {
    doc._openid = openid
    doc.createdAt = Date.now()
    await col.add({ data: doc })
  }
  return true
}

// 每日活动能量（kcal）：同一天多条样本累加后覆盖写入
async function upsertActive(openid, date, kcal) {
  if (!date || !(kcal > 0)) return false
  const col = db.collection('logs')
  const ex = await col.where({ _openid: openid, type: 'active', date: date }).limit(1).get()
  const doc = {
    type: 'active',
    date: date,
    kcal: Math.round(kcal),
    source: 'hae',
    updatedAt: Date.now()
  }
  if (ex.data.length) {
    await col.doc(ex.data[0]._id).update({ data: doc })
  } else {
    doc._openid = openid
    doc.createdAt = Date.now()
    await col.add({ data: doc })
  }
  return true
}

// 简化格式：{ sleep: [...], workouts: [...] }
async function handleSimple(openid, body) {
  let sleep = 0
  let workout = 0
  const sleeps = Array.isArray(body.sleep) ? body.sleep : body.type === 'sleep' ? [body] : []
  for (let i = 0; i < sleeps.length; i++) {
    const it = sleeps[i] || {}
    const hrs = num(it.hours || it.totalSleep)
    if (!it.date || !hrs) continue
    const doc = {
      type: 'sleep',
      date: String(it.date),
      hours: Math.round(hrs * 10) / 10,
      bed: it.bed || '',
      wake: it.wake || '',
      deep: num(it.deep),
      rem: num(it.rem),
      awake: num(it.awake),
      source: 'shortcut',
      updatedAt: Date.now()
    }
    const col = db.collection('logs')
    const ex = await col.where({ _openid: openid, type: 'sleep', date: doc.date }).limit(1).get()
    if (ex.data.length) await col.doc(ex.data[0]._id).update({ data: doc })
    else {
      doc._openid = openid
      doc.createdAt = Date.now()
      await col.add({ data: doc })
    }
    sleep++
  }

  const list = Array.isArray(body.workouts) ? body.workouts : body.type === 'workout' ? [body] : []
  for (let i = 0; i < list.length; i++) {
    const it = list[i] || {}
    if (!it.date) continue
    const doc = {
      type: 'workout',
      date: String(it.date),
      time: it.time || '',
      workoutType: it.name || it.workoutType || '运动',
      minutes: Math.round(num(it.minutes || it.duration)),
      kcal: Math.round(num(it.kcal || it.calories)),
      source: 'shortcut',
      updatedAt: Date.now()
    }
    const col = db.collection('logs')
    const ex = await col
      .where({ _openid: openid, type: 'workout', date: doc.date, workoutType: doc.workoutType, time: doc.time })
      .limit(1)
      .get()
    if (ex.data.length) await col.doc(ex.data[0]._id).update({ data: doc })
    else {
      doc._openid = openid
      doc.createdAt = Date.now()
      await col.add({ data: doc })
    }
    workout++
  }
  return { sleep: sleep, workout: workout }
}

async function handleIngest(event) {
  const token = getToken(event)
  const user = await findUserByToken(token)
  if (!user) {
    return json(401, { ok: false, msg: 'token 无效或未配置' })
  }

  let body = event.body
  if (typeof body === 'string') {
    try {
      body = event.isBase64Encoded
        ? JSON.parse(Buffer.from(body, 'base64').toString('utf8'))
        : JSON.parse(body)
    } catch (e) {
      return json(400, { ok: false, msg: 'body 不是合法 JSON' })
    }
  }
  if (!body || typeof body !== 'object') {
    return json(400, { ok: false, msg: '缺少 body' })
  }

  let sleep = 0
  let workout = 0
  let steps = 0
  let active = 0

  const isSimple =
    Array.isArray(body.sleep) || (Array.isArray(body.workouts) && !body.data)

  if (isSimple) {
    const r = await handleSimple(user._openid, body)
    sleep = r.sleep
    workout = r.workout
  } else {
    const metrics = collectMetrics(body)
    for (let i = 0; i < metrics.length; i++) {
      const m = metrics[i]
      if (!m) continue
      if (m.name === 'step_count') {
        const rows = Array.isArray(m.data) ? m.data : []
        const byDate = {}
        rows.forEach((r) => {
          const dt = parseDate(r.date)
          if (!dt) return
          const dd = bj(dt).date
          byDate[dd] = (byDate[dd] || 0) + num(r.qty)
        })
        for (const k in byDate) {
          try {
            await upsertSteps(user._openid, k, Math.round(byDate[k]))
            steps++
          } catch (e) {
            console.log('steps fail', e.message)
          }
        }
        continue
      }
      if (m.name === 'active_energy') {
        const rows = Array.isArray(m.data) ? m.data : []
        const byDate = {}
        rows.forEach((r) => {
          const dt = parseDate(r.date)
          if (!dt) return
          const dd = bj(dt).date
          let v = num(r.qty)
          const u = String(m.units || (r && r.units) || '').toLowerCase()
          if (u === 'kj') v = v / 4.184
          byDate[dd] = (byDate[dd] || 0) + v
        })
        for (const k in byDate) {
          try {
            await upsertActive(user._openid, k, byDate[k])
            active++
          } catch (e) {
            console.log('active fail', e.message)
          }
        }
        continue
      }
      if (m.name !== 'sleep_analysis') continue
      const rows = Array.isArray(m.data) ? m.data : []
      for (let j = 0; j < rows.length; j++) {
        try {
          if (await upsertSleep(user._openid, rows[j])) sleep++
        } catch (e) {
          console.log('sleep fail', e.message)
        }
      }
    }

    const workouts = collectWorkouts(body)
    for (let i = 0; i < workouts.length; i++) {
      try {
        if (await upsertWorkout(user._openid, workouts[i])) workout++
      } catch (e) {
        console.log('workout fail', e.message)
      }
    }
  }

  if (sleep || workout) {
    try {
      await db.collection('users').doc(user._id).update({
        data: { lastIngestAt: Date.now(), lastIngestCount: sleep + workout }
      })
    } catch (e) {}
  }

  return json(200, { ok: true, sleep: sleep, workout: workout, steps: steps, active: active })
}

function json(statusCode, obj) {
  return {
    statusCode: statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*'
    },
    body: JSON.stringify(obj)
  }
}

async function logRequest(entry) {
  const data = Object.assign({ createdAt: Date.now() }, entry)
  try {
    await db.collection('ingest_logs').add({ data: data })
  } catch (e) {
    try {
      await db.createCollection('ingest_logs')
      await db.collection('ingest_logs').add({ data: data })
    } catch (e2) {
      console.log('log fail', e2.message)
    }
  }
}

async function debugInfo(event) {
  const token = getToken(event)
  const user = await findUserByToken(token)
  if (!user) return json(401, { ok: false, msg: 'token 无效' })
  const r = await db
    .collection('logs')
    .where({ _openid: user._openid })
    .orderBy('createdAt', 'desc')
    .limit(10)
    .get()
  let hits = []
  try {
    const h = await db.collection('ingest_logs').orderBy('createdAt', 'desc').limit(10).get()
    hits = h.data
  } catch (e) {}
  return json(200, {
    ok: true,
    user: {
      name: user.name,
      lastIngestAt: user.lastIngestAt || 0,
      lastIngestCount: user.lastIngestCount || 0
    },
    logs: r.data.map((x) => ({
      type: x.type,
      date: x.date,
      hours: x.hours,
      bed: x.bed,
      wake: x.wake,
      deep: x.deep,
      core: x.core,
      rem: x.rem,
      awake: x.awake,
      kcal: x.kcal,
      minutes: x.minutes,
      workoutType: x.workoutType,
      distanceKm: x.distanceKm,
      steps: x.steps,
      totalKcal: x.totalKcal,
      source: x.source,
      createdAt: x.createdAt
    })),
    hits: hits
  })
}

exports.main = async (event) => {
  // HTTP 访问服务 / API 网关触发
  if (event.httpMethod) {
    const q = event.queryStringParameters || {}
    if (event.httpMethod === 'GET') {
      if (q.debug) {
        try {
          return await debugInfo(event)
        } catch (e) {
          return json(500, { ok: false, msg: e.message })
        }
      }
      return json(200, { ok: true, msg: 'ingest 正常，请用 POST 上传数据' })
    }

    const token = getToken(event)
    const bodyStr = typeof event.body === 'string' ? event.body : ''
    let resp
    try {
      resp = await handleIngest(event)
    } catch (e) {
      resp = json(500, { ok: false, msg: e.message || '服务异常' })
    }
    try {
      await logRequest({
        method: event.httpMethod,
        path: event.path || '',
        bodyLen: bodyStr.length,
        tokenTail: token ? token.slice(-6) : '',
        status: resp.statusCode,
        result: String(resp.body).slice(0, 400),
        sample: bodyStr.slice(0, 600)
      })
    } catch (e) {}
    return resp
  }
  return json(400, { ok: false, msg: '请通过 HTTP 访问服务调用' })
}
