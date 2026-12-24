const db = require('../../utils/db')
const quality = require('../../utils/quality')

const QMAP = { 推荐: 'good', 适量: 'ok', 少吃: 'warn', 避免: 'bad' }

Page({
  data: {
    ready: false,
    tab: 'mine', // mine | family
    hasFamily: false,
    q: '',
    all: [],
    list: [],
    mineCount: 0,
    familyCount: 0,
    detail: null,
    detailAI: null,
    moving: false
  },

  onShow() {
    this.load()
  },

  async load() {
    try {
      await db.init()
      let fam = null
      try {
        fam = await db.getFamily()
      } catch (e) {
        fam = null
      }
      const raw = await db.myFoods()
      const all = raw.map((f) => {
        const q = f.quality || null
        return Object.assign({}, f, {
          layerText: f.layer === 'family' ? '家庭' : '我的',
          isFamily: f.layer === 'family',
          qLabel: q ? q.verdict : '',
          qGrade: q && q.grade ? q.grade : '',
          qScore: q ? q.score : '',
          qClass: q ? QMAP[q.verdict] || 'ok' : ''
        })
      })
      const mineCount = all.filter((f) => !f.isFamily).length
      const familyCount = all.filter((f) => f.isFamily).length
      this.all = all
      this.setData({
        ready: true,
        all,
        hasFamily: !!fam,
        mineCount,
        familyCount,
        tab: !fam && this.data.tab === 'family' ? 'mine' : this.data.tab
      })
      this.apply()
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  setTab(e) {
    this.setData({ tab: e.currentTarget.dataset.v })
    this.apply()
  },

  apply() {
    const q = (this.data.q || '').trim().toLowerCase()
    const tab = this.data.tab
    let list = (this.all || []).filter((f) => (tab === 'family' ? f.isFamily : !f.isFamily))
    if (q) {
      list = list.filter(
        (f) => ((f.name || '') + ' ' + (f.brand || '')).toLowerCase().indexOf(q) >= 0
      )
    }
    this.setData({ list })
  },

  onSearch(e) {
    this.setData({ q: e.detail.value })
    this.apply()
  },

  clearSearch() {
    this.setData({ q: '' })
    this.apply()
  },

  newFood() {
    const layer = this.data.tab === 'family' && this.data.hasFamily ? '?layer=family' : ''
    wx.navigateTo({ url: '/pages/food-edit/food-edit' + layer })
  },

  goBatch() {
    wx.navigateTo({ url: '/pages/food-batch/food-batch' })
  },

  goFamily() {
    wx.navigateTo({ url: '/pages/family/family' })
  },

  // 点食物：看已保存的营养 + 上次 AI 分析（不再调用模型）
  tapFood(e) {
    const id = e.currentTarget.dataset.id
    const item = (this.all || []).find((f) => f._id === id)
    if (!item) return
    let detailAI = null
    if (item.quality) {
      try {
        detailAI = quality.build({
          name: item.name,
          category: item.category,
          basis: item.basis || '每100g',
          foodType: item.foodType,
          nutrition: {
            kcal: item.kcal,
            protein: item.protein,
            fat: item.fat,
            carb: item.carb,
            sugar: item.sugar || 0,
            sodium: item.sodium || 0,
            fiber: item.fiber || 0,
            satFat: item.satFat
          },
          analysis: item.quality
        })
      } catch (err) {
        detailAI = null
      }
    }
    this.setData({ detail: item, detailAI })
  },

  closeDetail() {
    this.setData({ detail: null, detailAI: null })
  },

  editFood() {
    const d = this.data.detail
    if (!d) return
    this.setData({ detail: null, detailAI: null })
    wx.navigateTo({ url: '/pages/food-edit/food-edit?id=' + d._id })
  },

  async moveFood() {
    const d = this.data.detail
    if (!d || this.data.moving) return
    const toFamily = !d.isFamily
    if (toFamily && !this.data.hasFamily) {
      wx.showToast({ title: '先在「我的 → 家庭共享」创建或加入家庭', icon: 'none' })
      return
    }
    const that = this
    wx.showModal({
      title: toFamily ? '移到家庭共享' : '移回我的食物库',
      content: toFamily
        ? '「' + d.name + '」会移到家庭食物库，家人也能看到和使用。'
        : '「' + d.name + '」会移回你自己的食物库，家人就看不到了。',
      confirmText: toFamily ? '移过去' : '移回来',
      async success(res) {
        if (!res.confirm) return
        that.setData({ moving: true })
        try {
          await db.moveFood(d._id, toFamily ? 'family' : 'mine')
          wx.showToast({ title: toFamily ? '已移到家庭库' : '已移回我的库', icon: 'success' })
          that.setData({ detail: null, detailAI: null, moving: false, tab: toFamily ? 'family' : 'mine' })
          that.load()
        } catch (err) {
          that.setData({ moving: false })
          wx.showToast({ title: err.message || '移动失败', icon: 'none' })
        }
      }
    })
  },

  // 一次性把我这边所有食物搬到家庭共享
  moveAll() {
    const n = this.data.mineCount
    if (!n) return
    const that = this
    wx.showModal({
      title: '全部移到家庭共享',
      content: '你名下的 ' + n + ' 种食物都会移到家庭食物库，家人立刻能用。之后也可以单独移回来。',
      confirmText: '全部移动',
      async success(res) {
        if (!res.confirm) return
        wx.showLoading({ title: '移动中' })
        try {
          const r = await db.moveAllToFamily()
          wx.hideLoading()
          if (!r.ok) throw new Error(r.msg || '移动失败')
          wx.showToast({ title: '已移动 ' + r.moved + ' 种', icon: 'success' })
          that.setData({ tab: 'family' })
          that.load()
        } catch (e) {
          wx.hideLoading()
          wx.showToast({ title: e.message || '移动失败', icon: 'none' })
        }
      }
    })
  },

  confirmRemove() {    const item = this.data.detail
    if (!item) return
    const that = this
    wx.showModal({
      title: '删除食物',
      content: '确定删除「' + item.name + '」吗？已记录的饮食数据不受影响。',
      confirmText: '删除',
      confirmColor: '#E5484D',
      async success(res) {
        if (!res.confirm) return
        try {
          await db.deleteFood(item._id)
          wx.showToast({ title: '已删除', icon: 'success' })
          that.setData({ detail: null, detailAI: null })
          that.load()
        } catch (e) {
          wx.showToast({ title: e.message || '删除失败', icon: 'none' })
        }
      }
    })
  }
})
