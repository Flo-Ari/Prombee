use super::*;
use regex::Regex;
use std::{
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};
use wait_timeout::ChildExt;

const API: &str = "https://api.github.com/repos/Flo-Ari/Prombee/releases?per_page=30";
const MAX: u64 = 400 * 1024 * 1024;
const VERSION: &str = env!("CARGO_PKG_VERSION");
pub fn version_key(v: &str) -> Option<[u32; 3]> {
    let mut parts = v.strip_prefix('v').unwrap_or(v).split('.');
    let mut nums = [0; 3];
    for n in &mut nums {
        let s = parts.next()?;
        if !s.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        *n = s.parse().ok()?;
    }
    parts.next().is_none().then_some(nums)
}
pub fn distribution_package_mode(text: &str) -> &'static str {
    let mut deb = false;
    for line in text.lines() {
        if let Some(("ID" | "ID_LIKE", v)) = line.split_once('=') {
            for id in v
                .trim()
                .trim_matches(['"', '\''])
                .to_lowercase()
                .split_whitespace()
            {
                match id {
                    "fedora" | "rhel" | "centos" | "rocky" | "almalinux" | "ol" | "amzn" => {
                        return "rpm";
                    }
                    "debian" | "ubuntu" => deb = true,
                    _ => (),
                }
            }
        }
    }
    if deb { "deb" } else { "source" }
}
pub fn platform_mode() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => "windows",
        ("macos", "aarch64") => "macos-arm64",
        ("macos", "x86_64") => "macos-x86_64",
        ("linux", _) => {
            distribution_package_mode(&fs::read_to_string("/etc/os-release").unwrap_or_default())
        }
        _ => "source",
    }
}
pub fn choose_asset(names: &[&str], version: &str, mode: &str) -> Option<String> {
    version_key(version)?;
    let suffix = match mode {
        "rpm" => "Linux-RedHat-noarch.rpm",
        "deb" => "Linux-Debian-all.deb",
        "windows" => "Windows-x64-Setup.exe",
        "android" => "Android.apk",
        "macos-arm64" => "macOS-arm64-Installer.dmg",
        "macos-x86_64" => "macOS-x86_64-Installer.dmg",
        _ => return None,
    };
    let canonical = format!("Prombee-{version}-{suffix}");
    if names.contains(&canonical.as_str()) {
        return Some(canonical);
    }
    let v = regex::escape(version);
    let legacy = Regex::new(&match mode {
        "rpm" => format!(r"^prombee-{v}-[0-9]+(?:\.fc[0-9]+)?\.noarch\.rpm$"),
        "deb" => format!(r"^prombee_{v}_all\.deb$"),
        "android" => format!("^Prombee-{v}-Android-arm64-x86_64-Release\\.apk$"),
        _ => return None,
    })
    .ok()?;
    names
        .iter()
        .find(|s| legacy.is_match(s))
        .map(|s| s.to_string())
}
pub fn latest(releases: &Value, mode: &str) -> Result<Option<Value>> {
    let marker = Regex::new(r"<!--\s*prombee-build:\s*([1-9][0-9]{0,3})\s*-->")?;
    let releases = releases.as_array().context("更新信息无效")?;
    Ok(releases
        .iter()
        .filter_map(|r| {
            if r["draft"] == true || r["prerelease"] == true {
                return None;
            }
            let key = version_key(r["tag_name"].as_str()?)?;
            let [a, b, c] = key;
            let version = format!("{a}.{b}.{c}");
            let names = r["assets"]
                .as_array()?
                .iter()
                .filter(|a| a["state"] == "uploaded")
                .filter_map(|a| a["name"].as_str())
                .collect::<Vec<_>>();
            let manifest = format!("Prombee-{version}-SHA256.txt");
            let name = choose_asset(&names, &version, mode);
            if !names.contains(&manifest.as_str()) || mode != "source" && name.is_none() {
                return None;
            }
            let build = marker
                .captures(r["body"].as_str().unwrap_or(""))
                .and_then(|m| m[1].parse::<u32>().ok())
                .unwrap_or(1);
            Some((
                (key, build),
                json!({"version":version,"build":build,"name":name,"manifest":manifest}),
            ))
        })
        .max_by_key(|(k, _)| *k)
        .map(|(_, v)| v))
}

