//! Sharing files with macOS's share services: AirDrop, Mail, Messages, and the full Share menu.

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::MainThreadMarker;
use objc2_app_kit::{
    NSSharingService, NSSharingServiceNameComposeEmail, NSSharingServiceNameComposeMessage, NSSharingServiceNameSendViaAirDrop,
    NSSharingServicePicker, NSWindow,
};
use objc2_foundation::{NSMutableArray, NSPoint, NSRect, NSRectEdge, NSSize, NSString, NSURL};

thread_local! {
    /// The Share menu must stay alive while it's open.
    static PICKER: std::cell::RefCell<Option<Retained<NSSharingServicePicker>>> = const { std::cell::RefCell::new(None) };
}

fn urls(paths: &[String]) -> Retained<NSMutableArray<AnyObject>> {
    let items = NSMutableArray::<AnyObject>::new();
    for p in paths {
        let url = NSURL::fileURLWithPath(&NSString::from_str(p));
        items.addObject(&url);
    }
    items
}

/// Sends the files with one service: "airdrop", "mail" or "messages". Main thread only.
pub fn share_with(service: &str, paths: &[String]) -> Result<(), String> {
    let _mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
    // SAFETY: macOS's own constants for its share services.
    let name = unsafe {
        match service {
            "airdrop" => NSSharingServiceNameSendViaAirDrop,
            "mail" => NSSharingServiceNameComposeEmail,
            "messages" => NSSharingServiceNameComposeMessage,
            _ => return Err(format!("Unknown share service {service}")),
        }
    };
    let svc = NSSharingService::sharingServiceNamed(name).ok_or("That sharing service isn't available on this Mac.")?;
    let items = urls(paths);
    if !unsafe { svc.canPerformWithItems(Some(&items)) } {
        return Err("These items can't be shared that way.".into());
    }
    unsafe { svc.performWithItems(&items) };
    Ok(())
}

/// Shows the macOS Share menu for the files at the mouse pointer. Main thread only.
///
/// # Safety
/// `ns_window` must be a valid `NSWindow` pointer.
pub unsafe fn share_menu(ns_window: *mut std::ffi::c_void, paths: &[String]) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
    let window: &NSWindow = &*(ns_window as *const NSWindow);
    let view = window.contentView().ok_or("window has no content view")?;
    let at = window.mouseLocationOutsideOfEventStream();
    let picker = NSSharingServicePicker::initWithItems(mtm.alloc(), &urls(paths));
    picker.showRelativeToRect_ofView_preferredEdge(NSRect::new(NSPoint::new(at.x, at.y), NSSize::new(1.0, 1.0)), &view, NSRectEdge::MinY);
    PICKER.with(|p| *p.borrow_mut() = Some(picker));
    Ok(())
}
