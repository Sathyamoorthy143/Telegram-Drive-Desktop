use std::net::TcpStream;
use std::time::Duration;

/// Ultra-lightweight network check
/// 
/// Simply tries to connect to Telegram's servers without using grammers.
/// This avoids the stack overflow bug from grammers reconnection logic.
#[tauri::command]
pub async fn cmd_is_network_available() -> Result<bool, String> {
    // Try to connect to Telegram's production DC
    // Using a very short timeout to keep it lightweight
    tokio::task::spawn_blocking(|| {
        // Try connecting to Telegram DC2 (149.154.167.50:443)
        match TcpStream::connect_timeout(
            &"149.154.167.50:443".parse().unwrap(),
            Duration::from_secs(2),
        ) {
            Ok(_) => Ok(true),
            Err(_) => Ok(false),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Keep release notices available before this fork has its own signing key.
/// Only the numeric version crosses IPC. The release URL is fixed by the app.
#[tauri::command]
pub async fn cmd_release_notice(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let release: serde_json::Value = reqwest::Client::new()
        .get("https://api.github.com/repos/Sathyamoorthy143/Telegram-Drive-Desktop/releases/latest")
        .header("User-Agent", "Telegram-Drive-Desktop")
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|_| "Could not reach GitHub")?
        .error_for_status()
        .map_err(|_| "No published release available")?
        .json()
        .await
        .map_err(|_| "Invalid release metadata")?;
    let tag = release["tag_name"]
        .as_str()
        .unwrap_or("")
        .trim_start_matches('v');
    let Ok(version) = tag.parse() else {
        return Ok(None);
    };
    Ok((app.package_info().version < version).then(|| tag.to_string()))
}
