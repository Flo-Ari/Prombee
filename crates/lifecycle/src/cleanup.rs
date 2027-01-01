use anyhow::{Context, Result};
use serde_json::Value;
use std::{
    env,
    fs::{self, File, Metadata},
    io::{ErrorKind, Read},
    path::{Component, Path, PathBuf},
};

const FILES: &[&str] = &[
    "library.json",
    "library-v1-backup.json",
    "workspace.json",
    ".workspace.lock",
    ".rename-pending.json",
    "other.json",
    "shortcuts.json",
    "shortcuts-version.json",
    "floating.json",
    "display.json",
    "shortcuts.lock",
    "display.lock",
    "feedback-draft.json",
    "feedback-draft.lock",
    "floating.lock",
    "other.lock",
    "floating.tmp",
    "other.tmp",
    "display.tmp",
    "提示峰常用词集.lock",
    "speech-session.cookie",
    "startup.log",
];
const DIRS: &[&str] = &[
    "attachments",
    "updates",
    "recovery",
    "webview",
    "speech-models",
];
const POINTER: &str = "data-location.json";

pub(crate) struct Locations {
    pub home: PathBuf,
    pub app: PathBuf,
    pub user: PathBuf,
    pub temp: PathBuf,
    pub auxiliary: Vec<PathBuf>,
}

impl Locations {
    pub fn current() -> Result<Self> {
        let home = env::home_dir().context("用户目录不可用")?;
        let app = prombee_storage::application_root()?;
        #[cfg(target_os = "linux")]
        let (app, user, auxiliary) = {
            use crate::linux::{installed, user, xdg};
            // The package manager removes the executable first. The staged
            // executable still needs to recognize the old package directory.
            let staged = app
                .file_name()
                .is_some_and(|s| s.to_string_lossy().starts_with("prombee-uninstall."));
            let app = if installed(&app) || staged {
                PathBuf::from("/usr/share/prombee")
            } else {
                app
            };
            let cache = xdg("XDG_CACHE_HOME", home.join(".cache"));
            let config = xdg("XDG_CONFIG_HOME", home.join(".config"));
            let auxiliary = [cache, config]
                .into_iter()
                .flat_map(|dir| {
                    ["prombee", "app.prombee.Prombee", "io.prombee.Prombee"]
                        .map(|name| dir.join(name))
                })
                .collect();
            (app, user(&home), auxiliary)
        };
        #[cfg(windows)]
        let (user, auxiliary) = {
            let base = |key: &str, default: &str| {
                env::var_os(key)
                    .map(PathBuf::from)
                    .filter(|p| p.is_absolute())
                    .unwrap_or_else(|| home.join(default))
                    .join("Prombee")
            };
            (
                base("LOCALAPPDATA", "AppData/Local"),
                vec![base("APPDATA", "AppData/Roaming")],
            )
        };
        #[cfg(target_os = "macos")]
        let (user, auxiliary) = (
            home.join("Library/Application Support/Prombee"),
            [
                "Caches/io.prombee.desktop",
                "WebKit/io.prombee.desktop",
                "Saved Application State/io.prombee.desktop.savedState",
                "Preferences/io.prombee.desktop.plist",
                "Logs/Prombee",
            ]
            .map(|p| home.join("Library").join(p))
            .to_vec(),
        );
        #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
        let (user, auxiliary) = (home.join(".local/share/prombee"), Vec::new());
        let temp = env::temp_dir();
        // macOS uses /var -> /private/var for the per-user temp root.
        let temp = dunce::canonicalize(&temp).unwrap_or(temp);
        Ok(Self {
            home,
            app,
            user,
            temp,
            auxiliary,
        })
    }

