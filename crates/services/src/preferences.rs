use super::*;
const EDIT: &[&str] = &[
    "recognizeMarkdown",
    "pairDelimiters",
    "autoSort",
    "collapseEmptyHeadings",
];
const LANG: &[&str] = &["zh-CN", "zh-Hant", "en-US", "en-GB"];
const THEME: &[&str] = &["light", "dark", "system"];
pub const ORB_SIZE: (i32, i32) = (520, 420);
fn width(v: &Value) -> Option<f64> {
    v["width"].as_f64().filter(|x| (420.0..=2400.0).contains(x))
}
fn allowed(v: &Value, values: &[&str]) -> bool {
    v.as_str().is_some_and(|s| values.contains(&s))
}
fn other(data: &Path) -> Value {
    let mut out = json!({"enabled":true,"target":null,"recognizeMarkdown":true,"pairDelimiters":true,"autoSort":false,"collapseEmptyHeadings":true,"targetAgent":"codex","agentSkillFolders":{},"theme":"system","language":"zh-CN","roles":[]});
    let v = read(&data.join("other.json")).unwrap_or_default();
    if !v["enabled"].is_boolean() {
        return out;
    }
    for k in ["enabled", "target"] {
        out[k] = v[k].clone()
    }
    for &k in EDIT {
        if v[k].is_boolean() {
            out[k] = v[k].clone()
        }
    }
    for (k, options) in [
        ("targetAgent", skills::AGENTS),
        ("language", LANG),
        ("theme", THEME),
    ] {
        if allowed(&v[k], options) {
            out[k] = v[k].clone()
        }
    }
    for &a in skills::AGENTS {
        if v["agentSkillFolders"][a].is_string() {
            out["agentSkillFolders"][a] = v["agentSkillFolders"][a].clone()
        }
    }
    if let Some(roles) = v["roles"].as_array() {
        out["roles"] = Value::Array(
            roles
                .iter()
                .filter(|r| r.as_str().is_some_and(|s| !s.trim().is_empty()))
                .cloned()
                .collect(),
        );
    }
    out
}
pub fn snapshot(data: &Path) -> Result<Value> {
    let mut v = other(data);
    v.as_object_mut()
        .unwrap()
        .extend(targets::catalog().as_object().unwrap().clone());
    Ok(v)
}
pub fn floating(data: &Path) -> Value {
    let v = read(&data.join("floating.json")).unwrap_or_default();
    let rect = v["position"].as_array().filter(|r| {
        r.len() == 4
            && r.iter().all(Value::is_number)
            && r[2].as_f64().unwrap() > 0.
            && r[3].as_f64().unwrap() > 0.
    });
    json!({"enabled":v["enabled"]!=false,"orb_enabled":v["orb_enabled"]!=false,"direction":if v["direction"]=="right"{"right"}else{"left"},"position":rect})
}
pub fn save_floating(data: &Path, p: &Value) -> Result<Value> {
    let _guard = lock(&data.join("floating.lock"))?;
    let mut v = floating(data);
    for k in ["enabled", "orb_enabled"] {
        if let Some(b) = p.get(k) {
            ensure!(b.is_boolean(), "悬浮球状态无效");
            v[k] = b.clone()
        }
    }
    if let Some(d) = p.get("direction") {
        ensure!(allowed(d, &["left", "right"]), "方向无效");
        v["direction"] = d.clone()
    }
    if let Some(r) = p.get("position") {
        let rect = r
            .as_array()
            .context("位置无效")?
            .iter()
            .map(|n| {
                n.as_f64()
                    .map(|x| x.round_ties_even() as i64)
                    .context("位置无效")
            })
            .collect::<Result<Vec<_>>>()?;
        ensure!(rect.len() == 4 && rect[2] > 0 && rect[3] > 0, "位置无效");
        v["position"] = json!(rect);
    }
    save(&data.join("floating.json"), &v)?;
    Ok(v)
}
pub fn load(data: &Path, resource: &str) -> Result<Value> {
    Ok(match resource {
        "display" => {
            let v = read(&data.join("display.json")).unwrap_or_default();
            if width(&v).is_some() {
                json!({"width":v["width"]})
            } else {
                json!({"width":1120})
            }
        }
        "other" => other(data),
        "shortcuts" => return shortcuts::load(data),
        "floating" => json!({"enabled":floating(data)["orb_enabled"]}),
        _ => bail!("未知设置"),
    })
}
pub fn write(data: &Path, resource: &str, p: &Value) -> Result<Value> {
    match resource {
        "shortcuts" => shortcuts::write(data, p),
        "display" => {
            let v = json!({"width":width(p).context("显示区宽度无效")?.round_ties_even() as i64});
            let _guard = lock(&data.join("display.lock"))?;
            save(&data.join("display.json"), &v)?;
            Ok(v)
        }
        "floating" => Ok(
            json!({"enabled":save_floating(data,&json!({"orb_enabled":p["enabled"]}))?["orb_enabled"]}),
        ),
        "other" => edit(data, p),
        _ => bail!("未知设置"),
    }
}
fn role(roles: &mut Vec<Value>, p: &Value) -> Result<()> {
    let normalize = |key: &str| -> Result<String> {
        let s = field(p, key)?.trim();
        ensure!(
            !s.is_empty() && s.chars().count() <= 80 && !s.contains(['@', '\r', '\n', '\t']),
            "角色名称须为 1–80 个字符，且不能包含 @ 或换行"
        );
        Ok(s.into())
    };
    let name = normalize("name")?;
    let op = field(p, "operation")?;
    let new = if op == "rename" {
        normalize("replacement")?
    } else {
        name.clone()
    };
    let index = roles.iter().position(|v| v == &name);
    if op != "delete" {
        ensure!(
            !roles
                .iter()
                .enumerate()
                .any(|(i, v)| !(op == "rename" && Some(i) == index)
                    && v.as_str().unwrap().to_lowercase() == new.to_lowercase()),
            "角色名称已存在"
        );
    }
    match op {
        "add" => roles.push(json!(name)),
        "rename" => roles[index.context("角色已不存在")?] = json!(new),
        "delete" => {
            roles.remove(index.context("角色已不存在")?);
        }
        _ => bail!("角色操作无效"),
    }
    Ok(())
}
fn edit(data: &Path, p: &Value) -> Result<Value> {
    let action = field(p, "action")?;
    if action == "jump" {
        let v = other(data);
        let jump = v["enabled"] == true && !v["target"].is_null();
        if jump {
            targets::activate(&v["target"]).context("跳转失败")?
        }
        return Ok(json!({"jumped":jump}));
    }
    let _guard = lock(&data.join("other.lock"))?;
    let mut v = other(data);
    let k = match action {
        "markdown" => "recognizeMarkdown",
        "pairs" => "pairDelimiters",
        "agent" => "targetAgent",
        a => a,
    };
    match k {
        "role" => role(v["roles"].as_array_mut().unwrap(), p)?,
        "skillFolder" => {
            let a = field(p, "targetAgent")?;
            let dir = field(p, "folder")?;
            ensure!(
                skills::AGENTS.contains(&a) && (dir.is_empty() || Path::new(dir).is_dir()),
                "技能目录无效"
            );
            v["agentSkillFolders"][a] = if dir.is_empty() {
                json!("")
            } else {
                json!(Path::new(dir).canonicalize()?)
            }
        }
        "save" => {
            let enabled = p["enabled"].as_bool().context("跳转开关无效")?;
            v["enabled"] = json!(enabled);
            let t = &p["target"];
            v["target"] = if t.is_null() {
                Value::Null
            } else if t["kind"] == "url" {
                let url = targets::valid_url(field(t, "url")?)?;
                json!({"kind":"url","url":url,"name":url})
            } else {
                let id = field(t, "id")?;
                targets::find(t)
                    .or_else(|| (!enabled && v["target"]["id"] == id).then(|| v["target"].clone()))
                    .context("目标已不可用，请刷新后重新选择")?
            };
            if let Some(b) = p.get("recognizeMarkdown") {
                ensure!(b.is_boolean(), "Markdown 开关无效");
                v["recognizeMarkdown"] = b.clone()
            }
        }
        _ => {
            ensure!(
                match k {
                    "language" => allowed(&p[k], LANG),
                    "theme" => allowed(&p[k], THEME),
                    "targetAgent" => allowed(&p[k], skills::AGENTS),
                    _ => EDIT.contains(&k) && p[k].is_boolean(),
                },
                "其他设置操作无效"
            );
            v[k] = p[k].clone()
        }
    }
    save(&data.join("other.json"), &v)?;
    Ok(v)
}
pub fn reset(data: &Path) -> Result<()> {
    for k in ["other", "shortcuts", "floating", "display"] {
        let _guard = lock(&data.join(format!("{k}.lock")))?;
        let remove = |name: &str| -> Result<()> {
            if let Err(e) = fs::remove_file(data.join(name))
                && e.kind() != std::io::ErrorKind::NotFound
            {
                return Err(e.into());
            }
            Ok(())
        };
        remove(&format!("{k}.json"))?;
        if k == "shortcuts" {
            remove("shortcuts-version.json")?
        }
    }
    Ok(())
}
