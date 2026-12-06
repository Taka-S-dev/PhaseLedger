//! 記録の添付ファイル（エビデンス）を、データファイルの隣のフォルダに保管する。
//!
//! データファイルが `X.json` のとき、`X.files\開発アイテム\機能\工程\日時_元の名前` にコピーする。
//! コピーしたときの大きさと SHA-256 を記録に残し、あとで照合できるようにする。
//! アプリは保管したファイルを消さない・上書きしない（記録から外しても、ファイルは残る）。

use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use sha2::{Digest, Sha256};

/// 1つのファイルの大きさの上限。
pub const FILE_MAX_BYTES: u64 = 512 * 1024 * 1024;
/// フォルダ名・ファイル名に使う長さの上限（文字数）。共有フォルダのパスが長くなりすぎないように。
const NAME_MAX: usize = 60;

pub fn files_root(data: &Path) -> PathBuf {
    let stem = data.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "phaseledger-data".into());
    data.with_file_name(format!("{stem}.files"))
}

/// Windows でフォルダ名・ファイル名に使えない文字や名前を置き換える。
pub fn safe_name(raw: &str) -> String {
    let mut s: String = raw
        .chars()
        .map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '_' } else { c })
        .collect();
    s = s.trim().trim_end_matches(['.', ' ']).to_string();
    if s.chars().count() > NAME_MAX {
        // 拡張子は残して、前を切る
        let (stem, ext) = match s.rfind('.') {
            Some(i) if s.len() - i <= 10 && i > 0 => (s[..i].to_string(), s[i..].to_string()),
            _ => (s.clone(), String::new()),
        };
        let keep = NAME_MAX.saturating_sub(ext.chars().count()).max(1);
        s = stem.chars().take(keep).collect::<String>() + &ext;
    }
    let upper = s.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&upper.as_str())
        || ((upper.starts_with("COM") || upper.starts_with("LPT")) && upper.len() == 4 && upper.as_bytes()[3].is_ascii_digit());
    if s.is_empty() || s == "." || s == ".." { s = "_".into(); }
    if reserved { s = format!("_{s}"); }
    s
}

/// 人がファイルを選んだり落としたりしたときだけ、その場所をここに預ける。
/// 画面には使い捨ての札（token）だけを渡すので、画面から好きな場所のファイルを保管フォルダへ写すことはできない。
pub struct Pending {
    files: Mutex<HashMap<String, (PathBuf, Instant)>>,
    counter: AtomicU64,
}

/// 預けたファイルの札と、画面に出す名前。
#[derive(Serialize, Debug, Clone)]
pub struct Picked {
    pub token: String,
    pub name: String,
}

/// 札を使わずに放っておいたものは、この時間で捨てる。
const PENDING_TTL: Duration = Duration::from_secs(10 * 60);
const PENDING_MAX: usize = 500;

impl Pending {
    pub fn new() -> Self {
        Pending { files: Mutex::new(HashMap::new()), counter: AtomicU64::new(0) }
    }

    pub fn add(&self, paths: Vec<PathBuf>) -> Vec<Picked> {
        let mut files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        files.retain(|_, (_, at)| at.elapsed() < PENDING_TTL);
        let mut out = vec![];
        for path in paths.into_iter().take(100) {
            if files.len() >= PENDING_MAX { break; }
            let n = self.counter.fetch_add(1, Ordering::Relaxed);
            let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
            let mut h = Sha256::new();
            h.update(format!("{nanos}:{n}:{}:{}", std::process::id(), path.display()).as_bytes());
            let token: String = h.finalize().iter().take(16).map(|b| format!("{b:02x}")).collect();
            let name = path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            files.insert(token.clone(), (path, Instant::now()));
            out.push(Picked { token, name });
        }
        out
    }

    /// 札を1回だけ使える。期限切れや知らない札は None。
    pub fn take(&self, token: &str) -> Option<PathBuf> {
        let mut files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        files.remove(token).filter(|(_, at)| at.elapsed() < PENDING_TTL).map(|(p, _)| p)
    }
}

#[derive(Serialize, Debug)]
pub struct Stored {
    /// 元のファイル名
    pub name: String,
    /// 保管フォルダからの場所（区切りは /）
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

fn hash_file(path: &Path) -> io::Result<(u64, String)> {
    let mut f = File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    let mut size = 0u64;
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 { break; }
        size += n as u64;
        h.update(&buf[..n]);
    }
    Ok((size, h.finalize().iter().map(|b| format!("{b:02x}")).collect()))
}