struct State {
    view: Value,
    candidate: Value,
    digest: String,
    active: bool,
    started: bool,
}
struct Worker {
    cache: PathBuf,
    mode: String,
    build: u32,
    state: Mutex<State>,
    closed: AtomicBool,
}
pub struct Updater(Arc<Worker>);
impl Updater {
    pub fn new(data: &Path, mode: &str, build: u32) -> Self {
        let mode = match mode {
            "windows" | "macos-arm64" | "macos-x86_64" | "rpm" | "deb" | "android" => mode,
            _ => "source",
        };
        let view = json!({"current":VERSION,"currentBuild":build,"latestBuild":null,"latest":null,"status":"idle","progress":0,"message":"","mode":mode,"canInstall":mode!="source","channel":"stable","updateAvailable":false,"cached":false,"lastError":""});
        let worker = Worker {
            cache: data.join("updates"),
            mode: mode.into(),
            build,
            state: Mutex::new(State {
                view,
                candidate: Value::Null,
                digest: String::new(),
                active: false,
                started: false,
            }),
            closed: AtomicBool::new(false),
        };
        let _ = worker.restore();
        Self(Arc::new(worker))
    }
    pub fn snapshot(&self) -> Value {
        self.0.state.lock().unwrap().view.clone()
    }
    pub fn close(&self) {
        self.0.closed.store(true, Ordering::Release)
    }
    pub fn action(&self, action: &str) -> Result<Value> {
        let w = self.0.clone();
        let mut s = self.0.state.lock().unwrap();
        if s.active || s.view["status"] == "restart" || w.closed.load(Ordering::Acquire) {
            return Ok(s.view.clone());
        }
        type Operation = fn(&Worker) -> Result<()>;
        let (status, message, run): (&str, &str, Operation) = match action {
            "check" | "startup" => {
                if action == "startup" {
                    if s.started || w.mode == "source" || s.view["status"] == "installed" {
                        return Ok(s.view.clone());
                    }
                    s.started = true;
                }
                ("checking", "正在检查更新", Worker::refresh)
            }
            "download" => {
                ensure!(
                    !s.candidate.is_null() && w.mode != "source",
                    "没有可安装的更新"
                );
                ("downloading", "正在下载更新", Worker::transfer)
            }
            "install" => {
                ensure!(
                    s.view["status"] == "ready" || s.view["status"] == "installer",
                    "请先下载并校验更新"
                );
                ("installing", "正在安装更新", Worker::install)
            }
            "restart" => {
                ensure!(s.view["status"] == "installed", "更新尚未安装");
                ("restarting", "正在保存并重启", Worker::restart)
            }
            _ => bail!("未知更新操作"),
        };
        s.active = true;
        s.view["status"] = json!(status);
        s.view["message"] = json!(message);
        s.view["lastError"] = json!("");
        s.view["progress"] = json!(0);
        thread::spawn(move || {
            let result = run(&w);
            let mut s = w.state.lock().unwrap();
            if let Err(e) = result {
                s.started = false;
                s.view["status"] = json!("error");
                s.view["lastError"] = json!(e.to_string());
                s.view["message"] = json!(e.to_string());
            }
            s.active = false;
        });
        Ok(s.view.clone())
    }
}
impl Drop for Updater {
    fn drop(&mut self) {
        self.close()
    }
}
impl Worker {
    fn change(&self, patch: Value) {
        self.state
            .lock()
            .unwrap()
            .view
            .as_object_mut()
            .unwrap()
            .extend(patch.as_object().unwrap().clone());
    }
    fn check_open(&self) -> Result<()> {
        ensure!(!self.closed.load(Ordering::Acquire), "更新已停止");
        Ok(())
    }
    fn newer(&self, c: &Value) -> bool {
        let Some(version) = c["version"].as_str().and_then(version_key) else {
            return false;
        };
        (version, c["build"].as_u64().unwrap_or(1))
            > (version_key(VERSION).unwrap(), self.build as u64)
    }
    fn restore(&self) -> Result<()> {
        let record = read(&self.cache.join("cached-update.json"))?;
        let mut c = record["candidate"].clone();
        if c.get("build").is_none() && c.is_object() {
            c["build"] = json!(1)
        }
        let version = field(&c, "version")?;
        let name = field(&c, "name")?;
        let digest = field(&record, "digest")?;
        ensure!(
            record["mode"] == self.mode
                && self.newer(&c)
                && c["build"].as_u64().is_some_and(|n| (1..=9999).contains(&n))
                && choose_asset(&[name], version, &self.mode).as_deref() == Some(name)
                && c["manifest"] == format!("Prombee-{version}-SHA256.txt")
                && digest.len() == 64
                && digest.bytes().all(|b| b.is_ascii_hexdigit()),
            "缓存记录无效"
        );
        let meta = self.cache.join(name).symlink_metadata()?;
        ensure!(
            meta.is_file() && (1..=MAX).contains(&meta.len()),
            "缓存无效"
        );
        self.change(json!({"latest":version,"latestBuild":c["build"],"updateAvailable":true,"status":"available","message":"发现已缓存的新版本，等待校验"}));
        let mut s = self.state.lock().unwrap();
        s.candidate = c;
        s.digest = digest.into();
        Ok(())
    }
    fn clear(&self) -> Result<()> {
        let pattern = Regex::new(
            r"^(?:Prombee-[0-9]+\.[0-9]+\.[0-9]+(?:-macOS-(?:arm64|x86_64)-Installer\.dmg|-Android(?:-arm64-x86_64-Release)?\.apk|-Windows-x64-(?:Portable|Setup)\.exe|-Linux-RedHat-noarch\.rpm|-Linux-Debian-all\.deb|-Linux-x86_64-Portable|-Setup-x64\.exe|\.exe)?|prombee-[0-9]+\.[0-9]+\.[0-9]+-[0-9]+(?:\.fc[0-9]+)?\.noarch\.rpm|prombee_[0-9]+\.[0-9]+\.[0-9]+_all\.deb)(?:\.part)?$",
        )?;
        if self.cache.is_dir() {
            for f in fs::read_dir(&self.cache)? {
                let f = f?;
                let name = f.file_name();
                if !f.file_type()?.is_dir()
                    && (name == "cached-update.json" || pattern.is_match(&name.to_string_lossy()))
                {
                    fs::remove_file(f.path())?
                }
            }
        }
        let mut s = self.state.lock().unwrap();
        s.digest.clear();
        s.view["cached"] = false.into();
        Ok(())
    }
    fn verify(&self) -> Result<PathBuf> {
        let path;
        let digest;
        {
            let s = self.state.lock().unwrap();
            path = self.cache.join(field(&s.candidate, "name")?);
            digest = s.digest.clone();
        }
        let meta = path.symlink_metadata()?;
        ensure!(
            meta.is_file() && (1..=MAX).contains(&meta.len()),
            "安装包无效"
        );
        let mut hash = Sha256::new();
        std::io::copy(&mut File::open(&path)?.take(MAX + 1), &mut hash)?;
        ensure!(
            format!("{:x}", hash.finalize()) == digest,
            "安装包校验失败，请重新下载"
        );
        Ok(path)
    }
    fn request(&self, url: &str, timeout: u64) -> Result<ureq::Response> {
        let attempts = if self.mode == "windows" { 3 } else { 1 };
        for n in 1..=attempts {
            self.check_open()?;
            match ureq::AgentBuilder::new()
                .https_only(true)
                .timeout(Duration::from_secs(timeout))
                .build()
                .get(url)
                .set("User-Agent", concat!("Prombee/", env!("CARGO_PKG_VERSION")))
                .set(
                    "Accept",
                    if url == API {
                        "application/vnd.github+json"
                    } else {
                        "application/octet-stream"
                    },
                )
                .call()
            {
                Ok(r) => {
                    ensure!(r.status() == 200, "更新服务器返回异常状态");
                    return Ok(r);
                }
                Err(e) if n < attempts && e.to_string().to_lowercase().contains("timed out") => {
                    self.change(json!({"message":format!("连接超时，正在重试（{n}/2）")}));
                    thread::sleep(Duration::from_secs(n));
                }
                Err(e) => return Err(e.into()),
            }
        }
        bail!("连接超时")
    }
    fn fetch(&self, url: &str, limit: u64) -> Result<Vec<u8>> {
        let mut b = vec![];
        self.request(url, if self.mode == "windows" { 15 } else { 30 })?
            .into_reader()
            .take(limit + 1)
            .read_to_end(&mut b)?;
        ensure!(b.len() as u64 <= limit, "更新信息过大");
        Ok(b)
    }
    fn refresh(&self) -> Result<()> {
        self.refresh_with(|| Ok(serde_json::from_slice(&self.fetch(API, 2 * 1024 * 1024)?)?))
    }
    fn refresh_with(&self, fetch: impl FnOnce() -> Result<Value>) -> Result<()> {
        let cached = self.verify().is_ok();
        if !cached {
            self.clear()?
        }
        let latest = match fetch().and_then(|v| latest(&v, &self.mode)) {
            Err(e) if cached => {
                self.state.lock().unwrap().started = false;
                self.change(json!({"status":"ready","cached":true,"progress":100,"lastError":e.to_string(),"message":"暂时无法检查更新，已缓存的版本可安装"}));
                return Ok(());
            }
            r => r?,
        };
        self.check_open()?;
        let c = latest.unwrap_or_default();
        self.change(json!({"latest":c["version"],"latestBuild":c["build"],"lastError":""}));
        if !self.newer(&c) {
            self.clear()?;
            self.state.lock().unwrap().candidate = Value::Null;
            self.change(json!({"status":"current","updateAvailable":false,"message":if c.is_null(){"暂无已发布的兼容更新"}else{"已是最新版本"}}));
        } else {
            let same = self.state.lock().unwrap().candidate == c;
            if !same {
                self.clear()?
            }
            self.state.lock().unwrap().candidate = c;
            self.change(json!({"updateAvailable":true}));
            if self.mode == "source" {
                self.change(json!({"status":"available","message":"发现新版本，请在桌面版中更新"}))
            } else if cached && same {
                self.ready()
            } else {
                self.transfer()?
            }
        }
        Ok(())
    }
    fn ready(&self) {
        self.change(json!({"status":"ready","cached":true,"progress":100,"lastError":"","message":"新版本已缓存，等待确认更新"}))
    }
    fn transfer(&self) -> Result<()> {
        let c = self.state.lock().unwrap().candidate.clone();
        let version = field(&c, "version")?;
        let name = field(&c, "name")?;
        let build = c["build"].as_u64().unwrap_or(1);
        let suffix = if build > 1 {
            format!("?build={build}")
        } else {
            String::new()
        };
        let url = |file: &str| {
            format!(
                "https://github.com/Flo-Ari/Prombee/releases/download/v{version}/{file}{suffix}"
            )
        };
        self.change(json!({"status":"downloading","cached":false,"progress":0,"message":"正在后台缓存新版本"}));
        let manifest = String::from_utf8(self.fetch(&url(field(&c, "manifest")?), 65536)?)?;
        self.cache_package(&manifest, || self.request(&url(name), 600))
    }
    fn cache_package(
        &self,
        manifest: &str,
        request: impl FnOnce() -> Result<ureq::Response>,
    ) -> Result<()> {
        let c = self.state.lock().unwrap().candidate.clone();
        let name = field(&c, "name")?;
        let pattern = Regex::new(r"^([a-fA-F0-9]{64})\s+\*?([^/\\]+)$")?;
        let expected = manifest
            .lines()
            .filter_map(|s| pattern.captures(s))
            .find(|m| &m[2] == name)
            .context("安装包缺少校验信息")?[1]
            .to_lowercase();
        fs::create_dir_all(&self.cache)?;
        let mut temp = NamedTempFile::new_in(&self.cache)?;
        let digest = download(request()?, temp.as_file_mut(), MAX, |size, total| {
            self.check_open()?;
            if let Some(percent) = (size * 100).checked_div(total) {
                self.change(json!({"progress":percent.min(99)}))
            }
            Ok(())
        })?;
        ensure!(digest == expected, "安装包校验失败，未执行更新");
        self.check_open()?;
        temp.persist(self.cache.join(name))?;
        save(
            &self.cache.join("cached-update.json"),
            &json!({"mode":self.mode,"candidate":c,"digest":digest}),
        )?;
        self.state.lock().unwrap().digest = digest;
        self.ready();
        Ok(())
    }
    fn install(&self) -> Result<()> {
        let path = dunce::canonicalize(self.verify()?)?;
        self.check_open()?;
        match self.mode.as_str() {
            "macos-arm64" | "macos-x86_64" => {
                ensure!(
                    Command::new("/usr/bin/open").arg(path).status()?.success(),
                    "无法打开安装包"
                );
                self.change(json!({"status":"installer","message":"已打开安装包，请退出提示蜂后将新版拖入 Applications 覆盖安装；词集保留"}));
            }
            "deb" | "rpm" => {
                let manager = if self.mode == "rpm" {
                    "/usr/bin/dnf"
                } else {
                    "/usr/bin/apt-get"
                };
                ensure!(
                    Path::new(manager).is_file() && Path::new("/usr/bin/pkexec").is_file(),
                    "系统缺少图形安装授权组件"
                );
                let mut cmd = Command::new("/usr/bin/pkexec");
                cmd.args(["--disable-internal-agent", manager, "-y", "install"]);
                if self.mode == "rpm" {
                    cmd.arg("--setopt=skip_if_unavailable=True");
                }
                self.change(json!({"message":"请在系统授权窗口中确认安装"}));
                let mut child = cmd.arg(path).spawn()?;
                let Some(status) = child.wait_timeout(Duration::from_secs(900))? else {
                    let _ = child.kill();
                    let _ = child.wait();
                    bail!("安装超时")
                };
                ensure!(
                    !matches!(status.code(), Some(126 | 127)),
                    "安装授权已取消或未通过，可重试"
                );
                ensure!(status.success(), "安装失败 {status}");
                self.change(json!({"status":"installed","message":"安装完成，正在重启","updateAvailable":false}));
            }
            "windows" => self.restart()?,
            _ => bail!("请在已安装的桌面版中更新"),
        }
        Ok(())
    }
    fn restart(&self) -> Result<()> {
        let windows = self.mode == "windows";
        let helper = self
            .cache
            .join(if windows { "restart.ps1" } else { "restart.sh" });
        let mut temp = NamedTempFile::new_in(&self.cache)?;
        temp.write_all(if windows {
            include_bytes!("restart.ps1")
        } else {
            include_bytes!("restart.sh")
        })?;
        temp.persist(&helper)?;
        let mut cmd = if windows {
            let mut c = Command::new("powershell.exe");
            c.args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ]);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                c.creation_flags(0x08000000);
            }
            c
        } else {
            let mut c = Command::new("/bin/sh");
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                c.process_group(0);
            }
            c
        };
        let target = if windows {
            std::env::current_exe()?
        } else {
            PathBuf::from("/usr/bin/prombee")
        };
        let stage = if windows {
            dunce::canonicalize(self.verify()?)?
        } else {
            PathBuf::new()
        };
        let log = File::options()
            .create(true)
            .append(true)
            .open(self.cache.join("restart.log"))?;
        cmd.arg(helper)
            .arg(std::process::id().to_string())
            .arg(target)
            .arg(stage)
            .arg(dunce::canonicalize(self.cache.parent().unwrap())?)
            .env_remove("WEBKIT_EXEC_PATH")
            .env_remove("LD_LIBRARY_PATH")
            .stdout(log.try_clone()?)
            .stderr(log)
            .spawn()?;
        self.change(json!({"status":"restart","message":"正在保存并重启","updateAvailable":false}));
        Ok(())
    }
}

#[cfg(test)]
mod tests;
