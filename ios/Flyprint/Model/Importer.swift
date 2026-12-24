import Foundation
import Observation
import UIKit
import UniformTypeIdentifiers

// An import as the server reads it: files and text go up, the server reads
// them in the background, and the reader ticks what to save. It runs on while
// the sheet is closed, so reading never holds the person on one screen.

struct DraftFields: Codable, Equatable {
  var date, flight, origin, destination, depart, arrive, seat, cabin: String
  var note: String?
}

struct DraftChange: Decodable, Equatable {
  var field: String
  var from: String
  var to: String
}

struct DraftRow: Decodable, Identifiable, Equatable {
  var key: String
  var include: Bool
  var state: String
  var problems: [String]
  var fields: DraftFields
  var airline: String
  var upcoming: Bool
  var likely: Bool?
  var changes: [DraftChange]?
  // Read from the flight number rather than the source; "old" when it may have flown elsewhere that year.
  var filled: String?
  var candidate: Source?
  var sources: [String]?
  // Routes the number flew, when more than one fits; the airports a city's name could mean.
  var choices: [Leg]?
  var among: Among?
  // The logged flight a likely row resembles, to compare; another row of this import under another number.
  var near: Near?
  var twin: String?
  struct Leg: Decodable, Equatable, Hashable { var origin, destination: String }
  struct Among: Decodable, Equatable { var origin, destination: [String]? }
  struct Near: Decodable, Equatable { var date, flight, origin, destination: String }
  // As the file has it. A day written without its year is "07-03"; "other" is
  // the same day read the other way round, where nothing in the file settles it;
  // "above" is the last day the file gave before a row that has none.
  // same: the logged flight the reader said it is.
  struct Source: Decodable, Equatable { var id, date, other, yearless, yearlessOther, above, same, doubted: String? }
  var yearless: String? { candidate?.yearless }
  var other: String? { candidate?.other ?? candidate?.yearlessOther }
  var id: String { key }
  var canSave: Bool { state != "problem" && !(state == "duplicate" && likely != true) }
}

struct Atlas: Decodable {
  var places: [String: Place]
  var carriers: [String: Names]
  var countries: [String: Names]
}

struct ImportProgress: Decodable, Equatable {
  var stage: String
  var done: Int
  var total: Int
}

// What was read: open is a date in it that could be two days, lines what nobody could read as a flight, ground what went by train or by road.
struct ImportSource: Decodable, Equatable {
  var name: String
  var open: String?
  var lines: [String]?
  var ground: [String]?
}

private struct ImportRecord: Decodable {
  var status: String
  var sources: [ImportSource]?
  var rows: [DraftRow]
  var progress: ImportProgress?
  var error: String?
  var atlas: Atlas?
}

private struct SaveAnswer: Decodable {
  var changed: Bool?
  var rows: [DraftRow]?
  var atlas: Atlas?
  var added: Int?
  var updated: Int?
  var removed: Int?
  var rest: Rest?
}

// What a save could not take in, waiting in an import of its own.
struct Rest: Decodable, Equatable { var id: String; var count: Int }

struct Upload: Identifiable {
  let id = UUID()
  var name: String
  var data: Data
  var type: String
}

@Observable
final class Importer {
  enum Phase: Equatable {
    case idle
    case sending
    case reading(ImportProgress?)
    case review
    case saving
    case saved(added: Int, updated: Int, removed: Int)
    case failed(String)
  }

  private(set) var phase = Phase.idle
  private(set) var rows: [DraftRow] = []
  private(set) var atlas: Atlas?
  private(set) var notice: String?
  private(set) var rest: Rest?
  private(set) var sources: [ImportSource] = []
  // Files whose dates the reader said to read the other way.
  private(set) var turned: Set<String> = []
  // What the reader has put right so far, by row.
  private var fixes: [String: [String: String]] = [:]
  // Rows the reader said are, or are not, the logged flight they resemble.
  private var same: [String: Bool] = [:]
  var uploads: [Upload] = []
  var text = ""

  private var importID: String?
  private var polling: Task<Void, Never>?
  private let api: API
  private let token: () -> String?
  private let saved: () async -> Void

  init(api: API, token: @escaping () -> String?, saved: @escaping () async -> Void) {
    self.api = api
    self.token = token
    self.saved = saved
  }

  var isBusy: Bool {
    switch phase { case .sending, .reading, .review, .saving: true; default: false }
  }

  var chosen: [DraftRow] { rows.filter { $0.include && $0.canSave } }

  // MARK: Input

  func add(photo data: Data) {
    guard let jpeg = Self.jpeg(data) else { return }
    uploads.append(Upload(name: "photo-\(uploads.count + 1).jpg", data: jpeg, type: "image/jpeg"))
  }

