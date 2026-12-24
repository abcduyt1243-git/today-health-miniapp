const db = require('../../utils/db')
const { VERSION, LOG } = require('../../utils/changelog')

const ROWS = [
  { k: '应用名称', v: '今天身体怎么样' },
  { k: '版本', v: 'v' + VERSION },
  { k: '技术栈', v: '原生小程序 + 云开发' },
  { k: '数据存储', v: '微信云开发数据库' },
  { k: '数据隔离', v: '按微信账号隔离，家庭内共享部分数据' }
]

Page({
  data: {
    version: VERSION,
    rows: ROWS,
    log: LOG.slice(0, 3),
    logAll: LOG,
    expanded: false,
    total: LOG.length
  },

  toggleLog() {
    const next = !this.data.expanded
    this.setData({ expanded: next, log: next ? this.data.logAll : this.data.logAll.slice(0, 3) })
  },

  clearData() {
    wx.showModal({
      title: '清空我的数据',
      content: '将删除你的全部饮食、饮水、排便、体重等记录，删除后无法恢复。确定继续吗？',
      confirmText: '清空',
      confirmColor: '#E5484D',
      async success(res) {
        if (!res.confirm) return
        wx.showLoading({ title: '处理中' })
        try {
          await db.call('clearData')
          wx.hideLoading()
          wx.showToast({ title: '已清空', icon: 'success' })
        } catch (e) {
          wx.hideLoading()
          wx.showToast({ title: '该功能待上线', icon: 'none' })
        }
      }
    })
  }
})
