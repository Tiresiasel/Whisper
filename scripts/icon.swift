import AppKit
import Foundation

// macOS applies its own mask. Fill the corners to avoid a second light tile behind the W.
let source = NSImage(contentsOfFile: "resources/branding/WhisperDesk.png")!
let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)
NSGraphicsContext.current!.imageInterpolation = .high
NSColor.black.setFill()
NSRect(x: 0, y: 0, width: 1024, height: 1024).fill()
// The 1254 px master has about 63 px of transparent padding on each side.
let span = 1024.0 * 1254 / 1128
let inset = (1024 - span) / 2
source.draw(in: NSRect(x: inset, y: inset, width: span, height: span))
NSGraphicsContext.restoreGraphicsState()
try image.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