  func add(file url: URL) {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    guard let data = try? Data(contentsOf: url) else { return }
    let type = UTType(filenameExtension: url.pathExtension)
    // The reader takes PNG, JPEG, WebP and GIF; other pictures (HEIC) go up as JPEG.
    if let type, type.conforms(to: .image), ![UTType.png, .jpeg, .webP, .gif].contains(type), let jpeg = Self.jpeg(data) {
      uploads.append(Upload(name: url.deletingPathExtension().lastPathComponent + ".jpg", data: jpeg, type: "image/jpeg"))
      return
    }
    uploads.append(Upload(name: url.lastPathComponent, data: data, type: type?.preferredMIMEType ?? "application/octet-stream"))
  }

  // Under the reader's 5 MB a picture; long screenshots keep their full height.
  private static func jpeg(_ data: Data) -> Data? {
    guard var image = UIImage(data: data) else { return nil }
    var quality: CGFloat = 0.85
    while true {
      guard let out = image.jpegData(compressionQuality: quality) else { return nil }
      if out.count < 4_800_000 { return out }
      if quality > 0.6 { quality -= 0.1; continue }
      let size = CGSize(width: image.size.width * 0.8, height: image.size.height * 0.8)
      image = UIGraphicsImageRenderer(size: size, format: { let f = UIGraphicsImageRendererFormat(); f.scale = 1; return f }()).image { _ in
        image.draw(in: CGRect(origin: .zero, size: size))
      }
    }
  }

  // MARK: Reading

  func start() {
    guard !isBusy, let token = token() else { return }
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !uploads.isEmpty || !text.isEmpty else { return }
    phase = .sending
    notice = nil
    let uploads = uploads
    polling = Task {
      do {
        let id = try await api.startImport(token: token, text: text, uploads: uploads)
        importID = id
        phase = .reading(nil)
        await poll(id: id, token: token)
      } catch let failure as API.Failure {
        phase = .failed(failure.code)
      } catch {
        phase = .failed("server")
      }
    }
  }

  // An import still being read, or read and waiting to be checked (started on
  // the web, or before the app was closed), picks up where it is.
  func resume() {
    guard phase == .idle, polling == nil, let token = token() else { return }
    polling = Task {
      defer { polling = nil }
      guard let open = try? await api.imports(token: token).first(where: { $0.status == "reading" || $0.status == "ready" }),
            phase == .idle else { return }
      importID = open.id
      phase = .reading(nil)
      await poll(id: open.id, token: token)
    }
  }

  private func poll(id: String, token: String) async {
    var misses = 0
    while !Task.isCancelled {
      try? await Task.sleep(for: .seconds(1.5))
      guard let data = try? await api.importRecord(token: token, id: id),
            let record = try? JSONDecoder().decode(ImportRecord.self, from: data) else {
        misses += 1
        if misses > 20 { phase = .failed("network"); return }
        continue
      }
      misses = 0
      switch record.status {
      case "reading":
        phase = .reading(record.progress)
      case "ready":
        rows = record.rows
        atlas = record.atlas
        sources = record.sources ?? []
        phase = .review
        return
      default:
        phase = .failed(record.error ?? "server")
        return
      }
    }
  }

  func toggle(_ row: DraftRow) {
    guard row.canSave, let index = rows.firstIndex(where: { $0.key == row.key }) else { return }
    rows[index].include.toggle()
  }

  private var edits: [[String: Any]] {
    rows.map { row in
      var edit: [String: Any] = ["key": row.key, "include": row.include, "fields": fixes[row.key] ?? [:], "seen": row.state]
      if let same = same[row.key] { edit["same"] = same }
      return edit
    }
  }

  // One of the answers offered under a row: the row takes it and joins.
  func choose(_ row: DraftRow, _ fields: [String: String]) {
    for (field, value) in fields { fixes[row.key, default: [:]][field] = value }
    check(taking: [row.key])
  }

  // A row like a logged flight: that flight as the file has it, or another one, or left as logged.
  func compare(_ row: DraftRow, same isSame: Bool, include: Bool) {
    guard let index = rows.firstIndex(where: { $0.key == row.key }) else { return }
    rows[index].include = include
    same[row.key] = isSame
    check(taking: [])
  }

  // The day of a row without a year, read the way the reader said.
  func written(_ row: DraftRow) -> String? {
    guard let turnedDay = row.candidate?.yearlessOther, row.sources?.contains(where: turned.contains) == true else { return row.yearless }
    return turnedDay
  }

  // Of rows answered together, those that waited for it join; one left out by hand stays out.
  private func waiting(_ rows: [DraftRow]) -> Set<String> { Set(rows.filter { $0.state == "problem" }.map(\.key)) }

