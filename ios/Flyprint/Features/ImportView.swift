import PhotosUI
import SwiftUI

// Bringing flights in: screenshots, itineraries, exports or pasted text go up,
// the server reads them, and the reader ticks what to keep before anything is
// saved. Wording follows the web's import page.
struct ImportView: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var photos: [PhotosPickerItem] = []
  @State private var choosingFiles = false
  @FocusState private var typing: Bool
  @State private var scrolled = false

  var body: some View {
    let importer = store.importer
    let lang = store.lang
    ScrollView {
        VStack(alignment: .leading, spacing: 26) {
          switch importer.phase {
          case .idle, .failed: InputForm(photos: $photos, choosingFiles: $choosingFiles, typing: $typing)
          case .sending, .reading: ReadingState()
          case .review, .saving: ReviewList()
          case .saved(let added, let updated, let removed): SavedState(added: added, updated: updated, removed: removed) { dismiss() }
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 24)
        .padding(.top, 6)
        .padding(.bottom, 24)
        .animation(.easeOut(duration: 0.2), value: importer.phase)
    }
    .scrollIndicators(.hidden)
    .scrolledOffTop($scrolled)
    .headed {
      SheetHeader(title: lang.t("导入航班", "匯入航班", "Import flights"))
        .padding(.horizontal, 24).padding(.top, 18).padding(.bottom, 4)
        .background { EdgeBackdrop().opacity(scrolled ? 1 : 0) }
    }
    .scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .bottom) { ActionBar(typing: $typing) }
    .presentationDetents([.large])
    .presentationBackground { SheetGround() }
    .presentationDragIndicator(.visible)
    .onAppear { importer.settle() }
    .onChange(of: photos) {
      let picked = photos
      photos = []
      Task {
        for item in picked {
          if let data = try? await item.loadTransferable(type: Data.self) { importer.add(photo: data) }
        }
      }
    }
    .fileImporter(isPresented: $choosingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
      if case .success(let urls) = result { urls.forEach(importer.add(file:)) }
    }
  }
}

private struct InputForm: View {
  @Environment(Store.self) private var store
  @Binding var photos: [PhotosPickerItem]
  @Binding var choosingFiles: Bool
  var typing: FocusState<Bool>.Binding

