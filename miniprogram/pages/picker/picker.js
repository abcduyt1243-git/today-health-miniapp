const db = require('../../utils/db')

const TABS = [
  { key: 'recent', label: '最近' },
  { key: 'freq', label: '常吃' },
  { key: 'cat', label: '分类' },
  { key: 'mine', label: '我的' }
]
const CATS = ['全部', '主食', '肉蛋', '奶豆', '蔬果', '零食', '饮品', '外卖', '其他']

Page({
  data: {
    meal: 'breakfast',
    date: '',
    tab: 'recent',
    cat: '全部',
    q: '',
    tabs: TABS,
    cats: CATS,
    list: []
  },

  onLoad(q) {
    this.setData({
      meal: q.meal || 'breakfast',
      date: q.date || ''
    })
    this.load()
  },

  async load() {
    try {
      await db.init()
      this.all = await db.listFoods()
      this.recentIds = await db.recentFoodIds()
      this.apply()
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  apply() {
    const tab = this.data.tab
    const cat = this.data.cat
    const q = (this.data.q || '').trim().toLowerCase()
    let list = (this.all || []).slice()

    if (q) {
      list = list.filter((f) =>
        ((f.name || '') + (f.brand || '')).toLowerCase().indexOf(q) >= 0
      )
      // 搜索结果按相关度排：完全一致 → 开头匹配 → 结尾匹配 → 包含，其次名字短的优先
      const rank = (f) => {
        const n = (f.name || '').toLowerCase()
        if (n === q) return 0
        if (n.indexOf(q) === 0) return 1 + n.length / 100
        if (n.slice(-q.length) === q) return 2 + n.length / 100
        return 3 + n.length / 100
      }
      list.sort((a, b) => rank(a) - rank(b))
    } else if (tab === 'recent') {
      const map = {}
      list.forEach((f) => (map[f._id] = f))
      const order = (this.recentIds || []).map((id) => map[id]).filter(Boolean)
      const rest = list.filter((f) => (this.recentIds || []).indexOf(f._id) < 0)
      list = order.concat(rest).slice(0, 40)
    } else if (tab === 'freq') {
      list = list.slice(0, 40)
    } else if (tab === 'cat') {
      if (cat !== '全部') list = list.filter((f) => f.category === cat)
    } else if (tab === 'mine') {
      list = list.filter((f) => f.isCustom && f.layer !== 'family')
    }

    this.setData({ list })
  },

  onSearch(e) {
    this.setData({ q: e.detail.value })
    this.apply()
  },

  setTab(e) {
    this.setData({ tab: e.currentTarget.dataset.v })
    this.apply()
  },

  setCat(e) {
    this.setData({ cat: e.currentTarget.dataset.v })
    this.apply()
  },

  pick(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({
      url:
        '/pages/portion/portion?foodId=' +
        id +
        '&meal=' +
        this.data.meal +
        '&date=' +
        this.data.date
    })
  },

  newFood() {
    wx.navigateTo({ url: '/pages/food-edit/food-edit' })
  },

  goMyFoods() {
    wx.navigateTo({ url: '/pages/my-foods/my-foods' })
  }
})
