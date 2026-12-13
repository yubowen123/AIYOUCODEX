import AppKit
import Carbon

// The menu process owns the Carbon registration. A settings client can only
// read its state or ask it to display the same interactive shortcut editor.
private let shortcutQuery = Notification.Name("com.yubowen.aiyoucodex.screenshot.query")
private let shortcutEdit = Notification.Name("com.yubowen.aiyoucodex.screenshot.edit")
private let shortcutReply = Notification.Name("com.yubowen.aiyoucodex.screenshot.reply")

private final class ShortcutClient: NSObject {
    private let requestID = UUID().uuidString
    private var response: Data?

    @objc private func receive(_ notice: Notification) {
        guard let data = notice.userInfo?["result"] as? Data else { return }
        response = data
    }

    func run(edit: Bool) -> Int32 {
        let center = DistributedNotificationCenter.default()
        center.addObserver(self, selector: #selector(receive(_:)), name: shortcutReply,
                           object: requestID, suspensionBehavior: .deliverImmediately)
        defer { center.removeObserver(self) }
        center.postNotificationName(edit ? shortcutEdit : shortcutQuery, object: requestID,
                                    userInfo: nil, deliverImmediately: true)
        let deadline = Date().addingTimeInterval(2)
        while response == nil && Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.025))
        }
        guard let response else { return 2 }
        FileHandle.standardOutput.write(response)
        return 0
    }
}

private struct ScreenshotBinding: Codable {
    let keyCode: UInt32
    let modifiers: UInt32
    let name: String

    var label: String {
        let symbols = [(controlKey, "⌃"), (optionKey, "⌥"), (shiftKey, "⇧"), (cmdKey, "⌘")]
        return symbols.filter { modifiers & UInt32($0.0) != 0 }.map { $0.1 }.joined() + name
    }

    init?(event: NSEvent) {
        let flags = event.modifierFlags
        guard flags.contains(.control) || flags.contains(.command),
              let characters = event.charactersIgnoringModifiers,
              characters.unicodeScalars.count == 1,
              let scalar = characters.unicodeScalars.first else { return nil }
        if CharacterSet.alphanumerics.contains(scalar) {
            name = characters.uppercased()
        } else if (0xF704...0xF717).contains(scalar.value) {
            name = "F\(scalar.value - 0xF704 + 1)"
        } else {
            return nil
        }
        keyCode = UInt32(event.keyCode)
        let mapping: [(NSEvent.ModifierFlags, Int)] = [
            (.control, controlKey), (.option, optionKey), (.shift, shiftKey), (.command, cmdKey)
        ]
        modifiers = mapping.reduce(0) { $0 | (flags.contains($1.0) ? UInt32($1.1) : 0) }
    }
}

private final class ScreenshotHotKey {
    private static let signature: OSType = 0x41495343
    private var handler: EventHandlerRef?
    private var registeredKey: EventHotKeyRef?
    private var activeID: UInt32 = 0
    private(set) var binding: ScreenshotBinding?
    var action: (() -> Void)?

    init() {
        var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, pointer in
            guard let event, let pointer else { return OSStatus(eventNotHandledErr) }
            let owner = Unmanaged<ScreenshotHotKey>.fromOpaque(pointer).takeUnretainedValue()
            var key = EventHotKeyID()
            let status = GetEventParameter(event, OSType(kEventParamDirectObject), OSType(typeEventHotKeyID),
                                           nil, MemoryLayout<EventHotKeyID>.size, nil, &key)
            guard status == noErr, key.signature == ScreenshotHotKey.signature,
                  owner.registeredKey != nil, key.id == owner.activeID else { return OSStatus(eventNotHandledErr) }
            owner.action?()
            return noErr
        }, 1, &eventType, Unmanaged.passUnretained(self).toOpaque(), &handler)
    }

    func apply(_ next: ScreenshotBinding?) -> Bool {
        guard let next else {
            if let registeredKey { UnregisterEventHotKey(registeredKey) }
            registeredKey = nil
            binding = nil
            return true
        }
        if binding?.keyCode == next.keyCode, binding?.modifiers == next.modifiers { return true }
        guard handler != nil else { return false }
        // Register the replacement first so a conflict cannot discard the current binding.
        let nextID: UInt32 = activeID == 1 ? 2 : 1
        let id = EventHotKeyID(signature: Self.signature, id: nextID)
        var replacement: EventHotKeyRef?
        guard RegisterEventHotKey(next.keyCode, next.modifiers, id, GetApplicationEventTarget(),
                                  0, &replacement) == noErr, let replacement else { return false }
        if let registeredKey { UnregisterEventHotKey(registeredKey) }
        registeredKey = replacement
        activeID = nextID
        binding = next
        return true
    }

    deinit {
        if let registeredKey { UnregisterEventHotKey(registeredKey) }
        if let handler { RemoveEventHandler(handler) }
    }
}

