use super::*;
use std::time::{SystemTime, UNIX_EPOCH};
const DEFAULT: &str = "ungrouped";
const JOURNAL: &str = ".rename-pending.json";
fn now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
}
fn default_group() -> Value {
    json!({"id":DEFAULT,"name":"未分组","pinned":false})
}
pub(super) fn entries(r: &Value) -> Result<&Vec<Value>> {
    r["sets"].as_array().context("词集注册表无效")
}
pub(super) fn entry_path(e: &Value) -> Result<&Path> {
    Ok(Path::new(e["path"].as_str().context("词集路径无效")?))
}
pub(super) fn find(r: &Value, key: Option<&str>) -> Result<usize> {
    let key = key
        .or(r["active"].as_str())
        .context("请选择或新建一个词集")?;
    entries(r)?
        .iter()
        .position(|e| e["id"] == key)
        .context("请选择或新建一个词集")
}
fn safe_name(s: &str) -> Result<&str> {
    let s = s.trim();
    ensure!(
        !s.is_empty()
            && !s.ends_with('.')
            && !s.contains(['/', '\\', '\0', '<', '>', ':', '"', '|', '?', '*']),
        "名称不能为空，也不能包含路径或特殊文件字符"
    );
    Ok(s)
}
fn filename(s: &str) -> Result<String> {
    let s = safe_name(s)?;
    let s = if s.to_ascii_lowercase().ends_with(".txt") {
        safe_name(&s[..s.len() - 4])?
    } else {
        s
    };
    Ok(format!("{s}.txt"))
}
fn request_path(v: &Value) -> Result<PathBuf> {
    let p = expand(Path::new(
        v.as_str()
            .filter(|s| !s.is_empty())
            .context("请选择保存位置")?,
    ));
    Ok(std::path::absolute(p)?)
}
fn stem(p: &Path) -> Result<&str> {
    p.file_stem().and_then(|x| x.to_str()).context("名称无效")
}
fn entry(path: &Path, group: &str) -> Result<Value> {
    let path = dunce::canonicalize(path)?;
    Ok(
        json!({"id":id(),"path":path_str(&path)?,"name":stem(&path)?,"groupId":group,"lastOpened":now()}),
    )
}
fn register(r: &mut Value, e: Value, activate: bool) {
    if activate {
        r["active"] = e["id"].clone()
    }
    r["sets"].as_array_mut().unwrap().push(e);
}
fn group<'a>(r: &Value, q: &'a Value) -> Result<&'a str> {
    let k = q["groupId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT);
    ensure!(
        r["groups"]
            .as_array()
            .context("分组无效")?
            .iter()
            .any(|g| g["id"] == k),
        "分组不存在"
    );
    Ok(k)
}
impl Library {
    fn write_registry(&self, r: &Value) -> Result<()> {
        atomic_write(
            &self.data.join("library.json"),
            &serde_json::to_vec_pretty(r)?,
        )
    }
    pub(super) fn registry(&self) -> Result<Value> {
        let mut r: Value = serde_json::from_slice(&fs::read(self.data.join("library.json"))?)?;
        for e in entries(&r)? {
            ensure!(
                e["id"].is_string() && e["path"].is_string(),
                "词集注册表无效"
            )
        }
        if r["version"] == 2 {
            ensure!(
                r["groups"]
                    .as_array()
                    .is_some_and(|g| g.iter().all(|x| x["id"].is_string())),
                "分组无效"
            )
        }
        let journal = self.data.join(JOURNAL);
        if journal.try_exists()? {
            let pending: Value = serde_json::from_slice(&fs::read(&journal)?)?;
            let old = Path::new(pending["old"].as_str().context("重命名记录无效")?);
            let target = Path::new(pending["target"].as_str().context("重命名记录无效")?);
            if !old.try_exists()?
                && target.is_file()
                && let Some(key) = pending["id"].as_str()
                && let Ok(i) = find(&r, Some(key))
            {
                r["sets"][i]["path"] = json!(target);
                r["sets"][i]["name"] = json!(pending["name"].as_str().unwrap_or(stem(target)?));
                self.write_registry(&r)?;
            }
            if old.try_exists()? || target.is_file() {
                fs::remove_file(journal)?
            }
        }
        Ok(r)
    }
    fn temporary_entry(&self, state: &Value, rev: u64, group: &str) -> Result<Value> {
        let text = encoded(state, rev, None)?;
        for i in 1u64.. {
            let path = self.temporary.join(format!("临时词集{i}.txt"));
            if path.try_exists()? {
                continue;
            }
            match stage(&path, text.as_bytes())?.persist_noclobber(&path) {
                Ok(_) => {
                    let mut e = entry(&path, group)?;
                    e["temporary"] = json!(true);
                    return Ok(e);
                }
                Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e.into()),
            }
        }
        bail!("无法创建临时词集")
    }
    pub(super) fn initialize(&self) -> Result<Value> {
        if !self.data.join("library.json").try_exists()? {
            let legacy = self.data.join("workspace.json");
            let p = if legacy.try_exists()? {
                serde_json::from_slice(&fs::read(legacy)?)?
            } else {
                json!({"revision":0,"state":seed()})
            };
            validate(&p["state"])?;
            let e = self.temporary_entry(
                &p["state"],
                p["revision"].as_u64().context("原工作区版本无效")?,
                DEFAULT,
            )?;
            let r = json!({"version":2,"active":e["id"],"sets":[e],"groups":[default_group()]});
            self.write_registry(&r)?;
            return Ok(r);
        }
        let mut r = self.registry()?;
        if r["version"] == 2 {
            return Ok(r);
        }
        ensure!(
            r["version"].is_null() || r["version"] == 1,
            "不支持的词集注册表版本"
        );
        let backup = self.data.join("library-v1-backup.json");
        if !backup.try_exists()? {
            create(&backup, &fs::read(self.data.join("library.json"))?)?
        }
        let mut groups = vec![default_group()];
        for p in r["projects"].as_array().into_iter().flatten() {
            ensure!(p["id"].is_string() && p["name"].is_string(), "旧项目无效");
            groups.push(json!({"id":p["id"],"name":p["name"],"pinned":false}))
        }
        for e in r["sets"].as_array_mut().unwrap() {
            e["groupId"] = json!(
                e["projectId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(DEFAULT)
            );
            e.as_object_mut().unwrap().shift_remove("projectId");
        }
        for k in ["projects", "trash"] {
            r.as_object_mut().unwrap().shift_remove(k);
        }
        r["groups"] = json!(groups);
        r["version"] = json!(2);
        self.write_registry(&r)?;
        Ok(r)
    }
    pub fn snapshot(&self) -> Result<Value> {
        let _guard = self.transaction()?;
        let mut r = self.registry()?;
        r["temporaryDirectory"] = json!(self.temporary);
        Ok(r)
    }
    pub fn action(&mut self, q: &Value) -> Result<Value> {
        let action = q["action"].as_str().context("未知操作")?;
        let _guard = self.transaction()?;
        let mut r = self.registry()?;
        ensure!(r["version"] == 2, "注册表版本无效");
        let key = q["id"].as_str();
        let name = q["name"].as_str().unwrap_or_default();
        let before = r["active"].clone();
        match action {
            "createTemporarySet" => {
                let e = self.temporary_entry(&seed(), 0, group(&r, q)?)?;
                register(&mut r, e, true);
            }
            "createSet" => {
                let folder = dunce::canonicalize(request_path(&q["folder"])?)?;
                let path = folder.join(filename(name)?);
                let g = group(&r, q)?;
                create(&path, encoded(&seed(), 0, None)?.as_bytes())?;
                register(&mut r, entry(&path, g)?, true);
            }
            "openSet" | "activateSet" => {
                let i = if action == "openSet" {
                    let path = dunce::canonicalize(request_path(&q["path"])?)?;
                    ensure!(
                        path != self.data.join(COMMON_FILE),
                        "常用词集不能作为普通词集打开"
                    );
                    if let Some(i) = entries(&r)?.iter().position(|e| e["path"] == json!(path)) {
                        i
                    } else {
                        let e = entry(&path, group(&r, q)?)?;
                        register(&mut r, e, false);
                        entries(&r)?.len() - 1
                    }
                } else {
                    find(&r, key)?
                };
                read_workspace(entry_path(&r["sets"][i])?)?;
                r["sets"][i]["lastOpened"] = json!(now());
                r["active"] = r["sets"][i]["id"].clone();
            }
            "createGroup" => r["groups"]
                .as_array_mut()
                .unwrap()
                .push(json!({"id":id(),"name":safe_name(name)?,"pinned":false})),
            "pinGroup" | "renameGroup" | "deleteGroup" => {
                let groups = r["groups"].as_array_mut().unwrap();
                let i = groups
                    .iter()
                    .position(|g| g["id"] == q["id"])
                    .context("分组不存在")?;
                ensure!(
                    action == "pinGroup" || q["id"] != DEFAULT,
                    "未分组不可重命名或删除"
                );
                match action {
                    "pinGroup" => groups[i]["pinned"] = json!(groups[i]["pinned"] != true),
                    "renameGroup" => groups[i]["name"] = json!(safe_name(name)?),
                    _ => {
                        groups.remove(i);
                        for e in r["sets"].as_array_mut().unwrap() {
                            if e["groupId"] == q["id"] {
                                e["groupId"] = json!(DEFAULT)
                            }
                        }
                    }
                }
            }
            "reorderGroups" => {
                let mut groups = r["groups"].as_array().unwrap().clone();
                let mut ordered = vec![];
                for k in q["ids"].as_array().context("分组顺序无效")? {
                    let i = groups
                        .iter()
                        .position(|g| g["id"] == *k)
                        .context("分组顺序无效")?;
                    ordered.push(groups.swap_remove(i))
                }
                ensure!(groups.is_empty(), "分组顺序无效");
                r["groups"] = Value::Array(ordered);
            }
            "assignGroup" => {
                let i = find(&r, key)?;
                r["sets"][i]["groupId"] = json!(group(&r, q)?)
            }
            "deleteSet" => {
                let i = find(&r, key)?;
                let removed = r["sets"].as_array_mut().unwrap().remove(i);
                if removed["id"] == r["active"] {
                    r["active"] = r["sets"][0]["id"].clone()
                }
            }
            "saveAsSet" | "recoverSet" => {
                let mut path = request_path(&q["path"])?;
                if !is_txt(&path) {
                    path = PathBuf::from(format!("{}.txt", path_str(&path)?))
                }
                let recover = action == "recoverSet";
                let source = find(&r, key).ok().map(|i| &r["sets"][i]);
                let group = source
                    .and_then(|e| e["groupId"].as_str())
                    .unwrap_or(DEFAULT);
                let package = if recover {
                    validate(&q["state"])?;
                    json!({"revision":0,"state":q["state"]})
                } else {
                    read_workspace(entry_path(source.context("请选择词集")?)?)?
                };
                let text = encoded(
                    &package["state"],
                    package["revision"].as_u64().unwrap(),
                    None,
                )?;
                let _file = lock(&lock_key(&self.data, &path)?)?;
                create(&path, text.as_bytes())?;
                let e = entry(&path, group)?;
                if recover {
                    // An editor Save As may include unsaved changes to shared favorites.
                    // Only update the shared file if it still matches the loaded snapshot.
                    // On conflict the standalone copy retains both the text and favorites.
                    if let (Some(fp), Some(common)) = (
                        q["commonFingerprint"].as_str(),
                        package["state"].get("common"),
                    ) {
                        let mut shared = Shared::open(&self.data)?;
                        if shared.fingerprint() == Some(fp) {
                            shared.save(common.clone(), shared.revision(), Some(fp))?;
                        }
                    }
                    self.remember_session(e["id"].as_str().unwrap(), &package["state"])
                }
                register(&mut r, e, recover)
            }
            "renameSet" | "moveSet" => {
                let i = find(&r, key)?;
                let old = entry_path(&r["sets"][i])?;
                let target = if action == "renameSet" {
                    old.with_file_name(filename(name)?)
                } else {
                    dunce::canonicalize(request_path(&q["folder"])?)?
                        .join(old.file_name().context("文件名无效")?)
                };
                if old != target {
                    self.relocate(&mut r, i, &target, action == "renameSet")?
                }
                return Ok(r);
            }
            _ => bail!("未知操作"),
        }
        self.write_registry(&r)?;
        if before != r["active"] || matches!(action, "openSet" | "activateSet") {
            self.base = None
        }
        Ok(r)
    }
    fn relocate(&self, r: &mut Value, i: usize, target: &Path, rename: bool) -> Result<()> {
        let old = entry_path(&r["sets"][i])?.to_owned();
        ensure!(is_txt(&old) && old.is_file(), "仅支持 .txt 词集");
        ensure!(
            !entries(r)?.iter().any(|e| e["path"] == json!(target)),
            "同名文件已登记"
        );
        let mut keys = vec![lock_key(&self.data, &old)?, lock_key(&self.data, target)?];
        keys.sort();
        keys.dedup();
        let _guards = keys.iter().map(|p| lock(p)).collect::<Result<Vec<_>>>()?;
        ensure!(!target.try_exists()?, "同名文件已存在，未覆盖");
        let journal = self.data.join(JOURNAL);
        let e = &mut r["sets"][i];
        if rename {
            e["name"] = json!(stem(target)?)
        }
        e["path"] = json!(path_str(target)?);
        let pending = json!({"id":e["id"],"old":old,"target":target,"name":e["name"]});
        let bytes = bounded(&old)?;
        let temp = stage(target, &bytes)?;
        temp.as_file()
            .set_permissions(old.metadata()?.permissions())?;
        temp.as_file().set_modified(old.metadata()?.modified()?)?;
        create(&journal, &serde_json::to_vec(&pending)?)?;
        let result = (|| -> Result<()> {
            temp.persist_noclobber(target)?;
            let remove = (|| -> Result<()> {
                ensure!(bounded(&old)? == bytes, ConflictError);
                fs::remove_file(&old)?;
                Ok(())
            })();
            if let Err(err) = remove {
                if bounded(target)? == bytes {
                    fs::remove_file(target)?
                }
                return Err(err);
            }
            if let Err(err) = self.write_registry(r) {
                create(&old, &bytes)?;
                if bounded(target)? == bytes {
                    fs::remove_file(target)?
                }
                return Err(err);
            }
            Ok(())
        })();
        if result.is_ok() || old.try_exists()? {
            fs::remove_file(journal)?
        }
        result
    }
}
