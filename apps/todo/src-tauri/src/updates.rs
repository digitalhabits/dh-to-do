//! Updates for the copies that no store updates: the Linux AppImage, and the
//! Windows installer that people download from us (the `direct` feature). A
//! store updates what it installed, so a store package has no updater in it
//! at all: there, and in dev, `update_status` has nothing to say.
//!
//! It works as in Mail:
//!
//! 1. A short while after start, and then every few hours, the app reads
//!    `latest.json` from the newest published release on GitHub.
//! 2. A newer version is downloaded in the background. The updater refuses a
//!    file that was not signed with our key. Nothing is installed yet.
//! 3. The page shows a notice (src/update-notice.tsx): what is new, and a
//!    button that installs the version and opens the app again.
//! 4. When the reader quits instead, the version is installed on the way out,
//!    and the app stays closed. The next start is the new version.
//!
//! A .deb belongs to the package manager. The reader updates it with a new
//! .deb.
//!
//! The address and the public key are in `tauri.linux.conf.json` and
//! `tauri.windows-direct.conf.json`.

/// What the notice shows.
#[derive(Clone, serde::Serialize)]
pub struct UpdateInfo {
  version: String,
  whats_new: Option<String>,
}

#[cfg(any(target_os = "linux", all(windows, feature = "direct")))]
mod direct {
  use std::time::Duration;

  use parking_lot::Mutex;
  use tauri::{AppHandle, Emitter, Manager};
  use tauri_plugin_updater::{Result, Update, UpdaterExt};

  use super::UpdateInfo;

  /// The page listens for this. It carries an `UpdateInfo`.
  const READY_EVENT: &str = "todo-update-ready";
  /// Give the board time to load before the network is used.
  const FIRST_CHECK_DELAY: Duration = Duration::from_secs(30);
  /// Some people leave the app open for days.
  const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);
  /// Also the longest a download can take.
  const TIMEOUT: Duration = Duration::from_secs(15 * 60);

  /// The version that was downloaded, with its file.
  #[derive(Default)]
  struct Waiting(Mutex<Option<(Update, Vec<u8>)>>);

  fn can_update_itself() -> bool {
    // A dev build must not replace itself with a release.
    if cfg!(debug_assertions) {
      return false;
    }
    // On Linux only an AppImage is a file that we can replace. Its runtime
    // sets APPIMAGE to the file it runs from.
    !cfg!(target_os = "linux") || std::env::var_os("APPIMAGE").is_some()
  }

  pub fn start(app: &AppHandle) {
    if !can_update_itself() {
      return;
    }
    if let Err(err) = app.plugin(tauri_plugin_updater::Builder::new().build()) {
      log::warn!("update: {err}");
      return;
    }
    app.manage(Waiting::default());
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
      tokio::time::sleep(FIRST_CHECK_DELAY).await;
      loop {
        if let Err(err) = check(&app).await {
          log::warn!("update: {err}");
        }
        tokio::time::sleep(CHECK_EVERY).await;
      }
    });
  }

  async fn check(app: &AppHandle) -> Result<()> {
    let updater = app.updater_builder().timeout(TIMEOUT).build()?;
    let Some(update) = updater.check().await? else {
      return Ok(());
    };
    if status(app).is_some_and(|waiting| waiting.version == update.version) {
      return Ok(());
    }
    log::info!("update: {} found, downloading", update.version);
    // This also checks the signature.
    let file = update.download(|_, _| {}, || {}).await?;
    log::info!("update: {} is ready", update.version);
    let info = info(&update);
    *app.state::<Waiting>().0.lock() = Some((update, file));
    let _ = app.emit(READY_EVENT, info);
    Ok(())
  }

  fn info(update: &Update) -> UpdateInfo {
    // Written by scripts/write-update-manifest.cjs, one text for each system.
    let whats_new = &update.raw_json["whats_new"][std::env::consts::OS];
    UpdateInfo {
      version: update.version.clone(),
      whats_new: whats_new.as_str().map(str::to_owned),
    }
  }

  pub fn status(app: &AppHandle) -> Option<UpdateInfo> {
    let waiting = app.try_state::<Waiting>()?;
    let guard = waiting.0.lock();
    guard.as_ref().map(|(update, _)| info(update))
  }

  /// Install the version that waits. False when there is none. On Windows
  /// the installer ends this process, so there it returns only on a fault.
  pub fn install(app: &AppHandle, open_again: bool) -> Result<bool> {
    let Some(waiting) = app.try_state::<Waiting>() else {
      return Ok(false);
    };
    let Some((update, file)) = waiting.0.lock().take() else {
      return Ok(false);
    };
    log::info!("update: installing {}", update.version);
    let result = update.clone().restart_after_install(open_again).install(&file);
    if let Err(err) = result {
      // It can be tried again.
      *waiting.0.lock() = Some((update, file));
      return Err(err);
    }
    Ok(true)
  }

  /// Call on `RunEvent::Exit`, as the last thing: it can end the process.
  pub fn install_on_exit(app: &AppHandle) {
    if let Err(err) = install(app, false) {
      log::warn!("update: {err}");
    }
  }
}

#[cfg(any(target_os = "linux", all(windows, feature = "direct")))]
pub use direct::{install_on_exit, start};

/// The version that is downloaded and waits, if any. The page asks when it
/// loads, because the event can come before it listens.
#[tauri::command]
pub fn update_status(app: tauri::AppHandle) -> Option<UpdateInfo> {
  #[cfg(any(target_os = "linux", all(windows, feature = "direct")))]
  return direct::status(&app);
  #[cfg(not(any(target_os = "linux", all(windows, feature = "direct"))))]
  {
    let _ = app;
    None
  }
}

/// Install the version that waits, and open the app again.
#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
  #[cfg(any(target_os = "linux", all(windows, feature = "direct")))]
  if direct::install(&app, true).map_err(|e| e.to_string())? {
    app.request_restart();
    return Ok(());
  }
  let _ = app;
  Err("no update is waiting".into())
}
