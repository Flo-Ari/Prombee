// Apache-2.0
#[cfg(target_arch = "wasm32")]
mod edge;

pub const REPO: u64 = 1447940903;
pub fn client_id(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

pub mod protocol {
    use serde::{Deserialize, Serialize};
    pub const LIMIT: usize = 100_000;
    pub const MINUTE: u64 = 60_000;
    pub fn origin(s: &str) -> bool {
        let Some(label) = s
            .strip_prefix("https://flo-ari-prombee-feedback.")
            .and_then(|s| s.strip_suffix(".workers.dev"))
        else {
            return false;
        };
        (1..=63).contains(&label.len())
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    }
    pub fn valid_id(s: &str) -> bool {
        s.len() == 32
            && s.bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    }
    pub fn parse(raw: &[u8]) -> Result<String, u16> {
        if raw.len() > LIMIT {
            return Err(413);
        }
        let mut v: serde_json::Value =
            serde_json::from_slice(raw.strip_prefix(b"\xef\xbb\xbf").unwrap_or(raw))
                .map_err(|_| 400u16)?;
        let obj = v.as_object_mut().filter(|o| o.len() == 1).ok_or(400u16)?;
        let Some(serde_json::Value::String(body)) = obj.remove("body") else {
            return Err(400);
        };
        if body.contains('\0')
            || body
                .trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
                .is_empty()
        {
            return Err(400);
        }
        if body.len() > 16384 {
            return Err(413);
        }
        Ok(body)
    }
    #[derive(Serialize, Deserialize, Debug)]
    pub struct Counter {
        bucket: u64,
        count: u32,
    }
    pub fn increment(
        counter: Option<Counter>,
        now: u64,
        duration: u64,
        max: u32,
    ) -> Result<Counter, u64> {
        let bucket = now / duration;
        let count = counter
            .filter(|c| c.bucket == bucket)
            .map_or(0, |c| c.count);
        if count >= max {
            Err((bucket + 1) * duration)
        } else {
            Ok(Counter {
                bucket,
                count: count + 1,
            })
        }
    }
    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn boundaries() {
            for raw in [
                br#"{"body":"\ud800"}"#.as_slice(),
                br#"{"body":"\u0000"}"#,
                br#"{"body":"\ufeff "}"#,
                br#"{"body":"x","repo":1}"#,
                b"\xff",
            ] {
                assert_eq!(parse(raw), Err(400))
            }
            for n in [16384, 16385] {
                let s = "\n".repeat(n - 1) + "x";
                let bytes = serde_json::to_vec(&serde_json::json!({"body":s})).unwrap();
                assert_eq!(parse(&bytes), if n == 16384 { Ok(s) } else { Err(413) })
            }
            assert_eq!(parse(&vec![0; LIMIT + 1]), Err(413));
        }
        #[test]
        fn identities() {
            assert!(origin("https://flo-ari-prombee-feedback.a-1.workers.dev"));
            for label in ["a.b", "-a", "a-", "A", &"a".repeat(64)] {
                assert!(!origin(&format!(
                    "https://flo-ari-prombee-feedback.{label}.workers.dev"
                )))
            }
            assert!(valid_id(&"a0".repeat(16)));
            assert!(!valid_id(&"F".repeat(32)));
            assert!(!crate::client_id("bad/id"));
        }
        #[test]
        fn buckets() {
            let full = || {
                Some(Counter {
                    bucket: 1,
                    count: 12,
                })
            };
            assert_eq!(increment(full(), 119999, MINUTE, 12).unwrap_err(), 120000);
            assert_eq!(increment(full(), 120000, MINUTE, 12).unwrap().count, 1);
        }
    }
}
