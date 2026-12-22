import Carbon.HIToolbox
import Foundation

/// Global macOS Carbon hotkey (`⌘⇧K`) allowing users to summon Knotty & focus Quick-Create from any app.
@MainActor
final class GlobalHotkeyManager {
    private var hotKeyRef: EventHotKeyRef?
    private var eventHandlerRef: EventHandlerRef?
    private var onTrigger: (() -> Void)?

    private static weak var activeInstance: GlobalHotkeyManager?
    private static let signature: OSType = 0x4B4E5459 // 'KNTY'
    private static let hotKeyID: UInt32 = 1

    func registerCommandShiftK(handler: @escaping @MainActor () -> Void) {
        unregister()
        onTrigger = handler
        Self.activeInstance = self

        var eventType = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard),
            eventKind: UInt32(kEventHotKeyPressed)
        )

        let callback: EventHandlerUPP = { _, eventRef, _ in
            guard let eventRef else { return noErr }
            var hotKeyID = EventHotKeyID()
            let status = GetEventParameter(
                eventRef,
                EventParamName(kEventParamDirectObject),
                EventParamType(typeEventHotKeyID),
                nil,
                MemoryLayout<EventHotKeyID>.size,
                nil,
                &hotKeyID
            )
            if status == noErr
                && hotKeyID.signature == GlobalHotkeyManager.signature
                && hotKeyID.id == GlobalHotkeyManager.hotKeyID
            {
                DispatchQueue.main.async {
                    GlobalHotkeyManager.activeInstance?.onTrigger?()
                }
            }
            return noErr
        }

        InstallEventHandler(
            GetApplicationEventTarget(),
            callback,
            1,
            &eventType,
            nil,
            &eventHandlerRef
        )

        let hkID = EventHotKeyID(signature: Self.signature, id: Self.hotKeyID)
        RegisterEventHotKey(
            UInt32(kVK_ANSI_K),
            UInt32(cmdKey | shiftKey),
            hkID,
            GetApplicationEventTarget(),
            0,
            &hotKeyRef
        )
    }

    func unregister() {
        if let hotKeyRef {
            UnregisterEventHotKey(hotKeyRef)
            self.hotKeyRef = nil
        }
        if let eventHandlerRef {
            RemoveEventHandler(eventHandlerRef)
            self.eventHandlerRef = nil
        }
        if Self.activeInstance === self {
            Self.activeInstance = nil
        }
        onTrigger = nil
    }
}
