// Builds Chinese names for every airport in the gazetteer: the city it serves
// and the airport itself, in simplified and traditional script.
//
//   node scripts/build-places.mjs            build from the cache in work/places
//   node scripts/build-places.mjs --fetch    refresh the cache first (network)
//
// Source: Wikidata labels of each airport (P238, its IATA code) and of the
// place it serves (P931). Hand-checked names in names.json, if any, win at
// run time (gazetteer.ts).
// Output, committed: app/lib/server/places.json { IATA: [cityHans, cityHant, nameHans, nameHant] }
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import * as OpenCC from "opencc-js";

const root = resolve(import.meta.dirname, "..");
const cache = join(root, "work/places");
const LANGS = `"en","zh-hans","zh-cn","zh-hant","zh-hk","zh-tw","zh"`;
const QUERIES = {
  airports: `SELECT ?item ?iata ?city ?closed ?label WHERE {
    ?item wdt:P238 ?iata .
    OPTIONAL { ?item wdt:P3999 ?closed }
    OPTIONAL { ?item wdt:P931 ?city }
    OPTIONAL { ?item rdfs:label ?label FILTER(LANG(?label) IN (${LANGS})) }
  }`,
  cities: `SELECT ?city ?label WHERE {
    ?item wdt:P238 ?iata ; wdt:P931 ?city .
    ?city rdfs:label ?label FILTER(LANG(?label) IN (${LANGS}))
  }`,
};

const toHans = OpenCC.Converter({ from: "hk", to: "cn" });
// A place name is nearly always a transliteration, where the converter's choice
// for running text is wrong: 里約 is not 裏約, 咸陽 is not 鹹陽.
const PLAIN = { 裏: "里", 裡: "里", 羣: "群", 鬆: "松", 鹹: "咸", 幹: "干", 乾: "干", 闢: "辟", 讚: "贊", 麪: "麵" };
const convert = OpenCC.Converter({ from: "cn", to: "hk" });
const toHant = (text) => convert(text).replace(/[裏裡羣鬆鹹幹乾闢讚麪]/g, (char) => PLAIN[char]);
const twToHk = OpenCC.Converter({ from: "tw", to: "hk" });
const han = (text) => /[㐀-鿿]/.test(text ?? "");

