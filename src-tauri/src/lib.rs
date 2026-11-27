use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use tauri::http::{header, Request, Response, StatusCode};

/// Folder (next to the executable) scanned for external mods: `mods/<folder>/manifest.json`
const MODS_DIR: &str = "mods";
const MOD_MANIFEST: &str = "manifest.json";
/// Custom protocol serving files inside `MODS_DIR`, so a mod's ES modules can use relative imports
const MOD_PROTOCOL: &str = "tankmod";

fn mods_root() -> Option<PathBuf> {
  Some(std::env::current_exe().ok()?.parent()?.join(MODS_DIR))
}

#[derive(Serialize)]
struct ModFolder {
  /// Folder name inside `mods/`
  dir: String,
  /// Parsed `manifest.json` (validated on the frontend)
  manifest: Option<serde_json::Value>,
  error: Option<String>,
}

/// Lists every `mods/<folder>` that contains a `manifest.json`, sorted by folder name.
#[tauri::command]
fn list_mods() -> Vec<ModFolder> {
  let Some(entries) = mods_root().and_then(|root| std::fs::read_dir(root).ok()) else {
    return Vec::new();
  };
  let mut dirs: Vec<PathBuf> = entries
    .filter_map(|e| e.ok().map(|e| e.path()))
    .filter(|p| p.join(MOD_MANIFEST).is_file())
    .collect();
  dirs.sort();

  dirs
    .into_iter()
    .filter_map(|path| {
      let dir = path.file_name()?.to_str()?.to_string();
      let parsed = std::fs::read_to_string(path.join(MOD_MANIFEST))
        .map_err(|e| e.to_string())
        .and_then(|text| serde_json::from_str(&text).map_err(|e| e.to_string()));
      Some(match parsed {
        Ok(manifest) => ModFolder { dir, manifest: Some(manifest), error: None },
        Err(e) => ModFolder { dir, manifest: None, error: Some(format!("{MOD_MANIFEST}: {e}")) },
      })
    })
    .collect()
}

fn mime_for(path: &Path) -> &'static str {
  let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
  match ext.as_str() {
    "js" | "mjs" => "text/javascript",
    "json" => "application/json",
    "css" => "text/css",
    "html" => "text/html",
    "txt" => "text/plain",
    "svg" => "image/svg+xml",
    "png" => "image/png",
    "jpg" | "jpeg" => "image/jpeg",
    "gif" => "image/gif",
    "webp" => "image/webp",
    "bmp" => "image/bmp",
    "wav" => "audio/wav",
    "mp3" => "audio/mpeg",
    "ogg" => "audio/ogg",
    _ => "application/octet-stream",
  }
}

/// Decodes `%XX` escapes in a URI path (mod file names may contain spaces or non-ASCII characters).
fn percent_decode(input: &str) -> Option<String> {
  let bytes = input.as_bytes();
  let mut out = Vec::with_capacity(bytes.len());
  let mut i = 0;
  while i < bytes.len() {
    if bytes[i] == b'%' {
      let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
      out.push(u8::from_str_radix(hex, 16).ok()?);
      i += 3;
    } else {
      out.push(bytes[i]);
      i += 1;
    }
  }
  String::from_utf8(out).ok()
}

/// `tankmod://localhost/<folder>/<file>` (`http://tankmod.localhost/...` on Windows) -> `mods/<folder>/<file>`
fn serve_mod_file(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
  let respond = |status: StatusCode, mime: &str, body: Vec<u8>| {
    Response::builder()
      .status(status)
      .header(header::CONTENT_TYPE, mime)
      .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
      .body(body)
      .unwrap()
  };

  let Some(rel) = percent_decode(request.uri().path()) else {
    return respond(StatusCode::BAD_REQUEST, "text/plain", b"bad path".to_vec());
  };
  let rel = Path::new(rel.trim_start_matches('/'));
  // Only plain path segments: no `..`, roots or drive prefixes escaping the mods folder
  if rel.as_os_str().is_empty() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
    return respond(StatusCode::FORBIDDEN, "text/plain", b"forbidden".to_vec());
  }
  let Some(file) = mods_root().map(|root| root.join(rel)) else {
    return respond(StatusCode::NOT_FOUND, "text/plain", b"not found".to_vec());
  };
  match std::fs::read(&file) {
    Ok(data) => respond(StatusCode::OK, mime_for(&file), data),
    Err(_) => respond(StatusCode::NOT_FOUND, "text/plain", b"not found".to_vec()),
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .register_uri_scheme_protocol(MOD_PROTOCOL, |_ctx, request| serve_mod_file(request))
    .invoke_handler(tauri::generate_handler![list_mods])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
