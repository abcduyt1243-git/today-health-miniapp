const db = () => wx.cloud.database()

function call(action, data) {
  return wx.cloud
    .callFunction({ name: 'api', data: Object.assign({ action }, data || {}) })
    .then((res) => {
      const r = res.result || {}
      if (r.ok === false) throw new Error(r.msg || '服务异常')
      return r
    })
}

// 调用 ai 云函数识读食品标签
function analyzeFood(fileID) {
  return wx.cloud
    .callFunction({ name: 'ai', data: { action: 'analyzeFood', fileID } })
    .then((res) => {
      const r = res.result || {}
      if (r.ok === false) {
        const err = new Error(r.msg || '识别失败')
        err.code = r.code || ''
        err.hint = r.hint || ''
        throw err
      }
      return r.data
    })
}

async function init(force) {
  const g = getApp().globalData
  if (g.user && !force) return g.user
  const r = await call('init')
  g.user = r.user
  return r.user
}

async function saveUser(patch) {
  const r = await call('saveUser', { patch })
  getApp().globalData.user = r.user
  return r.user
}

async function resetIngestToken() {
  const r = await call('resetIngestToken')
  const g = getApp().globalData
  if (g.user) g.user.ingestToken = r.token
  return r.token
}

async function listFoods() {
  const r = await call('listFoods')
  if (!r.ok) throw new Error(r.msg || '加载食物失败')
  return r.foods || []
}

async function myFoods() {
  const r = await call('myFoods')
  if (!r.ok) throw new Error(r.msg || '加载食物失败')
  return r.foods || []
}

function addFood(food, layer) {
  return call('addFood', { food, layer })
}

function addFoods(foods, layer) {
  return call('addFoods', { foods, layer })
}

function updateFood(id, food) {
  return call('updateFood', { id, food })
}

function deleteFood(id) {
  return call('deleteFood', { id })
}

function moveFood(id, layer) {
  return call('moveFood', { id, layer })
}

function moveAllToFamily() {
  return call('moveAllToFamily')
}

async function getLog(id) {
  const r = await db().collection('logs').doc(id).get()
  return r.data
}

async function logsOfDate(date) {
  const r = await db().collection('logs').where({ date }).limit(100).get()
  return r.data
}

async function logsOfDates(dates) {
  const out = []
  for (let i = 0; i < dates.length; i++) {
    const list = await logsOfDate(dates[i])
    out.push.apply(out, list)
  }
  return out
}

function addLog(data) {
  return db()
    .collection('logs')
    .add({ data: Object.assign({ createdAt: Date.now() }, data) })
    .then((r) => r._id)
}

function updateLog(id, data) {
  return db().collection('logs').doc(id).update({ data })
}

function removeLog(id) {
  return db().collection('logs').doc(id).remove()
}

async function weightHistory(limit) {
  const r = await db()
    .collection('logs')
    .where({ type: 'weight' })
    .orderBy('date', 'desc')
    .limit(limit || 30)
    .get()
  return r.data
}

async function sleepHistory(limit) {
  const r = await db()
    .collection('logs')
    .where({ type: 'sleep' })
    .orderBy('date', 'desc')
    .limit(limit || 20)
    .get()
  return r.data
}

async function activeHistory(limit) {
  const r = await db()
    .collection('logs')
    .where({ type: 'active' })
    .orderBy('date', 'desc')
    .limit(limit || 7)
    .get()
  return r.data
}

async function recentFoodIds(limit) {
  const r = await db()
    .collection('logs')
    .where({ type: 'meal' })
    .orderBy('createdAt', 'desc')
    .limit(limit || 60)
    .get()
  const seen = []
  r.data.forEach((x) => {
    if (x.foodId && seen.indexOf(x.foodId) < 0) seen.push(x.foodId)
  })
  return seen
}

async function analyzeMeal(action, data) {
  const r = await wx.cloud.callFunction({
    name: 'meal',
    data: Object.assign({ action }, data || {})
  })
  return r.result || {}
}

/* ---------- 日报 ---------- */

function reportCall(action, data) {
  return wx.cloud
    .callFunction({ name: 'report', data: Object.assign({ action }, data || {}) })
    .then((res) => {
      const r = res.result || {}
      if (r.ok === false) {
        const err = new Error(r.msg || '日报生成失败')
        err.code = r.code || ''
        throw err
      }
      return r
    })
}

function reportDaily(date) {
  return reportCall('daily', { date })
}

function reportFamily(date) {
  return reportCall('family', { date })
}

function reportHistory(scope, limit) {
  return reportCall('history', { scope, limit: limit || 14 })
}

function reportGet(scope, date) {
  return reportCall('get', { scope, date })
}

/* ---------------- 家庭共享 ---------------- */

function getFamily() {
  return call('getFamily').then((r) => r.family || null)
}

function createFamily() {
  return call('createFamily')
}

function joinFamily(code) {
  return call('joinFamily', { code })
}

function leaveFamily() {
  return call('leaveFamily')
}

function refreshInvite() {
  return call('refreshInvite')
}

function memberOverview(date) {
  return call('memberOverview', { date })
}

module.exports = {
  call,
  init,
  saveUser,
  resetIngestToken,
  listFoods,
  myFoods,
  addFood,
  addFoods,
  updateFood,
  deleteFood,
  moveFood,
  moveAllToFamily,
  getFamily,
  createFamily,
  joinFamily,
  leaveFamily,
  refreshInvite,
  memberOverview,
  logsOfDate,
  getLog,
  logsOfDates,
  addLog,
  updateLog,
  removeLog,
  weightHistory,
  sleepHistory,
  activeHistory,
  recentFoodIds,
  analyzeFood,
  analyzeMeal,
  reportDaily,
  reportFamily,
  reportHistory,
  reportGet
}
