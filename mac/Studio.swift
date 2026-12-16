// Studio.app: a small native window around Studio's page, with its own Dock icon. It starts
// the server when it is not running, and leaves it running on quit, as the menu uses it too.
// With --login it is Studio's login item instead, and starts the services. setup.sh builds it
// with swiftc, with no Xcode project.

import Cocoa
import WebKit



// ------------------------------------------------------------------ config ---

let PORT  = "9900"
let HOME  = URL(string: "http://localhost:\(PORT)/")!
let FRAME = "StudioMain"

// Where Studio is, which setup.sh writes into the app's Info.plist.
let STUDIO_DIR = ProcessInfo.processInfo.environment["STUDIO_DIR"] ?? ""

// Where node is, as the app starts with the Mac's bare PATH.
let PATHS = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

// The window's color before the page paints: the page's --bg, in light and in dark mode.
let BACKGROUND = NSColor(name: nil) { appearance in
    if appearance.bestMatch(from: [ .aqua, .darkAqua ]) == .darkAqua {
        return NSColor(red: 0x1a / 255.0, green: 0x1b / 255.0, blue: 0x26 / 255.0, alpha: 1)
    }
    return NSColor(red: 0xe1 / 255.0, green: 0xe2 / 255.0, blue: 0xe7 / 255.0, alpha: 1)
}

// STUDIO_SNAPSHOT=/path.png saves a picture of the page and quits, to test the layout.
let SNAPSHOT = ProcessInfo.processInfo.environment["STUDIO_SNAPSHOT"]

// Runs in the page before its own script: marks it as inside the app, so the sidebar makes
// room for the window buttons. The page covers the hidden title bar, so it says when a press
// lands where a title bar would move the window: the page's header and the sidebar's top, off
// any button, tab or field.
let BRIDGE = """
    document.documentElement.classList.add("native");

    document.addEventListener("mousedown", (event) => {
        const spot = event.target.closest?.(".page-head, .brand, .sidebar");
        const busy = "a, button, input, select, textarea, label, [tabindex], [contenteditable]";
        if (event.button === 0 && spot && !event.target.closest(busy)
            && (!spot.matches(".sidebar") || event.clientY < 40)) {
            event.preventDefault();
            webkit.messageHandlers.studio.postMessage("drag");
        }
    });
    """

// Shown when the server doesn't answer after a while.
let NO_SERVER = """
    <body style="margin:0; height:90vh; display:grid; place-items:center;
        background:#1a1b26; color:#c0caf5; font:14px -apple-system">
        <div style="text-align:center">
            <p>Studio's server isn't running on port \(PORT).</p>
            <p style="color:#828bb8">
                Run <code>backend/main.js</code> in the Studio folder, then reload with ⌘R.
            </p>
        </div>
    </body>
    """



// ------------------------------------------------------------------- start ---

// Studio's login item runs the app as `Studio --login <brew>`, so macOS names it Studio and not
// the shell. It starts Apache and MariaDB as start all does, with `run`, and quits with no
// window.
let ARGS = CommandLine.arguments
if ARGS.count == 3, ARGS[1] == "--login" {
    for formula in [ "httpd", "mariadb" ] {
        let brew = Process()
        brew.executableURL = URL(fileURLWithPath: ARGS[2])
        brew.arguments     = [ "services", "run", formula ]
        try? brew.run()
        brew.waitUntilExit()
    }
    exit(0)
}

let app      = NSApplication.shared
let delegate = App()

app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()



// --------------------------------------------------------------------- app ---

/**
 * The app: one window with the page, which comes back from the Dock when closed.
 */
final class App: NSObject, NSApplicationDelegate, NSWindowDelegate {
    var window: NSWindow!
    var web: PageView!
    var retries = 0

    // Whether the window is back at its saved frame, before which nothing is saved.
    var restored = false

    // The page loading, or to show first when the app is opened by a studio:// link, so a
    // retry while the server starts asks for it again.
    var page = ""

    /**
     * Builds the menu and the window, and loads the page.
     * - Parameter note: the notification
     * - Returns: Void
     */
    func applicationDidFinishLaunching(_ note: Notification) {
        NSApp.mainMenu    = buildMenu()
        NSApp.windowsMenu = NSApp.mainMenu?.items.last?.submenu

        web    = buildWebView()
        window = buildWindow(web)

        // Showing the window the first time puts it back where macOS last had it, not where
        // it was saved, so the saved frame goes on again once it shows, and only then is a
        // change saved. It is read first, as the move would be saved over it.
        let saved = UserDefaults.standard.string(forKey: "NSWindow Frame \(FRAME)")
        window.makeKeyAndOrderFront(nil)
        if let saved {
            window.setFrame(from: saved)
        }
        restored = true

        NSApp.activate(ignoringOtherApps: true)
        load(page)
    }

