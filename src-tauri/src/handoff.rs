//! ほかのプログラム（AI エージェントや自作のスクリプト）とのやりとり。
//!
//! 決まりはファイルだけで、相手が何かは問わない。データファイルが `X.json` のとき：
//! - `X.status.json`：アプリが書き出す、計算済みの状況（読むだけ）
//! - `X.inbox\*.json`：ほかのプログラムが置く、変更の依頼
//! - `X.inbox\done\`：処理した依頼（`*.request.json`）と、その結果（`*.result.json`）
//!
//! 依頼は、動いているアプリが画面と同じ保存の仕組みで反映する。複数の人がアプリを開いていても、
//! 依頼ファイルを名前の変更で「受け取り」にするので、同じ依頼を二重に処理しない。

use std::{
    ffi::OsString,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

use serde::Serialize;

/// 1回に受け取る依頼の数と、1つの依頼の大きさの上限。
const CLAIM_MAX: usize = 20;
pub const REQUEST_MAX_BYTES: u64 = 1024 * 1024;
pub const STATUS_MAX_BYTES: usize = 50 * 1024 * 1024;
/// 受け取ったまま終わらなかった依頼（アプリが落ちたなど）を、受け取り直すまでの時間。
const STALE_CLAIM: Duration = Duration::from_secs(10 * 60);
const WORKING: &str = ".working";
/// 書きかけの依頼を読まないよう、置かれてからこれだけ経ったものだけを受け取る。
const SETTLE: Duration = Duration::from_secs(2);

fn sibling(data: &Path, suffix: &str) -> PathBuf {
    let stem = data.file_stem().map(|s| s.to_os_string()).unwrap_or_else(|| OsString::from("phaseledger-data"));
    let mut name = stem;
    name.push(suffix);
    data.with_file_name(name)
}
pub fn status_path(data: &Path) -> PathBuf { sibling(data, ".status.json") }
pub fn inbox_path(data: &Path) -> PathBuf { sibling(data, ".inbox") }
pub fn guide_path(data: &Path) -> PathBuf { sibling(data, ".guide.md") }

/// 使い方の説明。データのフォルダだけを渡されたプログラムでも、これを読めばやりとりできるようにする。
const GUIDE: &str = include_str!("../../docs/data-format.md");

/// 説明のファイルを、データファイルの隣に置く（中身が違うときだけ書く）。
pub fn write_guide(data: &Path) -> io::Result<bool> {
    let path = guide_path(data);
    if fs::read_to_string(&path).ok().as_deref() == Some(GUIDE) {
        return Ok(false);
    }
    write_atomic(&path, GUIDE.as_bytes())?;
    Ok(true)
}

/// 一時ファイルに書いてから置き換える。中身が同じなら書かない（何台で開いていても余計な書き込みをしない）。
pub fn write_status(data: &Path, text: &str) -> io::Result<bool> {
    if text.len() > STATUS_MAX_BYTES {
        return Err(io::Error::other("状況ファイルが大きすぎます"));
    }
    let path = status_path(data);
    if fs::read_to_string(&path).ok().as_deref() == Some(text) {
        return Ok(false);
    }
    write_atomic(&path, text.as_bytes())?;
    Ok(true)
}

fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut tmp = path.as_os_str().to_os_string();
    tmp.push(format!(".{}.tmp", std::process::id()));
    let tmp = PathBuf::from(tmp);
    let result = (|| {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        let mut last = None;
        for _ in 0..10 {
            match fs::rename(&tmp, path) {
                Ok(()) => return Ok(()),
                // ほかの人が同じファイルを読んでいる瞬間は置き換えられないことがある
                Err(e) => { last = Some(e); std::thread::sleep(Duration::from_millis(50)); }
            }
        }
        Err(last.unwrap_or_else(|| io::Error::other("置き換えられません")))
    })();
    if result.is_err() { let _ = fs::remove_file(&tmp); }
    result
}

#[derive(Serialize, Debug)]
pub struct Claimed {
    /// 受け取り中のファイル名（終わるときに返してもらう）
    pub id: String,
    /// 置かれたときのファイル名
    pub name: String,
    /// 中身。大きすぎるときなどは None で、error に理由が入る
    pub text: Option<String>,
    pub error: Option<String>,
    /// 前に受け取ったまま終わらなかった依頼。反映済みかもしれないので、もう一度は反映しない
    pub abandoned: bool,
}

fn plain_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('.') && !name.contains(['/', '\\', ':']) && name != ".." && !name.contains("..")
}

/// 置かれた依頼を、ファイル名を変えて受け取る。名前の変更に負けたもの（ほかの人のアプリが先に受け取った）は飛ばす。
pub fn claim(data: &Path) -> io::Result<Vec<Claimed>> { claim_settled(data, SETTLE) }