  var body: some View {
    @Bindable var importer = store.importer
    let lang = store.lang
    VStack(alignment: .leading, spacing: 22) {
      Text(lang.t("选截图、行程单或导出文件，也可以直接粘贴文字。读完先给你核对，确认后才保存。",
                  "選截圖、行程單或匯出檔案，也可以直接貼上文字。讀完先給你核對，確認後才儲存。",
                  "Choose screenshots, itineraries or exports, or paste text. You check what was read before anything is saved."))
        .font(.body)
        .foregroundStyle(Ink.secondary)
      if case .failed(let code) = importer.phase {
        Text(problemText(code, lang)).font(.caption).foregroundStyle(Color(red: 1, green: 0.62, blue: 0.4))
      }

      HStack(spacing: 28) {
        PhotosPicker(selection: $photos, maxSelectionCount: 40, matching: .images) {
          SourceLabel(title: lang.t("照片", "相片", "Photos"), symbol: "photo.on.rectangle.angled")
        }
        Button { choosingFiles = true } label: {
          SourceLabel(title: lang.t("文件", "檔案", "Files"), symbol: "doc.text")
        }
      }
      .buttonStyle(Press())

      // What was chosen, as itself: screenshots as pictures, files by name.
      if !importer.uploads.isEmpty {
        ScrollView(.horizontal) {
          HStack(alignment: .top, spacing: 10) {
            ForEach(importer.uploads) { upload in
              ZStack(alignment: .topTrailing) {
                Group {
                  if upload.type.hasPrefix("image/"), let image = UIImage(data: upload.data) {
                    Image(uiImage: image).resizable().scaledToFill()
                  } else {
                    VStack(alignment: .leading, spacing: 6) {
                      Image(systemName: "doc.text").font(.fp(20)).foregroundStyle(Ink.secondary)
                      Spacer(minLength: 0)
                      Text(upload.name).font(.micro).foregroundStyle(Ink.secondary).lineLimit(3)
                      Text(ByteCountFormatter.string(fromByteCount: Int64(upload.data.count), countStyle: .file))
                        .font(.micro).monospacedDigit().foregroundStyle(Ink.tertiary)
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .background(Color.white.opacity(0.06))
                  }
                }
                .frame(width: 84, height: 112)
                .clipShape(.rect(cornerRadius: 12, style: .continuous))
                Button {
                  importer.uploads.removeAll { $0.id == upload.id }
                } label: {
                  Image(systemName: "xmark").font(.fp(11, .bold)).foregroundStyle(.white)
                    .shadow(color: .black.opacity(0.9), radius: 3)
                    .frame(width: 32, height: 32).contentShape(.rect)
                }
                .buttonStyle(Press())
                .accessibilityLabel(lang.t("移除", "移除", "Remove"))
              }
            }
          }
        }
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
      }

      VStack(alignment: .leading, spacing: 8) {
        ZStack(alignment: .topLeading) {
          if importer.text.isEmpty {
            Text(lang.t("一行写一段就行，例如：\n2018年7月3日 CA1501\n2019年1月5日 国航1590 上海-北京\n订票短信、行程单整段贴进来也可以", "一行寫一段就可以，例如：\n2018年7月3日 CX251\n2019年1月5日 國泰565 台北-香港\n訂票短訊、行程單整段貼上也可以", "One flight to a line will do:\n3 Jul 2018 CX251\n5 Jan 2019 BA117 London-New York\nOr paste a booking message whole"))
              .font(.fp(17, relativeTo: .body))
              .foregroundStyle(Ink.tertiary)
              .padding(.top, 8)
              .allowsHitTesting(false)
              .accessibilityHidden(true)
          }
          TextEditor(text: $importer.text)
            .font(.fp(17, relativeTo: .body))
            .foregroundStyle(Ink.primary)
            .scrollContentBackground(.hidden)
            .frame(minHeight: 110)
            .focused(typing)
            .accessibilityLabel(lang.t("粘贴文字", "貼上文字", "Paste text"))
            .padding(.horizontal, -5)
        }
        Rectangle().fill(Ink.faint).frame(height: 1)
      }

      Formats()

      Text(lang.t("截图、PDF 和认不出格式的文件会交给 Anthropic 的 Claude 识别；原件会存下来，没读出来的可以接着读，你可以随时删掉。",
                  "截圖、PDF 和認不出格式的檔案會交給 Anthropic 的 Claude 辨識；原檔會存下來，沒讀出來的可以接著讀，你可以隨時刪掉。",
                  "Screenshots, PDFs and files in an unknown format are read by Anthropic's Claude. Originals are kept, so one that failed can be read again; you can delete them at any time."))
        .font(.caption)
        .foregroundStyle(Ink.tertiary)
    }
  }
}

private struct SourceLabel: View {
  @Environment(Store.self) private var store
  let title: String
  let symbol: String

  var body: some View {
    HStack(spacing: 8) {
      Image(systemName: symbol).font(.fp(18, .medium))
      Text(title).font(.bodyStrong)
    }
    .foregroundStyle(store.tone)
    .frame(minHeight: 44)
    .contentShape(.rect)
  }
}

private struct Formats: View {
  @Environment(Store.self) private var store

  var body: some View {
    let lang = store.lang
    let rows: [(String, String)] = switch lang {
    case .hans: [("航旅纵横", "行程列表截图（多张、长截图都行），电子行程单 PDF、OFD"),
                 ("航旅 App", "Flighty、Flightradar24、OpenFlights 导出的 CSV"),
                 ("登机牌与订单", "Wallet 登机牌（.pkpass）、日历（.ics）、订票邮件（.eml）、PDF"),
                 ("表格", "任何 Excel 或 CSV，列名中文英文都可以")]
    case .hant: [("航旅縱橫", "行程列表截圖（多張、長截圖都可以），電子行程單 PDF、OFD"),
                 ("航旅 App", "Flighty、Flightradar24、OpenFlights 匯出的 CSV"),
                 ("登機證與訂單", "Wallet 登機證（.pkpass）、日曆（.ics）、訂票電郵（.eml）、PDF"),
                 ("表格", "任何 Excel 或 CSV，欄名中文英文都可以")]
    case .en: [("Flighty", "Profile → Settings → Account Data → export your flights as CSV"),
               ("Flightradar24", "my.flightradar24.com → Settings → Export → CSV"),
               ("Passes and bookings", "Wallet boarding passes (.pkpass), calendars (.ics), booking emails (.eml), PDFs, screenshots"),
               ("Spreadsheets", "Any Excel or CSV file, with headings in any language, and OpenFlights exports"),
               ("Umetrip", "Trip list screenshots (several, or one long one) and e-ticket itineraries as PDF or OFD")]
    }
    VStack(alignment: .leading, spacing: 14) {
      SectionTitle(text: lang.t("能读的", "能讀的", "What it reads"))
      ForEach(rows, id: \.0) { row in
        VStack(alignment: .leading, spacing: 3) {
          Text(row.0).font(.bodyStrong)
          Text(row.1).font(.caption).foregroundStyle(Ink.secondary)
        }
      }
    }
  }
}

private struct ReadingState: View {
  @Environment(Store.self) private var store

