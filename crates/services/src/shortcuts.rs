use super::*;
use std::collections::HashSet;
pub const IDS: &[&str] = &[
    "level",
    "cutEntry",
    "drag",
    "library",
    "deleteRound",
    "collapse",
    "copyAll",
    "insert",
    "newRound",
    "previous",
    "next",
    "save",
    "copy",
    "undo",
    "redo",
    "bold",
    "italic",
    "multi",
    "delete",
    "deleteEmpty",
    "fold",
    "preview",
    "compare",
    "editor",
    "template",
    "common",
    "settings",
    "theme",
    "voice",
    "enterEntry",
    "lineBreak",
    "favorite",
];
pub fn validate(v: &Value) -> Result<()> {
    let obj = v.as_object().context("快捷键项目无效")?;
    ensure!(
        obj.len() == IDS.len() && IDS.iter().all(|k| obj.contains_key(*k)),
        "快捷键项目无效"
    );
    let pattern = regex::Regex::new(
        r"^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|F([1-9]|1[0-2])|Arrow(Up|Down)|Backspace|Delete|Enter|Space|Home|End|PageUp|PageDown|Escape)$",
    )?;
    let mut seen = HashSet::new();
    for (action, val) in obj {
        let k = val.as_str().context("快捷键格式无效")?;
        if k.is_empty() {
            continue;
        }
        ensure!(k.len() <= 64 && pattern.is_match(k), "快捷键格式无效");
        ensure!(
            k.contains("Ctrl+")
                || k.contains("Alt+")
                || (k.starts_with('F') && k.len() > 1)
                || matches!(k, "ArrowUp" | "ArrowDown")
                || (matches!(action.as_str(), "enterEntry" | "lineBreak")
                    && matches!(k, "Enter" | "Shift+Enter")),
            "请使用组合键"
        );
        ensure!(
            !matches!(
                k,
                "Ctrl+Alt+Backspace" | "Ctrl+Alt+Delete" | "Alt+F4" | "Alt+Tab"
            ) && !k.strip_prefix("Ctrl+Alt+F").is_some_and(|s| !s.is_empty()),
            "系统保留快捷键"
        );
        ensure!(seen.insert(k), "快捷键冲突");
    }
    Ok(())
}
fn available(v: &Value, keys: &[&str]) -> Option<Value> {
    keys.iter()
        .find(|k| !v.as_object().unwrap().values().any(|x| x == **k))
        .map(|k| json!(k))
}
fn migrate(mut v: Value, schema: u64) -> Result<Value> {
    ensure!(v.is_object(), "快捷键项目无效");
    if schema < 5 {
        v.as_object_mut().unwrap().remove("exclude");
        for (a, k) in [
            ("enterEntry", "Enter"),
            ("lineBreak", "Shift+Enter"),
            ("favorite", "Alt+End"),
        ] {
            if v.get(a).is_none() {
                v[a] = available(&v, &[k]).unwrap_or(json!(""))
            }
        }
    }
    if let Some(alt) = v.as_object_mut().unwrap().remove("redoAlt")
        && (v["redo"].is_null() || v["redo"] == "")
    {
        v["redo"] = alt
    }
    for (a, k) in [("drag", "Ctrl+Shift+G"), ("cutEntry", "Ctrl+X")] {
        if v.get(a).is_none() {
            v[a] = available(&v, &[k]).unwrap_or(json!(""))
        }
    }
    let levels = ["Ctrl+G", "Alt+G", "Alt+L"];
    if v.get("level").is_none() {
        v["level"] = available(&v, &levels).unwrap_or(json!(""))
    }
    validate(&v)?;
    for (n, a, old, new) in [
        (1, "deleteRound", "", "Ctrl+Shift+D"),
        (2, "insert", "Ctrl+N", "Ctrl+Q"),
        (2, "fold", "Ctrl+Shift+L", "Ctrl+E"),
        (3, "newRound", "Ctrl+Shift+N", "Ctrl+N"),
        (3, "editor", "Ctrl+Alt+E", "Ctrl+D"),
        (3, "copy", "Ctrl+Shift+C", "Ctrl+P"),
    ] {
        if schema < n
            && v[a] == old
            && let Some(k) = available(&v, &[new])
        {
            v[a] = k
        }
    }
    if schema < 4
        && v["level"] == "Ctrl+L"
        && let Some(k) = available(&v, &levels)
    {
        v["level"] = k
    }
    Ok(v)
}
pub fn load(data: &Path) -> Result<Value> {
    let _guard = lock(&data.join("shortcuts.lock"))?;
    let schema = read(&data.join("shortcuts-version.json"))
        .unwrap_or_default()
        .as_u64()
        .unwrap_or(0);
    let Ok(v) = read(&data.join("shortcuts.json")).and_then(|v| migrate(v, schema)) else {
        return Ok(json!({"bindings":{}}));
    };
    if schema < 5 {
        persist(data, &v)?
    }
    Ok(json!({"bindings":v}))
}
fn persist(data: &Path, v: &Value) -> Result<()> {
    save(&data.join("shortcuts.json"), v)?;
    save(&data.join("shortcuts-version.json"), &json!(5))
}
pub fn write(data: &Path, p: &Value) -> Result<Value> {
    validate(&p["bindings"])?;
    let _guard = lock(&data.join("shortcuts.lock"))?;
    persist(data, &p["bindings"])?;
    Ok(json!({"bindings":p["bindings"]}))
}