fn claim_settled(data: &Path, settle: Duration) -> io::Result<Vec<Claimed>> {
    let dir = inbox_path(data);
    let entries = match fs::read_dir(&dir) {
        Ok(e) => e,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e),
    };
    let now = SystemTime::now();
    let mut found: Vec<(SystemTime, String, String)> = vec![]; // (置かれた時刻, 今の名前, 元の名前)
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() { continue; }
        let name = entry.file_name().to_string_lossy().into_owned();
        let modified = meta.modified().unwrap_or(now);
        if let Some((original, stamp)) = name.strip_suffix(WORKING).and_then(|n| n.rsplit_once('.')).map(|(o, s)| (o.to_string(), s)) {
            // 例: a.json.1234-5678.working。受け取りのときに付けた形のものだけを扱う
            let ours = stamp.split_once('-').is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && a.bytes().chain(b.bytes()).all(|c| c.is_ascii_digit()));
            if ours && plain_name(&original) && original.to_ascii_lowercase().ends_with(".json")
                && now.duration_since(modified).unwrap_or_default() >= STALE_CLAIM
            {
                found.push((modified, name, original));
            }
        } else if name.to_ascii_lowercase().ends_with(".json") && plain_name(&name)
            && now.duration_since(modified).unwrap_or_default() >= settle
        {
            found.push((modified, name.clone(), name));
        }
    }
    found.sort();
    let mut out = vec![];
    for (_, current, original) in found.into_iter().take(CLAIM_MAX) {
        let stamp = now.duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_nanos();
        let id = format!("{original}.{}-{stamp}{WORKING}", std::process::id());
        if fs::rename(dir.join(&current), dir.join(&id)).is_err() { continue; }
        let size = fs::metadata(dir.join(&id)).map(|m| m.len()).unwrap_or(0);
        let (text, error) = if size > REQUEST_MAX_BYTES {
            (None, Some(format!("依頼ファイルが大きすぎます（上限 {} KB）", REQUEST_MAX_BYTES / 1024)))
        } else {
            match fs::read(dir.join(&id)).map(String::from_utf8) {
                Ok(Ok(t)) => (Some(t.trim_start_matches('\u{feff}').to_string()), None),
                Ok(Err(_)) => (None, Some("依頼ファイルが UTF-8 ではありません".into())),
                Err(e) => (None, Some(format!("依頼ファイルを読めません: {e}"))),
            }
        };
        let abandoned = current.ends_with(WORKING);
        out.push(Claimed { id, name: original, text, error, abandoned });
    }
    Ok(out)
}

/// 処理を終えた依頼を done に移し、結果を書く。
pub fn finish(data: &Path, id: &str, result: &str) -> io::Result<()> {
    if !plain_name(id) || !id.ends_with(WORKING) {
        return Err(io::Error::other("受け取った依頼の名前ではありません"));
    }
    let dir = inbox_path(data);
    let working = dir.join(id);
    if !working.is_file() {
        return Err(io::Error::other("受け取った依頼が見つかりません"));
    }
    let original = id.strip_suffix(WORKING).and_then(|n| n.rsplit_once('.')).map(|(o, _)| o).unwrap_or(id);
    let stem = original.strip_suffix(".json").or_else(|| original.strip_suffix(".JSON")).unwrap_or(original);
    let done = dir.join("done");
    fs::create_dir_all(&done)?;
    // 同じ名前の依頼が前にもあれば、後ろに番号を付けて残す
    let mut base = stem.to_string();
    for n in 2.. {
        if !done.join(format!("{base}.request.json")).exists() && !done.join(format!("{base}.result.json")).exists() { break; }
        base = format!("{stem}-{n}");
    }
    write_atomic(&done.join(format!("{base}.result.json")), result.as_bytes())?;
    fs::rename(&working, done.join(format!("{base}.request.json")))?;
    Ok(())
}

/// 処理した依頼の結果（`done\*.result.json`）を、新しいものから `limit` 件読む。画面の「反映の履歴」用。
/// 読めないファイルや大きすぎるファイルは飛ばす（履歴は見るためのもので、欠けても処理には響かない）。
#[derive(Serialize)]
pub struct HistoryEntry {
    pub name: String,
    pub modified: u64,
    pub text: String,
}

