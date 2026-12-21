pub mod commands;
pub mod db;
pub mod diff;
pub mod fmt;
pub mod model;
pub mod notify;
pub mod places;
pub mod scheduler;
pub mod telegram;
pub mod worker;

use scheduler::{Events, Scheduler};
use serde_json::json;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_positioner::{Position, WindowExt};

struct AppEvents(AppHandle);

impl Events for AppEvents {
    fn check_started(&self, monitor_id: i64) {
        let _ = self.0.emit("check-started", json!({ "monitor_id": monitor_id }));
    }
    fn check_finished(&self, monitor_id: i64, status: &str) {
        let _ = self.0.emit("check-finished", json!({ "monitor_id": monitor_id, "status": status }));
    }
    fn round_finished(&self) {
        let _ = self.0.emit("round-finished", ());
    }
}

/// Mostra e foca a janela principal; esconde o painel da barra de menu.
pub(crate) fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    if let Some(t) = app.get_webview_window("tray") {
        let _ = t.hide();
    }
}

/// Quando o painel se escondeu por perder o foco. Clicar no ícone com o painel aberto tira o foco antes do
/// clique chegar: sem isso o clique reabriria o painel que acabou de fechar.
static TRAY_HIDDEN_AT: Mutex<Option<Instant>> = Mutex::new(None);

fn toggle_tray(app: &AppHandle) {
    let Some(w) = app.get_webview_window("tray") else { return };
    let just_hidden = TRAY_HIDDEN_AT.lock().ok().and_then(|t| *t).is_some_and(|t| t.elapsed() < Duration::from_millis(300));
    if w.is_visible().unwrap_or(false) || just_hidden {
        let _ = w.hide();
    } else {
        let _ = w.move_window(Position::TrayCenter);
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Liga/desliga o LaunchAgent conforme o ajuste. Só no app instalado: no `tauri dev` registraria o binário de debug.
pub(crate) fn sync_autostart(app: &AppHandle, on: bool) {
    if cfg!(debug_assertions) {
        return;
    }
    let a = app.autolaunch();
    if a.is_enabled().unwrap_or(!on) != on {
        if let Err(e) = if on { a.enable() } else { a.disable() } {
            eprintln!("abrir no login: {e}");
        }
    }
}

/// Menu da barra roda na thread principal, fora do runtime tokio: `enqueue` precisa de um.
pub(crate) fn refresh_all(app: &AppHandle) {
    let db = app.state::<commands::Db>();
    let ids = db.lock().map_err(|e| e.to_string()).and_then(|c| db::unpaused_ids(&c).map_err(|e| e.to_string()));
    match ids {
        Ok(ids) => {
            let s = app.state::<Scheduler>().inner().clone();
            tauri::async_runtime::spawn(async move { s.enqueue(ids) });
        }
        Err(e) => eprintln!("atualizar agora: {e}"),
    }
}

fn tray(app: &tauri::App) -> tauri::Result<()> {
    let menu = Menu::with_items(app, &[
        &MenuItem::with_id(app, "open", "Abrir Viagens", true, None::<&str>)?,
        &MenuItem::with_id(app, "refresh", "Atualizar agora", true, None::<&str>)?,
        &MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?,
    ])?;
    TrayIconBuilder::with_id("main")
        .icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .icon_as_template(true)
        .tooltip("Viagens")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => show_main_window(app),
            "refresh" => refresh_all(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            tauri_plugin_positioner::on_tray_event(tray.app_handle(), &e);
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                toggle_tray(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    let dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&dir)?;
    let db: commands::Db = Arc::new(Mutex::new(db::open(&dir.join("viagens.db"))?));
    // release: worker embutido nos recursos; debug acha sozinho a pasta do repositório
    if let Ok(w) = app.path().resource_dir().map(|r| r.join("worker")) {
        if w.is_dir() {
            worker::set_worker_dir(w);
        }
    }
    let (h1, d1, h2, d2) = (handle.clone(), db.clone(), handle.clone(), db.clone());
    let sched = Scheduler::new(
        db.clone(),
        Arc::new(AppEvents(handle)),
        scheduler::worker_runner(),
        Arc::new(move || {
            notify::flush(&h1, &d1);
            notify::flush_totals(&h1, &d1);
            if let Ok(c) = d1.lock() { if let Err(e) = db::prune_offers(&c) { eprintln!("limpeza de ofertas: {e:#}") } }
        }),
        Arc::new(move || notify::send_summary(&h2, &d2)),
    );
    let looped = Arc::new(sched.clone());
    tauri::async_runtime::spawn(async move { looped.spawn_loop() });
    let (open_at_login, token) = {
        let c = db.lock().map_err(|e| e.to_string())?;
        (commands::settings(&c)?.open_at_login, db::get_setting(&c, telegram::K_TOKEN)?.unwrap_or_default())
    };
    sync_autostart(app.handle(), open_at_login);
    let tg_db = db.clone();
    app.manage(db);
    app.manage(sched);
    // depois de db e sched: um /atualizar na fila usa app.state deles
    app.manage(telegram::start(app.handle(), tg_db, token));
    tray(app)?;
    // aberto pelo login (LaunchAgent com --hidden): fica só na barra de menu
    if !std::env::args().any(|a| a == "--hidden") {
        show_main_window(app.handle());
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // primeiro: um segundo app abrindo o mesmo banco faria a varredura de checagens órfãs do outro
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_main_window(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(setup)
        .on_window_event(|w, e| match (w.label(), e) {
            // fechar a janela só esconde: o app continua na barra de menu
            ("main", WindowEvent::CloseRequested { api, .. }) => {
                api.prevent_close();
                let _ = w.hide();
            }
            ("tray", WindowEvent::Focused(false)) => {
                if let Ok(mut t) = TRAY_HIDDEN_AT.lock() {
                    *t = Some(Instant::now());
                }
                let _ = w.hide();
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_sidebar,
            commands::get_trip,
            commands::list_standalone,
            commands::get_monitor,
            commands::create_trip,
            commands::update_trip,
            commands::set_trip_cover,
            commands::set_trip_cover_photo,
            commands::create_monitor,
            commands::update_monitor,
            commands::pause_monitor,
            commands::set_bought,
            commands::archive_monitor,
            commands::refresh,
            commands::get_summary,
            commands::get_settings,
            commands::set_settings,
            commands::show_main,
            commands::get_telegram,
            commands::set_telegram_token,
            commands::clear_telegram_chat,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, e| {
            // clique no ícone do Dock com a janela escondida
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = e {
                show_main_window(app);
            }
            let _ = (app, e);
        });
}
