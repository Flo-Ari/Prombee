use super::*;
use std::collections::BTreeSet;
pub const COMMON_FILE: &str = "提示峰常用词集.txt";

pub(super) struct Shared {
    path: PathBuf,
    _guard: fs::File,
    package: Value,
    fingerprint: Option<String>,
}
impl Shared {
    pub fn open(data: &Path) -> Result<Self> {
        let path = data.join(COMMON_FILE);
        let guard = lock(&path.with_extension("lock"))?;
        let (package, fingerprint) = if path.try_exists()? {
            let bytes = bounded(&path)?;
            let p = decode_workspace(std::str::from_utf8(&bytes)?)?;
            let mut state = p["state"].clone();
            state["dark"] = json!(false);
            state["font"] = json!("");
            state["size"] = json!(14);
            ensure!(
                state.get("common").is_some() && valid(&state),
                "常用词集格式无效，原文件未修改"
            );
            (p, Some(hash(&bytes)))
        } else {
            (
                json!({"revision":0,"state":{"documents":[],"current":null,"common":{"id":"common","name":"常用","nodes":[]},"migratedSets":[]}}),
                None,
            )
        };
        Ok(Self {
            path,
            _guard: guard,
            package,
            fingerprint,
        })
    }
    pub fn common(&self) -> &Value {
        &self.package["state"]["common"]
    }
    pub fn revision(&self) -> u64 {
        self.package["revision"].as_u64().unwrap()
    }
    pub fn fingerprint(&self) -> Option<&str> {
        self.fingerprint.as_deref()
    }
    fn commit(&mut self) -> Result<()> {
        let rev = self.revision().checked_add(1).context("版本号溢出")?;
        let text = encoded(&self.package["state"], rev, None)?;
        let temp = stage(&self.path, text.as_bytes())?;
        if let Some(old) = &self.fingerprint {
            verify(&self.path, old)?;
            temp.persist(&self.path)?;
        } else {
            temp.persist_noclobber(&self.path)?;
        }
        self.fingerprint = Some(hash(text.as_bytes()));
        self.package["revision"] = json!(rev);
        Ok(())
    }
    pub fn save(&mut self, mut common: Value, rev: u64, fp: Option<&str>) -> Result<()> {
        codec::clean(&mut common)?;
        if self.common() == &common {
            return Ok(());
        }
        ensure!(
            rev == self.revision() && fp.is_none_or(|f| Some(f) == self.fingerprint()),
            ConflictError
        );
        self.package["state"]["common"] = common;
        self.commit()
    }
    pub fn migrate(&mut self, entries: impl Iterator<Item = (String, Value)>) -> Result<()> {
        let state = &mut self.package["state"];
        let mut seen = strings(state, "migratedSets")?;
        let mut signatures = strings(state, "migratedContent")?;
        let mut changed = self.fingerprint.is_none();
        for (identifier, legacy) in entries {
            if !seen.insert(identifier) {
                continue;
            }
            changed = true;
            if legacy.is_null() {
                continue;
            }
            let common = &mut state["common"];
            if *common == legacy {
                continue;
            }
            common["defaultsVersion"] = json!(
                common["defaultsVersion"]
                    .as_u64()
                    .unwrap_or_default()
                    .max(legacy["defaultsVersion"].as_u64().unwrap_or_default())
            );
            if common.get("attachments").is_none() {
                common["attachments"] = json!([])
            }
            let attachments = common["attachments"]
                .as_array_mut()
                .context("附件列表无效")?;
            for a in legacy["attachments"].as_array().into_iter().flatten() {
                if a["temporary"] != true && !attachments.iter().any(|b| b["id"] == a["id"]) {
                    attachments.push(a.clone())
                }
            }
            let mut nodes = legacy["nodes"].as_array().context("常用词集无效")?.clone();
            if !nodes.iter().any(|n| {
                !text_of(n["html"].as_str().unwrap_or_default())
                    .trim()
                    .is_empty()
            }) {
                continue;
            }
            for n in &mut nodes {
                if n["kind"] == "item" && n.get("listType").is_none() {
                    n["listType"] = legacy
                        .get("defaultListType")
                        .cloned()
                        .unwrap_or(json!("unordered"))
                }
            }
            let mut signature = Value::Array(nodes.clone());
            for n in signature.as_array_mut().unwrap() {
                n.as_object_mut().unwrap().shift_remove("id");
            }
            signature.sort_all_objects();
            if !signatures.insert(hash(codec::dumps(&signature).as_bytes())) {
                continue;
            }
            for n in &mut nodes {
                n["id"] = json!(id())
            }
            common["nodes"].as_array_mut().unwrap().extend(nodes);
        }
        if changed {
            state["migratedSets"] = json!(seen);
            state["migratedContent"] = json!(signatures);
            self.commit()?
        }
        Ok(())
    }
}
fn strings(state: &Value, key: &str) -> Result<BTreeSet<String>> {
    match state.get(key) {
        Some(v) => Ok(serde_json::from_value(v.clone())?),
        None => Ok(BTreeSet::new()),
    }
}
