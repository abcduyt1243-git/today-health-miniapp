const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

function genToken() {
  return crypto.randomBytes(16).toString('hex')
}

const DEFAULT_USER = {
  name: '我',
  sex: 'female',
  birthYear: 1996,
  height: 165,
  weight: 60,
  targetWeight: 55,
  activity: 1.375,
  rate: 0.5,
  bmrMode: 'auto',
  bmrManual: 0,
  goalType: 'cut',
  waterGoal: 2000,
  cupSize: 250,
  onboarded: false
}

// [名称, 热量, 蛋白, 脂肪, 碳水, 分类, 品牌, 份量]
const FOODS = [
  ['燕麦片', 389, 13, 7, 66, '主食', '桂格', [['碗', 40], ['勺', 12]]],
  ['纯牛奶', 54, 3, 3.2, 3.4, '奶豆', '伊利', [['杯', 250]]],
  ['白米饭', 116, 2.6, 0.3, 25.9, '主食', '', [['碗', 150]]],
  ['鸡胸肉', 133, 24, 2.5, 0, '肉蛋', '', [['块', 120]]],
  ['西兰花', 36, 4.1, 0.6, 4.3, '蔬果', '', [['份', 150]]],
  ['三文鱼', 139, 17, 7.8, 0, '肉蛋', '', [['份', 100]]],
  ['红薯', 86, 1.6, 0.2, 20, '主食', '', [['个', 200]]],
  ['无糖酸奶', 62, 3.5, 3.2, 4.5, '奶豆', '简爱', [['杯', 150]]],
  ['苹果', 53, 0.2, 0.2, 13.5, '蔬果', '', [['个', 200]]],
  ['拿铁', 55, 3, 3, 4, '饮品', '', [['杯', 250]]],
  ['全麦面包', 246, 9, 3.5, 45, '主食', '桃李', [['片', 35]]],
  ['鸡蛋', 144, 13, 9.5, 1.1, '肉蛋', '', [['个', 50]]],
  ['香蕉', 93, 1.4, 0.2, 22, '蔬果', '', [['根', 120]]],
  ['牛肉', 125, 19.9, 4.2, 2, '肉蛋', '', [['份', 100]]],
  ['豆腐', 82, 8.1, 3.7, 4.2, '奶豆', '', [['块', 100]]],
  ['玉米', 112, 4, 1.2, 22.8, '主食', '', [['根', 200]]],
  ['薯片', 548, 7, 35, 53, '零食', '乐事', [['包', 70]]],
  ['乳清蛋白粉', 380, 80, 5, 8, '奶豆', 'MyProtein', [['勺', 30]]],
  ['牛油果', 171, 2, 15, 7.4, '蔬果', '', [['个', 150]]],
  ['意面', 158, 5.8, 0.9, 31, '主食', '', [['份', 200]]],
  ['蔬菜沙拉', 45, 1.5, 2, 5, '蔬果', '', [['份', 150]]],
  ['混合坚果', 607, 20, 54, 20, '零食', '', [['把', 25]]],
  ['可乐', 43, 0, 0, 10.6, '饮品', '可口可乐', [['罐', 330]]],
  ['黑巧克力', 586, 4.3, 40, 53, '零食', '', [['块', 10]]],
  ['麻辣烫', 120, 7, 6, 9, '外卖', '', [['份', 400]]],
  ['蓝莓', 57, 0.7, 0.3, 14, '蔬果', '', [['盒', 125]]],
  ['菠菜', 28, 2.6, 0.3, 4.5, '蔬果', '', [['份', 150]]],
  ['虾仁', 93, 18, 1, 1, '肉蛋', '', [['份', 100]]],
  ['美式咖啡', 2, 0.2, 0, 0.3, '饮品', '星巴克', [['杯', 350]]],
  ['便利店饭团', 180, 4, 3, 35, '外卖', '', [['个', 110]]]
]

const FOOD_LIB = require('./foods-data')

