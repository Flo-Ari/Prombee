use super::*;
use flate2::{Compression, write::GzEncoder};
use std::{
    collections::{HashMap, HashSet},
    io::Seek,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
};
use wait_timeout::ChildExt;

mod vosk;
pub use vosk::recognize;
const MODELS: [(&str, &str, &str); 4] = [
    (
        "zh",
        "vosk-model-small-cn-0.22",
        "3af8b0e7e0f835ae9d414ce5df580237a3cfb08d586c9fbbb0f7ff29ad5b14ba",
    ),
    (
        "en",
        "vosk-model-small-en-us-0.15",
        "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498",
    ),
    (
        "en-in",
        "vosk-model-small-en-in-0.4",
        "20663dcac4d5cb783a579c54d98339344a688e4ec6e1b4a4b059fd1235454cc7",
    ),
    (
        "ja",
        "vosk-model-small-ja-0.22",
        "efa092d280153a77615e9e0c7d7283e93e600de3d19d3bec686c57ef19d52eac",
    ),
];
const MAX_EXPANDED: u64 = 512 * 1024 * 1024;
const LANG: [&str; 3] = ["auto", "zh", "en"];
fn builtin(id: &str) -> Option<(&'static str, &'static str)> {
    MODELS.iter().find(|m| m.0 == id).map(|m| (m.1, m.2))
}
fn valid_model(id: &str) -> bool {
    matches!(id, "auto" | "custom") || builtin(id).is_some()
}
fn custom_id(s: &str) -> String {
    format!("custom-{:x}", Sha256::digest(s.as_bytes()))
}
fn model_url(s: &str) -> Result<url::Url> {
    let s = s.trim();
    let msg = "请输入有效的 HTTP 或 HTTPS 下载地址";
    let url = url::Url::parse(s).context(msg)?;
    ensure!(
        s.len() <= 4096
            && !s
                .chars()
                .any(|c| c.is_whitespace() || c.is_control() || c == '\\')
            && s.contains("://")
            && url.has_host()
            && matches!(url.scheme(), "http" | "https")
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
            && url.port() != Some(0),
        "{msg}"
    );
    Ok(url)
}
type Jobs = Arc<Mutex<HashMap<String, Value>>>;
enum Engine {
    #[cfg(windows)]
    Windows,
    Nerd(Child),
    IBus(String),
}
pub struct Speech {
    dir: PathBuf,
    cookie: PathBuf,
    jobs: Jobs,
    engine: Option<Engine>,
}
impl Speech {
    pub fn new(data: &Path) -> Self {
        Self {
            dir: data.join("speech-models"),
            cookie: data.join("speech-session.cookie"),
            jobs: Jobs::default(),
            engine: None,
        }
    }
    pub fn archive(&self, id: &str) -> Result<PathBuf> {
        let name = if let Some((name, _)) = builtin(id) {
            name
        } else {
            ensure!(
                id.strip_prefix("custom-").is_some_and(|s| s.len() == 64
                    && s.bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())),
                "未知语音模型"
            );
            id
        };
        Ok(self.dir.join(format!("{name}.tar.gz")))
    }
    fn settings(&self) -> (String, String) {
        let prefs = read(&self.dir.join("model.json")).unwrap_or_default();
        (
            prefs["model"]
                .as_str()
                .filter(|s| valid_model(s))
                .unwrap_or("auto")
                .into(),
            prefs["customUrl"].as_str().unwrap_or("").into(),
        )
    }
    pub fn status(&self) -> Value {
        let lang = read(&self.dir.join("language.json")).unwrap_or_default();
        let language = lang.as_str().filter(|s| LANG.contains(s)).unwrap_or("auto");
        let (model, url) = self.settings();
        let jobs = self.jobs.lock().unwrap();
        let state = |id: &str| {
            jobs.get(id).cloned().unwrap_or_else(||json!({"state":if self.archive(id).is_ok_and(|p|p.is_file()){"ready"}else{"missing"}}))
        };
        let mut models = json!({"custom":{"state":"missing"}});
        for (id, name, _) in MODELS {
            models[id] = state(id);
            models[id]["name"] = json!(name)
        }
        if !url.is_empty() {
            let id = custom_id(&url);
            models["custom"] = state(&id);
            models["custom"]["archiveId"] = json!(id);
            if let Ok(u) = model_url(&url)
                && let Some(name) = u.path().rsplit('/').next()
            {
                let decoded = percent_encoding::percent_decode_str(name).decode_utf8_lossy();
                let mut name = decoded.trim();
                if name.to_ascii_lowercase().ends_with(".zip") {
                    name = &name[..name.len() - 4]
                }
                if !name.is_empty() {
                    models["custom"]["name"] = json!(name)
                }
            }
        }
        json!({"state":if self.engine.is_some(){"listening"}else{"idle"},"text":"","message":"","language":language,"model":model,"customUrl":url,"models":models})
    }
    pub fn action(&mut self, p: &Value) -> Result<Value> {
        match field(p, "action")? {
            "selectLanguage" => {
                ensure!(LANG.contains(&field(p, "language")?), "未知语音语言");
                save(&self.dir.join("language.json"), &p["language"])?;
            }
            "selectModel" => {
                ensure!(valid_model(field(p, "model")?), "未知语音模型");
                save(
                    &self.dir.join("model.json"),
                    &json!({"model":p["model"],"customUrl":self.settings().1}),
                )?;
            }
            "downloadModel" => {
                let model = field(p, "model")?;
                let (id, url) = if model == "custom" {
                    let url = field(p, "url")?.trim();
                    model_url(url)?;
                    save(
                        &self.dir.join("model.json"),
                        &json!({"model":"custom","customUrl":url}),
                    )?;
                    (custom_id(url), Some(url.to_owned()))
                } else {
                    ensure!(builtin(model).is_some(), "未知语音模型");
                    (model.into(), None)
                };
                let path = self.archive(&id)?;
                let jobs = self.jobs.clone();
                let mut map = self.jobs.lock().unwrap();
                if !path.is_file() && map.get(&id).is_none_or(|v| v["state"] == "error") {
                    map.insert(
                        id.clone(),
                        json!({"state":"downloading","bytes":0,"total":0}),
                    );
                    thread::spawn(move || {
                        let change = |v: Value| {
                            jobs.lock().unwrap().insert(id.clone(), v);
                        };
                        match prepare(&id, &path, url.as_deref(), change) {
                            Ok(()) => {
                                jobs.lock().unwrap().remove(&id);
                            }
                            Err(e) => change(json!({"state":"error","error":e.to_string()})),
                        }
                    });
                }
            }
            "start" => {
                if self.engine.is_none() && self.start().is_err() {
                    return Ok(json!({"state":"error","text":"","message":"语音输入不可用"}));
                }
            }
            "stop" => self.stop(),
            _ => bail!("未知语音操作"),
        }
        Ok(self.status())
    }
    fn start(&mut self) -> Result<()> {
        fs::create_dir_all(&self.dir)?;
        #[cfg(windows)]
        {
            windows_voice();
            self.engine = Some(Engine::Windows);
        }
        #[cfg(not(windows))]
        {
            let result = Command::new("nerd-dictation")
                .args(["begin", "--cookie"])
                .arg(&self.cookie)
                .args(["--timeout", "90"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn();
            self.engine = Some(match result {
                Ok(mut child) => {
                    ensure!(
                        child.wait_timeout(Duration::from_millis(100))?.is_none(),
                        "语音输入不可用"
                    );
                    Engine::Nerd(child)
                }
                Err(_) => {
                    let engines = command("ibus", &["list-engine"])?;
                    let name = engines
                        .lines()
                        .find_map(|line| {
                            let (name, _) = line.trim().split_once(" - ")?;
                            ["voice", "speech", "dictation", "语音"]
                                .iter()
                                .any(|s| line.to_lowercase().contains(s))
                                .then_some(name)
                        })
                        .context("语音输入不可用")?;
                    let previous = command("ibus", &["engine"])?;
                    command("ibus", &["engine", name])?;
                    Engine::IBus(previous)
                }
            });
        }
        Ok(())
    }
    pub fn stop(&mut self) {
        match self.engine.take() {
            #[cfg(windows)]
            Some(Engine::Windows) => windows_voice(),
            Some(Engine::IBus(previous)) => {
                let _ = command("ibus", &["engine", &previous]);
            }
            Some(Engine::Nerd(mut child)) => {
                let _ = command(
                    "nerd-dictation",
                    &["end", "--cookie", &self.cookie.to_string_lossy()],
                );
                if !matches!(child.wait_timeout(Duration::from_secs(2)), Ok(Some(_))) {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
            None => (),
        }
    }
}
impl Drop for Speech {
    fn drop(&mut self) {
        self.stop()
    }
}
#[cfg(windows)]
fn windows_voice() {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::keybd_event;
    unsafe {
        for (key, flags) in [(0x5b, 0), (0x48, 0), (0x48, 2), (0x5b, 2)] {
            keybd_event(key, 0, flags, 0)
        }
    }
}
fn command(program: &str, args: &[&str]) -> Result<String> {
    let mut output = tempfile::tempfile()?;
    let mut child = Command::new(program)
        .args(args)
        .stdout(output.try_clone()?)
        .spawn()?;
    let Some(status) = child.wait_timeout(Duration::from_secs(8))? else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("语音命令超时")
    };
    ensure!(status.success(), "语音输入不可用");
    output.rewind()?;
    let mut text = String::new();
    output.take(1024 * 1024).read_to_string(&mut text)?;
    Ok(text.trim().into())
}
fn fetch(url: &str) -> Result<ureq::Response> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(240))
        .build();
    let mut url = model_url(url)?;
    for _ in 0..10 {
        let r = agent.get(url.as_str()).call()?;
        if !(300..400).contains(&r.status()) {
            return Ok(r);
        }
        let next = url.join(r.header("Location").context("模型重定向无效")?)?;
        url = model_url(next.as_str())?;
    }
    bail!("模型重定向过多")
}
fn prepare(id: &str, path: &Path, url: Option<&str>, change: impl Fn(Value)) -> Result<()> {
    let dir = path.parent().unwrap();
    fs::create_dir_all(dir)?;
    let mut source = tempfile::tempfile_in(dir)?;
    let mut output = NamedTempFile::new_in(dir)?;
    let mut get = |url: &str| -> Result<()> {
        source.set_len(0)?;
        source.rewind()?;
        let hash = download(
            fetch(url)?,
            &mut source,
            128 * 1024 * 1024,
            |bytes, total| {
                change(json!({"state":"downloading","bytes":bytes,"total":total}));
                Ok(())
            },
        )?;
        if let Some((_, expected)) = builtin(id) {
            ensure!(hash == expected, "语音模型校验失败")
        }
        Ok(())
    };
    if let Some(url) = url {
        get(url)?
    } else {
        let (name, _) = builtin(id).context("未知语音模型")?;
        if !matches!(id,"zh"|"en")||get(&format!("https://huggingface.co/rhasspy/vosk-models/resolve/main/{id}/{name}.zip?download=true")).is_err(){
            get(&format!("https://alphacephei.com/vosk/models/{name}.zip"))?
        }
    }
    change(json!({"state":"preparing"}));
    pack(source, output.as_file_mut(), builtin(id).map(|m| m.0))?;
    output.as_file().sync_all()?;
    output.persist(path)?;
    Ok(())
}
fn pack(source: impl Read + Seek, out: impl Write, name: Option<&str>) -> Result<()> {
    let mut zip = zip::ZipArchive::new(source).context("语音模型必须是有效的 ZIP 文件")?;
    ensure!(zip.len() <= 20000, "语音模型文件过多");
    let mut paths = HashSet::new();
    let mut total = 0u64;
    let mut roots = HashSet::new();
    for i in 0..zip.len() {
        let f = zip.by_index(i)?;
        if f.is_dir() {
            continue;
        }
        let path = f.name();
        ensure!(
            !f.is_symlink()
                && path.len() <= 4096
                && path
                    .split('/')
                    .all(|part| !matches!(part, "" | "." | "..")
                        && !part.contains(['\\', '\0', ':']))
                && paths.insert(path.to_owned()),
            "语音模型路径无效"
        );
        total = total.checked_add(f.size()).context("语音模型文件过大")?;
        ensure!(total <= MAX_EXPANDED, "语音模型文件过大");
        roots.insert(path.split('/').next().unwrap().to_owned());
    }
    let prefix = if let Some(s) = name {
        format!("{s}/")
    } else if roots.len() == 1 {
        format!("{}/", roots.into_iter().next().unwrap())
    } else {
        String::new()
    };
    let has = |s: &str| paths.contains(&format!("{prefix}{s}"));
    ensure!(
        has("am/final.mdl")
            && has("conf/model.conf")
            && (name.is_some()
                || has("graph/HCLG.fst")
                || has("graph/HCLr.fst") && has("graph/Gr.fst")),
        "语音模型内容不完整"
    );
    let mut tar = tar::Builder::new(GzEncoder::new(out, Compression::fast()));
    let mut dirs = HashSet::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i)?;
        if f.is_dir() {
            continue;
        }
        let path = format!(
            "model/{}",
            f.name().strip_prefix(&prefix).context("语音模型路径无效")?
        );
        for (n, _) in path.match_indices('/') {
            if dirs.insert(path[..n].to_string()) {
                let mut h = tar::Header::new_gnu();
                h.set_entry_type(tar::EntryType::Directory);
                h.set_mode(0o755);
                h.set_size(0);
                tar.append_data(&mut h, &path[..n], std::io::empty())?;
            }
        }
        let mut h = tar::Header::new_gnu();
        h.set_size(f.size());
        h.set_mode(0o644);
        let mut bounded = (&mut f).take(h.size()?);
        tar.append_data(&mut h, path, &mut bounded)?;
        ensure!(
            bounded.limit() == 0 && f.read(&mut [0])? == 0,
            "语音模型大小无效"
        );
    }
    tar.into_inner()?.finish()?;
    Ok(())
}

#[cfg(test)]
mod tests;
