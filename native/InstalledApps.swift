import Foundation

// Discovery inspects bundle metadata only. Never launch an app, query its
// windows, enumerate a user's documents or descend into nested app helpers.
enum InstalledApps {
    static let worker = DispatchQueue(label: "whisper.installed-apps", qos: .utility)
    static let roots = [
        URL(fileURLWithPath: "/Applications", isDirectory: true),
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications", isDirectory: true),
        URL(fileURLWithPath: "/System/Applications", isDirectory: true)
    ]

    static func identity(_ url: URL) -> [String: String]? {
        let files = FileManager.default
        guard url.pathExtension.lowercased() == "app",
              !url.deletingLastPathComponent().pathComponents.contains(where: { $0.lowercased().hasSuffix(".app") }),
              let bundle = Bundle(url: url), let id = bundle.bundleIdentifier, !id.isEmpty,
              let info = bundle.infoDictionary, info["CFBundlePackageType"] as? String == "APPL",
              let executable = bundle.executableURL, files.isExecutableFile(atPath: executable.path)
        else { return nil }
        for key in ["LSUIElement", "LSBackgroundOnly"] {
            if (info[key] as? NSNumber)?.boolValue == true || (info[key] as? NSString)?.boolValue == true { return nil }
        }
        // Screen out registered web browsers even if their bundle IDs are unfamiliar.
        for type in info["CFBundleURLTypes"] as? [[String: Any]] ?? [] {
            let schemes = type["CFBundleURLSchemes"] as? [String] ?? []
            if schemes.contains(where: { ["http", "https"].contains($0.lowercased()) }) { return nil }
        }
        let name = (bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)
            ?? (bundle.object(forInfoDictionaryKey: "CFBundleName") as? String)
            ?? url.deletingPathExtension().lastPathComponent
        return ["bundleId": id, "name": name, "path": url.path]
    }

    static func scan(in directories: [URL] = roots) -> [[String: String]] {
        var result = [[String: String]]()
        let keys: [URLResourceKey] = [.isPackageKey, .isSymbolicLinkKey]
        let keySet = Set(keys)
        for folder in directories {
            guard let items = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: keys,
                options: [.skipsHiddenFiles, .skipsPackageDescendants], errorHandler: { _, _ in true }) else { continue }
            for case let url as URL in items {
                guard let values = try? url.resourceValues(forKeys: keySet), values.isSymbolicLink != true else {
                    items.skipDescendants()
                    continue
                }
                if url.pathExtension.lowercased() == "app" {
                    items.skipDescendants()
                    if let app = identity(url) { result.append(app) }
                } else if values.isPackage == true || items.level >= 5 {
                    items.skipDescendants()
                }
            }
        }
        return result
    }
}
