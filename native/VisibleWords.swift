import AppKit
import ApplicationServices
import NaturalLanguage

// All parsing happens in this process, on a serial utility queue. Only
// individual candidate spellings may cross the native boundary.
enum ReadingTerms {
    private static let containers: Set<String> = [
        "AXWindow", "AXGroup", "AXSplitGroup", "AXScrollArea", "AXList",
        "AXOutline", "AXTable", "AXRow", "AXCell", "AXLayoutArea", "AXStaticText"
    ]
    static func mayVisit(_ role: String) -> Bool { containers.contains(role) }
    static func pattern(_ source: String) -> NSRegularExpression {
        try! NSRegularExpression(pattern: source)
    }
    static func found(_ regex: NSRegularExpression, _ text: String) -> Bool {
        regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }
    private static let privateText = pattern(
        #"(?i)密码|口令|验证码|动态码|授权码|安全码|助记词|密钥|私钥|身份证|银行卡|证件号|邮箱地址|电话号码|信用卡|登录码|密码库|password|passcode|secret|access.?token|api[ _\-]?key|private.?key|recovery.?phrase|bearer|authorization|\b(?:token|pin|cvv|otp|2fa|mfa|ssh|one.?time.?code|credit.?card|bank.?account)\b|sk-|gh[pousr]_|xox[baprs]-|eyJ[a-z0-9_-]{5,}|[0-9]{5}|[a-z0-9=_-]{30}"#
    )
    private static let special = pattern(#"[@/\\`<>_#=]|[A-Za-z0-9-]+\.[A-Za-z]{2,}\b|[0-9]{3}|[•●]{2,}"#)
    private static let latin = pattern(#"(?<![A-Za-z0-9])[A-Za-z]{2,23}(?![A-Za-z0-9])"#)
    // One-shot dictation can use code identifiers. Keep them out of the
    // persistent reading vocabulary, whose spelling rules are stricter.
    private static let identifier = pattern(#"(?<![A-Za-z0-9_])[A-Za-z][A-Za-z0-9_]{1,31}(?![A-Za-z0-9_])"#)
    private static let skipLine = pattern(#"[@/\\<>#=]|[A-Za-z0-9-]+\.[A-Za-z]{2,}\b|[•●]{2,}"#)
    private static let distinct = pattern(#"[a-z][A-Z]|[A-Z]{2,}|[a-zA-Z]_[a-zA-Z]"#)
    private static let compounds = Set(["模型","网络","效应","算法","变量","分析","系数","回归","矩阵","分布","检验","综述","梳理"])
    private static let title = pattern(#"^[A-Z][a-z]{1,14}$"#)
    private static let salutations = Set(["Dear", "Hi", "Professor", "Prof", "Doctor", "Dr", "Mr", "Ms", "Mrs"])
    private static let peopleCue = pattern(#"(?i)联系|抄送|发送给|发给|写给|收件人|教授|老师|博士|\b(?:dear|contact|professor|dr|to|cc)\b"#)
    private static let proper = pattern(#"^[A-Z]{2,10}$|[a-z][A-Z]|^[A-Z]{2,5}[a-z]{3,14}$"#)
    private static let technical = pattern(#"(?i)(?:omics|metrics|graphy|ology|statics|matics|ization|ference|tation|scopic|ware|metry|phic|morph|centric|netics|tivity|morphism|dependence|dynamics|variance)$"#)
    private static let han = pattern(#"[\u3400-\u9fff]{2,}"#)
    private static let surname = pattern(#"(?:^|和|与|由|及|给|找|向|是|请|约|关于|联系|作者|欢迎)([赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜谢邹喻柏窦章云苏潘葛范彭郎鲁韦马苗方任袁柳史唐费岑薛雷贺倪汤罗毕郝安常傅齐康伍余顾孟黄萧尹姚邵汪祁毛林白黎刘陆徐高郭梁宋胡冉董蔡丁曾程邓叶廖肖龚段戴谭田熊夏卢江崔石万杜][\u3400-\u9fff]{1,2})(?=$|和|与|的|在|讲|教|老|博|同|先|女|发|谈|说|讨|分|研|提|团|来|参|今)"#)
    private static let excluded = Set("""
    file edit view window help tools open save close share copy paste cancel delete select search new more
    sidebar home preferences privacy security updates settings general learning account about detail menu
    display today yesterday tomorrow messages send message contacts recent direct translation default
    import export back forward next done start stop remove clear add change name time click draft document
    documents applications system user sign login history dictionary read only reading words create refresh
    option command shift control return enter space escape desktop language english version information
    this that these those there here please should could would might still after before thanks thank hello
    just instead about their them they other first second last review example contact title author current
    from with your into some also while were have will been when where which what how why then and for the
    登录 退出 设置 搜索 复制 粘贴 取消 关闭 确认 分享 文件 窗口 编辑 帮助 工具 主页 关于 打开 保存
    这里 这个 那个 进行 今天 昨天 明天 我们 需要 已经 因为 这个 表示 支持 讨论 内容 联系 作者
    可以 信息 通过 使用 欢迎 下载 默认 应用 页面 显示 管理 版本 查看 选择 历史 记录 删除
    """.split(whereSeparator: { $0.isWhitespace }).map(String.init))

    static func sensitive(_ text: String) -> Bool { found(privateText, text) }
    static func extract(_ labels: [String], dictation: Bool = false) -> [String] {
        var seen = Set<String>(), names = [String](), terms = [String]()
        func add(_ value: String, _ strong: Bool) {
            let key = value.lowercased()
            guard !excluded.contains(key), value.utf16.count <= 32, !found(privateText, value),
                  seen.insert(key).inserted else { return }
            if strong { names.append(value) } else { terms.append(value) }
        }
        let tokenizer = NLTokenizer(unit: .word)
        tokenizer.setLanguage(.simplifiedChinese)
        for label in labels {
            if found(privateText, label) { return [] }
            guard !found(dictation ? skipLine : special, label), label.utf16.count <= 480 else { continue }
            let source = label as NSString, full = NSRange(location: 0, length: source.length)
            let words = (dictation ? identifier : latin).matches(in: label, range: full)
            let byName = dictation && (found(peopleCue, label) || found(title, label))
            var i = 0
            while i < words.count {
                let word = source.substring(with: words[i].range)
                defer { i += 1 }
                if excluded.contains(word.lowercased()) || (dictation && salutations.contains(word)) { continue }
                if dictation && found(distinct, word) { add(word, true); continue }
                if found(proper, word) { add(word, true); continue }
                if found(title, word) {
                    if i + 1 < words.count, words[i+1].range.location == NSMaxRange(words[i].range) + 1,
                       source.character(at: NSMaxRange(words[i].range)) == 32 {
                        let next = source.substring(with: words[i+1].range)
                        if found(title, next), !excluded.contains(next.lowercased()) {
                            add(word+" "+next, true)
                            i += 1
                            continue
                        }
                    }
                    if word.count >= 4 { add(word, byName) }
                } else if word.count >= 7 && found(technical, word) { add(word, false) }
            }
            for match in han.matches(in: label, range: full) {
                let run = source.substring(with: match.range), ns = run as NSString
                // A literal two-Hanzi name blocks a competing transliteration.
                // It is never used for a phonetic replacement on its own.
                if dictation && run.count == 2 && run == label { add(run, false) }
                for person in surname.matches(in: run, range: NSRange(location: 0, length: ns.length)) {
                    add(ns.substring(with: person.range(at: 1)), true)
                }
                tokenizer.string = run
                var last = ""
                tokenizer.enumerateTokens(in: run.startIndex..<run.endIndex) { range, _ in
                    let token = String(run[range])
                    let compound = dictation && compounds.contains(token)
                    if (3...8).contains(token.count) { add(token, dictation && compounds.contains(String(token.suffix(2)))) }
                    if (2...5).contains(last.count), !excluded.contains(last),
                       compound || ["链","率","图","学","法","论","性","型","组","模型","网络","算法","分析","效应"].contains(token) {
                        add(last+token, compound)
                    }
                    last = token
                    return true
                }
            }
        }
        return Array((names + terms).prefix(dictation ? 48 : 24))
    }
}

struct ReadingPolicy {
    private(set) var sources = Set<String>()
    private(set) var nextSample: TimeInterval = 0
    static let excluded = ReadingTerms.pattern(
        #"(?i)whisperdesk|password|keychain|vault|authenticator|wallet|banking|bitwarden|keepass|lastpass|dashlane|agilebits|protonpass|terminal|iterm|wezterm|ghostty|alacritty|remotedesktop|screen.?sharing|teamviewer|anydesk|vncviewer|apple\.(?:systempreferences|security|loginwindow|finder|screencapture)|browser|safari|chrome|chromium|firefox|brave|vivaldi|opera\.|microsoft\.edge|mozilla\.|orion|duckduckgo"#)
    mutating func configure(_ ids: [String]) {
        sources = Set(ids.prefix(16).map { $0.lowercased() }.filter {
            !$0.isEmpty && $0.utf8.count <= 120 && !WebDestination.isBrowser($0) &&
                !ReadingTerms.found(Self.excluded, $0)
        })
    }
    func accepts(_ id: String, powerOK: Bool, unlocked: Bool) -> Bool {
        powerOK && unlocked && sources.contains(id.lowercased())
    }
    func source(_ bundle: String) -> String? {
        let id = bundle.lowercased()
        return sources.contains(id) ? id : nil
    }
    mutating func reserve(now: TimeInterval) -> Bool {
        guard now >= nextSample else { return false }
        nextSample = now + 30
        return true
    }
}

// Persistent reading rejects oversized views. One-shot dictation may skip
// unsupported static labels while keeping the bounded cursor context.
struct ReadingLabels {
    private var text = [String]()
    private var units = 0
    private var rejected = false
    private var hash = Hasher()
    var isEmpty: Bool { text.isEmpty }
    mutating func includeStatic(_ label: String, dictation: Bool) -> Bool {
        if dictation {
            let remaining = 4096 - units
            guard remaining > 0 else { return true }
            let count = label.utf16.prefix(min(481, remaining + 1)).count
            if count > 480 || count > remaining {
                // Never extract partial terms from a truncated label. Still
                // reject sensitive markers in the part inside our budget.
                let portion = String(decoding: label.utf16.prefix(remaining), as: UTF16.self)
                units += portion.utf16.count
                return !ReadingTerms.sensitive(portion)
            }
        }
        return include(label)
    }
    mutating func include(_ label: String) -> Bool {
        let count = label.utf16.prefix(481).count
        guard !rejected, count <= 480, units + count <= 4096 else {
            text.removeAll()
            rejected = true
            return false
        }
        units += count
        hash.combine(label)
        text.append(label)
        return true
    }
    func words(dictation: Bool = false) -> [String] {
        rejected ? [] : ReadingTerms.extract(text, dictation: dictation)
    }
    var view: String { String(hash.finalize(), radix:16) }
}

// The reader has no screenshot, clipboard, keyboard or document API. An
// unsupported accessibility tree gives an empty result, without a fallback.
enum VisibleSample {
    static let nodeLimit = 96

    @discardableResult
    static func insertNodes<T>(_ items: [T], into queue: inout [T], at index: Int) -> Int {
        // Only retained priority nodes advance the sibling insertion point.
        let retained = items.prefix(nodeLimit - index)
        guard !retained.isEmpty else { return index }
        queue.insert(contentsOf: retained, at: index)
        if queue.count > nodeLimit { queue.removeLast(queue.count - nodeLimit) }
        return index + retained.count
    }

    struct Batch {
        let view: String
        let terms: [String]
    }
    static func value(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
        var result: CFTypeRef?
        guard AXUIElementCopyAttributeValue(e, name as CFString, &result) == .success else { return nil }
        return result
    }
    static func element(_ e: AXUIElement, _ name: String) -> AXUIElement? {
        guard let item = value(e, name), CFGetTypeID(item) == AXUIElementGetTypeID() else { return nil }
        return (item as! AXUIElement)
    }
    private static func position(_ e: AXUIElement) -> CGPoint? {
        var point = CGPoint.zero
        guard let raw = value(e, kAXPositionAttribute), CFGetTypeID(raw) == AXValueGetTypeID(),
              AXValueGetValue(raw as! AXValue, .cgPoint, &point), point.x.isFinite, point.y.isFinite else { return nil }
        return point
    }
    private static func box(_ e: AXUIElement) -> CGRect? {
        var size = CGSize.zero
        guard let point = position(e), let raw = value(e, kAXSizeAttribute), CFGetTypeID(raw) == AXValueGetTypeID(),
              AXValueGetValue(raw as! AXValue, .cgSize, &size), size.width > 1, size.height > 1 else { return nil }
        return CGRect(origin: point, size: size)
    }
    // Chromium can expose an entire document in AXVisibleChildren. Clipped
    // paragraphs still have a Y position but zero height. Inspect positions
    // only to pick the page of children. Every label must still pass box().
    private static func pageStart(_ e: AXUIElement, name: String, count: Int, limit: Int,
                                  middle: CGFloat, pid: pid_t, expired: () -> Bool) -> Int {
        var low = 0, high = count
        for _ in 0..<16 {
            if low >= high { break }
            let mid = low + (high - low) / 2
            var items: CFArray?, owner: pid_t = 0
            guard !expired(), AXUIElementCopyAttributeValues(e, name as CFString, mid, 1, &items) == .success,
                  let item = (items as? [AXUIElement])?.first,
                  AXUIElementGetPid(item, &owner) == .success, owner == pid,
                  AXUIElementSetMessagingTimeout(item, 0.025) == .success, let point = position(item) else { return 0 }
            if point.y < middle { low = mid + 1 } else { high = mid }
        }
        return max(0, min(count - limit, low - limit / 2))
    }
    private static func children(_ e: AXUIElement, _ maxCount: Int, nearestFirst: Bool,
                                 middle: CGFloat?, pid: pid_t, expired: () -> Bool) -> [AXUIElement] {
        guard maxCount > 0 else { return [] }
        var items: CFArray?
        for name in [kAXVisibleChildrenAttribute, kAXChildrenAttribute] {
            let limit = min(24, maxCount)
            var count = 0, offset = 0
            if nearestFirst || middle != nil,
               AXUIElementGetAttributeValueCount(e, name as CFString, &count) == .success, count > limit {
                if let middle {
                    offset = pageStart(e, name: name, count: count, limit: limit, middle: middle, pid: pid, expired: expired)
                } else { offset = count - limit }
            }
            guard !expired() else { return [] }
            let result = AXUIElementCopyAttributeValues(e, name as CFString, offset, limit, &items)
            if result == .success {
                let values = items as? [AXUIElement] ?? []
                return nearestFirst ? Array(values.reversed()) : values
            }
            // Electron can reject AXVisibleChildren on the AXGroup wrappers
            // before AXWebArea. Try the bounded child list for this error
            // too. The same owner, hidden, editable and clipping checks apply.
            if result != .attributeUnsupported && result != .illegalArgument { break }
        }
        return []
    }
    // Electron often reports every old message in AXVisibleChildren. Locate
    // visible branches by geometry. No hit-test result is itself read as
    // text. Walk it from the original web area with the usual checks at each step.
    private typealias Edge = (parent: AXUIElement, child: AXUIElement)
    private static func editorPaths(_ root: AXUIElement, editor: AXUIElement, pid: pid_t,
                                    clip: CGRect, cancelled: () -> Bool) -> [Edge] {
        guard let area = box(editor), clip.intersects(area) else { return [] }
        let visible = area.intersection(clip)
        // A contenteditable conversation can expose its entire panel as
        // the focused group. In that case sample inside the lower part of
        // that panel. An actual text box still anchors the search above it.
        let panel = visible.height > clip.height * 0.55
        let bottom = panel ? visible.maxY - min(135, visible.height * 0.15) : visible.minY
        let app = AXUIElementCreateApplication(pid)
        guard AXUIElementSetMessagingTimeout(app, 0.025) == .success else { return [] }
        var edges = [Edge](), remaining = 80
        let offsets: [CGFloat] = [32, 92, 164, 250, 350, 470, 610, 770]
        for (i, distance) in offsets.enumerated() {
            let column = i.isMultiple(of: 2) ? 0.47 : (panel ? 0.36 : 0.22)
            let x = Float(visible.minX + visible.width * column)
            let y = bottom - distance
            guard y > (panel ? visible.minY : clip.minY), edges.count < 64, !cancelled() else { break }
            var hit: AXUIElement?
            guard AXUIElementCopyElementAtPosition(app, x, Float(y), &hit) == .success,
                  var child = hit else { continue }
            var branch = [Edge]()
            while branch.count < 56 && edges.count + branch.count < 64 && !cancelled() {
                if CFEqual(child, root) || edges.contains(where: { CFEqual(child, $0.child) }) {
                    edges.append(contentsOf: branch)
                    break
                }
                guard remaining > 0 else { return edges }
                remaining -= 1
                var owner: pid_t = 0
                guard AXUIElementGetPid(child, &owner) == .success, owner == pid,
                      AXUIElementSetMessagingTimeout(child, 0.025) == .success,
                      let parent = element(child, kAXParentAttribute), !CFEqual(parent, child) else { break }
                branch.append((parent, child))
                child = parent
            }
        }
        // A transparent wrapper may absorb all hit tests. The editor's own
        // ancestors still identify its column. Use their path to the first
        // panel shared by the editor and the area above, never the editor
        // descendants. The normal visibility and editable checks still run.
        if edges.count < 8 && remaining > 0 {
            var child = editor, shared = panel, branch = [Edge]()
            let point = CGPoint(x: visible.midX, y: bottom - 80)
            while remaining > 0 && branch.count < 48 && !cancelled() {
                if CFEqual(child, root) {
                    if !branch.isEmpty { return branch }
                    break
                }
                remaining -= 1
                var owner: pid_t = 0
                guard AXUIElementGetPid(child, &owner) == .success, owner == pid,
                      AXUIElementSetMessagingTimeout(child, 0.025) == .success,
                      let parent = element(child, kAXParentAttribute), !CFEqual(parent, child) else { break }
                if shared { branch.append((parent, child)) }
                else if box(parent)?.contains(point) == true { shared = true }
                child = parent
            }
        }
        return edges
    }
    private static func safeFocus(_ app: AXUIElement) -> Bool {
        var raw: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &raw)
        if status == .noValue { return true }
        guard status == .success, let raw, CFGetTypeID(raw) == AXUIElementGetTypeID() else { return false }
        let focus = raw as! AXUIElement
        guard let role = value(focus, kAXRoleAttribute) as? String,
              ReadingTerms.mayVisit(role) || ["AXWebArea", "AXParagraph", "AXHeading", "AXArticle"].contains(role),
              value(focus, kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole,
              value(focus, "AXEditable") as? Bool != true else { return false }
        var writable = DarwinBoolean(false)
        let result = AXUIElementIsAttributeSettable(focus, kAXValueAttribute as CFString, &writable)
        return result == .attributeUnsupported || (result == .success && !writable.boolValue)
    }
    static func displayBounds() -> [CGRect] {
        NSScreen.screens.compactMap { screen -> CGRect? in
            guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return nil }
            return CGDisplayBounds(number.uint32Value)
        }
    }
    static func read(_ pid: pid_t, displays: [CGRect],
                     cancelled: () -> Bool) -> Batch? {
        let deadline = ProcessInfo.processInfo.systemUptime + 0.100
        let app = AXUIElementCreateApplication(pid)
        guard AXUIElementSetMessagingTimeout(app, 0.025) == .success,
              !cancelled(), safeFocus(app), let window = element(app, kAXFocusedWindowAttribute) else { return nil }
        var labels = ReadingLabels()
        guard scan(pid, window: window, displays: displays, labels: &labels, deadline: deadline,
                   cancelled: cancelled),
              !labels.isEmpty, !cancelled(), safeFocus(app),
              let current = element(app, kAXFocusedWindowAttribute), CFEqual(current, window) else { return nil }
        let words = labels.words()
        guard !words.isEmpty else { return nil }
        return Batch(view: labels.view, terms: words)
    }
    static func scan(_ pid: pid_t, window: AXUIElement, displays: [CGRect], labels: inout ReadingLabels,
                     deadline: TimeInterval, dictation: Bool = false, editor: AXUIElement? = nil,
                     cancelled: () -> Bool) -> Bool {
        guard AXUIElementSetMessagingTimeout(window, 0.025) == .success,
              value(window, kAXMinimizedAttribute) as? Bool != true else { return false }
        guard value(window, kAXSubroleAttribute) as? String == kAXStandardWindowSubrole,
              let bounds = box(window) else { return dictation && !labels.isEmpty }
        guard displays.contains(where: { $0.intersects(bounds) }) else { return false }
        // macOS also exposes the title bar as a static label. A document
        // title can contain a private filename, so exclude its element and band.
        let title = element(window, kAXTitleUIElementAttribute)
        let content = CGRect(x: bounds.minX, y: bounds.minY + 26, width: bounds.width, height: max(0, bounds.height-26))
        var queue = [(window, content, false, false)], index = 0, paths = [Edge]()
        while index < queue.count && index < nodeLimit {
            if cancelled() || ProcessInfo.processInfo.systemUptime > deadline { return false }
            let (node, clip, inWeb, nearEditor) = queue[index]
            index += 1
            if let title, CFEqual(node, title) { continue }
            var owner: pid_t = 0
            guard AXUIElementGetPid(node, &owner) == .success, owner == pid,
                  AXUIElementSetMessagingTimeout(node, 0.025) == .success,
                  let role = value(node, kAXRoleAttribute) as? String else { continue }
            if role == kAXTextFieldRole && value(node, kAXSubroleAttribute) as? String == kAXSecureTextFieldSubrole { return false }
            // Desktop apps may render their own interface with WebKit or Electron.
            // Stay out of embedded sites and subframes during passive reading.
            if !dictation && role == "AXWebArea" {
                if inWeb { continue }
                if let raw = value(node, kAXURLAttribute) {
                    let url = (raw as? URL) ?? (raw as? String).flatMap(URL.init(string:))
                    if let scheme = url?.scheme?.lowercased(), ["https", "http"].contains(scheme) { continue }
                }
            }
            let webContainer = ["AXWebArea", "AXHeading", "AXParagraph", "AXArticle", "AXListItem"].contains(role)
            guard ReadingTerms.mayVisit(role) || webContainer, value(node, "AXHidden") as? Bool != true,
                  value(node, "AXEditable") as? Bool != true else { continue }
            if role == kAXStaticTextRole {
                guard let area = box(node), clip.contains(area), displays.contains(where: { $0.contains(area) }),
                      !cancelled() else { continue }
                var editable = DarwinBoolean(false)
                guard AXUIElementIsAttributeSettable(node, kAXValueAttribute as CFString, &editable) == .success,
                      !editable.boolValue, let label = value(node, kAXValueAttribute) as? String,
                      !label.isEmpty else { continue }
                guard labels.includeStatic(label, dictation: dictation) else { return false }
            } else {
                var visible = clip
                if role == kAXScrollAreaRole {
                    guard let area = box(node), clip.intersects(area) else { continue }
                    visible = clip.intersection(area)
                }
                let web = inWeb || role == "AXWebArea"
                if web, let area = box(node) {
                    guard clip.intersects(area) else { continue }
                    visible = clip.intersection(area)
                }
                if !inWeb && web, let editor {
                    paths = editorPaths(node, editor: editor, pid: pid, clip: visible) {
                        cancelled() || ProcessInfo.processInfo.systemUptime > deadline
                    }
                }
                let priority = web ? paths.filter { CFEqual($0.parent, node) }.map { $0.child } : []
                let siblingIndex = insertNodes(priority.map { ($0, visible, true, true) }, into: &queue, at: index)
                if !priority.isEmpty && role == "AXWebArea" { continue }
                // A hit can identify either the whole reply or only a few
                // of its paragraphs. Fill gaps from nearby siblings before
                // spending the budget on older, clipped items in a long feed.
                let limit = nodeLimit - (nearEditor ? siblingIndex : queue.count)
                guard limit > 0 else { continue }
                let rest = children(node, limit, nearestFirst: nearEditor, middle: web && !dictation ? visible.midY : nil, pid: pid) {
                    cancelled() || ProcessInfo.processInfo.systemUptime > deadline
                }
                let siblings = rest.filter { child in !priority.contains(where: { CFEqual($0, child) }) }
                if nearEditor && (priority.isEmpty || visible.height < content.height * 0.9 || rest.count >= 16) {
                    insertNodes(siblings.map { ($0, visible, true, true) }, into: &queue, at: siblingIndex)
                } else {
                    queue.append(contentsOf: siblings.prefix(nodeLimit - queue.count).map { ($0, visible, web, false) })
                }
            }
        }
        return true
    }
}

// All state changes run on the main run loop. AX traffic and tokenization
// run on a serial utility queue so they cannot delay the Fn event tap.
final class ReadingMonitor {
    private let output: ([String: Any]) -> Void
    private let worker = DispatchQueue(label: "whisper.visible-words", qos: .utility)
    private let workspace = NSWorkspace.shared
    private var policy = ReadingPolicy()
    private var until: Double = 0
    private var inPeriod: Bool { until == 0 || Date().timeIntervalSince1970 * 1000 < until }
    private var epoch = ""
    private var listeners = [(NotificationCenter, NSObjectProtocol)]()
    private var observer: AXObserver?
    private var pending: DispatchWorkItem?
    private var active: ReadingTask?
    private var paused = false
    private var suspended = Set<String>()
    private var pid: pid_t = 0

    private final class ReadingTask {
        private let lock = NSLock()
        private var cancelled = false
        func stop() { lock.lock(); cancelled = true; lock.unlock() }
        func stopped() -> Bool { lock.lock(); defer { lock.unlock() }; return cancelled }
    }

    init(output: @escaping ([String: Any]) -> Void) { self.output = output }
    private var safePower: Bool {
        let process = ProcessInfo.processInfo
        if #available(macOS 12, *), process.isLowPowerModeEnabled { return false }
        return process.thermalState == .nominal || process.thermalState == .fair
    }
    private var unlocked: Bool {
        guard suspended.isEmpty, let session = CGSessionCopyCurrentDictionary() as? [String:Any] else { return false }
        return session["CGSSessionScreenIsLocked"] as? Bool != true && session["kCGSessionOnConsoleKey"] as? Bool != false
    }
    private func listen(_ center: NotificationCenter, _ name: Notification.Name,
                        _ action: @escaping (ReadingMonitor) -> Void) {
        let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            if let self { action(self) }
        }
        listeners.append((center,token))
    }
    private func bindSuspension(_ center: NotificationCenter, _ off: Notification.Name, _ on: Notification.Name) {
        listen(center, off) { reader in reader.suspended.insert(off.rawValue); reader.detach() }
        listen(center, on) { reader in reader.suspended.remove(off.rawValue); reader.activate() }
    }
    @discardableResult func configure(_ apps: [String], epoch: String, until: Double = 0) -> Bool {
        self.until = until
        detach()
        for (center, token) in listeners { center.removeObserver(token) }
        listeners.removeAll()
        suspended.removeAll()
        self.epoch = epoch
        policy.configure(apps)
        guard inPeriod, !policy.sources.isEmpty, !epoch.isEmpty, AXIsProcessTrusted() else {
            policy.configure([])
            return false
        }
        let system = workspace.notificationCenter
        listen(system, NSWorkspace.didActivateApplicationNotification) { $0.activate() }
        bindSuspension(system, NSWorkspace.willSleepNotification, NSWorkspace.didWakeNotification)
        bindSuspension(system, NSWorkspace.screensDidSleepNotification, NSWorkspace.screensDidWakeNotification)
        bindSuspension(system, NSWorkspace.sessionDidResignActiveNotification, NSWorkspace.sessionDidBecomeActiveNotification)
        bindSuspension(DistributedNotificationCenter.default(), Notification.Name("com.apple.screenIsLocked"),
                       Notification.Name("com.apple.screenIsUnlocked"))
        listen(.default, ProcessInfo.thermalStateDidChangeNotification) { $0.activate() }
        if #available(macOS 12, *) {
            listen(.default, .NSProcessInfoPowerStateDidChange) { $0.activate() }
        }
        activate()
        return true
    }
    func pause(_ value: Bool) {
        guard paused != value else { return }
        paused = value
        if !policy.sources.isEmpty { activate() }
    }
    private func detach() {
        pending?.cancel()
        pending = nil
        active?.stop()
        active = nil
        if let observer {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
        }
        observer = nil
        pid = 0
    }
    private func currentApp() -> NSRunningApplication? {
        guard inPeriod, !paused, !policy.sources.isEmpty,
              let app = workspace.frontmostApplication, !app.isHidden,
              let id = app.bundleIdentifier, let source = policy.source(id),
              policy.accepts(source, powerOK: safePower, unlocked: unlocked), AXIsProcessTrusted() else { return nil }
        return app
    }
    private func activate() {
        detach()
        guard let app = currentApp() else { return }
        pid = app.processIdentifier
        let target = pid, e = AXUIElementCreateApplication(pid)
        var listener: AXObserver?
        let callback: AXObserverCallback = { _, _, _, context in
            guard let context else { return }
            Unmanaged<ReadingMonitor>.fromOpaque(context).takeUnretainedValue().changed()
        }
        if AXObserverCreate(pid, callback, &listener) == .success, let listener {
            observer = listener
            CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(listener), .commonModes)
            worker.async { [weak self] in
                guard let self, target > 0, AXUIElementSetMessagingTimeout(e, 0.025) == .success else { return }
                let data = Unmanaged.passUnretained(self).toOpaque()
                for name in [kAXFocusedWindowChangedNotification, kAXLayoutChangedNotification, kAXSelectedRowsChangedNotification] {
                    AXObserverAddNotification(listener, e, name as CFString, data)
                }
            }
        }
        changed()
    }
    private func changed() {
        guard pending == nil, active == nil, pid > 0 else { return }
        let task = DispatchWorkItem { [weak self] in self?.sample() }
        pending = task
        let after = max(1.3, policy.nextSample - ProcessInfo.processInfo.systemUptime)
        DispatchQueue.main.asyncAfter(deadline: .now()+after, execute: task)
    }
    private func sample() {
        pending = nil
        guard let app = currentApp(), app.processIdentifier == pid, let id = app.bundleIdentifier,
              policy.reserve(now: ProcessInfo.processInfo.systemUptime) else { return }
        let screens = VisibleSample.displayBounds()
        let request = ReadingTask(), target = pid, version = epoch
        active = request
        worker.async { [weak self] in
            let result = autoreleasepool { VisibleSample.read(target, displays: screens, cancelled: request.stopped) }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.active === request else { return }
                self.active = nil
                guard let result, !request.stopped(), version == self.epoch,
                      let front = self.currentApp(), front.processIdentifier == target,
                      front.bundleIdentifier == id else { return }
                self.output(["event":"visibleWords","epoch":version,"bundleId":id,"terms":result.terms,"view":result.view])
            }
        }
    }
}
