import AppKit
import Carbon
import ScreenCaptureKit
import Vision
import UniformTypeIdentifiers

// The single menu process owns both the hotkey and the interactive screenshot surface.
// The notification bridge accepts no coordinates, files, image bytes or clipboard data.
private let regionCapture = Notification.Name("com.yubowen.aiyoucodex.screenshot.region")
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

    func run(_ command: Notification.Name) -> Int32 {
        let center = DistributedNotificationCenter.default()
        center.addObserver(self, selector: #selector(receive(_:)), name: shortcutReply,
                           object: requestID, suspensionBehavior: .deliverImmediately)
        defer { center.removeObserver(self) }
        center.postNotificationName(command, object: requestID,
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

    static let commandA = ScreenshotBinding(keyCode: UInt32(kVK_ANSI_A), modifiers: UInt32(cmdKey), name: "A")

    private init(keyCode: UInt32, modifiers: UInt32, name: String) {
        self.keyCode = keyCode
        self.modifiers = modifiers
        self.name = name
    }

    var replacesSelectAll: Bool { modifiers == UInt32(cmdKey) && (keyCode == UInt32(kVK_ANSI_A) || name == "A") }

    init?(event: NSEvent) {
        let flags = event.modifierFlags
        // Some input sources send a control character for a command equivalent.
        if flags.intersection([.command, .control, .option, .shift]) == .command && event.keyCode == kVK_ANSI_A {
            self = .commandA
            return
        }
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

private final class ShortcutPicker: NSView {
    private let value = NSTextField(labelWithString: "")
    private let hint = NSTextField(wrappingLabelWithString: "")
    private let save: NSButton
    private(set) var draft: ScreenshotBinding?

    init(saved: ScreenshotBinding?, save: NSButton) {
        self.save = save
        super.init(frame: NSRect(x: 0, y: 0, width: 326, height: 80))
        value.frame = NSRect(x: 2, y: 46, width: 206, height: 26)
        value.font = .systemFont(ofSize: 16, weight: .semibold)
        addSubview(value)
        let preset = NSButton(title: "使用 ⌘A", target: self, action: #selector(chooseCommandA))
        preset.frame = NSRect(x: 216, y: 42, width: 110, height: 34)
        addSubview(preset)
        hint.frame = NSRect(x: 2, y: 0, width: 322, height: 38)
        hint.font = .systemFont(ofSize: 12)
        addSubview(hint)
        display(saved)
    }

    required init?(coder: NSCoder) { fatalError() }
    @objc private func chooseCommandA() { display(.commandA) }

    private func display(_ next: ScreenshotBinding?) {
        draft = next
        save.isEnabled = next != nil
        value.stringValue = next?.label ?? "请按快捷键"
        let warn = next?.replacesSelectAll == true
        hint.textColor = warn ? .systemOrange : .secondaryLabelColor
        hint.stringValue = warn ? "保存后，⌘A 将用于全局截屏，其他应用的「全选」会受影响。更改或清除快捷键可恢复。" :
            "⌘ 是 Command，⌃ 是 Control。建议使用 ⌃⇧A，保留 ⌘A 全选。"
    }

    func record(_ event: NSEvent) -> Bool {
        guard !event.modifierFlags.intersection([.control, .command, .option]).isEmpty else { return false }
        display(ScreenshotBinding(event: event))
        if draft == nil { value.stringValue = "请选择其他组合" }
        return true
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        record(event) || super.performKeyEquivalent(with: event)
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

final class ScreenshotMenu: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var overlays: [ShotPanel] = []
    private var pins: [NSPanel] = []
    private var preparingRegion = false
    private var savingRegion = false
    private var previousApplication: NSRunningApplication?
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
            add("区域截图 · 标注与翻译", #selector(captureRegion), to: menu),
            add("快速框选并复制", #selector(quickRegion), to: menu),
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
        for name in [shortcutQuery, shortcutEdit, regionCapture] {
            DistributedNotificationCenter.default().addObserver(self, selector: #selector(handleSettings(_:)),
                name: name, object: nil, suspensionBehavior: .deliverImmediately)
        }
    }

    @objc private func handleSettings(_ notice: Notification) {
        guard let id = notice.object as? String, UUID(uuidString: id) != nil else { return }
        let edit = notice.name == shortcutEdit
        let state: [String: Any] = notice.name == regionCapture ? ["opened": startRegion()] : ["shortcut": savedShortcut()?.label ?? "",
                                   "active": hotKey.binding != nil,
                                   "captureAuthorized": CGPreflightScreenCaptureAccess(),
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
        guard !configuringShortcut, overlays.isEmpty, !preparingRegion else { return }
        configuringShortcut = true
        defer { configuringShortcut = false }
        let alert = NSAlert()
        alert.messageText = "区域截图快捷键"
        alert.informativeText = "按下 Control 或 Command 加字母、数字或功能键。可以同时按 Option 和 Shift。"
        alert.addButton(withTitle: "保存")
        alert.addButton(withTitle: "清除")
        alert.addButton(withTitle: "取消")
        let picker = ShortcutPicker(saved: savedShortcut(), save: alert.buttons[0])
        alert.accessoryView = picker
        let monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            // Key equivalents may not carry an event.window. Only our active
            // modal may record keys. No global keyboard monitoring is needed.
            guard NSApp.modalWindow === alert.window, NSApp.isActive else { return event }
            return picker.record(event) ? nil : event
        }
        NSApp.activate(ignoringOtherApps: true)
        let response = alert.runModal()
        if let monitor { NSEvent.removeMonitor(monitor) }
        if response == .alertSecondButtonReturn {
            UserDefaults.standard.removeObject(forKey: preference)
            restoreShortcut()
        } else if response == .alertFirstButtonReturn, let draft = picker.draft {
            guard hotKey.apply(draft) else {
                showAlert("无法注册 \(draft.label)", "请检查系统或其他截图工具是否占用此组合。原快捷键已保留。")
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
    @objc private func captureRegion() { _ = startRegion() }
    @objc private func quickRegion() { systemCapture(["-i", "-s"]) }

    private func startRegion() -> Bool {
        guard captureTask == nil, !configuringShortcut, !preparingRegion, overlays.isEmpty, !savingRegion else { return false }
        preparingRegion = true
        captureItems.forEach { $0.isEnabled = false }
        // Allow a visible status menu to dismiss before taking immutable frames.
        DispatchQueue.main.asyncAfter(deadline: .now()+0.16) {
            Task { @MainActor in
                defer { self.preparingRegion = false }
                guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else {
                    self.finishCapture()
                    self.requestScreenPermission()
                    return
                }
                guard let screens = try? await FrozenDisplay.snapshot(), !screens.isEmpty else {
                    self.finishCapture()
                    self.showAlert("无法读取当前显示器", "请检查屏幕录制权限，或在菜单栏选择「快速框选并复制」。")
                    return
                }
                self.showRegion(screens)
            }
        }
        return true
    }

    private func requestScreenPermission() {
        let alert = NSAlert()
        alert.messageText = "请允许 AIYOUcodex 截图访问屏幕"
        alert.informativeText = "在「隐私与安全性 → 屏幕录制」或「屏幕与系统音频录制」中启用「AIYOUcodex 截图」，按系统提示重新打开截图工具。也可先用系统框选复制。"
        alert.addButton(withTitle: "打开隐私设置")
        alert.addButton(withTitle: "快速框选并复制")
        alert.addButton(withTitle: "取消")
        NSApp.activate(ignoringOtherApps: true)
        switch alert.runModal() {
        case .alertFirstButtonReturn:
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
                NSWorkspace.shared.open(url)
            }
        case .alertSecondButtonReturn: quickRegion()
        default: break
        }
    }

    private func showRegion(_ screens: [(NSScreen, FrozenDisplay)]) {
        let script = bridge.deletingLastPathComponent().appendingPathComponent("screenshot-translate.mjs")
        previousApplication = NSWorkspace.shared.frontmostApplication
        let mouse = NSEvent.mouseLocation
        for (screen, frozen) in screens {
            let panel = ShotPanel(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
            panel.setFrame(screen.frame,display: false)
            panel.level = .screenSaver
            panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
            panel.isReleasedWhenClosed = false
            panel.hidesOnDeactivate = false
            panel.hasShadow = false
            panel.isOpaque = true
            panel.acceptsMouseMovedEvents = true
            let canvas = ShotCanvas(frozen: frozen, node: node, script: script)
            panel.contentView = canvas
            canvas.canPreview = { [weak self] in
                self?.overlays.contains(where: { ($0.contentView as? ShotCanvas)?.hasSelection == true }) == false
            }
            canvas.onSelect = { [weak self, weak panel] in
                guard let self else { return }
                for other in self.overlays where other !== panel { (other.contentView as? ShotCanvas)?.reset() }
            }
            canvas.onFinish = { [weak self] in self?.endRegion() }
            canvas.onPin = { [weak self] image, rect in
                self?.endRegion()
                self?.pin(image, at: rect)
            }
            canvas.onSave = { [weak self] png in self?.save(png) }
            overlays.append(panel)
            panel.orderFrontRegardless()
            panel.makeFirstResponder(canvas)
            if screen.frame.contains(mouse) {
                canvas.preview(at: panel.convertPoint(fromScreen: mouse))
            }
        }
        NSApp.activate(ignoringOtherApps: true)
        (overlays.first(where: { $0.frame.contains(mouse) }) ?? overlays.first)?.makeKeyAndOrderFront(nil)
    }

    func applicationDidChangeScreenParameters(_ notification: Notification) {
        if !overlays.isEmpty { endRegion() }
    }

    private func endRegion() {
        for panel in overlays {
            (panel.contentView as? ShotCanvas)?.reset()
            panel.orderOut(nil)
            panel.close()
        }
        overlays.removeAll()
        finishCapture()
        if let previous = previousApplication, previous != NSRunningApplication.current {
            previous.activate(options: [])
        }
        previousApplication = nil
    }

    private func save(_ png: Data) {
        guard !savingRegion else { return }
        savingRegion = true
        defer { savingRegion = false }
        overlays.forEach { $0.orderOut(nil) }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.png]
        panel.nameFieldStringValue = "AIYOUcodex-\(Int(Date().timeIntervalSince1970)).png"
        if panel.runModal() == .OK, let url = panel.url {
            do {
                try png.write(to: url,options: .atomic)
                endRegion()
                return
            } catch { showAlert("图片未能保存", "请检查目录写入权限或选择其他位置。") }
        }
        overlays.forEach { $0.orderFrontRegardless() }
        overlays.first(where: { $0.frame.contains(NSEvent.mouseLocation) })?.makeKey()
        if !overlays.contains(where: { $0.isKeyWindow }) { overlays.first?.makeKey() }
    }

    private func pin(_ image: CGImage, at rect: CGRect) {
        let panel = NSPanel(contentRect: rect, styleMask: [.borderless,.nonactivatingPanel], backing: .buffered,defer: false)
        panel.isReleasedWhenClosed = false
        panel.hidesOnDeactivate = false
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary]
        let view = PinnedImage(frame: CGRect(origin: .zero, size: rect.size))
        view.image = NSImage(cgImage: image,size:rect.size)
        view.imageScaling = .scaleAxesIndependently
        view.toolTip = "拖动移动贴图，双击或右键关闭"
        panel.contentView = view
        panel.delegate = self
        pins.append(panel)
        panel.orderFrontRegardless()
    }

    func windowWillClose(_ notification: Notification) {
        if let panel = notification.object as? NSPanel { pins.removeAll { $0 === panel } }
    }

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
            quickRegion()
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

// MARK: - Region editor. All coordinates are in display points, origin at bottom left.

// One front-to-back geometry snapshot per capture. Do not retain window
// titles or process identifiers, and never enumerate on pointer movement.
private struct WindowTargets {
    let windows: [CGRect]
    let appMenus: [CGRect]
    let frontWindow: CGRect?

    static func snapshot(mainTop: CGFloat) -> WindowTargets {
        let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]] ?? []
        let active = NSWorkspace.shared.frontmostApplication?.processIdentifier
        let dock = Int(CGWindowLevelForKey(.dockWindow))
        let menu = Int(CGWindowLevelForKey(.mainMenuWindow))
        let popup = Int(CGWindowLevelForKey(.popUpMenuWindow))
        var windows: [CGRect] = [], menus: [CGRect] = []
        var front: CGRect?
        for row in rows {
            guard let layer = row[kCGWindowLayer as String] as? Int,
                  let pid = row[kCGWindowOwnerPID as String] as? pid_t,
                  pid != ProcessInfo.processInfo.processIdentifier,
                  (row[kCGWindowAlpha as String] as? Double ?? 1) > 0.05,
                  let rect = row[kCGWindowBounds as String] as? NSDictionary,
                  let q = CGRect(dictionaryRepresentation: rect),
                  q.width >= 36, q.height >= 22 else { continue }
            // Quartz has a top-left origin on the primary display. AppKit
            // uses a bottom-left origin, also for displays above or to its left.
            let frame = CGRect(x: q.minX, y: mainTop - q.maxY, width: q.width, height: q.height)
            if layer == menu || (layer == popup && pid == active) {
                menus.append(frame)
            } else if layer >= 0 && layer < dock {
                windows.append(frame)
                if layer == 0 && pid == active && front == nil { front = frame }
            }
        }
        return WindowTargets(windows: windows, appMenus: menus, frontWindow: front)
    }

    func clipped(to screen: CGRect) -> WindowTargets {
        func local(_ frame: CGRect) -> CGRect? {
            let visible = frame.intersection(screen)
            guard visible.width >= 4, visible.height >= 4 else { return nil }
            return visible.offsetBy(dx: -screen.minX, dy: -screen.minY)
        }
        return WindowTargets(windows: windows.compactMap(local), appMenus: appMenus.compactMap(local),
                             frontWindow: frontWindow.flatMap(local))
    }

    func at(_ point: CGPoint) -> CGRect? {
        if let frontWindow, appMenus.contains(where: { $0.contains(point) }) { return frontWindow }
        return windows.first { $0.contains(point) }
    }
}

private struct FrozenDisplay {
    let image: CGImage
    let size: CGSize
    let targets: WindowTargets?

    init(image: CGImage, size: CGSize, targets: WindowTargets? = nil) {
        self.image = image
        self.size = size
        self.targets = targets
    }

    @MainActor
    static func snapshot() async throws -> [(NSScreen, FrozenDisplay)] {
        let screens = NSScreen.screens
        var frames: [(NSScreen, FrozenDisplay)] = []
        let targets: SCShareableContent?
        if #available(macOS 14, *) {
            targets = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        } else { targets = nil }
        let regions = WindowTargets.snapshot(mainTop: screens.first?.frame.maxY ?? 0)
        for screen in screens {
            guard let id = (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value else { continue }
            let image: CGImage
            if #available(macOS 14, *) {
                guard let display = targets?.displays.first(where: { $0.displayID == id }) else { continue }
                let config = SCStreamConfiguration()
                config.width = Int(screen.frame.width * screen.backingScaleFactor)
                config.height = Int(screen.frame.height * screen.backingScaleFactor)
                config.showsCursor = false
                let filter = SCContentFilter(display: display, excludingWindows: [])
                image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
            } else {
                guard let captured = CGDisplayCreateImage(id) else { continue }
                image = captured
            }
            frames.append((screen, FrozenDisplay(image: image, size: screen.frame.size, targets: regions.clipped(to: screen.frame))))
        }
        return frames
    }

    var scale: CGFloat { CGFloat(image.width) / size.width }
    func pixels(_ rect: CGRect) -> CGRect {
        let sy = CGFloat(image.height) / size.height
        return CGRect(x: rect.minX * scale, y: (size.height - rect.maxY) * sy,
                      width: rect.width * scale, height: rect.height * sy).integral
            .intersection(CGRect(x: 0, y: 0, width: image.width, height: image.height))
    }

    func region(_ rect: CGRect, marks: [Markup]) -> CGImage? {
        let px = pixels(rect)
        guard !px.isEmpty, let source = image.cropping(to: px) else { return nil }
        if marks.isEmpty { return source }
        guard let context = CGContext(data: nil, width: source.width, height: source.height,
                                      bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.draw(source, in: CGRect(origin: .zero, size: px.size))
        context.translateBy(x: -px.minX, y: px.maxY - CGFloat(image.height))
        context.scaleBy(x: scale, y: CGFloat(image.height) / size.height)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
        marks.forEach { $0.paint() }
        NSGraphicsContext.restoreGraphicsState()
        return context.makeImage()
    }

    // Keep the pixelated patch rather than repeatedly resampling a full Retina screen.
    func mosaic(_ rect: CGRect) -> CGImage? {
        guard let patch = image.cropping(to: pixels(rect)),
              let context = CGContext(data: nil, width: max(1, Int(rect.width/12)), height: max(1, Int(rect.height/12)),
                                      bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.interpolationQuality = .high
        context.draw(patch, in: CGRect(x: 0, y: 0, width: context.width, height: context.height))
        return context.makeImage()
    }
}

private enum ShotTool: Int, CaseIterable {
    case box, circle, line, arrow, pen, mosaic, text, number, color, undo, cancel, pin, ocr, translate, save, copy
    var info: (String, String) {
        switch self {
        case .box: return ("square", "矩形  R")
        case .circle: return ("circle", "椭圆  O")
        case .line: return ("line.diagonal", "直线  L")
        case .arrow: return ("arrow.up.right", "箭头  A")
        case .pen: return ("pencil", "画笔  P")
        case .mosaic: return ("square.grid.3x3.fill", "马赛克  M")
        case .text: return ("textformat", "文字  T")
        case .number: return ("1.circle.fill", "序号  N")
        case .color: return ("circle.fill", "切换标注颜色")
        case .undo: return ("arrow.uturn.backward", "撤销  ⌘Z")
        case .cancel: return ("xmark", "取消  Esc")
        case .pin: return ("pin", "置顶贴图  双击关闭")
        case .ocr: return ("text.viewfinder", "识别文字  V")
        case .translate: return ("character.book.closed", "本地翻译  F")
        case .save: return ("square.and.arrow.down", "保存为 PNG  ⌘S")
        case .copy: return ("doc.on.doc", "复制截图  ↩")
        }
    }
}

private func between(_ a: CGPoint, _ b: CGPoint) -> CGRect {
    CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x-b.x), height: abs(a.y-b.y))
}

private struct Markup {
    let tool: ShotTool
    let color: NSColor
    var points: [CGPoint]
    var label = ""
    var patch: CGImage?

    func paint() {
        guard let first = points.first, let last = points.last else { return }
        let rect = between(first, last)
        color.setStroke()
        color.setFill()
        let path: NSBezierPath
        switch tool {
        case .box: path = NSBezierPath(rect: rect)
        case .circle: path = NSBezierPath(ovalIn: rect)
        case .line, .pen, .arrow:
            path = NSBezierPath()
            path.move(to: first)
            for p in points.dropFirst() { path.line(to: p) }
            if tool == .arrow {
                let angle = atan2(last.y - first.y, last.x - first.x)
                for offset: CGFloat in [-0.48, 0.48] {
                    path.move(to: last)
                    path.line(to: CGPoint(x: last.x - 14*cos(angle+offset), y: last.y - 14*sin(angle+offset)))
                }
            }
        case .mosaic:
            if let patch, let context = NSGraphicsContext.current?.cgContext {
                context.saveGState()
                context.interpolationQuality = .none
                context.draw(patch, in: rect)
                context.restoreGState()
            } else { NSColor.darkGray.setFill(); rect.fill() }
            return
        case .text, .number:
            let numbered = tool == .number
            let font = NSFont.systemFont(ofSize: numbered ? 14 : 20, weight: .semibold)
            let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: numbered ? NSColor.white : color]
            let size = label.size(withAttributes: attrs)
            if numbered {
                let d = max(26, size.width+10)
                NSBezierPath(ovalIn: CGRect(x: first.x-d/2, y: first.y-d/2, width: d, height: d)).fill()
            }
            label.draw(at: CGPoint(x: first.x - (numbered ? size.width/2 : 0), y: first.y-size.height/2), withAttributes: attrs)
            return
        default: return
        }
        path.lineWidth = 3
        path.lineCapStyle = .round
        path.lineJoinStyle = .round
        path.stroke()
    }
}

private enum ShotText {
    static func recognize(_ image: CGImage) throws -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US", "zh-Hant"]
        request.usesLanguageCorrection = true
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
            .joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    struct Translation: Decodable {
        let ok: Bool
        let text: String?
        let target: String?
        let error: String?
    }

    static func translate(_ input: String, target: String, node: URL, script: URL, task: Process) -> Translation {
        let failure = Translation(ok: false, text: nil, target: nil, error: "本地翻译不可用，请在截屏设置中检查模型。")
        let source = Pipe(), output = Pipe()
        task.executableURL = node
        task.arguments = [script.path, "--target", target]
        task.standardInput = source
        task.standardOutput = output
        task.standardError = FileHandle.nullDevice
        do {
            try task.run()
            let timeout = DispatchWorkItem { if task.isRunning { task.terminate() } }
            DispatchQueue.global().asyncAfter(deadline: .now()+90, execute: timeout)
            defer { timeout.cancel() }
            try source.fileHandleForWriting.write(contentsOf: Data(input.utf8))
            try source.fileHandleForWriting.close()
            let data = output.fileHandleForReading.readDataToEndOfFile()
            task.waitUntilExit()
            return try JSONDecoder().decode(Translation.self, from: data)
        } catch {
            try? source.fileHandleForWriting.close()
            if task.isRunning { task.terminate() }
            return failure
        }
    }

    @discardableResult static func copy(_ text: String, to board: NSPasteboard) -> Bool {
        guard !text.isEmpty else { return false }
        board.clearContents()
        return board.setString(text, forType: .string)
    }
}

private final class ShotPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

private final class PinnedImage: NSImageView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func mouseDown(with event: NSEvent) {
        if event.clickCount > 1 { window?.close() }
        else { window?.performDrag(with: event) }
    }
    override func rightMouseDown(with event: NSEvent) { window?.close() }
}

private final class ShotButton: NSButton {
    private var hover: NSTrackingArea?
    var chosen = false { didSet { refresh() } }
    private var over = false
    private func refresh() {
        layer?.backgroundColor = (chosen ? NSColor.systemBlue.withAlphaComponent(0.15) :
            over && isEnabled ? NSColor.black.withAlphaComponent(0.065) : .clear).cgColor
    }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let hover { removeTrackingArea(hover) }
        let tracking = NSTrackingArea(rect: bounds, options: [.activeAlways, .mouseEnteredAndExited, .inVisibleRect], owner: self, userInfo: nil)
        addTrackingArea(tracking)
        hover = tracking
    }
    override func mouseEntered(with event: NSEvent) { over = true; refresh() }
    override func mouseExited(with event: NSEvent) { over = false; refresh() }
}

private func card(_ view: NSView, radius: CGFloat) {
    view.appearance = NSAppearance(named: .aqua)
    view.wantsLayer = true
    view.layer?.backgroundColor = NSColor.white.cgColor
    view.layer?.cornerRadius = radius
    let shadow = NSShadow()
    shadow.shadowColor = NSColor.black.withAlphaComponent(0.27)
    shadow.shadowBlurRadius = 16
    shadow.shadowOffset = CGSize(width: 0, height: -4)
    view.shadow = shadow
}

private final class ShotToolbar: NSView {
    private var buttons = [ShotButton]()
    private var dividers = [NSView]()
    var tap: ((ShotTool) -> Void)?

    override init(frame: NSRect) {
        super.init(frame: frame)
        card(self, radius: 22)
        for tool in ShotTool.allCases {
            let (symbol, label) = tool.info
            let button = ShotButton(frame: .zero)
            button.isBordered = false
            button.title = ""
            button.imagePosition = .imageOnly
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
                ?? NSImage(systemSymbolName: tool == .translate ? "globe" : "circle", accessibilityDescription: label)
            button.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 17, weight: .medium)
            button.toolTip = label
            button.setAccessibilityLabel(label)
            button.tag = tool.rawValue
            button.wantsLayer = true
            button.layer?.cornerRadius = 10
            button.target = self
            button.action = #selector(clicked(_:))
            button.refusesFirstResponder = true
            addSubview(button)
            buttons.append(button)
        }
        for _ in 0..<2 {
            let line = NSView()
            line.wantsLayer = true
            line.layer?.backgroundColor = NSColor(white: 0.83, alpha: 1).cgColor
            addSubview(line)
            dividers.append(line)
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    @objc private func clicked(_ sender: NSButton) {
        if let tool = ShotTool(rawValue: sender.tag) { tap?(tool) }
    }

    func update(tool: ShotTool?, color: NSColor, undo: Bool, available: CGFloat) {
        let columns = min(buttons.count, max(1, Int((available - 24) / 32)))
        let rows = (buttons.count + columns - 1) / columns
        let cell = min(39, (available-24) / CGFloat(columns))
        let gaps: [Int] = [ShotTool.undo.rawValue, ShotTool.pin.rawValue]
        let oneLine = rows == 1
        let height = CGFloat(rows*36+8)
        setFrameSize(NSSize(width: ceil(cell*CGFloat(columns)) + (oneLine ? 24 : 14), height: height))
        layer?.cornerRadius = oneLine ? 22 : 14
        for (i, button) in buttons.enumerated() {
            guard let kind = ShotTool(rawValue: i) else { continue }
            button.isEnabled = kind != .undo || undo
            button.chosen = tool == kind
            switch kind {
            case .cancel: button.contentTintColor = .systemRed
            case .color: button.contentTintColor = color
            case .copy, .translate: button.contentTintColor = .systemBlue
            default: button.contentTintColor = button.chosen ? .systemBlue : .darkGray
            }
            let x = 7 + CGFloat(i%columns) * cell + (oneLine ? CGFloat(gaps.filter { i >= $0 }.count)*5 : 0)
            let y = height - 39 - CGFloat(i/columns) * 36
            button.frame = CGRect(x: x, y: y, width: cell-1, height: 34).integral
        }
        for (i, divider) in dividers.enumerated() {
            divider.isHidden = !oneLine
            divider.frame = CGRect(x: buttons[gaps[i]].frame.minX-3, y: 12, width: 1, height: 20)
        }
    }
}

private final class ShotReader: NSView {
    private let board: NSPasteboard
    private let source = NSTextView()
    private let result = NSTextView()
    private let note = NSTextField(labelWithString: "")
    private let heading = NSTextField(labelWithString: "文字识别")
    private let target = NSSegmentedControl(labels: ["自动", "中文", "英文"], trackingMode: .selectOne, target: nil, action: nil)
    private let copySource = NSButton(title: "复制原文", target: nil, action: nil)
    private let copyResult = NSButton(title: "复制译文", target: nil, action: nil)
    private let translate = NSButton(title: "翻译", target: nil, action: nil)
    private let node: URL
    private let script: URL
    private var generation = UUID()
    private var task: Process?
    var onClose: (() -> Void)?
    var onReady: ((Bool) -> Void)?

    init(width: CGFloat, height: CGFloat, node: URL, script: URL, board: NSPasteboard) {
        self.board = board
        self.node = node
        self.script = script
        super.init(frame: NSRect(x: 0, y: 0, width: width, height: height))
        card(self, radius: 17)
        heading.font = .systemFont(ofSize: 16, weight: .semibold)
        heading.frame = NSRect(x: 18, y: height-39, width: width-74, height: 23)
        addSubview(heading)
        let close = NSButton(image: NSImage(systemSymbolName: "xmark.circle.fill", accessibilityDescription: "关闭文字面板")!,
                             target: self, action: #selector(closeReader))
        close.isBordered = false
        close.contentTintColor = .secondaryLabelColor
        close.frame = NSRect(x: width-42, y: height-39, width: 26, height: 26)
        addSubview(close)
        let h = floor((height-178)/2)
        for (i, text) in [source, result].enumerated() {
            let scroll = NSScrollView(frame: NSRect(x: 16, y: i == 0 ? height-52-h : 81, width: width-32, height: h))
            scroll.wantsLayer = true
            scroll.layer?.cornerRadius = 9
            scroll.hasVerticalScroller = true
            scroll.autohidesScrollers = true
            scroll.drawsBackground = false
            text.frame = CGRect(origin: .zero, size: scroll.contentSize)
            text.font = .systemFont(ofSize: 14)
            text.isEditable = false
            text.isSelectable = true
            text.textColor = .labelColor
            text.backgroundColor = NSColor(white: 0.965, alpha: 1)
            text.textContainerInset = NSSize(width: 7, height: 9)
            text.isVerticallyResizable = true
            text.isHorizontallyResizable = false
            text.autoresizingMask = .width
            text.textContainer?.widthTracksTextView = true
            text.setAccessibilityLabel(i == 0 ? "原文" : "译文")
            scroll.documentView = text
            addSubview(scroll)
        }
        target.frame = NSRect(x: 13, y: 90+h, width: width-126, height: 28)
        target.selectedSegment = 0
        target.target = self
        target.action = #selector(runTranslation)
        target.setAccessibilityLabel("翻译为")
        addSubview(target)
        let frames = [(copySource, CGFloat(12), CGFloat(9), #selector(copyText(_:))),
                      (copyResult, width-108, CGFloat(9), #selector(copyText(_:))),
                      (translate, width-108, CGFloat(90+h), #selector(runTranslation))]
        for (button, x, y, selector) in frames {
            button.frame = NSRect(x: x, y: y, width: 96, height: 29)
            button.bezelStyle = .rounded
            button.target = self
            button.action = selector
            button.refusesFirstResponder = true
            addSubview(button)
        }
        copyResult.bezelColor = .systemBlue
        note.font = .systemFont(ofSize: 11)
        note.textColor = .secondaryLabelColor
        note.maximumNumberOfLines = 2
        note.cell?.wraps = true
        note.frame = NSRect(x: 18, y: 40, width: width-36, height: 32)
        addSubview(note)
    }
    required init?(coder: NSCoder) { fatalError() }

    @objc private func closeReader() { onClose?() }

    func invalidate() {
        generation = UUID()
        if let task, task.isRunning { task.terminate() }
        task = nil
    }

    func read(_ image: CGImage, translateNow: Bool) {
        invalidate()
        let token = generation
        source.string = ""
        result.string = ""
        copySource.isEnabled = false
        copyResult.isEnabled = false
        translate.isEnabled = false
        target.isEnabled = false
        heading.stringValue = "正在识别…"
        note.stringValue = "使用本机文字识别，截图保留在本机。"
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let text = try? ShotText.recognize(image)
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == token else { return }
                self.heading.stringValue = "文字识别"
                guard let text, !text.isEmpty else {
                    self.note.stringValue = "未识别到文字，请调整选区后再试。"
                    self.onReady?(false)
                    return
                }
                self.source.string = text
                self.copySource.isEnabled = true
                self.translate.isEnabled = true
                self.target.isEnabled = true
                self.note.stringValue = "自动识别中英文，也可以指定目标语言。"
                if translateNow { self.runTranslation() } else { self.onReady?(true) }
            }
        }
    }

    @objc private func runTranslation() {
        let input = source.string
        guard !input.isEmpty else { return }
        invalidate()
        let token = generation
        let process = Process()
        task = process
        let lang = ["auto", "zh", "en"][max(0, target.selectedSegment)]
        translate.isEnabled = false
        target.isEnabled = false
        copyResult.isEnabled = false
        result.string = ""
        heading.stringValue = "本地翻译"
        note.stringValue = "正在使用本地小模型翻译…"
        DispatchQueue.global(qos: .userInitiated).async { [weak self, node, script] in
            let response = ShotText.translate(input, target: lang, node: node, script: script, task: process)
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == token else { return }
                self.task = nil
                self.translate.isEnabled = true
                self.target.isEnabled = true
                guard response.ok, let output = response.text, !output.isEmpty else {
                    self.note.stringValue = response.error ?? "翻译未完成，请重试。"
                    self.note.toolTip = self.note.stringValue
                    self.onReady?(false)
                    return
                }
                self.result.string = output
                self.copyResult.isEnabled = true
                let language = response.target == "en" ? "英文" : "中文"
                self.note.stringValue = "已翻译为" + language + " · 本机处理"
                self.note.toolTip = nil
                self.onReady?(true)
            }
        }
    }

    @objc private func copyText(_ sender: NSButton) {
        let value = sender === copyResult ? result.string : source.string
        note.stringValue = ShotText.copy(value, to: board) ? (sender === copyResult ? "已复制译文" : "已复制原文") : "复制失败，请重试。"
    }

    #if AIYOU_CAPTURE_FIXTURE
    func testCopy(translated: Bool) -> [String: Any] {
        let value = translated ? result.string : source.string
        let status = note.stringValue
        (translated ? copyResult : copySource).performClick(nil)
        let ok = !value.isEmpty && board.string(forType: .string) == value
        return ["ocr": source.string, "translation": result.string, "copyMatches": ok, "status": status]
    }
    #endif
}

private final class ShotCanvas: NSView, NSTextFieldDelegate {
    private enum Drag {
        case pendingWindow, new, move, resize(Int), mark
    }
    private var hovered: CGRect?
    private var tracking: NSTrackingArea?
    var canPreview: (() -> Bool)?
    var hasSelection: Bool { drag != nil || !area.isEmpty }

    private let board: NSPasteboard
    private let frozen: FrozenDisplay
    private let bar = ShotToolbar(frame: .zero)
    private let reader: ShotReader
    private let palette: [NSColor] = [.systemRed, .systemBlue, .systemGreen, .systemOrange, .systemPurple, .black, .white]
    private var color = 0
    private var tool: ShotTool?
    private var area = CGRect.zero
    private var initial = CGRect.zero
    private var anchor = CGPoint.zero
    private var drag: Drag?
    private var marks: [Markup] = []
    private var draft: Markup?
    private var field: NSTextField?
    private var safe: CGRect { bounds.insetBy(dx: 10, dy: 10) }
    var onSelect: (() -> Void)?
    var onFinish: (() -> Void)?
    var onPin: ((CGImage, CGRect) -> Void)?
    var onSave: ((Data) -> Void)?

    init(frozen: FrozenDisplay, node: URL, script: URL, board: NSPasteboard = .general) {
        self.board = board
        self.frozen = frozen
        reader = ShotReader(width: min(368, frozen.size.width-24), height: min(410, frozen.size.height-24), node: node, script: script, board: board)
        super.init(frame: CGRect(origin: .zero, size: frozen.size))
        bar.tap = { [weak self] tool in self?.performTool(tool) }
        reader.onClose = { [weak self] in self?.closeReader() }
        bar.isHidden = true
        reader.isHidden = true
        addSubview(bar)
        addSubview(reader)
    }
    required init?(coder: NSCoder) { fatalError() }
    override var acceptsFirstResponder: Bool { true }
    override var isOpaque: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let region = NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect, .mouseMoved, .mouseEnteredAndExited],
                                    owner: self, userInfo: nil)
        addTrackingArea(region)
        tracking = region
    }

    func preview(at point: CGPoint?) {
        guard !hasSelection else { return }
        let next = point.flatMap { frozen.targets?.at($0) }
        guard hovered != next, next == nil || canPreview?() != false else { return }
        hovered = next
        needsDisplay = true
    }

    override func mouseMoved(with event: NSEvent) { preview(at: convert(event.locationInWindow, from: nil)) }
    override func mouseEntered(with event: NSEvent) { mouseMoved(with: event) }
    override func mouseExited(with event: NSEvent) { preview(at: nil) }

    override func resetCursorRects() {
        addCursorRect(bounds, cursor: .crosshair)
        if !area.isEmpty {
            if tool == nil { addCursorRect(area, cursor: .openHand) }
            for (i,p) in handles.enumerated() {
                let cursor: NSCursor = i == 1 || i == 5 ? .resizeUpDown : i == 3 || i == 7 ? .resizeLeftRight : .crosshair
                addCursorRect(CGRect(x: p.x-5, y: p.y-5, width: 10, height: 10), cursor: cursor)
            }
        }
        if !bar.isHidden { addCursorRect(bar.frame, cursor: .arrow) }
        if !reader.isHidden { addCursorRect(reader.frame, cursor: .arrow) }
    }

    private var handles: [CGPoint] {
        [CGPoint(x: area.minX, y: area.minY), CGPoint(x: area.midX, y: area.minY), CGPoint(x: area.maxX, y: area.minY),
         CGPoint(x: area.maxX, y: area.midY), CGPoint(x: area.maxX, y: area.maxY), CGPoint(x: area.midX, y: area.maxY),
         CGPoint(x: area.minX, y: area.maxY), CGPoint(x: area.minX, y: area.midY)]
    }
    private func bounded(_ point: CGPoint, in rect: CGRect) -> CGPoint {
        CGPoint(x: max(rect.minX,min(point.x,rect.maxX)), y: max(rect.minY,min(point.y,rect.maxY)))
    }
    private func place(_ view: NSView, origins: [CGPoint], avoiding rects: [CGRect]) {
        let width = view.frame.width, height = view.frame.height
        let range = CGRect(x: safe.minX, y: safe.minY, width: max(0,safe.width-width), height: max(0,safe.height-height))
        let positions = origins.map { bounded($0, in: range) }
        for p in positions {
            let frame = CGRect(origin: p, size: view.frame.size)
            if !rects.contains(where: { $0.intersects(frame) }) { view.setFrameOrigin(p); return }
        }
        if let p = positions.first { view.setFrameOrigin(p) }
    }

    private func refresh() {
        needsDisplay = true
        bar.isHidden = area.isEmpty || drag != nil || field != nil
        window?.invalidateCursorRects(for: self)
        guard !bar.isHidden else { return }
        bar.update(tool: tool, color: palette[color], undo: !marks.isEmpty, available: safe.width)
        let bx = floor(area.midX - bar.frame.width/2)
        let below = CGPoint(x: bx, y: area.minY-16-bar.frame.height)
        place(bar, origins: [below, CGPoint(x: bx, y: area.maxY+16)], avoiding: [area])
        guard !reader.isHidden else { return }
        let w = reader.frame.width, h = reader.frame.height
        let top = area.maxY-h
        let options = [CGPoint(x: area.maxX+18, y: top), CGPoint(x: area.minX-18-w, y: top),
                       CGPoint(x: area.maxX-w, y: bar.frame.minY-h-12), CGPoint(x: area.maxX-w, y: area.maxY+15)]
        place(reader, origins: options, avoiding: [area,bar.frame])
        if reader.frame.intersects(bar.frame) {
            place(reader, origins: [CGPoint(x: safe.maxX-w, y: safe.maxY-h),CGPoint(x: safe.maxX-w,y: safe.minY)], avoiding: [bar.frame])
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.draw(frozen.image, in: bounds)
        let target = hovered ?? area
        let cover = NSBezierPath(rect: bounds)
        if !target.isEmpty { cover.appendRect(target) }
        cover.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(0.51).setFill()
        cover.fill()
        guard !target.isEmpty else {
            let help = "单击选中窗口   ·   拖动自由框选   ·   Esc 取消"
            let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 15,weight: .medium), .foregroundColor: NSColor.white]
            let width = help.size(withAttributes: attrs).width
            NSColor.black.withAlphaComponent(0.6).setFill()
            NSBezierPath(roundedRect: CGRect(x: bounds.midX-width/2-17, y: bounds.midY-19,width: width+34,height:38),xRadius:19,yRadius:19).fill()
            help.draw(at: CGPoint(x: bounds.midX-width/2, y: bounds.midY-9), withAttributes: attrs)
            return
        }
        context.saveGState()
        context.clip(to: area)
        marks.forEach { $0.paint() }
        draft?.paint()
        context.restoreGState()
        let blue = NSColor(srgbRed: 0.06, green: 0.41, blue: 1, alpha: 1)
        blue.setStroke()
        let border = NSBezierPath(rect: hovered == nil ? area.insetBy(dx: -1,dy: -1) : target.insetBy(dx: 1,dy: 1))
        border.lineWidth = 2
        border.stroke()
        for p in hovered == nil ? handles : [] {
            let dot = NSBezierPath(ovalIn: CGRect(x: p.x-3.5,y: p.y-3.5,width: 7,height: 7))
            NSColor.white.setFill()
            dot.fill()
            dot.lineWidth = 1.5
            dot.stroke()
        }
        let px = frozen.pixels(target)
        let hint = hovered == nil ? "" : "单击选窗 · 拖动框选    "
        let label = "\(hint)\(Int(px.width)) × \(Int(px.height))  px"
        let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .semibold),.foregroundColor: NSColor.white]
        let width = label.size(withAttributes: attrs).width+20
        let x = max(safe.minX,min(safe.maxX-width,target.minX))
        var y = target.maxY+10
        if y+26 > safe.maxY || (!bar.isHidden && bar.frame.intersects(CGRect(x:x,y:y,width:width,height:26))) {
            y = max(safe.minY, target.maxY-36)
        }
        blue.setFill()
        NSBezierPath(roundedRect: CGRect(x:x,y:y,width:width,height:26), xRadius:5,yRadius:5).fill()
        label.draw(at: CGPoint(x:x+10,y:y+5),withAttributes:attrs)
    }

    func reset() {
        invalidateReader()
        field?.removeFromSuperview()
        field = nil
        hovered = nil
        area = .zero
        drag = nil
        marks.removeAll()
        draft = nil
        tool = nil
        refresh()
    }

    private func invalidateReader() {
        reader.invalidate()
        reader.isHidden = true
    }
    private func closeReader() {
        invalidateReader()
        window?.makeFirstResponder(self)
        refresh()
    }

    override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        window?.makeKey()
        if field != nil { finishText() }
        window?.makeFirstResponder(self)
        onSelect?()
        invalidateReader()
        anchor = p
        // Recompute on press so a fast click before the first movement works.
        hovered = area.isEmpty ? frozen.targets?.at(p) : nil
        initial = area
        if !area.isEmpty, let index = handles.firstIndex(where: { abs($0.x-p.x)<=6 && abs($0.y-p.y)<=6 }) {
            drag = .resize(index)
        } else if area.isEmpty || !area.contains(p) {
            marks.removeAll()
            tool = nil
            area = .zero
            drag = hovered == nil ? .new : .pendingWindow
        } else if tool == nil || event.modifierFlags.contains(.option) {
            if event.clickCount >= 2 { performTool(.copy); return }
            drag = .move
        } else if let tool {
            switch tool {
            case .text:
                let input = NSTextField()
                input.delegate = self
                input.frame = CGRect(x: min(p.x, bounds.maxX-150), y: max(0, min(p.y-16,bounds.maxY-32)),
                                     width: min(430, max(150,bounds.maxX-p.x)), height: 32)
                input.font = .systemFont(ofSize: 20, weight: .semibold)
                input.textColor = palette[color]
                input.backgroundColor = color == 6 ? .darkGray : .white
                input.placeholderString = "输入文字后回车"
                field = input
                addSubview(input)
                window?.makeFirstResponder(input)
            case .number:
                let number = marks.filter { $0.tool == .number }.count+1
                marks.append(Markup(tool: tool, color: palette[color], points: [p], label: String(number)))
            default:
                draft = Markup(tool: tool, color: palette[color], points: [p,p])
                drag = .mark
            }
        }
        refresh()
    }

    override func mouseDragged(with event: NSEvent) {
        guard let drag else { return }
        let p = bounded(convert(event.locationInWindow, from: nil), in: bounds)
        switch drag {
        case .pendingWindow:
            guard max(abs(p.x-anchor.x), abs(p.y-anchor.y)) >= 4 else { return }
            hovered = nil
            self.drag = .new
            fallthrough
        case .new: area = between(anchor,p).integral
        case .move:
            area.origin = bounded(CGPoint(x: (initial.minX+p.x-anchor.x).rounded(), y: (initial.minY+p.y-anchor.y).rounded()),
                                  in: CGRect(x: 0, y: 0, width: bounds.width-area.width,height: bounds.height-area.height))
        case .resize(let i):
            let left = [0,6,7].contains(i) ? min(p.x,initial.maxX-4) : initial.minX
            let right = [2,3,4].contains(i) ? max(p.x,initial.minX+4) : initial.maxX
            let bottom = [0,1,2].contains(i) ? min(p.y,initial.maxY-4) : initial.minY
            let top = [4,5,6].contains(i) ? max(p.y,initial.minY+4) : initial.maxY
            area = CGRect(x:left, y:bottom, width:right-left, height:top-bottom).integral
        case .mark:
            let end = bounded(p, in: area)
            if draft?.tool == .pen { draft?.points.append(end) }
            else { draft?.points = [anchor,end] }
        }
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        guard drag != nil else { return }
        mouseDragged(with: event)
        if case .pendingWindow = drag, let hovered { area = hovered }
        hovered = nil
        if var mark = draft, let end = mark.points.last {
            if mark.tool == .mosaic { mark.patch = frozen.mosaic(between(anchor,end)) }
            if abs(end.x-anchor.x)+abs(end.y-anchor.y) >= 2 || mark.tool == .pen { marks.append(mark) }
        }
        if area.width < 4 || area.height < 4 { area = .zero }
        drag = nil
        draft = nil
        refresh()
    }

    private func finishText(cancel: Bool = false) {
        guard let input = field else { return }
        field = nil
        let label = input.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if !cancel && !label.isEmpty {
            let font = NSFont.systemFont(ofSize: 20,weight: .semibold)
            let width = label.size(withAttributes: [.font:font]).width
            let p = CGPoint(x: max(area.minX,min(anchor.x,area.maxX-width)), y: max(area.minY+12,min(anchor.y,area.maxY-12)))
            marks.append(Markup(tool: .text,color: palette[color],points:[p],label:label))
        }
        input.removeFromSuperview()
        window?.makeFirstResponder(self)
        refresh()
    }
    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        let cancel = commandSelector == #selector(cancelOperation(_:))
        guard cancel || commandSelector == #selector(insertNewline(_:)) else { return false }
        finishText(cancel: cancel)
        return true
    }

    override func rightMouseDown(with event: NSEvent) { cancelOperation(self) }
    override func cancelOperation(_ sender: Any?) {
        if field != nil { finishText(cancel: true) }
        else if !reader.isHidden { closeReader() }
        else { onFinish?() }
    }
    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 { cancelOperation(self); return }
        guard !area.isEmpty, drag == nil else { return }
        if event.keyCode == 36 || event.keyCode == 76 { performTool(.copy); return }
        let key = event.charactersIgnoringModifiers?.lowercased() ?? ""
        let keys: [String: ShotTool] = event.modifierFlags.contains(.command)
            ? ["z": .undo,"s": .save,"c": .copy]
            : ["r": .box,"o": .circle,"l": .line,"a": .arrow,"p": .pen,"m": .mosaic,"t": .text,"n": .number,"v": .ocr,"f": .translate]
        if let item = keys[key] { performTool(item) }
        else { super.keyDown(with: event) }
    }

    private func performTool(_ item: ShotTool) {
        guard !area.isEmpty else { return }
        finishText()
        invalidateReader()
        window?.makeFirstResponder(self)
        switch item {
        case .undo: if !marks.isEmpty { marks.removeLast() }
        case .color: color = (color+1)%palette.count
        case .cancel: onFinish?(); return
        case .save, .pin, .copy, .ocr, .translate:
            guard let image = frozen.region(area,marks: marks) else { NSSound.beep(); return }
            switch item {
            case .pin: onPin?(image, window?.convertToScreen(area) ?? area); return
            case .save:
                guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png,properties: [:]) else { NSSound.beep(); return }
                onSave?(png)
                return
            case .copy:
                let bitmap = NSBitmapImageRep(cgImage: image)
                bitmap.size = area.size
                guard let png = bitmap.representation(using: .png, properties: [:]) else { NSSound.beep(); return }
                let item = NSPasteboardItem()
                item.setData(png, forType: .png)
                if let tiff = bitmap.tiffRepresentation { item.setData(tiff, forType: .tiff) }
                board.clearContents()
                if board.writeObjects([item]) { onFinish?() }
                else { NSSound.beep() }
                return
            case .ocr, .translate:
                reader.isHidden = false
                reader.read(image,translateNow: item == .translate)
            default: break
            }
        default: tool = tool == item ? nil : item
        }
        refresh()
    }

    #if AIYOU_CAPTURE_FIXTURE
    // Isolated fixture export. Never request a display image or touch the user's clipboard.
    static func demo(input: URL, output: URL, translation: (URL,URL)?) throws -> Bool {
        guard let source = NSBitmapImageRep(data: try Data(contentsOf: input))?.cgImage,
              source.width >= 700, source.height >= 500 else { return false }
        let size = CGSize(width: source.width, height: source.height)
        let verify = NSPasteboard.withUniqueName()
        defer { verify.releaseGlobally() }
        let canvas = ShotCanvas(frozen: FrozenDisplay(image: source,size: size), node: translation?.0 ?? input, script: translation?.1 ?? input, board: verify)
        let panel = ShotPanel(contentRect: CGRect(origin: .zero,size: size), styleMask: .borderless, backing: .buffered, defer: false)
        panel.contentView = canvas
        canvas.area = CGRect(x: round(size.width*0.12), y: round(size.height*0.34), width: round(size.width*0.50), height: round(size.height*0.46))
        canvas.marks = [
            Markup(tool: .number, color: .systemRed, points: [CGPoint(x: canvas.area.minX+23,y: canvas.area.maxY-47)],label:"1"),
            Markup(tool: .arrow, color: .systemRed, points: [CGPoint(x: canvas.area.minX+390,y: canvas.area.minY+48),CGPoint(x: canvas.area.minX+284,y: canvas.area.minY+83)])
        ]
        var ready: Bool?
        canvas.reader.onReady = { ok in ready = ok }
        canvas.refresh()
        canvas.performTool(translation == nil ? .ocr : .translate)
        let deadline = Date().addingTimeInterval(105)
        while ready == nil && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.04)) }
        canvas.reader.onReady = nil
        RunLoop.current.run(until: Date().addingTimeInterval(0.12))
        canvas.layoutSubtreeIfNeeded()
        guard let rep = canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds) else { return false }
        canvas.cacheDisplay(in: canvas.bounds, to: rep)
        guard let png = rep.representation(using: .png, properties: [:]) else { return false }
        try png.write(to: output)
        let result = canvas.reader.testCopy(translated: translation != nil)
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
        return ready == true && result["copyMatches"] as? Bool == true
    }
    #endif
}

let arguments = CommandLine.arguments
if arguments.count == 2 {
    switch arguments[1] {
    case "--shortcut-status": exit(ShortcutClient().run(shortcutQuery))
    case "--configure-shortcut": exit(ShortcutClient().run(shortcutEdit))
    case "--capture-region": exit(ShortcutClient().run(regionCapture))
    default: exit(64)
    }
}
#if AIYOU_CAPTURE_FIXTURE
if arguments.count > 1 && arguments[1] == "--demo-editor" {
    guard arguments.count == 4 || arguments.count == 6 else { exit(64) }
    NSApplication.shared.setActivationPolicy(.accessory)
    let files = arguments.map { URL(fileURLWithPath: $0) }
    do {
        let translated = arguments.count == 6 ? (files[4], files[5]) : nil
        exit(try ShotCanvas.demo(input: files[2],output: files[3],translation: translated) ? 0 : 1)
    } catch { exit(1) }
}
#endif
guard arguments.count == 4 else { exit(64) }
let app = NSApplication.shared
let menu = ScreenshotMenu(launcher: arguments[1], node: arguments[2], bridge: arguments[3])
app.setActivationPolicy(.accessory)
app.delegate = menu
app.run()
