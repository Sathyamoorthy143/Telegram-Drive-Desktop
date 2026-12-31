use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;
use tauri::{Manager, State};

use crate::TelegramState;
use crate::commands::fs::delete_telegram_message;

/// One file moved to the local Trash. The Telegram message is kept until the
/// user deletes it forever from Trash.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashEntry {
    pub message_id: i64,
    pub folder_id: Option<i64>,
    pub name: String,
    pub size: u64,
    pub deleted_at: u64,
}

fn trash_path(app: &tauri::AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("data"));
    let _ = std::fs::create_dir_all(&dir);
    dir.join("trash.json")
}

pub fn load_trash(app: &tauri::AppHandle) -> Vec<TrashEntry> {
    std::fs::read_to_string(trash_path(app))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_trash(app: &tauri::AppHandle, entries: &[TrashEntry]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(entries).map_err(|e| e.to_string())?;
    std::fs::write(trash_path(app), json).map_err(|e| e.to_string())
}

pub fn add_trash_entry(app: &tauri::AppHandle, entry: TrashEntry) -> Result<(), String> {
    let mut entries = load_trash(app);
    entries.retain(|e| !(e.message_id == entry.message_id && e.folder_id == entry.folder_id));
    entries.insert(0, entry);
    save_trash(app, &entries)
}

/// Message ids in Trash for one folder (normal listing hides these).
pub fn trashed_ids_in(app: &tauri::AppHandle, folder_id: Option<i64>) -> HashSet<i64> {
    load_trash(app)
        .into_iter()
        .filter(|e| e.folder_id == folder_id)
        .map(|e| e.message_id)
        .collect()
}

/// Every message id in Trash, across all folders (used by global search).
pub fn all_trashed_ids(app: &tauri::AppHandle) -> HashSet<i64> {
    load_trash(app).into_iter().map(|e| e.message_id).collect()
}

#[tauri::command]
pub async fn cmd_get_trash(app: tauri::AppHandle) -> Result<Vec<TrashEntry>, String> {
    let mut entries = load_trash(&app);
    entries.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at));
    Ok(entries)
}

#[tauri::command]
pub async fn cmd_restore_from_trash(
    app: tauri::AppHandle,
    message_ids: Vec<i64>,
) -> Result<(), String> {
    let mut entries = load_trash(&app);
    entries.retain(|e| !message_ids.contains(&e.message_id));
    save_trash(&app, &entries)
}

#[tauri::command]
pub async fn cmd_purge_trash(
    app: tauri::AppHandle,
    message_ids: Vec<i64>,
    state: State<'_, TelegramState>,
) -> Result<(), String> {
    let mut entries = load_trash(&app);
    let targets: Vec<TrashEntry> = entries
        .iter()
        .filter(|e| message_ids.contains(&e.message_id))
        .cloned()
        .collect();
    let client_opt = { state.client.lock().await.clone() };
    if let Some(client) = client_opt {
        for e in &targets {
            delete_telegram_message(&client, state.inner(), e.folder_id, e.message_id as i32).await?;
        }
    }
    entries.retain(|e| !message_ids.contains(&e.message_id));
    save_trash(&app, &entries)
}

#[tauri::command]
pub async fn cmd_empty_trash(
    app: tauri::AppHandle,
    state: State<'_, TelegramState>,
) -> Result<(), String> {
    let entries = load_trash(&app);
    let ids: Vec<i64> = entries.iter().map(|e| e.message_id).collect();
    if ids.is_empty() {
        return Ok(());
    }
    let client_opt = { state.client.lock().await.clone() };
    if let Some(client) = client_opt {
        for e in &entries {
            delete_telegram_message(&client, state.inner(), e.folder_id, e.message_id as i32).await?;
        }
    }
    save_trash(&app, &[])
}
