use super::*;
use std::{
    env,
    fs::{File, OpenOptions},
    io::{Read, Write},
};
use tempfile::NamedTempFile;
use unicode_casefold::UnicodeCaseFold;

pub const MAX_SIZE: usize = 20 * 1024 * 1024;
pub(super) fn path_str(path: &Path) -> Result<&str> {
    path.to_str().context("路径不是有效 Unicode")
}
pub(super) fn expand(p: &Path) -> PathBuf {
    if let Ok(rest) = p.strip_prefix("~")
        && let Some(home) = env::home_dir()
    {
        return home.join(rest);
    }
    p.to_owned()
}
pub fn application_root() -> Result<PathBuf> {
    Ok(env::current_exe()?
        .parent()
        .context("应用目录不可用")?
        .to_owned())
}
pub fn resource_root() -> Result<PathBuf> {
    let root = application_root()?;
    if cfg!(target_os = "macos") && root.ends_with("Contents/MacOS") {
        return Ok(root.with_file_name("Resources"));
    }
    Ok(root)
}
fn writable(path: &Path) -> Result<PathBuf> {
    fs::create_dir_all(path)?;
    tempfile::tempfile_in(path)?;
    Ok(dunce::canonicalize(path)?)
}
fn pointer(path: &Path) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
fn recall(record: &Path) -> Result<PathBuf> {
    let value = pointer(record)?;
    let path = Path::new(value["path"].as_str().context("数据文件夹不可用")?);
    ensure!(
        path.is_absolute() && path.is_dir(),
        "上次的数据文件夹不可用，请重新选择"
    );
    writable(path)
}
pub fn data_dir() -> Result<PathBuf> {
    if let Some(path) = env::var_os("PROMBEE_DATA_DIR").filter(|x| !x.is_empty()) {
        return writable(&expand(Path::new(&path)));
    }
    let home = env::home_dir().context("用户目录不可用")?;
    if cfg!(target_os = "macos") {
        let root = home.join("Library/Application Support/Prombee");
        let record = root.join("data-location.json");
        return if record.try_exists()? {
            recall(&record)
        } else {
            writable(&root.join("data"))
        };
    }
    let user = if cfg!(windows) {
        env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData/Local"))
            .join("Prombee")
    } else {
        env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".local/share"))
            .join("prombee")
    };
    resolve_data_folder(&application_root()?, &user, None, false)
}
pub fn resolve_data_folder(
    app: &Path,
    user: &Path,
    explicit: Option<&Path>,
    remember: bool,
) -> Result<PathBuf> {
    let app = dunce::canonicalize(app)?;
    let record = app.join("data-location.json");
    let override_path = user.join("data-location.json");
    let matches = pointer(&override_path).is_ok_and(|v| v["application"] == json!(app));
    let store = |path: PathBuf| -> Result<PathBuf> {
        let bytes = serde_json::to_vec(&json!({"path":path,"application":app}))?;
        if matches || atomic_write(&record, &bytes).is_err() {
            fs::create_dir_all(user)?;
            atomic_write(&override_path, &bytes)?;
        }
        Ok(path)
    };
    if let Some(p) = explicit {
        let p = writable(&expand(p))?;
        return if remember { store(p) } else { Ok(p) };
    }
    if matches {
        return recall(&override_path);
    }
    if record.try_exists()? {
        return recall(&record);
    }
    let old = app.join("Prombee-data");
    let local = app.join("data");
    if old.join("library.json").is_file() && !local.join("library.json").is_file() {
        return writable(&old);
    }
    if let Ok(p) = writable(&local) {
        return Ok(p);
    }
    if override_path.try_exists()? {
        return recall(&override_path);
    }
    store(writable(&if user.join("library.json").is_file() {
        user.to_owned()
    } else {
        user.join("data")
    })?)
}

pub(super) fn lock(path: &Path) -> Result<File> {
    let mut f = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(path)?;
    if f.metadata()?.len() == 0 {
        f.write_all(&[0])?
    }
    f.lock()?;
    Ok(f)
}
pub(super) fn lock_key(data: &Path, path: &Path) -> Result<PathBuf> {
    // Android's system temp directory can be inaccessible to sandboxed apps.
    let root = if cfg!(target_os = "android") {
        data.to_owned()
    } else {
        env::temp_dir()
    };
    let dir = root.join("prombee-file-locks");
    fs::create_dir_all(&dir)?;
    let path = if path.try_exists()? {
        dunce::canonicalize(path)?
    } else {
        dunce::canonicalize(path.parent().context("路径无效")?)?
            .join(path.file_name().context("文件名无效")?)
    };
    Ok(dir.join(hash(
        path_str(&path)?.case_fold().collect::<String>().as_bytes(),
    )))
}
pub(super) fn stage(path: &Path, bytes: &[u8]) -> Result<NamedTempFile> {
    let mut temp = NamedTempFile::new_in(path.parent().context("路径无效")?)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    Ok(temp)
}
pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    stage(path, bytes)?.persist(path)?;
    Ok(())
}
pub(super) fn create(path: &Path, bytes: &[u8]) -> Result<()> {
    stage(path, bytes)?
        .persist_noclobber(path)
        .context("无法创建文件，同名文件不会被覆盖")?;
    Ok(())
}
pub(super) fn verify(path: &Path, fingerprint: &str) -> Result<()> {
    ensure!(!path.metadata()?.permissions().readonly(), "文件只读");
    let f = OpenOptions::new().read(true).write(true).open(path)?;
    let mut bytes = Vec::new();
    f.take(MAX_SIZE as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(hash(&bytes) == fingerprint, ConflictError);
    Ok(())
}
pub(super) fn bounded(path: &Path) -> Result<Vec<u8>> {
    let f = File::open(path)?;
    ensure!(f.metadata()?.is_file(), "请选择文件");
    let mut bytes = Vec::new();
    f.take(MAX_SIZE as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= MAX_SIZE, "词集超过 20 MB");
    Ok(bytes)
}
pub(super) fn is_txt(path: &Path) -> bool {
    path.extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("txt"))
}
pub fn read_workspace(path: &Path) -> Result<Value> {
    ensure!(is_txt(path), "仅支持 .txt 词集");
    let bytes = bounded(path)?;
    let text = match std::str::from_utf8(&bytes) {
        Ok(s) => s.to_owned(),
        Err(_) => {
            ensure!(
                bytes.len() % 2 == 0,
                "请使用 UTF-8 或 UTF-16 编码的文本文件"
            );
            let decode = if bytes.starts_with(&[0xfe, 0xff]) {
                u16::from_be_bytes
            } else {
                u16::from_le_bytes
            };
            String::from_utf16(
                &bytes
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|b| decode(*b))
                    .collect::<Vec<_>>(),
            )?
        }
    };
    let mut package = decode_workspace(&text)?;
    validate(&package["state"])?;
    package["fingerprint"] = json!(hash(&bytes));
    Ok(package)
}
