const db = require('../../utils/db')
const { calcGoals } = require('../../utils/calc')
const { today, dateLabel, nowTime } = require('../../utils/date')

const DEFAULT_CUP = 250
const MAX_CUPS = 12

function intIn(v, min, max) {
  const n = Math.round(Number(v))
  if (!isFinite(n) || n < min || n > max) return 0
  return n
}

Page({
  data: {
    ready: false,
    dateText: '',
    total: 0,
    goal: 2000,
    pct: 0,
    remainText: '',
    cupSize: DEFAULT_CUP,
    cups: [],
    records: [],
    quickList: [],
    showCustom: false,
    customMl: '',
    showCup: false,
    cupDraft: ''
  },

  onShow() {
    this.load()
  },

  async load() {
    try {
      const user = await db.init()
      const date = today()
      const logs = await db.logsOfDate(date)
      const goals = calcGoals(user, user.weight)
      const goal = Number(user.waterGoal) || goals.water || 2000
      const cupSize = Number(user.cupSize) || DEFAULT_CUP

      const records = []
      let total = 0
      logs
        .filter((x) => x.type === 'water')
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
        .forEach((x) => {
          const ml = Number(x.ml) || 0
          total += ml
          records.push({ _id: x._id, ml: ml, time: x.time || '' })
        })

      const quickList = [
        { key: 'cup1', label: '＋1 杯', ml: cupSize },
        { key: 'half', label: '＋半杯', ml: Math.max(50, Math.round(cupSize / 2)) },
        { key: 'cup2', label: '＋2 杯', ml: cupSize * 2 }
      ]

      const cupCount = Math.min(MAX_CUPS, Math.max(1, Math.ceil(goal / cupSize)))
      const filled = Math.floor(total / cupSize)
      const cups = []
      for (let i = 0; i < cupCount; i++) cups.push({ i: i + 1, on: i < filled })

      const pct = Math.min(100, Math.round((total / goal) * 100))
      const remainText =
        total >= goal
          ? '已达成今日目标，继续保持'
          : '还差 ' + (goal - total) + ' ml 达标'

      this.setData({
        ready: true,
        dateText: dateLabel(date),
        total: total,
        goal: goal,
        cupSize: cupSize,
        cups: cups,
        records: records.reverse(),
        quickList: quickList,
        pct: pct,
        remainText: remainText
      })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  addBy(e) {
    const ml = Number(e.currentTarget.dataset.ml) || 0
    if (ml > 0) this.add(ml)
  },

  async add(ml) {
    try {
      await db.addLog({ date: today(), type: 'water', ml: ml, time: nowTime() })
      wx.showToast({ title: '已记录 ' + ml + ' ml', icon: 'none' })
      this.load()
    } catch (e) {
      wx.showToast({ title: e.message || '记录失败', icon: 'none' })
    }
  },

  openCustom() {
    this.setData({ showCustom: true, customMl: '' })
  },

  closeCustom() {
    this.setData({ showCustom: false })
  },

  onCustomInput(e) {
    this.setData({ customMl: e.detail.value })
  },

  saveCustom() {
    const ml = intIn(this.data.customMl, 1, 5000)
    if (!ml) {
      wx.showToast({ title: '请输入 1–5000 ml', icon: 'none' })
      return
    }
    this.setData({ showCustom: false })
    this.add(ml)
  },

  openCup() {
    this.setData({ showCup: true, cupDraft: String(this.data.cupSize) })
  },

  closeCup() {
    this.setData({ showCup: false })
  },

  onCupInput(e) {
    this.setData({ cupDraft: e.detail.value })
  },

  async saveCup() {
    const size = intIn(this.data.cupDraft, 50, 1000)
    if (!size) {
      wx.showToast({ title: '请输入 50–1000 ml', icon: 'none' })
      return
    }
    try {
      await db.saveUser({ cupSize: size })
      this.setData({ showCup: false })
      wx.showToast({ title: '杯容量已保存', icon: 'success' })
      this.load()
    } catch (e) {
      wx.showToast({ title: e.message || '保存失败', icon: 'none' })
    }
  },

  removeRecord(e) {
    const id = e.currentTarget.dataset.id
    const that = this
    wx.showModal({
      title: '删除这条饮水记录？',
      content: '删除后不可恢复',
      confirmText: '删除',
      confirmColor: '#E5484D',
      success(res) {
        if (res.confirm) that.remove(id)
      }
    })
  },

  async remove(id) {
    try {
      await db.removeLog(id)
      wx.showToast({ title: '已删除', icon: 'success' })
      this.load()
    } catch (e) {
      wx.showToast({ title: e.message || '删除失败', icon: 'none' })
    }
  }
})
