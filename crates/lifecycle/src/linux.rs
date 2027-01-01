use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

pub(crate) fn installed(dir: &Path) -> bool {
    matches!(
        dir.to_str(),
        Some("/bin" | "/usr/bin" | "/usr/local/bin" | "/usr/share/prombee")
    )
}

pub(crate) fn xdg(name: &str, fallback: PathBuf) -> PathBuf {
    env::var_os(name)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or(fallback)
}

pub(crate) fn user(home: &Path) -> PathBuf {
    xdg("XDG_DATA_HOME", home.join(".local/share")).join("prombee")
}

pub(crate) fn installed_data() -> Result<PathBuf> {
    let home = env::home_dir().context("用户目录不可用")?;
    if let Some(path) = env::var_os("PROMBEE_DATA_DIR").filter(|p| !p.is_empty()) {
        let path = PathBuf::from(path);
        let path = path.strip_prefix("~").map(|p| home.join(p)).unwrap_or(path);
        return writable(&std::path::absolute(path)?);
    }
    resolve(&user(&home))
}

// Do not probe a binary directory for writability, even with elevated privileges.
// Check existing ancestors before mkdir so a symlink cannot redirect creation.
fn writable(path: &Path) -> Result<PathBuf> {
    ensure!(
        path.is_absolute()
            && !path
                .components()
                .any(|c| c == std::path::Component::ParentDir),
        "无效的数据路径"
    );
    let mut existing = path;
    while !existing.try_exists()? {
        existing = existing.parent().context("无效的数据路径")?;
    }
    let base = fs::canonicalize(existing)?.join(path.strip_prefix(existing)?);
    ensure!(
        !base.starts_with("/usr/bin")
            && !base.starts_with("/usr/local/bin")
            && !base.starts_with("/bin"),
        "不能在系统程序目录保存数据"
    );
    fs::create_dir_all(&base)?;
    tempfile::tempfile_in(&base)?;
    Ok(fs::canonicalize(base)?)
}

pub(crate) fn resolve(user: &Path) -> Result<PathBuf> {
    let pointer = user.join("data-location.json");
    // 1.0.7 wrote /usr/share/prombee into "application". Do not discard the
    // selected folder when the native package moves the executable to /usr/bin.
    let recall = || -> Result<PathBuf> {
        let value: Value = serde_json::from_slice(&fs::read(&pointer)?)?;
        let selected = Path::new(value["path"].as_str().context("数据位置记录无效")?);
        ensure!(
            selected.is_absolute() && selected.is_dir(),
            "上次的数据文件夹不可用，请重新选择"
        );
        writable(selected)
    };
    if pointer.try_exists()? {
        return recall();
    }
    let data = if user.join("library.json").is_file() {
        writable(user)?
    } else {
        writable(&user.join("data"))?
    };
    let mut temp = NamedTempFile::new_in(writable(user)?)?;
    temp.write_all(&serde_json::to_vec(
        &json!({"path": data, "application": "/usr/share/prombee"}),
    )?)?;
    temp.as_file().sync_all()?;
    match temp.persist_noclobber(&pointer) {
        Ok(_) => Ok(data),
        Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => recall(),
        Err(e) => Err(e.error.into()),
    }
}
