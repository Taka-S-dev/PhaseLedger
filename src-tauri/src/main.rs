// リリース版ではコンソールの窓を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
mod attach;
mod handoff;
mod links;
mod storage;


use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const DATA_FILE: &str = "phaseledger-data.json";
const MAX_DATA_BYTES: usize = 20 * 1024 * 1024;

/// チームのデータファイルの場所。既定は実行ファイルと同じフォルダ。
/// `--data <path>` で別の場所を指定できる（試験や、置き場所を分けたいとき用）。
struct DataFile(PathBuf);

#[derive(Serialize)]
struct DataInfo {
    name: String,
    path: String,
    exists: bool,
    /// ほかのプログラム向けの、状況ファイルと依頼の受け渡しフォルダ
    status_path: String,
    inbox_path: String,
    guide_path: String,
}

fn resolve_data_path() -> Result<PathBuf, String> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--data" {
            return args.next().map(PathBuf::from).ok_or_else(|| "--data の後にファイルの場所を指定してください".into());
        }
    }
    let exe = std::env::current_exe().map_err(|e| format!("実行ファイルの場所が分かりません: {e}"))?;
    let dir = exe.parent().ok_or("実行ファイルのフォルダが分かりません")?;
    Ok(dir.join(DATA_FILE))
}

/// 画面に出すための表記。Windows の長いパス表記（\\?\）を普段の書き方に戻す。
fn display_path(path: &Path) -> String {
    let s = path.display().to_string();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s
    }
}

#[tauri::command]
fn data_info(file: State<DataFile>) -> DataInfo {
    let path = &file.0;
    DataInfo {
        name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        path: display_path(path),
        exists: path.is_file(),
        status_path: display_path(&handoff::status_path(path)),
        inbox_path: display_path(&handoff::inbox_path(path)),
        guide_path: display_path(&handoff::guide_path(path)),
    }
}

/// ファイルがなければ None を返す（画面側で「作る」の案内を出す）。
#[tauri::command]
fn read_data(file: State<DataFile>) -> Result<Option<String>, String> {
    match fs::read_to_string(&file.0) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("データファイルを読めません: {e}")),
    }
}

/// Compare and replace under a process-shared lock; preserve the previous version.
#[tauri::command]
fn write_data(file: State<DataFile>, text: String, expected: Option<String>) -> Result<bool, String> {
    if text.len() > MAX_DATA_BYTES { return Err("データが大きすぎます".into()); }
    serde_json::from_str::<serde_json::Value>(&text).map_err(|e| format!("保存しようとしたデータが JSON ではありません: {e}"))?;
    storage::save(&file.0, &text, expected.as_deref()).map_err(|e| format!("データファイルに保存できません: {e}"))
}
/// JSON 保存・CSV 出力。保存先は利用者が選び、書き込みはこちらで行う（画面側には任意の場所へ書く手段を渡さない）。
#[derive(Serialize)]
struct AttachResult {
    source: String,
    stored: Option<attach::Stored>,
    error: Option<String>,
}

/// 添付するファイルを選ぶ画面を出す。選んだファイルは預かり、画面には札だけを返す。
#[tauri::command]
async fn attach_pick(app: AppHandle, pending: State<'_, attach::Pending>) -> Result<Vec<attach::Picked>, String> {
    let paths = app.dialog().file().set_title("添付するファイルを選ぶ").blocking_pick_files()
        .unwrap_or_default().into_iter().filter_map(|f| f.into_path().ok()).collect();
    Ok(pending.add(paths))
}

