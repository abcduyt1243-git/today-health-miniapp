function pad(n) {
  return n < 10 ? '0' + n : '' + n
}

function dstr(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

function today() {
  return dstr(new Date())
}

function addDays(str, n) {
  const p = str.split('-').map(Number)
  const d = new Date(p[0], p[1] - 1, p[2] + n)
  return dstr(d)
}

const WD = ['日', '一', '二', '三', '四', '五', '六']

function dateLabel(str) {
  const p = str.split('-').map(Number)
  const d = new Date(p[0], p[1] - 1, p[2])
  return p[1] + '月' + p[2] + '日 周' + WD[d.getDay()]
}

function shortLabel(str) {
  const p = str.split('-').map(Number)
  return p[1] + '/' + p[2]
}

function weekday(str) {
  const p = str.split('-').map(Number)
  return WD[new Date(p[0], p[1] - 1, p[2]).getDay()]
}

function nowTime() {
  const d = new Date()
  return pad(d.getHours()) + ':' + pad(d.getMinutes())
}

function lastDays(n) {
  const out = []
  const t = today()
  for (let i = n - 1; i >= 0; i--) out.push(addDays(t, -i))
  return out
}

module.exports = {
  pad,
  dstr,
  today,
  addDays,
  dateLabel,
  shortLabel,
  weekday,
  nowTime,
  lastDays,
  WD
}
