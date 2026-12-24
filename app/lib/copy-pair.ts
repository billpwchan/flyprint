import { closedUp } from "./copy";
import type { Locale } from "./i18n";

// Words for what two people's flights say about them. Being in one city is
// what the record shows; meeting there is not, so nothing here says they met.
type PairStory = {
  play: string;
  stop: string;
  band: string;
  you: string;
  both: (name: string) => string;
  apart: (km: string) => string;
  bothIn: (city: string) => string;
  eachIn: (mine: string, name: string, theirs: string) => string;
  unknown: string;
  days: string;
  crossed: (name: string, count: string) => string;
  crossedLead: (name: string) => string;
  never: (name: string) => string;
  neverLead: string;
  // Not on one flight, though a visit missed the other by days, or they shared a city without it being a story.
  notYet: (name: string) => string;
  missedLead: string;
  metLead: string;
  before: string;
  beforeNone: string;
  beforeMissed: string;
  after: string;
  afterNone: string;
  airport: (city: string) => string;
  airportGap: (date: string, minutes: number | null) => string;
  same: (city: string, days: string) => string;
  miss: (city: string, days: number) => string;
  missDetail: (you: boolean, name: string, left: string, came: string) => string;
  visit: (mine: boolean, name: string, city: string, times: number) => string;
  visitDetail: (date: string, times: number) => string;
  neighbours: (city: string) => string;
  first: string;
  came: (days: string, mine: boolean, name: string, city: string) => string;
  home: (days: string, mine: boolean, name: string, city: string) => string;
  met: (days: string, city: string) => string;
  farthest: (km: string) => string;
  open: string;
  openLead: (name: string) => string;
  openAction: string;
  openWaiting: (name: string) => string;
  passing: (name: string, days: number) => string;
  // The page an invitation starts from, and the link itself.
  index: { title: string; lead: string; share: string; shareOn: string; shareOff: string; make: string; making: string; send: string; copied: string; shown: string; again: string; sample: string; needAccount: string; people: string; menu: string; answered: (name: string, together: number, n: string) => string; answeredOpen: string };
  // The page the link opens.
  join: {
    title: (name: string) => string; lead: string; put: string; ready: (name: string, count: string) => string; call: (name: string) => string;
    terms: (name: string) => string; all: string; together: string; importLead: (name: string) => string; back: (name: string) => string; name: string;
  };
};

