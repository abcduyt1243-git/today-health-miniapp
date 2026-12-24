const db = require('../../utils/db')

const INGEST_URL =
  'YOUR_INGEST_URL'

function fmtTime(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const p = (n) => (n < 10 ? '0' + n : '' + n)
  return d.getMonth() + 1 + '月' + d.getDate() + '日 ' + p(d.getHours()) + ':' + p(d.getMinutes())
}

Page({
  data: {
    url: INGEST_URL,
    token: '',
    showToken: false,
    lastSync: '',
    lastCount: 0,
    loaded: false,
    steps: [
      {
        n: 1,
        t: '在 iPhone 上安装 Health Auto Export',
        d: 'App Store 搜「Health Auto Export」，睡眠和运动同步需要它的 REST API 功能（Pro）。'
      },
      {
        n: 2,
        t: '新建一个 Automation',
        d: '打开 App → Automations → 右上角 ＋ → 选 REST API。'
      },
      {
        n: 3,
        t: '填接口地址和密钥',
        d: 'URL 填上面的接口地址，Method 选 POST，在 Headers 里加一行 Authorization: Bearer 你的密钥。'
      },
      {
        n: 4,
        t: '选择数据范围',
        d: '勾选 Sleep Analysis 和 Workouts，格式选 JSON，时间范围按需选。保存后点 Run 试一次。'
      }
    ]
  },

  onShow() {
    this.load()
  },

  async load() {
    try {
      const user = await db.init(true)
      this.setData({
        token: user.ingestToken || '',
        lastSync: fmtTime(user.lastIngestAt),
        lastCount: Number(user.lastIngestCount) || 0,
        loaded: true
      })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  copyUrl() {
    wx.setClipboardData({ data: this.data.url })
  },

  copyToken() {
    if (!this.data.token) return
    wx.setClipboardData({ data: this.data.token })
  },

  toggleToken() {
    this.setData({ showToken: !this.data.showToken })
  },

  resetToken() {
    const that = this
    wx.showModal({
      title: '重新生成密钥？',
      content: '旧密钥会立即失效，Health Auto Export 里要改成新的才能继续同步。',
      confirmText: '重新生成',
      success(res) {
        if (!res.confirm) return
        db.resetIngestToken()
          .then((token) => {
            that.setData({ token, showToken: true })
            wx.showToast({ title: '已生成新密钥', icon: 'success' })
          })
          .catch((e) => wx.showToast({ title: e.message || '失败', icon: 'none' }))
      }
    })
  },

  refresh() {
    this.load()
    wx.showToast({ title: '已刷新', icon: 'none' })
  }
})