pub fn history(data: &Path, limit: usize) -> io::Result<Vec<HistoryEntry>> {
    let done = inbox_path(data).join("done");
    let entries = match fs::read_dir(&done) {
        Ok(e) => e,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut found: Vec<(u64, String, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".result.json") || !plain_name(&name) { continue; }
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() || meta.len() > REQUEST_MAX_BYTES * 4 { continue; }
        let modified = meta.modified().ok()
            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64).unwrap_or(0);
        found.push((modified, name, entry.path()));
    }
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    Ok(found.into_iter().take(limit).filter_map(|(modified, name, path)| {
        fs::read_to_string(&path).ok().map(|text| HistoryEntry { name, modified, text })
    }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("phaseledger-handoff-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn paths_follow_the_data_file() {
        let data = Path::new(r"\\srv\share\phaseledger-data.json");
        assert_eq!(status_path(data), Path::new(r"\\srv\share\phaseledger-data.status.json"));
        assert_eq!(inbox_path(data), Path::new(r"\\srv\share\phaseledger-data.inbox"));
        assert_eq!(guide_path(data), Path::new(r"\\srv\share\phaseledger-data.guide.md"));
    }

    #[test]
    fn status_is_written_only_when_it_changes() {
        let dir = temp_dir("status");
        let data = dir.join("d.json");
        assert!(write_status(&data, "{\"a\":1}").unwrap());
        assert!(!write_status(&data, "{\"a\":1}").unwrap());
        assert!(write_status(&data, "{\"a\":2}").unwrap());
        assert_eq!(fs::read_to_string(dir.join("d.status.json")).unwrap(), "{\"a\":2}");
        assert!(write_guide(&data).unwrap());
        assert!(!write_guide(&data).unwrap());
        assert!(fs::read_to_string(dir.join("d.guide.md")).unwrap().contains("phaseledger-request"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn requests_are_claimed_once_and_finished_into_done() {
        let dir = temp_dir("claim");
        let data = dir.join("d.json");
        let inbox = inbox_path(&data);
        assert!(claim_settled(&data, Duration::ZERO).unwrap().is_empty(), "no inbox folder is not an error");
        fs::create_dir_all(&inbox).unwrap();
        fs::write(inbox.join("req.json"), "\u{feff}{\"ops\":[]}").unwrap();
        fs::write(inbox.join("note.txt"), "ignored").unwrap();
        assert!(claim(&data).unwrap().is_empty(), "a request still being written is left alone");
        let got = claim_settled(&data, Duration::ZERO).unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].name, "req.json");
        assert!(!got[0].abandoned);
        assert_eq!(got[0].text.as_deref(), Some("{\"ops\":[]}"));
        assert!(claim_settled(&data, Duration::ZERO).unwrap().is_empty(), "a claimed request is not handed out again");
        finish(&data, &got[0].id, "{\"ok\":true}").unwrap();
        assert!(inbox.join("done").join("req.request.json").is_file());
        assert_eq!(fs::read_to_string(inbox.join("done").join("req.result.json")).unwrap(), "{\"ok\":true}");
        // 同じ名前の依頼がまた来ても、前の結果を上書きしない
        fs::write(inbox.join("req.json"), "{}").unwrap();
        let again = claim_settled(&data, Duration::ZERO).unwrap();
        finish(&data, &again[0].id, "{\"ok\":false}").unwrap();
        assert!(inbox.join("done").join("req-2.result.json").is_file());
        // 履歴は結果だけを、新しいものから返す
        let h = history(&data, 10).unwrap();
        assert_eq!(h.len(), 2);
        assert!(h.iter().all(|e| e.name.ends_with(".result.json")));
        assert_eq!(history(&data, 1).unwrap().len(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn history_without_a_done_folder_is_empty() {
        let dir = temp_dir("history");
        assert!(history(&dir.join("d.json"), 10).unwrap().is_empty());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn finish_refuses_names_outside_the_inbox() {
        let dir = temp_dir("names");
        let data = dir.join("d.json");
        fs::create_dir_all(inbox_path(&data)).unwrap();
        assert!(finish(&data, r"..\d.json", "{}").is_err());
        assert!(finish(&data, "x.json", "{}").is_err());
        assert!(finish(&data, "nothing.json.1-1.working", "{}").is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn abandoned_claims_are_handed_back_but_not_reapplied() {
        let dir = temp_dir("stale");
        let data = dir.join("d.json");
        let inbox = inbox_path(&data);
        fs::create_dir_all(&inbox).unwrap();
        let fresh = inbox.join("a.json.1-1.working");
        fs::write(&fresh, "{}").unwrap();
        assert!(claim_settled(&data, Duration::ZERO).unwrap().is_empty(), "a claim in progress is left alone");
        let old = File::options().write(true).open(&fresh).unwrap();
        old.set_modified(SystemTime::now() - STALE_CLAIM - Duration::from_secs(1)).unwrap();
        drop(old);
        fs::write(inbox.join("b.json.evil.working"), "{}").unwrap();
        let other = File::options().write(true).open(inbox.join("b.json.evil.working")).unwrap();
        other.set_modified(SystemTime::now() - STALE_CLAIM - Duration::from_secs(1)).unwrap();
        drop(other);
        let got = claim_settled(&data, Duration::ZERO).unwrap();
        assert_eq!(got.len(), 1, "only names this app gave are picked up again");
        assert_eq!(got[0].name, "a.json");
        assert!(got[0].abandoned, "a request picked up again is marked so it is not applied twice");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn oversized_requests_are_reported_not_read() {
        let dir = temp_dir("big");
        let data = dir.join("d.json");
        let inbox = inbox_path(&data);
        fs::create_dir_all(&inbox).unwrap();
        fs::write(inbox.join("big.json"), vec![b' '; (REQUEST_MAX_BYTES + 1) as usize]).unwrap();
        let got = claim_settled(&data, Duration::ZERO).unwrap();
        assert!(got[0].text.is_none() && got[0].error.is_some());
        fs::remove_dir_all(dir).unwrap();
    }
}