    /**
     * Opens a page of Studio from a studio:// link, as the menu's entries use: the link's
     * path is the page's, as studio://settings/updates.
     * - Parameters:
     *   - app: the app
     *   - urls: the links
     * - Returns: Void
     */
    func application(_ app: NSApplication, open urls: [URL]) {
        guard let url = urls.last else {
            return
        }

        let asked = String(url.absoluteString.dropFirst("studio://".count))
        let safe  = asked.range(of: "^[a-z/-]*$", options: .regularExpression) != nil ? asked : ""

        if web == nil {
            page = safe
        } else {
            window.makeKeyAndOrderFront(nil)
            load(safe)
        }
    }

    /**
     * The page's view, with the bridge script, the inspector, and the delegates that open
     * links, files and downloads.
     * - Returns: PageView
     */
    func buildWebView() -> PageView {
        let config = WKWebViewConfiguration()
        let script = WKUserScript(
            source           : BRIDGE,
            injectionTime    : .atDocumentStart,
            forMainFrameOnly : true
        )
        config.websiteDataStore = .default()
        config.userContentController.addUserScript(script)
        config.userContentController.add(self, name: "studio")
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let web = PageView(frame: .zero, configuration: config)
        web.navigationDelegate  = self
        web.uiDelegate          = self
        web.isInspectable       = true
        web.allowsMagnification = false

        // Transparent until the page paints, so it doesn't flash white.
        web.setValue(false, forKey: "drawsBackground")
        return web
    }

    /**
     * The window, with the title bar hidden behind the page, where it was last left. The page
     * says where a press moves it instead, as the bridge script does.
     * - Parameter web: the page's view
     * - Returns: NSWindow
     */
    func buildWindow(_ web: WKWebView) -> NSWindow {
        let window = NSWindow(
            contentRect : NSRect(x: 0, y: 0, width: 1400, height: 900),
            styleMask   : [ .titled, .closable, .miniaturizable, .resizable, .fullSizeContentView ],
            backing     : .buffered,
            defer       : false
        )
        window.title                      = "Studio"
        window.titleVisibility            = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor            = BACKGROUND
        window.contentView                = web
        window.delegate                   = self
        window.isReleasedWhenClosed       = false

        // Under 900px the sidebar moves above the page, under the window buttons.
        window.minSize = NSSize(width: 960, height: 560)

        // Not AppKit's autosave, which would save where macOS moves the window as it shows.
        if !window.setFrameUsingName(FRAME) {
            window.center()
        }
        return window
    }

    /**
     * Loads a page of Studio.
     * - Parameter page: its path, as settings/updates, or "" for the first
     * - Returns: Void
     */
    func load(_ page: String = "") {
        self.page = page
        web.load(URLRequest(url: URL(string: page, relativeTo: HOME) ?? HOME))
    }

    /**
     * Tells the page whether the window is in full screen, where there are no window buttons
     * to make room for.
     * - Returns: Void
     */
    func sendFullScreen() {
        let full = window.styleMask.contains(.fullScreen)
        web.evaluateJavaScript("document.documentElement.classList.toggle(\"fullscreen\", \(full))")
    }

    /**
     * Starts Studio's server, as the menu's entry does, and leaves it running.
     * - Returns: Void
     */
    func startServer() {
        guard !STUDIO_DIR.isEmpty else {
            return
        }

        let process = Process()
        process.executableURL       = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments           = [ "node", "backend/main.js" ]
        process.currentDirectoryURL = URL(fileURLWithPath: STUDIO_DIR)
        process.environment         = env()
        process.standardOutput      = FileHandle.nullDevice
        process.standardError       = FileHandle.nullDevice
        try? process.run()
    }

    /**
     * Opens a link to another site in the browser of Studio's config, through the plugin,
     * which shows the tab already on it, as the menu does. Without the plugin, the Mac's
     * default browser opens it.
     * - Parameter url: the link
     * - Returns: Void
     */
    func openOutside(_ url: URL) {
        let plugin = URL(fileURLWithPath: STUDIO_DIR).appendingPathComponent("swiftbar.10s.js")
        guard !STUDIO_DIR.isEmpty, FileManager.default.fileExists(atPath: plugin.path) else {
            NSWorkspace.shared.open(url)
            return
        }

        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments     = [ "node", plugin.path, "open-url", url.absoluteString ]
        process.environment   = env()
        process.terminationHandler = { done in
            if done.terminationStatus != 0 {
                DispatchQueue.main.async { NSWorkspace.shared.open(url) }
            }
        }

        if (try? process.run()) == nil {
            NSWorkspace.shared.open(url)
        }
    }

