const CABINS: [RegExp, string][] = [
  [/first|头等|頭等|^f$|^3$/i, "first"],
  [/business|商务|商務|公务|公務|^c$|^j$|^2$/i, "business"],
  [/premium|(?:超级|超級|豪华|豪華|高端|特选|特選|优选|優選|尊享|尊尚)\s*(?:经济|經濟)|超经|超經|^w$|^p$|^4$/i, "premium"],
  [/econ|经济|經濟|\bcoach\b|^y$|^1$/i, "economy"],
];
// "premium economy" and 超级经济舱 name economy too, so premium is asked first;
// 商务经济 does not exist.
export const cabinOf = (value: string) => CABINS.find(([pattern]) => pattern.test(value.trim()))?.[1] ?? "";