const hans: PairStory = {
  play: "从头看一遍", stop: "停下", band: "两个人之间的距离", you: "你", both: (name) => `你和 ${name}`,
  apart: (km) => `相隔 ${km} 公里`, bothIn: (city) => `都在 ${city}`, eachIn: (mine, name, theirs) => `你在 ${mine}，${name} 在 ${theirs}`, unknown: "这一天没有记录",
  days: "天在同一个地方",
  crossed: (name, count) => `和 ${name} 有过 ${count} 次交会`, crossedLead: () => "还没有一起飞过，但你们的航线在这些时候碰到过。",
  never: (name) => `和 ${name} 还没有交会过`, neverLead: "两个人的航班里，还没有哪天在同一座城市。",
  notYet: (name) => `和 ${name} 还没有一起飞过`, missedLead: "去过同一座城市，只差几天。", metLead: "有过几天在同一座城市。拖动上面的两条线，看看是哪几天。",
  before: "第一次一起飞之前", beforeNone: "交会过的时候", beforeMissed: "差一点遇上", after: "从第一次一起飞开始", afterNone: "你们之间",
  airport: (city) => `同一天都在 ${city} 机场`,
  airportGap: (date, minutes) => minutes === null ? date : `${date} · 前后差 ${minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ""}`}`,
  same: (city, days) => `同时在 ${city}，${days} 天`,
  miss: (city, days) => days ? `在 ${city} 差了 ${days} 天` : `在 ${city} 前后脚`,
  missDetail: (you, name, left, came) => you ? `你 ${left} 离开，${name} ${came} 到` : `${name} ${left} 离开，你 ${came} 到`,
  visit: (mine, name, city, times) => mine ? `你去过 ${times > 1 ? `${times} 次 ` : ""}${city}，那时 ${name} 住在那里` : `${name} 来过 ${times > 1 ? `${times} 次 ` : ""}${city}，那时你住在那里`,
  visitDetail: (date, times) => times > 1 ? `第一次是 ${date}` : date,
  neighbours: (city) => `那时都住在 ${city}`,
  first: "第一次一起飞",
  came: (days, mine, name, city) => `分开 ${days} 天，${mine ? "你" : `${name} `}飞到了 ${city}`,
  home: (days, mine, name, city) => `分开 ${days} 天，${mine ? "你" : `${name} `}回到了 ${city}`,
  met: (days, city) => `分开 ${days} 天，都到了 ${city}`,
  farthest: (km) => `相隔最远的时候，${km} 公里`,
  open: "看看你们之间的距离", openLead: (name) => `两个人都放上全部航线，就能看到每一天各在哪里、什么时候差一点遇见。${name} 会看到你的日期、时刻、航线和航班号，包括还没飞的，也看得出你住在哪里；看不到座位、舱位、机型和备注。`,
  openAction: "放上我的全部航线", openWaiting: (name) => `你已经放上了，在等 ${name} 也放上。`,
  passing: (name, days) => `${name} 还没有注册，这一页会在 ${days} 天后和 TA 的航班一起删除。注册后就一直在。`,
  index: {
    title: "两个人的飞行史", lead: "邀请一个人，把两份航班放在一起：第一次一起飞之前擦肩过几次，分开过多久，谁飞去见谁。",
    share: "让 TA 看到我的全部航线", shareOn: "打开链接的人能看到你的日期、时刻、航线和航班号，包括还没飞的，也看得出你住在哪里；看不到座位、舱位、机型和备注。对方也放上全部航线，才能看到上面这些。",
    shareOff: "只显示两个人都记了的航班。", make: "复制邀请链接", making: "正在生成…", send: "发给 TA", copied: "链接已复制，发给 TA 就好。7 天内有效，用一次就失效；对方不用注册。",
    shown: "把这个链接发给 TA。7 天内有效，用一次就失效；对方不用注册。", again: "再复制一个新的", sample: "看示例", needAccount: "注册以后才能邀请别人。", people: "已经在一起看的", menu: "和另一个人一起看",
    answered: (name, together, n) => `${name} 接受了邀请${together ? `，你们一起飞过 ${n} 次` : ""}`, answeredOpen: "去看看",
  },
  join: {
    title: (name) => `${name} 想和你看两个人的飞行史`, lead: "把你的航班放进来，就能看到你们哪天在同一座城市、哪次只差几天，还有第一次一起飞。不用注册。",
    put: "放进我的航班", ready: (name, count) => `你的 ${count} 班航班已经放好了，可以和 ${name} 的放在一起看。`, call: (name) => `${name} 怎么称呼你`,
    terms: (name) => `看全部航线时，${name} 能看到你的日期、时刻、航线和航班号，包括还没飞的，也看得出你住在哪里；看不到座位、舱位、机型和备注。随时可以改，也可以解除。`,
    all: "互相看全部航线", together: "只看一起飞的", importLead: (name) => `放进来以后，就能和 ${name} 的放在一起看。`, back: (name) => `去和 ${name} 一起看`, name: "先写一个称呼",
  },
};

const hant: PairStory = {
  play: "從頭看一遍", stop: "停下", band: "兩個人之間的距離", you: "你", both: (name) => `你和 ${name}`,
  apart: (km) => `相隔 ${km} 公里`, bothIn: (city) => `都在 ${city}`, eachIn: (mine, name, theirs) => `你在 ${mine}，${name} 在 ${theirs}`, unknown: "這一天沒有記錄",
  days: "天在同一個地方",
  crossed: (name, count) => `和 ${name} 有過 ${count} 次交會`, crossedLead: () => "還沒有一起飛過，但你們的航線在這些時候碰到過。",
  never: (name) => `和 ${name} 還沒有交會過`, neverLead: "兩個人的航班裡，還沒有哪天在同一座城市。",
  notYet: (name) => `和 ${name} 還沒有一起飛過`, missedLead: "去過同一座城市，只差幾天。", metLead: "有過幾天在同一座城市。拖動上面的兩條線，看看是哪幾天。",
  before: "第一次一起飛之前", beforeNone: "交會過的時候", beforeMissed: "差一點遇上", after: "從第一次一起飛開始", afterNone: "你們之間",
  airport: (city) => `同一天都在 ${city} 機場`,
  airportGap: (date, minutes) => minutes === null ? date : `${date} · 前後差 ${minutes < 60 ? `${minutes} 分鐘` : `${Math.floor(minutes / 60)} 小時${minutes % 60 ? ` ${minutes % 60} 分鐘` : ""}`}`,
  same: (city, days) => `同時在 ${city}，${days} 天`,
  miss: (city, days) => days ? `在 ${city} 差了 ${days} 天` : `在 ${city} 前後腳`,
  missDetail: (you, name, left, came) => you ? `你 ${left} 離開，${name} ${came} 到` : `${name} ${left} 離開，你 ${came} 到`,
  visit: (mine, name, city, times) => mine ? `你去過 ${times > 1 ? `${times} 次 ` : ""}${city}，那時 ${name} 住在那裡` : `${name} 來過 ${times > 1 ? `${times} 次 ` : ""}${city}，那時你住在那裡`,
  visitDetail: (date, times) => times > 1 ? `第一次是 ${date}` : date,
  neighbours: (city) => `那時都住在 ${city}`,
  first: "第一次一起飛",
  came: (days, mine, name, city) => `分開 ${days} 天，${mine ? "你" : `${name} `}飛到了 ${city}`,
  home: (days, mine, name, city) => `分開 ${days} 天，${mine ? "你" : `${name} `}回到了 ${city}`,
  met: (days, city) => `分開 ${days} 天，都到了 ${city}`,
  farthest: (km) => `相隔最遠的時候，${km} 公里`,
  open: "看看你們之間的距離", openLead: (name) => `兩個人都放上全部航線，就能看到每一天各在哪裡、什麼時候差一點遇見。${name} 會看到你的日期、時刻、航線和航班編號，包括還沒飛的，也看得出你住在哪裡；看不到座位、艙位、機型和備註。`,
  openAction: "放上我的全部航線", openWaiting: (name) => `你已經放上了，在等 ${name} 也放上。`,
  passing: (name, days) => `${name} 還沒有註冊，這一頁會在 ${days} 天後和 TA 的航班一起刪除。註冊後就一直在。`,
  index: {
    title: "兩個人的飛行史", lead: "邀請一個人，把兩份航班放在一起：第一次一起飛之前擦肩過幾次，分開過多久，誰飛去見誰。",
    share: "讓對方看到我的全部航線", shareOn: "打開連結的人能看到你的日期、時刻、航線和航班編號，包括還沒飛的，也看得出你住在哪裡；看不到座位、艙位、機型和備註。對方也放上全部航線，才能看到上面這些。",
    shareOff: "只顯示兩個人都記了的航班。", make: "複製邀請連結", making: "正在產生…", send: "發給 TA", copied: "連結已複製，發給 TA 就好。7 天內有效，用一次就失效；對方不用註冊。",
    shown: "把這個連結發給對方。7 天內有效，用一次就失效，不用註冊。", again: "再複製一個新的", sample: "看範例", needAccount: "註冊以後才能邀請別人。", people: "已經在一起看的", menu: "和另一個人一起看",
    answered: (name, together, n) => `${name} 接受了邀請${together ? `，你們一起飛過 ${n} 次` : ""}`, answeredOpen: "去看看",
  },
  join: {
    title: (name) => `${name} 想和你看兩個人的飛行史`, lead: "把你的航班放進來，就能看到你們哪天在同一座城市、哪次只差幾天，還有第一次一起飛。不用註冊。",
    put: "放進我的航班", ready: (name, count) => `你的 ${count} 班航班已經放好了，可以和 ${name} 的放在一起看。`, call: (name) => `${name} 怎麼稱呼你`,
    terms: (name) => `看全部航線時，${name} 能看到你的日期、時刻、航線和航班編號，包括還沒飛的，也看得出你住在哪裡；看不到座位、艙位、機型和備註。隨時可以改，也可以解除。`,
    all: "互相看全部航線", together: "只看一起飛的", importLead: (name) => `放進來以後，就能和 ${name} 的放在一起看。`, back: (name) => `去和 ${name} 一起看`, name: "先寫一個稱呼",
  },
};

const dayCount = (days: string) => days === "1" ? "1 day" : `${days} days`;
const en: PairStory = {
  play: "Play from the start", stop: "Stop", band: "The distance between the two of you", you: "You", both: (name) => `You & ${name}`,
  apart: (km) => `${km} km apart`, bothIn: (city) => `Both in ${city}`, eachIn: (mine, name, theirs) => `You in ${mine}, ${name} in ${theirs}`, unknown: "Nothing on record that day",
  days: "days in one place",
  crossed: (name, count) => count === "1" ? `You and ${name} crossed paths once` : `You and ${name} crossed paths ${count} times`, crossedLead: () => "You haven't flown together yet, but these are the times your routes touched.",
  never: (name) => `You and ${name} haven't crossed paths yet`, neverLead: "No day on record has the two of you in the same city.",
  notYet: (name) => `You and ${name} haven't flown together yet`, missedLead: "You went to the same city and missed each other by days.", metLead: "You have been in one city on some days. Drag along the strands above to find them.",
  before: "Before you first flew together", beforeNone: "When your paths crossed", beforeMissed: "Near misses", after: "From your first flight on", afterNone: "Between you",
  airport: (city) => `Both at ${city} airport the same day`,
  airportGap: (date, minutes) => minutes === null ? date : `${date} · ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`} apart`,
  same: (city, days) => `Both in ${city} for ${dayCount(days)}`,
  miss: (city, days) => days ? `Missed each other in ${city} by ${dayCount(String(days))}` : `One left ${city} the day the other arrived`,
  missDetail: (you, name, left, came) => you ? `You left on ${left}, ${name} landed on ${came}` : `${name} left on ${left}, you landed on ${came}`,
  visit: (mine, name, city, times) => mine ? `You were in ${city}${times > 1 ? ` ${times} times` : ""} while ${name} lived there` : `${name} was in ${city}${times > 1 ? ` ${times} times` : ""} while you lived there`,
  visitDetail: (date, times) => times > 1 ? `First on ${date}` : date,
  neighbours: (city) => `Both living in ${city}`,
  first: "Your first flight together",
  came: (days, mine, name, city) => `After ${dayCount(days)} apart, ${mine ? "you" : name} flew to ${city}`,
  home: (days, mine, name, city) => `After ${dayCount(days)} apart, ${mine ? "you" : name} came home to ${city}`,
  met: (days, city) => `After ${dayCount(days)} apart, you both landed in ${city}`,
  farthest: (km) => `The farthest apart you have been: ${km} km`,
  open: "See the distance between you", openLead: (name) => `When you both share every route, this page shows where each of you was on any day and when you nearly met. ${name} will see your dates, times, routes and flight numbers, booked flights included, and can tell where you live; never seats, cabins, aircraft or notes.`,
  openAction: "Share all my routes", openWaiting: (name) => `You have shared yours. Waiting for ${name} to share too.`,
  passing: (name, days) => `${name} hasn't signed up, so this page goes with their flights in ${days === 1 ? "1 day" : `${days} days`}. Signing up keeps it.`,
  index: {
    title: "Two people, one map", lead: "Invite someone and lay your flights side by side: how often you nearly met before you first flew together, how long you were apart, and who flew to whom.",
    share: "Let them see all my routes", shareOn: "Whoever opens the link sees your dates, times, routes and flight numbers, booked flights included, and can tell where you live; never seats, cabins, aircraft or notes. The two of you see all this once they share theirs too.",
    shareOff: "Only the flights you both logged are shown.", make: "Copy an invite link", making: "Making a link…", send: "Send it", copied: "Link copied. Send it to them: it works once, within 7 days, and they don't need an account.",
    shown: "Send them this link: it works once, within 7 days, and they don't need an account.", again: "Copy a new one", sample: "See a sample", needAccount: "Inviting someone takes an account.", people: "Already sharing a page", menu: "Compare with someone",
    answered: (name, together, n) => together ? `${name} accepted: you have flown together ${together === 1 ? "once" : `${n} times`}` : `${name} accepted your invitation`, answeredOpen: "See it",
  },
  join: {
    title: (name) => `${name} wants to compare flights with you`, lead: "Add your flights to see the days you were in the same city, the times you missed each other by a few, and your first flight together. No account needed.",
    put: "Add my flights", ready: (name, count) => `Your ${count === "1" ? "1 flight is" : `${count} flights are`} in, ready to sit beside ${name}'s.`, call: (name) => `What ${name} should call you`,
    terms: (name) => `With all routes shared, ${name} sees your dates, times, routes and flight numbers, booked flights included, and can tell where you live; never seats, cabins, aircraft or notes. You can change this or unlink at any time.`,
    all: "Share all routes both ways", together: "Only flights together", importLead: (name) => `Once they're in, you can see them beside ${name}'s.`, back: (name) => `See it with ${name}`, name: "Enter a name first",
  },
};

const closed = (words: PairStory): PairStory => ({ ...closedUp(words), index: closedUp(words.index), join: closedUp(words.join) });
export const pairUi: Record<Locale, PairStory> = { "zh-Hans": closed(hans), "zh-Hant": closed(hant), en };
