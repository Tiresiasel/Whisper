import AppKit
import ApplicationServices
import Foundation
import CoreAudio

func emit(_ value: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: value), let text = String(data: data, encoding: .utf8) { print(text); fflush(stdout) }
}
func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
    var value: CFTypeRef?; guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }; return value
}
func focusedElement(_ pid: pid_t) -> AXUIElement? {
    guard pid > 0 else { return nil }
    let app = AXUIElementCreateApplication(pid)
    guard let raw = attribute(app, kAXFocusedUIElementAttribute), CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
    return (raw as! AXUIElement)
}
func isSecure(_ element: AXUIElement?) -> Bool {
    guard let e = element else { return false }
    return (attribute(e, kAXSubroleAttribute) as? String) == kAXSecureTextFieldSubrole
}
func selectedRange(_ element: AXUIElement) -> CFRange? {
    guard let raw = attribute(element, kAXSelectedTextRangeAttribute),
          CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
    var range = CFRange()
    guard AXValueGetValue(raw as! AXValue, .cfRange, &range),
          range.location >= 0, range.length >= 0 else { return nil }
    return range
}
// The focus handle, caret offsets and secure-field flag are needed for
// ordinary paste. All content reads require a separate granted source.
var capturedReader: String?
func context(capture: Bool, includeSelection: Bool, captureTerms: Bool,
             readers: [String]) -> [String: Any] {
    let app = NSWorkspace.shared.frontmostApplication
    let pid = app?.processIdentifier ?? 0
    var policy = ReadingPolicy()
    policy.configure(readers)
    let bundle = app?.bundleIdentifier ?? ""
    let requested = policy.source(bundle)
    let snapshot = capture && captureTerms && requested != nil ? ContextTerms.snapshot(pid) : nil
    let element = snapshot?.focus ?? focusedElement(pid)
    let secure = isSecure(element)
    var result: [String: Any] = ["pid": pid, "bundleId": app?.bundleIdentifier ?? "", "appName": app?.localizedName ?? "", "trusted": AXIsProcessTrusted(), "secure": secure, "selection": ""]
    if capture {
        // One AX snapshot supplies the secure flag, selection, and paste target.
        insertion = nil
        capturedElement = secure ? nil : element
        capturedWindow = secure ? nil : snapshot?.window
        capturedRange = capturedElement.flatMap(selectedRange)
        capturedToken = UUID().uuidString
        result["targetToken"] = capturedToken
        result["hasSelection"] = (capturedRange?.length ?? 0) > 0
        capturedReader = nil
        if let source = requested, capturedElement != nil,
           ContextTerms.allowed(bundle, name: app?.localizedName ?? "") {
            capturedReader = source
        }
        result["reader"] = capturedReader ?? ""
        if includeSelection, let original = capturedElement, capturedReader != nil,
           let selection = attribute(original, kAXSelectedTextAttribute) as? String {
            result["selectionTruncated"] = selection.utf16.count > 16000
            result["selection"] = String(selection.prefix(16000))
        }
    }
    return result
}
var pasteBusy = false
var capturedElement: AXUIElement?
var capturedWindow: AXUIElement?
var capturedRange: CFRange?
var capturedToken = ""
func matchesTarget(_ pid: pid_t, _ original: AXUIElement, _ range: CFRange?) -> Bool {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
          let current = focusedElement(pid), CFEqual(current, original), !isSecure(current) else { return false }
    // Some editors do not expose offsets. Reject a change or loss of a previously known selection.
    guard let range else { return true }
    guard let now = selectedRange(current) else { return false }
    return now.location == range.location && now.length == range.length
}
func verifyInsertion(_ text: String, at range: CFRange?, in element: AXUIElement, pid: pid_t) -> Bool {
    guard let range, range.location <= Int.max - text.utf16.count,
          matchesTarget(pid, element, CFRange(location: range.location + text.utf16.count, length: 0)) else { return false }
    // Query only the inserted span. Unsupported AX editors are unverified, never retried.
    var span = CFRange(location: range.location, length: text.utf16.count)
    var result: CFTypeRef?
    guard let parameter = AXValueCreate(.cfRange, &span),
          AXUIElementCopyParameterizedAttributeValue(element, kAXStringForRangeParameterizedAttribute as CFString, parameter, &result) == .success else { return false }
    return (result as? String) == text
}
// User opt-in. Limit the check to a verified insertion in the same text control.
// No keystrokes, whole-field reads, clipboard fallback or monitoring of later fields.
struct Insertion {
    let token: String
    let pid: pid_t
    let element: AXUIElement
    let range: CFRange
    let characters: Int
    let journal: Bool
    let time: TimeInterval
}
var insertion: Insertion?
func editedSpan(token: String) -> String? {
    guard let saved = insertion, token == saved.token, token == capturedToken,
          ProcessInfo.processInfo.systemUptime - saved.time <= (saved.journal ? 120 : 15),
          let focused = focusedElement(saved.pid), CFEqual(focused,saved.element),
          NSWorkspace.shared.frontmostApplication?.processIdentifier == saved.pid,
          !isSecure(focused), capturedReader != nil, let caret = selectedRange(focused), (saved.journal || caret.length == 0),
          let size = attribute(focused,kAXNumberOfCharactersAttribute) as? Int else { return nil }
    let change = size - saved.characters
    guard saved.journal || abs(change) <= 32 else { return nil }
    let length = saved.range.length + change, start = saved.range.location
    guard length > 0, length <= (saved.journal ? 64000 : 4000), start <= size - length,
          caret.location >= start, caret.location + caret.length <= start + length else { return nil }
    var span = CFRange(location:start,length:length)
    var raw: CFTypeRef?
    guard let parameter = AXValueCreate(.cfRange,&span),
          AXUIElementCopyParameterizedAttributeValue(focused,kAXStringForRangeParameterizedAttribute as CFString,parameter,&raw) == .success,
          let text = raw as? String, text.utf16.count == length else { return nil }
    return text
}
var mutedDevice: AudioDeviceID?
var previousMute: UInt32 = 0
func muteAddress() -> AudioObjectPropertyAddress { AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyMute, mScope: kAudioDevicePropertyScopeOutput, mElement: kAudioObjectPropertyElementMain) }
func restoreMute() {
    guard let device = mutedDevice else { return }; mutedDevice = nil
    var address = muteAddress(), current: UInt32 = 0, size = UInt32(MemoryLayout<UInt32>.size)
    if AudioObjectGetPropertyData(device, &address, 0, nil, &size, &current) == noErr && current == 1 { _ = AudioObjectSetPropertyData(device, &address, 0, nil, size, &previousMute) }
}
func muteOutput() -> Bool {
    if mutedDevice != nil { return true }
    var device = AudioDeviceID(0), size = UInt32(MemoryLayout<AudioDeviceID>.size)
    var output = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultOutputDevice, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &output, 0, nil, &size, &device) == noErr else { return false }
    var address = muteAddress(), value: UInt32 = 0; size = UInt32(MemoryLayout<UInt32>.size)
    guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, &value) == noErr else { return false }
    previousMute = value; var mute: UInt32 = 1
    guard AudioObjectSetPropertyData(device, &address, 0, nil, size, &mute) == noErr else { return false }
    mutedDevice = device; return true
}
let readingMonitor = ReadingMonitor(output: emit)
var fnTap: CFMachPort?
var fnSource: CFRunLoopSource?
var fnKeys = FnKeys()
var fnEnabled = false
var removedShortcuts = Set<String>()
var escapeJobId: String?
// Custom shortcuts need only a temporary Esc tap. Do not reset Fn midway through a chord.
@discardableResult func syncTap() -> Bool {
    if !fnEnabled && escapeJobId == nil && !fnKeys.escapeCaptured {
        if let tap = fnTap { CGEvent.tapEnable(tap: tap, enable: false); CFMachPortInvalidate(tap); fnTap = nil }
        if let source = fnSource { CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes); fnSource = nil }
        fnKeys = FnKeys()
        return true
    }
    if let tap = fnTap, CFMachPortIsValid(tap) {
        CGEvent.tapEnable(tap: tap, enable: true)
        return true
    }
    if let source = fnSource { CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes); fnSource = nil }
    let mask = (CGEventMask(1) << CGEventType.flagsChanged.rawValue) | (CGEventMask(1) << CGEventType.keyDown.rawValue) | (CGEventMask(1) << CGEventType.keyUp.rawValue)
    guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: { _, type, event, _ in
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if fnKeys.mode != nil { emit(["event": "shortcut", "edge": "reset"]) }
            fnKeys.reset(keepKeyUps: false)
            DispatchQueue.main.async { syncTap() }
            return Unmanaged.passUnretained(event)
        }
        let key = event.getIntegerValueField(.keyboardEventKeycode)
        let result = fnKeys.event(
            kind: type == .flagsChanged ? "flags" : type == .keyDown ? "down" : "up",
            key: key, down: event.flags.contains(.maskSecondaryFn), shift: event.flags.contains(.maskShift),
            otherModifiers: !event.flags.intersection([.maskControl, .maskAlternate, .maskCommand]).isEmpty || (event.flags.contains(.maskShift) && CGEventSource.keyState(.combinedSessionState, key: 60)),
            fnEnabled: fnEnabled, escapeEnabled: escapeJobId != nil,
            translateEnabled: !removedShortcuts.contains("translate"), askEnabled: !removedShortcuts.contains("ask"),
            repeating: event.getIntegerValueField(.keyboardEventAutorepeat) != 0
        )
        if result.edge == .cancel {
            if let id = escapeJobId {
                escapeJobId = nil
                emit(["event": "cancel", "jobId": id])
            }
        } else if let edge = result.edge, let mode = result.mode {
            emit(["event": "shortcut", "mode": mode, "edge": edge.rawValue, "at": event.timestamp / 1_000_000])
        }
        if key == 53 && type == .keyUp && result.consume && !fnEnabled {
            DispatchQueue.main.async { syncTap() }
        }
        if result.consume { return nil }
        return Unmanaged.passUnretained(event)
    }, userInfo: nil) else { return false }
    fnTap = tap; let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0); fnSource = source
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes); CGEvent.tapEnable(tap: tap, enable: true); return true
}
// Keep only the last regular app identity in memory so Settings can open on
// the target that was active before Whisper. No AX calls or window contents.
private var writingTarget = [String: String]()
private var writingTargetObserver: NSObjectProtocol?
func rememberWritingTarget(_ app: NSRunningApplication?) {
    guard let app, app.processIdentifier != getppid(), app.activationPolicy == .regular,
          let id = app.bundleIdentifier, !id.isEmpty else { return }
    writingTarget = ["bundleId": id, "name": app.localizedName ?? id]
}
func trackWritingTarget() {
    guard writingTargetObserver == nil else { return }
    let workspace = NSWorkspace.shared
    rememberWritingTarget(workspace.frontmostApplication)
    writingTargetObserver = workspace.notificationCenter.addObserver(
        forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
    ) { event in
        rememberWritingTarget(event.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)
    }
}
func handle(_ request: [String: Any]) {
    let id = request["id"] as? String ?? ""
    func reply(_ result: [String: Any]) { emit(["id": id, "result": result]) }
    switch request["command"] as? String {
    case "prepareDictations":
        SemanticMatch.prepare(request["candidates"] as? [String] ?? []) { reply([:]) }
    case "scoreDictations":
        guard let text = request["text"] as? String, let candidates = request["candidates"] as? [String] else {
            reply([:]); return
        }
        SemanticMatch.score(text, candidates: candidates) { reply(["scores": $0]) }
    case "context":
        reply(context(capture: request["capture"] as? Bool == true,
                      includeSelection: request["includeSelection"] as? Bool == true,
                      captureTerms: request["captureTerms"] as? Bool == true,
                      readers: request["readers"] as? [String] ?? []))
    case "revokeReads":
        let allowed = Set((request["readers"] as? [String] ?? []).map { $0.lowercased() })
        if let current = capturedReader, !allowed.contains(current) {
            capturedReader = nil; capturedWindow = nil; insertion = nil
        }
        reply([:])
    case "contextTerms":
        guard let token = request["targetToken"] as? String, token == capturedToken,
              let pid = request["pid"] as? Int32, pid > 0,
              let original = capturedElement, let window = capturedWindow, capturedReader != nil,
              let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier == pid,
              !front.isHidden, let bundle = front.bundleIdentifier,
              ContextTerms.allowed(bundle, name: front.localizedName ?? "") else {
            reply(["terms": [String]()]); return
        }
        capturedWindow = nil // Only one request per confirmed dictation.
        let selection = capturedRange
        let deadline = ProcessInfo.processInfo.systemUptime + ContextTerms.budget
        ContextTerms.worker.async {
            let terms = autoreleasepool {
                ContextTerms.read(pid: pid, browser: WebDestination.isBrowser(bundle), original: original,
                                  window: window, selection: selection, deadline: deadline)
            }
            DispatchQueue.main.async {
                let front = NSWorkspace.shared.frontmostApplication
                let valid = token == capturedToken && capturedReader != nil && front?.processIdentifier == pid && front?.bundleIdentifier == bundle
                reply(["terms": valid ? terms : []])
            }
        }
    case "installedReadingApps", "readingAppIdentities":
        // Paths are supplied only by the main process, from the scan or
        // the native app picker. Recheck each bundle just before granting.
        let paths = request["paths"] as? [String]
        let scan = request["command"] as? String == "installedReadingApps"
        InstalledApps.worker.async {
            let apps = scan ? InstalledApps.scan() :
                (paths ?? []).prefix(16).compactMap { InstalledApps.identity(URL(fileURLWithPath: $0)) }
            DispatchQueue.main.async { reply(["apps": apps]) }
        }
    case "watchWritingTarget":
        trackWritingTarget()
        reply([:])
    case "writingTarget":
        reply(writingTarget)
    case "appIdentity":
        guard let path = request["path"] as? String, path.hasSuffix(".app"), let bundle = Bundle(path: path), let bundleId = bundle.bundleIdentifier else { reply([:]); return }
        let name = (bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String) ?? (bundle.object(forInfoDictionaryKey: "CFBundleName") as? String) ?? URL(fileURLWithPath: path).deletingPathExtension().lastPathComponent
        reply(["bundleId": bundleId, "name": name])
    case "readerIcons":
        var images = [String: String]()
        for id in (request["bundleIds"] as? [String] ?? []).prefix(16) {
            guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { continue }
            let source = NSWorkspace.shared.icon(forFile: url.path)
            let size = NSSize(width: 48, height: 48)
            let image = NSImage(size: size)
            image.lockFocus()
            source.draw(in: NSRect(origin: .zero, size: size))
            image.unlockFocus()
            if let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
               let png = rep.representation(using: .png, properties: [:]) {
                images[id] = "data:image/png;base64," + png.base64EncodedString()
            }
        }
        reply(images)
    case "appNames":
        var names: [String: String] = [:]
        for id in (request["bundleIds"] as? [String] ?? []).prefix(300) {
            if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id), let bundle = Bundle(url: url) {
                names[id] = (bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String) ?? (bundle.object(forInfoDictionaryKey: "CFBundleName") as? String) ?? url.deletingPathExtension().lastPathComponent
            }
        }
        reply(names)
    case "readingSources":
        let enabled = readingMonitor.configure(request["apps"] as? [String] ?? [], epoch: request["epoch"] as? String ?? "",
                                               until: request["until"] as? Double ?? 0)
        reply(["enabled": enabled])
    case "fn":
        let enabled = request["enabled"] as? Bool ?? false
        let removed = Set(request["removed"] as? [String] ?? [])
        if enabled != fnEnabled || removed != removedShortcuts {
            if fnKeys.mode != nil { emit(["event": "shortcut", "edge": "reset"]) }
            fnKeys.reset()
        }
        removedShortcuts = removed
        fnEnabled = enabled
        let ready = syncTap()
        if !ready { fnEnabled = false }
        reply(["enabled": ready])
    case "escape":
        let jobId = request["jobId"] as? String ?? ""
        escapeJobId = request["enabled"] as? Bool == true && !jobId.isEmpty ? jobId : nil
        readingMonitor.pause(escapeJobId != nil)
        if !syncTap() { escapeJobId = nil }
        reply(["enabled": escapeJobId != nil])
    case "mute": reply(["muted": muteOutput()])
    case "restoreMute": restoreMute(); reply(["restored": true])
    case "accessibilityStatus":
        // A settings refresh must not inspect the foreground app or its input field.
        let action = CFPreferencesCopyAppValue("AppleFnUsageType" as CFString, "com.apple.HIToolbox" as CFString) as? NSNumber
        reply(["trusted": AXIsProcessTrusted(), "fnSwitchesInput": action?.intValue == 1])
    case "permission":
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        reply(["trusted": AXIsProcessTrustedWithOptions(options)])
    case "selectionForTarget":
        // Read a selection only after a real Ask shortcut has been committed.
        guard let token = request["targetToken"] as? String, token == capturedToken,
              let pid = request["pid"] as? Int32, let target = capturedElement,
              capturedReader != nil, matchesTarget(pid, target, capturedRange) else {
            reply(["matched": false]); return
        }
        let selected = attribute(target, kAXSelectedTextAttribute) as? String ?? ""
        reply(["matched": true, "selection": String(selected.prefix(16000)),
               "selectionTruncated": selected.utf16.count > 16000,
               "hasSelection": !selected.isEmpty || (capturedRange?.length ?? 0) > 0])
    case "editedSpan":
        if let token = request["targetToken"] as? String, let text = editedSpan(token:token) {
            reply(["text":text])
        } else { reply([:]) }
    case "copyLocal":
        guard !pasteBusy, let text = request["text"] as? String, text.utf16.count <= 500000 else { reply(["copied": false]); return }
        let board = NSPasteboard.general
        board.prepareForNewContents(with: .currentHostOnly)
        reply(["copied": board.setString(text, forType: .string)])
    case "paste":
        guard !pasteBusy, AXIsProcessTrusted(), let text = request["text"] as? String,
              !text.isEmpty, text.utf8.count <= 1_000_000, let pid = request["pid"] as? Int32, pid > 0,
              let token = request["targetToken"] as? String, token == capturedToken,
              let original = capturedElement, matchesTarget(pid, original, capturedRange) else {
            reply(["pasted": false, "reason": "输入位置已变化，或没有可用的输入框。"]); return
        }
        let range = capturedRange
        let source = CGEventSource(stateID: .combinedSessionState)
        guard let down = CGEvent(keyboardEventSource: source, virtualKey: 9, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: 9, keyDown: false) else {
            reply(["pasted": false, "reason": "无法发送粘贴指令。"]); return
        }
        let board = NSPasteboard.general
        let initialCount = board.changeCount
        let saved = (board.pasteboardItems ?? []).map { item -> [NSPasteboard.PasteboardType: Data] in
            var data: [NSPasteboard.PasteboardType: Data] = [:]; for type in item.types { if let value = item.data(forType: type) { data[type] = value } }; return data
        }
        func restoreBoard(ifUnchanged count: Int) {
            guard board.changeCount == count else { return }
            let items = saved.map { values -> NSPasteboardItem in
                let item = NSPasteboardItem()
                for (type, data) in values { item.setData(data, forType: type) }
                return item
            }
            board.prepareForNewContents(with: .currentHostOnly)
            if !items.isEmpty { board.writeObjects(items) }
        }
        // A lazy pasteboard provider may take time. Recheck focus and clipboard before overwriting it.
        guard matchesTarget(pid, original, range), board.changeCount == initialCount else {
            reply(["pasted": false, "reason": "输入位置或剪贴板已变化。"]); return
        }
        let cleared = board.prepareForNewContents(with: .currentHostOnly)
        guard board.setString(text, forType: .string) else {
            restoreBoard(ifUnchanged: cleared)
            reply(["pasted": false, "reason": "无法写入剪贴板。"]); return
        }
        let count = board.changeCount
        pasteBusy = true
        down.flags = .maskCommand; up.flags = .maskCommand
        down.postToPid(pid); up.postToPid(pid)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
            restoreBoard(ifUnchanged: count)
            pasteBusy = false
            let verified = token == capturedToken && capturedReader != nil && verifyInsertion(text, at: range, in: original, pid: pid)
            let journal = request["journal"] as? Bool == true
            if verified, request["checkCorrections"] as? Bool == true, let start = range?.location,
               text.utf16.count <= (journal ? 64000 : 4000), token == capturedToken,
               let size = attribute(original,kAXNumberOfCharactersAttribute) as? Int {
                insertion = Insertion(token:token, pid:pid, element:original, range:CFRange(location:start,length:text.utf16.count), characters:size, journal:journal, time:ProcessInfo.processInfo.systemUptime)
                DispatchQueue.main.asyncAfter(deadline:.now()+(journal ? 120 : 15)) {
                    if insertion?.token == token { insertion = nil }
                }
            }
            reply(["pasted":true,"verified":verified])
        }
    default: reply(["error": "Unknown command"])
    }
}
@main struct WhisperNativeMain {
static func main() {
if CommandLine.arguments.dropFirst().first == "--provider-credential" {
    ProviderCredential.run(Array(CommandLine.arguments.dropFirst(2)))
}
if CommandLine.arguments.dropFirst().first == "--review-zh" { MandarinReview.run() }
DispatchQueue.global().async {
    while let line = readLine() { guard let data = line.data(using: .utf8), let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }; DispatchQueue.main.async { handle(request) } }
    DispatchQueue.main.async { restoreMute(); exit(0) }
}
RunLoop.main.run()
}
}