// 系统预设食物库：全局一份，不归属任何用户
async function ensureSystemFoods() {
  const col = db.collection('foods_sys')
  const have = new Set()
  let skip = 0
  while (skip < 2000) {
    const r = await col.skip(skip).limit(100).get()
    if (!r.data.length) break
    r.data.forEach((x) => have.add(x.name))
    skip += r.data.length
    if (r.data.length < 100) break
  }
  const missing = FOOD_LIB.filter((f) => !have.has(f[0]))
  let added = 0
  for (let i = 0; i < missing.length; i += 15) {
    const batch = missing.slice(i, i + 15).map((f) => ({
      name: f[0],
      kcal: f[1],
      protein: f[2],
      fat: f[3],
      carb: f[4],
      category: f[5],
      brand: f[6],
      portions: f[7].map((p) => ({ label: p[0], grams: p[1] })),
      sodium: f[8] || 0,
      fiber: f[9] || 0,
      barcode: '',
      isCustom: false,
      sys: true,
      createdAt: Date.now()
    }))
    await Promise.all(batch.map((d) => col.add({ data: d })))
    added += batch.length
  }
  return added
}

// 把早期「灌进个人食物库」的预设食物迁出去（isCustom 不为 true 的都是当初系统灌的）
async function migratePresetFoods(openid) {
  const col = db.collection('foods')
  const mine = []
  let skip = 0
  while (skip < 1000) {
    const r = await col.where({ _openid: openid }).skip(skip).limit(100).get()
    if (!r.data.length) break
    r.data.forEach((x) => mine.push(x))
    skip += r.data.length
    if (r.data.length < 100) break
  }
  const stale = mine.filter((x) => x.isCustom !== true)
  let removed = 0
  for (let i = 0; i < stale.length; i += 10) {
    const batch = stale.slice(i, i + 10)
    await Promise.all(
      batch.map((x) =>
        col
          .doc(x._id)
          .remove()
          .then(() => removed++)
          .catch(() => {})
      )
    )
  }
  return removed
}

async function ensureCollections() {
  const names = [
    'users',
    'foods',
    'foods_sys',
    'foods_fam',
    'families',
    'logs',
    'ai_logs',
    'reports',
    'reports_f'
  ]
  for (let i = 0; i < names.length; i++) {
    try {
      await db.createCollection(names[i])
    } catch (e) {
      // 已存在时忽略
    }
  }
}

async function init(openid) {
  await ensureCollections()
  const users = db.collection('users')
  const ur = await users.where({ _openid: openid }).limit(1).get()
  let user = ur.data[0]
  if (!user) {
    const data = Object.assign({}, DEFAULT_USER, {
      _openid: openid,
      ingestToken: genToken(),
      createdAt: Date.now()
    })
    const add = await users.add({ data })
    user = Object.assign({ _id: add._id }, data)
  } else if (!user.ingestToken) {
    // 老用户补一个令牌
    const token = genToken()
    await users.doc(user._id).update({ data: { ingestToken: token } })
    user.ingestToken = token
  }
  if (Number(user.foodLib) !== 4) {
    try {
      await ensureSystemFoods()
      const removed = await migratePresetFoods(openid)
      await users.doc(user._id).update({ data: { foodLib: 4 } })
      user.foodLib = 4
      console.log('foodLib migrate, removed', removed)
    } catch (e) {
      console.log('ensureSystemFoods fail', e.message)
    }
  } else {
    try {
      await ensureSystemFoods()
    } catch (e) {
      console.log('ensureSystemFoods fail', e.message)
    }
  }
  return { ok: true, user }
}

// 取分页的全部数据（云函数端最多 100/次）
async function fetchAll(query, pageLimit) {
  const out = []
  let skip = 0
  const lim = pageLimit || 100
  while (skip < 2000) {
    const r = await query.skip(skip).limit(lim).get()
    if (!r.data.length) break
    out.push.apply(out, r.data)
    skip += r.data.length
    if (r.data.length < lim) break
  }
  return out
}

