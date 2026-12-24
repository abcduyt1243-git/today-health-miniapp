const db = require('../../utils/db')
const { today, addDays, dateLabel } = require('../../utils/date')

const VERDICT_CLASS = {
  很好: 'v-good',
  正常: 'v-ok',
  偏差: 'v-warn',
  注意: 'v-bad'
}

function decorate(row) {
  const j = row.json || {}
  return {
    date: row.date,
    label: dateLabel(row.date),
    verdict: j.verdict || '',
    vClass: VERDICT_CLASS[j.verdict] || 'v-ok',
    score: typeof j.score === 'number' ? j.score : '',
    headline: j.headline || '',
    json: j
  }
}

Page({
  data: {
    tab: 'personal',
    hasFamily: false,
    loading: true,
    rows: [],
    detail: null,
    err: ''
  },

  onLoad(q) {
    const user = getApp().globalData.user || {}
    const wantFamily = q && q.scope === 'family' && !!user.familyId
    this.setData({ hasFamily: !!user.familyId, tab: wantFamily ? 'family' : 'personal' })
    this.load()
  },

  async load() {
    this.setData({ loading: true, err: '' })
    try {
      const r = await db.reportHistory(this.data.tab, 20)
      const rows = (r.rows || []).map(decorate)
      this.setData({ rows, loading: false })
    } catch (e) {
      this.setData({ loading: false, err: e.message || '读取失败' })
    }
  },

  onTab(e) {
    const tab = e.currentTarget.dataset.tab
    if (tab === this.data.tab) return
    this.setData({ tab, rows: [], detail: null })
    this.load()
  },

  openRow(e) {
    const i = e.currentTarget.dataset.i
    const row = this.data.rows[i]
    if (!row) return
    this.setData({ detail: row })
  },

  closeDetail() {
    this.setData({ detail: null })
  },

  async genLatest() {
    const scope = this.data.tab
    const date = scope === 'family' ? today() : addDays(today(), -1)
    wx.showLoading({ title: '正在生成…', mask: true })
    try {
      if (scope === 'family') await db.reportFamily(date)
      else await db.reportDaily(date)
      wx.hideLoading()
      this.load()
    } catch (e) {
      wx.hideLoading()
      wx.showToast({ title: e.message || '生成失败', icon: 'none' })
    }
  },

  noop() {}
})
