// 食物质量分析：把 Nutri-Score 的算分过程翻译成用户看得懂的中文
// 阈值与 cloudfunctions/ai/index.js 保持一致（法国公共卫生署 FSAmigo 的 Nutri-Score 通用食品表）
const NS_E = [335, 670, 1005, 1340, 1675, 2010, 2345, 2680, 3015, 3350]
const NS_E_DRINK = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270]
const NS_SUGAR = [4.5, 9, 13.5, 18, 22.5, 27, 31, 36, 40, 45]
const NS_SUGAR_DRINK = [0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5, 12, 13.5]
const NS_SAT = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const NS_SODIUM = [90, 180, 270, 360, 450, 540, 630, 720, 810, 900]
const NS_FIBER = [0.9, 1.9, 2.8, 3.7, 4.7]
const NS_PROTEIN = [1.6, 3.2, 4.8, 6.4, 8.0]

const GRADES = ['A', 'B', 'C', 'D', 'E']
const VERDICTS = ['推荐', '推荐', '适量', '少吃', '避免']
const SCORES = [92, 80, 65, 45, 25]

function pts(v, table) {
  if (v === null || v === undefined || v === '' || isNaN(Number(v))) return 0
  const x = Number(v)
  let i = 0
  while (i < table.length && x > table[i]) i++
  return i
}

function qclassOf(score) {
  const s = Number(score)
  if (!s) return 'ok'
  return s >= 80 ? 'good' : s >= 60 ? 'ok' : s >= 40 ? 'warn' : 'bad'
}

function isDrink(d) {
  const name = (d && d.name) || ''
  const cat = (d && d.category) || ''
  const basis = (d && d.basis) || ''
  if (/奶|酸奶|乳|豆浆|豆奶/.test(name)) return false
  if (/饮料|汽水|可乐|果汁|奶茶|咖啡|茶饮|气泡水|能量饮|运动饮料|电解质/.test(name)) return true
  return cat === '饮品' && basis === '每100ml'
}

function fmt(v, unit) {
  if (v === null || v === undefined || v === '') return '未标注'
  return Number(v) + ' ' + unit
}

// 单项说明：告诉用户这个数值在官方阈值里算高还是低
function levelOf(kind, v) {
  const n = Number(v)
  if (v === null || v === undefined || v === '' || isNaN(n)) return ''
  if (kind === 'energy') return n <= 120 ? '很低' : n <= 250 ? '适中' : n <= 400 ? '偏高' : '很高'
  if (kind === 'sugar') return n <= 5 ? '低' : n <= 12.5 ? '中等' : '偏高'
  if (kind === 'sodium') return n <= 120 ? '低' : n <= 400 ? '中等' : n <= 800 ? '偏高' : '很高'
  if (kind === 'protein') return n >= 10 ? '丰富' : n >= 5 ? '中等' : '偏低'
  if (kind === 'fiber') return n >= 4.7 ? '丰富' : n >= 2.8 ? '中等' : '偏低'
  return ''
}

function rowPts(isPlus, v) {
  if (v <= 0) return { pts: '0 分', tone: 'neutral' }
  return isPlus ? { pts: '加 ' + v + ' 分', tone: 'good' } : { pts: '扣 ' + v + ' 分', tone: 'warn' }
}

function adviceFor(verdict, foodType, isDrinkFood) {
  const freq = {
    推荐: '可以常吃，当作日常的一部分没问题。',
    适量: '一周吃 3–5 次没问题，不用刻意避开。',
    少吃: '一周最多 1–2 次，别当成每天的固定食物。',
    避免: '尽量别买、别囤；真想吃就只吃一小口。'
  }[verdict] || ''

  let portion = '一次 100–150g 左右。'
  if (foodType === '主食') portion = '一餐 100–150g（熟重），占餐盘大约四分之一。'
  else if (foodType === '零食') portion = '一次一小份，控制在 100–150kcal 以内。'
  else if (foodType === '饮品' || isDrinkFood) portion = '一次 200–250ml，别当水喝。'
  else if (foodType === '菜') portion = '一餐 100–150g，配一半蔬菜一起吃。'

  let pair = '和蔬菜、优质蛋白一起吃，饱腹感更稳。'
  if (verdict === '少吃') pair = '当天其他餐清淡一点，别再安排同类加工食品或油炸。'
  if (verdict === '避免') pair = '吃之前先吃点蛋白质（鸡蛋、希腊酸奶）垫一下，减少量。'

  let swap = ''
  if (foodType === '主食') swap = '减脂期可以换成糙米、燕麦、玉米这类粗粮。'
  else if (foodType === '零食') swap = '想吃甜的可以换无糖酸奶 + 水果。'
  else if (foodType === '饮品' || isDrinkFood) swap = '换成水、无糖茶或黑咖啡。'
  if (!swap && verdict !== '推荐') swap = '同类食物里优先选配料表更短、钠更低的。'

  const out = [
    { label: '频率', text: freq },
    { label: '份量', text: portion },
    { label: '搭配', text: pair }
  ]
  if (swap) out.push({ label: '替换', text: swap })
  return out
}

