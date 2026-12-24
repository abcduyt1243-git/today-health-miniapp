const db = require('../../utils/db')
const quality = require('../../utils/quality')

let seq = 0
const MAX = 10
const PARALLEL = 2

// 说明：items 以 this.items（普通数组）为准，setData 只是把快照推给视图。
// 这样并发识别时不会因为 setData 的异步性互相覆盖，也不会出现「条目消失」。
Page({
  data: {
    items: [],
    running: 0,
    doneCount: 0,
    failCount: 0,
    percent: 0,
    checkedCount: 0,
    importing: false,
    layer: 'mine',
    hasFamily: false,
    editing: null,
    editAI: null,
    aiScroll: 0,
    editForm: { name: '', kcal: '', protein: '', fat: '', carb: '' }
  },

  onLoad() {
    this.items = []
    this.queue = []
    this.active = 0
    this.loadFamily()
  },

  async loadFamily() {
    try {
      await db.init()
      const fam = await db.getFamily()
      this.setData({ hasFamily: !!fam })
    } catch (e) {
      // 没家庭就只写个人库
    }
  },

  setLayer(e) {
    this.setData({ layer: e.currentTarget.dataset.v })
  },

  sync(extra) {
    const items = this.items
    const done = items.filter((x) => x.status === 'done').length
    const fail = items.filter((x) => x.status === 'error').length
    const busy = items.filter((x) => x.status === 'busy').length
    const checked = items.filter((x) => x.status === 'done' && x.checked).length
    this.setData(
      Object.assign(
        {
          items,
          doneCount: done,
          failCount: fail,
          running: busy,
          percent: items.length ? Math.round(((done + fail) / items.length) * 100) : 0,
          checkedCount: checked
        },
        extra || {}
      )
    )
  },

  find(id) {
    for (let i = 0; i < this.items.length; i++) {
      if (this.items[i].id === id) return this.items[i]
    }
    return null
  },

  patchItem(id, patch) {
    for (let i = 0; i < this.items.length; i++) {
      if (this.items[i].id === id) {
        this.items[i] = Object.assign({}, this.items[i], patch)
        break
      }
    }
    this.sync()
  },

  pickImages() {
    const remain = MAX - this.items.length
    if (remain <= 0) {
      wx.showToast({ title: '最多 ' + MAX + ' 张', icon: 'none' })
      return
    }
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const add = (res.tempFiles || []).map((f) => ({
          id: 'f' + Date.now() + '_' + ++seq,
          thumb: f.tempFilePath,
          temp: f.tempFilePath,
          status: 'pending',
          statusText: '排队中',
          checked: true,
          name: '',
          kcal: '',
          verdict: '',
          score: '',
          err: '',
          data: null
        }))
        this.items = this.items.concat(add)
        this.sync()
        add.forEach((it) => this.queue.push(it.id))
        this.pump()
      }
    })
  },

  pump() {
    while (this.active < PARALLEL && this.queue.length) {
      const id = this.queue.shift()
      const item = this.find(id)
      if (!item || item.status !== 'pending') continue
      this.active++
      this.process(id)
        .catch(() => {})
        .then(() => {
          this.active--
          this.sync()
          this.pump()
        })
    }
  },

  async process(id) {
    const item = this.find(id)
    if (!item) return
    try {
      this.patchItem(id, { status: 'busy', statusText: '上传中', err: '' })
      const up = await wx.cloud.uploadFile({
        cloudPath: 'foodbatch/' + Date.now() + '_' + id + '.jpg',
        filePath: item.temp
      })
      this.patchItem(id, { statusText: '识别中' })
      const d = await db.analyzeFood(up.fileID)
      if (!d) throw new Error('没读出内容')
      this.patchItem(id, {
        status: 'done',
        statusText: '已完成',
        name: d.name || '未命名食物',
        kcal: d.nutrition && d.nutrition.kcal,
        verdict: (d.analysis && d.analysis.verdict) || '',
        score: (d.analysis && d.analysis.score) || '',
        grade: (d.analysis && d.analysis.grade) || '',
        data: d
      })
    } catch (e) {
      this.patchItem(id, {
        status: 'error',
        statusText: '失败',
        err: (e && e.message) || '识别失败'
      })
    }
  },

  retry(e) {
    const id = e.currentTarget.dataset.id
    const item = this.find(id)
    if (!item || !item.temp) return
    this.patchItem(id, { status: 'pending', statusText: '排队中', err: '' })
    this.queue.push(id)
    this.pump()
  },

  retryAll() {
    const ids = this.items.filter((x) => x.status === 'error').map((x) => x.id)
    if (!ids.length) return
    ids.forEach((id) => this.patchItem(id, { status: 'pending', statusText: '排队中', err: '' }))
    this.queue = this.queue.concat(ids)
    this.pump()
  },

  toggle(e) {
    const id = e.currentTarget.dataset.id
    const item = this.find(id)
    if (!item) return
    this.patchItem(id, { checked: !item.checked })
  },

  removeItem(e) {
    const id = e.currentTarget.dataset.id
    this.items = this.items.filter((x) => x.id !== id)
    this.sync()
  },

  openEdit(e) {
    const id = e.currentTarget.dataset.id
    const item = this.find(id)
    if (!item || item.status !== 'done') return
    const d = item.data || {}
    const n = d.nutrition || {}
    const q = quality.build(d)
    this.setData({
      editing: id,
      editAI: q,
      aiScroll: 0,
      editForm: {
        name: item.name,
        kcal: n.kcal === null || n.kcal === undefined ? '' : n.kcal,
        protein: n.protein === null || n.protein === undefined ? '' : n.protein,
        fat: n.fat === null || n.fat === undefined ? '' : n.fat,
        carb: n.carb === null || n.carb === undefined ? '' : n.carb
      }
    })
  },

  onEditInput(e) {
    const k = e.currentTarget.dataset.k
    this.setData({ ['editForm.' + k]: e.detail.value })
  },

  closeEdit() {
    this.setData({ editing: null, editAI: null })
  },

  saveEdit() {
    const id = this.data.editing
    const f = this.data.editForm
    const item = this.find(id)
    if (!item) return
    const num = (v) => (String(v).trim() === '' ? null : Number(v))
    const data = Object.assign({}, item.data || {})
    data.name = f.name
    data.nutrition = Object.assign({}, data.nutrition, {
      kcal: num(f.kcal),
      protein: num(f.protein),
      fat: num(f.fat),
      carb: num(f.carb)
    })
    this.patchItem(id, { name: f.name, kcal: num(f.kcal), data })
    this.setData({ editing: null, editAI: null })
  },

  async confirmImport() {
    if (this.data.importing) return
    const picked = this.items.filter((x) => x.status === 'done' && x.checked)
    if (!picked.length) {
      wx.showToast({ title: '没有可导入的食物', icon: 'none' })
      return
    }
    this.setData({ importing: true })
    wx.showLoading({ title: '写入中…', mask: true })
    try {
      const foods = picked.map((it) => {
        const d = it.data || {}
        const n = d.nutrition || {}
        return {
          name: d.name || it.name || '未命名食物',
          brand: d.brand || '',
          kcal: n.kcal === null || n.kcal === undefined ? 0 : n.kcal,
          protein: n.protein || 0,
          fat: n.fat || 0,
          carb: n.carb || 0,
          sugar: n.sugar === null || n.sugar === undefined ? null : n.sugar,
          sodium: n.sodium === null || n.sodium === undefined ? null : n.sodium,
          fiber: n.fiber === null || n.fiber === undefined ? null : n.fiber,
          category: d.category || '其他',
          foodType: d.foodType || '',
          servingNote: d.servingNote || '',
          ingredients: d.ingredients || [],
          quality: d.analysis || null,
          portions: [{ label: '100g', grams: 100 }]
        }
      })
      const r = await db.addFoods(foods, this.data.layer)
      wx.hideLoading()
      wx.showToast({ title: '已导入 ' + (r.count || foods.length) + ' 种', icon: 'success' })
      setTimeout(() => wx.navigateBack(), 900)
    } catch (e) {
      wx.hideLoading()
      this.setData({ importing: false })
      wx.showToast({ title: (e && e.message) || '导入失败', icon: 'none' })
    }
  },

  onUnload() {
    this.queue = []
  }
})