    pub fn clean(&self) -> Result<()> {
        anyhow::ensure!(
            !self.home.starts_with(&self.user),
            "用户数据目录与受保护目录重叠"
        );
        let pointers = [self.app.join(POINTER), self.user.join(POINTER)];
        let private = [
            self.app.join("data"),
            self.app.join("Prombee-data"),
            self.user.join("data"),
        ];
        for pointer in &pointers {
            if let Some(path) = record(pointer)?["path"].as_str() {
                let selected = Path::new(path);
                if !self.home.starts_with(selected)
                    && !self.app.starts_with(selected)
                    && !self.temp.starts_with(selected)
                    && !self.user.starts_with(selected)
                    && !private.iter().any(|p| p.starts_with(selected))
                    && directory(selected)?
                {
                    clean_data(selected, false)
                        .with_context(|| format!("清理失败 {}", selected.display()))?;
                }
            }
        }
        for path in &private {
            anyhow::ensure!(
                !self.home.starts_with(path) && !self.app.starts_with(path),
                "不能清理受保护目录"
            );
            if directory(path)? {
                clean_data(path, true)?;
                prune(path)?;
            } else if let Some(m) = checked(path)?
                && link(&m)
            {
                unlink(path, &m)?;
            }
        }
        if self.user != self.app && directory(&self.user)? {
            clean_data(&self.user, true)?;
        }
        // Keep location records on failure so a retry can still find the data.
        for pointer in pointers {
            remove(&pointer, false)?;
        }
        prune(&self.user)?;
        temporary(&self.temp)?;
        for path in &self.auxiliary {
            if !self.home.starts_with(path)
                && !self.app.starts_with(path)
                && !self.user.starts_with(path)
                && !self.temp.starts_with(path)
            {
                remove(path, true)?;
            }
        }
        #[cfg(target_os = "linux")]
        if self.app == Path::new("/usr/share/prombee") {
            for name in ["backend", "frontend"] {
                bytecode(&self.app.join(name))?;
            }
            prune(&self.app)?;
        }
        Ok(())
    }
}

fn link(m: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT includes junctions
    }
    #[cfg(not(windows))]
    m.is_symlink()
}

// Reject traversal in records and any symlink/junction in an ancestor.
// Inspect the leaf separately: a private link may be unlinked, never followed.
fn checked(path: &Path) -> Result<Option<Metadata>> {
    if !path.is_absolute() || path.parent().is_none() {
        return Ok(None);
    }
    let mut current = PathBuf::new();
    for component in path.components() {
        if component == Component::ParentDir {
            return Ok(None);
        }
        current.push(component);
        if !matches!(component, Component::Normal(_)) {
            continue;
        }
        let m = match current.symlink_metadata() {
            Ok(m) => m,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e).with_context(|| format!("无法检查 {}", current.display())),
        };
        if current == path {
            return Ok(Some(m));
        }
        if link(&m) || !m.is_dir() {
            return Ok(None);
        }
    }
    Ok(None)
}

fn directory(p: &Path) -> Result<bool> {
    Ok(checked(p)?.is_some_and(|m| m.is_dir() && !link(&m)))
}

fn unlink(path: &Path, m: &Metadata) -> std::io::Result<()> {
    #[cfg(windows)]
    if std::os::windows::fs::MetadataExt::file_attributes(m) & 0x10 != 0 {
        return fs::remove_dir(path);
    }
    #[cfg(not(windows))]
    let _ = m;
    fs::remove_file(path)
}

fn remove(path: &Path, tree: bool) -> Result<()> {
    if let Some(m) = checked(path)? {
        let result = if link(&m) || m.is_file() {
            unlink(path, &m)
        } else if tree && m.is_dir() {
            fs::remove_dir_all(path)
        } else {
            return Ok(());
        };
        result.with_context(|| format!("无法删除 {}", path.display()))?;
    }
    Ok(())
}

fn prune(path: &Path) -> Result<()> {
    if directory(path)? && fs::read_dir(path)?.next().is_none() {
        fs::remove_dir(path)?;
    }
    Ok(())
}

