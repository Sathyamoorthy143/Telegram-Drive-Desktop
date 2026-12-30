use crate::AppState;

/// Long-polling bot scaffold. Gated behind `BOT_ENABLED=true`.
/// Commands: /list, /search <q>, /share <name>, /status (planned).
/// Full update dispatch requires the grammers update loop; this module
/// currently only logs startup and is a hook for future implementation.
pub async fn run(state: actix_web::web::Data<AppState>) {
    if std::env::var("BOT_ENABLED").ok().as_deref() != Some("true") {
        return;
    }
    let allowed: Vec<String> = std::env::var("BOT_OWNER_CHAT_IDS")
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    log::info!("Telegram bot enabled (owners: {:?})", allowed);
    // TODO: implement update loop using grammers client.stream_updates
    // and handle /list, /search, /share, /status commands.
    let _ = state;
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
    }
}