use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::Path,
    thread::sleep,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

// The sidecar remains on disk: deleting it would let two writers lock different files.
pub fn save(path: &Path, text: &str, expected: Option<&str>) -> io::Result<bool> {
    let mut lock_name = path.as_os_str().to_os_string();
    lock_name.push(".lock");
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(lock_name)?;
    lock.try_lock().map_err(|e| {
        io::Error::other(format!(
            "別の保存処理が実行中です。少し待って再試行してください: {e}"
        ))
    })?;
    let current = match fs::read_to_string(path) {
        Ok(s) => Some(s),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    if current.as_deref() != expected {
        return Ok(false);
    }
    if current.as_deref() == Some(text) {
        return Ok(true);
    }
    let mut backup_name = path.as_os_str().to_os_string();
    backup_name.push(".backups");
    let backups = std::path::PathBuf::from(backup_name);
    if let Some(old) = current {
        fs::create_dir_all(&backups)?;
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(io::Error::other)?
            .as_nanos();
        let mut backup = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(backups.join(format!("{stamp:030}-{}.json", std::process::id())))?;
        backup.write_all(old.as_bytes())?;
        backup.sync_all()?;
    }
    let mut tmp_name = path.as_os_str().to_os_string();
    tmp_name.push(".tmp");
    let tmp = std::path::PathBuf::from(tmp_name);
    let result = (|| {
        let mut f = File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
        drop(f);
        for attempt in 0..10 {
            match fs::rename(&tmp, path) {
                Ok(()) => return Ok(true),
                Err(e) if e.kind() == io::ErrorKind::PermissionDenied && attempt < 9 => {
                    sleep(Duration::from_millis(100))
                }
                Err(e) => return Err(e),
            }
        }
        unreachable!()
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    // Retention is best effort, after the data is safely committed.
    if result.is_ok() {
        if let Ok(entries) = fs::read_dir(&backups) {
            let mut files: Vec<_> = entries
                .filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|e| e == "json"))
                .collect();
            files.sort();
            for p in files.iter().take(files.len().saturating_sub(50)) {
                let _ = fs::remove_file(p);
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_writes_and_creation_cannot_overwrite_data() {
        let dir = std::env::temp_dir().join(format!(
            "phaseledger-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        let p = dir.join("data.json");
        assert!(save(&p, "original", None).unwrap());
        assert!(!save(&p, "recreate", None).unwrap());
        assert!(save(&p, "writer A", Some("original")).unwrap());
        assert!(!save(&p, "writer B", Some("original")).unwrap());
        assert_eq!(fs::read_to_string(&p).unwrap(), "writer A");
        let backups: Vec<_> = fs::read_dir(dir.join("data.json.backups"))
            .unwrap()
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(
            fs::read_to_string(backups[0].as_ref().unwrap().path()).unwrap(),
            "original"
        );
        // A second handle cannot save while another writer owns the OS lock.
        let held = OpenOptions::new()
            .read(true)
            .write(true)
            .open(dir.join("data.json.lock"))
            .unwrap();
        held.try_lock().unwrap();
        assert!(save(&p, "blocked", Some("writer A")).is_err());
        assert_eq!(fs::read_to_string(&p).unwrap(), "writer A");
        drop(held);
        for i in 0..55 {
            let old = fs::read_to_string(&p).unwrap();
            assert!(save(&p, &i.to_string(), Some(&old)).unwrap());
        }
        assert_eq!(
            fs::read_dir(dir.join("data.json.backups")).unwrap().count(),
            50
        );
        let other = dir.join("other.json");
        fs::write(&other, "keep").unwrap();
        fs::write(dir.join("other.json.backups"), "not a directory").unwrap();
        assert!(save(&other, "lose", Some("keep")).is_err());
        assert_eq!(fs::read_to_string(&other).unwrap(), "keep");
        fs::remove_dir_all(dir).unwrap();
    }
}