  var body: some View {
    let lang = store.lang
    VStack(alignment: .leading, spacing: 14) {
      Text(stage).font(.headline).monospacedDigit()
      if case .reading(let progress?) = store.importer.phase, progress.stage == "extracting", progress.total > 0 {
        ProgressView(value: Double(progress.done), total: Double(progress.total)).tint(store.tone)
      } else {
        ProgressView().progressViewStyle(.linear).tint(store.tone)
      }
      Text(lang.t("截图和 PDF 每批大约要半分钟。可以先去别处看看，回来接着核对。",
                  "截圖和 PDF 每批大約要半分鐘。可以先去別處看看，回來接著核對。",
                  "Screenshots and PDFs take about half a minute a batch. You can look around and come back to check them."))
        .font(.caption)
        .foregroundStyle(Ink.tertiary)
    }
  }

  private var stage: String { readingLine(store.importer.phase, store.lang) }
}

func readingLine(_ phase: Importer.Phase, _ lang: Lang) -> String {
  guard case .reading(let progress?) = phase else { return lang.t("正在读取文件", "正在讀取檔案", "Reading files") }
  switch progress.stage {
  case "extracting": return lang.t("正在识别 \(progress.done)/\(progress.total)", "正在辨識 \(progress.done)/\(progress.total)", "Reading \(progress.done) of \(progress.total)")
  case "naming": return lang.t("正在整理机场和航司", "正在整理機場和航空公司", "Naming airports and airlines")
  case "checking": return lang.t("正在和已有记录核对", "正在和已有記錄核對", "Checking against your log")
  default: return lang.t("正在读取文件", "正在讀取檔案", "Reading files")
  }
}

private struct ReviewList: View {
  @Environment(Store.self) private var store
  @State private var mending: EditorTarget?

  var body: some View {
    let importer = store.importer
    let lang = store.lang
    VStack(alignment: .leading, spacing: 18) {
      if importer.rows.isEmpty {
        let onGround = !importer.sources.isEmpty && importer.sources.allSatisfy { $0.ground?.isEmpty == false && $0.lines?.isEmpty != false }
        Text(onGround ? lang.t("读到的都是火车或陆路，这里只记航班。", "讀到的都是火車或陸路，這裡只記航班。", "Everything in it went by train or by road. This log keeps flights only.")
          : lang.t("没有找到航班。换一张更清楚的截图，或者试试电子行程单。", "沒有找到航班。換一張更清楚的截圖，或者試試電子行程單。", "No flights found. Try a sharper screenshot or the itinerary PDF."))
          .font(.body)
          .foregroundStyle(Ink.secondary)
        leftOut
      } else {
        Text(foundLine)
          .font(.body)
          .foregroundStyle(Ink.secondary)
          .monospacedDigit()
        if let notice = importer.notice {
          Text(problemText(notice, lang)).font(.caption).foregroundStyle(Color(red: 1, green: 0.62, blue: 0.4))
        }
        ForEach(importer.sources, id: \.name) { source in
          if source.open != nil { TwoReadings(source: source) }
        }
        leftOut
        let undated = importer.rows.filter { $0.yearless != nil }
        if undated.count > 1 {
          YearMenu(title: lang.t("有 \(undated.count) 段没写年份，都是哪一年？", "有 \(undated.count) 段沒寫年份，都是哪一年？", "\(undated.count) flights came without a year. Which year?"), rows: undated)
        }
        let dayless = importer.rows.filter { importer.above($0) != nil }
        if dayless.count > 1 {
          let all = dayless.allSatisfy { $0.fields.date == importer.above($0) }
          VStack(alignment: .leading, spacing: 8) {
            Text(lang.t("有 \(dayless.count) 段没写日期。都和各自的上一行同一天？不是的，下面逐段填。", "有 \(dayless.count) 段沒寫日期。都和各自的上一行同一天？不是的，下面逐段填。",
                        "\(dayless.count) flights came without a date. Each on the same day as the row above it? Any that were not can be set below."))
              .font(.caption).foregroundStyle(Ink.secondary)
            Choice(label: lang.t("都是同一天", "都是同一天", "Yes, the same day"), chosen: all) { importer.sameDay(dayless) }
          }
          .disabled(importer.phase != .review)
        }
        VStack(alignment: .leading, spacing: 4) {
          ForEach(importer.rows) { row in DraftRowView(row: row) { mending = .row(row.key) } }
        }
      }
    }
    .sheet(item: $mending) { target in FlightEditor(target: target) { _ in }.environment(store) }
  }

