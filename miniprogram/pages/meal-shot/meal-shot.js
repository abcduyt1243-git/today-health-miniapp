const db = require('../../utils/db')
const { today, nowTime } = require('../../utils/date')

const MEALS = [
  { key: 'breakfast', label: '早餐' },
  { key: 'lunch', label: '午餐' },
  { key: 'dinner', label: '晚餐' },
  { key: 'snack', label: '加餐' }
]

const STEP_LABELS = ['照片已就绪', '正在识别菜品', '正在估算吃了多少', '正在匹配营养库']

function mkSteps(active) {
  return STEP_LABELS.map((label, i) => ({
    label,
    state: i < active ? 'done' : i === active ? 'now' : 'wait'
  }))
}

function guessMeal() {
  const h = new Date().getHours()
  if (h < 10) return 'breakfast'
  if (h < 15) return 'lunch'
  if (h < 20) return 'dinner'
  return 'snack'
}

Page({
  data: {
    meal: 'lunch',
    meals: MEALS,
    date: '',
    label: '',
    beforeTemp: '',
    beforeFileID: '',
    afterTemp: '',
    afterFileID: '',
    afterAll: false,
    stage: 'idle', // idle | busy | questions | result | error
    steps: [],
    busyText: '',
    busyHint: '',
    elapsed: 0,
    preview: [],
    previewDone: false,
    dishes: [],
    questions: [],
    answers: {},
    items: [],
    total: { kcal: 0, protein: 0, fat: 0, carb: 0 },
    reasoning: '',
    summary: '',
    confidence: 0,
    showReason: false,
    errorMsg: '',
    errorHint: '',
    canRetry: false,
    saving: false,
    done: false,
    savedCount: 0
  },

  onLoad(q) {
    const meal = (q && q.meal) || guessMeal()
    const label =
      (q && q.label && decodeURIComponent(q.label)) ||
      ((MEALS.find((m) => m.key === meal) || {}).label || '这一餐')
    this.setData({ meal, label, date: (q && q.date) || today() })
  },

  onUnload() {
    this.stopTimer()
    // 没保存就离开：清掉云端临时照片
    if (this.data.done || this.data.saving) return
    const before = this.data.beforeFileID
    const after = this.data.afterFileID
    if (before || after) {
      db.analyzeMeal('cleanup', { beforeFileID: before, afterFileID: after }).catch(() => {})
    }
  },

  startTimer() {
    this.stopTimer()
    const t0 = Date.now()
    this.setData({ elapsed: 0 })
    this.timer = setInterval(() => {
      this.setData({ elapsed: Math.round((Date.now() - t0) / 1000) })
    }, 400)
  },

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  },

  pickMeal(e) {
    const meal = e.currentTarget.dataset.k
    const label = (MEALS.find((m) => m.key === meal) || {}).label || '这一餐'
    this.setData({ meal, label })
  },

  async takePhoto(e) {
    const which = e.currentTarget.dataset.which
    const key = which === 'before' ? 'before' : 'after'
    const source = await this.pickSource(key)
    if (!source) return
    if (source === 'all') {
      this.setData({ afterAll: true, afterTemp: '', afterFileID: '', stage: 'idle', errorMsg: '', errorHint: '' })
      return
    }
    let res
    try {
      res = await wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: [source],
        sizeType: ['compressed'],
        camera: 'back'
      })
    } catch (err) {
      return
    }
    if (!res || !res.tempFiles || !res.tempFiles.length) return
    const temp = res.tempFiles[0].tempFilePath
    this.setData({ [key + 'Temp']: temp, [key + 'All']: false, stage: 'idle', errorMsg: '', errorHint: '' })
    wx.showLoading({ title: '上传中', mask: true })
    try {
      let up = temp
      try {
        const c = await wx.compressImage({ src: temp, quality: 55, compressedWidth: 1080 })
        if (c && c.tempFilePath) up = c.tempFilePath
      } catch (err2) {
        /* 压缩失败就传原图 */
      }
      const ext = /\.png$/i.test(up) ? 'png' : 'jpg'
      const cloudPath = 'mealshot/' + Date.now() + '-' + Math.floor(Math.random() * 1e6) + '.' + ext
      const r = await wx.cloud.uploadFile({ cloudPath, filePath: up })
      this.setData({ [key + 'FileID']: r.fileID })
      wx.hideLoading()
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: '上传失败，检查网络', icon: 'none' })
      this.setData({ [key + 'FileID']: '' })
    }
  },

  pickSource(key) {
    return new Promise((resolve) => {
      const itemList = key === 'after' ? ['拍照', '从相册选择', '全部吃完（不用拍）'] : ['拍照', '从相册选择']
      wx.showActionSheet({
        itemList,
        success(res) {
          if (res.tapIndex === 0) return resolve('camera')
          if (res.tapIndex === 1) return resolve('album')
          if (res.tapIndex === 2) return resolve('all')
          resolve('')
        },
        fail() {
          resolve('')
        }
      })
    })
  },

  removePhoto(e) {
    const key = e.currentTarget.dataset.which === 'before' ? 'before' : 'after'
    if (key === 'after') {
      this.setData({ afterTemp: '', afterFileID: '', afterAll: false })
    } else {
      this.setData({ beforeTemp: '', beforeFileID: '' })
    }
  },

  async start() {
    if (this.data.stage === 'busy') return
    if (!this.data.beforeFileID) {
      wx.showToast({ title: '先拍一张吃之前的', icon: 'none' })
      return
    }
    if (!this.data.afterFileID && !this.data.afterAll) {
      wx.showToast({ title: '再拍一张吃完的，或选「全部吃完」', icon: 'none' })
      return
    }
    this.setData({
      stage: 'busy',
      steps: mkSteps(1),
      busyText: '正在把照片交给 AI…',
      busyHint: 'AI 看图通常 5–8 秒，这里会实时更新进度',
      preview: [],
      previewDone: false,
      elapsed: 0,
      questions: [],
      answers: {},
      items: [],
      reasoning: '',
      summary: '',
      errorMsg: '',
      errorHint: ''
    })
    this.startTimer()

    // 两个调用同时发：quick 先回（让用户尽快看到「已看到哪些菜」），identify 继续跑
    const quickP = db
      .analyzeMeal('quick', {
        beforeFileID: this.data.beforeFileID,
        afterFileID: this.data.afterFileID,
        allEaten: this.data.afterAll
      })
      .catch(() => null)
    const identP = db
      .analyzeMeal('identify', {
        beforeFileID: this.data.beforeFileID,
        afterFileID: this.data.afterFileID,
        allEaten: this.data.afterAll
      })
      .catch((err) => ({ ok: false, msg: (err && err.message) || '网络异常', hint: '稍后重试' }))

    const quickRes = await quickP
    if (quickRes && quickRes.ok && quickRes.dishes && quickRes.dishes.length) {
      this.setData({
        preview: quickRes.dishes,
        previewDone: true,
        busyText: '已经看到这些，正在确认细节…',
        busyHint: '接着会判断哪道拿不准、需要问你'
      })
    } else {
      this.setData({ busyText: '正在辨认盘子里的菜…' })
    }

    const res = await identP
    this.stopTimer()
    if (!res.ok) {
      this.fail(res)
      return
    }
    this.setData({
      dishes: res.dishes || [],
      reasoning: res.reasoning || '',
      questions: res.questions || []
    })
    if ((res.questions || []).length) {
      this.setData({
        stage: 'questions',
        steps: mkSteps(2),
        busyText: ''
      })
      return
    }
    this.doEstimate()
  },

  answer(e) {
    const { qid, opt, qi } = e.currentTarget.dataset
    const q = this.data.questions[qi]
    const patch = {}
    patch['answers.' + qid] = { id: qid, q: (q && q.q) || '', answer: opt }
    this.setData(patch)
  },

  answerText(e) {
    const qi = e.currentTarget.dataset.qi
    const q = this.data.questions[qi]
    const qid = (q && q.id) || 'q' + qi
    const val = String(e.detail.value || '').trim()
    if (!val) return
    const patch = {}
    patch['answers.' + qid] = { id: qid, q: (q && q.q) || '', answer: val }
    this.setData(patch)
  },

  skipQuestions() {
    this.setData({ answers: {} })
    this.doEstimate()
  },

  async doEstimate() {
    const map = this.data.answers || {}
    const answers = Object.keys(map).map((k) => map[k])
    this.setData({
      stage: 'busy',
      steps: mkSteps(2),
      busyText: '正在对比两张照片，估算每道菜吃了多少…',
      busyHint: '这一步要数清克数，通常 10–15 秒',
      elapsed: 0
    })
    this.startTimer()
    let res
    try {
      res = await db.analyzeMeal('estimate', {
        beforeFileID: this.data.beforeFileID,
        afterFileID: this.data.afterFileID,
        allEaten: this.data.afterAll,
        dishes: this.data.dishes,
        answers
      })
    } catch (err) {
      res = { ok: false, msg: (err && err.message) || '网络异常', hint: '稍后重试' }
    }
    this.stopTimer()
    if (!res.ok) {
      this.fail(res)
      return
    }
    const items = (res.items || []).map((it) => Object.assign({}, it, { editing: false }))
    this.setData({
      stage: 'result',
      steps: mkSteps(4),
      items,
      total: res.total || this.sum(items),
      reasoning: res.reasoning || this.data.reasoning,
      summary: res.summary || '',
      confidence: res.confidence || 0,
      beforeFileID: '',
      afterFileID: ''
    })
  },

  fail(res) {
    this.stopTimer()
    const raw = (res && (res.msg || res.message)) || '分析失败'
    const isTimeout = /-504003|timed out|FUNCTIONS_TIME_LIMIT|超时/i.test(String(raw))
    this.setData({
      stage: 'error',
      steps: [],
      busyText: '',
      errorMsg: isTimeout ? '这次想得太久，超时了' : raw,
      errorHint: isTimeout
        ? '照片已经存好了，直接点「重试一次」就行，不用重拍'
        : (res && res.hint) || '换个光线好的地方，保持同一角度重拍后再试',
      canRetry: !!(this.data.beforeFileID && (this.data.afterFileID || this.data.afterAll))
    })
  },

  retry() {
    if (!this.data.beforeFileID || !this.data.afterFileID) {
      this.reset()
      return
    }
    if ((this.data.dishes || []).length) {
      this.doEstimate()
      return
    }
    this.start()
  },

  sum(items) {
    const t = { kcal: 0, protein: 0, fat: 0, carb: 0 }
    items.forEach((i) => {
      t.kcal += Number(i.kcal) || 0
      t.protein += Number(i.protein) || 0
      t.fat += Number(i.fat) || 0
      t.carb += Number(i.carb) || 0
    })
    t.protein = +t.protein.toFixed(1)
    t.fat = +t.fat.toFixed(1)
    t.carb = +t.carb.toFixed(1)
    return t
  },

  onGrams(e) {
    const idx = e.currentTarget.dataset.idx
    const items = this.data.items.slice()
    const it = items[idx]
    if (!it) return
    const g = Math.max(0, Math.min(3000, parseInt(e.detail.value, 10) || 0))
    const p = it.per100 || {}
    it.grams = g
    it.kcal = Math.round(((Number(p.kcal) || 0) * g) / 100)
    it.protein = +(((Number(p.protein) || 0) * g) / 100).toFixed(1)
    it.fat = +(((Number(p.fat) || 0) * g) / 100).toFixed(1)
    it.carb = +(((Number(p.carb) || 0) * g) / 100).toFixed(1)
    this.setData({ items, total: this.sum(items) })
  },

  onName(e) {
    const idx = e.currentTarget.dataset.idx
    const items = this.data.items.slice()
    if (items[idx]) items[idx].name = String(e.detail.value || '').slice(0, 20)
    this.setData({ items })
  },

  delItem(e) {
    const idx = e.currentTarget.dataset.idx
    const items = this.data.items.slice()
    items.splice(idx, 1)
    this.setData({ items, total: this.sum(items) })
  },

  toggleReason() {
    this.setData({ showReason: !this.data.showReason })
  },

  reset() {
    this.stopTimer()
    const before = this.data.beforeFileID
    const after = this.data.afterFileID
    if (before || after) {
      db.analyzeMeal('cleanup', { beforeFileID: before, afterFileID: after }).catch(() => {})
    }
    this.setData({
      beforeTemp: '',
      beforeFileID: '',
      afterTemp: '',
      afterFileID: '',
      afterAll: false,
      stage: 'idle',
      steps: [],
      elapsed: 0,
      preview: [],
      previewDone: false,
      busyHint: '',
      items: [],
      total: { kcal: 0, protein: 0, fat: 0, carb: 0 },
      questions: [],
      answers: {},
      dishes: [],
      reasoning: '',
      summary: '',
      errorMsg: '',
      errorHint: ''
    })
  },

  async confirm() {
    if (this.data.saving) return
    const items = this.data.items.filter((i) => (Number(i.grams) || 0) > 0)
    if (!items.length) {
      wx.showToast({ title: '至少保留一样食物', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    try {
      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        await db.addLog({
          type: 'meal',
          date: this.data.date,
          meal: this.data.meal,
          foodId: it.foodId || '',
          name: it.name,
          grams: Number(it.grams) || 0,
          kcal: Math.round(Number(it.kcal) || 0),
          protein: Number(it.protein) || 0,
          fat: Number(it.fat) || 0,
          carb: Number(it.carb) || 0,
          source: 'ai',
          time: nowTime()
        })
      }
      this.setData({ saving: false, done: true, savedCount: items.length })
      wx.showToast({ title: '已记入' + this.data.label, icon: 'success' })
      setTimeout(() => wx.navigateBack({ delta: 1 }), 600)
    } catch (e) {
      this.setData({ saving: false })
      wx.showToast({ title: (e && e.message) || '保存失败', icon: 'none' })
    }
  },

  back() {
    wx.navigateBack({ delta: 1 })
  }
})

