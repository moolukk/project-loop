import AppKit
import WebKit

final class Workbench: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    let env = ProcessInfo.processInfo.environment
    lazy var port = Int(env["PROJECT_LOOP_DESKTOP_PORT"] ?? "") ?? 4738
    lazy var origin = URL(string: "http://127.0.0.1:\(port)")!
    lazy var runtime = Bundle.main.resourceURL!.appendingPathComponent("runtime")
    lazy var dataDir: URL = {
        let path = env["PROJECT_LOOP_DESKTOP_DATA"] ?? UserDefaults.standard.string(forKey: "workspaceDirectory")
        if let path = path, !path.isEmpty { return URL(fileURLWithPath: path, isDirectory: true) }
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Project Loop", isDirectory: true)
    }()
    private var window: NSWindow!
    private var web: WKWebView!
    private var server: Process?
    private var signingIn = false
    private var githubOAuth = false
    private var quitting = false
    private var ready = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let app = submenu("Project Loop", in: menu)
        app.addItem(withTitle: "Quit Project Loop", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = submenu("File", in: menu)
        file.addItem(withTitle: "Open Workspace Link…", action: #selector(openLink), keyEquivalent: "o").target = self
        let edit = submenu("Edit", in: menu)
        for (title, selector, key) in [("Undo","undo:","z"),("Redo","redo:","Z"),("Cut","cut:","x"),
                ("Copy","copy:","c"),("Paste","paste:","v"),("Select All","selectAll:","a")] {
            edit.addItem(withTitle: title, action: Selector(selector), keyEquivalent: key)
        }
        let view = submenu("View", in: menu)
        view.addItem(withTitle: "Reload Workbench", action: #selector(reload), keyEquivalent: "r").target = self
        NSApp.mainMenu = menu
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "ProjectLoopDesktop/1"
        let paths = ["node": Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node").path, "runtime": runtime.path]
        if let json = try? JSONSerialization.data(withJSONObject: paths) {
            let source = "if (location.origin === 'http://127.0.0.1:\(port)') window.projectLoopMac = Object.freeze(\(String(decoding: json, as: UTF8.self)));"
            config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1160, height: 780),
                          styleMask: [.titled,.closable,.resizable,.miniaturizable], backing: .buffered, defer: false)
        window.title = "Project Loop"
        window.minSize = NSSize(width: 480, height: 400)
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("Workbench")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        connect()
    }

    func submenu(_ name: String, in parent: NSMenu) -> NSMenu {
        let item = NSMenuItem()
        parent.addItem(item)
        let menu = NSMenu(title: name)
        item.submenu = menu
        return menu
    }

    func local(_ url: URL) -> Bool {
        return url.scheme == "http" && url.host == "127.0.0.1" && url.port == port && url.user == nil && url.password == nil
    }

    func connect(attempt: Int = 0) {
        var request = URLRequest(url: origin.appendingPathComponent("api/me"), cachePolicy: .reloadIgnoringLocalCacheData)
        request.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                guard !self.quitting else { return }
                if let response = response as? HTTPURLResponse {
                    guard response.url == request.url, response.statusCode == 200, let data = data,
                          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          json["peerCapable"] as? Bool == true, json["person"] != nil,
                          json["localGithub"] is Bool, json["demo"] is Bool else {
                        self.unavailable("Another service is using port \(self.port).")
                        return
                    }
                    self.ready = true
                    self.web.load(URLRequest(url: self.origin))
                    return
                }
                if attempt == 0 && self.server == nil {
                    guard (error as? URLError)?.code == .cannotConnectToHost else {
                        self.unavailable(error?.localizedDescription ?? "The local service could not be reached.")
                        return
                    }
                    do { try self.startServer() } catch { self.unavailable(error.localizedDescription); return }
                }
                if attempt >= 80 || self.server?.isRunning == false {
                    self.unavailable("The local service failed to start. Check the workspace directory and available disk space.")
                    return
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.connect(attempt: attempt + 1) }
            }
        }.resume()
    }

    func process(_ script: String) -> Process {
        let p = Process()
        p.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node")
        p.arguments = [runtime.appendingPathComponent(script).path]
        p.currentDirectoryURL = dataDir
        var config = env
        config["PATH"] = ["/opt/homebrew/bin","/usr/local/bin",env["PATH"] ?? "/usr/bin:/bin"].joined(separator: ":")
        config["LOOP_STORE"] = dataDir.appendingPathComponent("state.json").path
        config["LOOP_LOCAL_KEY_FILE"] = dataDir.appendingPathComponent("local-login-key").path
        config["PORT"] = String(port)
        config["LOOP_HOST"] = "127.0.0.1"
        config["LOOP_ORIGIN"] = origin.absoluteString
        config["LOOP_LOCAL_GITHUB"] = "1"
        config["LOOP_DEMO"] = "1"
        p.environment = config
        return p
    }

    func startServer() throws {
        try FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let child = process("server/index.mjs")
        try child.run()
        server = child
    }

    func unavailable(_ reason: String) {
        ready = false
        if server?.isRunning == false { server = nil }
        let alert = NSAlert()
        alert.messageText = "Project Loop could not open"
        alert.informativeText = reason
        alert.addButton(withTitle: "Retry")
        alert.addButton(withTitle: "Quit")
        alert.beginSheetModal(for: window) { result in
            if result == .alertFirstButtonReturn { self.connect() } else { NSApp.terminate(nil) }
        }
    }

    @objc func reload() { if ready { web.reload() } }

    @objc func openLink() {
        guard ready else { return }
        let alert = NSAlert()
        alert.messageText = "Open Workspace Link"
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 360, height: 24))
        field.placeholderString = origin.absoluteString
        alert.accessoryView = field
        alert.addButton(withTitle: "Open")
        alert.addButton(withTitle: "Cancel")
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: window) { result in
            guard result == .alertFirstButtonReturn else { return }
            if let url = URL(string: field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)),
               self.local(url), url.path == "/" || url.path.isEmpty {
                self.web.load(URLRequest(url: url))
            } else { self.message("Use a Project Loop link from this local workspace.") }
        }
    }

    func message(_ text: String) {
        let alert = NSAlert()
        alert.messageText = text
        alert.beginSheetModal(for: window)
    }

    func signIn() {
        guard !signingIn, ready else { return }
        signingIn = true
        let child = process("scripts/login.mjs")
        let pipe = Pipe()
        child.standardOutput = pipe
        child.standardError = FileHandle.nullDevice
        child.terminationHandler = { process in
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async {
                self.signingIn = false
                if process.terminationStatus == 0, let url = URL(string: text), self.local(url),
                   url.fragment?.hasPrefix("ticket=") == true { self.web.load(URLRequest(url: url)) }
                else { self.message("Sign in to the GitHub CLI on this Mac with gh auth login, then try again.") }
            }
        }
        do { try child.run() } catch { signingIn = false; message(error.localizedDescription) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if local(url) {
            githubOAuth = url.path == "/auth/github" && action.navigationType == .linkActivated
            decisionHandler(.allow)
            return
        }
        if githubOAuth && url.scheme == "https" && url.host == "github.com" {
            decisionHandler(.allow)
            return
        }
        if action.navigationType == .linkActivated && action.sourceFrame.isMainFrame,
           let source = action.sourceFrame.request.url, local(source) {
            if url.absoluteString == "projectloop-action:github-login" { signIn() }
            else if url.absoluteString == "projectloop-action:open-workspace" { openLink() }
            else if ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, let url = frame.request.url, local(url) else {
            completionHandler(nil)
            return
        }
        let picker = NSOpenPanel()
        picker.canChooseDirectories = parameters.allowsDirectories
        picker.canChooseFiles = !parameters.allowsDirectories
        picker.allowsMultipleSelection = !parameters.allowsDirectories && parameters.allowsMultipleSelection
        picker.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? picker.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, local(url) { web.load(action.request) }
        return nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).domain == NSURLErrorDomain && (error as NSError).code == NSURLErrorCannotConnectToHost {
            unavailable(error.localizedDescription)
        }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    func applicationShouldTerminateAfterLastWindowClosed(_ application: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        if let child = server, child.isRunning { child.terminate() }
    }
}

let app = NSApplication.shared
let delegate = Workbench()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
