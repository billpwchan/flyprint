import type { Aircraft } from "../../data";

// A type as an export or a document writes it ("Boeing 777-300ER", "77W",
// "空客A330-300", "A21N") to the model name, ICAO designator and body the
// flight page uses. The order matters: a variant stands before its family. A
// type not listed keeps the name it was written under, and a bare "Boeing
// 737" stays that, since saying which one would be a guess.

type Type = [pattern: RegExp, model: string, icao: string, body: Aircraft["body"]];
const W = "widebody", N = "narrowbody";
const TYPES: Type[] = [
  [/a ?350.?1000|a35k|351/, "Airbus A350-1000", "A35K", W],
  [/a ?350|a359|359/, "Airbus A350-900", "A359", W],
  [/a ?380|a388|388/, "Airbus A380-800", "A388", W],
  [/a ?330.?900|a339|339/, "Airbus A330-900neo", "A339", W],
  [/a ?330.?200|a332|332/, "Airbus A330-200", "A332", W],
  [/a ?330|a333|333/, "Airbus A330-300", "A333", W],
  [/a ?300|a306|a30b|\bab6\b/, "Airbus A300", "A306", W],
  [/a ?310|a310|\b31[03]\b/, "Airbus A310", "A310", W],
  [/a ?340.?500|a345|345/, "Airbus A340-500", "A345", W],
  [/a ?340.?200|a342|342/, "Airbus A340-200", "A342", W],
  [/a ?340.?600|a346|346/, "Airbus A340-600", "A346", W],
  [/a ?340|a343|343/, "Airbus A340-300", "A343", W],
  [/a ?321.?(neo|lr|xlr)|a21n|32q/, "Airbus A321neo", "A21N", N],
  [/a ?321|321/, "Airbus A321", "A321", N],
  [/a ?320.?neo|a20n|32n/, "Airbus A320neo", "A20N", N],
  [/a ?320|320/, "Airbus A320", "A320", N],
  [/a ?319|319/, "Airbus A319", "A319", N],
  [/a ?318|a318|\b318\b/, "Airbus A318", "A318", N],
  [/a ?220.?300|bcs3|cs300|223/, "Airbus A220-300", "BCS3", N],
  [/a ?220|bcs1|cs100|221/, "Airbus A220-100", "BCS1", N],
  [/777.?300\s*er|77w|b77w/, "Boeing 777-300ER", "B77W", W],
  [/777.?300|b773|773/, "Boeing 777-300", "B773", W],
  [/777.?8|b778/, "Boeing 777-8", "B778", W],
  [/777.?9|b779/, "Boeing 777-9", "B779", W],
  [/777.?(200\s*lr|f)|77l|b77l/, "Boeing 777-200LR", "B77L", W],
  [/777.?2\d\d|b772|772/, "Boeing 777-200", "B772", W],
  [/787.?10|78x|b78x|781/, "Boeing 787-10", "B78X", W],
  [/787.?9|b789|789/, "Boeing 787-9", "B789", W],
  [/787.?8|b788|788/, "Boeing 787-8", "B788", W],
  [/747.?8|b748|74h/, "Boeing 747-8", "B748", W],
  [/747.?sp|b74s|74l/, "Boeing 747SP", "B74S", W],
  [/747.?1\d\d|b741|\b741\b/, "Boeing 747-100", "B741", W],
  [/747.?2\d\d|b742|\b742\b/, "Boeing 747-200", "B742", W],
  [/747.?3\d\d|b743|\b743\b/, "Boeing 747-300", "B743", W],
  [/747.?4\d\d|b744|\b744\b/, "Boeing 747-400", "B744", W],
  [/767.?4\d\d|b764|\b764\b/, "Boeing 767-400ER", "B764", W],
  [/767.?2\d\d|b762|\b762\b/, "Boeing 767-200", "B762", W],
  [/767.?3\d\d|b763|\b763\b/, "Boeing 767-300", "B763", W],
  [/757.?3\d\d|b753|\b753\b/, "Boeing 757-300", "B753", N],
  [/757.?2\d\d|b752|\b752\b/, "Boeing 757-200", "B752", N],
  [/737.?max.?9|b39m|7m9/, "Boeing 737 MAX 9", "B39M", N],
  [/737.?max.?10|b3xm|7mj/, "Boeing 737 MAX 10", "B3XM", N],
  [/737.?max.?7|b37m|7m7/, "Boeing 737 MAX 7", "B37M", N],
  [/737.?(max|8).?(8|200)?.*max|737.?max|b38m|7m8/, "Boeing 737 MAX 8", "B38M", N],
  [/717|b712|\b712\b/, "Boeing 717-200", "B712", N],
  [/727.?1\d\d|b721/, "Boeing 727-100", "B721", N],
  [/727.?2\d\d|b722/, "Boeing 727-200", "B722", N],
  [/737.?1\d\d|b731/, "Boeing 737-100", "B731", N],
  [/737.?2\d\d|b732|\b732\b/, "Boeing 737-200", "B732", N],
  [/737.?4\d\d|b734|\b734\b/, "Boeing 737-400", "B734", N],
  [/737.?5\d\d|b735|\b735\b/, "Boeing 737-500", "B735", N],
  [/737.?6\d\d|b736|\b736\b/, "Boeing 737-600", "B736", N],
  [/737.?9\d\d|b739|\b739\b/, "Boeing 737-900", "B739", N],
  [/737.?8\d\d|b738|\b(738|73h)\b/, "Boeing 737-800", "B738", N],
  [/737.?7\d\d|\bb737\b|\b(73g|73w)\b/, "Boeing 737-700", "B737", N],
  [/737.?3\d\d|b733|\b733\b/, "Boeing 737-300", "B733", N],
  [/c ?919/, "COMAC C919", "C919", N],
  [/arj ?21|c909|aj27/, "COMAC ARJ21", "AJ27", N],
  [/e ?195.?e2|e295|\b295\b/, "Embraer E195-E2", "E295", N],
  [/e ?190.?e2|e290|\b290\b/, "Embraer E190-E2", "E290", N],
  [/e ?170|e170|\be70\b/, "Embraer E170", "E170", N],
  [/e(rj)?.?145|e145|\ber4\b/, "Embraer ERJ145", "E145", N],
  [/e ?195|e195|e95/, "Embraer E195", "E195", N],
  [/e ?190|e190|e90/, "Embraer E190", "E190", N],
  [/e ?175|e175|e75/, "Embraer E175", "E75L", N],
  [/atr ?42|at4[3-6]/, "ATR 42", "AT45", N],
  [/atr ?72|at7[2-6]/, "ATR 72", "AT76", N],
  [/dash ?8.?[1-3]\d\d|dhc?-?8.?[1-3]\d\d|q300|dh8[abc]/, "De Havilland Dash 8", "DH8C", N],
  [/dash ?8|dhc?-?8|q400|dh8d/, "De Havilland Dash 8-400", "DH8D", N],
  [/crj.?(100|200)|crj[12]\b/, "Bombardier CRJ200", "CRJ2", N],
  [/crj.?70\d|crj7/, "Bombardier CRJ700", "CRJ7", N],
  [/crj.?1000|crjx/, "Bombardier CRJ1000", "CRJX", N],
  [/md.?11|\bm11\b/, "McDonnell Douglas MD-11", "MD11", W],
  [/dc.?10|\bd10\b/, "McDonnell Douglas DC-10", "DC10", W],
  [/md.?9\d|\bm90\b/, "McDonnell Douglas MD-90", "MD90", N],
  [/md.?8\d|\bm8[0-8]\b/, "McDonnell Douglas MD-80", "MD80", N],
  [/dc.?9/, "McDonnell Douglas DC-9", "DC9", N],
  [/l.?1011|tristar/, "Lockheed L-1011 TriStar", "L101", W],
  [/concorde|\bconc\b/, "Concorde", "CONC", N],
  [/superjet|ssj|su95/, "Sukhoi Superjet 100", "SU95", N],
  [/crj ?900|crj9/, "Bombardier CRJ900", "CRJ9", N],
];