// 添加食物时可用：我的 → 家庭 → 系统（三层合并，带 layer 标记）
async function listFoods(openid) {
  const user = await getUserByOpenid(openid)
  const fam = await familyOf(user)
  const mine = await fetchAll(db.collection('foods').where({ _openid: openid }).orderBy('createdAt', 'asc'))
  const famFoods = fam
    ? await fetchAll(db.collection('foods_fam').where({ familyId: fam._id }).orderBy('createdAt', 'asc'))
    : []
  const sys = await fetchAll(db.collection('foods_sys').orderBy('createdAt', 'asc'))
  mine.forEach((x) => {
    x.sys = false
    x.layer = 'mine'
  })
  famFoods.forEach((x) => {
    x.sys = false
    x.layer = 'family'
  })
  sys.forEach((x) => {
    x.sys = true
    x.layer = 'sys'
  })
  return { ok: true, foods: mine.concat(famFoods, sys) }
}

async function myFoods(openid) {
  const user = await getUserByOpenid(openid)
  const fam = await familyOf(user)
  const mine = await fetchAll(db.collection('foods').where({ _openid: openid }).orderBy('createdAt', 'asc'))
  const famFoods = fam
    ? await fetchAll(db.collection('foods_fam').where({ familyId: fam._id }).orderBy('createdAt', 'asc'))
    : []
  mine.forEach((x) => {
    x.sys = false
    x.layer = 'mine'
  })
  famFoods.forEach((x) => {
    x.sys = false
    x.layer = 'family'
  })
  return { ok: true, foods: mine.concat(famFoods), familyId: fam ? fam._id : '' }
}

// 在我的食物库 / 家庭共享之间搬一条食物
async function moveFood(openid, id, layer) {
  const user = await getUserByOpenid(openid)
  const fam = await familyOf(user)
  const hit = await findEditableFood(openid, id)
  if (!hit) return { ok: false, msg: '无权限' }
  const target = layer === 'family' ? 'foods_fam' : 'foods'
  if (target === hit.coll) return { ok: true, layer: hit.coll === 'foods_fam' ? 'family' : 'mine', moved: false }
  if (target === 'foods_fam') {
    if (!fam) return { ok: false, msg: '你还没有加入家庭' }
    if (hit.doc._openid !== openid) return { ok: false, msg: '只能移动自己添加的食物' }
  } else if (hit.doc._openid !== openid) {
    return { ok: false, msg: '家庭共享的食物由添加者管理' }
  }
  const doc = Object.assign({}, hit.doc)
  delete doc._id
  delete doc._openid
  if (target === 'foods_fam') {
    doc.familyId = fam._id
    doc.createdBy = openid
  } else {
    delete doc.familyId
    delete doc.createdBy
    doc._openid = openid
  }
  const add = await db.collection(target).add({ data: doc })
  await db.collection(hit.coll).doc(id).remove()
  return { ok: true, id: add._id, layer: target === 'foods_fam' ? 'family' : 'mine', moved: true }
}

/* ---------------- 家庭共享 ---------------- */

const MAX_MEMBERS = 6

function genInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

async function getUserByOpenid(openid) {
  const r = await db.collection('users').where({ _openid: openid }).limit(1).get()
  return (r.data && r.data[0]) || null
}

async function familyOf(user) {
  if (!user || !user.familyId) return null
  const r = await db.collection('families').doc(user.familyId).get().catch(() => null)
  return (r && r.data) || null
}

async function getFamily(openid) {
  const user = await getUserByOpenid(openid)
  const family = await familyOf(user)
  if (!family) return { ok: true, family: null }
  const members = []
  for (let i = 0; i < (family.memberIds || []).length; i++) {
    const ou = family.memberIds[i]
    const u = await getUserByOpenid(ou)
    members.push({
      openid: ou,
      isMe: ou === openid,
      name: (u && u.name) || '成员',
      sex: (u && u.sex) || '',
      weight: (u && u.weight) || null,
      targetWeight: (u && u.targetWeight) || null,
      onboarded: !!(u && u.onboarded)
    })
  }
  return {
    ok: true,
    family: {
      _id: family._id,
      code: family.code,
      codeExpireAt: family.codeExpireAt,
      ownerId: family.ownerId,
      isOwner: family.ownerId === openid,
      members
    }
  }
}