  // What was in the files and is not among the flights, as it was written.
  @ViewBuilder private var leftOut: some View {
    let lang = store.lang
    ForEach(store.importer.sources, id: \.name) { source in
      if let lines = source.lines, !lines.isEmpty {
        listed(lines, lang.t("有 \(lines.count) 行没认出来，核对完可以手动添加：", "有 \(lines.count) 行沒認出來，核對完可以手動新增：", lines.count == 1 ? "One line could not be read. You can add it by hand afterwards:" : "\(lines.count) lines could not be read. You can add them by hand afterwards:"))
      }
      if let ground = source.ground, !ground.isEmpty {
        listed(ground, lang.t("有 \(ground.count) 行是火车或陆路，没有算进航班：", "有 \(ground.count) 行是火車或陸路，沒有算進航班：", ground.count == 1 ? "One line went by train or by road, so it was left out:" : "\(ground.count) lines went by train or by road, so they were left out:"))
      }
    }
  }

  private func listed(_ lines: [String], _ lead: String) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(lead)
        .font(.caption).foregroundStyle(Ink.secondary)
      ForEach(Array(lines.prefix(20).enumerated()), id: \.offset) { Text($1).font(.caption).foregroundStyle(Ink.primary) }
      if lines.count > 20 { Text(verbatim: "+\(lines.count - 20)").font(.caption).monospacedDigit().foregroundStyle(Ink.secondary) }
    }
  }

  private var foundLine: String {
    let rows = store.importer.rows, lang = store.lang
    let chosen = store.importer.chosen.count
    if rows.contains(where: { ["update", "fill", "differ", "remove"].contains($0.state) }) {
      return lang.t("找到 \(rows.count) 段航班，\(chosen) 段要保存", "找到 \(rows.count) 段航班，\(chosen) 段要儲存", "Found \(rows.count) flights, \(chosen) to save")
    }
    return lang.t("找到 \(rows.count) 段航班，\(chosen) 段可以加入", "找到 \(rows.count) 段航班，\(chosen) 段可以加入", "Found \(rows.count) flights, \(chosen) new")
  }
}

// "07-03" as the reader's language writes it.
private func dayLabel(_ day: String, _ lang: Lang) -> String {
  let parts = day.split(separator: "-").compactMap { Int($0) }
  guard parts.count == 2, (1...12).contains(parts[0]) else { return day }
  return lang == .en ? "\(parts[1]) \(Calendar(identifier: .gregorian).shortMonthSymbols[parts[0] - 1])" : "\(parts[0])月\(parts[1])日"
}

// A date that could be two days: the reader picks, once for the file.
private struct TwoReadings: View {
  @Environment(Store.self) private var store
  let source: ImportSource

  var body: some View {
    let lang = store.lang, importer = store.importer
    let asked = importer.rows.filter { $0.other != nil && $0.sources?.contains(source.name) == true }
    // The row the question quotes, so that both answers are of the date it shows.
    let digits = Set((source.open ?? "").split { !$0.isNumber }.compactMap { Int($0) })
    let quoted = asked.first { row in ((row.candidate?.other != nil ? row.candidate?.date.map { String($0.suffix(5)) } : row.yearless) ?? "").split(separator: "-").allSatisfy { digits.contains(Int($0) ?? -1) } }
    if let row = quoted ?? asked.first, let read = row.candidate, let written = source.open {
      let answers = read.other.map { (Format.date(read.date ?? "", lang), Format.date($0, lang)) } ?? (dayLabel(read.yearless ?? "", lang), dayLabel(read.yearlessOther ?? "", lang))
      let turned = importer.turned.contains(source.name)
      VStack(alignment: .leading, spacing: 8) {
        Text(lang.t("「\(written)」这样的日期有两种读法，选对的那种：", "「\(written)」這樣的日期有兩種讀法，選對的那種：", "A date like “\(written)” can be read two ways. Pick the right one:"))
          .font(.caption).foregroundStyle(Ink.secondary)
        HStack(spacing: 10) {
          Choice(label: answers.0, chosen: !turned) { importer.read(source.name, turned: false) }.accessibilityIdentifier("reading.first")
          Choice(label: answers.1, chosen: turned) { importer.read(source.name, turned: true) }.accessibilityIdentifier("reading.other")
        }
      }
      .disabled(importer.phase != .review)
    }
  }
}