/// ファイルを保管フォルダにコピーする。同じ名前があれば番号を付け、決して上書きしない。
pub fn store(data: &Path, source: &Path, folders: &[String], stamp: &str) -> io::Result<Stored> {
    let meta = fs::metadata(source)?;
    if !meta.is_file() {
        return Err(io::Error::other("フォルダは添付できません。中のファイルを選んでください"));
    }
    if meta.len() > FILE_MAX_BYTES {
        return Err(io::Error::other(format!("ファイルが大きすぎます（上限 {} MB）", FILE_MAX_BYTES / 1024 / 1024)));
    }
    let original = source.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let stamp: String = stamp.chars().filter(|c| c.is_ascii_digit() || *c == '-').take(20).collect();
    let mut rel = PathBuf::new();
    for f in folders.iter().take(4) { rel.push(safe_name(f)); }
    let dir = files_root(data).join(&rel);
    fs::create_dir_all(&dir)?;
    let base = safe_name(&format!("{stamp}_{original}"));
    let (stem, ext) = match base.rfind('.') {
        Some(i) if i > 0 => (base[..i].to_string(), base[i..].to_string()),
        _ => (base.clone(), String::new()),
    };
    // create_new で開くので、ほかの人が同時に同じ名前で置いても上書きにならない
    let mut n = 1;
    let (target, mut out) = loop {
        let name = if n == 1 { base.clone() } else { format!("{stem}-{n}{ext}") };
        match OpenOptions::new().write(true).create_new(true).open(dir.join(&name)) {
            Ok(f) => break (dir.join(&name), f),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && n < 1000 => n += 1,
            Err(e) => return Err(e),
        }
    };
    let copied = (|| {
        let mut src = File::open(source)?;
        let mut h = Sha256::new();
        let mut buf = vec![0u8; 1024 * 1024];
        let mut size = 0u64;
        loop {
            let k = src.read(&mut buf)?;
            if k == 0 { break; }
            out.write_all(&buf[..k])?;
            h.update(&buf[..k]);
            size += k as u64;
        }
        out.sync_all()?;
        Ok::<_, io::Error>((size, h.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>()))
    })();
    let (size, sha256) = match copied {
        Ok(v) => v,
        Err(e) => { drop(out); let _ = fs::remove_file(&target); return Err(e); }
    };
    let path = target.strip_prefix(files_root(data)).unwrap_or(&target).components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
    Ok(Stored { name: original, path, size, sha256 })
}

/// 記録にある場所を、保管フォルダの中の実際の場所にする。フォルダの外を指すものは断る。
pub fn resolve(data: &Path, rel: &str) -> io::Result<PathBuf> {
    let p = Path::new(rel);
    if rel.is_empty() || p.is_absolute() || p.components().any(|c| !matches!(c, Component::Normal(_))) || rel.contains(':') {
        return Err(io::Error::other("添付の場所が正しくありません"));
    }
    Ok(files_root(data).join(p))
}

/// 行の保管フォルダ。rel（その行の添付の場所）があればそのフォルダ、なければ今の名前から作る。
/// まだないフォルダは作らず、あるところまでさかのぼる（保管フォルダの外には出ない）。
pub fn folder(data: &Path, rel: Option<&str>, folders: &[String]) -> io::Result<PathBuf> {
    let root = files_root(data);
    let mut dir = match rel {
        Some(r) => resolve(data, r)?.parent().map(Path::to_path_buf).unwrap_or_else(|| root.clone()),
        None => {
            let mut d = root.clone();
            for f in folders.iter().take(4) { d.push(safe_name(f)); }
            d
        }
    };
    while !dir.is_dir() {
        if dir == root || !dir.starts_with(&root) {
            return Err(io::Error::other("まだ添付がないので、保管フォルダがありません"));
        }
        if !dir.pop() { break; }
    }
    Ok(dir)
}

#[derive(Serialize, Debug)]
pub struct Check {
    /// ok：記録と同じ / changed：中身が変わっている / missing：ファイルがない
    pub state: &'static str,
    pub size: Option<u64>,
    pub sha256: Option<String>,
}