// 主函数：输入接口返回的 data（nutrition/foodType/category/analysis），输出可直接渲染的分块文案
function build(d) {
  if (!d) return null
  const nut = d.nutrition || {}
  const a = d.analysis || {}
  const drink = isDrink(d)

  const ePts = pts(nut.kcal === null || nut.kcal === undefined ? null : Number(nut.kcal) * 4.184, drink ? NS_E_DRINK : NS_E)
  const sugarPts = pts(nut.sugar, drink ? NS_SUGAR_DRINK : NS_SUGAR)
  const satPts = pts(nut.satFat === null || nut.satFat === undefined ? 0 : nut.satFat, NS_SAT)
  const sodPts = pts(nut.sodium, NS_SODIUM)
  const nPoints = ePts + sugarPts + satPts + sodPts

  const fiberPts = pts(nut.fiber, NS_FIBER)
  const protPts = pts(nut.protein, NS_PROTEIN)
  let pPoints = fiberPts + protPts
  const proteinIgnored = !drink && nPoints >= 11
  if (proteinIgnored) pPoints = fiberPts

  const points = nPoints - pPoints
  let idx
  if (drink) idx = points <= 1 ? 1 : points <= 5 ? 2 : points <= 9 ? 3 : 4
  else idx = points <= -1 ? 0 : points <= 2 ? 1 : points <= 10 ? 2 : points <= 18 ? 3 : 4

  const nova = a.nova || 1
  if (nova === 4) idx = Math.max(idx, 3)
  const grade = GRADES[idx]
  const verdict = a.verdict || VERDICTS[idx]
  const score = a.score === undefined || a.score === null || a.score === '' ? SCORES[idx] : a.score

  const rows = [
    {
      label: '能量',
      value: nut.kcal === null || nut.kcal === undefined ? '未标注' : Number(nut.kcal) + ' kcal',
      level: levelOf('energy', nut.kcal),
      pts: rowPts(false, ePts).pts,
      tone: rowPts(false, ePts).tone
    },
    {
      label: '糖',
      value: fmt(nut.sugar, 'g'),
      level: levelOf('sugar', nut.sugar),
      pts: rowPts(false, sugarPts).pts,
      tone: rowPts(false, sugarPts).tone
    },
    {
      label: '饱和脂肪',
      value: nut.satFat === null || nut.satFat === undefined ? '未标注（按 0 算）' : fmt(nut.satFat, 'g'),
      level: nut.satFat === null || nut.satFat === undefined ? '偏乐观' : '',
      pts: rowPts(false, satPts).pts,
      tone: rowPts(false, satPts).tone
    },
    {
      label: '钠',
      value: fmt(nut.sodium, 'mg'),
      level: levelOf('sodium', nut.sodium),
      pts: rowPts(false, sodPts).pts,
      tone: rowPts(false, sodPts).tone
    },
    {
      label: '蛋白质',
      value: fmt(nut.protein, 'g'),
      level: levelOf('protein', nut.protein),
      pts: rowPts(true, protPts).pts,
      tone: rowPts(true, protPts).tone
    },
    {
      label: '膳食纤维',
      value: fmt(nut.fiber, 'g'),
      level: levelOf('fiber', nut.fiber),
      pts: rowPts(true, fiberPts).pts,
      tone: rowPts(true, fiberPts).tone
    }
  ]

  const why =
    'Nutri-Score 是法国公共卫生署的官方评分（FSAmigo 算法）：把每 100' +
    (drink ? 'ml' : 'g') +
    ' 的能量、糖、饱和脂肪、钠各换算成 0–10 分扣分项，再把膳食纤维、蛋白质换算成 0–5 分加分项，相减得到一个总分，按阈值落在 A–E 五档。' +
    'NOVA 是联合国粮农组织采用的加工度分级：1 级是天然食物，4 级是超加工食品（含多种添加剂或加工肉、氢化油）。两个一起看，才是最终的「推荐 / 适量 / 少吃 / 避免」。'

  let total = ''
  const baseIdx = drink
    ? points <= 1 ? 1 : points <= 5 ? 2 : points <= 9 ? 3 : 4
    : points <= -1 ? 0 : points <= 2 ? 1 : points <= 10 ? 2 : points <= 18 ? 3 : 4
  total = '扣分 ' + nPoints + ' 分 − 加分 ' + pPoints + ' 分 = ' + points + ' 分，落在 ' + GRADES[baseIdx] + ' 档'
  if (proteinIgnored && protPts > 0) total += '（扣分≥11 时按规则蛋白质不计分）'
  if (nova === 4 && baseIdx < 3) total += '；但因为 NOVA 4 级（超加工食品），按规则至少降到「少吃」'
  total += '，最终 ' + grade + ' / ' + verdict + '。'

  let proteinLine = ''
  if (a.proteinQuality) {
    proteinLine = '蛋白质质量：' + a.proteinQuality + (a.proteinReason ? '（' + a.proteinReason + '）' : '')
  }

  const adds = Array.isArray(a.additives) ? a.additives.map((x) => (typeof x === 'string' ? x : (x && x.name) || '')).filter(Boolean) : []
  let additiveLine = ''
  if (adds.length) {
    additiveLine = '配料表里有 ' + adds.length + ' 种需要留意的添加剂：' + adds.slice(0, 6).join('、') + (adds.length > 6 ? ' 等' : '')
  } else if (a.additiveLevel) {
    additiveLine = '添加剂：' + a.additiveLevel
  }

  const novaLabel = nova === 4 ? '超加工食品' : nova === 3 ? '加工食品' : '未加工 / 天然食物'
  const novaLine = 'NOVA ' + nova + ' 级 · ' + novaLabel

  let summary = a.summary || ''
  if (!summary) summary = '综合 Nutri-Score ' + grade + ' 档与 NOVA ' + nova + ' 级，这款食物属于「' + verdict + '」。'

  return {
    grade,
    nova,
    novaLabel,
    novaLine,
    verdict,
    score,
    qclass: qclassOf(score),
    why,
    rows,
    total,
    proteinLine,
    additiveLine,
    summary,
    advice: adviceFor(verdict, d.foodType || '', drink)
  }
}

module.exports = { build, qclassOf }
