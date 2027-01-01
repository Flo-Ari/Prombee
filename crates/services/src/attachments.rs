use super::*;
use regex::Regex;
use serde_json::Map;
use std::collections::{HashMap, HashSet};
use tempfile::TempDir;

pub fn attach(data: &Path, file: &Path) -> Result<Value> {
    Attachments::new(data)?.import(file, &[])
}

pub struct Attachments {
    root: PathBuf,
    temp: TempDir,
    entries: Map<String, Value>,
    sessions: HashMap<(String, String), Vec<Value>>,
}
fn stem(name: &str) -> &str {
    Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(name)
}
fn key(path: &Path) -> PathBuf {
    if cfg!(windows) {
        PathBuf::from(path.to_string_lossy().to_lowercase())
    } else {
        path.into()
    }
}
fn strings(p: &Value, k: &str, max: usize) -> Result<Vec<String>> {
    let Some(v) = p.get(k) else { return Ok(vec![]) };
    let list = v.as_array().context("附件参数无效")?;
    ensure!(list.len() <= max, "附件数量过多");
    list.iter()
        .map(|i| i.as_str().map(str::to_owned).context("附件参数无效"))
        .collect()
}
impl Attachments {
    pub fn new(data: &Path) -> Result<Self> {
        let root = data.join("attachments");
        fs::create_dir_all(&root)?;
        Ok(Self {
            root: dunce::canonicalize(root)?,
            temp: tempfile::tempdir()?,
            entries: Map::new(),
            sessions: HashMap::new(),
        })
    }
    fn all(&self) -> Result<Map<String, Value>> {
        let mut all = match File::open(self.root.join("index.json")) {
            Ok(f) => serde_json::from_reader(f)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Map::new(),
            Err(e) => return Err(e.into()),
        };
        all.extend(self.entries.clone());
        Ok(all)
    }
    fn checked(&self, id: &str, v: &Value) -> Result<Value> {
        ensure!(v["id"] == id, "附件不存在");
        let root = if self.entries.contains_key(id) {
            dunce::canonicalize(self.temp.path())?
        } else {
            self.root.clone()
        };
        let path = dunce::canonicalize(field(v, "path")?)?;
        ensure!(path.is_file() && path.starts_with(root), "附件文件不存在");
        Ok(v.clone())
    }
    pub fn get(&self, id: &str) -> Result<Value> {
        self.checked(id, self.all()?.get(id).context("附件不存在")?)
    }
    pub fn add(
        &mut self,
        name: &str,
        input: impl Read,
        size: u64,
        temporary: bool,
        scope: &[String],
    ) -> Result<Value> {
        ensure!(size <= 512 * 1024 * 1024, "附件不可超过 512 MB");
        let raw = name
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or("")
            .replace('\0', "");
        let original = match raw.trim() {
            "" | "." | ".." => "附件",
            s => s,
        };
        ensure!(!original.contains(':'), "附件名称无效");
        let id = uuid::Uuid::new_v4().simple().to_string();
        let root = if temporary {
            self.temp.path()
        } else {
            &self.root
        };
        let dir = tempfile::Builder::new()
            .prefix(&id)
            .rand_bytes(0)
            .tempdir_in(root)?;
        let mut f = NamedTempFile::new_in(dir.path())?;
        ensure!(
            std::io::copy(&mut input.take(size), &mut f)? == size,
            "附件传输未完成"
        );
        f.as_file().sync_all()?;
        let _guard = lock(&self.root.join(".lock"))?;
        let mut entries = self.all()?;
        let used: HashSet<_> = scope
            .iter()
            .filter_map(|i| entries.get(i)?["name"].as_str())
            .map(|n| stem(n).to_lowercase())
            .collect();
        let base = stem(original);
        let mut name = original.to_owned();
        for i in 1.. {
            if !used.contains(&stem(&name).to_lowercase()) {
                break;
            }
            name = format!("{base}({i}){}", &original[base.len()..]);
        }
        let path = dir.path().join(&name);
        f.persist(&path)?;
        let mut entry = json!({"id":id,"name":name,"originalName":original,"path":path,"size":size,"type":mime_guess::from_path(&name).first_or_octet_stream().essence_str()});
        if temporary {
            entry["temporary"] = true.into();
            self.entries.insert(id, entry.clone());
        } else {
            entries.retain(|_, v| v["temporary"] != true);
            entries.insert(id, entry.clone());
            save(&self.root.join("index.json"), &Value::Object(entries))?;
        }
        let _ = dir.keep();
        Ok(entry)
    }
    pub fn import(&mut self, file: &Path, scope: &[String]) -> Result<Value> {
        ensure!(file.is_file(), "请选择文件");
        let path = dunce::canonicalize(file)?;
        let entries = self.all()?;
        let mut name = file
            .file_name()
            .and_then(|n| n.to_str())
            .context("附件名称无效")?;
        let mut temporary = false;
        for (id, v) in &entries {
            if v["path"]
                .as_str()
                .is_some_and(|s| key(Path::new(s)) == key(&path))
            {
                name = v["originalName"].as_str().unwrap_or(field(v, "name")?);
                if scope.contains(id)
                    || (v["name"] == name
                        && !scope
                            .iter()
                            .filter_map(|i| entries.get(i)?["name"].as_str())
                            .any(|s| stem(s).to_lowercase() == stem(name).to_lowercase()))
                {
                    return self.checked(id, v);
                }
                temporary = self.entries.contains_key(id);
                break;
            }
        }
        self.add(
            name,
            File::open(&path)?,
            path.metadata()?.len(),
            temporary,
            scope,
        )
    }
    pub fn paths(&self, ids: &[String]) -> Result<Vec<PathBuf>> {
        let mut seen = HashSet::new();
        let all = self.all()?;
        ids.iter()
            .filter(|i| seen.insert(*i))
            .map(|id| {
                let v = self.checked(id, all.get(id).context("附件不存在")?)?;
                Ok(PathBuf::from(field(&v, "path")?))
            })
            .collect()
    }
    pub fn save_as(&self, id: &str, destination: &Path) -> Result<PathBuf> {
        let path = PathBuf::from(field(&self.get(id)?, "path")?);
        if destination.canonicalize().ok().as_ref() != Some(&path) {
            let mut f = NamedTempFile::new_in(destination.parent().context("目标目录无效")?)?;
            std::io::copy(&mut File::open(path)?, &mut f)?;
            f.as_file().sync_all()?;
            f.persist(destination)?;
        }
        Ok(destination.canonicalize()?)
    }
    pub fn references(&self, text: &str, scope: Option<&[String]>) -> Result<Vec<Value>> {
        let entries = self.all()?;
        let by_path: HashMap<_, _> = entries
            .iter()
            .filter_map(|(id, v)| Some((key(Path::new(v["path"].as_str()?)), id)))
            .collect();
        let mut found = Vec::new();
        let mut seen = HashSet::new();
        for m in Regex::new(r#"file://[^\s<>"\[\])]+"#)?.find_iter(text) {
            if let Ok(url) = url::Url::parse(m.as_str())
                && matches!(url.host_str(), None | Some("localhost"))
                && let Ok(path) = url.to_file_path()
                && let Some(&id) = by_path.get(&key(&path))
                && seen.insert(id)
                && let Ok(v) = self.checked(id, &entries[id])
            {
                found.push(v);
                if found.len() == 100 {
                    return Ok(found);
                }
            }
        }
        for (id, v) in &entries {
            if scope.is_some_and(|s| !s.contains(id)) || seen.contains(id) {
                continue;
            }
            let label = stem(field(v, "name")?);
            let word = |c: char| c == '_' || c.is_alphanumeric();
            if text.match_indices(label).any(|(i, _)| {
                !text[..i].chars().next_back().is_some_and(word)
                    && !text[i + label.len()..].chars().next().is_some_and(word)
            }) && let Ok(v) = self.checked(id, v)
            {
                found.push(v);
            }
            if found.len() == 100 {
                break;
            }
        }
        Ok(found)
    }
    pub fn action(&mut self, p: &Value) -> Result<Value> {
        let mut scope = strings(p, "scope", 2000)?;
        let mut result = Vec::new();
        match field(p, "action")? {
            "references" => {
                result = self.references(
                    p.get("text")
                        .unwrap_or(&json!(""))
                        .as_str()
                        .context("附件引用无效")?,
                    Some(&scope),
                )?
            }
            "lookup" => {
                for id in strings(p, "ids", 100)? {
                    result.push(self.get(&id)?)
                }
            }
            a @ ("paths" | "attach") => {
                let paths = if a == "paths" {
                    strings(p, "paths", 100)?
                        .into_iter()
                        .map(PathBuf::from)
                        .collect()
                } else {
                    self.paths(&strings(p, "ids", 100)?)?
                };
                for path in paths {
                    let entry = self.import(&path, &scope)?;
                    scope.push(field(&entry, "id")?.into());
                    result.push(entry)
                }
            }
            _ => bail!("附件操作无效"),
        }
        Ok(json!({"attachments":result}))
    }
    pub fn remember(&mut self, state: &Value, set_id: &str) {
        self.sessions.retain(|(s, _), _| s != set_id);
        for (k, c) in collections(state) {
            let list = c["attachments"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|a| self.entries.get(a["id"].as_str()?).cloned())
                .collect();
            self.sessions.insert(session_key(k, c, set_id), list);
        }
    }
    pub fn restore(&self, state: &mut Value, set_id: &str) {
        let visit = |k: &str, c: &mut Value| {
            let extra = self.sessions.get(&session_key(k, c, set_id));
            if c.get("attachments").is_none() && extra.is_none_or(Vec::is_empty) {
                return;
            }
            let mut list = c["attachments"].as_array().cloned().unwrap_or_default();
            list.retain(|v| v["temporary"] != true);
            list.extend(extra.into_iter().flatten().cloned());
            c["attachments"] = Value::Array(list);
        };
        for c in state["documents"].as_array_mut().into_iter().flatten() {
            visit("documents", c)
        }
        for k in ["template", "common"] {
            if let Some(c) = state.get_mut(k) {
                visit(k, c)
            }
        }
    }
}
fn collections(state: &Value) -> impl Iterator<Item = (&str, &Value)> {
    state["documents"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|v| ("documents", v))
        .chain(
            ["template", "common"]
                .into_iter()
                .filter_map(|k| Some((k, state.get(k)?))),
        )
}
fn session_key(k: &str, c: &Value, set_id: &str) -> (String, String) {
    if k == "common" {
        (String::new(), "common".into())
    } else {
        (set_id.into(), c["id"].to_string())
    }
}
