const db = require('../../utils/db')
const { calcGoals, resolveBurn } = require('../../utils/calc')
const { today } = require('../../utils/date')

const ACTIVITIES = [
  { v: 1.2, label: '久坐 1.2' },
  { v: 1.375, label: '轻度 1.375' },
  { v: 1.55, label: '中度 1.55' },
  { v: 1.725, label: '高度 1.725' }
]

const RATES = [
  { v: 0.25, label: '0.25 kg/周' },
  { v: 0.5, label: '0.5 kg/周' },
  { v: 0.75, label: '0.75 kg/周' }
]

Page({
  data: {
    ready: false,
    saving: false,
    form: {
      bmrMode: 'auto',
      bmrManual: 0,
      activity: 1.375,
      goalType: 'cut',
      rate: 0.5
    },
    goals: null,
    activityList: [],
    rateList: [],
    deficitText: ''
  },

  onLoad() {
    this.load()
  },

  async load() {
    try {
      const user = await db.init()
      this.user = user
      try {
        this.activeRows = await db.activeHistory(7)
      } catch (e) {
        this.activeRows = []
      }
      this.setData({
        form: {
          bmrMode: user.bmrMode === 'manual' ? 'manual' : 'auto',
          bmrManual: Number(user.bmrManual) || 0,
          activity: Number(user.activity) || 1.375,
          goalType: user.goalType === 'maintain' ? 'maintain' : 'cut',
          rate: Number(user.rate) || 0.5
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
    const user = this.user || {}
    const p = Object.assign({}, user, form)
    const weight = Number(user.weight) || 60
    const base = calcGoals(p, weight)
    const burn = resolveBurn(p, base, this.activeRows || [], today())
    const goals = burn.measured ? calcGoals(p, weight, burn.tdee) : base

    const activityList = ACTIVITIES.map((a) => ({
      key: String(a.v),
      v: a.v,
      label: a.label,
      on: Number(form.activity) === a.v
    }))
    const rateList = RATES.map((r) => ({
      key: String(r.v),
      v: r.v,
      label: r.label,
      on: Number(form.rate) === r.v
    }))

    this.setData({
      goals,
      activityList,
      rateList,
      burnInfo: burn,
      burnText: burn.measured
        ? '近 ' + burn.days + ' 天手表实测：静息 ' + burn.resting + ' + 活动 ' + burn.avgActive
        : burn.days > 0
        ? '已同步 ' + burn.days + ' 天活动数据，满 3 天后按实测消耗重算区间'
        : '按活动系数估算（没有手表活动数据）',
      deficitText:
        form.goalType === 'maintain' ? '不制造缺口' : '-' + goals.deficit + ' kcal/天'
    })
  },

  onBmrMode(e) {
    const v = e.currentTarget.dataset.v
    const patch = { 'form.bmrMode': v }
    if (v === 'manual' && !(Number(this.data.form.bmrManual) > 0) && this.data.goals) {
      patch['form.bmrManual'] = this.data.goals.bmrAuto
    }
    this.setData(patch)
    this.refresh()
  },

  onBmrInput(e) {
    this.setData({ 'form.bmrManual': Number(e.detail.value) || 0 })
    this.refresh()
  },

  onActivity(e) {
    this.setData({ 'form.activity': Number(e.currentTarget.dataset.v) })
    this.refresh()
  },

  onGoalType(e) {
    this.setData({ 'form.goalType': e.currentTarget.dataset.v })
    this.refresh()
  },

  onRate(e) {
    this.setData({ 'form.rate': Number(e.currentTarget.dataset.v) })
    this.refresh()
  },

  async save() {
    if (this.data.saving) return
    this.setData({ saving: true })
    wx.showLoading({ title: '保存中' })
    try {
      const f = this.data.form
      await db.saveUser({
        bmrMode: f.bmrMode,
        bmrManual: Number(f.bmrManual) || 0,
        activity: Number(f.activity),
        rate: Number(f.rate),
        goalType: f.goalType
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