if (process.argv.includes("--fetch") || !existsSync(join(cache, "airports.json"))) {
  await mkdir(cache, { recursive: true });
  for (const [name, query] of Object.entries(QUERIES)) {
    const response = await fetch(`https://query.wikidata.org/sparql?${new URLSearchParams({ query, format: "json" })}`, {
      headers: { accept: "application/sparql-results+json", "user-agent": "flyprint-data-build/1.0" },
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) throw new Error(`Wikidata ${name}: ${response.status}`);
    await writeFile(join(cache, `${name}.json`), Buffer.from(await response.arrayBuffer()));
  }
}

const read = (name) => JSON.parse(readFileSync(join(cache, `${name}.json`))).results.bindings;
const gazetteer = JSON.parse(readFileSync(join(root, "app/lib/server/airports.json")));

const labels = new Map();
for (const row of read("cities")) {
  const city = labels.get(row.city.value) ?? {};
  city[row.label["xml:lang"]] ??= row.label.value;
  labels.set(row.city.value, city);
}
// Cities by English name, for airports whose own item names a district or a
// metro area rather than the city the gazetteer gives.
const byEnglish = new Map();
const plain = (text) => text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
for (const city of labels.values()) if (city.en && !byEnglish.has(plain(city.en))) byEnglish.set(plain(city.en), city);

const items = new Map();
for (const row of read("airports")) {
  const item = items.get(row.item.value) ?? { iata: row.iata.value.trim().toUpperCase(), labels: {}, cities: new Set(), closed: false };
  if (row.closed) item.closed = true;
  if (row.city) item.cities.add(row.city.value);
  if (row.label) item.labels[row.label["xml:lang"]] ??= row.label.value;
  items.set(row.item.value, item);
}
const byCode = new Map();
for (const item of items.values()) byCode.set(item.iata, [...(byCode.get(item.iata) ?? []), item]);

const words = (text) => new Set((text ?? "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((word) => word.length > 2 && !["airport", "international", "regional", "municipal", "air", "base", "field"].includes(word)));
const likeness = (a, b) => { const x = words(a), y = words(b); let shared = 0; for (const word of x) if (y.has(word)) shared++; return shared / Math.max(1, Math.min(x.size, y.size)); };

// Simplified from any label, traditional from the Hong Kong, then Taiwan
// label in Hong Kong characters, else converted from the simplified one.
function scripts(set, english) {
  const simplified = [set["zh-hans"], set["zh-cn"], set.zh, set["zh-hk"], set["zh-hant"], set["zh-tw"]].find(han);
  if (!simplified) return null;
  const hans = toHans(simplified);
  const traditional = set["zh-hk"] ?? set["zh-hant"] ?? (set["zh-tw"] && twToHk(set["zh-tw"]));
  const hant = han(traditional) ? toHant(traditional) : toHant(hans);
  return [tidyCity(hans, english), tidyCity(hant, english)];
}

// "上海市" reads as "上海"; "胡志明市" keeps its 市, as "Ho Chi Minh City" keeps City.
const WHOLE = new Set(["三藩市", "胡志明市"]);
function tidyCity(name, english = "") {
  let value = name.replace(/\s*\(.*?\)|（.*?）/gu, "").trim();
  if (/^(东京都|東京都)$/u.test(value)) return value.slice(0, 2);
  if (WHOLE.has(value)) return value;
  value = value.replace(/(广域市|廣域市|大都市区|大都市區|大都会区|大都會區|都会区|都會區|大都会|大都會)$/u, "");
  if (/[市府]$/u.test(value) && value.length >= 3 && !/\bcity$/i.test(english)) value = value.slice(0, -1);
  return value;
}

// The place travellers name for these airports, where Wikidata gives a district,
// a neighbouring town or a province.
const CITIES = {
  KEF: ["雷克雅未克", "雷克雅未克"], CEB: ["宿务", "宿霧"], MRU: ["毛里求斯", "毛里裘斯"], USM: ["苏梅岛", "蘇梅島"],
  PMI: ["帕尔马", "帕爾馬"], SEZ: ["塞舌尔", "塞舌爾"], MNL: ["马尼拉", "馬尼拉"], CNX: ["清迈", "清邁"], ZNZ: ["桑给巴尔", "桑給巴爾"],
  DFW: ["达拉斯", "達拉斯"], ORD: ["芝加哥", "芝加哥"], MDW: ["芝加哥", "芝加哥"], NRT: ["东京", "東京"], CTS: ["札幌", "札幌"],
  HKT: ["普吉岛", "布吉"], DPS: ["巴厘岛", "峇里"], LGK: ["兰卡威", "蘭卡威"], BKI: ["亚庇", "亞庇"], PEN: ["槟城", "檳城"],
  REP: ["暹粒", "暹粒"], SAI: ["暹粒", "暹粒"], PQC: ["富国岛", "富國島"], CXR: ["芽庄", "芽莊"], DAD: ["岘港", "峴港"],
  OKA: ["冲绳", "沖繩"], CJU: ["济州岛", "濟州島"], BHY: ["北海", "北海"], SYX: ["三亚", "三亞"], JHG: ["西双版纳", "西雙版納"],
  LJG: ["丽江", "麗江"], DLU: ["大理", "大理"], TFU: ["成都", "成都"], PKX: ["北京", "北京"], MLE: ["马累", "馬累"],
  NAN: ["楠迪", "楠迪"], PPT: ["大溪地", "大溪地"], BOB: ["波拉波拉岛", "波拉波拉島"], TFS: ["特内里费", "特內里費"],
  JTR: ["圣托里尼", "聖托里尼"], JMK: ["米科诺斯", "米科諾斯"], IBZ: ["伊维萨岛", "伊維薩島"], OGG: ["毛伊岛", "茂宜島"],
  KOA: ["科纳", "科納"], EWR: ["纽约", "紐約"], LGA: ["纽约", "紐約"], BWI: ["巴尔的摩", "巴爾的摩"],
  STN: ["伦敦", "倫敦"], LTN: ["伦敦", "倫敦"], LCY: ["伦敦", "倫敦"], BVA: ["巴黎", "巴黎"], CRL: ["布鲁塞尔", "布魯塞爾"],
  YWG: ["温尼伯", "溫尼伯"],
  BSL: ["巴塞尔", "巴塞爾"], MLH: ["巴塞尔", "巴塞爾"],
  // The 1,250 busiest airports were read through on 2026-12-24; these were wrong.
  FRA: ["法兰克福", "法蘭克福"], NBO: ["内罗毕", "內羅畢"], ULN: ["乌兰巴托", "烏蘭巴托"], JIQ: ["黔江", "黔江"], CWJ: ["沧源", "滄源"], DEJ: ["德江", "德江"], DTU: ["五大连池", "五大連池"], JRJ: ["瑞金", "瑞金"], YUM: ["尤马", "尤馬"], AYK: ["阿尔卡雷克", "阿爾卡雷克"], CMB: ["科伦坡", "科倫坡"], SCL: ["圣地亚哥", "聖地亞哥"], FFT: ["弗兰克福", "弗蘭克福"], MAA: ["金奈", "清奈"], COK: ["科钦", "科欽"], NCL: ["纽卡斯尔", "紐卡素"], NTL: ["纽卡斯尔", "紐卡素"],
  DEL: ["新德里", "新德里"], HEH: ["赫霍", "赫霍"], IOM: ["马恩岛", "曼島"], SBW: ["诗巫", "詩巫"], SAL: ["圣萨尔瓦多", "聖薩爾瓦多"], MWX: ["务安", "務安"], KWJ: ["光州", "光州"],
  USN: ["蔚山", "蔚山"], BZZ: ["布赖兹诺顿", "布賴茲諾頓"], PHF: ["纽波特纽斯", "紐波特紐斯"], YMM: ["麦克默里堡", "麥克默里堡"], SWF: ["纽堡", "紐堡"], LOP: ["龙目岛", "龍目島"],
  MPH: ["长滩岛", "長灘島"], TAG: ["薄荷岛", "薄荷島"], GUM: ["关岛", "關島"], ANU: ["安提瓜", "安提瓜"], GCM: ["大开曼岛", "大開曼島"], BDA: ["百慕大", "百慕達"],
  AUA: ["阿鲁巴", "阿魯巴"], TAB: ["多巴哥", "多巴哥"], CFU: ["科孚岛", "科孚島"], SPC: ["拉帕尔马", "拉帕爾馬"], BRC: ["巴里洛切", "巴里洛切"], FAE: ["法罗群岛", "法羅群島"],
  PMV: ["玛格丽塔岛", "瑪格麗塔島"], SZZ: ["什切青", "什切青"], MKK: ["莫洛凯岛", "摩洛凱島"], CZM: ["科苏梅尔", "科蘇梅爾"], DGT: ["杜马格特", "杜馬蓋地"], BXU: ["布图安", "布圖安"],
  VCL: ["朱莱", "朱萊"], CCJ: ["卡利卡特", "卡利卡特"], BQS: ["布拉戈维申斯克", "布拉戈維申斯克"], HLZ: ["汉密尔顿", "咸美頓"], YHM: ["汉密尔顿", "咸美頓"], DVO: ["达沃", "達沃"], UTP: ["芭提雅", "芭堤雅"],
  SID: ["萨尔岛", "薩爾島"], KHV: ["哈巴罗夫斯克", "哈巴羅夫斯克"], BQN: ["阿瓜迪亚", "阿瓜迪亞"], ACK: ["楠塔基特", "楠塔基特"], CGR: ["大坎普", "大坎普"], REN: ["奥伦堡", "奧倫堡"],
  DOV: ["多佛", "多佛"], GJT: ["大章克申", "大章克申"], SBH: ["圣巴泰勒米", "聖巴泰勒米"], IJK: ["伊热夫斯克", "伊熱夫斯克"], YKF: ["基奇纳", "基奇納"], NMA: ["纳曼干", "納曼干"],
  YQU: ["大草原城", "大草原城"], PHE: ["黑德兰港", "黑德蘭港"], KRP: ["卡鲁普", "卡魯普"], RMS: ["拉姆施泰因", "拉姆施泰因"], YHY: ["海里弗", "海里弗"], PRH: ["帕府", "帕府"],
  MCA: ["马森塔", "馬森塔"], STD: ["圣多明各", "聖多明各"], JKR: ["贾纳克布尔", "賈納克布爾"], SVD: ["圣文森特", "聖文森特"], RIM: ["罗德里格斯-德门多萨", "羅德里格斯-德門多薩"],
  AFA: ["圣拉斐尔", "聖拉斐爾"], ATA: ["安塔", "安塔"], BHV: ["巴哈瓦尔布尔", "巴哈瓦爾布爾"], BOR: ["金三角", "金三角"], KCO: ["伊兹米特", "伊茲米特"], KHT: ["霍斯特", "霍斯特"],
  IXL: ["列城", "列城"], MJC: ["曼", "曼"], MRQ: ["马林杜克", "馬林杜克"], PSJ: ["波索", "波索"], SPD: ["赛德普尔", "賽德普爾"], SUP: ["苏民纳", "蘇民納"], VAW: ["瓦尔德", "瓦爾德"],
  LZN: ["南竿", "南竿"], MFK: ["北竿", "北竿"], CVU: ["科尔武", "科爾武"], MJU: ["马穆朱", "馬穆朱"], GBH: ["加尔布雷思湖", "加爾布雷思湖"], VPS: ["沃尔顿堡滩", "沃爾頓堡灘"],
  SOC: ["梭罗", "梭羅"], PZO: ["圭亚那城", "圭亞那城"], LCG: ["拉科鲁尼亚", "拉科魯尼亞"], MCY: ["阳光海岸", "陽光海岸"], GCI: ["根西", "根西"], JER: ["泽西", "澤西"],
  PBI: ["西棕榈滩", "西棕櫚灘"], DJT: ["西棕榈滩", "西棕櫚灘"], TSE: ["阿斯塔纳", "阿斯塔納"], SXF: ["柏林", "柏林"], FBU: ["奥斯陆", "奧斯陸"], EMA: ["诺丁汉", "諾定咸"],
  // Read through by hand: Wikidata names the county, the metropolitan area or a
  // tennis tournament for these, or has no Chinese label at all.
  LAS: ["拉斯维加斯", "拉斯維加斯"], SAN: ["圣迭戈", "聖地牙哥"], PUS: ["釜山", "釜山"], MAN: ["曼彻斯特", "曼徹斯特"], DCA: ["华盛顿", "華盛頓"],
  IAD: ["华盛顿", "華盛頓"], BRU: ["布鲁塞尔", "布魯塞爾"], BKK: ["曼谷", "曼谷"], DMK: ["曼谷", "曼谷"], AUS: ["奥斯汀", "奧斯汀"],
  JAX: ["杰克逊维尔", "傑克遜維爾"], BOJ: ["布尔加斯", "布爾加斯"], VAR: ["瓦尔纳", "瓦爾納"], BDL: ["哈特福德", "哈特福德"], DAL: ["达拉斯", "達拉斯"],
  STL: ["圣路易斯", "聖路易斯"], HOU: ["休斯敦", "侯斯頓"], ABQ: ["阿尔伯克基", "阿爾伯克基"], SAT: ["圣安东尼奥", "聖安東尼奧"], BSB: ["巴西利亚", "巴西利亞"],
  OAK: ["奥克兰", "奧克蘭"], ISL: ["伊斯坦布尔", "伊斯坦堡"], HHN: ["哈恩", "哈恩"], NBE: ["恩菲达", "恩菲達"], TSR: ["蒂米什瓦拉", "蒂米什瓦拉"],
  KCH: ["古晋", "古晉"], NRN: ["魏策", "魏策"], SZB: ["吉隆坡", "吉隆坡"], RDM: ["雷德蒙德", "雷德蒙德"], ACE: ["兰萨罗特岛", "蘭薩羅特島"],
  HVN: ["纽黑文", "紐黑文"], PIA: ["皮奥里亚", "皮奧里亞"], DJE: ["杰尔巴岛", "傑爾巴島"], BEY: ["贝鲁特", "貝魯特"], LKO: ["勒克瑙", "勒克瑙"],
  GOX: ["果阿", "果阿"], GOI: ["果阿", "果阿"], TAE: ["大邱", "大邱"], DSN: ["鄂尔多斯", "鄂爾多斯"], SJJ: ["萨拉热窝", "薩拉熱窩"],
  NLU: ["墨西哥城", "墨西哥城"], NAT: ["纳塔尔", "納塔爾"], YEG: ["埃德蒙顿", "愛民頓"], ISB: ["伊斯兰堡", "伊斯蘭堡"], HLD: ["呼伦贝尔", "呼倫貝爾"],
  SYM: ["普洱", "普洱"], BGW: ["巴格达", "巴格達"], APA: ["丹佛", "丹佛"], HBE: ["亚历山大", "亞歷山大"], ALY: ["亚历山大", "亞歷山大"],
  ZAD: ["扎达尔", "扎達爾"], ZAZ: ["萨拉戈萨", "薩拉戈薩"], ROA: ["罗阿诺克", "羅阿諾克"], PTP: ["皮特尔角城", "皮特爾角城"], PMC: ["蒙特港", "蒙特港"],
  CGB: ["库亚巴", "庫亞巴"], RVI: ["罗斯托夫", "羅斯托夫"], DSA: ["唐卡斯特", "唐卡士打"], SNN: ["香农", "香農"], LWO: ["利沃夫", "利沃夫"],
  ILO: ["怡朗", "怡朗"], QRO: ["克雷塔罗", "克雷塔羅"], TNR: ["塔那那利佛", "塔那那利佛"], KBR: ["哥打巴鲁", "哥打巴魯"], BWN: ["斯里巴加湾市", "斯里巴加灣市"],
  SLL: ["塞拉莱", "塞拉萊"], CNN: ["坎努尔", "坎努爾"], CUU: ["奇瓦瓦", "奇瓦瓦"], TWU: ["斗湖", "斗湖"], ELQ: ["布赖代", "布賴代"],
  IXD: ["普拉亚格拉吉", "普拉亞格拉吉"], MVY: ["马撒葡萄园岛", "馬撒葡萄園島"], BZE: ["伯利兹城", "伯利茲城"], RMU: ["穆尔西亚", "穆爾西亞"], UVF: ["圣卢西亚", "聖盧西亞"],
  ACV: ["尤里卡", "尤里卡"], COV: ["阿达纳", "阿達納"], PDV: ["普罗夫迪夫", "普羅夫迪夫"], LBU: ["纳闽", "納閩"], YSB: ["萨德伯里", "薩德伯里"],
  TKG: ["楠榜", "楠榜"], SDK: ["山打根", "山打根"], EWN: ["新伯尔尼", "新伯恩"], AJR: ["阿尔维斯尧尔", "阿爾維斯堯爾"], PXO: ["圣港岛", "聖港島"],
  SDL: ["松兹瓦尔", "松茲瓦爾"], MMB: ["女满别", "女滿別"], KSD: ["卡尔斯塔德", "卡爾斯塔德"], KEM: ["凯米", "凱米"], EPA: ["布宜诺斯艾利斯", "布宜諾斯艾利斯"],
  ALF: ["阿尔塔", "阿爾塔"], BHB: ["巴港", "巴港"], JSR: ["杰索尔", "傑索爾"], NNT: ["难府", "難府"], RXS: ["罗哈斯", "羅哈斯"],
  RZV: ["里泽", "里澤"], SMA: ["圣玛丽亚岛", "聖瑪麗亞島"], ART: ["沃特敦", "沃特敦"], GAN: ["甘岛", "甘島"], CBO: ["哥打巴托", "哥打巴托"],
  HUN: ["花莲", "花蓮"], KUA: ["关丹", "關丹"], TTT: ["台东", "台東"], KNH: ["金门", "金門"], MZG: ["澎湖", "澎湖"],
  YNY: ["襄阳", "襄陽"], FRS: ["弗洛雷斯", "弗洛雷斯"], SXV: ["塞勒姆", "塞勒姆"], LMN: ["林梦", "林夢"], KJT: ["万隆", "萬隆"],
  MZV: ["姆鲁", "姆魯"], UNN: ["拉廊", "拉廊"], INU: ["瑙鲁", "瑙魯"], BWX: ["外南梦", "外南夢"], NKT: ["舍尔纳克", "舍爾納克"],
  CFN: ["多尼戈尔", "多尼戈爾"], OSC: ["奥斯科达", "奧斯科達"], MVQ: ["莫吉廖夫", "莫吉廖夫"], MKM: ["沐胶", "沐膠"], SZK: ["斯库库扎", "斯庫庫扎"],
  KUV: ["群山", "群山"], NBS: ["长白山", "長白山"], TCZ: ["腾冲", "騰衝"], AAT: ["阿勒泰", "阿勒泰"], JGN: ["嘉峪关", "嘉峪關"],
  JZH: ["九寨沟", "九寨溝"], MXZ: ["梅州", "梅州"], DIG: ["香格里拉", "香格里拉"], YUS: ["玉树", "玉樹"], NGQ: ["阿里", "阿里"],
  OHE: ["漠河", "漠河"], CQW: ["武隆", "武隆"], DCY: ["稻城", "稻城"], LLB: ["荔波", "荔波"], KJH: ["凯里", "凱里"],
  RQA: ["若羌", "若羌"], GZG: ["甘孜", "甘孜"], HBQ: ["祁连", "祁連"], HZH: ["黎平", "黎平"], HDY: ["合艾", "合艾"],
  URT: ["素叻他尼", "素叻他尼"], KKC: ["孔敬", "孔敬"], UBP: ["乌汶", "烏汶"], MES: ["棉兰", "棉蘭"], LBJ: ["拉布安巴焦", "拉布安巴焦"],
  AKY: ["实兑", "實兌"], LSH: ["腊戍", "臘戍"], MAQ: ["湄索", "湄索"], LDU: ["拿笃", "拿篤"], LPT: ["南邦", "南邦"],
  KOP: ["那空帕农", "那空帕農"], SNO: ["沙功那空", "沙功那空"], LOE: ["黎府", "黎府"], KET: ["景栋", "景棟"], HHQ: ["华欣", "華欣"],
  HGN: ["夜丰颂", "夜豐頌"], LXG: ["琅南塔", "琅南塔"], NAW: ["那拉提瓦", "那拉提瓦"], XKH: ["川圹", "川壙"], OSN: ["平泽", "平澤"],
  SSN: ["城南", "城南"], CGY: ["卡加延德奥罗", "卡加延德奧羅"], DNA: ["冲绳", "沖繩"], UEO: ["久米岛", "久米島"], RNJ: ["与论岛", "與論島"],
  KKX: ["喜界岛", "喜界島"], OKE: ["冲永良部岛", "沖永良部島"], TNE: ["种子岛", "種子島"], OIR: ["奥尻岛", "奧尻島"], BIK: ["比亚克", "比亞克"],
  MLM: ["莫雷利亚", "莫雷利亞"], POP: ["普拉塔港", "普拉塔港"], BEN: ["班加西", "班加西"], RKT: ["拉斯海马", "哈伊馬角"], EFL: ["凯法利尼亚岛", "凱法利尼亞島"],
  PLZ: ["伊丽莎白港", "伊利沙伯港"], JSI: ["斯基亚索斯岛", "斯基亞索斯島"], SEN: ["绍森德", "紹森德"], KRS: ["克里斯蒂安桑", "克里斯蒂安桑"], SMI: ["萨摩斯岛", "薩摩斯島"],
  STV: ["苏拉特", "蘇拉特"], IXA: ["阿加尔塔拉", "阿加爾塔拉"], HAU: ["海于格松", "海于格松"], BHO: ["博帕尔", "博帕爾"], SPN: ["塞班岛", "塞班島"],
  ASP: ["艾丽斯斯普林斯", "愛麗斯泉"], NOS: ["贝岛", "貝島"], BNK: ["巴利纳", "巴利納"], DOL: ["多维尔", "多維爾"], NQY: ["纽基", "紐基"],
  JYV: ["于韦斯屈莱", "于韋斯屈萊"], PLQ: ["帕兰加", "帕蘭加"], RNN: ["博恩霍尔姆岛", "博恩霍爾姆島"], LSI: ["设得兰群岛", "昔德蘭群島"], BON: ["博奈尔岛", "博奈爾島"],
};
// Chinese airports whose city Wikidata leaves out, or gives as a county's or
// prefecture's full official name.
const CHINA = {
  ACF: "阿拉尔", AHJ: "红原", APJ: "普兰", BFY: "蚌埠", BZJ: "亳州", CDE: "承德", CWJ: "沧源", CYI: "嘉义", DDR: "定日", DEJ: "德江",
  DHH: "巴里坤", DTU: "五大连池", DXJ: "湘西", EHU: "鄂州", FYN: "富蕴", GMQ: "果洛", GXH: "夏河", HJB: "和静", HPG: "神农架", HQL: "塔什库尔干",
  HUO: "霍林郭勒", IQM: "且末", JBK: "奇台", JGD: "加格达奇", JMJ: "澜沧", JRJ: "瑞金", JSJ: "建三江", KGT: "康定", KJI: "布尔津", LGZ: "山南",
  LIJ: "丽水", LSG: "乐山", LUM: "芒市", NLH: "宁蒗", NLT: "新源", QSZ: "莎车", SHF: "石河子", SZH: "朔州", WGN: "武冈", WSK: "巫山", WXN: "万州",
  YTW: "于田", ZFL: "昭苏", ZZH: "枣庄",
};
for (const [code, city] of Object.entries(CHINA)) CITIES[code] ??= [city, toHant(city)];
Object.assign(CITIES, { ROR: ["帕劳", "帛琉"], CCS: ["加拉加斯", "加拉加斯"], GSP: ["格林维尔", "格林維爾"], PGV: ["格林维尔", "格林維爾"], LGP: ["黎牙实比", "黎牙實比"] });
// Too new, or too plain, for a label there.
// Egypt's new capital has an airport labelled just 首都, which is Beijing's name.
const AIRPORTS = { ZZH: ["枣庄翼云机场", "棗莊翼雲機場"], CCE: ["开罗新首都机场", "開羅新首都機場"], HND: ["东京羽田机场", "東京羽田機場"],
  BSL: ["巴塞尔-米卢斯机场", "巴塞爾-米盧斯機場"], MLH: ["巴塞尔-米卢斯机场", "巴塞爾-米盧斯機場"], HBE: ["博尔格阿拉伯机场", "博爾格阿拉伯機場"], ISL: ["阿塔图尔克机场", "阿塔圖爾克機場"],
  PBI: ["棕榈滩国际机场", "棕櫚灘國際機場"], DJT: ["西棕榈滩机场", "西棕櫚灘機場"], TSE: ["阿斯塔纳机场", "阿斯塔納機場"], MXP: ["马尔彭萨机场", "馬爾彭薩機場"],
  DAL: ["爱田机场", "愛田機場"], AGP: ["马拉加机场", "馬拉加機場"], PIT: ["匹兹堡国际机场", "匹茲堡國際機場"], MJI: ["米提加国际机场", "米提加國際機場"],
};

const out = {};
let named = 0, cityOnly = 0;
for (const [code, row] of Object.entries(gazetteer)) {
  const [, , , , city, name] = row;
  const candidates = (byCode.get(code) ?? []).filter((item) => !item.closed);
  if (!candidates.length && !AIRPORTS[code] && !CITIES[code]) continue;
  if (!candidates.length) candidates.push({ labels: {}, cities: new Set() });
  const item = candidates.sort((a, b) => likeness(b.labels.en, name) - likeness(a.labels.en, name) || b.cities.size - a.cities.size)[0];
  const served = [...item.cities].map((id) => labels.get(id)).filter(Boolean);
  const cityLabels = served.find((set) => set.en && city && likeness(set.en, city) > 0.5) ?? (city && byEnglish.get(plain(city))) ?? served[0];
  const cityNames = CITIES[code] ?? (cityLabels ? scripts(cityLabels, cityLabels.en ?? city) : null);
  const airportNames = AIRPORTS[code] ?? scripts(item.labels, "");
  if (!cityNames && !airportNames) continue;
  out[code] = [cityNames?.[0] ?? "", cityNames?.[1] ?? "", airportNames?.[0] ?? "", airportNames?.[1] ?? ""];
  if (cityNames) named++; else cityOnly++;
}
await writeFile(join(root, "app/lib/server/places.json"), `${JSON.stringify(out)}\n`);
console.log(`${Object.keys(out).length} airports: ${named} with city names, ${cityOnly} with airport names only`);