    /**
     * The app's environment, with node's folders on the PATH.
     * - Returns: [String: String]
     */
    func env() -> [String: String] {
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "\(PATHS):\(env["PATH"] ?? "")"
        return env
    }

    /**
     * Whether a link is one of Studio's own pages.
     * - Parameter url: the link
     * - Returns: Bool
     */
    func isStudio(_ url: URL) -> Bool {
        let host = url.host ?? ""
        return (host == "localhost" || host == "127.0.0.1") && url.port == Int(PORT)
    }

    /**
     * Keeps the app running with no window, as the Dock icon brings it back.
     * - Parameter app: the app
     * - Returns: Bool
     */
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool {
        return false
    }

    /**
     * Shows the window again when the Dock icon is clicked.
     * - Parameters:
     *   - app: the app
     *   - hasVisibleWindows: whether a window shows
     * - Returns: Bool
     */
    func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows {
            window.makeKeyAndOrderFront(nil)
        }
        return true
    }

    /**
     * Saves where the window is and its size, for the next time the app opens, once a drag
     * of its edge ends.
     * - Parameter note: the notification
     * - Returns: Void
     */
    func windowDidEndLiveResize(_ note: Notification) {
        saveFrame()
    }

    /**
     * Saves the window's size after a resize that is no drag, as a zoom. A drag is saved
     * once it ends, rather than at every step of it.
     * - Parameter note: the notification
     * - Returns: Void
     */
    func windowDidResize(_ note: Notification) {
        if restored, !window.inLiveResize {
            saveFrame()
        }
    }

    /**
     * Saves the window's place once it is moved.
     * - Parameter note: the notification
     * - Returns: Void
     */
    func windowDidMove(_ note: Notification) {
        saveFrame()
    }

    /**
     * Saves the window's place on quitting, in case a change was missed.
     * - Parameter note: the notification
     * - Returns: Void
     */
    func applicationWillTerminate(_ note: Notification) {
        saveFrame()
    }

    /**
     * Saves the window's frame under its name, but not in full screen, which would open the
     * next time as large as the screen without being in full screen.
     * - Returns: Void
     */
    func saveFrame() {
        if restored, !window.styleMask.contains(.fullScreen) {
            window.saveFrame(usingName: FRAME)
        }
    }

    /**
     * Drops the room for the window buttons in full screen.
     * - Parameter note: the notification
     * - Returns: Void
     */
    func windowDidEnterFullScreen(_ note: Notification) {
        sendFullScreen()
    }

    /**
     * Brings back the room for the window buttons after full screen.
     * - Parameter note: the notification
     * - Returns: Void
     */
    func windowDidExitFullScreen(_ note: Notification) {
        sendFullScreen()
    }
}



// -------------------------------------------------------------------- drag ---

/**
 * The page's view, which keeps the last press, as moving the window needs it and the page's
 * word that the press may move it comes after.
 */
final class PageView: WKWebView {
    var press: NSEvent?

    /**
     * Keeps the press, and gives it to the page.
     * - Parameter event: the press
     * - Returns: Void
     */
    override func mouseDown(with event: NSEvent) {
        press = event
        super.mouseDown(with: event)
    }
}

extension App: WKScriptMessageHandler {
    /**
     * Moves the window from the press the page said is on its title bar, or on a double click
     * zooms it, or what the Mac's settings say a title bar does.
     * - Parameters:
     *   - controller: the page's scripts
     *   - message: "drag"
     * - Returns: Void
     */
    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage
    ) {
        guard message.body as? String == "drag", let press = web.press else {
            return
        }

        if press.clickCount < 2 {
            window.performDrag(with: press)
            return
        }

        let action = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick")
        if action == "Minimize" {
            window.miniaturize(nil)
        } else if action != "None" {
            window.zoom(nil)
        }
    }
}



// -------------------------------------------------------------- navigation ---

extension App: WKNavigationDelegate {
    /**
     * Sets the page up for full screen once it is in, and takes the test picture if asked.
     * - Parameters:
     *   - webView: the page's view
     *   - navigation: the navigation
     * - Returns: Void
     */
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        retries = 0
        sendFullScreen()

