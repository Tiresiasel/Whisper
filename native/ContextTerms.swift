import AppKit
import ApplicationServices

// A single dictation, identified by the existing paste target token. No
// observers, background polling, screenshots, pasteboard or whole-field reads.
enum ContextTerms {
    static let worker = DispatchQueue(label: "whisper.dictation-terms", qos: .userInitiated)
    static let budget: TimeInterval = 0.300

    // Replace the existing focus query with one batched call. Only handles are
    // captured here. A failed batch falls back to the ordinary paste path.
    static func snapshot(_ pid: pid_t) -> (focus: AXUIElement, window: AXUIElement)? {
        guard pid > 0 else { return nil }
        let app = AXUIElementCreateApplication(pid)
        var raw: CFArray?
        let keys = [kAXFocusedUIElementAttribute, kAXFocusedWindowAttribute]
        guard AXUIElementSetMessagingTimeout(app, 0.025) == .success,
              AXUIElementCopyMultipleAttributeValues(app, keys as CFArray, [], &raw) == .success,
              let values = raw as? [AnyObject], values.count == 2,
              values.allSatisfy({ CFGetTypeID($0) == AXUIElementGetTypeID() }) else { return nil }
        return (values[0] as! AXUIElement, values[1] as! AXUIElement)
    }

    static func allowed(_ bundle: String, name: String) -> Bool {
        guard !bundle.isEmpty, bundle.utf8.count <= 120, !name.isEmpty,
              name.range(of: "密码|钥匙串|银行|钱包|终端|远程桌面", options: .regularExpression) == nil else { return false }
        // For browsers, the worker additionally checks the recognized HTTPS
        // destination before reading just the focused control, never the page.
        return WebDestination.isBrowser(bundle) ||
            !ReadingTerms.found(ReadingPolicy.excluded, bundle + " " + name)
    }

    private static func unlocked() -> Bool {
        guard let session = CGSessionCopyCurrentDictionary() as? [String:Any] else { return false }
        return session["CGSSessionScreenIsLocked"] as? Bool != true && session["kCGSessionOnConsoleKey"] as? Bool != false
    }

    private static func displays() -> [CGRect] {
        var ids = [CGDirectDisplayID](repeating: 0, count: 16), count: UInt32 = 0
        guard CGGetActiveDisplayList(UInt32(ids.count), &ids, &count) == .success else { return [] }
        return ids.prefix(Int(count)).map(CGDisplayBounds)
    }

    // AX ranges use UTF-16 offsets. Keep a selection, or favor preceding text
    // around a caret, clipped to the visible range where the editor exposes it.
    static func span(_ selection: CFRange, size: Int, visible: CFRange?) -> CFRange? {
        let start = selection.location, length = selection.length
        guard size > 0, start >= 0, start <= size, length >= 0, length <= size - start else { return nil }
        var low = 0, high = size
        if let visible {
            guard visible.location >= 0, visible.location <= size, visible.length > 0,
                  visible.length <= size - visible.location else { return nil }
            low = visible.location
            high = low + visible.length
        }
        guard start >= low, start <= high else { return nil }
        let count = min(480, high - low)
        let location = max(low, min(start - min(320, max(0, count - length)), high - count))
        return CFRange(location: location, length: count)
    }

    private static func range(_ element: AXUIElement, _ key: String) -> CFRange? {
        guard let raw = VisibleSample.value(element, key), CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
        var value = CFRange()
        return AXValueGetValue(raw as! AXValue, .cfRange, &value) ? value : nil
    }

    private static func nearby(_ focus: AXUIElement, _ selection: CFRange) -> String? {
        guard selection.location >= 0, selection.length >= 0, selection.length <= Int.max - selection.location else { return nil }
        let size = VisibleSample.value(focus, kAXNumberOfCharactersAttribute) as? Int
            ?? (selection.location + selection.length)
        let visible = range(focus, kAXVisibleCharacterRangeAttribute)
        guard var slice = span(selection, size: size, visible: visible) else { return nil }
        var raw: CFTypeRef?
        guard let parameter = AXValueCreate(.cfRange, &slice),
              AXUIElementCopyParameterizedAttributeValue(focus, kAXStringForRangeParameterizedAttribute as CFString,
                                                         parameter, &raw) == .success,
              let text = raw as? String, text.utf16.prefix(481).count == slice.length else { return nil }
        return text
    }