/// 札で預かったファイルを保管フォルダにコピーする。1つずつ結果を返す（失敗したものだけ error）。
/// 画面からはファイルの場所を受け取らない：人が選んだり落としたりしたファイルだけを写す。
#[tauri::command]
async fn attach_store(file: State<'_, DataFile>, pending: State<'_, attach::Pending>, tokens: Vec<String>, folders: Vec<String>, stamp: String) -> Result<Vec<AttachResult>, String> {
    if tokens.len() > 100 { return Err("一度に添付できるのは100個までです".into()); }
    Ok(tokens.into_iter().map(|token| {
        let Some(path) = pending.take(&token) else {
            return AttachResult { source: String::new(), stored: None, error: Some("選んだファイルの受け付けが切れました。もう一度選んでください".into()) };
        };
        let source = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        match attach::store(&file.0, &path, &folders, &stamp) {
            Ok(stored) => AttachResult { source, stored: Some(stored), error: None },
            Err(e) => AttachResult { source, stored: None, error: Some(e.to_string()) },
        }
    }).collect())
}

/// 画面へのドラッグ＆ドロップの知らせ。落としたファイルは預かり、札だけを渡す。
#[derive(Serialize, Clone)]
struct DragMsg {
    kind: &'static str,
    x: f64,
    y: f64,
    files: Vec<attach::Picked>,
}

fn on_drag_drop(window: &tauri::Window, event: &tauri::DragDropEvent) {
    use tauri::{DragDropEvent, Emitter, Manager};
    let msg = match event {
        DragDropEvent::Enter { position, .. } | DragDropEvent::Over { position } =>
            DragMsg { kind: "over", x: position.x, y: position.y, files: vec![] },
        DragDropEvent::Drop { paths, position } => {
            let files = window.state::<attach::Pending>().add(paths.clone());
            DragMsg { kind: "drop", x: position.x, y: position.y, files }
        }
        DragDropEvent::Leave => DragMsg { kind: "leave", x: 0.0, y: 0.0, files: vec![] },
        _ => return,
    };
    let _ = window.emit("attach-drag", msg);
}

/// 保管した添付を開く。開くと実行されてしまう種類は、入っているフォルダを開く。
#[tauri::command]
async fn attach_open(app: AppHandle, file: State<'_, DataFile>, path: String, reveal: bool) -> Result<bool, String> {
    let full = attach::resolve(&file.0, &path).map_err(|e| e.to_string())?;
    if !full.is_file() { return Err("添付のファイルが見つかりません（移動・削除されたか、サーバにつながっていません）".into()); }
    let opener = app.opener();
    let direct = !reveal && links::link_path(&display_path(&full)).is_ok();
    let result = if direct { opener.open_path(full.to_string_lossy(), None::<&str>) } else { opener.reveal_item_in_dir(&full) };
    result.map_err(|e| format!("開けませんでした: {e}"))?;
    Ok(direct)
}

/// 行の保管フォルダをエクスプローラーで開く。
#[tauri::command]
async fn attach_open_folder(app: AppHandle, file: State<'_, DataFile>, path: Option<String>, folders: Vec<String>) -> Result<(), String> {
    let dir = attach::folder(&file.0, path.as_deref(), &folders).map_err(|e| e.to_string())?;
    app.opener().open_path(links::folder_arg(&dir), Some("explorer.exe")).map_err(|e| format!("開けませんでした: {e}"))
}

/// 保管した添付が、記録したときから変わっていないかを確かめる。
#[tauri::command]
async fn attach_verify(file: State<'_, DataFile>, path: String, sha256: String) -> Result<attach::Check, String> {
    attach::verify(&file.0, &path, &sha256).map_err(|e| format!("確かめられません: {e}"))
}

/// 記録に残す「誰が」。Windows のサインイン名。
#[tauri::command]
fn user_name() -> String {
    std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default()
}

/// 計算済みの状況を、データファイルの隣に書き出す（中身が変わったときだけ）。
#[tauri::command]
async fn write_status(file: State<'_, DataFile>, text: String) -> Result<bool, String> {
    // 説明のファイルも一緒に置く（書けなくても状況の書き出しは止めない）
    let _ = handoff::write_guide(&file.0);
    handoff::write_status(&file.0, &text).map_err(|e| format!("状況ファイルを書けません: {e}"))
}