private struct Choice: View {
  @Environment(Store.self) private var store
  let label: String
  let chosen: Bool
  let act: () -> Void

  var body: some View {
    Button(action: act) {
      Text(label).font(.captionStrong).monospacedDigit()
        .foregroundStyle(chosen ? store.tone : Ink.secondary)
        .padding(.horizontal, 14).frame(minHeight: 44)
        .background(Capsule().strokeBorder(chosen ? store.tone : Ink.tertiary, lineWidth: 1))
        .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(chosen ? .isSelected : [])
  }
}

private struct YearMenu: View {
  @Environment(Store.self) private var store
  let title: String
  let rows: [DraftRow]

  var body: some View {
    let this = Calendar.current.component(.year, from: Date())
    Menu {
      ForEach(0..<30, id: \.self) { back in Button(String(this - back)) { store.importer.give(year: this - back, to: rows) } }
    } label: {
      HStack(spacing: 6) {
        Text(title).multilineTextAlignment(.leading)
        Image(systemName: "chevron.up.chevron.down").font(.fp(11, .semibold))
      }
      .font(.captionStrong).foregroundStyle(store.tone).frame(minHeight: 44).contentShape(.rect)
    }
    .disabled(store.importer.phase != .review)
  }
}

private struct DraftRowView: View {
  @Environment(Store.self) private var store
  let row: DraftRow
  let mend: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      flight
      if let day = store.importer.written(row) {
        let given = row.fields.date.prefix(4), asked = dayLabel(day, store.lang)
        YearMenu(title: given.isEmpty ? store.lang.t("\(asked)，是哪一年？", "\(asked)，是哪一年？", "\(asked) of which year?") : String(given), rows: [row])
          .padding(.leading, 42).padding(.top, -6)
      } else if let above = store.importer.above(row) {
        let lang = store.lang
        VStack(alignment: .leading, spacing: 8) {
          Text(lang.t("没写日期，和上一行是同一天？", "沒寫日期，和上一行是同一天？", "No date in your file. The same day as the row above?")).font(.caption).foregroundStyle(Ink.secondary)
          HStack(spacing: 10) {
            Choice(label: Format.date(above, lang), chosen: row.fields.date == above) { store.importer.sameDay([row]) }.accessibilityIdentifier("row.above")
            if row.state == "problem" { mendButton }
          }
        }
        .padding(.leading, 42).padding(.bottom, 8)
        .disabled(store.importer.phase != .review)
      } else if row.state == "problem" {
        mendButton.padding(.leading, 42).padding(.top, -8).disabled(store.importer.phase != .review)
      }
      questions.padding(.leading, 42).disabled(store.importer.phase != .review)
    }
    // The rows that read well can be put right too, without a button on each.
    .contextMenu { if store.importer.phase == .review { Button(store.lang.t("修改", "修改", "Edit"), systemImage: "pencil", action: mend) } }
  }

  // What the file left open, each answer one press away.
  @ViewBuilder private var questions: some View {
    let lang = store.lang, importer = store.importer
    let taken = row.candidate?.same?.isEmpty == false
    if let near = row.near, row.state == "duplicate" || taken {
      let words = [Format.date(near.date, lang), near.flight, "\(city(near.origin)) → \(city(near.destination))"].filter { !$0.isEmpty }.joined(separator: " ")
      asked(lang.t("记录里有一段很像：\(words)。是同一次吗？", "記錄裡有一段很像：\(words)。是同一次嗎？", "Your log has one much like it: \(words). The same flight?")) {
        Choice(label: lang.t("是，记录不用改", "是，記錄不用改", "Yes, keep my log"), chosen: !row.include) { importer.compare(row, same: false, include: false) }.accessibilityIdentifier("near.keep")
        Choice(label: lang.t("是，改成文件里的", "是，改成檔案裡的", "Yes, use this file"), chosen: row.include && taken) { importer.compare(row, same: true, include: true) }.accessibilityIdentifier("near.take")
        Choice(label: lang.t("不是，另加一段", "不是，另加一段", "No, add it"), chosen: row.include && !taken) { importer.compare(row, same: false, include: true) }.accessibilityIdentifier("near.other")
      }
    }
    if let legs = row.choices, legs.count > 1 {
      asked(lang.t("这个航班号飞过几条航线，是哪一条？", "這個航班編號飛過幾條航線，是哪一條？", "This number has flown several routes. Which one was it?")) {
        ForEach(legs, id: \.self) { leg in
          Choice(label: "\(city(leg.origin)) \(leg.origin) → \(city(leg.destination)) \(leg.destination)", chosen: leg.origin == row.fields.origin && leg.destination == row.fields.destination) {
            importer.choose(row, ["origin": leg.origin, "destination": leg.destination])
          }
        }
      }
    } else {
      if let codes = row.among?.origin, !codes.isEmpty {
        asked(lang.t("出发是哪个机场？", "出發是哪個機場？", "Which airport did it leave from?")) {
          ForEach(codes, id: \.self) { code in Choice(label: airport(code), chosen: row.fields.origin == code) { importer.choose(row, ["origin": code]) }.accessibilityIdentifier("among.\(code)") }
        }
      }
      if let codes = row.among?.destination, !codes.isEmpty {
        asked(lang.t("到达是哪个机场？", "到達是哪個機場？", "Which airport did it land at?")) {
          ForEach(codes, id: \.self) { code in Choice(label: airport(code), chosen: row.fields.destination == code) { importer.choose(row, ["destination": code]) }.accessibilityIdentifier("among.\(code)") }
        }
      }
    }
  }

  private func asked<Answers: View>(_ question: String, @ViewBuilder _ answers: () -> Answers) -> some View {
    let answers = answers()
    return VStack(alignment: .leading, spacing: 8) {
      Text(question).font(.caption).foregroundStyle(Ink.secondary).fixedSize(horizontal: false, vertical: true)
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 10) { answers }
        VStack(alignment: .leading, spacing: 8) { answers }
      }
    }
    .padding(.bottom, 10)
  }

  // "浦东 PVG": an airport beside others of its city needs no city.
  private func airport(_ code: String) -> String {
    guard let full = store.lang.pick(store.importer.atlas?.places[code]?.name) else { return code }
    var short = full.replacingOccurrences(of: city(code), with: "")
    for word in ["International", "Airport", "国际", "國際", "机场", "機場"] { short = short.replacingOccurrences(of: word, with: "") }
    short = short.trimmingCharacters(in: CharacterSet(charactersIn: " –—-"))
    return "\(short.isEmpty ? full : short) \(code)"
  }

  private var mendButton: some View {
    Button(action: mend) { Text(store.lang.t("修改", "修改", "Edit")).font(.captionStrong).foregroundStyle(store.tone).frame(minHeight: 44).contentShape(.rect) }
      .buttonStyle(.plain)
      .accessibilityIdentifier("row.mend")
  }

  private var flight: some View {
    let kept = row.include && row.canSave
    return Button { store.importer.toggle(row) } label: {
      HStack(alignment: .top, spacing: 14) {
        AirlineMark(code: row.airline, size: 28).padding(.top, 2)
        VStack(alignment: .leading, spacing: 3) {
          Text("\(city(row.fields.origin)) → \(city(row.fields.destination))")
            .font(.headline)
          Text(detail)
            .font(.caption)
            .monospacedDigit()
            .foregroundStyle(Ink.secondary)
          if let words = row.fields.note, !words.isEmpty, row.state != "duplicate" {
            Text(words).font(.caption).foregroundStyle(Ink.secondary).lineLimit(3)
          }
          if let note {
            Text(note)
              .font(.caption)
              .foregroundStyle(row.state == "problem" ? Color(red: 1, green: 0.62, blue: 0.4) : Ink.tertiary)
          }
        }
        Spacer(minLength: 8)
        Image(systemName: "checkmark")
          .font(.fp(15, .bold))
          .foregroundStyle(store.tone)
          .opacity(kept ? 1 : 0)
          .padding(.top, 4)
      }
      .padding(.vertical, 10)
      .contentShape(.rect)
      .opacity(row.canSave ? (kept ? 1 : 0.45) : 0.4)
    }
    .buttonStyle(.plain)
    .disabled(!row.canSave || store.importer.phase == .saving)
    .sensoryFeedback(.selection, trigger: row.include)
  }

  private func city(_ code: String) -> String {
    guard !code.isEmpty else { return "—" }
    return store.lang.pick(store.importer.atlas?.places[code]?.city) ?? store.city(code)
  }

  private var detail: String {
    let lang = store.lang, f = row.fields
    var parts = [f.date.isEmpty ? "—" : Format.date(f.date, lang), f.flight].filter { !$0.isEmpty }
    if !f.depart.isEmpty { parts.append(f.arrive.isEmpty ? f.depart : "\(f.depart)\u{00A0}→\u{00A0}\(f.arrive)") }
    if row.upcoming { parts.append(lang.t("未出行", "尚未出發", "Upcoming")) }
    return parts.joined(separator: " · ")
  }

  private var note: String? {
    let lang = store.lang
    switch row.state {
    case "problem":
      // What a question under the row already asks about is not said twice.
      let routed = (row.choices?.count ?? 0) > 1
      let problems = row.problems.filter {
        switch $0 {
        case "date": row.yearless == nil && store.importer.above(row) == nil
        case "origin": !routed && row.among?.origin?.isEmpty != false
        case "destination": !routed && row.among?.destination?.isEmpty != false
        default: true
        }
      }
      return problems.isEmpty ? nil : problems.map { $0 == "date" && row.fields.date.isEmpty ? lang.t("没写日期", "沒寫日期", "No date in your file") : problemNote($0, lang) }.joined(separator: lang.isChinese ? "；" : "; ")
    case "duplicate" where row.near != nil && row.twin == nil: return nil
    case _ where row.twin != nil: return lang.t("和 \(row.twin!) 同一天、同一航线，多半是同一班的另一个航班号", "和 \(row.twin!) 同一天、同一航線，多半是同一班的另一個航班編號", "Same day and route as \(row.twin!), so probably that flight under its other number")
    case "duplicate":
      return row.likely == true
        ? lang.t("可能已在记录里，确认是另一次飞行再勾选", "可能已在記錄裡，確認是另一次飛行再勾選", "Possibly logged already; tick it only if it was another flight")
        : lang.t("已在记录里", "已在記錄裡", "Already logged")
    case "update", "fill", "differ":
      let lead = switch row.state {
      case "fill": lang.t("能补上", "能補上", "Fills in")
      case "differ": lang.t("和记录里不一样，勾选就用文件里的", "和記錄裡不一樣，勾選就用檔案裡的", "Not what your log says; tick to use the file's")
      default: lang.t("有变更", "有變更", "Changed")
      }
      let changes = (row.changes ?? []).map { "\(fieldName($0.field, lang)) \($0.from.isEmpty ? $0.to : "\($0.from) → \($0.to)")" }
      return ([lead] + changes).joined(separator: " · ")
    case "remove" where row.candidate?.doubted != nil: return lang.t("写着取消，勾选才移除", "寫著取消，勾選才移除", "Said to be cancelled; tick to remove")
    case "cancelled" where row.candidate?.doubted == "perhaps": return lang.t("可能取消了", "可能取消了", "Perhaps cancelled")
    case "remove": return lang.t("已取消，会移除", "已取消，會移除", "Cancelled; will be removed")
    case "cancelled": return lang.t("已取消", "已取消", "Cancelled")
    case "new" where row.filled == "old": return lang.t("航线按现在的时刻表补全，当年可能不同", "航線按現在的時刻表補全，當年可能不同", "Route from today's timetable; it may have been different then")
    case "new" where row.filled != nil: return lang.t("航线按航班号补全，请核对", "航線按航班編號補全，請核對", "Route filled in from the flight number; check it")
    default: return nil
    }
  }

  private func fieldName(_ field: String, _ lang: Lang) -> String {
    switch field {
    case "depart": lang.t("起飞", "起飛", "Departs")
    case "arrive": lang.t("到达", "到達", "Arrives")
    case "seat": lang.t("座位", "座位", "Seat")
    case "date": lang.t("日期", "日期", "Date")
    case "flight": lang.t("航班号", "航班編號", "Flight number")
    case "origin": lang.t("出发", "出發", "From")
    case "destination": lang.t("到达机场", "到達機場", "To")
    case "aircraft": lang.t("机型", "機型", "Aircraft")
    case "note": lang.t("备注", "備註", "Note")
    default: lang.t("舱位", "艙位", "Cabin")
    }
  }

  private func problemNote(_ problem: String, _ lang: Lang) -> String {
    switch problem {
    case "date": lang.t("日期不对", "日期不對", "The date is not valid")
    case "origin": lang.t("认不出出发机场", "認不出出發機場", "Departure airport not recognised")
    case "destination": lang.t("认不出到达机场", "認不出到達機場", "Arrival airport not recognised")
    case "same_airport": lang.t("出发和到达是同一个机场", "出發和到達是同一個機場", "Departure and arrival are the same airport")
    case "flight": lang.t("航班号不对", "航班編號不對", "The flight number is not valid")
    default: lang.t("时刻和航程对不上，飞行时长按距离估算", "時刻和航程對不上，飛行時長按距離估算", "The times don't fit the distance; flight time is estimated")
    }
  }
}

