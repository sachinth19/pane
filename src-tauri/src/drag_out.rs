//! Dragging files out of Pane into Finder, Mail, browsers and other apps (macOS).
//!
//! The web view can't start a system drag by itself, so when a drag leaves the
//! window the UI calls `start_drag_out` and we hand the files to AppKit.

use base64::Engine;
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{NSObject, NSObjectProtocol, ProtocolObject},
    AllocAnyThread, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSApp, NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource,
    NSEvent, NSEventModifierFlags, NSEventType, NSImage, NSWindow,
};
use objc2_foundation::{NSData, NSMutableArray, NSPoint, NSRect, NSString, NSURL};

thread_local! {
    static CURRENT: std::cell::RefCell<Option<Retained<Source>>> = const { std::cell::RefCell::new(None) };
}

/// Called once when the drag ends: true if something accepted the drop.
type OnEnd = Box<dyn Fn(bool)>;

pub struct SourceIvars {
    operation: NSDragOperation,
    on_end: OnEnd,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "PaneDragOutSource"]
    #[ivars = SourceIvars]
    pub struct Source;

    unsafe impl NSObjectProtocol for Source {}

    unsafe impl NSDraggingSource for Source {
        #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
        fn source_operation_mask(&self, _session: &NSDraggingSession, context: NSDraggingContext) -> NSDragOperation {
            // Inside Pane's own window the UI decides; elsewhere offer the chosen operation.
            if context == NSDraggingContext::WithinApplication {
                NSDragOperation::Copy | NSDragOperation::Move | NSDragOperation::Generic
            } else {
                self.ivars().operation
            }
        }

        #[unsafe(method(draggingSession:endedAtPoint:operation:))]
        fn ended(&self, _session: &NSDraggingSession, _point: NSPoint, operation: NSDragOperation) {
            (self.ivars().on_end)(operation != NSDragOperation::None);
        }
    }
);

impl Source {
    fn new(mtm: MainThreadMarker, operation: NSDragOperation, on_end: OnEnd) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(SourceIvars { operation, on_end });
        unsafe { msg_send![super(this), init] }
    }
}

/// Starts a system drag of `paths` from `ns_window`. Must run on the main thread.
///
/// # Safety
/// `ns_window` must be a valid `NSWindow` pointer.
pub unsafe fn start(
    ns_window: *mut std::ffi::c_void,
    paths: &[String],
    icon_png: &str,
    move_files: bool,
    on_end: OnEnd,
) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
    let window: &NSWindow = &*(ns_window as *const NSWindow);
    let view = window.contentView().ok_or("window has no content view")?;

    let b64 = icon_png.strip_prefix("data:image/png;base64,").unwrap_or(icon_png);
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
    let image = NSImage::initWithData(NSImage::alloc(), &NSData::from_vec(bytes)).ok_or("bad drag image")?;
    let size = image.size();

    // Point in window coordinates, which is also the content view's coordinates.
    let at = window.mouseLocationOutsideOfEventStream();
    let frame = NSRect::new(NSPoint::new(at.x - size.width / 2.0, at.y - size.height / 2.0), size);

    let items = NSMutableArray::<NSDraggingItem>::new();
    for (i, p) in paths.iter().enumerate() {
        let url = NSURL::fileURLWithPath(&NSString::from_str(p));
        let item = NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), &ProtocolObject::from_retained(url));
        // Only the first item shows the picture (it already carries the count badge).
        if i == 0 {
            item.setDraggingFrame_contents(frame, Some(&*image));
        } else {
            item.setDraggingFrame_contents(NSRect::new(at, size), None);
        }
        items.addObject(&item);
    }
    if items.count() == 0 {
        return Ok(());
    }

    let timestamp = NSApp(mtm).currentEvent().map(|e| e.timestamp()).unwrap_or(0.0);
    let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
        NSEventType::LeftMouseDragged,
        at,
        NSEventModifierFlags::empty(),
        timestamp,
        window.windowNumber(),
        None,
        0,
        1,
        1.0,
    )
    .ok_or("couldn't create drag event")?;

    let operation = if move_files { NSDragOperation::Move } else { NSDragOperation::Copy };
    let source = Source::new(mtm, operation, on_end);
    let _session = view.beginDraggingSessionWithItems_event_source(&items, &event, ProtocolObject::from_ref(&*source));
    // Keep the source alive for the whole drag; it's replaced by the next one.
    CURRENT.with(|c| *c.borrow_mut() = Some(source));
    Ok(())
}
