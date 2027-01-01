//! Prombee TXT 1 persistence and v2 library registry.
mod codec;
mod common;
mod files;
mod registry;
use anyhow::{Context, Result, bail, ensure};
pub use codec::*;
pub use common::COMMON_FILE;
use common::Shared;
pub use files::*;
use registry::{entries, entry_path, find};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Debug)]
pub struct ConflictError;
impl std::fmt::Display for ConflictError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("磁盘上的词集版本已变化，当前编辑已保留，可另存为新文件")
    }
}
impl std::error::Error for ConflictError {}
fn id() -> String {
    Uuid::new_v4().to_string()
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn encoded(state: &Value, revision: u64, write_id: Option<&str>) -> Result<String> {
    let text = encode_workspace(state, revision, write_id)?;
    ensure!(text.len() <= MAX_SIZE, "词集超过 20 MB，请减少内容后重试");
    Ok(text)
}
fn validate(s: &Value) -> Result<()> {
    ensure!(valid(s), "词集内容格式无效，未修改文件");
    Ok(())
}

pub struct Library {
    data: PathBuf,
    temporary: PathBuf,
    base: Option<Value>,
    session: HashMap<(String, String), Vec<Value>>,
}
impl Library {
    pub fn open(data: &Path) -> Result<Self> {
        Self::open_with_temporary(data, data)
    }
    pub fn open_with_temporary(data: &Path, temporary: &Path) -> Result<Self> {
        fs::create_dir_all(data)?;
        fs::create_dir_all(temporary)?;
        let lib = Self {
            data: dunce::canonicalize(data)?,
            temporary: dunce::canonicalize(temporary)?,
            base: None,
            session: HashMap::new(),
        };
        let _guard = lib.transaction()?;
        let registry = lib.initialize()?;
        let mut shared = Shared::open(&lib.data)?;
        shared.migrate(entries(&registry)?.iter().filter_map(|e| {
            let p = read_workspace(entry_path(e).ok()?).ok()?;
            Some((e["id"].as_str()?.to_owned(), p["state"]["common"].clone()))
        }))?;
        Ok(lib)
    }
    /// Apply the 1.0.7 first-run presets without rewriting the active document.
    /// Version 4 and newer already have a deliberate selection, even if empty.
    pub fn install_presets(&self) -> Result<()> {
        let mut shared = Shared::open(&self.data)?;
        let mut common = shared.common().clone();
        let version = common["defaultsVersion"].as_u64().unwrap_or_default();
        if version >= 4 {
            return Ok(());
        }
        let nodes = common["nodes"].as_array_mut().context("收藏条目无效")?;
        if version == 0
            && nodes.iter().all(|node| {
                text_of(node["html"].as_str().unwrap_or_default())
                    .trim()
                    .is_empty()
            })
        {
            let mut preset = decode_workspace(include_str!("../resources/presets.txt"))?;
            nodes.clear();
            let items = preset["state"]["common"]["nodes"]
                .as_array_mut()
                .context("默认收藏无效")?;
            for mut node in items.drain(..) {
                node["id"] = json!(id());
                nodes.push(node);
            }
            if common["defaultListType"].is_null() {
                common["defaultListType"] = json!("unordered");
            }
        }
        common["defaultsVersion"] = json!(5);
        shared.save(common, shared.revision(), None)
    }
    fn transaction(&self) -> Result<fs::File> {
        lock(&self.data.join(".workspace.lock"))
    }
    pub fn load(&mut self) -> Result<Value> {
        self.base = None;
        let mut package = self.load_package(None)?;
        self.base = Some(base(&package));
        Ok(package["state"].take())
    }
    pub fn load_package(&self, set_id: Option<&str>) -> Result<Value> {
        let _guard = self.transaction()?;
        let registry = self.registry()?;
        let entry = &entries(&registry)?[find(&registry, set_id)?];
        let identifier = entry["id"].as_str().context("词集编号无效")?;
        let mut package = read_workspace(entry_path(entry)?)?;
        let mut shared = Shared::open(&self.data)?;
        shared.migrate(std::iter::once((
            identifier.to_owned(),
            package["state"]["common"].clone(),
        )))?;
        package["state"]["common"] = shared.common().clone();
        self.restore_session(identifier, &mut package["state"])?;
        package["commonRevision"] = json!(shared.revision());
        package["commonFingerprint"] = json!(shared.fingerprint());
        package["set"] = entry.clone();
        Ok(package)
    }
    pub fn save(&mut self, state: &Value) -> Result<()> {
        let mut payload = self.base.clone().context("请先加载词集")?;
        payload["state"] = state.clone();
        payload["writeId"] = json!(id());
        let result = self.save_package(&payload)?;
        self.base = Some(base(&result));
        Ok(())
    }
    pub fn save_package(&mut self, payload: &Value) -> Result<Value> {
        let state = &payload["state"];
        validate(state)?;
        let write_id = payload["writeId"].as_str();
        ensure!(
            payload["writeId"].is_null() || write_id.is_some_and(|s| s.chars().count() <= 80),
            "保存请求编号无效"
        );
        let _guard = self.transaction()?;
        let registry = self.registry()?;
        let entry = &entries(&registry)?[find(&registry, payload["setId"].as_str())?];
        let identifier = entry["id"].as_str().context("词集编号无效")?;
        let path = entry_path(entry)?;
        let _file = lock(&lock_key(&self.data, path)?)?;
        let old = read_workspace(path)?;
        let rev = old["revision"].as_u64().unwrap();
        let fp = old["fingerprint"].as_str().unwrap();
        let mut local = state.clone();
        let common = local.as_object_mut().unwrap().shift_remove("common");
        let receipts: HashMap<_, _> = old["state"]["documents"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|d| d["copied"] == true)
            .map(|d| (d["id"].as_str().unwrap(), d))
            .collect();
        for doc in local["documents"].as_array_mut().unwrap() {
            if let Some(receipt) = receipts.get(doc["id"].as_str().unwrap()) {
                doc["copied"] = json!(true);
                if doc["copiedAt"].is_null() || doc["copiedAt"] == "" || doc["copiedAt"] == 0 {
                    doc["copiedAt"] = receipt["copiedAt"].clone()
                }
            }
        }
        let retry = write_id.is_some_and(|s| !s.is_empty())
            && old["writeId"] == payload["writeId"]
            && hash(encoded(&local, rev, write_id)?.as_bytes()) == fp;
        let mut shared = Shared::open(&self.data)?;
        let save_common = || -> Result<()> {
            if let Some(c) = common {
                shared.save(
                    c,
                    payload["commonRevision"].as_u64().unwrap_or(u64::MAX),
                    payload["commonFingerprint"].as_str(),
                )?
            }
            Ok(())
        };
        let (revision, fingerprint) = if retry {
            save_common()?;
            (rev, fp.to_owned())
        } else {
            ensure!(
                payload["baseRevision"] == rev
                    && payload["baseFingerprint"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .is_none_or(|s| s == fp),
                ConflictError
            );
            let revision = rev.checked_add(1).context("版本号溢出")?;
            let text = encoded(&local, revision, write_id)?;
            let temp = stage(path, text.as_bytes())?;
            verify(path, fp)?;
            save_common()?;
            verify(path, fp)?;
            temp.persist(path)?;
            (revision, hash(text.as_bytes()))
        };
        self.remember_session(identifier, state);
        Ok(
            json!({"set":entry,"revision":revision,"fingerprint":fingerprint,"commonRevision":shared.revision(),"commonFingerprint":shared.fingerprint()}),
        )
    }

    fn remember_session(&mut self, set: &str, s: &Value) {
        self.session.retain(|(k, _), _| k != set);
        for d in s["documents"]
            .as_array()
            .unwrap()
            .iter()
            .chain(s.get("template"))
            .chain(s.get("common"))
        {
            let scope = if s.get("common").is_some_and(|c| std::ptr::eq(c, d)) {
                ""
            } else {
                set
            };
            let items = d["attachments"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|a| a["temporary"] == true)
                .cloned()
                .collect();
            self.session.insert(
                (scope.to_owned(), d["id"].as_str().unwrap().to_owned()),
                items,
            );
        }
    }
    fn restore_session(&self, set: &str, s: &mut Value) -> Result<()> {
        let restore = |scope: &str, d: &mut Value| -> Result<()> {
            codec::clean(d)?;
            if let Some(items) = self
                .session
                .get(&(scope.to_owned(), d["id"].as_str().unwrap().to_owned()))
                && !items.is_empty()
            {
                if d.get("attachments").is_none() {
                    d["attachments"] = json!([])
                }
                d["attachments"]
                    .as_array_mut()
                    .unwrap()
                    .extend_from_slice(items);
            }
            Ok(())
        };
        for d in s["documents"].as_array_mut().unwrap() {
            restore(set, d)?
        }
        if let Some(d) = s.get_mut("template") {
            restore(set, d)?
        }
        restore("", &mut s["common"])
    }
    pub fn recovery(&self, state: &Value) -> Result<PathBuf> {
        validate(state)?;
        let text = encoded(state, 0, None)?;
        let dir = self.data.join("recovery");
        fs::create_dir_all(&dir)?;
        let path = dir.join(format!("恢复草稿-{}.txt", id()));
        create(&path, text.as_bytes())?;
        Ok(path)
    }
    pub fn backup(&self) -> Result<PathBuf> {
        let package = self.load_package(self.base.as_ref().and_then(|v| v["setId"].as_str()))?;
        self.recovery(&package["state"])
    }
    pub fn restore(&mut self, backup: &Path, target: &Path) -> Result<()> {
        let package = read_workspace(backup)?;
        self.action(&json!({
            "action":"recoverSet", "path":path_str(target)?, "state":package["state"]
        }))?;
        Ok(())
    }
    pub fn open_file(&mut self, path: &Path) -> Result<()> {
        self.action(&json!({"action":"openSet","path":path_str(path)?}))?;
        Ok(())
    }
    pub fn new_set(&mut self) -> Result<()> {
        self.action(&json!({"action":"createTemporarySet"}))?;
        Ok(())
    }
    pub fn save_as(&mut self, path: &Path, state: &Value) -> Result<()> {
        self.action(&json!({
            "action":"recoverSet", "path":path_str(path)?, "state":state,
            "id":self.base.as_ref().map(|v|&v["setId"]),
            "commonFingerprint":self.base.as_ref().map(|v|&v["commonFingerprint"])
        }))?;
        Ok(())
    }
}
fn base(p: &Value) -> Value {
    json!({"setId":p["set"]["id"],"baseRevision":p["revision"],"baseFingerprint":p["fingerprint"],"commonRevision":p["commonRevision"],"commonFingerprint":p["commonFingerprint"]})
}
