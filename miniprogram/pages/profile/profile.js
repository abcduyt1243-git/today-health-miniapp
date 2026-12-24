const db = require('../../utils/db')
const { calcGoals } = require('../../utils/calc')

Page({
  data: {
    ready: false,
    saving: false,
    form: {
      name: '',
      sex: 'female',
      birthYear: 1996,
      height: 165,
      weight: 60,
      targetWeight: 55
    },
    preview: null,
    bmiText: ''
  },

  async onLoad() {
    try {
      const user = await db.init()
      this.user = user
      this.setData({
        form: {
          name: user.name || '我',
          sex: user.sex === 'male' ? 'male' : 'female',
          birthYear: Number(user.birthYear) || 1996,
          height: Number(user.height) || 165,
          weight: Number(user.weight) || 60,
          targetWeight: Number(user.targetWeight) || 55
        }
      })
      this.refresh()
      this.setData({ ready: true })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  refresh() {
    const form = this.data.form
    const g = calcGoals(Object.assign({}, this.user || {}, form), form.weight)
    this.setData({
      preview: {
        bmi: g.bmi,
        bmr: g.bmr,
        lower: g.lower,
        upper: g.upper
      },
      bmiText: this.bmiLabel(g.bmi)
    })
  },

  bmiLabel(bmi) {
    if (!bmi) return ''
    if (bmi < 18.5) return '偏瘦'
    if (bmi < 24) return '正常'
    if (bmi < 28) return '偏重'
    return '偏胖'
  },

  onInput(e) {
    const key = e.currentTarget.dataset.key
    const raw = e.detail.value
    const val = key === 'name' ? raw : Number(raw)
    this.setData({ ['form.' + key]: val })
    if (key !== 'name') this.refresh()
  },

  onSex(e) {
    this.setData({ 'form.sex': e.currentTarget.dataset.v })
    this.refresh()
  },

  async save() {
    if (this.data.saving) return
    const f = this.data.form
    const year = Number(f.birthYear)
    const thisYear = new Date().getFullYear()
    if (!(year >= 1900 && year <= thisYear)) {
      wx.showToast({ title: '出生年份请填 1900–' + thisYear, icon: 'none' })
      return
    }
    if (!(Number(f.height) >= 80 && Number(f.height) <= 250)) {
      wx.showToast({ title: '身高请填 80–250 cm', icon: 'none' })
      return
    }
    if (!(Number(f.weight) >= 30 && Number(f.weight) <= 200)) {
      wx.showToast({ title: '体重请填 30–200 kg', icon: 'none' })
      return
    }
    if (!(Number(f.targetWeight) >= 30 && Number(f.targetWeight) <= 200)) {
      wx.showToast({ title: '目标体重请填 30–200 kg', icon: 'none' })
      return
    }

    this.setData({ saving: true })
    wx.showLoading({ title: '保存中' })
    try {
      await db.saveUser({
        name: (f.name || '').trim() || '我',
        sex: f.sex === 'male' ? 'male' : 'female',
        birthYear: year,
        height: Number(f.height),
        weight: Number(f.weight),
        targetWeight: Number(f.targetWeight)
      })
      wx.hideLoading()
      wx.showToast({ title: '已保存', icon: 'success' })
      setTimeout(() => {
        wx.navigateBack()
      }, 600)
    } catch (e) {
      wx.hideLoading()
      wx.showToast({ title: e.message || '保存失败', icon: 'none' })
      this.setData({ saving: false })
    }
  }
})
