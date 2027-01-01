use super::*;
use html5gum::{Token, Tokenizer};

pub const MAGIC: &str = "Prombee TXT 1";
pub fn seed() -> Value {
    serde_json::from_str(include_str!("seed.json")).expect("bundled seed")
}

fn list_type(v: &Value, key: &str) -> bool {
    v.get(key)
        .is_none_or(|x| matches!(x.as_str(), Some("ordered" | "unordered" | "none")))
}
pub fn valid(s: &Value) -> bool {
    let Some(docs) = s["documents"].as_array() else {
        return false;
    };
    docs.len() <= 1000
        && (if docs.is_empty() {
            s["current"].is_null()
        } else {
            docs.iter().any(|d| d["id"] == s["current"])
        })
        && s["dark"].is_boolean()
        && s["font"].is_string()
        && s["size"]
            .as_f64()
            .is_some_and(|x| (9.0..=96.0).contains(&x))
        && docs
            .iter()
            .chain(s.get("common"))
            .chain(s.get("template"))
            .all(|d| {
                d["id"].is_string()
                    && d["name"].is_string()
                    && list_type(d, "defaultListType")
                    && d["nodes"].as_array().is_some_and(|nodes| {
                        nodes.iter().all(|n| {
                            matches!(n["kind"].as_str(), Some("heading" | "item"))
                                && n["id"].is_string()
                                && n["html"].is_string()
                                && matches!(n["level"].as_u64(), Some(1..=6))
                                && list_type(n, "listType")
                                && ["collapsed", "raw"]
                                    .iter()
                                    .all(|k| n.get(*k).is_none_or(Value::is_boolean))
                        })
                    })
            })
}

