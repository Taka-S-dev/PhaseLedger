//! 記録に添付したファイル・フォルダ・ファイルサーバの場所を開く。
//!
//! データファイルはチームで共有するので、ほかの人が書いたリンクを開くことになる。
//! 開いた途端に実行されるものを通さないよう、開けるのはフォルダと、決まった文書・画像の種類だけにする。

use std::path::{Path, PathBuf};

/// UNC パス（`\\サーバ\共有\...`）のサーバ名を小文字で返す。
pub fn unc_host(path: &str) -> Option<String> {
    let t = path.trim();
    let t = t.strip_prefix(r"\\?\UNC\").map(|r| format!(r"\\{r}")).unwrap_or_else(|| t.to_string());
    let rest = t.strip_prefix(r"\\")?;
    // ローカルの装置の形（\\?\C:\… や \\.\…）だけはサーバではない。それ以外の \\ はサーバ名とみなす
    if rest.starts_with(r"?\") || rest.starts_with(r".\") { return None; }
    let host = rest.split(['\\', '/']).next()?;
    (!host.is_empty()).then(|| host.to_ascii_lowercase())
}

/// サーバ名として普通の形か（英数字・'-'・'_'・'.' だけで、'.' で始まらない）。
fn plain_host(host: &str) -> bool {
    !host.starts_with('.') && host.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// ファイルサーバのリンクは、開くだけで Windows がそのサーバにサインインの情報を送る。
/// 共有データに書かれた知らないサーバへ送らないよう、信頼するサーバ（データファイルと同じサーバと、
/// このPCで信頼したサーバ）だけを開く。インターネット越しに送る形（@ や WebDAV、ポート番号）は断る。
pub fn check_host(target: &str, trusted: &[String]) -> Result<(), String> {
    let t = target.trim();
    let Some(host) = unc_host(t) else {
        // サーバ名を読み取れないのに \\ や // で始まるものは、開かずに断る（判断できないものは通さない）
        if t.starts_with(r"\\") && !t.starts_with(r"\\?\") && !t.starts_with(r"\\.\") || t.starts_with("//") {
            return Err("この形のサーバの場所は開けません".into());
        }
        return Ok(());
    };
    let lower = t.to_ascii_lowercase();
    if host.contains('@') || host.contains(':') || lower.contains("davwwwroot") {
        return Err("インターネット越しに開く形のサーバの場所は開けません".into());
    }
    if !plain_host(&host) {
        return Err("この形のサーバの場所は開けません".into());
    }
    if trusted.iter().any(|t| t.eq_ignore_ascii_case(&host)) {
        Ok(())
    } else {
        // 画面側はこの印を見て、開いてよいかを人に確かめる
        Err(format!("UNTRUSTED_HOST:{host}"))
    }
}

/// フォルダはエクスプローラーで開く。末尾に区切りを付けるので、ファイルに差し替えられていても実行されない。
pub fn folder_arg(dir: &Path) -> String {
    let s = dir.to_string_lossy();
    if s.ends_with('\\') { s.into_owned() } else { format!("{s}\\") }
}

/// 開いてよい種類（小文字）。ここにないものは直接開かない（入っているフォルダを開いてもらう）。
/// マクロを持てる形式は入れない：.xlsm などのマクロ付き Office 文書に加え、古い Office 形式
/// （.doc .xls .ppt）、.rtf、古い Visio（.vsd）、Project（.mpp）、OpenDocument（.odt など）も
/// マクロや埋め込みのプログラムを持てる。
const ALLOWED: &[&str] = &[
    // .csv .tsv は Excel で開くと式が動き、.xml は関連付けた別のアプリで開かれうるので入れない
    "pdf", "txt", "md", "log", "json", "yaml", "yml",
    "docx", "xlsx", "pptx", "vsdx",
    "png", "jpg", "jpeg", "gif", "bmp", "webp", "zip", "msg", "eml", "drawio",
];

/// `C:\...` か `\\サーバ\共有\...` だけを受け付ける。`\\?\` や `\\.\` は扱わない。
pub fn link_path(target: &str) -> Result<PathBuf, String> {
    let t = target.trim();
    let b = t.as_bytes();
    let drive = b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/');
    let unc = t.starts_with(r"\\") && !t.starts_with(r"\\?\") && !t.starts_with(r"\\.\") && t[2..].contains('\\');
    if !drive && !unc {
        return Err("ファイルやフォルダの場所ではありません".into());
    }
    // ドライブ名より後の ':' は代替データストリーム。末尾の '.' と空白は Windows が無視するので、種類をごまかせる
    let rest = if drive { &t[2..] } else { t };
    if rest.contains(':') || t.ends_with('.') || t.ends_with(' ') {
        return Err("この形の場所は開けません".into());
    }
    let path = PathBuf::from(t);
    // 種類は名前で決める。フォルダかどうかを先に確かめてから開くと、そのあいだに中身を
    // すり替えられるので、拡張子のあるものはフォルダであっても許可した種類に限る。
    // 拡張子のないものはフォルダに限る（拡張子のないファイルは、開いても実行されない）。
    let ext = path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase());
    let allowed = match ext {
        Some(e) => ALLOWED.contains(&e.as_str()),
        None => path.is_dir(),
    };
    if !allowed {
        return Err("この種類のファイルは、安全のためここからは開けません（開けるのはフォルダと、文書・画像などです）。📂 で入っているフォルダを開いてください".into());
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::link_path;

    #[test]
    fn only_trusted_file_servers_are_opened() {
        use super::{check_host, unc_host};
        let trusted = vec!["fileserver".to_string()];
        assert_eq!(unc_host(r"\\FileServer\share\a.pdf").as_deref(), Some("fileserver"));
        assert_eq!(unc_host(r"\\?\UNC\fs1\share\a.pdf").as_deref(), Some("fs1"));
        assert_eq!(unc_host(r"C:\docs\a.pdf"), None);
        assert!(check_host(r"C:\docs\a.pdf", &[]).is_ok(), "local paths need no trust");
        assert!(check_host(r"\\FILESERVER\share\a.pdf", &trusted).is_ok());
        assert_eq!(check_host(r"\\other\share\a.pdf", &trusted).unwrap_err(), "UNTRUSTED_HOST:other");
        assert!(!check_host(r"\\evil.example@SSL\DavWWWRoot\a.pdf", &trusted).unwrap_err().starts_with("UNTRUSTED"));
        assert!(!check_host(r"\\fileserver@8080\share\a.pdf", &trusted).unwrap_err().starts_with("UNTRUSTED"));
        assert!(check_host(r"\\fileserver\DavWWWRoot\a.pdf", &trusted).is_err());
        // サーバ名を読み取れない形や、普通でない名前は、信頼の確認に回さずに断る
        for odd in [r"\\.evil\share\a.pdf", r"\\?evil\share\a.pdf", r"\\\share\a.pdf", "//evil/share/a.pdf", r"\\ev%il\share\a.pdf"] {
            let e = check_host(odd, &trusted).unwrap_err();
            assert!(!e.starts_with("UNTRUSTED"), "{odd} should be refused outright, got {e}");
        }
        assert_eq!(unc_host(r"\\.\C:\a.pdf"), None, "a local device path has no server");
    }

    #[test]
    fn data_formats_that_can_run_formulas_are_not_opened() {
        for f in ["a.csv", "a.tsv", "a.xml"] {
            assert!(link_path(&format!(r"C:\docs\{f}")).is_err(), "{f}");
        }
    }

    #[test]
    fn folders_are_opened_with_a_trailing_separator() {
        assert_eq!(super::folder_arg(std::path::Path::new(r"C:\a\b")), r"C:\a\b\");
        assert_eq!(super::folder_arg(std::path::Path::new(r"C:\a\b\")), r"C:\a\b\");
    }

    #[test]
    fn accepts_drive_and_server_paths() {
        assert!(link_path(r"C:\資料\仕様書.xlsx").is_ok());
        assert!(link_path(r"C:\資料\仕様書.PDF").is_ok());
        assert!(link_path(r"\\fileserver\share\設計\外部仕様書.docx").is_ok());
    }

    #[test]
    fn refuses_other_forms_and_programs() {
        assert!(link_path("https://example.com").is_err());
        assert!(link_path(r"資料\仕様書.xlsx").is_err());
        assert!(link_path(r"\\?\C:\x.txt").is_err());
        assert!(link_path(r"\\.\PhysicalDrive0").is_err());
        assert!(link_path(r"\\server").is_err());
        assert!(link_path(r"C:\tools\setup.EXE").is_err());
        assert!(link_path(r"\\fileserver\share\run.bat").is_err());
        assert!(link_path(r"C:\Users\x\Desktop\近道.lnk").is_err());
        assert!(link_path(r"\\fileserver\share\pkg.msix").is_err());
        assert!(link_path(r"\\fileserver\share\book.xlsm").is_err());
        for legacy in ["a.doc", "a.xls", "a.ppt", "a.rtf", "a.vsd", "a.mpp", "a.odt", "a.ods"] {
            assert!(link_path(&format!(r"C:\docs\{legacy}")).is_err(), "{legacy} can carry macros");
        }
        assert!(link_path(r"C:\tools\setup.exe.").is_err());
        assert!(link_path(r"C:\tools\setup.exe ").is_err());
        assert!(link_path(r"C:\docs\a.txt:evil.exe").is_err());
        assert!(link_path(r"C:\docs\noext").is_err());
        let dir = std::env::temp_dir().join(format!("phaseledger-links-{}", std::process::id()));
        let fake = dir.join("setup.exe");
        std::fs::create_dir_all(&fake).unwrap();
        assert!(link_path(&fake.to_string_lossy()).is_err(), "a folder named like a program is refused");
        assert!(link_path(&dir.to_string_lossy()).is_ok(), "a plain folder opens");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
