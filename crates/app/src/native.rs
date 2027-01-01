use super::{Editor, Store, run};
use anyhow::Result;
use anyhow::{Context, bail};
use prombee_services::{
    Attachments, feedback, preferences,
    speech::Speech,
    updater::{self, Updater},
};
use prombee_storage::Library;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

pub struct NativeStore {
    data: PathBuf,
    library: Library,
    files: Attachments,
    speech: Speech,
    updater: Updater,
    feedback: Option<std::sync::mpsc::Receiver<Result<Value>>>,
}

impl NativeStore {
    pub fn open(data: PathBuf) -> Result<Self> {
        let library = Library::open(&data)?;
        library.install_presets()?;
        let files = Attachments::new(&data)?;
        let speech = Speech::new(&data);
        let mode = if cfg!(debug_assertions) {
            "source"
        } else if cfg!(target_os = "android") {
            "android"
        } else {
            updater::platform_mode()
        };
        let updater = Updater::new(&data, mode, 1);
        Ok(Self {
            data,
            library,
            files,
            speech,
            updater,
            feedback: None,
        })
    }
}

impl Store for NativeStore {
    fn load(&mut self) -> Result<Value> {
        self.library.load()
    }
    fn save(&mut self, state: &Value) -> Result<()> {
        self.library.save(state)
    }
    fn save_as(&mut self, path: &Path, state: &Value) -> Result<()> {
        self.library.save_as(path, state)
    }
    fn new_set(&mut self) -> Result<()> {
        self.library.new_set()
    }
    fn open_file(&mut self, path: &Path) -> Result<()> {
        self.library.open_file(path)
    }
    fn attach(&mut self, path: &Path, scope: &[String]) -> Result<Value> {
        self.files.import(path, scope)
    }
    fn request(&mut self, resource: &str, p: &Value) -> Result<Value> {
        let action = p["action"].as_str();
        match resource {
            "library" if action.is_some() => self.library.action(p),
            "library" => self.library.snapshot(),
            "speech" if action == Some("toggle") => {
                let listening = self.speech.status()["state"] == "listening";
                self.speech
                    .action(&json!({"action":if listening {"stop"} else {"start"}}))
            }
            "speech" if action.is_some() => self.speech.action(p),
            "speech" => Ok(self.speech.status()),
            "update" => match action {
                Some(a) => self.updater.action(a),
                None => Ok(self.updater.snapshot()),
            },
            "display" | "shortcuts" | "floating" | "other" => {
                if p.is_null() {
                    preferences::load(&self.data, resource)
                } else {
                    preferences::write(&self.data, resource, p)
                }
            }
            "attachments" => self.files.action(p),
            "feedback" if action == Some("send") => {
                anyhow::ensure!(
                    self.feedback.is_none() && p["confirmed"] == true,
                    "请确认反馈且勿重复提交"
                );
                let data = self.data.clone();
                let body = json!({"action":"send","id":p["id"],"body":p["body"]});
                let (tx, rx) = std::sync::mpsc::channel();
                self.feedback = Some(rx);
                std::thread::spawn(move || {
                    let _ = tx.send(feedback::action(&data, &body));
                });
                Ok(json!({"status":"sending"}))
            }
            "feedback" if action == Some("edit-legacy") => feedback::action(&self.data, p),
            "feedback" => {
                if let Some(rx) = &self.feedback {
                    match rx.try_recv() {
                        Ok(result) => {
                            self.feedback = None;
                            result
                        }
                        Err(std::sync::mpsc::TryRecvError::Empty) => {
                            Ok(json!({"status":"sending"}))
                        }
                        Err(_) => {
                            self.feedback = None;
                            bail!("提交反馈中断")
                        }
                    }
                } else {
                    Ok(feedback::target(&self.data))
                }
            }
            "skills" => {
                let r = self.library.snapshot()?;
                let active = r["sets"]
                    .as_array()
                    .context("词集无效")?
                    .iter()
                    .find(|s| s["id"] == r["active"]);
                let project = active
                    .and_then(|s| s["path"].as_str())
                    .and_then(|p| Path::new(p).parent());
                prombee_services::skills::list(&self.data, project)
            }
            _ => bail!("未识别的服务 {resource}"),
        }
    }
    fn recover(&self, state: &Value) -> Result<()> {
        self.library.recovery(state)?;
        Ok(())
    }
}

#[cfg(not(target_os = "android"))]
pub fn desktop<E: Editor + 'static>() -> Result<()> {
    if std::env::args_os()
        .skip(1)
        .eq([std::ffi::OsString::from("--uninstall-data")])
    {
        return prombee_lifecycle::uninstall_data();
    }
    let _instance = prombee_lifecycle::acquire()?;
    let mut store = NativeStore::open(prombee_lifecycle::data_dir()?)?;
    if let Some(path) = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .filter(|p| p.is_file())
    {
        store.open_file(&path)?;
    }
    run::<_, E>(store, Default::default(), false).map_err(|e| anyhow::anyhow!("{e}"))
}

#[cfg(target_os = "android")]
pub fn android<E: Editor + 'static>(app: android_activity::AndroidApp) -> Result<()> {
    let data = app
        .internal_data_path()
        .ok_or_else(|| anyhow::anyhow!("无法读取应用私有目录"))?
        .join("data");
    let store = NativeStore::open(data)?;
    let options = eframe::NativeOptions {
        android_app: Some(app),
        ..Default::default()
    };
    run::<_, E>(store, options, true).map_err(|e| anyhow::anyhow!("{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::Session;
    #[test]
    fn restart_keeps_edits_and_attachments() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data = root.path().join("data");
        let original = root.path().join("附件.txt");
        std::fs::write(&original, "附件内容")?;
        let mut session = Session::new(NativeStore::open(data.clone())?)?;
        session.state["documents"][0]["nodes"][1]["html"] = Value::from("重启测试");
        session.attach(&original)?;
        session.flush()?;
        drop(session);
        let restored = NativeStore::open(data)?.load()?;
        assert_eq!(restored["documents"][0]["nodes"][1]["html"], "重启测试");
        assert_eq!(
            restored["documents"][0]["attachments"][0]["name"],
            "附件.txt"
        );
        Ok(())
    }
}
