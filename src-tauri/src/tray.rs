use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, PhysicalPosition,
};

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, "open", "Open Gamer Switcher", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &quit_item])?;

    let icon = app
        .default_window_icon()
        .cloned()
        .expect("default icon must exist");

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("Gamer Switcher")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                position,
                ..
            } = event
            {
                toggle_tray_window(tray.app_handle(), position);
            }
        })
        .build(app)?;

    if let Some(tray_win) = app.get_webview_window("tray") {
        let tray_clone = tray_win.clone();
        tray_win.on_window_event(move |event| {
            if let tauri::WindowEvent::Focused(false) = event {
                let _ = tray_clone.hide();
            }
        });
    }

    Ok(())
}

fn toggle_tray_window(app: &AppHandle, click_pos: PhysicalPosition<f64>) {
    let Some(tray_win) = app.get_webview_window("tray") else {
        return;
    };

    if tray_win.is_visible().unwrap_or(false) {
        let _ = tray_win.hide();
        return;
    }

    let size = tray_win
        .outer_size()
        .unwrap_or(tauri::PhysicalSize::new(360, 480));
    let x = (click_pos.x as i32) - (size.width as i32 / 2);
    let y = (click_pos.y as i32) - (size.height as i32) - 12;
    let _ = tray_win.set_position(PhysicalPosition::new(x.max(8), y.max(8)));
    let _ = tray_win.show();
    let _ = tray_win.set_focus();
}
