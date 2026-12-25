import Foundation

@main struct FnKeysTests {
    static func main() throws {
        try checkInstalledApps()
        checkSemanticMatch()
        precondition(WebDestination.isBrowser("com.google.Chrome"))
        precondition(!WebDestination.isBrowser("com.fake.Chrome"))
        precondition(WebDestination.recognize("https://mail.google.com/mail/u/0/#inbox/person") == "gmail")
        precondition(WebDestination.recognize("https://app.slack.com/client/example") == "slack")
        precondition(WebDestination.recognize("https://mail.google.com.example.org/") == nil)
        precondition(WebDestination.recognize("https://private.example.org/?redirect=app.slack.com") == nil)
        precondition(WebDestination.recognize("file:///Example/example/Desktop/Gmail") == nil)
        let example = ReadingTerms.extract(["Alice Chen 与周志华讨论供应链，ByteWeave 支持 HTML 与 bibliometrics。", "Alice Chen"])
        precondition(["Alice Chen", "周志华", "供应链", "ByteWeave", "HTML", "bibliometrics"].allSatisfy { example.contains($0) }, "missing names or technical vocabulary")
        precondition(Set(example).count == example.count)
        for control in ["AXTextField", "AXSecureTextField", "AXTextArea", "AXComboBox", "AXButton", "AXSearchField", "AXToolbar", "AXWebArea", "AXMenu", "AXLink", "AXUnknown"] {
            precondition(!ReadingTerms.mayVisit(control))
        }
        for secret in ["password", "token: example", "验证码", "API KEY", "银行卡", "One-Time Code", "sk-syntheticKey", "ghp_fakeExample", "0123456789", "api_secret"] {
            precondition(ReadingTerms.extract(["ByteWeave",secret]).isEmpty, "sensitive window")
        }
        for ordinary in ["File Edit View Window Help", "Open Save Close Share", "登录 搜索 复制", "https://ByteWeave.local/HTML", "/tmp/Names/Example", "alice@example.test", "`ByteWeave`"] {
            precondition(ReadingTerms.extract([ordinary]).isEmpty, "ignored user interface content")
        }
        precondition(ReadingTerms.extract((0..<50).map { "ExampleTool"+String(repeating:"a",count:$0) }).count<=24)
        let reader = "org.example.reader"
        var labels = ReadingLabels()
        precondition(labels.include("ByteWeave"))
        precondition(!labels.include("Password"+String(repeating:"a",count:480)))
        precondition(labels.words().isEmpty)
        var full = ReadingLabels()
        precondition(full.include("ByteWeave"))
        for _ in 0..<8 { precondition(full.include(String(repeating:"a ",count:240))) }
        precondition(!full.include("验证码"+String(repeating:"字",count:260)))
        precondition(full.words().isEmpty)
        var policy = ReadingPolicy()
        precondition(policy.source(reader) == nil)
        policy.configure([reader, "com.google.Chrome"])
        precondition(policy.source("org.example.Reader") == reader)
        precondition(policy.source("com.google.Chrome") == nil)
        precondition(policy.source("org.example.another") == nil)
        policy.configure([])
        precondition(policy.source("com.google.Chrome") == nil)
        precondition(!policy.accepts(reader, powerOK: true, unlocked: true))
        let blocked = try! String(contentsOfFile:"tests/blocked-bundles.txt", encoding:.utf8)
        for id in blocked.split(separator:"\n") {
            policy.configure([String(id)])
            precondition(!policy.accepts(String(id),powerOK:true,unlocked:true))
        }
        policy.configure([reader])
        precondition(policy.accepts(reader, powerOK:true,unlocked:true))
        precondition(!policy.accepts(reader, powerOK:false,unlocked:true))
        precondition(!policy.accepts(reader, powerOK:true,unlocked:false))
        precondition(!policy.accepts("org.example.another", powerOK:true,unlocked:true))
        precondition(policy.reserve(now:0))
        for i in 1..<30 { precondition(!policy.reserve(now:Double(i))) }
        precondition(policy.reserve(now:30))
        policy.configure([])
        precondition(!policy.accepts(reader, powerOK:true,unlocked:true))
        print("PASS: visible terms, sensitive input, app selection, 30-second cooldown and power guard")
        let passive = ReadingTerms.extract(["Review RSiena GWESP."])
        precondition(Set(passive) == Set(["RSiena", "GWESP"]))
        let topic = "用 RSiena 和 GWESP 分析 price_window 以及 camelCase。Snijders 与周志华讨论 SAOM。"
        let terms = ReadingTerms.extract([topic, "RSiena"], dictation: true)
        precondition(["RSiena", "GWESP", "price_window", "camelCase", "Snijders", "周志华", "SAOM"].allSatisfy(terms.contains))
        precondition(Set(terms).count == terms.count)
        let recipients = ReadingTerms.extract(["Dear Lisa and David", "Professor Lisa Green", "丽莎", "EmailOnly@example.org"], dictation: true)
        precondition(["Lisa", "David", "Lisa Green", "丽莎"].allSatisfy(recipients.contains))
        precondition(!recipients.contains("Dear Lisa") && !recipients.contains("EmailOnly"))
        let compounds = ReadingTerms.extract(["随机效应、竞争网络、回归模型、解释变量、描述分析、文献综述"], dictation: true)
        precondition(["随机效应", "竞争网络", "回归模型", "解释变量", "文献综述"].allSatisfy(compounds.contains), "\(compounds)")
        precondition(ReadingTerms.extract([topic]).isEmpty)
        precondition(ReadingTerms.extract((0..<80).map { "DemoAPI\($0)" }, dictation: true).count == 48)
        var editor = ReadingLabels()
        precondition(editor.include("RSiena"))
        precondition(editor.includeStatic(String(repeating: "demo ", count: 150), dictation: true))
        precondition(editor.words(dictation: true) == ["RSiena"])
        precondition(!editor.includeStatic(String(repeating: "demo ", count: 150) + "验证码", dictation: true))
        for secret in ["api_key", "Private Key", "验证码", "Password", "Bearer synthetic"] {
            precondition(ReadingTerms.extract([topic, secret], dictation: true).isEmpty)
        }
        for text in ["https://example.org/ByteWeave", "/tmp/ByteWeave", "ByteWeave@example.org"] {
            precondition(ReadingTerms.extract([text], dictation: true).isEmpty)
        }
        for id in blocked.split(separator:"\n").map(String.init) where !WebDestination.isBrowser(id) {
            precondition(!ContextTerms.allowed(id, name: "Demo"))
        }
        precondition(ContextTerms.allowed("com.openai.codex", name: "Codex"))
        precondition(ContextTerms.allowed("md.obsidian", name: "Obsidian"))
        let at = CFRange(location: 600, length: 0)
        let nearby = ContextTerms.span(at, size: 1200, visible: nil)
        precondition(nearby?.location == 280 && nearby?.length == 480)
        let visible = ContextTerms.span(at, size: 1200, visible: CFRange(location: 550, length: 80))
        precondition(visible?.location == 550 && visible?.length == 80)
        let selection = ContextTerms.span(CFRange(location: 600, length: 350), size: 1200, visible: nil)
        precondition(selection?.location == 470 && selection?.length == 480)
        precondition(ContextTerms.span(at, size: 600, visible: nil)?.location == 120)
        precondition(ContextTerms.span(at, size: 599, visible: nil) == nil)
        precondition(ContextTerms.span(at, size: 1200, visible: CFRange(location: 0, length: 80)) == nil)
        precondition(ContextTerms.span(CFRange(location: 1, length: Int.max), size: Int.max, visible: nil) == nil)
        precondition(ContextTerms.span(at, size: 1200, visible: CFRange(location: 1, length: Int.max)) == nil)
        print("PASS: transient terminology, sensitive context, windows, and UTF-16 cursor bounds")
        // A priority branch can displace the queued tail. The next insertion must
        // stay valid even when nothing fits, including Swift's empty insert.
        let cap = VisibleSample.nodeLimit
        for index in 1...cap {
            for count in 0...64 {
                let priority = Array(0..<count)
                for end in [index, cap] {
                    var queue = Array(repeating: -1, count: end)
                    let next = VisibleSample.insertNodes(priority, into: &queue, at: index)
                    precondition(next == min(index + count, cap), "Invalid sibling offset \(next) at \(index)")
                    precondition(queue.count == min(end + count, cap))
                    precondition(queue.prefix(index).allSatisfy { $0 == -1 })
                    precondition(queue[index..<next].elementsEqual(priority.prefix(cap - index)))
                    VisibleSample.insertNodes(next < cap ? [-2] : [], into: &queue, at: next)
                    precondition(queue.count <= cap && (next == cap || queue[next] == -2))
                }
            }
        }
        print("PASS: screen scan priority and sibling insertions respect the node limit")
        var keys = FnKeys()
        var events = [String]()
        @discardableResult func send(_ kind: String, _ key: Int64 = 63, _ fn: Bool = true, _ shift: Bool = false,
                                   other: Bool = false, enabled: Bool = true, esc: Bool = false, translate: Bool = true,
                                   ask: Bool = true, repeating: Bool = false) -> Bool {
            let result = keys.event(kind: kind, key: key, down: fn, shift: shift, otherModifiers: other,
                                    fnEnabled: enabled, escapeEnabled: esc,
                                    translateEnabled: translate, askEnabled: ask, repeating: repeating)
            if let edge = result.edge { events.append(edge.rawValue + (result.mode.map { " " + $0 } ?? "")) }
            return result.consume
        }
        func check(_ expected: [String], line: UInt = #line) {
            precondition(events == expected, "events \(events) != \(expected) at \(line)")
            events.removeAll()
        }
        precondition(send("flags"))
        check(["begin dictate"])
        precondition(send("flags"))
        check([])
        precondition(send("flags",63,false))
        check(["release dictate"])

        for shiftFirst in [true,false] {
            for releaseFnFirst in [true,false] {
                if shiftFirst { send("flags",56,false,true) }
                send("flags",63,true,shiftFirst)
                if !shiftFirst { send("flags",56,true,true) }
                check(shiftFirst ? ["begin translate"] : ["begin dictate","select translate"])
                if releaseFnFirst { send("flags",63,false,true) }
                else { send("flags",56,true,false) }
                check([])
                if releaseFnFirst { send("flags",56,false,false) }
                else { send("flags",63,false,false) }
                check(["release translate"])
            }
        }
        for releaseFnFirst in [true,false] {
            send("flags")
            precondition(send("down",49))
            precondition(send("down",49,repeating:true))
            check(["begin dictate","select ask"])
            if releaseFnFirst { send("flags",63,false) }
            else { precondition(send("up",49)) }
            check([])
            if releaseFnFirst { precondition(send("up",49,false)) }
            else { send("flags",63,false) }
            check(["release ask"])
            precondition(!send("down",49,false))
            precondition(!send("up",49,false))
        }
        for key: Int64 in [51,123,122,0] {
            send("flags")
            precondition(!send("down",key))
            send("flags",63,false)
            check(["begin dictate","discard dictate"])
        }
        send("flags")
        send("flags",60,true,true,other:true)
        send("flags",63,false,true)
        send("flags",60,false,false)
        check(["begin dictate","discard dictate"])
        send("flags",63,true,false,other:true)
        send("flags",63,false)
        send("down",123)
        send("flags",63,false)
        check([])
        send("flags")
        send("flags",55,true,false,other:true)
        precondition(!send("down",49,true,false,other:true))
        send("up",49,false)
        send("flags",63,false)
        check(["begin dictate","discard dictate"])
        send("flags")
        precondition(!send("down",49,ask:false))
        send("up",49)
        send("flags",63,false)
        check(["begin dictate","discard dictate"])
        send("flags",63,true,true,translate:false)
        send("flags",63,false)
        send("flags",56,false,false)
        check([])
        send("flags")
        send("flags",56,true,true,translate:false)
        send("flags",56,true,false)
        send("flags",63,false)
        check(["begin dictate","discard dictate"])

        for enabled in [false,true] {
            keys = FnKeys()
            precondition(!send("down",53,false,enabled:enabled))
            precondition(!send("down",53,false,enabled:enabled,esc:true,repeating:true))
            precondition(!send("up",53,false,enabled:enabled))
            precondition(!send("down",53,true,enabled:enabled,esc:true))
            precondition(!send("down",53,false,true,enabled:enabled,esc:true))
            precondition(!send("down",53,false,other:true,enabled:enabled,esc:true))
            precondition(send("down",53,false,enabled:enabled,esc:true))
            precondition(send("down",53,false,enabled:enabled,repeating:true))
            precondition(send("up",53,false,enabled:enabled))
            check(["cancel"])
        }
        send("flags")
        precondition(send("down",53,esc:true))
        precondition(send("up",53))
        send("flags",63,false)
        check(["begin dictate","discard dictate"])
        send("flags")
        send("down",49)
        keys.reset()
        precondition(send("up",49,false))
        send("flags",63,false)
        check(["begin dictate","select ask"])
        for (kind,key,down) in [("flags",Int64(63),true),("down",49,true),("up",49,true),("flags",63,false)] {
            precondition(!send(kind,key,down,enabled:false,esc:true))
        }
        check([])
        print("PASS: key-down, mode changes, both release orders, unrelated chords, disabled actions, repeats, Esc and reset")
    }
}