/// 受け渡しフォルダに置かれた依頼を受け取る。
#[tauri::command]
async fn inbox_claim(file: State<'_, DataFile>) -> Result<Vec<handoff::Claimed>, String> {
    handoff::claim(&file.0).map_err(|e| format!("依頼を受け取れません: {e}"))
}

/// 処理した依頼を done に移し、結果を書く。
#[tauri::command]
async fn inbox_finish(file: State<'_, DataFile>, id: String, result: String) -> Result<(), String> {
    handoff::finish(&file.0, &id, &result).map_err(|e| format!("依頼の結果を書けません: {e}"))
}

/// 処理した依頼の結果を、新しいものから読む（画面の「反映の履歴」）。
#[tauri::command]
async fn inbox_history(file: State<'_, DataFile>, limit: usize) -> Result<Vec<handoff::HistoryEntry>, String> {
    handoff::history(&file.0, limit.clamp(1, 500)).map_err(|e| format!("履歴を読めません: {e}"))
}

/// 記録に添付したファイルやフォルダを既定のアプリで開く。reveal のときは入っているフォルダを開く。
#[tauri::command]
async fn open_link(app: AppHandle, file: State<'_, DataFile>, target: String, reveal: bool, trusted: Vec<String>) -> Result<(), String> {
    // サーバを確かめるのは、そのサーバにつなぐ前（場所があるかを見るだけでもつながる）
    let mut hosts = trusted;
    if let Some(h) = links::unc_host(&display_path(&file.0)) { hosts.push(h); }
    links::check_host(&target, &hosts)?;
    let path = links::link_path(&target)?;
    if !path.exists() {
        return Err(format!("見つかりません（移動・削除されたか、サーバにつながっていません）: {target}"));
    }
    let opener = app.opener();
    let result = if reveal {
        opener.reveal_item_in_dir(&path)
    } else if path.is_dir() {
        opener.open_path(links::folder_arg(&path), Some("explorer.exe"))
    } else {
        opener.open_path(path.to_string_lossy(), None::<&str>)
    };
    result.map_err(|e| format!("開けませんでした: {e}"))
}

#[tauri::command]
async fn export_text(app: AppHandle, name: String, contents: String, kind: String) -> Result<bool, String> {
    let (label, ext) = match kind.as_str() {
        "csv" => ("CSV", "csv"),
        "html" => ("HTML", "html"),
        _ => ("JSON", "json"),
    };
    let Some(picked) = app.dialog().file().set_file_name(&name).add_filter(label, &[ext]).blocking_save_file() else {
        return Ok(false);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, contents.as_bytes()).map_err(|e| format!("保存できません: {e}"))?;
    Ok(true)
}

fn main() {
    let data = match resolve_data_path() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(DataFile(data))
        .manage(attach::Pending::new())
        .setup(|app| {
            // 画面のデータ（WebView2 の保存先）を、識別子ではなく製品名のフォルダに置く。
            // 既定では %LOCALAPPDATA%\<識別子> になり、利用者のPCに見慣れない名前のフォルダが残るため。
            use tauri::Manager;
            let dev = app.config().identifier.ends_with(".dev");
            let dir = app.path().local_data_dir()?.join(if dev { "PhaseLedger-dev" } else { "PhaseLedger" }).join("WebView");
            let config = app.config().app.windows.first().ok_or("ウィンドウの設定がありません")?.clone();
            tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?.data_directory(dir).build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(e) = event { on_drag_drop(window, e); }
        })
        .invoke_handler(tauri::generate_handler![data_info, read_data, write_data, export_text, open_link, write_status, inbox_claim, inbox_finish, inbox_history, attach_pick, attach_store, attach_open, attach_open_folder, attach_verify, user_name])
        .run(tauri::generate_context!())
        .expect("PhaseLedger を起動できませんでした");
}
