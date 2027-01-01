// Apache-2.0
use crate::{REPO, client_id, protocol::*};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD as URL64},
};
use futures_util::StreamExt;
use js_sys::{Reflect, Uint8Array, futures::JsFuture};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{cell::RefCell, collections::HashSet};
use wasm_bindgen::{JsCast, JsValue};
use worker::*;

const ISSUE: &str = "/repos/Flo-Ari/Prombee/issues/27";
const BACKOFF: &str = "v2:github-retry-after";
fn now() -> u64 {
    js_sys::Date::now() as u64
}
fn setting(env: &Env, key: &str) -> String {
    env.var(key).map(|v| v.to_string()).unwrap_or_default()
}
fn reply(code: u16, value: Value) -> Result<Response> {
    let r = Response::from_json(&value)?.with_status(code);
    r.headers().set("Cache-Control", "no-store")?;
    Ok(r)
}
fn empty(code: u16) -> Result<Response> {
    reply(code, json!({}))
}
fn receipt(id: &str, code: u16, status: &str) -> Result<Response> {
    reply(code, json!({"submissionId":id,"status":status}))
}
fn limited(until: u64) -> Result<Response> {
    let r = reply(429, json!({"status":"rate-limited"}))?;
    r.headers().set(
        "Retry-After",
        &until
            .saturating_sub(now())
            .div_ceil(1000)
            .max(1)
            .to_string(),
    )?;
    Ok(r)
}

#[event(fetch)]
pub async fn main(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    match route(req, env).await {
        Ok(r) => Ok(r),
        Err(_) => reply(503, json!({"status":"retry"})),
    }
}
async fn route(mut req: Request, env: Env) -> Result<Response> {
    let url = req.url()?;
    let health = url.path() == "/v2/healthz";
    if url.query().is_some_and(|s| !s.is_empty())
        || (!health && url.path() != "/v2/apps/prombee/feedback")
    {
        return empty(404);
    }
    if req.method() != if health { Method::Get } else { Method::Post } {
        return empty(405);
    }
    let host = setting(&env, "FEEDBACK_ORIGIN");
    if !origin(&host) {
        return empty(503);
    }
    if url.origin().ascii_serialization() != host {
        return empty(404);
    }
    let install = setting(&env, "GITHUB_INSTALLATION_ID");
    if setting(&env, "FEEDBACK_ANONYMOUS_ENABLED") != "true"
        || !client_id(&setting(&env, "GITHUB_APP_CLIENT_ID"))
        || setting(&env, "GITHUB_APP_PRIVATE_KEY").is_empty()
        || install.is_empty()
        || install.starts_with('0')
        || !install.bytes().all(|b| b.is_ascii_digit())
    {
        return reply(503, json!({"status":"unavailable"}));
    }
    if health {
        return reply(200, json!({"status":"ok"}));
    }
    let h = req.headers();
    let id = h.get("Idempotency-Key")?.unwrap_or_default();
    if h.has("Authorization")? || h.has("Cookie")? || !valid_id(&id) {
        return empty(400);
    }
    if !h
        .get("Content-Type")?
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or_default()
        .eq_ignore_ascii_case("application/json")
    {
        return empty(415);
    }
    let ip = h
        .get("CF-Connecting-IP")?
        .unwrap_or_else(|| "unknown".into());
    if !env
        .rate_limiter("FEEDBACK_REQUESTS")?
        .limit(format!("anonymous:{ip}"))
        .await?
        .success
    {
        return limited(now() + MINUTE);
    }
    if h.get("Content-Length")?
        .and_then(|v| v.parse::<f64>().ok())
        .is_some_and(|n| n > LIMIT as f64)
    {
        return empty(413);
    }
    let Ok(mut stream) = req.stream() else {
        return empty(400);
    };
    let mut raw = Vec::new();
    while let Some(chunk) = stream.next().await {
        let Ok(chunk) = chunk else { return empty(400) };
        if raw.len() + chunk.len() > LIMIT {
            return empty(413);
        }
        raw.extend(chunk);
    }
    let body = match parse(&raw) {
        Ok(s) => s,
        Err(code) => return empty(code),
    };
    let mut init = RequestInit::new();
    init.with_method(Method::Post).with_body(Some(body.into()));
    let internal = Request::new_with_init(&format!("https://ledger/{id}"), &init)?;
    env.durable_object("FEEDBACK")?
        .get_by_name(ISSUE)?
        .fetch_with_request(internal)
        .await
}