const FAMILY = /(?:^|[^a-z0-9])(a ?3[0-9]0|a ?220|7[0-8]7)(?:[^0-9]|$)/;
const WIDE = /a ?3[03458]0|7[4678]7/;

export function aircraftFor(text: string, registration = "", operated = true): Aircraft | undefined {
  const written = text.replace(/\s+/g, " ").trim().slice(0, 40);
  const value = written.toLowerCase().replace(/boeing|airbus|空客|空中客车|波音|商飞|comac|embraer|巴航工业/g, (word) => /波音|boeing/.test(word) ? " " : " a").replace(/\s+/g, " ").replace(/\ba a(?=\d)/, "a").trim();
  if (!value) return undefined;
  const tail = registration.trim().toUpperCase();
  const details = { source: operated ? "operated" as const : "scheduled" as const, ...(/^(?:[A-Z0-9]{1,2}-?|[A-Z0-9]{3}-)[A-Z0-9]{2,5}$/.test(tail) ? { registration: tail } : {}) };
  for (const [pattern, model, icao, body] of TYPES) if (pattern.test(value)) return { model, icao, body, ...details };
  const family = value.match(FAMILY)?.[1].replace(" ", "");
  if (family) return { model: family.startsWith("a") ? `Airbus ${family.toUpperCase()}` : `Boeing ${family}`, icao: family.toUpperCase(), body: WIDE.test(family) ? W : N, ...details };
  // Kept as written, and told apart from other types by that name.
  if (!/[a-z]{2}|\p{Script=Han}/u.test(value)) return undefined;
  return { model: written, icao: written.toUpperCase().replace(/\s+/g, " ").slice(0, 24), body: N, ...details };
}