private struct SavedState: View {
  @Environment(Store.self) private var store
  let added: Int, updated: Int, removed: Int
  var done: () -> Void

  var body: some View {
    let lang = store.lang
    VStack(alignment: .leading, spacing: 28) {
      VStack(alignment: .leading, spacing: 8) {
        Text(line).font(.title).monospacedDigit()
        Text(lang.t("地图和统计已经更新。", "地圖和統計已經更新。", "Your map and figures are up to date."))
          .font(.body)
          .foregroundStyle(Ink.secondary)
        if let rest = store.importer.rest {
          Text(lang.t("还有 \(rest.count) 段缺日期或机场，没有加入。", "還有 \(rest.count) 段缺日期或機場，沒有加入。", rest.count == 1 ? "One more is missing a date or an airport and was left out." : "\(rest.count) more are missing a date or an airport and were left out."))
            .font(.body).foregroundStyle(Ink.secondary)
          Button(lang.t("补完这 \(rest.count) 段", "補完這 \(rest.count) 段", rest.count == 1 ? "Finish that one" : "Finish those \(rest.count)")) { store.importer.finishRest() }
            .font(.bodyStrong).foregroundStyle(store.tone).buttonStyle(Press()).frame(minHeight: 44)
        }
      }
      // The payoff: the places this import brought in, as places.
      let metros = cities
      if !metros.isEmpty {
        VStack(alignment: .leading, spacing: 12) {
          SectionTitle(text: lang.t("这次导入的城市", "這次匯入的城市", "Cities in this import"))
          LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            ForEach(metros, id: \.self) { metro in CityCard(metro: metro, width: (UIScreen.main.bounds.width - 60) / 2) }
          }
          ImageryCredit()
        }
      }
    }
  }

  private var cities: [String] {
    var seen: [String] = []
    for row in store.importer.chosen {
      for code in [row.fields.destination, row.fields.origin] where !code.isEmpty && store.position(code) != nil {
        let metro = metroOf(code)
        if !seen.contains(metro) { seen.append(metro) }
      }
    }
    return Array(seen.prefix(6))
  }

  private var line: String {
    let lang = store.lang
    var parts: [String] = []
    if added > 0 { parts.append(lang.t("加入 \(added) 段", "加入 \(added) 段", "added \(added)")) }
    if updated > 0 { parts.append(lang.t("更新 \(updated) 段", "更新 \(updated) 段", "updated \(updated)")) }
    if removed > 0 { parts.append(lang.t("移除 \(removed) 段", "移除 \(removed) 段", "removed \(removed)")) }
    guard !parts.isEmpty else { return lang.t("已保存", "已儲存", "Saved") }
    if lang == .en {
      let sentence = parts.joined(separator: ", ")
      return sentence.prefix(1).uppercased() + sentence.dropFirst()
    }
    return "已" + parts.joined(separator: "、")
  }
}