        if let path = SNAPSHOT {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) {
                self.snapshot(to: path)
            }
        }
    }

    /**
     * The server may still be starting, or not be running: start it, and keep trying for
     * fifteen seconds before saying so, as it takes a few to read the stack the first time.
     * - Parameters:
     *   - webView: the page's view
     *   - navigation: the navigation
     *   - error: why it failed
     * - Returns: Void
     */
    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        // A navigation the page replaced, or one that became a download (WebKit's 102), is no
        // sign of a missing server.
        let code = (error as NSError).code
        if code == NSURLErrorCancelled || code == 102 {
            return
        }

        if retries == 0 {
            startServer()
        }

        retries += 1
        if retries <= 60 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                self.load(self.page)
            }
        } else {
            web.loadHTMLString(NO_SERVER, baseURL: nil)
            retries = 0
        }
    }

    /**
     * Opens links to other sites in the browser, and keeps the window on Studio.
     * - Parameters:
     *   - webView: the page's view
     *   - action: the navigation asked for
     *   - decisionHandler: takes the answer
     * - Returns: Void
     */
    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if let url = action.request.url, url.host != nil, !isStudio(url) {
            openOutside(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    /**
     * Downloads what the server sends as a file, as the database exports, instead of showing
     * it in the window.
     * - Parameters:
     *   - webView: the page's view
     *   - response: the answer to the navigation
     *   - decisionHandler: takes the answer
     * - Returns: Void
     */
    func webView(
        _ webView: WKWebView,
        decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        let http        = response.response as? HTTPURLResponse
        let disposition = http?.value(forHTTPHeaderField: "Content-Disposition") ?? ""

        if disposition.lowercased().hasPrefix("attachment") || !response.canShowMIMEType {
            return decisionHandler(.download)
        }
        decisionHandler(.allow)
    }

    /**
     * Follows a download the response became.
     * - Parameters:
     *   - webView: the page's view
     *   - response: the answer to the navigation
     *   - download: the download
     * - Returns: Void
     */
    func webView(
        _ webView: WKWebView,
        navigationResponse response: WKNavigationResponse,
        didBecome download: WKDownload
    ) {
        download.delegate = self
    }
}



// ---------------------------------------------------------------- download ---

extension App: WKDownloadDelegate {
    /**
     * Saves a download in the Downloads folder, under a name not taken yet, as a browser
     * does: shop.sql, then shop-2.sql.
     * - Parameters:
     *   - download: the download
     *   - response: the server's answer
     *   - suggestedFilename: the name it gives the file
     *   - completionHandler: takes where to save it
     * - Returns: Void
     */
    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let files   = FileManager.default
        let folder  = files.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        let name    = URL(fileURLWithPath: suggestedFilename).lastPathComponent
        var target  = folder.appendingPathComponent(name)
        var attempt = 1

        // shop.sql.gz keeps its two extensions: shop-2.sql.gz.
        let dot  = name.firstIndex(of: ".") ?? name.endIndex
        let base = String(name[..<dot])
        let ends = String(name[dot...])

        while files.fileExists(atPath: target.path) {
            attempt += 1
            target = folder.appendingPathComponent("\(base)-\(attempt)\(ends)")
        }
        completionHandler(target)
    }

    /**
     * Bounces the Downloads stack in the Dock once a download is in, as a browser does.
     * - Parameter download: the download
     * - Returns: Void
     */
    func downloadDidFinish(_ download: WKDownload) {
        guard let path = download.progress.fileURL?.path else {
            return
        }

        DistributedNotificationCenter.default().post(
            name   : Notification.Name("com.apple.DownloadFileFinished"),
            object : path
        )
    }
}



// ---------------------------------------------------------------------- ui ---

extension App: WKUIDelegate {
    /**
     * A link or window.open that asks for a new window: Studio's own pages open in this one,
     * as there is only one, and other sites in the browser.
     * - Parameters:
     *   - webView: the page's view
     *   - configuration: the new window's configuration
     *   - action: the navigation asked for
     *   - features: the new window's features
     * - Returns: WKWebView?
     */
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction,
        windowFeatures features: WKWindowFeatures
    ) -> WKWebView? {
        if let url = action.request.url {
            if isStudio(url) {
                webView.load(URLRequest(url: url))
            } else {
                openOutside(url)
            }
        }
        return nil
    }

    /**
     * Picks the files for an <input type="file">, as the database imports use.
     * - Parameters:
     *   - webView: the page's view
     *   - parameters: whether it takes several files, or folders
     *   - frame: the frame asking
     *   - completionHandler: takes the files, or nil when cancelled
     * - Returns: Void
     */
    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories    = parameters.allowsDirectories
        panel.canChooseFiles          = true

        panel.beginSheetModal(for: window) { answer in
            completionHandler(answer == .OK ? panel.urls : nil)
        }
    }
}