    private static func safe(_ element: AXUIElement, pid: pid_t) -> Bool {
        var owner: pid_t = 0
        return AXUIElementGetPid(element, &owner) == .success && owner == pid &&
            AXUIElementSetMessagingTimeout(element, 0.025) == .success
    }

    private static func destination(_ window: AXUIElement) -> String? {
        let raw = VisibleSample.value(window, kAXDocumentAttribute)
        let address = (raw as? URL)?.absoluteString ?? (raw as? String)
        return address.flatMap(WebDestination.recognize)
    }

    static func read(pid: pid_t, browser: Bool, original: AXUIElement, window: AXUIElement,
                     selection: CFRange?, deadline: TimeInterval) -> [String] {
        let app = AXUIElementCreateApplication(pid)
        func expired() -> Bool { ProcessInfo.processInfo.systemUptime > deadline }
        func target() -> (AXUIElement, AXUIElement, String)? {
            guard !expired(), VisibleSample.value(app, kAXFrontmostAttribute) as? Bool == true,
                  let current = VisibleSample.element(app, kAXFocusedWindowAttribute), CFEqual(current, window),
                  safe(current, pid: pid), VisibleSample.value(current, kAXMinimizedAttribute) as? Bool != true,
                  let focus = VisibleSample.element(app, kAXFocusedUIElementAttribute), CFEqual(focus, original),
                  safe(focus, pid: pid), let role = VisibleSample.value(focus, kAXRoleAttribute) as? String,
                  VisibleSample.value(focus, "AXHidden") as? Bool != true else { return nil }
            var subrole: CFTypeRef?
            let status = AXUIElementCopyAttributeValue(focus, kAXSubroleAttribute as CFString, &subrole)
            guard [.success, .attributeUnsupported, .noValue].contains(status),
                  subrole as? String != kAXSecureTextFieldSubrole, subrole as? String != kAXSearchFieldSubrole else { return nil }
            if let selection {
                guard let now = range(focus, kAXSelectedTextRangeAttribute), now.location == selection.location,
                      now.length == selection.length else { return nil }
            }
            return (focus, current, role)
        }
        guard !expired(), AXIsProcessTrusted(), unlocked(), AXUIElementSetMessagingTimeout(app, 0.025) == .success,
              let (focus, current, role) = target() else { return [] }
        let editor = role == kAXTextFieldRole || role == kAXTextAreaRole
        let web = browser ? destination(current) : nil
        guard browser ? (web != nil && editor) : (editor || ReadingTerms.mayVisit(role) || role == "AXWebArea") else { return [] }
        var labels = ReadingLabels()
        if editor {
            for key in [kAXPlaceholderValueAttribute, kAXTitleAttribute, kAXDescriptionAttribute] {
                guard !expired() else { return [] }
                if let label = VisibleSample.value(focus, key) as? String,
                   label.utf16.prefix(481).count > 480 || ReadingTerms.sensitive(label) { return [] }
            }
            if let selection, let text = nearby(focus, selection) {
                guard !ReadingTerms.sensitive(text) else { return [] }
                for line in text.split(whereSeparator: { $0.isNewline }) {
                    guard labels.include(String(line)) else { return [] }
                }
            }
        }
        if !browser {
            guard !expired(), VisibleSample.scan(pid, window: current, displays: displays(), labels: &labels,
                                                 deadline: deadline, dictation: true, editor: focus, cancelled: expired) else { return [] }
        }
        guard !labels.isEmpty, !expired() else { return [] }
        let words = labels.words(dictation: true)
        guard !words.isEmpty, let (_, latest, latestRole) = target(), latestRole == role,
              !browser || destination(latest) == web, !expired(), unlocked() else { return [] }
        return words
    }
}