// The one action for the phase, held above the keyboard and the home indicator.
private struct ActionBar: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  var typing: FocusState<Bool>.Binding

  var body: some View {
    let importer = store.importer
    let lang = store.lang
    Group {
      switch importer.phase {
      case .idle, .failed:
        let ready = !importer.uploads.isEmpty || !importer.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        primary(lang.t("开始读取", "開始讀取", "Read"), enabled: ready) { typing.wrappedValue = false; importer.start() }
      case .review, .saving:
        VStack(spacing: 6) {
          if importer.rows.isEmpty {
            primary(lang.t("重新选择文件", "重新選擇檔案", "Choose other files"), enabled: true) { importer.reset() }
          } else {
            let count = importer.chosen.count
            primary(importer.phase == .saving ? lang.t("正在保存…", "正在儲存…", "Saving…") : lang.t("保存 \(count) 段", "儲存 \(count) 段", count == 1 ? "Save 1 flight" : "Save \(count) flights"),
                    enabled: count > 0 && importer.phase == .review) { importer.save() }
            Button(lang.t("放弃这次导入", "放棄這次匯入", "Discard this import")) { importer.discard() }
              .font(.caption)
              .foregroundStyle(Ink.secondary)
              .buttonStyle(.plain)
              .frame(minHeight: 40)
          }
        }
      case .saved:
        primary(lang.t("去看航班", "去看航班", "See your flights"), enabled: true) { dismiss() }
      case .sending, .reading:
        EmptyView()
      }
    }
    .padding(.horizontal, 24)
    .padding(.top, 10)
    .padding(.bottom, 8)
    .background {
      switch importer.phase {
      case .sending, .reading: EmptyView()
      default: BottomBackdrop()
      }
    }
  }

  private func primary(_ title: String, enabled: Bool, action: @escaping () -> Void) -> some View {
    PrimaryButton(title: title, action: action).disabled(!enabled)
  }
}
