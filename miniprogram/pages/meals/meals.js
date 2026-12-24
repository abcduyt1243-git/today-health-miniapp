const db = require('../../utils/db')
const { calcGoals } = require('../../utils/calc')
const { today, addDays, dateLabel } = require('../../utils/date')

const MEALS = [
  { key: 'breakfast', label: '早餐' },
  { key: 'lunch', label: '午餐' },
  { key: 'dinner', label: '晚餐' },
  { key: 'snack', label: '加餐' }
]

Page({
  data: {
    date: '',
    dateText: '',
    goals: { lower: 0, upper: 0 },
    meals: [],
    totals: { kcal: 0, protein: 0, fat: 0, carb: 0 },
    statusText: '',
    statusType: 'ok',
    barPct: 0
  },

  onLoad(q) {
    this.setData({ date: q.date || today() })
    this.load()
  },

  onShow() {
    if (this.data.date) this.load()
  },

  async load() {
    try {
      const user = await db.init()
      const date = this.data.date
      const logs = await db.logsOfDate(date)
      const goals = calcGoals(user, user.weight)

      const map = { breakfast: [], lunch: [], dinner: [], snack: [] }
      const totals = { kcal: 0, protein: 0, fat: 0, carb: 0 }

      logs
        .filter((x) => x.type === 'meal')
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
        .forEach((x) => {
          if (map[x.meal]) map[x.meal].push(x)
          totals.kcal += Number(x.kcal) || 0
          totals.protein += Number(x.protein) || 0
          totals.fat += Number(x.fat) || 0
          totals.carb += Number(x.carb) || 0
        })

      const meals = MEALS.map((m) => ({
        key: m.key,
        label: m.label,
        list: map[m.key],
        sum: Math.round(
          map[m.key].reduce((a, x) => a + (Number(x.kcal) || 0), 0)
        )
      }))

      totals.kcal = Math.round(totals.kcal)
      totals.protein = Math.round(totals.protein)
      totals.fat = Math.round(totals.fat)
      totals.carb = Math.round(totals.carb)

      let statusText = ''
      let statusType = 'ok'
      if (totals.kcal < goals.lower) {
        statusText = '还差 ' + (goals.lower - totals.kcal) + ' kcal 到下限'
        statusType = 'low'
      } else if (totals.kcal > goals.upper) {
        statusText = '超出上限 ' + (totals.kcal - goals.upper) + ' kcal'
        statusType = 'over'
      } else {
        statusText = '区间内，还可吃 ' + (goals.upper - totals.kcal) + ' kcal'
      }

      this.setData({
        goals,
        meals,
        totals,
        statusText,
        statusType,
        dateText: dateLabel(date),
        barPct: Math.min(100, Math.round((totals.kcal / goals.upper) * 100))
      })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  prevDay() {
    this.setData({ date: addDays(this.data.date, -1) })
    this.load()
  },

  nextDay() {
    this.setData({ date: addDays(this.data.date, 1) })
    this.load()
  },

  addTo(e) {
    const meal = e.currentTarget.dataset.meal
    const mealName = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' }[meal] || '这一餐'
    const that = this
    wx.showActionSheet({
      itemList: ['从食物库选择', '拍照估算（饭前+饭后）'],
      success(res) {
        if (res.tapIndex === 0) {
          wx.navigateTo({
            url: '/pages/picker/picker?meal=' + meal + '&date=' + that.data.date
          })
        } else if (res.tapIndex === 1) {
          wx.navigateTo({
            url:
              '/pages/meal-shot/meal-shot?meal=' +
              meal +
              '&date=' +
              that.data.date +
              '&label=' +
              encodeURIComponent(mealName)
          })
        }
      }
    })
  },

  tapEntry(e) {
    const id = e.currentTarget.dataset.id
    const item = this.findEntry(id)
    if (!item) return
    const that = this
    wx.showActionSheet({
      itemList: ['修改份量', '复制到明天', '删除'],
      success(res) {
        if (res.tapIndex === 0) {
          wx.navigateTo({ url: '/pages/portion/portion?entryId=' + id })
        } else if (res.tapIndex === 1) {
          that.copyTomorrow(item)
        } else {
          that.remove(id)
        }
      }
    })
  },

  findEntry(id) {
    const meals = this.data.meals
    for (let i = 0; i < meals.length; i++) {
      const hit = meals[i].list.find((x) => x._id === id)
      if (hit) return hit
    }
    return null
  },

  async copyTomorrow(item) {
    const date = addDays(this.data.date, 1)
    const data = Object.assign({}, item)
    delete data._id
    delete data._openid
    data.date = date
    await db.addLog(data)
    wx.showToast({ title: '已复制到明天', icon: 'success' })
  },

  async remove(id) {
    await db.removeLog(id)
    wx.showToast({ title: '已删除', icon: 'success' })
    this.load()
  },

  goStats() {
    wx.switchTab({ url: '/pages/stats/stats' })
  }
})
