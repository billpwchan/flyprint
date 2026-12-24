import type { FlightRecord } from "./records";
import { airportName, carrierName, cityName, type Locale } from "../i18n";
import { accountUi } from "../copy-account";
import { shiftDay } from "./import/dates";

// The log as a spreadsheet, oldest first, a row to a flight. The headings are
// ones the importer knows, and the last column says which flight a row is, so
// many can be corrected in the file and brought back.
const HEADINGS = {
  "zh-Hans": ["日期", "航班号", "航空公司", "出发", "出发城市", "出发机场名", "到达", "到达城市", "到达机场名", "起飞", "降落", "降落日期", "时长", "公里", "座位", "舱位", "机型", "注册号", "备注", "航迹编号"],
  "zh-Hant": ["日期", "航班編號", "航空公司", "出發", "出發城市", "出發機場名", "到達", "到達城市", "到達機場名", "起飛", "降落", "降落日期", "時長", "公里", "座位", "艙位", "機型", "註冊號", "備註", "航跡編號"],
  en: ["Date", "Flight", "Airline", "From", "From city", "From airport", "To", "To city", "To airport", "Departs", "Arrives", "Arrival date", "Flight time", "Distance km", "Seat", "Cabin", "Aircraft", "Registration", "Notes", "Flyprint ID"],
} satisfies Record<Locale, string[]>;

// A cell that starts like a formula is text to whoever opens the file.
const cell = (value: string | number) => {
  const text = typeof value === "string" && /^'?[=+\-@\t]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export function tableOf(flights: FlightRecord[], locale: Locale) {
  const cabins = accountUi[locale].flight.cabins as Record<string, string>;
  const rows = flights.map((flight) => {
    const end = (code: string) => [code, cityName(code, locale), airportName(code, locale, "")];
    const minutes = flight.depart && flight.arrive && flight.timeSource !== "estimated" ? flight.durationMinutes : 0;
    return [
      flight.date, flight.flight, flight.airline ? carrierName(flight.airline, locale) : "", ...end(flight.origin), ...end(flight.destination),
      flight.depart, flight.arrive, flight.arrive ? shiftDay(flight.date, flight.arrivalDayOffset) : "",
      minutes ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}` : "", Math.round(flight.km),
      flight.seat ?? "", flight.cabin ? cabins[flight.cabin] ?? flight.cabin : "", flight.aircraft?.model ?? "", flight.aircraft?.registration ?? "", flight.note ?? "", flight.id,
    ];
  });
  // The mark at the start tells Excel the text is UTF-8.
  return `\uFEFF${[HEADINGS[locale], ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