async function createFamily(openid) {
  const user = await getUserByOpenid(openid)
  if (!user) return { ok: false, msg: '用户不存在' }
  if (user.familyId) return { ok: false, msg: '你已经在家庭里了' }
  const data = {
    code: genInviteCode(),
    codeExpireAt: Date.now() + 24 * 3600 * 1000,
    memberIds: [openid],
    ownerId: openid,
    createdAt: Date.now()
  }
  const add = await db.collection('families').add({ data })
  await db.collection('users').doc(user._id).update({ data: { familyId: add._id } })
  return getFamily(openid)
}

async function joinFamily(openid, code) {
  const c = String(code || '').trim().toUpperCase()
  if (c.length !== 6) return { ok: false, msg: '邀请码是 6 位字母或数字' }
  const user = await getUserByOpenid(openid)
  if (!user) return { ok: false, msg: '用户不存在' }
  if (user.familyId) return { ok: false, msg: '你已经在家庭里了，先退出再加入' }
  const r = await db.collection('families').where({ code: c }).limit(1).get()
  const fam = r.data && r.data[0]
  if (!fam) return { ok: false, msg: '邀请码不存在，检查一下大小写' }
  if (fam.codeExpireAt && Date.now() > fam.codeExpireAt) {
    return { ok: false, msg: '邀请码已过期，让对方在家庭页重新生成' }
  }
  const ids = fam.memberIds || []
  if (ids.length >= MAX_MEMBERS) return { ok: false, msg: '家庭人数已满（最多 ' + MAX_MEMBERS + ' 人）' }
  await db.collection('families').doc(fam._id).update({ data: { memberIds: ids.concat([openid]) } })
  await db.collection('users').doc(user._id).update({ data: { familyId: fam._id } })
  return getFamily(openid)
}

async function leaveFamily(openid) {
  const user = await getUserByOpenid(openid)
  if (!user || !user.familyId) return { ok: false, msg: '你还没有加入家庭' }
  const fam = await familyOf(user)
  if (fam) {
    const ids = (fam.memberIds || []).filter((x) => x !== openid)
    if (ids.length) {
      const patch = { memberIds: ids }
      if (fam.ownerId === openid) patch.ownerId = ids[0]
      await db.collection('families').doc(fam._id).update({ data: patch })
    } else {
      // 最后一个人退出：保留家庭与历史（日报/共享食物仍可查），但清空成员
      await db.collection('families').doc(fam._id).update({ data: { memberIds: [], ownerId: '' } })
    }
  }
  await db.collection('users').doc(user._id).update({ data: { familyId: '' } })
  return { ok: true }
}

async function refreshInvite(openid) {
  const user = await getUserByOpenid(openid)
  const fam = await familyOf(user)
  if (!fam) return { ok: false, msg: '你还没有加入家庭' }
  const data = { code: genInviteCode(), codeExpireAt: Date.now() + 24 * 3600 * 1000 }
  await db.collection('families').doc(fam._id).update({ data })
  return { ok: true, code: data.code, codeExpireAt: data.codeExpireAt }
}

function bjTodayStr() {
  const t = new Date(Date.now() + 8 * 3600 * 1000)
  return t.toISOString().slice(0, 10)
}

function summarizeLogs(logs) {
  const s = { kcal: 0, protein: 0, water: 0, bowel: 0, steps: 0, sleepHours: 0, workoutMin: 0, workoutKcal: 0, weight: null }
  ;(logs || []).forEach((l) => {
    if (!l) return
    if (l.type === 'meal') {
      s.kcal += Number(l.kcal) || 0
      s.protein += Number(l.protein) || 0
    } else if (l.type === 'water') s.water += Number(l.ml) || 0
    else if (l.type === 'bowel') s.bowel += 1
    else if (l.type === 'steps') s.steps += Number(l.steps) || 0
    else if (l.type === 'sleep') s.sleepHours = Number(l.hours) || 0
    else if (l.type === 'workout') {
      s.workoutMin += Number(l.minutes) || 0
      s.workoutKcal += Number(l.kcal) || 0
    } else if (l.type === 'weight') s.weight = Number(l.weight) || null
  })
  s.kcal = Math.round(s.kcal)
  s.protein = Math.round(s.protein)
  return s
}

