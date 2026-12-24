const CABINS: [RegExp, string][] = [
  [/first|头等|頭等|^f$|^3$/i, "first"],
  [/business|商务|商務|公务|公務|^c$|^j$|^2$/i, "business"],
  [/premium|超级经济|超級經濟|高端经济|豪華經濟|^w$|^p$|^4$/i, "premium"],
  [/econ|经济|經濟|^y$|^1$/i, "economy"],
];
// "premium economy" and 超级经济舱 name economy too, so premium is asked first;
// 商务经济 does not exist.
export const cabinOf = (value: string) => CABINS.find(([pattern]) => pattern.test(value.trim()))?.[1] ?? "";
