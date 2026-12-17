// Runs in the same Swift file as the production helper; no screen capture,
// settings write, global key binding, global clipboard or network access.
private func checkShortcutPicker() {
    let save = NSButton()
    let picker = ShortcutPicker(saved: nil, save: save)
    let key = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0,
                               windowNumber: 0, context: nil, characters: "\u{1}",
                               charactersIgnoringModifiers: "\u{1}", isARepeat: false, keyCode: UInt16(kVK_ANSI_A))!
    precondition(key.window == nil && picker.performKeyEquivalent(with: key))
    precondition(save.isEnabled && picker.draft?.label == "⌘A" && picker.draft?.replacesSelectAll == true)
    let ctrl = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .control, timestamp: 0,
                                windowNumber: 0, context: nil, characters: "\u{1}",
                                charactersIgnoringModifiers: "a", isARepeat: false, keyCode: UInt16(kVK_ANSI_A))!
    precondition(picker.record(ctrl) && picker.draft?.label == "⌃A" && picker.draft?.replacesSelectAll == false)
    let preset = picker.subviews.compactMap { $0 as? NSButton }.first!
    preset.performClick(nil)
    precondition(picker.draft?.label == "⌘A")
    let restored = try! JSONDecoder().decode(ScreenshotBinding.self, from: JSONEncoder().encode(picker.draft!))
    precondition(restored.label == "⌘A" && restored.modifiers == UInt32(cmdKey) && restored.keyCode == kVK_ANSI_A)
}

private extension ShotCanvas {
    static func checkWindowSelection() {
        let bounds = CGRect(x: -960, y: 300, width: 960, height: 720)
        let front = CGRect(x: 206, y: 120, width: 556, height: 420)
        let top = front.offsetBy(dx: bounds.minX, dy: bounds.minY)
        let back = CGRect(x: -1080, y: 500, width: 850, height: 480)
        let menu = CGRect(x: bounds.minX, y: bounds.maxY - 28, width: bounds.width, height: 28)
        let windows = WindowTargets(windows: [top, back], appMenus: [menu], frontWindow: top).clipped(to: bounds)
        precondition(windows.at(CGPoint(x: 48, y: 705)) == front)
        precondition(windows.at(CGPoint(x: 81, y: 399)) == CGRect(x: 0,y: 200,width: 730,height: 480))
        precondition(windows.at(CGPoint(x: 840, y: 115)) == nil)
        let image = CGContext(data: nil,width: 1920,height: 1440,bitsPerComponent: 8,bytesPerRow: 0,
                              space: CGColorSpaceCreateDeviceRGB(),bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!.makeImage()!
        let frozen = FrozenDisplay(image: image,size: bounds.size,targets: windows)
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let unused = URL(fileURLWithPath: "/dev/null")
        let view = ShotCanvas(frozen: frozen,node: unused,script: unused,board: board)
        let panel = ShotPanel(contentRect: CGRect(origin: .zero,size: bounds.size), styleMask: .borderless, backing: .buffered, defer: false)
        panel.isReleasedWhenClosed = false
        panel.contentView = view
        func event(_ type: NSEvent.EventType,_ x: CGFloat,_ y: CGFloat) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: CGPoint(x: x,y: y), modifierFlags: [], timestamp: 0,
                               windowNumber: panel.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 0)!
        }
        view.mouseMoved(with: event(.mouseMoved,245,530))
        precondition(view.hovered == front && view.area.isEmpty && view.bar.isHidden)
        view.mouseDown(with: event(.leftMouseDown,245,530))
        view.mouseUp(with: event(.leftMouseUp,247,531))
        precondition(view.area == front && view.hovered == nil && !view.bar.isHidden)
        view.mouseMoved(with: event(.mouseMoved,88,350))
        precondition(view.area == front && view.hovered == nil)
        let crop = frozen.region(view.area,marks: [])!
        precondition(crop.width == 1112 && crop.height == 840)
        view.reset()
        view.mouseDown(with: event(.leftMouseDown,245,530))
        view.mouseDragged(with: event(.leftMouseDragged,390,300))
        view.mouseUp(with: event(.leftMouseUp,390,300))
        precondition(view.area == CGRect(x: 245, y: 300, width: 145, height: 230))
        view.reset()
        view.mouseDown(with: event(.leftMouseDown,48,705))
        view.mouseUp(with: event(.leftMouseUp,48,705))
        precondition(view.area == front)
        view.reset()
        view.canPreview = { false }
        view.preview(at: CGPoint(x: 245,y: 530))
        precondition(view.hovered == nil && view.area.isEmpty)
        view.canPreview = nil
        view.mouseDown(with: event(.leftMouseDown,890,100))
        view.mouseUp(with: event(.leftMouseUp,890,100))
        precondition(view.area.isEmpty && view.bar.isHidden)
        panel.close()
    }
}
NSApplication.shared.setActivationPolicy(.accessory)
checkShortcutPicker()
ShotCanvas.checkWindowSelection()
print("PASS")
