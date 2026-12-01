import AppKit

final class ScreenshotMenu: NSObject, NSApplicationDelegate {
    private let launcher: URL
    private let node: URL
    private let bridge: URL
    private var statusItem: NSStatusItem?
    private var captureItems: [NSMenuItem] = []
    private var captureTask: Process?

    init(launcher: String, node: String, bridge: String) {
        self.launcher = URL(fileURLWithPath: launcher)
        self.node = URL(fileURLWithPath: node)
        self.bridge = URL(fileURLWithPath: bridge)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = item.button {
            button.image = NSImage(systemSymbolName: "camera.viewfinder", accessibilityDescription: "AIYOUcodex 截图")
            button.image?.isTemplate = true
            button.toolTip = "AIYOUcodex 截图"
            button.setAccessibilityLabel("AIYOUcodex 截图")
        }
        let menu = NSMenu(title: "AIYOUcodex 截图")
        menu.autoenablesItems = false
        captureItems = [
            add("区域截图并复制", #selector(captureRegion), to: menu),
            add("窗口截图并复制", #selector(captureWindow), to: menu),
            add("主显示器截图并复制", #selector(captureDisplay), to: menu)
        ]
        menu.addItem(.separator())
        captureItems.append(add("Snow Shot 截图与标注", #selector(captureWithSnowShot), to: menu))
        menu.addItem(.separator())
        _ = add("打开 AIYOUcodex", #selector(openLauncher), to: menu)
        item.menu = menu
        statusItem = item
    }

    private func add(_ title: String, _ action: Selector, to menu: NSMenu) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
        item.target = self
        menu.addItem(item)
        return item
    }

    @objc private func openLauncher() { NSWorkspace.shared.open(launcher) }
    @objc private func captureRegion() { systemCapture(["-i", "-s"]) }
    @objc private func captureWindow() { systemCapture(["-i", "-w"]) }
    @objc private func captureDisplay() { systemCapture(["-m", "-T0"]) }

    private func systemCapture(_ mode: [String]) {
        runCapture(URL(fileURLWithPath: "/usr/sbin/screencapture"), mode + ["-c", "-x", "-d"]) { _ in }
    }

    @objc private func captureWithSnowShot() {
        let workspace = NSWorkspace.shared
        let snowShot = workspace.urlForApplication(withBundleIdentifier: "com.snowshot.snow_shot")
        let standardLocation = URL(fileURLWithPath: "/Applications/Snow Shot.app")
        let application = snowShot ?? standardLocation
        let server = application.appendingPathComponent("Contents/MacOS/snow-shot-mcp")
        guard FileManager.default.isExecutableFile(atPath: server.path) else {
            snowShotUnavailable(application: nil)
            return
        }
        runCapture(node, [bridge.path, server.path]) { status in
            if status == 2 {
                self.snowShotUnavailable(application: application)
            } else if status != 0 {
                self.showAlert("Snow Shot 未能完成截图", "请检查 Snow Shot 中是否已有截图任务，以及 macOS 的屏幕录制权限。")
            }
        }
    }

    private func runCapture(_ executable: URL, _ arguments: [String], done: @escaping (Int32) -> Void) {
        guard captureTask == nil else { return }
        let task = Process()
        task.executableURL = executable
        task.arguments = arguments
        task.standardOutput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        task.terminationHandler = { process in
            let status = process.terminationStatus
            DispatchQueue.main.async {
                self.finishCapture()
                done(status)
            }
        }
        captureTask = task
        captureItems.forEach { $0.isEnabled = false }
        // Let the status menu close before freezing the screen.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) {
            do { try task.run() }
            catch {
                self.finishCapture()
                self.showAlert("无法启动截图", "请重新打开 AIYOUcodex 后再试。")
            }
        }
    }

    private func finishCapture() {
        captureTask = nil
        captureItems.forEach { $0.isEnabled = true }
    }

    private func snowShotUnavailable(application: URL?) {
        let alert = NSAlert()
        alert.messageText = "Snow Shot 暂不可用"
        alert.informativeText = application == nil
            ? "安装支持 MCP 的 Snow Shot 后，即可从这里截图和标注。"
            : "请启动 Snow Shot，并在「设置 → 网络与连接 → MCP」中启用 MCP 集成。"
        alert.addButton(withTitle: "使用系统区域截图")
        if application != nil { alert.addButton(withTitle: "打开 Snow Shot") }
        alert.addButton(withTitle: "取消")
        NSApp.activate(ignoringOtherApps: true)
        let response = alert.runModal()
        if response == .alertFirstButtonReturn {
            captureRegion()
        } else if response == .alertSecondButtonReturn, let application {
            NSWorkspace.shared.open(application)
        }
    }

    private func showAlert(_ title: String, _ message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
    }
}

let arguments = CommandLine.arguments
guard arguments.count == 4 else { exit(64) }
let app = NSApplication.shared
let menu = ScreenshotMenu(launcher: arguments[1], node: arguments[2], bridge: arguments[3])
app.setActivationPolicy(.accessory)
app.delegate = menu
app.run()
