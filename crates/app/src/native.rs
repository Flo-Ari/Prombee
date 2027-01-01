use super::{Editor, Store, run};
use anyhow::Result;
use prombee_storage::Library;
use serde_json::Value;
use std::path::{Path, PathBuf};

pub struct NativeStore {
    data: PathBuf,
    library: Library,
}

impl NativeStore {
    pub fn open(data: PathBuf) -> Result<Self> {
        let library = Library::open(&data)?;
        library.install_presets()?;
        Ok(Self { data, library })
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
    fn attach(&self, path: &Path) -> Result<Value> {
        prombee_services::attach(&self.data, path)
    }
    fn recover(&self, state: &Value) -> Result<()> {
        self.library.recovery(state)?;
        Ok(())
    }
}

#[cfg(not(target_os = "android"))]
pub fn desktop<E: Editor + 'static>() -> Result<()> {
    let mut store = NativeStore::open(prombee_storage::data_dir()?)?;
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