// 家庭成员当日概览（只读）
async function memberOverview(openid, date) {
  const user = await getUserByOpenid(openid)
  const fam = await familyOf(user)
  if (!fam) return { ok: false, code: 'NO_FAMILY', msg: '还没有加入家庭' }
  const day = date || bjTodayStr()
  const out = []
  const ids = fam.memberIds || []
  for (let i = 0; i < ids.length; i++) {
    const ou = ids[i]
    const u = await getUserByOpenid(ou)
    const logs = await fetchAll(db.collection('logs').where({ _openid: ou, date: day }))
    const s = summarizeLogs(logs)
    out.push({
      openid: ou,
      isMe: ou === openid,
      name: (u && u.name) || '成员',
      sex: (u && u.sex) || '',
      weight: (u && u.weight) || null,
      onboarded: !!(u && u.onboarded),
      summary: s
    })
  }
  return { ok: true, date: day, members: out }
}

async function saveUser(openid, patch) {
  const allow = [
    'name', 'sex', 'birthYear', 'height', 'weight', 'targetWeight',
    'activity', 'rate', 'bmrMode', 'bmrManual', 'goalType',
    'waterGoal', 'cupSize', 'onboarded'
  ]
  const data = {}
  allow.forEach((k) => {
    if (patch && patch[k] !== undefined) data[k] = patch[k]
  })
  data.updatedAt = Date.now()
  const users = db.collection('users')
  const ur = await users.where({ _openid: openid }).limit(1).get()
  if (!ur.data.length) return { ok: false, msg: '用户不存在' }
  await users.doc(ur.data[0]._id).update({ data })
  return { ok: true, user: Object.assign({}, ur.data[0], data) }
}

async function addFood(openid, food, layer) {
  const user = await getUserByOpenid(openid)
  const fam = await familyOf(user)
  const useFamily = layer === 'family' && fam
  const doc = Object.assign({}, food, {
    _openid: openid,
    isCustom: true,
    sys: false,
    createdAt: Date.now()
  })
  if (useFamily) {
    doc.familyId = fam._id
    doc.createdBy = openid
    const r = await db.collection('foods_fam').add({ data: doc })
    return { ok: true, id: r._id, layer: 'family' }
  }
  const r = await db.collection('foods').add({ data: doc })
  return { ok: true, id: r._id, layer: 'mine' }
}

// 批量导入（拍照批量识读后一次写入）
async function addFoods(openid, foods, layer) {
  const user = await getUserByOpenid(openid)
  const fam = await familyOf(user)
  const useFamily = layer === 'family' && fam
  const arr = Array.isArray(foods) ? foods.slice(0, 30) : []
  const ids = []
  for (let i = 0; i < arr.length; i++) {
    const doc = Object.assign({}, arr[i], {
      _openid: openid,
      isCustom: true,
      sys: false,
      createdAt: Date.now()
    })
    if (useFamily) {
      doc.familyId = fam._id
      doc.createdBy = openid
    }
    delete doc._id
    const r = await db.collection(useFamily ? 'foods_fam' : 'foods').add({ data: doc })
    ids.push(r._id)
  }
  return { ok: true, ids, count: ids.length, layer: useFamily ? 'family' : 'mine' }
}

// 找到一条可编辑的食物（我的 或 同家庭的家庭库）
async function findEditableFood(openid, id) {
  const r = await db.collection('foods').doc(id).get().catch(() => null)
  if (r && r.data) {
    if (r.data._openid !== openid) return null
    return { coll: 'foods', doc: r.data }
  }
  const user = await getUserByOpenid(openid)
  const fam = await familyOf(user)
  if (!fam) return null
  const rf = await db.collection('foods_fam').doc(id).get().catch(() => null)
  if (rf && rf.data && rf.data.familyId === fam._id) return { coll: 'foods_fam', doc: rf.data }
  return null
}

