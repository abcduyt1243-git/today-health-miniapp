const db = require('../../utils/db')
const { calcGoals } = require('../../utils/calc')
const { VERSION } = require('../../utils/changelog')

const MENUS = [
  {
    key: 'profile',
    icon: '👤',
    name: '个人资料',
    desc: '昵称、性别、身高、体重',
    url: '/pages/profile/profile'
  },
  {
    key: 'goals',
    icon: '🎯',
    name: '目标与预算',
    desc: '基础代谢、活动水平、热量区间',
    url: '/pages/goals/goals'
  },
  {
    key: 'foods',
    icon: '🍱',
    name: '我的食物库',
    desc: '管理常吃的食物和份量',
    url: '/pages/my-foods/my-foods'
  },
  {
    key: 'family',
    icon: '👨‍👩‍👧',
    name: '家庭共享',
    desc: '邀请家人，互相看数据、共用食物库',
    url: '/pages/family/family'
  },
  {
    key: 'report',
    icon: '📋',
    name: '每日小结',
    desc: '看看昨天吃得怎么样',
    url: '/pages/report/report'
  },
  {
    key: 'sync',
    icon: '⌚️',
    name: '数据同步',
    desc: '睡眠、运动自动同步（Health Auto Export）',
    url: '/pages/sync/sync'
  },
  {
    key: 'about',
    icon: 'ℹ️',
    name: '关于与隐私',
    desc: '数据说明、版本信息',
    url: '/pages/about/about'
  }
]

Page({
  data: {
    loaded: false,
    initial: '我',
    name: '我',
    weight: 0,
    targetWeight: 0,
    subText: '完善资料，算法更准',
    goals: null,
    goalTypeText: '',
    menus: MENUS,
    version: VERSION
  },

  onShow() {
    this.load()
  },

  async load() {
    try {
      const user = await db.init()
      let weight = Number(user.weight) || 0
      try {
        const wh = await db.weightHistory(1)
        if (wh.length && Number(wh[0].kg) > 0) weight = Number(wh[0].kg)
      } catch (err) {
        // 体重记录读取失败时退回资料里的体重，不影响其它信息
      }
      const goals = calcGoals(user, weight)
      const name = user.name || '我'
      this.setData({
        loaded: true,
        name,
        initial: name.slice(0, 1),
        weight,
        targetWeight: Number(user.targetWeight) || 0,
        subText:
          '身高 ' + (Number(user.height) || 0) + ' cm · BMI ' + goals.bmi + ' ' + this.bmiLabel(goals.bmi),
        goals: {
          lower: goals.lower,
          upper: goals.upper
        },
        goalTypeText: user.goalType === 'maintain' ? '维持体重' : '减脂',
        menus: MENUS
      })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  bmiLabel(bmi) {
    if (!bmi) return ''
    if (bmi < 18.5) return '偏瘦'
    if (bmi < 24) return '正常'
    if (bmi < 28) return '偏重'
    return '偏胖'
  },

  goProfile() {
    wx.navigateTo({ url: '/pages/profile/profile' })
  },

  onMenu(e) {
    const url = e.currentTarget.dataset.url
    if (!url) return
    wx.navigateTo({ url })
  }
})
