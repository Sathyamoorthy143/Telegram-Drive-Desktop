//! Private IPC bridge to the user's local Windows drive runtime.
use serde_json::{json, Value};
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdout, Command};
use tokio::sync::Mutex;

const INSTALL: &str =
    "Windows drive setup is required on this PC.";
const CLOSED: &str =
    "Drive worker stopped. Check your installation and close duplicate app windows.";

#[derive(Default)]
pub struct Drive(Mutex<Option<Worker>>);

struct Worker {
    account: i64,
    child: Child,
    lines: Lines<BufReader<ChildStdout>>,
}

fn drive_folder(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    if cfg!(debug_assertions) {
        Ok(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../windows-drive"))
    } else {
        Ok(app.path().resource_dir().map_err(|e| e.to_string())?.join("drive"))
    }
}

// Only run the bundled installer. No paths, flags or command text come from the UI.
async fn setup_drive(app: &AppHandle) -> Result<Value, String> {
    let folder = drive_folder(app)?;
    if !folder.join("Setup-Drive.cmd").is_file() {
        return Err("Setup files are missing. Reinstall Telegram Drive Unified.".into());
    }
    let windows = std::env::var_os("SystemRoot").ok_or("Windows directory unavailable.")?;
    let exit = Command::new(std::path::PathBuf::from(windows).join("System32/cmd.exe"))
        .args(["/D", "/C", "Setup-Drive.cmd"])
        .current_dir(folder)
        .creation_flags(0x00000010) // Visible console for installation prompts.
        .status()
        .await
        .map_err(|_| "Could not open Windows drive setup.")?;
    match exit.code() {
        Some(0) => Ok(Value::Null),
        Some(2) => Err("Setup cancelled. You can try again at any time.".into()),
        _ => Err("Setup did not finish. Check Node.js, WinFsp and rclone, then retry.".into()),
    }
}

impl Worker {
    fn start(app: &AppHandle, account: i64) -> Result<Self, String> {
        let root = app
            .path()
            .local_data_dir()
            .map_err(|e| e.to_string())?
            .join("TelegramDrive");
        let runtime = root.join("runtime-v1");
        let node = runtime.join("node.exe");
        let script = drive_folder(app)?.join("worker.cjs");
        if !node.is_file() || !runtime.join("rclone.exe").is_file() || !script.is_file() {
            return Err(INSTALL.into());
        }
        let mut child = Command::new(node)
            .arg(script)
            .arg(&runtime)
            .arg(root.join("profiles"))
            .arg(account.to_string())
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .env_remove("TELEDISCO_API_HASH")
            .env_remove("TELEDISCO_API_ID")
            .current_dir(&runtime)
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| INSTALL.to_string())?;
        let lines = BufReader::new(child.stdout.take().ok_or(CLOSED)?).lines();
        Ok(Self {
            account,
            child,
            lines,
        })
    }

    async fn request(&mut self, action: &str, data: Value) -> Result<Value, String> {
        let mut request = json!({"action":action, "data": data}).to_string();
        if request.len() > 262144 {
            return Err("Drive request too large.".into());
        }
        request.push('\n');
        let stdin = self.child.stdin.as_mut().ok_or(CLOSED)?;
        stdin
            .write_all(request.as_bytes())
            .await
            .map_err(|_| CLOSED)?;
        while let Some(line) = self.lines.next_line().await.map_err(|_| CLOSED)? {
            // Ignore diagnostic output from third-party libraries.
            if let Some(message) = line.strip_prefix("TD1 ") {
                let response: Value = serde_json::from_str(message).map_err(|_| CLOSED)?;
                if let Some(err) = response["error"].as_str() {
                    return Err(err.to_owned());
                }
                return Ok(response["result"].clone());
            }
        }
        Err(CLOSED.into())
    }
}

async fn send(slot: &mut Option<Worker>, action: &str, data: Value) -> Result<Value, String> {
    let worker = slot.as_mut().ok_or("Open Windows drive first.")?;
    let response =
        tokio::time::timeout(Duration::from_secs(90), worker.request(action, data)).await;
    let result = match response {
        Ok(result) => result,
        Err(_) => {
            // Dropping stdin notifies the worker so it can unmount and drain.
            slot.take();
            return Err("Drive request timed out. Reopen Windows drive to reconnect.".into());
        }
    };
    if result.as_ref().err().is_some_and(|e| e == CLOSED)
        || result.as_ref().is_ok_and(|v| v["stopped"] == true)
    {
        slot.take();
    }
    result
}

#[tauri::command]
pub async fn cmd_windows_drive(
    app: AppHandle,
    action: String,
    data: Value,
    drive: tauri::State<'_, Drive>,
    telegram: tauri::State<'_, crate::TelegramState>,
) -> Result<Value, String> {
    if action == "setup" {
        let slot = drive.0.try_lock().map_err(|_| "Drive setup or another operation is active.")?;
        if slot.is_some() {
            return Err("Close the active drive before running setup.".into());
        }
        return setup_drive(&app).await;
    }
    let mut slot = drive.0.lock().await;
    if action == "start" || action == "restore" {
        let client = telegram
            .client
            .lock()
            .await
            .clone()
            .ok_or("Sign in to Telegram first.")?;
        let account = client
            .get_me()
            .await
            .map_err(|_| "Check your Telegram connection.")?
            .raw
            .id();
        if slot.as_ref().is_some_and(|w| w.account != account) {
            send(&mut slot, "quit", json!({})).await?;
        }
        if slot.is_none() {
            if action == "restore" {
                let profile = app
                    .path()
                    .local_data_dir()
                    .map_err(|e| e.to_string())?
                    .join("TelegramDrive/profiles")
                    .join(account.to_string())
                    .join("profile.dpapi");
                if !profile.is_file() {
                    return Ok(Value::Null);
                }
            }
            *slot = Some(Worker::start(&app, account)?);
        }
        return send(&mut slot, "resume", json!({})).await;
    }
    if action == "stop" || action == "quit" || action == "resume" {
        return Err("Internal drive command.".into());
    }
    send(&mut slot, &action, data).await
}

pub async fn finish(app: &AppHandle, action: &str) -> Result<(), String> {
    let drive = app.state::<Drive>();
    let mut slot = drive.0.lock().await;
    if slot.is_some() {
        send(&mut slot, action, json!({})).await?;
    }
    Ok(())
}

pub fn install_tray(app: &mut tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::TrayIconBuilder;
    let show = MenuItem::with_id(app, "drive-show", "Open Telegram Drive", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "drive-quit", "Quit and unmount", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let Some(icon) = app.default_window_icon() else {
        return Ok(());
    };
    TrayIconBuilder::new()
        .icon(icon.clone())
        .tooltip("Telegram Drive")
        .menu(&menu)
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "drive-quit" {
                use tauri_plugin_dialog::DialogExt;
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    match finish(&app, "quit").await {
                        Ok(()) => app.exit(0),
                        Err(message) => app
                            .dialog()
                            .message(message)
                            .title("Telegram Drive")
                            .show(|_| {}),
                    }
                });
            }
            if event.id().as_ref() == "drive-show" {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
        })
        .build(app)?;
    if let Some(window) = app.get_webview_window("main") {
        let handle = window.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let drive = handle.state::<Drive>();
                let running = drive.0.try_lock().map_or(true, |slot| slot.is_some());
                if running && handle.hide().is_ok() {
                    api.prevent_close();
                }
            }
        });
    }
    Ok(())
}
