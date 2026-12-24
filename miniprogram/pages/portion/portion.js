const db = require('../../utils/db')
const { today, nowTime, dateLabel } = require('../../utils/date')

const MEALS = [
  { key: 'breakfast', label: '早餐' },
  { key: 'lunch', label: '午餐' },
  { key: 'dinner', label: '晚餐' },
  { key: 'snack', label: '加餐' }
]

Page({
  data: {
    food: null,
    grams: '50',
    meal: 'breakfast',
    meals: MEALS,
    entryId: '',
    kcal: 0,
    protein: 0,
    fat: 0,
    carb: 0,
    quick: [],
    saving: false
  },

  onLoad(q) {
    this.query = q || {}
    this.setData({
      meal: q.meal || 'breakfast',
      entryId: q.entryId || ''
    })
    this.load()
  },

  async load() {
    try {
      await db.init()
      const foods = await db.listFoods()
      let food = null
      let grams = 50

      if (this.query.entryId) {
        const log = await db.getLog(this.query.entryId)
        this.log = log
        food = foods.find((f) => f._id === log.foodId)
        if (!food) {
          const r = 100 / (Number(log.grams) || 100)
          food = {
            name: log.name,
            kcal: Math.round((Number(log.kcal) || 0) * r),
            protein: +((Number(log.protein) || 0) * r).toFixed(1),
            fat: +((Number(log.fat) || 0) * r).toFixed(1),
            carb: +((Number(log.carb) || 0) * r).toFixed(1),
            portions: []
          }
        }
        grams = Number(log.grams) || 50
        this.setData({ meal: log.meal || 'breakfast' })
      } else {
        food = foods.find((f) => f._id === this.query.foodId)
      }

      if (!food) {
        wx.showToast({ title: '食物不存在', icon: 'none' })
        return
      }

      const quick = (food.portions || []).map((p) => ({
        label: p.label + ' ' + p.grams + 'g',
        grams: p.grams
      }))
      if (!quick.length) {
        quick.push({ label: '50g', grams: 50 })
        quick.push({ label: '100g', grams: 100 })
      }

      this.food = food
      this.setData({
        food,
        grams: String(grams),
        quick
      })
      this.preview()
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  preview() {
    const f = this.food
    if (!f) return
    const g = parseFloat(this.data.grams) || 0
    const r = g / 100
    this.setData({
      kcal: Math.round((Number(f.kcal) || 0) * r),
      protein: +((Number(f.protein) || 0) * r).toFixed(1),
      fat: +((Number(f.fat) || 0) * r).toFixed(1),
      carb: +((Number(f.carb) || 0) * r).toFixed(1)
    })
  },

  onKey(e) {
    const k = e.currentTarget.dataset.k
    let g = this.data.grams
    if (k === 'del') {
      g = g.slice(0, -1)
    } else if (k === '.') {
      if (g.indexOf('.') < 0) g = (g || '0') + '.'
    } else {
      g = (g === '0' ? '' : g) + k
    }
    if (g.length > 6) g = g.slice(0, 6)
    this.setData({ grams: g })
    this.preview()
  },

  pickQuick(e) {
    this.setData({ grams: String(e.currentTarget.dataset.g) })
    this.preview()
  },

  pickMeal(e) {
    this.setData({ meal: e.currentTarget.dataset.v })
  },

  async save() {
    if (this.data.saving) return
    const g = parseFloat(this.data.grams) || 0
    if (g <= 0) {
      wx.showToast({ title: '请输入克数', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    const f = this.food
    const r = g / 100
    const data = {
      type: 'meal',
      date: this.query.date || today(),
      meal: this.data.meal,
      foodId: f._id || '',
      name: f.name,
      grams: g,
      kcal: Math.round((Number(f.kcal) || 0) * r),
      protein: +((Number(f.protein) || 0) * r).toFixed(1),
      fat: +((Number(f.fat) || 0) * r).toFixed(1),
      carb: +((Number(f.carb) || 0) * r).toFixed(1),
      time: nowTime()
    }
    try {
      if (this.data.entryId) {
        if (this.log) data.date = this.log.date
        if (this.log) data.time = this.log.time || nowTime()
        await db.updateLog(this.data.entryId, data)
      } else {
        await db.addLog(data)
      }
      wx.showToast({ title: '已记录', icon: 'success' })
      const pages = getCurrentPages()
      const delta = !this.data.entryId && pages.length >= 3 ? 2 : 1
      setTimeout(() => wx.navigateBack({ delta }), 350)
    } catch (e) {
      this.setData({ saving: false })
      wx.showToast({ title: e.message || '保存失败', icon: 'none' })
    }
  }
})
