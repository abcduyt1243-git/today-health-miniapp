const db = require('../../utils/db')
const { today, dateLabel, shortLabel, nowTime } = require('../../utils/date')

function one(v) {
  return (Math.round((Number(v) || 0) * 10) / 10).toFixed(1)
}

Page({
  data: {
    ready: false,
    dateText: '',
    currentKg: '--',
    targetKg: '--',
    diffText: '',
    diffType: 'none',
    history: [],
    bars: [],
    hasChart: false,
    chartMaxText: '',
    chartMinText: '',
    showSheet: false,
    draftKg: ''
  },

  onShow() {
    this.load()
  },

  async load() {
    try {
      const user = await db.init()
      const list = (await db.weightHistory(30)).filter((x) => Number(x.kg) > 0)
      list.sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1
        return (b.createdAt || 0) - (a.createdAt || 0)
      })
      this.build(Number(user.weight) || 0, Number(user.targetWeight) || 0, list)
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  build(current, target, list) {
    let diffText = '还没有设置目标体重'
    let diffType = 'none'
    if (current > 0 && target > 0) {
      const d = Math.round((current - target) * 10) / 10
      if (d > 0) {
        diffText = '距目标还差 ' + d.toFixed(1) + ' kg'
        diffType = 'need'
      } else if (d < 0) {
        diffText = '已低于目标 ' + Math.abs(d).toFixed(1) + ' kg'
        diffType = 'below'
      } else {
        diffText = '已达到目标体重'
        diffType = 'done'
      }
    }

    const history = []
    for (let i = 0; i < list.length; i++) {
      const x = list[i]
      const kg = Number(x.kg) || 0
      let deltaText = '首次'
      let deltaType = 'flat'
      if (i + 1 < list.length) {
        const older = Number(list[i + 1].kg) || 0
        const d = Math.round((kg - older) * 10) / 10
        if (d > 0) {
          deltaText = '↑ ' + d.toFixed(1)
          deltaType = 'up'
        } else if (d < 0) {
          deltaText = '↓ ' + Math.abs(d).toFixed(1)
          deltaType = 'down'
        } else {
          deltaText = '持平'
        }
      }
      history.push({
        _id: x._id,
        kg: one(kg),
        dateText: dateLabel(x.date),
        time: x.time || '',
        deltaText: deltaText,
        deltaType: deltaType
      })
    }

    const recent = list.slice(0, 14).reverse()
    const hasChart = recent.length >= 2
    const bars = []
    let chartMaxText = ''
    let chartMinText = ''
    if (hasChart) {
      const kgs = recent.map((x) => Number(x.kg) || 0)
      let min = kgs[0]
      let max = kgs[0]
      kgs.forEach((v) => {
        if (v < min) min = v
        if (v > max) max = v
      })
      chartMaxText = one(max)
      chartMinText = one(min)
      const span = Math.max(0.6, max - min)
      const lo = min - span * 0.3
      const hi = max + span * 0.3
      const end = recent.length - 1
      recent.forEach((x, i) => {
        const kg = Number(x.kg) || 0
        const pct = Math.round(((kg - lo) / (hi - lo)) * 100)
        bars.push({
          key: x._id,
          h: Math.max(10, Math.min(100, pct)),
          label: shortLabel(x.date),
          showLabel: i === 0 || i === end || i % 4 === 2,
          on: i === end
        })
      })
    }

    this.setData({
      ready: true,
      dateText: dateLabel(today()),
      currentKg: current > 0 ? one(current) : '--',
      targetKg: target > 0 ? one(target) : '--',
      diffText: diffText,
      diffType: diffType,
      history: history,
      bars: bars,
      hasChart: hasChart,
      chartMaxText: chartMaxText,
      chartMinText: chartMinText
    })
  },

  openSheet() {
    this.setData({
      showSheet: true,
      draftKg: this.data.currentKg === '--' ? '' : this.data.currentKg
    })
  },

  closeSheet() {
    this.setData({ showSheet: false })
  },

  onKgInput(e) {
    this.setData({ draftKg: e.detail.value })
  },

  async save() {
    const kg = Number(this.data.draftKg)
    if (!isFinite(kg) || kg < 20 || kg > 300) {
      wx.showToast({ title: '请输入 20–300 之间的体重', icon: 'none' })
      return
    }
    const val = Math.round(kg * 10) / 10
    try {
      await db.addLog({ date: today(), type: 'weight', kg: val, time: nowTime() })
      await db.saveUser({ weight: val })
      this.setData({ showSheet: false })
      wx.showToast({ title: '已记录', icon: 'success' })
      this.load()
    } catch (e) {
      wx.showToast({ title: e.message || '记录失败', icon: 'none' })
    }
  }
})
