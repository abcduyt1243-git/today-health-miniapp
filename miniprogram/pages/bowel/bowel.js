const db = require('../../utils/db')
const { today, dateLabel, nowTime } = require('../../utils/date')

const BRISTOL = [
  { v: 1, name: '1 型', desc: '硬球状，很难排出', tagText: '偏硬', tagType: 'hard' },
  { v: 2, name: '2 型', desc: '香肠状，表面结块', tagText: '偏硬', tagType: 'hard' },
  { v: 3, name: '3 型', desc: '香肠状，表面有裂纹', tagText: '理想', tagType: 'good' },
  { v: 4, name: '4 型', desc: '光滑柔软，最理想', tagText: '理想', tagType: 'good' },
  { v: 5, name: '5 型', desc: '柔软块状，边缘清晰', tagText: '偏稀', tagType: 'loose' },
  { v: 6, name: '6 型', desc: '糊状，边缘不整齐', tagText: '偏稀', tagType: 'loose' },
  { v: 7, name: '7 型', desc: '水样，没有固体', tagText: '偏稀', tagType: 'loose' }
]

function bristolOf(v) {
  const n = Number(v) || 0
  for (let i = 0; i < BRISTOL.length; i++) {
    if (BRISTOL[i].v === n) return BRISTOL[i]
  }
  return null
}

Page({
  data: {
    ready: false,
    dateText: '',
    count: 0,
    statusText: '',
    records: [],
    options: BRISTOL,
    showSheet: false,
    bristol: 0,
    note: ''
  },

  onShow() {
    this.load()
  },

  async load() {
    try {
      await db.init()
      const date = today()
      const logs = await db.logsOfDate(date)
      const list = logs
        .filter((x) => x.type === 'bowel')
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))

      const records = list.map((x) => {
        const meta = bristolOf(x.bristol)
        return {
          _id: x._id,
          v: meta ? meta.v : 0,
          name: meta ? meta.name : '未选型',
          tagText: meta ? meta.tagText : '未选型',
          tagType: meta ? meta.tagType : 'none',
          note: x.note || '',
          time: x.time || ''
        }
      })

      const count = records.length
      this.setData({
        ready: true,
        dateText: dateLabel(date),
        count: count,
        statusText: count ? '今天已记录 ' + count + ' 次' : '今天还没有记录',
        records: records.reverse()
      })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  openSheet() {
    this.setData({ showSheet: true, bristol: 0, note: '' })
  },

  closeSheet() {
    this.setData({ showSheet: false })
  },

  pickBristol(e) {
    this.setData({ bristol: Number(e.currentTarget.dataset.v) || 0 })
  },

  onNoteInput(e) {
    this.setData({ note: e.detail.value })
  },

  async save() {
    if (!this.data.bristol) {
      wx.showToast({ title: '请先选择布里斯托类型', icon: 'none' })
      return
    }
    try {
      await db.addLog({
        date: today(),
        type: 'bowel',
        bristol: this.data.bristol,
        note: this.data.note || '',
        time: nowTime()
      })
      this.setData({ showSheet: false })
      wx.showToast({ title: '已记录', icon: 'success' })
      this.load()
    } catch (e) {
      wx.showToast({ title: e.message || '记录失败', icon: 'none' })
    }
  },

  removeRecord(e) {
    const id = e.currentTarget.dataset.id
    const that = this
    wx.showModal({
      title: '删除这条排便记录？',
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
