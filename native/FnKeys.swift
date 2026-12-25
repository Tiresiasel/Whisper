// Report only recognized gestures. Never forward key codes or typed characters.
struct FnKeyEvent {
    enum Edge: String { case begin, select, release, discard, cancel }
    let edge: Edge?
    let mode: String?
    let consume: Bool
    init(_ edge: Edge? = nil, _ mode: String? = nil, consume: Bool = false) {
        self.edge = edge
        self.mode = mode
        self.consume = consume
    }
}
struct FnKeys {
    private(set) var fnDown = false
    private(set) var mode: String?
    private var fnCaptured = false
    private var spaceDown = false
    private(set) var spaceCaptured = false
    private(set) var escapeCaptured = false
    private var leftShift = false

    mutating func reset(keepKeyUps: Bool = true) {
        let escape = escapeCaptured, space = spaceCaptured, fn = fnCaptured
        self = FnKeys()
        if keepKeyUps {
            escapeCaptured = escape
            spaceCaptured = space
            fnCaptured = fn
        }
    }
    private mutating func finishIfReleased(consume: Bool) -> FnKeyEvent {
        guard let selected = mode, !fnDown, !spaceCaptured, !leftShift else {
            return FnKeyEvent(consume: consume)
        }
        mode = nil
        return FnKeyEvent(.release, selected, consume: consume)
    }
    private mutating func discard(consume: Bool = false) -> FnKeyEvent {
        guard let selected = mode else { return FnKeyEvent(consume: consume) }
        mode = nil
        return FnKeyEvent(.discard, selected, consume: consume)
    }
    mutating func event(kind: String, key: Int64, down: Bool, shift: Bool, otherModifiers: Bool,
                        fnEnabled: Bool = true, escapeEnabled: Bool = false,
                        translateEnabled: Bool = true, askEnabled: Bool = true,
                        repeating: Bool = false) -> FnKeyEvent {
        // Keep repeats and matching key-ups private even if the action is disabled mid-chord.
        if key == 53 {
            if escapeCaptured {
                if kind == "up" { escapeCaptured = false }
                return FnKeyEvent(consume: true)
            }
            if kind == "down" && !repeating && !otherModifiers {
                if mode != nil {
                    escapeCaptured = true
                    return discard(consume: true)
                }
                if escapeEnabled && !fnDown && !down && !shift {
                    escapeCaptured = true
                    return FnKeyEvent(.cancel, consume: true)
                }
            }
        }
        if key == 49 {
            spaceDown = kind != "up"
            if spaceCaptured {
                if kind == "up" {
                    spaceCaptured = false
                    return finishIfReleased(consume: true)
                }
                return FnKeyEvent(consume: true)
            }
        }
        guard fnEnabled else { return FnKeyEvent() }

        if kind == "flags" && key == 63 {
            // Only physical Fn (63) starts a session. Arrow and function keys also set the Fn flag.
            if !down {
                fnDown = false
                let consume = fnCaptured
                fnCaptured = false
                return finishIfReleased(consume: consume)
            }
            if fnDown || mode != nil { return FnKeyEvent(consume: fnCaptured) }
            fnDown = true
            leftShift = shift && !otherModifiers
            guard !otherModifiers && !spaceDown && (!shift || translateEnabled) else { return FnKeyEvent() }
            fnCaptured = true
            mode = shift ? "translate" : "dictate"
            return FnKeyEvent(.begin, mode, consume: true)
        }
        if kind == "flags" && key == 56 { leftShift = shift }
        guard let selected = mode else { return FnKeyEvent() }
        if otherModifiers || (key == 60 && shift) { return discard() }
        if kind == "flags" && key == 56 {
            if !shift { return finishIfReleased(consume: false) }
            guard fnDown && translateEnabled && selected != "ask" else { return discard() }
            if selected == "translate" { return FnKeyEvent() }
            mode = "translate"
            return FnKeyEvent(.select, mode)
        }
        if kind == "down" {
            if key == 49 && askEnabled && fnDown && !shift && !repeating && selected == "dictate" {
                spaceCaptured = true
                mode = "ask"
                return FnKeyEvent(.select, mode, consume: true)
            }
            return discard()
        }
        return FnKeyEvent()
    }
}