fn record(p: &Path) -> Result<Value> {
    if checked(p)?
        .is_some_and(|m| m.is_file() && !link(&m) && m.len() <= prombee_storage::MAX_SIZE as u64)
    {
        return Ok(serde_json::from_slice(&fs::read(p)?).unwrap_or_default());
    }
    Ok(Value::Null)
}

fn prompt(path: &Path) -> Result<bool> {
    if !path
        .extension()
        .is_some_and(|v| v.eq_ignore_ascii_case("txt"))
        || !checked(path)?.is_some_and(|m| m.is_file() && !link(&m))
    {
        return Ok(false);
    }
    let mut buf = Vec::new();
    File::open(path)?.take(32).read_to_end(&mut buf)?;
    let text = buf.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&buf);
    Ok(text.starts_with(b"Prombee TXT 1\n") || text.starts_with(b"Prombee TXT 1\r\n"))
}

fn clean_data(dir: &Path, private: bool) -> Result<()> {
    let registry = record(&dir.join("library.json"))?;
    let sets = registry["sets"].as_array();
    // A stale pointer alone must not turn a project directory into app data.
    if !private
        && sets.is_none()
        && !record(&dir.join("workspace.json"))?["state"].is_object()
        && !prompt(&dir.join(prombee_storage::COMMON_FILE))?
    {
        return Ok(());
    }
    for entry in sets.into_iter().flatten() {
        let Some(path) = entry["path"].as_str().map(Path::new) else {
            continue;
        };
        if path.starts_with(dir) && prompt(path)? {
            remove(path, false)?;
            for parent in path.ancestors().skip(1).take_while(|p| *p != dir) {
                prune(parent)?;
            }
        }
    }
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        let name = path.file_name().unwrap().to_string_lossy();
        let interrupted = name.ends_with(".tmp")
            && FILES
                .iter()
                .copied()
                .chain([prombee_storage::COMMON_FILE])
                .any(|f| name.starts_with(&format!(".{f}.")));
        if interrupted || prompt(&path)? {
            remove(&path, false)?;
        }
    }
    for name in DIRS {
        let path = dir.join(name);
        if checked(&path)?.is_some_and(|m| m.is_dir() || link(&m)) {
            remove(&path, true)?;
        }
    }
    for name in FILES.iter().filter(|name| **name != "library.json") {
        remove(&dir.join(name), false)?;
    }
    remove(&dir.join("library.json"), false)
}

fn owned(meta: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        meta.uid() == rustix::process::getuid().as_raw()
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        true
    }
}

fn temporary(temp: &Path) -> Result<()> {
    if !directory(temp)? {
        return Ok(());
    }
    for item in fs::read_dir(temp)? {
        let item = item?;
        if item
            .file_name()
            .to_string_lossy()
            .starts_with("prombee-attachments-")
            && checked(&item.path())?.is_some_and(|m| owned(&m))
        {
            remove(&item.path(), true)?;
        }
    }
    let locks = temp.join("prombee-file-locks");
    if directory(&locks)? {
        for item in fs::read_dir(&locks)? {
            let item = item?;
            let name = item.file_name();
            let bytes = name.as_encoded_bytes();
            if bytes.len() == 64
                && bytes
                    .iter()
                    .all(|c| c.is_ascii_digit() || matches!(c, b'a'..=b'f'))
                && checked(&item.path())?.is_some_and(|m| owned(&m))
            {
                remove(&item.path(), false)?;
            }
        }
        if checked(&locks)?.is_some_and(|m| owned(&m)) {
            prune(&locks)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn bytecode(dir: &Path) -> Result<()> {
    if directory(dir)? {
        for item in fs::read_dir(dir)? {
            let item = item?;
            if item.file_name() == "__pycache__" {
                remove(&item.path(), true)?;
            } else if item.file_type()?.is_dir() {
                bytecode(&item.path())?;
            }
        }
        prune(dir)?;
    }
    Ok(())
}
