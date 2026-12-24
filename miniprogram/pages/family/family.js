const db = require('../../utils/db')
const { today, dateLabel } = require('../../utils/date')

const VERDICT_TEXT = {
  很好: '很好',
  正常: '正常',
  偏差: '偏差',
  注意: '注意'
}

const VERDICT_CLASS = {
  很好: 'v-good',
  正常: 'v-ok',
  偏差: 'v-warn',
  注意: 'v-bad'
}

function codeNote(ts) {
  if (!ts) return ''
  const left = ts - Date.now()
  if (left <= 0) return '邀请码已过期，重新生成一个'
  const h = Math.floor(left / 3600000)
  if (h >= 1) return h + ' 小时内有效'
  return Math.max(1, Math.floor(left / 60000)) + ' 分钟内有效'
}

function num(v, unit) {
  const n = Number(v) || 0
  return n ? n + unit : '—'
}

function sleepText(h) {
  const n = Number(h) || 0
  if (!n) return '—'
  const hh = Math.floor(n)
  const mm = Math.round((n - hh) * 60)
  return hh + 'h' + (mm ? mm + 'm' : '')
}

function decorate(m) {
  const s = m.summary || {}
  const name = m.isMe ? '我' : m.name
  const parts = []
  if (s.kcal) parts.push(s.kcal + ' kcal')
  if (s.water) parts.push('水 ' + Math.round(s.water / 100) / 10 + 'L')
  if (s.sleepHours) parts.push('睡 ' + sleepText(s.sleepHours))
  if (s.workoutMin) parts.push('动 ' + s.workoutMin + 'min')
  return Object.assign({}, m, {
    name,
    initial: (m.isMe ? '我' : m.name || '?').slice(0, 1),
    line: parts.length ? parts.join(' · ') : '今天还没有记录',
    rows: [
      { k: '热量', v: num(s.kcal, ' kcal') },
      { k: '蛋白质', v: num(s.protein, ' g') },
      { k: '饮水', v: s.water ? Math.round(s.water) + ' ml' : '—' },
      { k: '睡眠', v: sleepText(s.sleepHours) },
      { k: '运动', v: s.workoutMin ? s.workoutMin + ' 分钟 · ' + s.workoutKcal + ' kcal' : '—' },
      { k: '步数', v: num(s.steps, ' 步') },
      { k: '排便', v: s.bowel ? s.bowel + ' 次' : '—' },
      { k: '体重', v: s.weight ? s.weight + ' kg' : '—' }
    ]
  })
}

Page({
  data: {
    loading: true,
    family: null,
    members: [],
    codeInput: '',
    joining: false,
    codeNote: '',
    rptLoading: false,
    familyReport: null,
    showMember: null,
    todayLabel: ''
  },

  onShow() {
    this.load()
  },

  async load() {
    try {
      await db.init()
      const fam = await db.getFamily()
      if (!fam) {
        this.setData({ loading: false, family: null, members: [] })
        return
      }
      this.setData({
        loading: false,
        family: fam,
        codeNote: codeNote(fam.codeExpireAt),
        todayLabel: dateLabel(today())
      })
      this.loadOverview()
      this.loadReport()
    } catch (e) {
      this.setData({ loading: false })
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  async loadOverview() {
    try {
      const r = await db.memberOverview()
      const members = (r.members || []).map(decorate)
      this.setData({ members })
    } catch (e) {
      // 没家庭或网络问题都静默，卡片区域会空着
    }
  },

  async loadReport() {
    try {
      const h = await db.reportHistory('family', 3)
      const rows = h.rows || []
      if (rows.length) {
        this.setData({ familyReport: this.decorateReport(rows[0]) })
      }
      const hasToday = rows.some((x) => x.date === today())
      if (!hasToday) this.genReport()
    } catch (e) {
      // 忽略
    }
  },

  decorateReport(row) {
    const j = row.json || {}
    return {
      date: row.date,
      dateLabel: dateLabel(row.date),
      headline: j.headline || '',
      verdict: j.verdict || '',
      verdictText: VERDICT_TEXT[j.verdict] || '',
      vClass: VERDICT_CLASS[j.verdict] || 'v-ok',
      score: typeof j.score === 'number' ? j.score : '',
      json: j
    }
  },

  async genReport() {
    if (this.data.rptLoading) return
    this.setData({ rptLoading: true })
    try {
      const r = await db.reportFamily()
      if (r.ok && r.data) {
        this.setData({ familyReport: this.decorateReport({ date: r.date, json: r.data }) })
      }
    } catch (e) {
      // 失败就保持卡片可点，用户可手动再点
    }
    this.setData({ rptLoading: false })
  },

  openMember(e) {
    const i = Number(e.currentTarget.dataset.i)
    const m = this.data.members[i]
    if (!m) return
    this.setData({ showMember: m })
  },

  closeMember() {
    this.setData({ showMember: null })
  },

  noop() {},

  goReport() {
    if (!this.data.familyReport) {
      this.genReport()
      return
    }
    wx.navigateTo({ url: '/pages/report/report?scope=family' })
  },

  goCreate() {
    wx.showModal({
      title: '创建家庭？',
      content: '创建后把 6 位邀请码发给家人，他们输入就能加入，一起看彼此的数据。',
      confirmText: '创建',
      success: (res) => {
        if (!res.confirm) return
        db.createFamily()
          .then(async () => {
            await db.init(true)
            wx.showToast({ title: '已创建', icon: 'success' })
            this.load()
          })
          .catch((e) => wx.showToast({ title: e.message || '创建失败', icon: 'none' }))
      }
    })
  },

  onCodeInput(e) {
    this.setData({ codeInput: (e.detail.value || '').toUpperCase() })
  },

  onJoin() {
    const code = (this.data.codeInput || '').trim()
    if (code.length !== 6) {
      wx.showToast({ title: '邀请码是 6 位', icon: 'none' })
      return
    }
    if (this.data.joining) return
    this.setData({ joining: true })
    db.joinFamily(code)
      .then(async () => {
        await db.init(true)
        wx.showToast({ title: '已加入', icon: 'success' })
        this.setData({ joining: false, codeInput: '' })
        this.load()
      })
      .catch((e) => {
        this.setData({ joining: false })
        wx.showToast({ title: e.message || '加入失败', icon: 'none' })
      })
  },

  copyCode() {
    const code = this.data.family && this.data.family.code
    if (!code) return
    wx.setClipboardData({ data: code })
  },

  refreshCode() {
    db.refreshInvite()
      .then((r) => {
        const fam = Object.assign({}, this.data.family, {
          code: r.code,
          codeExpireAt: r.codeExpireAt
        })
        this.setData({ family: fam, codeNote: codeNote(r.codeExpireAt) })
        wx.showToast({ title: '已生成新邀请码', icon: 'success' })
      })
      .catch((e) => wx.showToast({ title: e.message || '失败', icon: 'none' }))
  },

  onLeave() {
    wx.showModal({
      title: '退出家庭？',
      content: '退出后对方的记录不再可见，共享食物库也不再出现在你的列表里；已经生成的日报会保留。',
      confirmText: '退出',
      confirmColor: '#d4553f',
      success: (res) => {
        if (!res.confirm) return
        db.leaveFamily()
          .then(async () => {
            await db.init(true)
            wx.showToast({ title: '已退出', icon: 'none' })
            this.setData({ family: null, members: [], familyReport: null })
            this.load()
          })
          .catch((e) => wx.showToast({ title: e.message || '失败', icon: 'none' }))
      }
    })
  }
})
