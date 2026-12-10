mod catalog;
mod commands;
mod state;

use commands::{ai, audit, catalog_sync, launcher, winget};
use state::AppState;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        // Nothing to do when the window is already on screen with focus.
        if win.is_visible().unwrap_or(false)
            && !win.is_minimized().unwrap_or(false)
            && win.is_focused().unwrap_or(false)
        {
            return;
        }

        // Order matters: unminimize before show so a window hidden while
        // minimized is restored to its normal state, then raised and focused.
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();

        // Windows denies SetForegroundWindow to background processes, so
        // set_focus alone will not raise an undecorated, transparent window.
        // Briefly toggling always-on-top forces the window above the z-order
        // and makes it reappear for the user.
        #[cfg(target_os = "windows")]
        {
            let _ = win.set_always_on_top(true);
            let _ = win.set_always_on_top(false);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Autostart launches pass --minimized (registered by tauri-plugin-autostart
    // on enable): start hidden in the tray instead of showing the main window.
    let autostart_launch = std::env::args()
        .skip(1)
        .any(|arg| arg == "--minimized" || arg == "--autostart");

    // A background self-update relaunch leaves a marker so the fresh process
    // also comes back in the tray instead of popping the window open.
    let silent_relaunch = audit::consume_silent_relaunch_flag();

    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            show_main_window(app);
            for arg in args.iter().skip(1) {
                if arg.to_lowercase().starts_with("getx://") {
                    let _ = app.emit("deep-link-url", arg.clone());
                }
            }
        }));
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Registers the Run-key entry with the --minimized argument so an
        // autostart launch is distinguishable from a normal one.
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .manage(AppState::default())
        .setup(move |app| {
            #[cfg(desktop)]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }

            let open_item = MenuItem::with_id(app, "open", "Open GetX", true, None::<&str>)?;
            let updates_item =
                MenuItem::with_id(app, "check_updates", "Check for Updates", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

            let menu = Menu::with_items(app, &[&open_item, &updates_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("GetX")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main_window(app),
                    "check_updates" => {
                        show_main_window(app);
                        let _ = app.emit("tray-action", "check_updates");
                    }
                    "quit" => {
                        // Hide the tray icon first so it never lingers after
                        // the process has exited.
                        if let Some(tray) = app.tray_by_id("main-tray") {
                            let _ = tray.set_visible(false);
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            let _tray = tray_builder.build(app)?;

            // The window is created hidden (tauri.conf.json `visible: false`).
            // Normal launches show it here; autostart launches stay in the
            // tray only. Background scans/updates keep running either way
            // because the webview stays alive while the window is hidden.
            if !autostart_launch && !silent_relaunch {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if audit::should_minimize_to_tray() {
                        api.prevent_close();
                        let _ = window.hide();
                    } else {
                        // Full exit: hide the tray icon first so it never
                        // lingers after the process has ended.
                        if let Some(tray) = window.app_handle().tray_by_id("main-tray") {
                            let _ = tray.set_visible(false);
                        }
                        // Otherwise the window closes and the app exits fully.
                    }
                }
                tauri::WindowEvent::Focused(true) => {
                    // Taskbar activation of a minimized window: route through
                    // the same restore path as tray and single-instance.
                    if window.is_minimized().unwrap_or(false) {
                        show_main_window(window.app_handle());
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            winget::check_winget_status,
            winget::install_app,
            winget::install_winget_package,
            winget::cancel_install,
            winget::scan_installed_apps,
            winget::check_updates,
            winget::upgrade_app,
            winget::uninstall_app,
            winget::search_winget,
            winget::get_winget_details,
            launcher::open_app,
            launcher::get_installed_app_icon,
            audit::get_reminder_settings,
            audit::save_reminder_settings,
            audit::get_ui_config,
            audit::save_ui_config,
            audit::get_cached_safety_audit,
            audit::run_safety_audit,
            audit::get_update_prefs,
            audit::save_update_prefs,
            audit::set_silent_relaunch,
            ai::get_ai_config,
            ai::save_ai_config,
            ai::check_ai_config_health,
            ai::test_ai_connection,
            ai::ai_analyze_app,
            ai::ai_search_apps,
            catalog_sync::fetch_remote_catalog,
            catalog_sync::read_remote_catalog_cache,
            catalog_sync::write_remote_catalog_cache,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