// -------------------------------------------------------------------- menu ---

extension App {
    /**
     * The menu bar: the app, Edit (the text fields need it for copy and paste), View and
     * Window.
     * - Returns: NSMenu
     */
    func buildMenu() -> NSMenu {
        let main = NSMenu()
        let view = [
            menuItem("Back", #selector(goBack(_:)), "["),
            menuItem("Forward", #selector(goForward(_:)), "]"),
            menuItem("Reload", #selector(reload(_:)), "r"),
        ]
        view.forEach { $0.target = self }

        main.addItem(submenu("Studio", [
            menuItem("About Studio", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            menuItem("Hide Studio", #selector(NSApplication.hide(_:)), "h"),
            menuItem(
                "Hide Others",
                #selector(NSApplication.hideOtherApplications(_:)),
                "h",
                [ .command, .option ]
            ),
            menuItem("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            menuItem("Quit Studio", #selector(NSApplication.terminate(_:)), "q"),
        ]))
        main.addItem(submenu("Edit", [
            menuItem("Undo", Selector(("undo:")), "z"),
            menuItem("Redo", Selector(("redo:")), "z", [ .command, .shift ]),
            .separator(),
            menuItem("Cut", #selector(NSText.cut(_:)), "x"),
            menuItem("Copy", #selector(NSText.copy(_:)), "c"),
            menuItem("Paste", #selector(NSText.paste(_:)), "v"),
            menuItem("Select All", #selector(NSText.selectAll(_:)), "a"),
        ]))
        main.addItem(submenu("View", view + [
            .separator(),
            menuItem(
                "Enter Full Screen",
                #selector(NSWindow.toggleFullScreen(_:)),
                "f",
                [ .command, .control ]
            ),
        ]))
        main.addItem(submenu("Window", [
            menuItem("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            menuItem("Zoom", #selector(NSWindow.performZoom(_:))),
            menuItem("Close", #selector(NSWindow.performClose(_:)), "w"),
        ]))
        return main
    }

    /**
     * View → Back: the page before, as the page keeps its own history of pages.
     * - Parameter sender: the menu item
     * - Returns: Void
     */
    @objc func goBack(_ sender: Any?) {
        web.goBack()
    }

    /**
     * View → Forward: the page after, once gone back.
     * - Parameter sender: the menu item
     * - Returns: Void
     */
    @objc func goForward(_ sender: Any?) {
        web.goForward()
    }

    /**
     * View → Reload.
     * - Parameter sender: the menu item
     * - Returns: Void
     */
    @objc func reload(_ sender: Any?) {
        web.reload()
    }

    /**
     * A menu bar item holding a menu.
     * - Parameters:
     *   - title: the menu's title
     *   - items: its items
     * - Returns: NSMenuItem
     */
    func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
        let item = NSMenuItem()
        let menu = NSMenu(title: title)

        items.forEach(menu.addItem)
        item.submenu = menu
        return item
    }

    /**
     * A menu item with its shortcut.
     * - Parameters:
     *   - title: what it says
     *   - action: what it does
     *   - key: the shortcut's key, if any
     *   - modifiers: the shortcut's modifiers
     * - Returns: NSMenuItem
     */
    func menuItem(
        _ title: String,
        _ action: Selector?,
        _ key: String = "",
        _ modifiers: NSEvent.ModifierFlags = .command
    ) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        item.keyEquivalentModifierMask = modifiers
        return item
    }
}



// ---------------------------------------------------------------- snapshot ---

extension App {
    /**
     * Saves the page as a PNG, prints where the sidebar's logo and the window buttons are,
     * and quits. For testing the layout without a screen capture.
     * - Parameter path: where to save the PNG
     * - Returns: Void
     */
    func snapshot(to path: String) {
        web.takeSnapshot(with: nil) { image, _ in
            let bitmap = image?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0) }
            if let png = bitmap?.representation(using: .png, properties: [:]) {
                try? png.write(to: URL(fileURLWithPath: path))
            }

            self.web.evaluateJavaScript("""
                JSON.stringify(document.querySelector(".brand img").getBoundingClientRect())
                """) { value, _ in
                let zoom = self.window.standardWindowButton(.zoomButton)
                let rect = zoom.map { $0.convert($0.bounds, to: self.web) } ?? .zero
                print("logo:", value ?? "-", "zoom button:", rect)
                NSApp.terminate(nil)
            }
        }
    }
}