async function updateFood(openid, id, food) {
  const hit = await findEditableFood(openid, id)
  if (!hit) return { ok: false, msg: '无权限' }
  const data = Object.assign({}, food)
  delete data._openid
  delete data._id
  delete data.familyId
  await db.collection(hit.coll).doc(id).update({ data })
  return { ok: true }
}

async function deleteFood(openid, id) {
  const hit = await findEditableFood(openid, id)
  if (!hit) return { ok: false, msg: '无权限' }
  await db.collection(hit.coll).doc(id).remove()
  return { ok: true }
}

async function clearData(openid) {
  let total = 0
  for (let i = 0; i < 30; i++) {
    const r = await db.collection('logs').where({ _openid: openid }).remove()
    const n = (r.stats && r.stats.removed) || 0
    total += n
    if (!n) break
  }
  return { ok: true, removed: total }
}

async function resetIngestToken(openid) {
  const users = db.collection('users')
  const ur = await users.where({ _openid: openid }).limit(1).get()
  if (!ur.data.length) return { ok: false, msg: '用户不存在' }
  const token = genToken()
  await users.doc(ur.data[0]._id).update({ data: { ingestToken: token } })
  return { ok: true, token: token }
}

// 把「我的食物库」里全部食物一次搬到家庭共享
async function moveAllToFamily(openid) {
  const user = await getUserByOpenid(openid)
  const fam = await familyOf(user)
  if (!fam) return { ok: false, msg: '你还没有加入家庭' }
  const list = await fetchAll(db.collection('foods').where({ _openid: openid }), 100)
  let moved = 0
  for (let i = 0; i < list.length; i++) {
    const doc = Object.assign({}, list[i])
    delete doc._id
    doc.familyId = fam._id
    doc.createdBy = openid
    doc.layer = undefined
    delete doc.layer
    await db.collection('foods_fam').add({ data: doc })
    await db.collection('foods').doc(list[i]._id).remove()
    moved++
  }
  return { ok: true, moved: moved }
}

// 运维用：各集合条数快照（迁移/核对云端状态时调用）
async function stats() {
  const names = ['users', 'foods', 'foods_sys', 'foods_fam', 'families', 'logs', 'reports', 'reports_f', 'ai_logs', 'ingest_logs']
  const counts = {}
  for (const n of names) {
    try {
      counts[n] = (await db.collection(n).count()).total
    } catch (e) {
      counts[n] = 'ERR: ' + (e.message || e.errMsg || 'unknown')
    }
  }
  return { ok: true, counts: counts, ts: Date.now() }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  const action = event.action || 'init'
  try {
    if (action === 'stats') return await stats()
    if (action === 'init') return await init(OPENID)
    if (action === 'saveUser') return await saveUser(OPENID, event.patch)
    if (action === 'addFood') return await addFood(OPENID, event.food, event.layer)
    if (action === 'addFoods') return await addFoods(OPENID, event.foods, event.layer)
    if (action === 'listFoods') return await listFoods(OPENID)
    if (action === 'myFoods') return await myFoods(OPENID)
    if (action === 'updateFood') return await updateFood(OPENID, event.id, event.food)
    if (action === 'moveFood') return await moveFood(OPENID, event.id, event.layer)
    if (action === 'moveAllToFamily') return await moveAllToFamily(OPENID)
    if (action === 'deleteFood') return await deleteFood(OPENID, event.id)
    if (action === 'clearData') return await clearData(OPENID)
    if (action === 'resetIngestToken') return await resetIngestToken(OPENID)
    if (action === 'getFamily') return await getFamily(OPENID)
    if (action === 'createFamily') return await createFamily(OPENID)
    if (action === 'joinFamily') return await joinFamily(OPENID, event.code)
    if (action === 'leaveFamily') return await leaveFamily(OPENID)
    if (action === 'refreshInvite') return await refreshInvite(OPENID)
    if (action === 'memberOverview') return await memberOverview(OPENID, event.date)
    return { ok: false, msg: '未知操作' }
  } catch (e) {
    return { ok: false, msg: e.message || '服务异常' }
  }
}
