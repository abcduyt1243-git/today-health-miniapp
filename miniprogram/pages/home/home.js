const db = require('../../utils/db')
const { calcGoals, resolveBurn } = require('../../utils/calc')
const { today, dateLabel, nowTime, addDays } = require('../../utils/date')

const VERDICT_CLASS = { 很好: 'v-good', 正常: 'v-ok', 偏差: 'v-warn', 注意: 'v-bad' }

function decorateReport(j) {
  if (!j) return null
  return {
    verdict: j.verdict || '',
    vClass: VERDICT_CLASS[j.verdict] || 'v-ok',
    score: typeof j.score === 'number' ? j.score : '',
    headline: j.headline || '',
    wins: (j.wins || []).slice(0, 2),
    issues: (j.issues || []).slice(0, 2),
    actions: (j.actions || []).slice(0, 3)
  }
}

// 睡眠得分：对齐苹果 iOS 26 睡眠评分的三要素
// 时长 50 + 就寝 30 + 中断 20
function shiftMin(t) {
  const p = String(t || '').split(':')
  if (p.length !== 2) return null
  const m = Number(p[0]) * 60 + Number(p[1])
  if (!isFinite(m)) return null
  return (m - 720 + 1440) % 1440
}

function shiftText(v) {
  if (v == null) return ''
  const m = (Math.round(v) + 720) % 1440
  const h = Math.floor(m / 60)
  const mm = m % 60
  return (h < 10 ? '0' + h : h) + ':' + (mm < 10 ? '0' + mm : mm)
}

function circleDiff(a, b) {
  const d = Math.abs(a - b)
  return Math.min(d, 1440 - d)
}

function calcSleepScore(s, avgBed) {
  if (!s || !s.hours) return null
  const h = Number(s.hours) || 0
  if (h <= 0) return null

  // 时长：以 8 小时为最佳，每小时差 5 分
  const dur = Math.max(0, Math.min(50, Math.round(50 - Math.abs(h - 8) * 5)))

  // 就寝：跟自己平均就寝时间比，差 1 小时扣 1.2 分
  let bed = 15
  let bedText = ''
  const bm = shiftMin(s.bed)
  if (bm != null) {
    if (avgBed != null) {
      const dev = circleDiff(bm, avgBed) / 60
      bed = Math.max(0, Math.min(30, Math.round(30 - dev * 1.2)))
      bedText = '平均 ' + shiftText(avgBed)
    } else {
      // 没有历史数据时用绝对时间：23:00–24:30 满分
      const target = shiftMin('23:45')
      const dev = circleDiff(bm, target) / 60
      bed = Math.max(0, Math.min(30, Math.round(30 - dev * 3)))
      bedText = '暂无平均'
    }
  }

  // 中断：清醒 1 分钟扣 0.26 分
  const awakeMin = Math.round((Number(s.awake) || 0) * 60)
  const inter = Math.max(0, Math.min(20, Math.round(20 - awakeMin * 0.26)))

  const total = Math.max(0, Math.min(100, dur + bed + inter))
  return {
    total: total,
    dur: dur,
    bed: bed,
    inter: inter,
    bedText: bedText,
    awakeMin: awakeMin
  }
}

function scoreLabel(n) {
  if (!n) return ''
  if (n >= 85) return '很好'
  if (n >= 70) return '不错'
  if (n >= 55) return '一般'
  return '偏差'
}

