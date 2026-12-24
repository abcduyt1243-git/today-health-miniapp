const lib = require("./foods-data");
const want = ["巨无霸","汉堡包","麦辣鸡腿汉堡","板烧鸡腿堡","麦香鸡","麦香鱼","吉士汉堡包","双层吉士汉堡","不素之霸双层牛堡","双层深海鳕鱼堡","培根安格斯厚牛堡","芝士安格斯厚牛堡","麦辣鸡翅","薄皮焦香V翅","麦乐鸡 (5块)","那么大鸡排（椒盐风味）","薯条（小）","薯条（中）","薯条（大）","脆脆薯条","玉米杯（大）","圆筒冰淇淋","奥利奥麦旋风","香芋派","菠萝派","猪柳蛋麦满分","脆薯饼","脆香油条","德式图林根香肠","皮蛋鸡肉粥","麦麦脆汁鸡（琵琶腿）"];
const rows = [];
for (const n of want) {
  const f = lib.find((x) => x[0] === n);
  if (!f) { rows.push([n, "NA"]); continue; }
  const g = f[7][0][1];
  rows.push([n, g, Math.round(f[1] * g / 100), (f[2] * g / 100).toFixed(1), (f[3] * g / 100).toFixed(1), (f[4] * g / 100).toFixed(1), Math.round((f[8] || 0) * g / 100)].join(" | "));
}
console.log(rows.join("\n"));
