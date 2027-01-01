// Apache-2.0
use feedback::{REPO, client_id};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use serde_json::{Value, json};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

type Result<T> = std::result::Result<T, &'static str>;

fn verify(
    client: &str,
    jwt: &str,
    mut send: impl FnMut(&str, &str, &str, Option<Value>, u16) -> Result<Value>,
) -> Result<u64> {
    let perms = json!({"issues":"write","metadata":"read"});
    let app = send("GET", "/app", jwt, None, 200)?;
    if app["owner"]["login"] != "Flo-Ari"
        || app["client_id"] != client
        || app["permissions"] != perms
    {
        return Err("Unexpected app identity or permissions");
    }
    let installations = send("GET", "/app/installations?per_page=2", jwt, None, 200)?;
    let Some([item]) = installations.as_array().map(Vec::as_slice) else {
        return Err("Expected one installation");
    };
    let id = item["id"]
        .as_u64()
        .filter(|n| (1..=9007199254740991).contains(n))
        .ok_or("Invalid installation ID")?;
    if item["account"]["login"] != "Flo-Ari"
        || item["repository_selection"] != "selected"
        || !item["suspended_at"].is_null()
        || item["permissions"] != perms
    {
        return Err("Invalid installation scope or state");
    }
    // Deliberately omit repository_ids to audit the entire installation.
    let grant = send(
        "POST",
        &format!("/app/installations/{id}/access_tokens"),
        jwt,
        Some(json!({"permissions":{"metadata":"read"}})),
        201,
    )?;
    let token = grant["token"]
        .as_str()
        .filter(|s| s.starts_with("ghs_"))
        .ok_or("Invalid verification token")?;
    let result = send(
        "GET",
        "/installation/repositories?per_page=2",
        token,
        None,
        200,
    );
    send("DELETE", "/installation/token", token, None, 204)?;
    let result = result?;
    if result["total_count"] != 1
        || result["repositories"].as_array().map(Vec::len) != Some(1)
        || result["repositories"][0]["id"] != REPO
        || result["repositories"][0]["full_name"] != "Flo-Ari/Prombee"
    {
        return Err("Must select only Flo-Ari/Prombee");
    }
    Ok(id)
}

fn run() -> Result<u64> {
    let args: Vec<_> = std::env::args().collect();
    let [_, client, file] = args.as_slice() else {
        return Err("Usage: verify-installation <public-client-id> <private-key-file>");
    };
    if !client_id(client) {
        return Err("Invalid client ID");
    }
    let key = EncodingKey::from_rsa_pem(&std::fs::read(file).map_err(|_| "Cannot read key")?)
        .map_err(|_| "Invalid key")?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Invalid clock")?
        .as_secs();
    let jwt = encode(
        &Header::new(Algorithm::RS256),
        &json!({"iss":client,"iat":now-60,"exp":now+300}),
        &key,
    )
    .map_err(|_| "Signing failed")?;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(10)))
        .build()
        .into();
    verify(client, &jwt, |method, path, token, payload, status| {
        let req = ureq::http::Request::builder()
            .method(method)
            .uri(format!("https://api.github.com{path}"))
            .header("Authorization", format!("Bearer {token}"))
            .header("Accept", "application/vnd.github+json")
            .header("Content-Type", "application/json")
            .header("User-Agent", "Prombee-Feedback/1.0")
            .header("X-GitHub-Api-Version", "2026-03-10")
            .body(payload.map(|v| v.to_string()).unwrap_or_default())
            .map_err(|_| "Invalid request")?;
        let mut res = agent.run(req).map_err(|_| "GitHub request failed")?;
        if res.status().as_u16() != status {
            return Err("Unexpected GitHub status");
        }
        if status == 204 {
            return Ok(Value::Null);
        }
        res.body_mut()
            .read_json()
            .map_err(|_| "Invalid GitHub response")
    })
}
fn main() {
    match run() {
        Ok(id) => println!("Verified Flo-Ari/Prombee only. GitHub installation ID: {id}"),
        Err(msg) => {
            eprintln!("{msg}");
            std::process::exit(1)
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checks_scope_and_revokes_even_on_failure() {
        for case in [
            "ok",
            "extra",
            "multiple",
            "all",
            "other",
            "offline",
            "suspended",
            "wrong_id",
        ] {
            let mut calls = 0;
            let perms = json!({"issues":"write","metadata":"read"});
            let mut app =
                json!({"owner":{"login":"Flo-Ari"},"client_id":"fixture","permissions":perms});
            if case == "extra" {
                app["permissions"]["contents"] = json!("write")
            }
            let mut item = json!({"id":23,"account":{"login":"Flo-Ari"},"repository_selection":"selected","permissions":perms});
            if case == "all" {
                item["repository_selection"] = json!("all")
            }
            if case == "suspended" {
                item["suspended_at"] = json!("today")
            }
            let result = verify("fixture", "jwt", |method, path, token, data, status| {
                calls += 1;
                assert_eq!(token, if calls <= 3 { "jwt" } else { "ghs_fixture" });
                match (method, path, status) {
                    ("GET", "/app", 200) => Ok(app.clone()),
                    ("GET", "/app/installations?per_page=2", 200) => Ok(if case == "multiple" {
                        json!([item, item])
                    } else {
                        json!([item])
                    }),
                    ("POST", "/app/installations/23/access_tokens", 201) => {
                        assert_eq!(data, Some(json!({"permissions":{"metadata":"read"}})));
                        Ok(json!({"token":"ghs_fixture"}))
                    }
                    ("GET", "/installation/repositories?per_page=2", 200) => {
                        if case == "offline" {
                            return Err("offline");
                        }
                        let mut repos =
                            vec![json!({"id":1447940903,"full_name":"Flo-Ari/Prombee"})];
                        if case == "other" {
                            repos.push(json!({"id":23}))
                        }
                        if case == "wrong_id" {
                            repos[0]["id"] = json!(99)
                        }
                        Ok(json!({"total_count":repos.len(),"repositories":repos}))
                    }
                    ("DELETE", "/installation/token", 204) => Ok(Value::Null),
                    _ => panic!("unexpected call"),
                }
            });
            assert_eq!(result.ok(), (case == "ok").then_some(23), "{case}");
            assert_eq!(
                calls,
                match case {
                    "extra" => 1,
                    "multiple" | "suspended" | "all" => 2,
                    _ => 5,
                }
            );
        }
    }
}