final class ScreenshotMenu: NSObject, NSApplicationDelegate {
    private let launcher: URL
    private let node: URL
    private let bridge: URL
    private var statusItem: NSStatusItem?
    private var captureItems: [NSMenuItem] = []
    private var captureTask: Process?
    private let hotKey = ScreenshotHotKey()
    private let preference = "screenshotKeyboardShortcut"
    private var shortcutItem: NSMenuItem?
    private var configuringShortcut = false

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
        shortcutItem = add("配置截图快捷键…", #selector(configureShortcut), to: menu)
        _ = add("打开 AIYOUcodex", #selector(openLauncher), to: menu)
        item.menu = menu
        statusItem = item
        hotKey.action = { [weak self] in
            guard let self, !self.configuringShortcut else { return }
            self.captureRegion()
        }
        restoreShortcut()
        for name in [shortcutQuery, shortcutEdit] {
            DistributedNotificationCenter.default().addObserver(self, selector: #selector(handleSettings(_:)),
                name: name, object: nil, suspensionBehavior: .deliverImmediately)
        }
    }

    @objc private func handleSettings(_ notice: Notification) {
        guard let id = notice.object as? String, UUID(uuidString: id) != nil else { return }
        let edit = notice.name == shortcutEdit
        let state: [String: Any] = ["shortcut": savedShortcut()?.label ?? "",
                                   "active": hotKey.binding != nil,
                                   "configuring": configuringShortcut || edit]
        guard let result = try? JSONSerialization.data(withJSONObject: state) else { return }
        DistributedNotificationCenter.default().postNotificationName(shortcutReply, object: id,
            userInfo: ["result": result], deliverImmediately: true)
        if edit {
            if configuringShortcut { NSApp.activate(ignoringOtherApps: true) }
            else { configureShortcut() }
        }
    }

    private func savedShortcut() -> ScreenshotBinding? {
        guard let data = UserDefaults.standard.data(forKey: preference) else { return nil }
        return try? JSONDecoder().decode(ScreenshotBinding.self, from: data)
    }

    private func restoreShortcut() {
        let saved = savedShortcut()
        if hotKey.apply(saved) {
            shortcutItem?.title = saved.map { "配置截图快捷键…（\($0.label)）" } ?? "配置截图快捷键…"
        } else {
            shortcutItem?.title = "配置截图快捷键…（未生效）"
        }
    }

    @objc private func configureShortcut() {
        guard !configuringShortcut else { return }
        configuringShortcut = true
        defer { configuringShortcut = false }
        let alert = NSAlert()
        alert.messageText = "区域截图快捷键"
        alert.informativeText = "按下 Control 或 Command 加字母、数字或功能键。可以同时按 Option 和 Shift。"
        alert.addButton(withTitle: "保存")
        alert.addButton(withTitle: "清除")
        alert.addButton(withTitle: "取消")
        var draft = savedShortcut()
        alert.buttons[0].isEnabled = draft != nil
        let input = NSTextField(labelWithString: draft?.label ?? "等待输入")
        input.frame = NSRect(x: 0, y: 0, width: 300, height: 24)
        alert.accessoryView = input
        let monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            guard event.window === alert.window,
                  !event.modifierFlags.intersection([.control, .command, .option]).isEmpty else { return event }
            draft = ScreenshotBinding(event: event)
            alert.buttons[0].isEnabled = draft != nil
            input.stringValue = draft?.label ?? "请选择支持的按键组合"
            return nil
        }
        NSApp.activate(ignoringOtherApps: true)
        let response = alert.runModal()
        if let monitor { NSEvent.removeMonitor(monitor) }
        if response == .alertSecondButtonReturn {
            UserDefaults.standard.removeObject(forKey: preference)
            restoreShortcut()
        } else if response == .alertFirstButtonReturn, let draft {
            guard hotKey.apply(draft) else {
                showAlert("无法使用此快捷键", "请尝试其他组合。当前设置已保留。")
                return
            }
            UserDefaults.standard.set(try? JSONEncoder().encode(draft), forKey: preference)
            restoreShortcut()
        }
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
if arguments.count == 2 && ["--shortcut-status", "--configure-shortcut"].contains(arguments[1]) {
    exit(ShortcutClient().run(edit: arguments[1] == "--configure-shortcut"))
}
guard arguments.count == 4 else { exit(64) }
let app = NSApplication.shared
let menu = ScreenshotMenu(launcher: arguments[1], node: arguments[2], bridge: arguments[3])
app.setActivationPolicy(.accessory)
app.delegate = menu
app.run()
