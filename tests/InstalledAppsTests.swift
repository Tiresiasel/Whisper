import Foundation

// Two clean machines must not share an app list. Fixtures only expose
// bundle metadata and an executable bit; none of these apps are launched.
func checkInstalledApps() throws {
    let files = FileManager.default
    let base = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? files.removeItem(at: base) }
    let first = base.appendingPathComponent("A")
    let second = base.appendingPathComponent("B")
    func write(_ name: String, under root: URL, flags: [String: Any] = [:], working: Bool = true) throws -> URL {
        let app = root.appendingPathComponent(name + ".app")
        let folder = app.appendingPathComponent("Contents/MacOS")
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        var info: [String: Any] = ["CFBundleName": name, "CFBundleIdentifier": "org.example." + name,
                                   "CFBundleExecutable": "App", "CFBundlePackageType": "APPL"]
        info.merge(flags) { _, new in new }
        let data = try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0)
        try data.write(to: app.appendingPathComponent("Contents/Info.plist"))
        if working {
            let executable = folder.appendingPathComponent("App")
            try Data().write(to: executable)
            try files.setAttributes([.posixPermissions: 0o755], ofItemAtPath: executable.path)
        }
        return app
    }
    let existing = try write("Reader", under: first.appendingPathComponent("Utilities"), flags: ["CFBundleDisplayName":"Book Reader"])
    let helper = try write("Helper", under: existing.appendingPathComponent("Contents/Frameworks"))
    precondition(InstalledApps.identity(helper) == nil)
    _ = try write("Web", under: first, flags: ["CFBundleURLTypes": [["CFBundleURLSchemes":["HTTPS"]]]])
    _ = try write("Launcher", under: first, flags: ["LSUIElement":true])
    _ = try write("Background", under: first, flags: ["LSBackgroundOnly":"YES"])
    _ = try write("Broken", under: first, working: false)
    _ = try write("Framework", under: first, flags: ["CFBundlePackageType":"FMWK"])
    _ = try write("Other", under: second)
    try files.createSymbolicLink(at: first.appendingPathComponent("Redirect.app"), withDestinationURL: second.appendingPathComponent("Other.app"))
    let local = InstalledApps.scan(in: [first])
    precondition(local.count == 1 && local[0]["name"] == "Book Reader" && local[0]["bundleId"] == "org.example.Reader")
    precondition(InstalledApps.scan(in: [second]).compactMap { $0["name"] } == ["Other"])
    try files.removeItem(at: existing)
    precondition(InstalledApps.identity(existing) == nil && InstalledApps.scan(in: [first]).isEmpty)
    print("PASS: per-Mac discovery, nested apps, background agents, symlinks and uninstall")
}
