// SlopMedia menu bar app: start/stop the server, copy the glasses URL, show a
// QR code, show/hide the remote browser, log in to x.com.
//
// Build with: npm run mac-app   (scripts/build-mac-app.sh)
// The repo path is baked into Info.plist (SlopMediaRepo) at build time.
import AppKit
import CoreImage
import ServiceManagement

struct ServerStatus: Decodable {
    var pid: Int32?
    var state: String?
    var message: String?
    var localUrl: String?
    var publicUrl: String?
    var browserPid: Int32?
    var browserHidden: Bool?
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let repo: URL = {
        if let path = Bundle.main.object(forInfoDictionaryKey: "SlopMediaRepo") as? String {
            return URL(fileURLWithPath: path)
        }
        return URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
    }()
    var runtimeDir: URL { repo.appendingPathComponent(".runtime") }
    var statusFile: URL { runtimeDir.appendingPathComponent("status.json") }
    var logFile: URL { runtimeDir.appendingPathComponent("server.log") }

    var statusItem: NSStatusItem!
    var status = ServerStatus()
    var serverProcess: Process?
    var loginProcess: Process?
    var qrWindow: NSWindow?
    var timer: Timer?
    let defaults = UserDefaults.standard

    var autoStart: Bool {
        get { defaults.object(forKey: "autoStart") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "autoStart") }
    }

    // MARK: lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        let menu = NSMenu()
        menu.delegate = self
        statusItem.menu = menu
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.refresh() }
        if autoStart && !isRunning { start() }
    }

    func applicationWillTerminate(_ notification: Notification) {
        stop(wait: true)
    }

    // MARK: status

    var isRunning: Bool {
        if let p = serverProcess, p.isRunning { return true }
        if let pid = status.pid, status.state != "stopped", kill(pid, 0) == 0 { return true }
        return false
    }

    func refresh() {
        if let data = try? Data(contentsOf: statusFile),
           let s = try? JSONDecoder().decode(ServerStatus.self, from: data) {
            status = s
        }
        updateIcon()
    }

    var stateText: String {
        if loginProcess?.isRunning == true { return "Logging in to X…" }
        guard isRunning else { return "Stopped" }
        switch status.state {
        case "ready": return status.publicUrl == nil ? "Running (local only)" : "Running"
        case "starting": return "Starting…"
        case "login_required": return "Not logged in to X"
        case "error": return "Error: \(status.message ?? "unknown")"
        default: return "Starting…"
        }
    }

    func updateIcon() {
        guard let button = statusItem.button else { return }
        let running = isRunning
        let problem = running && (status.state == "login_required" || status.state == "error")
        if problem {
            let image = NSImage(systemSymbolName: "exclamationmark.triangle", accessibilityDescription: "SlopMedia")
            image?.isTemplate = true
            button.image = image
        } else {
            button.image = menuBarIcon
        }
        button.appearsDisabled = !running
        button.toolTip = "SlopMedia: \(stateText)"
    }

    // MARK: menu

    func menuNeedsUpdate(_ menu: NSMenu) {
        refresh()
        menu.removeAllItems()
        let running = isRunning

        let header = NSMenuItem(title: "SlopMedia: \(stateText)", action: nil, keyEquivalent: "")
        header.isEnabled = false
        menu.addItem(header)
        menu.addItem(.separator())

        if running {
            menu.addItem(item("Stop", #selector(stopClicked), "s"))
        } else {
            menu.addItem(item("Start", #selector(startClicked), "s"))
        }

        let copy = item("Copy Glasses URL", #selector(copyUrl), "c")
        copy.isEnabled = running && status.publicUrl != nil
        menu.addItem(copy)
        let qr = item("Show QR Code…", #selector(showQr), "")
        qr.isEnabled = running && status.publicUrl != nil
        menu.addItem(qr)
        let preview = item("Preview in Browser", #selector(openPreview), "p")
        preview.isEnabled = running && status.localUrl != nil
        menu.addItem(preview)

        let browserVisible = browserIsVisible
        let toggle = item(browserVisible ? "Hide Remote Browser" : "Show Remote Browser", #selector(toggleBrowser), "")
        toggle.isEnabled = running && status.browserPid != nil
        menu.addItem(toggle)

        menu.addItem(.separator())
        menu.addItem(item("Log In to X…", #selector(login), ""))
        let auto = item("Start Server When App Opens", #selector(toggleAutoStart), "")
        auto.state = autoStart ? .on : .off
        menu.addItem(auto)
        let atLogin = item("Open at Login", #selector(toggleOpenAtLogin), "")
        atLogin.state = SMAppService.mainApp.status == .enabled ? .on : .off
        menu.addItem(atLogin)
        menu.addItem(item("View Log", #selector(viewLog), "l"))
        menu.addItem(item("Open Project Folder", #selector(openFolder), ""))
        menu.addItem(.separator())
        menu.addItem(item("Quit SlopMedia", #selector(quit), "q"))
    }

    func item(_ title: String, _ action: Selector, _ key: String) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.target = self
        return i
    }

    // MARK: server

    // Runs through a login shell so node/npm from Homebrew, nvm, etc. are on PATH.
    func shell(_ command: String, log: URL?) -> Process {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-l", "-c", command]
        p.currentDirectoryURL = repo
        if let log = log {
            try? FileManager.default.createDirectory(at: runtimeDir, withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: log.path, contents: nil)
            if let h = try? FileHandle(forWritingTo: log) {
                p.standardOutput = h
                p.standardError = h
            }
        }
        return p
    }

    func start() {
        guard !isRunning else { return }
        let p = shell("cd \(quoted(repo.path)) && exec node src/share.js", log: logFile)
        p.terminationHandler = { [weak self] _ in DispatchQueue.main.async { self?.refresh() } }
        do {
            try p.run()
            serverProcess = p
        } catch {
            alert("Couldn’t start the server", error.localizedDescription)
        }
        refresh()
    }

    func stop(wait: Bool = false) {
        var pids: [Int32] = []
        if let p = serverProcess, p.isRunning { pids.append(p.processIdentifier) }
        if let pid = status.pid, status.state != "stopped", kill(pid, 0) == 0, !pids.contains(pid) { pids.append(pid) }
        for pid in pids { kill(pid, SIGINT) } // the server closes the tunnel and browser on SIGINT
        if wait {
            let deadline = Date().addingTimeInterval(5)
            while pids.contains(where: { kill($0, 0) == 0 }) && Date() < deadline { usleep(100_000) }
        }
        serverProcess = nil
    }

    func waitUntilStopped(_ then: @escaping () -> Void) {
        DispatchQueue.global().async {
            let deadline = Date().addingTimeInterval(8)
            while self.isRunning && Date() < deadline { usleep(200_000) }
            DispatchQueue.main.async { then() }
        }
    }

    @objc func startClicked() { start() }
    @objc func stopClicked() { stop() }

    // MARK: actions

    @objc func copyUrl() {
        guard let url = status.publicUrl else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(url, forType: .string)
    }

    @objc func openPreview() {
        if let s = status.localUrl, let url = URL(string: s) { NSWorkspace.shared.open(url) }
    }

    var browserApp: NSRunningApplication? {
        guard let pid = status.browserPid else { return nil }
        return NSRunningApplication(processIdentifier: pid)
    }

    var browserIsVisible: Bool {
        guard let app = browserApp else { return false }
        return !app.isHidden
    }

    @objc func toggleBrowser() {
        guard let app = browserApp else { return }
        if app.isHidden {
            app.unhide()
            app.activate()
        } else {
            app.hide()
        }
    }

    @objc func login() {
        let wasRunning = isRunning
        let run = {
            let p = self.shell("cd \(self.quoted(self.repo.path)) && exec node src/login.js",
                               log: self.runtimeDir.appendingPathComponent("login.log"))
            p.terminationHandler = { [weak self] _ in
                DispatchQueue.main.async {
                    self?.loginProcess = nil
                    if wasRunning || self?.autoStart == true { self?.start() }
                }
            }
            do {
                try p.run()
                self.loginProcess = p
            } catch {
                self.alert("Couldn’t open the login window", error.localizedDescription)
            }
            self.refresh()
        }
        if wasRunning {
            stop() // the login window needs the browser profile to itself
            waitUntilStopped(run)
        } else {
            run()
        }
    }

    @objc func toggleAutoStart() { autoStart.toggle() }

    @objc func toggleOpenAtLogin() {
        do {
            if SMAppService.mainApp.status == .enabled {
                try SMAppService.mainApp.unregister()
            } else {
                try SMAppService.mainApp.register()
            }
        } catch {
            alert("Couldn’t change Open at Login",
                  "\(error.localizedDescription)\n\nMove SlopMedia.app to your Applications folder and try again, or add it in System Settings › General › Login Items.")
        }
    }

    @objc func viewLog() {
        if FileManager.default.fileExists(atPath: logFile.path) {
            NSWorkspace.shared.open(logFile)
        } else {
            alert("No log yet", "Start the server first.")
        }
    }

    @objc func openFolder() { NSWorkspace.shared.open(repo) }

    @objc func quit() { NSApp.terminate(nil) }

    // MARK: QR code window

    @objc func showQr() {
        guard let url = status.publicUrl, let image = qrImage(url, size: 320) else { return }
        qrWindow?.close()
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 380, height: 440),
                         styleMask: [.titled, .closable], backing: .buffered, defer: false)
        w.title = "SlopMedia: Glasses URL"
        w.isReleasedWhenClosed = false
        let view = NSView(frame: w.contentRect(forFrameRect: w.frame))
        let iv = NSImageView(frame: NSRect(x: 30, y: 90, width: 320, height: 320))
        iv.image = image
        view.addSubview(iv)
        let label = NSTextField(wrappingLabelWithString:
            "Scan with your phone, then in the Meta AI app: App Settings › Apps › Web Apps › Connect Web App.\nKeep this URL private.")
        label.frame = NSRect(x: 20, y: 14, width: 340, height: 66)
        label.font = .systemFont(ofSize: 12)
        label.alignment = .center
        view.addSubview(label)
        w.contentView = view
        w.center()
        qrWindow = w
        NSApp.activate(ignoringOtherApps: true)
        w.makeKeyAndOrderFront(nil)
    }

    func qrImage(_ text: String, size: CGFloat) -> NSImage? {
        guard let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        filter.setValue(Data(text.utf8), forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let output = filter.outputImage else { return nil }
        let scale = size / output.extent.width
        let scaled = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let rep = NSCIImageRep(ciImage: scaled)
        let image = NSImage(size: rep.size)
        image.addRepresentation(rep)
        return image
    }

    // MARK: helpers

    func quoted(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }

    func alert(_ title: String, _ text: String) {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        NSApp.activate(ignoringOtherApps: true)
        a.runModal()
    }
}

// The SlopMedia mark (an X with glasses on top) as a monochrome template image,
// so macOS tints it for light/dark menu bars. Same geometry as scripts/make-icons.swift.
let menuBarIcon: NSImage = {
    let size = NSSize(width: 20, height: 20)
    let image = NSImage(size: size, flipped: false) { rect in
        guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
        let s = rect.width
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        let x = CGMutablePath()
        x.move(to: CGPoint(x: 0.2 * s, y: 0.2 * s)); x.addLine(to: CGPoint(x: 0.8 * s, y: 0.8 * s))
        x.move(to: CGPoint(x: 0.2 * s, y: 0.8 * s)); x.addLine(to: CGPoint(x: 0.8 * s, y: 0.2 * s))
        let lenses = CGMutablePath()
        let w = 0.29 * s, h = 0.22 * s, r = 0.08 * s, y = 0.39 * s
        lenses.addRoundedRect(in: CGRect(x: 0.18 * s, y: y, width: w, height: h), cornerWidth: r, cornerHeight: r)
        lenses.addRoundedRect(in: CGRect(x: 0.53 * s, y: y, width: w, height: h), cornerWidth: r, cornerHeight: r)
        let frames = CGMutablePath()
        frames.addPath(lenses)
        frames.move(to: CGPoint(x: 0.47 * s, y: 0.55 * s)); frames.addLine(to: CGPoint(x: 0.53 * s, y: 0.55 * s))
        frames.move(to: CGPoint(x: 0.18 * s, y: 0.57 * s)); frames.addLine(to: CGPoint(x: 0.06 * s, y: 0.62 * s))
        frames.move(to: CGPoint(x: 0.82 * s, y: 0.57 * s)); frames.addLine(to: CGPoint(x: 0.94 * s, y: 0.62 * s))

        ctx.setStrokeColor(NSColor.black.cgColor)
        ctx.addPath(x); ctx.setLineWidth(0.13 * s); ctx.strokePath()
        // gap around the glasses
        ctx.saveGState()
        ctx.setBlendMode(.clear)
        ctx.addPath(frames); ctx.setLineWidth(0.2 * s); ctx.strokePath()
        ctx.addPath(lenses); ctx.fillPath()
        ctx.restoreGState()
        // X faintly through the lenses
        ctx.saveGState()
        ctx.addPath(lenses); ctx.clip()
        ctx.setStrokeColor(NSColor.black.withAlphaComponent(0.35).cgColor)
        ctx.addPath(x); ctx.setLineWidth(0.13 * s); ctx.strokePath()
        ctx.restoreGState()
        ctx.setStrokeColor(NSColor.black.cgColor)
        ctx.addPath(frames); ctx.setLineWidth(0.085 * s); ctx.strokePath()
        return true
    }
    image.isTemplate = true
    image.accessibilityDescription = "SlopMedia"
    return image
}()

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory) // menu bar only, no Dock icon
app.run()
