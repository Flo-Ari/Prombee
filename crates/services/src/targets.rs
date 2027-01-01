use super::*;
#[cfg(not(windows))]
use std::process::Command;
use walkdir::WalkDir;
pub fn valid_url(s: &str) -> Result<&str> {
    let s = s.trim();
    let u = url::Url::parse(s)?;
    ensure!(
        s.len() <= 4096
            && s.contains("://")
            && matches!(u.scheme(), "http" | "https")
            && u.has_host(),
        "网页地址须以 http:// 或 https:// 开头"
    );
    Ok(s)
}
fn applications() -> Vec<(Value, PathBuf)> {
    let mut roots = vec![];
    if cfg!(windows) {
        for k in ["APPDATA", "PROGRAMDATA"] {
            if let Some(dir) = std::env::var_os(k) {
                roots.push(PathBuf::from(dir).join("Microsoft/Windows/Start Menu/Programs"))
            }
        }
    } else if cfg!(target_os = "macos") {
        roots.push(PathBuf::from("/Applications"));
    } else {
        if let Some(dir) = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::home_dir().map(|p| p.join(".local/share")))
        {
            roots.push(dir.join("applications"))
        }
        roots.extend(
            std::env::split_paths(
                &std::env::var_os("XDG_DATA_DIRS")
                    .unwrap_or_else(|| "/usr/local/share:/usr/share".into()),
            )
            .filter(|d| d.is_absolute())
            .map(|d| d.join("applications")),
        );
    }
    let mut apps = vec![];
    let mut seen = std::collections::HashSet::new();
    for root in roots {
        for e in WalkDir::new(&root).max_depth(8).into_iter().flatten() {
            let path = e.path();
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let (id, name, identity) = match path.extension().and_then(|s| s.to_str()) {
                Some("lnk") if cfg!(windows) => (
                    format!(
                        "app:{:.24}",
                        format!("{:x}", Sha256::digest(path.to_string_lossy().as_bytes()))
                    ),
                    stem.into(),
                    "".into(),
                ),
                Some("app") if cfg!(target_os = "macos") => {
                    (format!("app:{stem}"), stem.into(), stem.into())
                }
                Some("desktop") if cfg!(target_os = "linux") && stem != "prombee" => {
                    let Ok(text) = fs::read_to_string(path) else {
                        continue;
                    };
                    let map: std::collections::HashMap<_, _> = text
                        .lines()
                        .skip_while(|s| *s != "[Desktop Entry]")
                        .skip(1)
                        .take_while(|s| !s.starts_with('['))
                        .filter_map(|l| l.split_once('='))
                        .collect();
                    if map.get("Type") != Some(&"Application")
                        || ["Hidden", "NoDisplay"]
                            .iter()
                            .any(|k| map.get(k) == Some(&"true"))
                    {
                        continue;
                    }
                    let id = path
                        .strip_prefix(&root)
                        .unwrap()
                        .to_string_lossy()
                        .replace('/', "-");
                    (
                        format!("app:{id}"),
                        (*map.get("Name").unwrap_or(&stem)).to_owned(),
                        (*map.get("StartupWMClass").unwrap_or(&stem)).to_owned(),
                    )
                }
                _ => continue,
            };
            if seen.insert(id.clone()) {
                apps.push((
                    json!({"kind":"application","id":id,"name":name,"identity":identity}),
                    path.to_owned(),
                ))
            }
        }
    }
    apps.sort_by_key(|(v, _)| v["name"].as_str().unwrap().to_lowercase());
    apps
}
pub fn catalog() -> Value {
    json!({"windows":native::windows().unwrap_or_default(),"applications":applications().into_iter().map(|(v,_)|v).collect::<Vec<_>>()})
}
pub(crate) fn find(t: &Value) -> Option<Value> {
    let c = catalog();
    ["windows", "applications"]
        .iter()
        .flat_map(|k| c[*k].as_array().unwrap())
        .find(|v| v["id"] == t["id"] && v["kind"] == t["kind"])
        .cloned()
}
pub fn activate(t: &Value) -> Result<()> {
    match field(t, "kind")? {
        "url" => open(valid_url(field(t, "url")?)?.as_ref(), true),
        "window" => {
            let windows = native::windows()?;
            let current = windows
                .iter()
                .find(|v| v["id"] == t["id"] && v["pid"] == t["pid"])
                .or_else(|| {
                    windows
                        .iter()
                        .find(|v| v["identity"] == t["identity"] && v["name"] == t["name"])
                })
                .context("目标窗口已关闭，请在其他设置中重新选择")?;
            native::focus(current)
        }
        "application" => {
            let (app, path) = applications()
                .into_iter()
                .find(|(v, _)| v["id"] == t["id"])
                .context("目标应用已移除，请重新选择")?;
            let identity = field(&app, "identity")?.to_lowercase();
            if !identity.is_empty()
                && let Some(w) = native::windows().unwrap_or_default().into_iter().find(|v| {
                    v["identity"]
                        .as_str()
                        .unwrap_or("")
                        .to_lowercase()
                        .split('.')
                        .any(|part| part == identity)
                })
            {
                return native::focus(&w);
            }
            open(&path, false)
        }
        _ => bail!("跳转目标无效"),
    }
}
#[cfg(windows)]
fn open(path: &Path, _url: bool) -> Result<()> {
    use std::{
        os::windows::ffi::OsStrExt,
        ptr::{null, null_mut},
    };
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let path: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // The path was resolved from the Start Menu or validated as an HTTP(S) URI.
    let status = unsafe {
        ShellExecuteW(
            null_mut(),
            null(),
            path.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    };
    ensure!(status as isize > 32, "系统无法打开跳转目标");
    Ok(())
}
#[cfg(not(windows))]
fn open(path: &Path, url: bool) -> Result<()> {
    let mut cmd = if cfg!(target_os = "macos") {
        Command::new("/usr/bin/open")
    } else {
        let mut c = Command::new("gio");
        c.arg(if url { "open" } else { "launch" });
        c
    };
    let status = cmd
        .arg(path)
        .env_remove("LD_LIBRARY_PATH")
        .env_remove("WEBKIT_EXEC_PATH")
        .status()?;
    ensure!(status.success(), "系统无法打开跳转目标");
    Ok(())
}
#[cfg(target_os = "linux")]
mod native {
    use super::*;
    use x11rb::{connection::Connection, protocol::xproto::*};
    pub fn windows() -> Result<Vec<Value>> {
        let (c, n) = x11rb::connect(None)?;
        let root = c.setup().roots[n].root;
        let atom = |name: &[u8]| -> Result<u32> { Ok(c.intern_atom(false, name)?.reply()?.atom) };
        let property = |w: u32, a: u32| -> Result<GetPropertyReply> {
            Ok(c.get_property(false, w, a, AtomEnum::ANY, 0, 4096)?
                .reply()?)
        };
        let mut list = property(root, atom(b"_NET_CLIENT_LIST_STACKING")?)?;
        if list.value.is_empty() {
            list = property(root, atom(b"_NET_CLIENT_LIST")?)?
        }
        let title = atom(b"_NET_WM_NAME")?;
        let process = atom(b"_NET_WM_PID")?;
        let kind = atom(b"_NET_WM_WINDOW_TYPE")?;
        let skip = ["DESKTOP", "DOCK", "TOOLTIP", "NOTIFICATION"]
            .map(|s| atom(format!("_NET_WM_WINDOW_TYPE_{s}").as_bytes()).unwrap_or(0));
        let mut out = vec![];
        for w in list
            .value32()
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .take(150)
        {
            let Some(pid) = property(w, process).ok().and_then(|r| r.value32()?.next()) else {
                continue;
            };
            if pid == std::process::id()
                || property(w, kind)
                    .is_ok_and(|r| r.value32().into_iter().flatten().any(|x| skip.contains(&x)))
            {
                continue;
            }
            let string = |a| {
                property(w, a)
                    .map(|r| {
                        String::from_utf8_lossy(&r.value)
                            .trim_matches('\0')
                            .to_owned()
                    })
                    .unwrap_or_default()
            };
            let mut name = string(title);
            if name.is_empty() {
                name = string(AtomEnum::WM_NAME.into())
            }
            if name.trim().is_empty() {
                continue;
            }
            let class = string(AtomEnum::WM_CLASS.into());
            out.push(json!({"kind":"window","id":format!("x11:{w}"),"pid":pid,"name":name.chars().take(300).collect::<String>(),"identity":class.split('\0').next_back().unwrap_or("")}));
        }
        Ok(out)
    }
    pub fn focus(w: &Value) -> Result<()> {
        let (c, n) = x11rb::connect(None)?;
        let root = c.setup().roots[n].root;
        let atom = c.intern_atom(false, b"_NET_ACTIVE_WINDOW")?.reply()?.atom;
        let id: u32 = field(w, "id")?[4..].parse()?;
        let event = ClientMessageEvent::new(32, id, atom, [2, 0, 0, 0, 0]);
        c.send_event(
            false,
            root,
            EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY,
            event,
        )?
        .check()?;
        Ok(())
    }
}
#[cfg(windows)]
mod native {
    use super::*;
    use windows_sys::Win32::{Foundation::*, System::Threading::*, UI::WindowsAndMessaging::*};
    unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> i32 {
        // EnumWindows invokes this callback synchronously with the vector below.
        unsafe {
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == std::process::id() {
                return 1;
            }
            let mut title = [0u16; 301];
            let n = GetWindowTextW(hwnd, title.as_mut_ptr(), 301);
            if n <= 0 {
                return 1;
            }
            let mut identity = String::new();
            let proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !proc.is_null() {
                let mut buf = vec![0u16; 32768];
                let mut len = buf.len() as u32;
                if QueryFullProcessImageNameW(proc, 0, buf.as_mut_ptr(), &mut len) != 0 {
                    identity = Path::new(&String::from_utf16_lossy(&buf[..len as usize]))
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned();
                }
                CloseHandle(proc);
            }
            (*(data as *mut Vec<Value>)).push(json!({"kind":"window","id":format!("win:{}",hwnd as usize),"name":String::from_utf16_lossy(&title[..n as usize]),"pid":pid,"identity":identity}));
        }
        1
    }
    pub fn windows() -> Result<Vec<Value>> {
        let mut out = vec![];
        unsafe {
            EnumWindows(Some(visit), &mut out as *mut Vec<Value> as LPARAM);
        }
        Ok(out)
    }
    pub fn focus(w: &Value) -> Result<()> {
        let hwnd = field(w, "id")?[4..].parse::<usize>()? as HWND;
        unsafe {
            if IsIconic(hwnd) != 0 {
                ShowWindowAsync(hwnd, SW_RESTORE);
            }
            ensure!(SetForegroundWindow(hwnd) != 0, "系统未允许切换到该窗口")
        }
        Ok(())
    }
}
#[cfg(not(any(target_os = "linux", windows)))]
mod native {
    use super::*;
    pub fn windows() -> Result<Vec<Value>> {
        Ok(vec![])
    }
    pub fn focus(_: &Value) -> Result<()> {
        bail!("系统不支持切换窗口")
    }
}
