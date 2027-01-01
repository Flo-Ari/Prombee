use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::{
    path::Path,
    time::{Duration, Instant},
};

pub trait Store {
    fn load(&mut self) -> Result<Value>;
    fn save(&mut self, state: &Value) -> Result<()>;
    fn save_as(&mut self, path: &Path, state: &Value) -> Result<()>;
    fn open_file(&mut self, path: &Path) -> Result<()>;
    fn new_set(&mut self) -> Result<()>;
    fn attach(&mut self, path: &Path, scope: &[String]) -> Result<Value>;
    fn request(&mut self, resource: &str, _payload: &Value) -> Result<Value> {
        anyhow::bail!("未识别的服务 {resource}")
    }
    fn recover(&self, state: &Value) -> Result<()>;
}

pub struct Session<S> {
    store: S,
    pub state: Value,
    saved: Value,
    deadline: Option<Instant>,
    // When a switch commits but loading fails, never save the old state over the new file.
    pub load_failed: bool,
}

impl<S: Store> Session<S> {
    pub fn new(mut store: S) -> Result<Self> {
        let state = store.load()?;
        Ok(Self {
            store,
            saved: state.clone(),
            state,
            deadline: None,
            load_failed: false,
        })
    }

    pub fn request(&mut self, resource: &str, payload: &Value) -> Result<Value> {
        let changes_set = resource == "library" && payload.get("action").is_some();
        let installing = resource == "update"
            && matches!(payload["action"].as_str(), Some("install" | "restart"));
        if installing || (resource == "feedback" && payload["action"] == "send") {
            anyhow::ensure!(payload["confirmed"] == true, "请先确认操作");
        }
        if changes_set || installing {
            self.flush()?;
        }
        let result = self.store.request(resource, payload)?;
        if changes_set {
            self.reload()?;
        }
        Ok(result)
    }

    pub fn recover(&self) -> Result<()> {
        self.store.recover(&self.state)
    }

    pub fn edited(&mut self, now: Instant) {
        self.deadline = Some(now + Duration::from_millis(450));
    }

    pub fn pending(&self, now: Instant) -> Option<Duration> {
        self.deadline.map(|t| t.saturating_duration_since(now))
    }

    pub fn flush(&mut self) -> Result<()> {
        self.deadline = None;
        anyhow::ensure!(!self.load_failed, "词集读取失败，请重新打开");
        if self.state != self.saved {
            self.store.save(&self.state)?;
            self.saved.clone_from(&self.state);
        }
        Ok(())
    }

    pub fn switch(&mut self, path: Option<&Path>) -> Result<()> {
        if !self.load_failed {
            self.flush()?;
        }
        if let Some(file) = path {
            self.store.open_file(file)?;
        } else {
            self.store.new_set()?;
        }
        self.reload()
    }

    fn reload(&mut self) -> Result<()> {
        self.load_failed = true;
        self.state = self.store.load()?;
        self.saved.clone_from(&self.state);
        self.load_failed = false;
        self.deadline = None;
        Ok(())
    }

    pub fn save_as(&mut self, path: &Path) -> Result<()> {
        self.store.save_as(path, &self.state)?;
        self.reload()
    }

    pub fn attach(&mut self, path: &Path) -> Result<()> {
        let current = self.state["current"]
            .as_str()
            .context("请先选择轮次")?
            .to_owned();
        let doc = self.state["documents"]
            .as_array_mut()
            .context("词集格式无效")?
            .iter_mut()
            .find(|doc| doc["id"] == current)
            .context("找不到当前轮次")?;
        if doc["attachments"].is_null() {
            doc["attachments"] = json!([]);
        }
        let files = doc["attachments"].as_array_mut().context("附件列表无效")?;
        let scope = files
            .iter()
            .filter_map(|item| item["id"].as_str().map(str::to_owned))
            .collect::<Vec<_>>();
        files.push(self.store.attach(path, &scope)?);
        self.edited(Instant::now());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(Default)]
    struct Memory {
        writes: usize,
        switches: usize,
        conflict: bool,
        corrupt: bool,
    }
    impl Store for Memory {
        fn load(&mut self) -> Result<Value> {
            anyhow::ensure!(!self.corrupt, "invalid file");
            Ok(json!({"current":"first","documents":[{"id":"first"},{"id":"second"}]}))
        }
        fn save(&mut self, _: &Value) -> Result<()> {
            anyhow::ensure!(!self.conflict, "conflict");
            self.writes += 1;
            Ok(())
        }
        fn save_as(&mut self, _: &Path, _: &Value) -> Result<()> {
            Ok(())
        }
        fn open_file(&mut self, _: &Path) -> Result<()> {
            self.new_set()
        }
        fn new_set(&mut self) -> Result<()> {
            self.switches += 1;
            Ok(())
        }
        fn recover(&self, _: &Value) -> Result<()> {
            Ok(())
        }
        fn attach(&mut self, _: &Path, _: &[String]) -> Result<Value> {
            Ok(json!({"id":"file"}))
        }
    }
    #[test]
    fn debounce_and_flush_once() {
        let mut s = Session::new(Memory::default()).unwrap();
        let now = Instant::now();
        s.state["dark"] = json!(true);
        s.edited(now);
        s.edited(now + Duration::from_millis(200));
        assert_eq!(s.pending(now), Some(Duration::from_millis(650)));
        s.flush().unwrap();
        s.flush().unwrap();
        assert_eq!(s.store.writes, 1);
        assert!(s.pending(now).is_none());
    }
    #[test]
    fn conflict_blocks_switch_and_preserves_edits() {
        let mut s = Session::new(Memory::default()).unwrap();
        s.store.conflict = true;
        s.attach(Path::new("a")).unwrap();
        assert!(s.switch(None).is_err());
        assert_eq!(s.store.switches, 0);
        assert_eq!(s.state["documents"][0]["attachments"][0]["id"], "file");
        assert!(s.state["documents"][1].get("attachments").is_none());
    }
    #[test]
    fn failed_load_never_overwrites_destination() {
        let mut s = Session::new(Memory::default()).unwrap();
        s.store.corrupt = true;
        assert!(s.switch(None).is_err());
        s.state["x"] = json!(1);
        assert!(s.flush().is_err());
        assert_eq!(s.store.writes, 0);
    }
}
