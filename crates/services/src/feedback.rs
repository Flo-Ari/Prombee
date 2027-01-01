use super::*;
const URL: &str =
    "https://flo-ari-prombee-feedback.ari3473335390.workers.dev/v2/apps/prombee/feedback";
fn valid_id(id: &Value) -> bool {
    id.as_str().is_some_and(|s| {
        s.len() == 32
            && s.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    })
}
fn draft(path: &Path) -> Result<Value> {
    if !path.try_exists()? {
        return Ok(Value::Null);
    }
    let v = read(path)?;
    ensure!(
        v["body"].is_string() && (v["id"].is_null() || valid_id(&v["id"])),
        "反馈草稿损坏"
    );
    Ok(v)
}
pub fn target(data: &Path) -> Value {
    let mut v = json!({"repository":"Flo-Ari/Prombee","issue":27,"available":true});
    match draft(&data.join("feedback-draft.json")) {
        Ok(d) if !d.is_null() => {
            v["draft"] = json!({"id":d["id"],"body":d["body"]});
            if !d["id"].is_null() && d["protocol"] != 2 {
                v["legacyPending"] = true.into()
            }
        }
        Err(_) => v["available"] = false.into(),
        _ => (),
    }
    v
}
fn request(id: &str, body: &str) -> Result<(u16, Value)> {
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(35))
        .build();
    let response = match agent
        .post(URL)
        .set("Accept", "application/json")
        .set("User-Agent", "Prombee-Feedback/2.0")
        .set("Idempotency-Key", id)
        .set("Content-Type", "application/json")
        .send_string(&json!({"body":body}).to_string())
    {
        Ok(r) | Err(ureq::Error::Status(_, r)) => r,
        Err(e) => return Err(e.into()),
    };
    Ok((
        response.status(),
        serde_json::from_reader(response.into_reader().take(8192))?,
    ))
}
pub fn action(data: &Path, p: &Value) -> Result<Value> {
    process(data, p, request)
}
fn process(
    data: &Path,
    p: &Value,
    send: impl FnOnce(&str, &str) -> Result<(u16, Value)>,
) -> Result<Value> {
    let len = p.as_object().context("反馈请求无效")?.len();
    let legacy = p == &json!({"action":"edit-legacy"});
    ensure!(
        legacy
            || (len == 3 && p["action"] == "send" && p.get("body").is_some() && valid_id(&p["id"])),
        "反馈请求无效"
    );
    let body = p["body"].as_str().unwrap_or("");
    if !legacy && (body.trim().is_empty() || body.contains('\0') || body.len() > 16384) {
        return Ok(json!({"status":"invalid"}));
    }
    let path = data.join("feedback-draft.json");
    let write = |body: &str, id: &Value| save(&path, &json!({"protocol":2,"body":body,"id":id}));
    let submit = || -> Result<&'static str> {
        let _guard = lock(&path.with_extension("lock"))?;
        let d = draft(&path)?;
        let pending = !d["id"].is_null();
        if legacy {
            if pending && d["protocol"] != 2 {
                write(field(&d, "body")?, &Value::Null)?;
                return Ok("editable");
            }
            return Ok("conflict");
        }
        if pending && d["protocol"] != 2 {
            return Ok("legacy-pending");
        }
        if pending && d["body"] != body {
            return Ok("conflict");
        }
        let id = if pending { &d["id"] } else { &p["id"] };
        write(body, id)?;
        let Ok((code, r)) = send(id.as_str().unwrap(), body) else {
            return Ok("retry");
        };
        let matching = r["submissionId"] == *id;
        Ok(match (code, r["status"].as_str()) {
            (200 | 201, Some("sent")) if matching => {
                let _ = fs::remove_file(&path);
                "sent"
            }
            (422, Some("rejected")) if matching => {
                write(body, &Value::Null)?;
                "rejected"
            }
            (409, Some("conflict")) if matching => "conflict",
            (429, Some("rate-limited")) => "rate-limited",
            (503, Some("unavailable")) => "unavailable",
            _ => "retry",
        })
    };
    Ok(json!({"status":submit().unwrap_or("draft-unavailable")}))
}
#[test]
fn idempotent_retry() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path();
    let mut payload = json!({"action":"send","id":"a".repeat(32),"body":"test"});
    assert_eq!(
        process(p, &payload, |_, _| bail!("offline")).unwrap()["status"],
        "retry"
    );
    payload["id"] = json!("b".repeat(32));
    assert_eq!(
        process(p, &payload, |id, _| {
            assert_eq!(id, "a".repeat(32));
            Ok((201, json!({"status":"sent","submissionId":id})))
        })
        .unwrap()["status"],
        "sent"
    );
    assert!(target(p)["draft"].is_null());
}
