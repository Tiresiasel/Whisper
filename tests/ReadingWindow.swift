// Only used by scripts/test-reading-window.mjs. No personal apps or profiles.
import AppKit

@main struct ReadingWindow {
    static func check(_ pid: pid_t, _ scenario: String) {
        guard let target = NSRunningApplication(processIdentifier: pid),
              target.bundleIdentifier == "local.whisper.SyntheticFixture", target.isActive,
              AXIsProcessTrusted() else { exit(2) }
        let start = ProcessInfo.processInfo.systemUptime
        let screens = VisibleSample.displayBounds()
        let sample = VisibleSample.read(pid, displays: screens, cancelled: { false })
        if scenario == "read" {
            guard let sample, Set(sample.terms) == Set(["Alice Chen","ByteWeave","HTML","周志华","供应链"]) else { exit(3) }
        } else if sample != nil { exit(4) }
        print("PASS", scenario, "elapsed ms", Int((ProcessInfo.processInfo.systemUptime - start) * 1000))
    }

    static func main() {
        if CommandLine.arguments.count == 3, let pid = Int32(CommandLine.arguments[1]) {
            check(pid, CommandLine.arguments[2])
            return
        }
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let w = NSWindow(contentRect: NSRect(x:0,y:0,width:550,height:210), styleMask:[.titled,.closable],
                         backing:.buffered, defer:false)
        w.title = "Whisper • SyntheticWindow"
        let label = NSTextField(labelWithString:"Alice Chen 与周志华讨论供应链，ByteWeave 支持 HTML。")
        label.frame = NSRect(x:22,y:130,width:505,height:35)
        w.contentView!.addSubview(label)
        let input = NSTextField(frame:NSRect(x:20,y:15,width:500,height:30))
        input.stringValue = "RSiena GWESP price_window"
        let hidden = NSTextField(labelWithString:"HiddenText")
        hidden.frame = NSRect(x:22,y:80,width:450,height:30)
        hidden.isHidden = true
        w.contentView!.addSubview(hidden)
        let off = NSTextField(labelWithString:"ClippedText")
        off.frame = NSRect(x:20,y:260,width:300,height:25)
        w.contentView!.addSubview(off)
        w.center()
        w.makeKeyAndOrderFront(nil)
        w.makeFirstResponder(nil)
        app.activate(ignoringOtherApps:true)
        DispatchQueue.global().async {
            while let action = readLine() {
                DispatchQueue.main.async {
                    switch action {
                    case "editing":
                        w.contentView!.addSubview(input)
                        w.makeFirstResponder(input)
                        input.currentEditor()?.selectedRange = NSRange(location: input.stringValue.utf16.count, length: 0)
                    case "moved":
                        input.currentEditor()?.selectedRange = NSRange(location: 0, length: 0)
                    case "protected":
                        input.stringValue = "password: SynthSecret"
                        w.makeFirstResponder(input)
                        input.selectText(nil)
                    case "sensitive":
                        input.removeFromSuperview()
                        w.makeFirstResponder(nil)
                        label.stringValue = "API Key • HiddenName"
                    default: app.terminate(nil)
                    }
                }
            }
            DispatchQueue.main.async { app.terminate(nil) }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+45) { app.terminate(nil) }
        app.run()
    }
}