fn as_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('\n', "<br>")
}
pub fn text_of(html: &str) -> String {
    render(html, false)
}
pub fn markdown_body(html: &str) -> String {
    render(html, html.contains("<strong") || html.contains("<em"))
}
fn render(html: &str, markdown: bool) -> String {
    if !html.contains(['<', '&']) {
        return html.strip_suffix('\n').unwrap_or(html).to_owned();
    }
    let mut stack = Vec::new();
    let mut out = String::new();
    for token in Tokenizer::new(html).flatten() {
        match token {
            Token::String(s) => out.push_str(&String::from_utf8_lossy(&s)),
            Token::StartTag(t) => match t.name.as_slice() {
                b"br" => out.push('\n'),
                b"strong" | b"em" if markdown => stack.push(std::mem::take(&mut out)),
                _ => {}
            },
            Token::EndTag(t) => match t.name.as_slice() {
                b"p" | b"div" if !out.is_empty() && !out.ends_with('\n') => out.push('\n'),
                b"strong" | b"em" if !stack.is_empty() => {
                    let marker = if t.name.as_slice() == b"strong" {
                        "**"
                    } else {
                        "*"
                    };
                    let content = std::mem::replace(&mut out, stack.pop().unwrap());
                    for (i, line) in content.split('\n').enumerate() {
                        if i > 0 {
                            out.push('\n')
                        }
                        if line.trim().is_empty() {
                            out.push_str(line);
                            continue;
                        }
                        out.push_str(&line[..line.len() - line.trim_start().len()]);
                        out.push_str(marker);
                        out.push_str(line.trim());
                        out.push_str(marker);
                        out.push_str(&line[line.trim_end().len()..]);
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }
    stack.push(out);
    let mut text = stack.concat();
    if text.ends_with('\n') {
        text.pop();
    }
    text
}

// Python json.dumps(ensure_ascii=False) separators matter for migration hashes and retries.
pub(super) fn dumps(value: &Value) -> String {
    fn emit(out: &mut String, v: &Value) {
        match v {
            Value::Array(a) => {
                out.push('[');
                for (i, x) in a.iter().enumerate() {
                    if i > 0 {
                        out.push_str(", ")
                    }
                    emit(out, x)
                }
                out.push(']')
            }
            Value::Object(o) => {
                out.push('{');
                for (i, (k, x)) in o.iter().enumerate() {
                    if i > 0 {
                        out.push_str(", ")
                    }
                    out.push_str(&serde_json::to_string(k).unwrap());
                    out.push_str(": ");
                    emit(out, x)
                }
                out.push('}')
            }
            _ => out.push_str(&v.to_string()),
        }
    }
    let mut s = String::new();
    emit(&mut s, value);
    s
}

pub(super) fn clean(d: &mut Value) -> Result<()> {
    if let Some(a) = d.get_mut("attachments") {
        a.as_array_mut()
            .context("附件列表无效")?
            .retain(|a| a["temporary"] != true);
    }
    Ok(())
}

pub fn encode_workspace(state: &Value, revision: u64, write_id: Option<&str>) -> Result<String> {
    let mut settings = state.as_object().context("词集无效")?.clone();
    for k in ["documents", "template", "common"] {
        settings.shift_remove(k);
    }
    let mut meta = json!({"revision":revision,"state":settings});
    if let Some(id) = write_id.filter(|s| !s.is_empty()) {
        meta["writeId"] = json!(id)
    }
    let mut out = format!("{MAGIC}\n@settings {}\n", dumps(&meta));
    let docs = state["documents"].as_array().context("词集无效")?;
    for (kind, d) in docs.iter().map(|d| ("document", d)).chain(
        ["template", "common"]
            .into_iter()
            .filter_map(|k| state.get(k).map(|d| (k, d))),
    ) {
        let mut meta = d.clone();
        meta.as_object_mut()
            .context("词集无效")?
            .shift_remove("nodes");
        clean(&mut meta)?;
        out.push_str(&format!("\n@{kind} {}\n", dumps(&meta)));
        for node in d["nodes"].as_array().context("词集无效")? {
            let mut meta = node.clone();
            let m = meta.as_object_mut().context("条目无效")?;
            for key in ["html", "excluded", "richHTML"] {
                m.shift_remove(key);
            }
            let html = node["html"].as_str().context("条目无效")?;
            let body = markdown_body(html);
            if as_html(&body) != html {
                meta["richHTML"] = json!(html)
            }
            out.push_str(&format!("@node {}\n", dumps(&meta)));
            for line in body.split('\n') {
                out.push_str("| ");
                out.push_str(line);
                out.push('\n');
            }
        }
    }
    Ok(out)
}

pub fn decode_workspace(text: &str) -> Result<Value> {
    let text = text
        .strip_prefix('\u{feff}')
        .unwrap_or(text)
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    if !text.starts_with("Prombee TXT 1\n") {
        let mut s = seed();
        s["current"] = json!(id());
        s["documents"] = json!([{"id":s["current"],"name":"第1轮","fromText":true,"nodes":[{"id":id(),"kind":"item","level":1,"html":as_html(text.strip_suffix('\n').unwrap_or(&text)),"raw":true}]}]);
        return Ok(json!({"revision":0,"state":s}));
    }
    let mut package = json!({"revision":0,"state":{"documents":[]}});
    let mut collection = None;
    let mut lines = text
        .split('\n')
        .skip(1)
        .filter(|line| !line.is_empty())
        .peekable();
    while let Some(line) = lines.next() {
        let (kind, raw) = line.split_once(' ').context("词集格式无效")?;
        let mut v: Value = serde_json::from_str(raw)?;
        let obj = v.as_object_mut().context("词集标记无效")?;
        match kind {
            "@settings" => {
                let settings = v["state"].as_object().context("词集设置无效")?;
                ensure!(
                    v["revision"].is_u64()
                        && !["documents", "template", "common"]
                            .iter()
                            .any(|k| settings.contains_key(*k)),
                    "词集版本或设置无效"
                );
                package["state"]
                    .as_object_mut()
                    .unwrap()
                    .extend(settings.clone());
                package["revision"] = v["revision"].clone();
                if v["writeId"].is_string() {
                    package["writeId"] = v["writeId"].clone()
                }
            }
            "@document" | "@template" | "@common" => {
                v["nodes"] = json!([]);
                if kind == "@document" {
                    package["state"]["documents"]
                        .as_array_mut()
                        .unwrap()
                        .push(v)
                } else {
                    package["state"][&kind[1..]] = v
                }
                collection = Some(kind)
            }
            "@node" => {
                let mut body = vec![];
                while let Some(line) = lines.next_if(|l| l.starts_with("| ")) {
                    body.push(&line[2..]);
                }
                let content = body.join("\n");
                obj.shift_remove("excluded");
                let rich = obj.shift_remove("richHTML");
                v["html"] = match rich {
                    Some(Value::String(h))
                        if text_of(&h) == content || markdown_body(&h) == content =>
                    {
                        Value::String(h)
                    }
                    _ => Value::String(as_html(&content)),
                };
                let d = match collection.context("词集缺少轮次")? {
                    "@document" => package["state"]["documents"]
                        .as_array_mut()
                        .unwrap()
                        .last_mut()
                        .unwrap(),
                    key => &mut package["state"][&key[1..]],
                };
                d["nodes"].as_array_mut().unwrap().push(v)
            }
            _ => bail!("未知词集标记"),
        }
    }
    Ok(package)
}