pub fn verify(data: &Path, rel: &str, sha256: &str) -> io::Result<Check> {
    let path = resolve(data, rel)?;
    if !path.is_file() {
        return Ok(Check { state: "missing", size: None, sha256: None });
    }
    let (size, hash) = hash_file(&path)?;
    Ok(Check { state: if hash.eq_ignore_ascii_case(sha256) { "ok" } else { "changed" }, size: Some(size), sha256: Some(hash) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("phaseledger-attach-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn names_are_made_safe_for_windows() {
        assert_eq!(safe_name(r#"a/b\c:d*e?f"g<h>i|j"#), "a_b_c_d_e_f_g_h_i_j");
        assert_eq!(safe_name("名前. "), "名前");
        assert_eq!(safe_name("CON"), "_CON");
        assert_eq!(safe_name("com1.txt"), "_com1.txt");
        assert_eq!(safe_name(".."), "_");
        let long = format!("{}.xlsx", "あ".repeat(100));
        let cut = safe_name(&long);
        assert!(cut.chars().count() <= 60 && cut.ends_with(".xlsx"));
    }

    #[test]
    fn files_are_copied_with_hash_and_never_overwritten() {
        let dir = temp_dir("store");
        let data = dir.join("d.json");
        let src = dir.join("レビュー記録.xlsx");
        fs::write(&src, b"evidence").unwrap();
        let folders = vec!["ITEM/1".to_string(), "受注登録".to_string(), "内部設計".to_string()];
        let a = store(&data, &src, &folders, "20261206-223000").unwrap();
        assert_eq!(a.path, "ITEM_1/受注登録/内部設計/20261206-223000_レビュー記録.xlsx");
        assert_eq!(a.size, 8);
        assert_eq!(a.sha256.len(), 64);
        let b = store(&data, &src, &folders, "20261206-223000").unwrap();
        assert!(b.path.ends_with("-2.xlsx"), "a second copy gets a number");
        assert_eq!(verify(&data, &a.path, &a.sha256).unwrap().state, "ok");
        fs::write(resolve(&data, &a.path).unwrap(), b"edited").unwrap();
        assert_eq!(verify(&data, &a.path, &a.sha256).unwrap().state, "changed");
        fs::remove_file(resolve(&data, &b.path).unwrap()).unwrap();
        assert_eq!(verify(&data, &b.path, &b.sha256).unwrap().state, "missing");
        assert!(store(&data, &dir, &folders, "1").is_err(), "folders are refused");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_folder_of_a_record_is_found() {
        let dir = temp_dir("folder");
        let data = dir.join("d.json");
        let names = vec!["ITEM".to_string(), "機能".to_string(), "工程".to_string()];
        assert!(folder(&data, None, &names).is_err(), "no folder before the first attachment");
        let src = dir.join("a.txt");
        fs::write(&src, b"x").unwrap();
        let a = store(&data, &src, &names, "1").unwrap();
        assert_eq!(folder(&data, Some(&a.path), &[]).unwrap(), files_root(&data).join("ITEM").join("機能").join("工程"));
        assert_eq!(folder(&data, None, &names).unwrap(), files_root(&data).join("ITEM").join("機能").join("工程"));
        let other = vec!["ITEM".to_string(), "別の機能".to_string(), "工程".to_string()];
        assert_eq!(folder(&data, None, &other).unwrap(), files_root(&data).join("ITEM"), "goes up to the nearest folder that exists");
        assert!(folder(&data, Some("../x"), &[]).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn hashes_match_a_known_value() {
        let dir = temp_dir("hash");
        let p = dir.join("x.txt");
        fs::write(&p, b"abc").unwrap();
        assert_eq!(hash_file(&p).unwrap().1, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn picked_files_are_handed_out_once_by_token() {
        let pending = Pending::new();
        let got = pending.add(vec![PathBuf::from(r"C:\docs\a.pdf"), PathBuf::from(r"C:\docs\b.pdf")]);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].name, "a.pdf");
        assert_ne!(got[0].token, got[1].token);
        assert_eq!(pending.take(&got[0].token), Some(PathBuf::from(r"C:\docs\a.pdf")));
        assert_eq!(pending.take(&got[0].token), None, "a token works only once");
        assert_eq!(pending.take(r"C:\Users\x\secret.txt"), None, "a path is not a token");
    }

    #[test]
    fn paths_outside_the_folder_are_refused() {
        let data = Path::new(r"C:\share\d.json");
        assert!(resolve(data, "../d.json").is_err());
        assert!(resolve(data, r"C:\Windows\x.exe").is_err());
        assert!(resolve(data, "a/../../x").is_err());
        assert!(resolve(data, "a/b.txt:stream").is_err());
        assert!(resolve(data, "").is_err());
        assert!(resolve(data, "ITEM/機能/工程/x.pdf").is_ok());
    }
}
