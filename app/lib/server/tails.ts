// A registration as painted on the aircraft. Data services drop the hyphen
// (B32CE, GZBKO, 9VSKV); it stands after the nationality mark, which is one,
// two or, rarely, three characters. The United States, Japan, Korea and
// Uzbekistan write none.
const NONE = /^(N\d|JA|HL|UK\d)/;
const LONG = ["A9C", "A4O"];
const PAIRS = new Set(("2A 2R 3A 3B 3C 3D 3X 4K 4L 4O 4R 4W 4X 5A 5B 5H 5N 5R 5T 5U 5V 5W 5X 5Y 6O 6V 6Y 7O 7P 7Q 7T 8P 8Q 8R 9A 9G 9H 9J 9K 9L 9M 9N 9Q 9S 9U 9V 9X 9Y " +
  "A2 A3 A5 A6 A7 A8 AP C2 C3 C5 C6 C9 CC CN CP CS CU CX D2 D4 D6 DQ E3 E5 E7 EC EI EK EP ER ES ET EW EX EY EZ HA HB HC HH HI HK HP HR HS HV HZ J2 J3 J5 J6 J7 J8 JU JY " +
  "LN LV LX LY LZ OB OD OE OH OK OM OO OY P2 P4 PH PJ PK PP PR PS PT PZ RA RP S2 S5 S7 S9 SE SP ST SU SX T3 T7 T8 T9 TC TF TG TI TJ TL TN TR TS TT TU TY TZ UN UP UR " +
  "V2 V3 V4 V5 V6 V7 V8 VH VN VP VQ VT XA XB XC XT XU XY YA YI YJ YK YL YR YS YU YV Z3 ZA ZK ZP ZS ZT ZU").split(" "));

export function tailOf(written: string) {
  const tail = written.toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z0-9]{4,8}$/.test(tail) || NONE.test(tail)) return /^[A-Z0-9-]{4,9}$/.test(tail) ? tail : "";
  // Two characters where they are a country's mark; what is left are the one-letter marks (B, C, D, F, G, I, M, P, Z).
  const mark = LONG.find((code) => tail.startsWith(code)) ?? (PAIRS.has(tail.slice(0, 2)) ? tail.slice(0, 2) : tail[0]);
  return `${mark}-${tail.slice(mark.length)}`;
}
