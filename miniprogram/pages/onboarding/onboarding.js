const { calcGoals } = require('../../utils/calc')
const db = require('../../utils/db')

const EMPTY_FORM = {
  name: '',
  sex: '',
  birthYear: '',
  height: '',
  weight: '',
  targetWeight: '',
  hasWatch: '',
  bmrMode: 'manual',
  bmrManual: '',
  activity: 1.375,
  rate: 0.5,
  goalType: 'cut'
}

function toast(title) {
  wx.showToast({ title, icon: 'none' })
  return false
}

Page({
  data: {
    step: 0,
    form: Object.assign({}, EMPTY_FORM),
    goals: null,
    saving: false
  },

  onLoad() {
    db.init().catch(() => {})
    this.refresh()
  },

  refresh() {
    const f = this.data.form
    const weight = Number(f.weight) > 0 ? Number(f.weight) : 0
    const g = calcGoals(f, weight)
    this.setData({ goals: g })
  },

  next() {
    const f = this.data.form
    if (this.data.step === 1) {
      if (!f.sex) return toast('请选择性别')
      if (!/^\d{4}$/.test(String(f.birthYear))) return toast('请填写出生年份')
      const y = Number(f.birthYear)
      if (y < 1930 || y > new Date().getFullYear() - 14) return toast('出生年份不太对')
      if (!(Number(f.height) >= 100 && Number(f.height) <= 230)) return toast('请填写身高')
      if (!(Number(f.weight) >= 25 && Number(f.weight) <= 300)) return toast('请填写当前体重')
      if (!(Number(f.targetWeight) >= 25 && Number(f.targetWeight) <= 300))
        return toast('请填写目标体重')
      if (f.hasWatch !== true && f.hasWatch !== false) return toast('请选择是否有手表数据')
    }
    if (this.data.step === 2) {
      if (f.hasWatch && !(Number(f.bmrManual) > 500)) return toast('请填写手表上的静息能量')
    }
    if (this.data.step >= 5) return
    this.setData({ step: this.data.step + 1 })
    this.refresh()
  },

  prev() {
    if (this.data.step <= 0) return
    this.setData({ step: this.data.step - 1 })
  },

  skip() {
    this.setData({ step: 1 })
    this.refresh()
  },

  onSex(e) {
    this.setData({ 'form.sex': e.currentTarget.dataset.v })
    this.refresh()
  },

  onGoalType(e) {
    this.setData({ 'form.goalType': e.currentTarget.dataset.v })
    this.refresh()
  },

  onWatch(e) {
    const yes = e.currentTarget.dataset.v === 'yes'
    const patch = { 'form.hasWatch': yes, 'form.bmrMode': yes ? 'manual' : 'auto' }
    this.setData(patch)
    this.refresh()
  },

  onBmrMode(e) {
    this.setData({ 'form.bmrMode': e.currentTarget.dataset.v })
    this.refresh()
  },

  onActivity(e) {
    this.setData({ 'form.activity': Number(e.currentTarget.dataset.v) })
    this.refresh()
  },

  onRate(e) {
    this.setData({ 'form.rate': Number(e.currentTarget.dataset.v) })
    this.refresh()
  },

  // 保留原始输入字符串，保证可以输入 75.5 和小数点
  onInput(e) {
    const key = e.currentTarget.dataset.key
    let raw = e.detail.value
    if (key !== 'name') raw = raw.replace(/[^\d.]/g, '')
    this.setData({ ['form.' + key]: raw })
    this.refresh()
  },

  async finish() {
    const f = this.data.form
    if (!f.sex || !Number(f.weight) || !Number(f.height)) {
      return toast('请先填写基本信息')
    }
    if (this.data.saving) return
    this.setData({ saving: true })
    wx.showLoading({ title: '保存中' })
    try {
      await db.saveUser({
        name: f.name || '我',
        sex: f.sex,
        birthYear: Number(f.birthYear),
        height: Number(f.height),
        weight: Number(f.weight),
        targetWeight: Number(f.targetWeight),
        bmrMode: f.hasWatch ? 'manual' : 'auto',
        bmrManual: Number(f.bmrManual) || 0,
        activity: Number(f.activity),
        rate: Number(f.rate),
        goalType: f.goalType,
        waterGoal: this.data.goals.water,
        onboarded: true
      })
      wx.hideLoading()
      wx.switchTab({ url: '/pages/home/home' })
    } catch (e) {
      wx.hideLoading()
      wx.showToast({ title: e.message || '保存失败', icon: 'none' })
      this.setData({ saving: false })
    }
  }
})
