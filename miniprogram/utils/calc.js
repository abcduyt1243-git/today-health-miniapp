// 目标推算：BMR -> TDEE -> 每日热量区间 + 三大营养素下限
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

function ageOf(birthYear) {
  const y = Number(birthYear) || 1995
  return clamp(new Date().getFullYear() - y, 14, 90)
}

function calcGoals(p, weight, tdeeOverride) {
  const w = Number(weight) || Number(p.weight) || 60
  const h = Number(p.height) || 165
  const age = ageOf(p.birthYear)
  const male = p.sex === 'male'

  const bmrAuto = Math.round(
    male ? 10 * w + 6.25 * h - 5 * age + 5 : 10 * w + 6.25 * h - 5 * age - 161
  )
  const bmr =
    p.bmrMode === 'manual' && Number(p.bmrManual) > 0
      ? Math.round(Number(p.bmrManual))
      : bmrAuto

  const act = Number(p.activity) || 1.375
  const tdee = Math.round(tdeeOverride || bmr * act)
  const rate = Number(p.rate || 0.5)
  const cut = p.goalType !== 'maintain'
  const deficit = cut ? rate * 1100 : 0

  let upper
  let lower
  if (cut) {
    upper = tdee - 200
    lower = tdee - deficit
  } else {
    upper = tdee + 100
    lower = tdee - 100
  }

  const absFloor = male ? 1500 : 1200
  lower = Math.max(lower, absFloor, Math.round(bmr * 0.9))
  upper = Math.max(upper, lower + 80)

  const proteinLow = Math.round(w * (cut ? 1.6 : 1.2))
  const proteinHigh = Math.round(w * (cut ? 2.2 : 1.6))
  const fatLow = Math.max(Math.round(w * 0.6), Math.round((lower * 0.2) / 9))
  const fatTarget = Math.round((lower * 0.27) / 9)
  const carbLow = Math.max(100, Math.round((lower - proteinHigh * 4 - fatTarget * 9) / 4))
  const carbHigh = Math.max(
    carbLow + 20,
    Math.round((upper - proteinLow * 4 - fatLow * 9) / 4)
  )

  return {
    bmrAuto,
    bmr,
    tdee,
    act,
    rate,
    deficit: Math.round(deficit),
    lower: Math.round(lower),
    upper: Math.round(upper),
    proteinLow,
    proteinHigh,
    fatLow,
    fatTarget,
    carbLow,
    carbHigh,
    water: Math.round((w * 35) / 50) * 50,
    fiber: Math.round(w * 0.4),
    bmi: +(w / Math.pow(h / 100, 2)).toFixed(1)
  }
}

// 消耗来源解析：有实测活动能量时用「静息 + 活动」，否则回落到系数法估算
// active: [{ date, kcal }]，goals: calcGoals 的结果
function resolveBurn(user, goals, active, today) {
  // 静息以 goals.bmr 为准（它已经按 bmrMode 决定用手表值还是公式值），
  // 避免「切换成公式后仍残留旧的手表值」导致首页与目标页不一致
  const resting = Math.round(Number(goals.bmr) || Number(user.bmrManual) || 0)
  const list = (active || []).filter((x) => x && Number(x.kcal) > 0)
  const sum = list.reduce((a, b) => a + (Number(b.kcal) || 0), 0)
  const avgActive = list.length ? Math.round(sum / list.length) : 0
  const measured = list.length >= 3 && avgActive > 0
  const raw = measured ? resting + avgActive : Math.round(goals.tdee)
  // 滞回：与系数法结果差小于 50 kcal 时不改，避免区间天天跳
  const tdee = measured && Math.abs(raw - goals.tdee) < 50 ? Math.round(goals.tdee) : raw
  const row = (active || []).filter((x) => x && x.date === today)[0]
  const activeToday = row ? Math.round(Number(row.kcal) || 0) : null
  return {
    resting: resting,
    activeToday: activeToday,
    avgActive: avgActive,
    days: list.length,
    measured: measured,
    tdee: tdee,
    coefficient: Math.round(goals.tdee)
  }
}

module.exports = { calcGoals, clamp, resolveBurn }

