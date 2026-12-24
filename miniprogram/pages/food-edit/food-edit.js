const db = require('../../utils/db')
const quality = require('../../utils/quality')

const CATS = ['主食', '肉蛋', '奶豆', '蔬果', '零食', '饮品', '外卖', '其他']

function numStr(v) {
  return v === null || v === undefined || v === '' ? '' : String(v)
}

Page({
  data: {
    id: '',
    cats: CATS,
    catIndex: 0,
    form: {
      name: '',
      brand: '',
      category: '主食',
      kcal: '',
      protein: '',
      fat: '',
      carb: '',
      sodium: '',
      fiber: '',
      sugar: '',
      portions: [{ key: 1, label: '份', grams: '100' }]
    },
    ai: {
      loading: false,
      error: '',
      hint: '',
      quality: null,
      detail: null,
      foodType: '',
      vClass: 'ok',
      servingNote: '',
      ingredients: []
    },
    layer: 'mine',
    origLayer: 'mine',
    hasFamily: false,
    saving: false
  },

  onLoad(q) {
    if (q && q.layer === 'family') this.setData({ layer: 'family' })
    if (q && q.id) {
      this.setData({ id: q.id })
      this.loadFamily()
      this.loadFood(q.id)
    } else {
      this.loadFamily()
    }
  },

  async loadFamily() {
    try {
      await db.init()
      const fam = await db.getFamily()
      this.setData({ hasFamily: !!fam })
      if (!fam && this.data.layer === 'family') this.setData({ layer: 'mine' })
    } catch (e) {
      // 忽略
    }
  },

  setLayer(e) {
    this.setData({ layer: e.currentTarget.dataset.v })
  },

  async loadFood(id) {
    try {
      const foods = await db.listFoods()
      const f = foods.find((x) => x._id === id)
      if (!f) return
      const portions = (f.portions || []).map((p, i) => ({
        key: i + 1,
        label: p.label,
        grams: String(p.grams)
      }))
      this.setData({
        form: {
          name: f.name,
          brand: f.brand || '',
          category: f.category || '主食',
          kcal: String(f.kcal || ''),
          protein: String(f.protein || ''),
          fat: String(f.fat || ''),
          carb: String(f.carb || ''),
          sodium: String(f.sodium || ''),
          fiber: String(f.fiber || ''),
          sugar: String(f.sugar || ''),
          portions: portions.length ? portions : [{ label: '份', grams: '100' }]
        },
        catIndex: Math.max(0, CATS.indexOf(f.category || '主食')),
        'ai.quality': f.quality || null,
        'ai.ingredients': f.ingredients || [],
        'ai.servingNote': f.servingNote || '',
        layer: f.layer === 'family' ? 'family' : 'mine',
        origLayer: f.layer === 'family' ? 'family' : 'mine'
      })
    } catch (e) {
      wx.showToast({ title: e.message || '加载失败', icon: 'none' })
    }
  },

  // 拍照 / 相册 -> 上传 -> AI 识读
  async onPhoto() {
    if (this.data.ai.loading) return
    let res
    try {
      res = await new Promise((resolve, reject) => {
        wx.showActionSheet({
          itemList: ['拍照', '从相册选择'],
          success: (r) => resolve(r.tapIndex),
          fail: reject
        })
      })
    } catch (e) {
      return
    }
    const sourceType = res === 0 ? ['camera'] : ['album']
    let media
    try {
      media = await new Promise((resolve, reject) => {
        wx.chooseMedia({
          count: 1,
          mediaType: ['image'],
          sourceType,
          sizeType: ['compressed'],
          success: resolve,
          fail: reject
        })
      })
    } catch (e) {
      return
    }
    const temp = media.tempFiles && media.tempFiles[0]
    if (!temp) return
    this.setData({ 'ai.loading': true, 'ai.error': '', 'ai.hint': '' })
    wx.showLoading({ title: '识别中…', mask: true })
    try {
      // 压缩，控制上传体积
      let src = temp.tempFilePath
      try {
        const c = await new Promise((resolve, reject) => {
          wx.compressImage({ src, quality: 65, success: resolve, fail: reject })
        })
        src = c.tempFilePath
      } catch (e) {}
      const cloudPath =
        'foodimg/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg'
      const up = await new Promise((resolve, reject) => {
        wx.cloud.uploadFile({ cloudPath, filePath: src, success: resolve, fail: reject })
      })
      const d = await db.analyzeFood(up.fileID)
      this.applyAI(d)
      wx.hideLoading()
      wx.showToast({ title: '识别完成', icon: 'success' })
    } catch (e) {
      wx.hideLoading()
      const msg = e.code === 'UNCLEAR' ? '这张照片看不清' : e.message || '识别失败'
      this.setData({
        'ai.loading': false,
        'ai.error': e.code === 'UNCLEAR' ? e.message || '照片不够清楚' : e.message || '识别失败',
        'ai.hint': e.hint || ''
      })
      wx.showToast({ title: msg, icon: 'none' })
    }
  },

  applyAI(d) {
    const n = d.nutrition || {}
    const cat = CATS.indexOf(d.category) >= 0 ? d.category : this.data.form.category
    const catIndex = Math.max(0, CATS.indexOf(cat))
    const vmap = { 推荐: 'good', 适量: 'ok', 少吃: 'warn', 避免: 'bad' }
    const verdict = (d.analysis && d.analysis.verdict) || '适量'
    const patch = {
      'form.name': d.name || this.data.form.name,
      'form.brand': d.brand || '',
      'form.category': cat,
      'form.kcal': n.kcal === null || n.kcal === undefined ? this.data.form.kcal : String(Math.round(n.kcal)),
      'form.protein': numStr(n.protein),
      'form.fat': numStr(n.fat),
      'form.carb': numStr(n.carb),
      'form.sodium': numStr(n.sodium),
      'form.fiber': numStr(n.fiber),
      'form.sugar': numStr(n.sugar),
      'ai.loading': false,
      'ai.error': '',
      'ai.quality': d.analysis || null,
      'ai.detail': quality.build({
        name: d.name,
        category: cat,
        basis: d.basis,
        foodType: d.foodType,
        nutrition: n,
        analysis: d.analysis || {}
      }),
      'ai.foodType': d.foodType || '',
      'ai.vClass': vmap[verdict] || 'ok',
      'ai.servingNote': d.servingNote || '',
      'ai.ingredients': d.ingredients || []
    }
    patch.catIndex = catIndex
    this.setData(patch)
  },

  closeQuality() {
    this.setData({ 'ai.quality': null, 'ai.detail': null })
  },
  onInput(e) {
    const key = e.currentTarget.dataset.key
    this.setData({ ['form.' + key]: e.detail.value })
  },

  onCat(e) {
    const i = Number(e.detail.value)
    this.setData({ catIndex: i, 'form.category': CATS[i] })
  },

  onPortion(e) {
    const idx = Number(e.currentTarget.dataset.idx)
    const field = e.currentTarget.dataset.field
    this.setData({ ['form.portions[' + idx + '].' + field]: e.detail.value })
  },

  addPortion() {
    const list = this.data.form.portions.slice()
    list.push({ key: Date.now(), label: '份', grams: '100' })
    this.setData({ 'form.portions': list })
  },

  removePortion(e) {
    const idx = Number(e.currentTarget.dataset.idx)
    const list = this.data.form.portions.slice()
    if (list.length <= 1) return
    list.splice(idx, 1)
    this.setData({ 'form.portions': list })
  },

  async save() {
    if (this.data.saving) return
    const f = this.data.form
    if (!f.name.trim()) {
      wx.showToast({ title: '请填写名称', icon: 'none' })
      return
    }
    if (!Number(f.kcal)) {
      wx.showToast({ title: '请填写每 100g 热量', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    const doc = {
      name: f.name.trim(),
      brand: f.brand.trim(),
      category: f.category,
      kcal: Number(f.kcal) || 0,
      protein: Number(f.protein) || 0,
      fat: Number(f.fat) || 0,
      carb: Number(f.carb) || 0,
      sodium: Number(f.sodium) || 0,
      fiber: Number(f.fiber) || 0,
      sugar: Number(f.sugar) || 0,
      portions: f.portions
        .filter((p) => Number(p.grams) > 0)
        .map((p) => ({ label: p.label || '份', grams: Number(p.grams) }))
    }
    if (this.data.ai.quality) {
      doc.quality = this.data.ai.quality
      doc.ingredients = this.data.ai.ingredients || []
      doc.servingNote = this.data.ai.servingNote || ''
      doc.foodType = this.data.ai.foodType || this.data.ai.quality.foodType || ''
    }
    try {
      if (this.data.id) {
        await db.updateFood(this.data.id, doc)
        if (this.data.hasFamily && this.data.layer !== this.data.origLayer) {
          const mv = await db.moveFood(this.data.id, this.data.layer)
          if (!mv.ok) throw new Error(mv.msg || '移动失败')
        }
      } else {
        await db.addFood(doc, this.data.layer)
      }
      wx.showToast({ title: '已保存', icon: 'success' })
      setTimeout(() => wx.navigateBack(), 350)
    } catch (e) {
      this.setData({ saving: false })
      wx.showToast({ title: e.message || '保存失败', icon: 'none' })
    }
  }
})