fn crypto() -> Result<web_sys::Crypto> {
    Ok(Reflect::get(&js_sys::global(), &"crypto".into())?.unchecked_into())
}
// Storage records must remain plain JS objects, not serde-wasm-bindgen Maps.
fn plain(v: &Value) -> Result<JsValue> {
    Ok(v.serialize(&serde_wasm_bindgen::Serializer::json_compatible())?)
}
async fn assertion(env: &Env) -> Result<String> {
    let pem = setting(env, "GITHUB_APP_PRIVATE_KEY");
    let data = pem
        .trim()
        .strip_prefix("-----BEGIN PRIVATE KEY-----")
        .and_then(|s| s.strip_suffix("-----END PRIVATE KEY-----"))
        .ok_or("PKCS8")?;
    let der = STANDARD
        .decode(data.split_whitespace().collect::<String>())
        .map_err(|_| "PKCS8")?;
    let subtle = crypto()?.subtle();
    let alg = "RSASSA-PKCS1-v1_5";
    let key = JsFuture::from(subtle.import_key_with_object(
        "pkcs8",
        &Uint8Array::from(der.as_slice()),
        &plain(&json!({"name":alg,"hash":"SHA-256"}))?.unchecked_into(),
        false,
        &plain(&json!(["sign"]))?,
    )?)
    .await?;
    let seconds = now() / 1000;
    let claims =
        json!({"iss":setting(env,"GITHUB_APP_CLIENT_ID"),"iat":seconds-60,"exp":seconds+540});
    let msg = format!(
        "{}.{}",
        URL64.encode(br#"{"alg":"RS256"}"#),
        URL64.encode(claims.to_string())
    );
    let signature = JsFuture::from(subtle.sign_with_str_and_u8_array(
        alg,
        &key.unchecked_into(),
        msg.as_bytes(),
    )?)
    .await?;
    Ok(format!(
        "{msg}.{}",
        URL64.encode(Uint8Array::new(&signature).to_vec())
    ))
}
async fn github(path: &str, token: &str, payload: Option<Value>) -> Result<Response> {
    let h = Headers::new();
    h.set("Authorization", &format!("Bearer {token}"))?;
    h.set("Accept", "application/vnd.github+json")?;
    h.set("Content-Type", "application/json")?;
    h.set("User-Agent", "Prombee-Feedback/2.0")?;
    h.set("X-GitHub-Api-Version", "2026-03-10")?;
    let mut init = RequestInit::new();
    init.with_headers(h).with_redirect(RequestRedirect::Manual);
    if let Some(v) = payload {
        init.with_method(Method::Post)
            .with_body(Some(v.to_string().into()));
    }
    let req = Request::new_with_init(&format!("https://api.github.com{path}"), &init)?;
    Fetch::Request(req)
        .send_with_signal(&web_sys::AbortSignal::timeout_with_u32(10000).into())
        .await
}

#[durable_object]
pub struct FeedbackLedger {
    state: State,
    env: Env,
    active: RefCell<HashSet<String>>,
}
impl DurableObject for FeedbackLedger {
    fn new(state: State, env: Env) -> Self {
        Self {
            state,
            env,
            active: RefCell::default(),
        }
    }
    async fn fetch(&self, mut req: Request) -> Result<Response> {
        let path = req.path();
        let id = path.trim_start_matches('/');
        if self.state.id().name().as_deref() != Some(ISSUE)
            || req.method() != Method::Post
            || !valid_id(id)
        {
            return empty(404);
        }
        let body = String::from_utf8(req.bytes().await?).map_err(|_| "invalid UTF-8")?;
        self.submit(id, &body).await
    }
}
impl FeedbackLedger {
    async fn retry_at(&self) -> Result<u64> {
        Ok(self.state.storage().get(BACKOFF).await?.unwrap_or_default())
    }
    async fn backoff(&self, r: &Response) -> Result<u64> {
        if !matches!(r.status_code(), 403 | 429) {
            return Ok(0);
        }
        let h = r.headers();
        let seconds = |name: &str| -> Result<u64> {
            Ok(h.get(name)?
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or_default()
                .saturating_mul(1000))
        };
        let reset = if h.get("X-RateLimit-Remaining")?.as_deref() == Some("0") {
            seconds("X-RateLimit-Reset")?
        } else {
            0
        };
        let delay = seconds("Retry-After")?;
        let until = now()
            .saturating_add(if delay > 0 { delay } else { MINUTE })
            .max(reset)
            .max(self.retry_at().await?);
        self.state.storage().put(BACKOFF, until).await?;
        Ok(until)
    }
    async fn token(&self) -> Result<String> {
        let install = setting(&self.env, "GITHUB_INSTALLATION_ID");
        let mut r = github(
            &format!("/app/installations/{install}/access_tokens"),
            &assertion(&self.env).await?,
            Some(json!({"repository_ids":[REPO],"permissions":{"issues":"write"}})),
        )
        .await?;
        if r.status_code() != 201 {
            self.backoff(&r).await?;
            return Err("authorization unavailable".into());
        }
        r.json::<Value>().await?["token"]
            .as_str()
            .filter(|s| s.starts_with("ghs_"))
            .map(String::from)
            .ok_or_else(|| "invalid token".into())
    }
    async fn save(&self, key: &str, op: &Value) -> Result<()> {
        self.state.storage().put_raw(key, plain(op)?).await
    }
    async fn submit(&self, id: &str, body: &str) -> Result<Response> {
        let key = format!("v2:operation:{id}");
        let hash = format!("{:x}", Sha256::digest(body.as_bytes()));
        let store = self.state.storage();
        // Only storage awaits until reservation. DO input gates serialize these reads,
        // and a single multi-key put commits the operation and budgets atomically.
        let mut op = match store.get::<Value>(&key).await? {
            Some(v) if v["hash"] != hash => return receipt(id, 409, "conflict"),
            Some(v) if v["status"] == "sent" => return receipt(id, 200, "sent"),
            Some(v) if v["status"] == "rejected" => return receipt(id, 422, "rejected"),
            Some(v) => v,
            None => json!({"hash":hash,"status":"ready","marker":crypto()?.random_uuid()}),
        };
        if self.active.borrow().contains(id) {
            return receipt(id, 202, "retry");
        }
        let time = now();
        let recovering = op["status"] == "pending";
        if recovering {
            if op["nextCheck"].as_u64().unwrap_or_default() > time {
                return receipt(id, 202, "retry");
            }
            op["nextCheck"] = json!(time + 5000);
        } else if op["status"] != "ready" {
            return receipt(id, 503, "retry");
        }
        let mut until = self.retry_at().await?;
        if until > time {
            return limited(until);
        }
        until = 0;
        let limits: &[(&str, u64, u32)] = if recovering {
            &[("lookup", MINUTE, 12)]
        } else {
            &[("minute", MINUTE, 12), ("day", 86400000, 60)]
        };
        let mut batch = json!({&key:&op});
        for &(name, duration, max) in limits {
            let k = format!("v2:rate:{name}");
            match increment(store.get(&k).await?, time, duration, max) {
                Ok(counter) => batch[k] = json!(counter),
                Err(end) => until = until.max(end),
            }
        }
        if until > 0 {
            return limited(until);
        }
        store
            .put_multiple_raw(plain(&batch)?.unchecked_into())
            .await?;
        self.active.borrow_mut().insert(id.into());
        let result = self.deliver(&key, id, body, op).await;
        self.active.borrow_mut().remove(id);
        if result.is_ok() {
            return result;
        }
        let retry = self.retry_at().await?;
        if retry > now() {
            return limited(retry);
        }
        let pending = store
            .get::<Value>(&key)
            .await?
            .is_some_and(|v| v["status"] == "pending");
        receipt(id, if pending { 202 } else { 503 }, "retry")
    }
    async fn finish(
        &self,
        key: &str,
        id: &str,
        op: &Value,
        code: u16,
        status: &str,
    ) -> Result<Response> {
        self.save(key, &json!({"hash":op["hash"],"status":status}))
            .await?;
        receipt(id, code, status)
    }
    async fn deliver(&self, key: &str, id: &str, body: &str, mut op: Value) -> Result<Response> {
        let token = self.token().await?;
        let marker = format!(
            "<!-- prombee-feedback-v2:{} -->\n\n",
            op["marker"].as_str().ok_or("marker")?
        );
        let comments = format!("{ISSUE}/comments");
        if op["status"] == "pending" {
            let started = op["started"].as_u64().ok_or("started")?;
            let since = js_sys::Date::new(&JsValue::from_f64(started as f64 - 300000.))
                .to_iso_string()
                .as_string()
                .ok_or("date")?;
            let page = op["page"].as_u64().ok_or("page")?;
            let query = format!(
                "since={}Z&page={page}&per_page=100",
                since[..19].replace(':', "%3A")
            );
            let mut r = github(&format!("{comments}?{query}"), &token, None).await?;
            let retry = self.backoff(&r).await?;
            if retry > 0 {
                return limited(retry);
            }
            if r.status_code() != 200 {
                return receipt(id, 202, "retry");
            }
            let rows: Vec<Value> = r.json().await?;
            if rows
                .iter()
                .any(|v| v["body"].as_str().is_some_and(|s| s.starts_with(&marker)))
            {
                return self.finish(key, id, &op, 200, "sent").await;
            }
            let link = r.headers().get("Link")?.unwrap_or_default();
            let next = link
                .split(';')
                .skip(1)
                .any(|s| s.trim_start().starts_with("rel=\"next\""));
            op["page"] = json!(if next { page + 1 } else { 1 });
            self.save(key, &op).await?;
            return receipt(id, 202, "retry");
        }
        // A lost response must leave a durable pending record. Never repeat
        // the POST unless GitHub explicitly refused the original request.
        let pending = json!({
            "hash": op["hash"], "marker": op["marker"],
            "status": "pending", "started": now(), "page": 1
        });
        self.save(key, &pending).await?;
        let r = github(
            &comments,
            &token,
            Some(json!({"body":format!("{marker}{body}")})),
        )
        .await?;
        match r.status_code() {
            201 => self.finish(key, id, &op, 201, "sent").await,
            401 | 403 | 429 => {
                let retry = self.backoff(&r).await?;
                self.save(key, &op).await?;
                if retry > 0 {
                    limited(retry)
                } else {
                    receipt(id, 503, "retry")
                }
            }
            400 | 404 | 410 | 422 => self.finish(key, id, &op, 422, "rejected").await,
            _ => receipt(id, 202, "retry"),
        }
    }
}