Page({
  data: {
    ready: false,
    date: '',
    dateText: '',
    goals: { lower: 0, upper: 0, proteinLow: 0, fatLow: 0, carbLow: 0 },
    totals: { kcal: 0, protein: 0, fat: 0, carb: 0 },
    water: 0,
    waterGoal: 2000,
    bowel: 0,
    weight: 0,
    sleep: null,
    workouts: [],
    sleepScore: 0,
    sleepParts: null,
    sleepLabel: '',
    sleepAvgText: '',
    sleepDeep: 0,
    sleepRem: 0,
    sleepAwake: 0,
    sleepCore: 0,
    kcalPct: 0,
    statusText: '',
    statusType: 'ok',
    mealSum: { breakfast: 0, lunch: 0, dinner: 0 },
    workoutKcal: 0,
    targetWeight: 60,
    cupSize: 250,
    showQuickPanel: false,
    sheet: '',
    restingKcal: 0,
    activeKcal: 0,
    totalBurn: 0,
    tdee: 0,
    stepsToday: 0,
    netKcal: 0,
    reportShow: false,
    report: null
  },

  showQuick() {
    this.setData({ showQuickPanel: true })
  },

  hideQuick() {
    this.setData({ showQuickPanel: false })
  },

  onShow() {
    this.load().then(() => this.maybeReport())
  },

  // 每天 7 点后首次打开，弹一次昨天的日报
  async maybeReport() {
    if (this.reportBusy) return
    const hour = new Date().getHours()
    const d = today()
    const seen = wx.getStorageSync('reportSeen') || ''
    if (hour < 7 || seen === d) return
    this.reportBusy = true
    try {
      const r = await db.reportDaily(addDays(d, -1))
      wx.setStorageSync('reportSeen', d)
      this.setData({ reportShow: true, report: decorateReport(r.data) })
    } catch (e) {
      // 没有数据或网络异常时不打扰，也不标记已读，下次打开再试
    } finally {
      this.reportBusy = false
    }
  },

  closeReport() {
    this.setData({ reportShow: false })
  },

  goReport() {
    this.setData({ reportShow: false })
    wx.navigateTo({ url: '/pages/report/report' })
  },

  noop() {},

  async load() {
    try {
      const user = await db.init()
      if (!user.onboarded) {
        wx.reLaunch({ url: '/pages/onboarding/onboarding' })
        return
      }
      const date = today()
      const logs = await db.logsOfDate(date)
      const baseGoals = calcGoals(user, user.weight)
      let activeRows = []
      try {
        activeRows = await db.activeHistory(7)
      } catch (e) {
        // 没有活动能量数据时自动回落到系数法
      }
      const burn = resolveBurn(user, baseGoals, activeRows, date)
      const goals = burn.measured ? calcGoals(user, user.weight, burn.tdee) : baseGoals

      const totals = { kcal: 0, protein: 0, fat: 0, carb: 0 }
      const mealSum = { breakfast: 0, lunch: 0, dinner: 0 }
      let water = 0
      let bowel = 0
      let weight = Number(user.weight) || 0
      let sleep = null
      let workouts = []
      let workoutKcal = 0
      let stepsToday = 0

      logs.forEach((x) => {
        if (x.type === 'meal') {
          totals.kcal += Number(x.kcal) || 0
          totals.protein += Number(x.protein) || 0
          totals.fat += Number(x.fat) || 0
          totals.carb += Number(x.carb) || 0
          if (mealSum[x.meal] !== undefined) mealSum[x.meal] += Number(x.kcal) || 0
        } else if (x.type === 'water') {
          water += Number(x.ml) || 0
        } else if (x.type === 'bowel') {
          bowel += 1
        } else if (x.type === 'weight') {
          weight = Number(x.kg) || weight
        } else if (x.type === 'sleep') {
          sleep = x
        } else if (x.type === 'workout') {
          workouts.push(x)
          workoutKcal += Number(x.kcal) || 0
        } else if (x.type === 'steps') {
          stepsToday = Math.max(stepsToday, Number(x.steps) || 0)
        }
      })

      totals.kcal = Math.round(totals.kcal)
      totals.protein = Math.round(totals.protein)
      totals.fat = Math.round(totals.fat)
      totals.carb = Math.round(totals.carb)
      Object.keys(mealSum).forEach((k) => (mealSum[k] = Math.round(mealSum[k])))

      const pct = Math.min(100, Math.round((totals.kcal / goals.upper) * 100))

      let statusText = ''
      let statusType = 'ok'
      if (totals.kcal < goals.lower) {
        statusText = '还差 ' + (goals.lower - totals.kcal) + ' kcal 到下限'
        statusType = 'low'
      } else if (totals.kcal > goals.upper) {
        statusText = '超出上限 ' + (totals.kcal - goals.upper) + ' kcal'
        statusType = 'over'
      } else {
        statusText = '在区间内，还可吃 ' + (goals.upper - totals.kcal) + ' kcal'
      }

      // 平均就寝时间：最近 20 条睡眠记录（不含今天）
      let avgBed = null
      try {
        const hist = await db.sleepHistory(20)
        const beds = []
        hist.forEach((x) => {
          if (x.date === date) return
          const v = shiftMin(x.bed)
          if (v != null) beds.push(v)
        })
        if (beds.length >= 3) {
          avgBed = Math.round(beds.reduce((a, b) => a + b, 0) / beds.length)
        }
      } catch (e) {
        // 历史读取失败不影响主流程
      }

      const sp = calcSleepScore(sleep, avgBed)

      // 消耗 = 今天的实时累计（静息 + 今日活动）；圆环区间用的是「全天预计消耗」，两者口径不同
      const actMap = { 1.2: '久坐少动', 1.375: '轻度活动', 1.55: '中度活动', 1.725: '高度活动' }
      const actName = actMap[Number(user.activity)] || actMap[Number(user.act)] || '轻度活动'
      const activeShow = burn.activeToday != null ? burn.activeToday : workoutKcal
      let burnMode = 'estimate'
      let burnDetailText = '按' + actName + '估算'
      let burnNote = '静息能量 × 活动系数（' + actName + '）'
      let totalBurn = burn.resting + activeShow
      if (burn.activeToday != null) {
        burnMode = 'measured'
        burnDetailText = '静息 ' + burn.resting + ' · 活动 ' + activeShow
        burnNote = '静息 + 今日活动，来自 Apple Watch，随白天累积'
      } else if (workoutKcal > 0) {
        burnMode = 'partial'
        burnDetailText = '静息 ' + burn.resting + ' · 运动 ' + workoutKcal
        burnNote = '只同步到运动数据，日常活动还没进来'
      } else if (burn.measured) {
        totalBurn = burn.resting + burn.avgActive
        burnDetailText = '静息 ' + burn.resting + ' · 活动约 ' + burn.avgActive
        burnNote = '今天还没同步，先按近 7 天平均活动量'
      } else {
        // 完全没有活动数据：用系数法
        totalBurn = Math.round(goals.tdee)
        activeShow = Math.max(0, Math.round(goals.tdee) - burn.resting)
        burnDetailText = '按' + actName + '估算'
        burnNote = '没有手表活动数据，按活动系数估算'
      }

      this.setData({
        ready: true,
        date,
        dateText: dateLabel(date),
        goals,
        targetWeight: Number(user.targetWeight) || 60,
        cupSize: Number(user.cupSize) || 250,
        totals,
        water,
        waterGoal: user.waterGoal || goals.water,
        bowel,
        weight,
        sleep,
        workouts,
        workoutKcal,
        sleepScore: sp ? sp.total : 0,
        sleepParts: sp,
        sleepLabel: sp ? scoreLabel(sp.total) : '',
        sleepAvgText: sp ? sp.bedText : '',
        sleepDeep: sleep ? Number(sleep.deep) || 0 : 0,
        sleepRem: sleep ? Number(sleep.rem) || 0 : 0,
        sleepAwake: sleep ? Number(sleep.awake) || 0 : 0,
        sleepCore: sleep
          ? Number(sleep.core) ||
            Math.max(0, Math.round(((Number(sleep.hours) || 0) - (Number(sleep.deep) || 0) - (Number(sleep.rem) || 0) - (Number(sleep.awake) || 0)) * 10) / 10)
          : 0,
        mealSum,
        kcalPct: pct,
        statusText,
        statusType,
        restingKcal: burn.resting,
        activeKcal: activeShow,
        totalBurn: totalBurn,
        burnTotal: totalBurn,
        burnFull: Math.round(goals.tdee),
        burnMode,
        burnDetailText,
        burnNote,
        burnDays: burn.days,
        stepsToday: stepsToday,
        tdee: Math.round(goals.tdee),
        netKcal: totals.kcal - workoutKcal
      })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  goMeals() {
    wx.navigateTo({ url: '/pages/meals/meals' })
  },

  goWater() {
    wx.navigateTo({ url: '/pages/water/water' })
  },

  goBowel() {
    wx.navigateTo({ url: '/pages/bowel/bowel' })
  },

  goWeight() {
    wx.navigateTo({ url: '/pages/weight/weight' })
  },

  addBowel() {
    const that = this
    wx.showActionSheet({
      itemList: ['记录一次'],
      success() {
        that.quickBowel()
      }
    })
  },

  async quickBowel() {
    const date = today()
    await db.addLog({ date, type: 'bowel', time: nowTime(), bristol: 0, note: '' })
    wx.showToast({ title: '已记录', icon: 'success' })
    this.load()
  },

  addWater() {
    const cupsize = this.data.cupSize || 250
    const date = today()
    db.addLog({ date, type: 'water', time: nowTime(), ml: cupsize }).then(() => {
      wx.showToast({ title: '已记录', icon: 'success' })
      this.setData({ showQuickPanel: false })
      this.load()
    })
  },

  goGoals() {
    wx.navigateTo({ url: '/pages/goals/goals' })
  },

  showBurn() {
    this.setData({ sheet: 'burn' })
  },

  goSleep() {
    if (!this.data.sleep) {
      wx.showToast({ title: '今天还没有睡眠数据', icon: 'none' })
      return
    }
    this.setData({ sheet: 'sleep' })
  },

  goWorkout() {
    if (!this.data.workouts.length) {
      wx.showToast({ title: '今天还没有运动数据', icon: 'none' })
      return
    }
    this.setData({ sheet: 'workout' })
  },

  closeSheet() {
    this.setData({ sheet: '' })
  },
})
