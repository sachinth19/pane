//! More than one Pane window: File > New Window, the Dock menu, and "Open in new window".
//! Each window keeps its own searches, copies and folder watching, so they don't cancel or
//! interrupt each other.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime};

/// One `T` per window, made the first time that window asks.
pub struct PerWindow<T>(Mutex<HashMap<String, Arc<T>>>);

impl<T> Default for PerWindow<T> {
    fn default() -> Self {
        PerWindow(Mutex::new(HashMap::new()))
    }
}

impl<T: Default> PerWindow<T> {
    pub fn get(&self, label: &str) -> Arc<T> {
        let mut m = self.0.lock().unwrap_or_else(|e| e.into_inner());
        m.entry(label.to_owned()).or_default().clone()
    }
    pub fn forget(&self, label: &str) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(label);
    }
}

/// Sends an event to one window only, or to all of them when there's no window to go by.
pub fn send<R: Runtime, S: serde::Serialize + Clone>(app: &AppHandle<R>, to: Option<&str>, event: &str, payload: S) {
    let _ = match to {
        Some(label) => app.emit_to(EventTarget::webview_window(label), event, payload),
        None => app.emit(event, payload),
    };
}

static NEXT: AtomicU64 = AtomicU64::new(1);

/// Folders that new windows should open at, until they ask.
#[derive(Default)]
pub struct StartAt(Mutex<HashMap<String, String>>);

/// Opens another Pane window, at `path` if given (otherwise at This PC).
pub fn open<R: Runtime>(app: &AppHandle<R>, path: Option<String>) -> Result<(), String> {
    let mut config = app.config().app.windows.first().cloned().ok_or("No window settings")?;
    let label = format!("pane-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    config.label = label.clone();
    if let Some(p) = path {
        app.state::<StartAt>().0.lock().unwrap_or_else(|e| e.into_inner()).insert(label.clone(), p);
    }
    let win = tauri::WebviewWindowBuilder::from_config(app, &config).map_err(|e| e.to_string())?.build().map_err(|e| e.to_string())?;
    hide_traffic_lights(&win);
    // A little down and to the right of the window in front, like other Mac apps.
    if let Some(front) = app.webview_windows().values().find(|w| w.label() != label && w.is_focused().unwrap_or(false)) {
        if let (Ok(pos), Ok(scale)) = (front.outer_position(), front.scale_factor()) {
            let step = (28.0 * scale) as i32;
            let _ = win.set_position(tauri::PhysicalPosition::new(pos.x + step, pos.y + step));
        }
    }
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
pub async fn new_window(app: AppHandle, path: Option<String>) -> Result<(), String> {
    open(&app, path)
}

/// The folder this window was opened for, once.
#[tauri::command]
pub fn window_start(window: tauri::WebviewWindow, state: tauri::State<'_, StartAt>) -> Option<String> {
    state.0.lock().unwrap_or_else(|e| e.into_inner()).remove(window.label())
}

/// Pane draws its own window buttons, so macOS's red, yellow and green ones are hidden. The window
/// is still a normal titled window underneath, which is what gives it the smooth system
/// animations for zooming and full screen.
pub fn hide_traffic_lights<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    #[cfg(target_os = "macos")]
    {
        let Ok(ptr) = window.ns_window() else { return };
        let ptr = ptr as usize;
        let _ = window.run_on_main_thread(move || {
            use objc2_app_kit::{NSWindow, NSWindowButton};
            // SAFETY: the pointer is the window's own NSWindow, used on the main thread while the
            // window exists (this runs from its own events or right after it's made).
            let w: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
            for b in [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton] {
                if let Some(button) = w.standardWindowButton(b) {
                    button.setHidden(true);
                }
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window;
}

/// Right-clicking Pane in the Dock offers "New Window", like Finder. Call on the main thread.
#[cfg(target_os = "macos")]
pub fn add_dock_menu<R: Runtime>(app: &AppHandle<R>) {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{sel, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSMenu, NSMenuItem};
    use objc2_foundation::NSString;
    use std::sync::OnceLock;

    static OPEN: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();
    static MENU: OnceLock<usize> = OnceLock::new();
    let handle = app.clone();
    let _ = OPEN.set(Box::new(move || {
        let h = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let _ = open(&h, None);
        });
    }));

    extern "C-unwind" fn dock_menu(_this: &AnyObject, _cmd: Sel, _app: &AnyObject) -> *mut AnyObject {
        MENU.get().map(|m| *m as *mut AnyObject).unwrap_or(std::ptr::null_mut())
    }
    extern "C-unwind" fn new_window_clicked(_this: &AnyObject, _cmd: Sel, _sender: &AnyObject) {
        if let Some(f) = OPEN.get() {
            f();
        }
    }

    let Some(mtm) = MainThreadMarker::new() else { return };
    let ns_app = NSApplication::sharedApplication(mtm);
    let Some(proto) = ns_app.delegate() else { return };
    let delegate: Retained<AnyObject> = proto.clone().into();
    let cls: &AnyClass = delegate.class();
    // SAFETY: adds two methods to the app delegate's class, with the signatures AppKit calls
    // them with: `applicationDockMenu:` returns an NSMenu, and the menu action takes the sender.
    // If the class already has a method by that name, adding fails and nothing changes.
    unsafe {
        let cls_ptr = cls as *const AnyClass as *mut AnyClass;
        let dock: Imp = std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, &AnyObject) -> *mut AnyObject, Imp>(dock_menu);
        let click: Imp = std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, &AnyObject), Imp>(new_window_clicked);
        objc2::ffi::class_addMethod(cls_ptr, sel!(applicationDockMenu:), dock, c"@@:@".as_ptr());
        objc2::ffi::class_addMethod(cls_ptr, sel!(paneNewWindow:), click, c"v@:@".as_ptr());

        let menu = NSMenu::new(mtm);
        let item = NSMenuItem::initWithTitle_action_keyEquivalent(
            mtm.alloc::<NSMenuItem>(),
            &NSString::from_str("New Window"),
            Some(sel!(paneNewWindow:)),
            &NSString::from_str(""),
        );
        item.setTarget(Some(&*delegate));
        menu.addItem(&item);
        let _ = MENU.set(Retained::into_raw(menu) as usize);
    }
    // AppKit notes which methods the delegate has when it's set, so set it again.
    ns_app.setDelegate(Some(&*proto));
}
