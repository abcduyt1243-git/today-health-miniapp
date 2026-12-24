const db = require('../../utils/db')
const { calcGoals } = require('../../utils/calc')
const { lastDays, shortLabel } = require('../../utils/date')

const CHART_H = 240
const MIN_H = 6
const MAX_WEIGHT_BARS = 10

function round1(v) {
  return Math.round(v * 10) / 10
}

Page({
  data: {
    range: 7,
    startText: '',
    endText: '',
    goals: null,
    avgKcal: 0,
    recordedDays: 0,
    underDays: 0,
    days: [],
    upperY: 0,
    hasKcal: false,
    weights: [],
    weightText: '',
    sleepValue: '暂无记录',
    sleepText: '',
    sleepEmpty: true,
    workoutValue: '暂无记录',
    workoutText: '',
    workoutEmpty: true
  },

  onShow() {
    this.load()
  },

  onRange(e) {
    const n = Number(e.currentTarget.dataset.n) || 7
    if (n === this.data.range) return
    this.setData({ range: n })
    this.load()
  },

  goGoals() {
    wx.navigateTo({ url: '/pages/goals/goals' })
  },

  async load() {
    try {
      const user = await db.init()
      const goals = calcGoals(user, user.weight)
      const n = this.data.range
      const dates = lastDays(n)
      const logs = await db.logsOfDates(dates)

      const map = {}
      dates.forEach((d) => {
        map[d] = { kcal: 0, sleep: 0, workoutKcal: 0, workoutCount: 0 }
      })

      logs.forEach((x) => {
        const row = map[x.date]
        if (!row) return
        if (x.type === 'meal') {
          row.kcal += Number(x.kcal) || 0
        } else if (x.type === 'sleep') {
          row.sleep += Number(x.hours) || 0
        } else if (x.type === 'workout') {
          row.workoutKcal += Number(x.kcal) || 0
          row.workoutCount += 1
        }
      })

      let maxKcal = goals.upper
      dates.forEach((d) => {
        if (map[d].kcal > maxKcal) maxKcal = map[d].kcal
      })
      maxKcal = maxKcal * 1.08
      if (maxKcal <= 0) maxKcal = 1

      const showEvery = n > 10 ? 5 : 1
      const days = dates.map((d, i) => {
        const kcal = Math.round(map[d].kcal)
        const empty = kcal <= 0
        const h = empty ? MIN_H : Math.max(MIN_H, Math.round((kcal / maxKcal) * CHART_H))
        return {
          date: d,
          short: shortLabel(d),
          kcal,
          h,
          over: kcal > goals.upper,
          empty,
          showLabel: i % showEvery === 0 || i === dates.length - 1
        }
      })

      let sum = 0
      let recordedDays = 0
      let underDays = 0
      days.forEach((d) => {
        if (d.empty) return
        sum += d.kcal
        recordedDays += 1
        if (!d.over) underDays += 1
      })

      let totalSleep = 0
      let sleepDays = 0
      let workoutKcal = 0
      let workoutCount = 0
      dates.forEach((d) => {
        const row = map[d]
        if (row.sleep > 0) {
          totalSleep += row.sleep
          sleepDays += 1
        }
        workoutKcal += row.workoutKcal
        workoutCount += row.workoutCount
      })

      let records = []
      try {
        records = (await db.weightHistory(MAX_WEIGHT_BARS))
          .filter((x) => Number(x.kg) > 0)
          .slice(0, MAX_WEIGHT_BARS)
          .reverse()
      } catch (err) {
        records = []
      }

      let weights = []
      let weightText = ''
      if (records.length) {
        const kgs = records.map((x) => Number(x.kg))
        const minW = Math.min.apply(null, kgs)
        const maxW = Math.max.apply(null, kgs)
        const span = maxW - minW
        weights = records.map((x) => {
          const kg = Number(x.kg)
          const h = span > 0 ? 46 + Math.round(((kg - minW) / span) * 110) : 100
          return { date: x.date, short: shortLabel(x.date), kg, h }
        })
        if (records.length > 1) {
          const diff = round1(kgs[kgs.length - 1] - kgs[0])
          weightText = '较最早 ' + (diff > 0 ? '+' : '') + diff + ' kg'
        } else {
          weightText = '仅 1 条记录'
        }
      }

      const sleepAvg = sleepDays ? round1(totalSleep / sleepDays) : 0

      this.setData({
        goals,
        startText: shortLabel(dates[0]),
        endText: shortLabel(dates[dates.length - 1]),
        days,
        upperY: Math.round((goals.upper / maxKcal) * CHART_H),
        avgKcal: recordedDays ? Math.round(sum / recordedDays) : 0,
        recordedDays,
        underDays,
        hasKcal: recordedDays > 0,
        weights,
        weightText,
        sleepValue: sleepDays ? sleepAvg + ' h' : '暂无记录',
        sleepText: sleepDays ? '平均每天 · ' + sleepDays + ' 天有记录' : '还没有睡眠记录',
        sleepEmpty: !sleepDays,
        workoutValue: workoutCount ? Math.round(workoutKcal) + ' kcal' : '暂无记录',
        workoutText: workoutCount ? '共 ' + workoutCount + ' 次运动' : '还没有运动记录',
        workoutEmpty: !workoutCount
      })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  }
})
