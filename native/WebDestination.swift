import Foundation

// Only the matched label crosses the native boundary. No title, URL, tenant or recipient.
enum WebDestination {
    private static let browsers: Set<String> = [
        "com.apple.safari", "com.apple.safaritechnologypreview", "com.google.chrome",
        "com.google.chrome.canary", "company.thebrowser.browser", "org.mozilla.firefox",
        "com.brave.browser", "com.microsoft.edgemac", "com.vivaldi.vivaldi",
        "com.operasoftware.opera", "app.zen-browser.zen"
    ]
    private static let labels = [
        "mail.google.com": "gmail", "outlook.office.com": "outlook", "outlook.live.com": "outlook",
        "outlook.office365.com": "outlook", "app.slack.com": "slack",
        "teams.microsoft.com": "teams", "teams.cloud.microsoft": "teams",
        "web.whatsapp.com": "whatsapp", "web.telegram.org": "telegram", "discord.com": "discord",
        "docs.google.com": "docs", "www.notion.so": "notion", "notion.so": "notion",
        "www.overleaf.com": "overleaf", "chatgpt.com": "chatgpt", "claude.ai": "claude"
    ]
    static func isBrowser(_ bundle: String) -> Bool { browsers.contains(bundle.lowercased()) }
    static func recognize(_ document: String) -> String? {
        guard let url = URL(string: document), url.scheme?.lowercased() == "https",
              let host = url.host?.lowercased() else { return nil }
        return labels[host]
    }
}