  // The year of days that came without one; rows left out of it keep asking.
  func give(year: Int, to undated: [DraftRow]) {
    for row in undated { if let day = written(row) { fixes[row.key, default: [:]]["date"] = "\(year)-\(day)" } }
    check(taking: waiting(undated))
  }

  // The day of the row above one that came without, read the way the reader said.
  func above(_ row: DraftRow) -> String? {
    guard let above = row.candidate?.above, !above.isEmpty else { return nil }
    guard row.sources?.contains(where: turned.contains) == true else { return above }
    return rows.first { $0.candidate?.other != nil && $0.candidate?.date == above }?.candidate?.other ?? above
  }

  func sameDay(_ dayless: [DraftRow]) {
    for row in dayless { if let day = above(row) { fixes[row.key, default: [:]]["date"] = day } }
    check(taking: waiting(dayless))
  }

  // A row put right by hand; what is still wrong with it comes back.
  func put(_ key: String, _ fields: [String: String]) async -> String? {
    for (field, value) in fields { fixes[key, default: [:]][field] = value }
    guard await ask(taking: [key]) else { return "server" }
    return rows.first { $0.key == key }?.problems.first
  }

  // Dates that read two ways are settled for the whole file at once. A row of
  // our own spreadsheet waited for the answer and joins with it.
  func read(_ source: String, turned other: Bool) {
    if other { turned.insert(source) } else { turned.remove(source) }
    var own: Set<String> = []
    for row in rows where row.sources?.contains(source) == true {
      guard let read = row.candidate else { continue }
      if let swapped = read.other { fixes[row.key, default: [:]]["date"] = other ? swapped : read.date ?? "" }
      else if read.yearlessOther != nil, !row.fields.date.isEmpty, let day = written(row) { fixes[row.key, default: [:]]["date"] = "\(row.fields.date.prefix(4))-\(day)" }
      else { continue }
      if read.id?.isEmpty == false { own.insert(row.key) }
    }
    check(taking: own)
  }

  // Asks the server what the rows come to now; the ones just answered are taken.
  private func check(taking keys: Set<String>) { Task { if await !ask(taking: keys) { notice = "server" } } }

  private func ask(taking keys: Set<String>) async -> Bool {
    guard phase == .review, let id = importID, let token = token() else { return false }
    // One like a logged flight joins only by the answer to that, whatever else is said of it.
    let taken = keys.subtracting(rows.filter { $0.near != nil }.map(\.key))
    let sent = edits.map { edit in taken.contains(edit["key"] as? String ?? "") ? edit.merging(["include": true]) { $1 } : edit }
    guard let data = try? await api.saveImport(token: token, id: id, edits: sent, action: "check"),
          let answer = try? JSONDecoder().decode(SaveAnswer.self, from: data), let next = answer.rows else { return false }
    rows = next
    notice = nil
    if let atlas = answer.atlas { self.atlas = atlas }
    return true
  }

  // On to what the last save left out.
  func finishRest() {
    guard let rest, let token = token() else { return }
    reset()
    importID = rest.id
    phase = .reading(nil)
    polling = Task { await poll(id: rest.id, token: token) }
  }

  func save() {
    guard phase == .review, let id = importID, let token = token() else { return }
    phase = .saving
    let edits = edits
    Task {
      do {
        let data = try await api.saveImport(token: token, id: id, edits: edits)
        let answer = try JSONDecoder().decode(SaveAnswer.self, from: data)
        if answer.changed == true, let next = answer.rows {
          rows = next
          if let atlas = answer.atlas { self.atlas = atlas }
          notice = "changed"
          phase = .review
          return
        }
        rest = answer.rest
        phase = .saved(added: answer.added ?? 0, updated: answer.updated ?? 0, removed: answer.removed ?? 0)
        uploads = []
        self.text = ""
        await saved()
      } catch let failure as API.Failure {
        notice = failure.code
        phase = .review
      } catch {
        notice = "server"
        phase = .review
      }
    }
  }

  func discard() {
    polling?.cancel()
    if let id = importID, let token = token(), phase == .review || phase == .saving {
      Task { await api.discardImport(token: token, id: id) }
    }
    reset()
  }

  func reset() {
    polling?.cancel()
    polling = nil
    importID = nil
    rows = []
    atlas = nil
    notice = nil
    rest = nil
    fixes = [:]
    same = [:]
    sources = []
    turned = []
    phase = .idle
  }

  // Once its outcome has been seen, a finished or failed import makes way for the next.
  func settle() {
    if case .saved = phase { reset() }
    if case .failed = phase { reset() }
  }
}
