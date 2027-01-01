use super::*;
use std::io::Cursor;
fn fixture(extra: &str) -> Result<Vec<u8>> {
    let mut zip = zip::ZipWriter::new(Cursor::new(vec![]));
    for path in ["am/final.mdl", "conf/model.conf", extra] {
        zip.start_file(
            format!("root/{path}"),
            zip::write::SimpleFileOptions::default(),
        )?;
        zip.write_all(b"fixture")?;
    }
    Ok(zip.finish()?.into_inner())
}
#[test]
fn archive_validation() -> Result<()> {
    for extra in ["missing", "../evil", "graph\\HCLG.fst"] {
        assert!(pack(Cursor::new(fixture(extra)?), vec![], None).is_err())
    }
    let mut bytes = vec![];
    pack(Cursor::new(fixture("graph/HCLG.fst")?), &mut bytes, None)?;
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(bytes.as_slice()));
    let mut paths = vec![];
    for entry in tar.entries()? {
        paths.push(entry?.path()?.to_path_buf())
    }
    assert!(paths.contains(&PathBuf::from("model/am")));
    assert!(paths.contains(&PathBuf::from("model/am/final.mdl")));
    Ok(())
}
#[test]
fn invalid_urls_and_settings() -> Result<()> {
    let d = tempfile::tempdir()?;
    let mut s = Speech::new(d.path());
    for url in [
        "file:///tmp/a.zip",
        "https://",
        "http://u:p@host/a",
        "http://host:65536",
        "https://model host/a",
        "https://host/a#bad",
    ] {
        assert!(
            s.action(&json!({"action":"downloadModel","model":"custom","url":url}))
                .is_err()
        )
    }
    assert_eq!(s.status()["customUrl"], "");
    assert!(s.archive("../../bad").is_err());
    s.action(&json!({"action":"selectModel","model":"ja"}))?;
    s.action(&json!({"action":"selectLanguage","language":"en"}))?;
    let v = Speech::new(d.path()).status();
    assert_eq!(v["model"], "ja");
    assert_eq!(v["language"], "en");
    Ok(())
}
#[test]
fn custom_download_and_restart() -> Result<()> {
    let d = tempfile::tempdir()?;
    let mut service = Speech::new(d.path());
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    let url = format!("http://{}/my%20model.zip", listener.local_addr()?);
    let bytes = fixture("graph/HCLG.fst")?;
    let server = thread::spawn(move || -> Result<()> {
        let (mut stream, _) = listener.accept()?;
        let mut buf = [0; 4096];
        let _ = stream.read(&mut buf)?;
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            bytes.len()
        )?;
        stream.write_all(&bytes)?;
        Ok(())
    });
    service.action(&json!({"action":"downloadModel","model":"custom","url":url}))?;
    for _ in 0..250 {
        let v = service.status();
        let state = &v["models"]["custom"]["state"];
        if state == "ready" || state == "error" {
            break;
        }
        thread::sleep(Duration::from_millis(20));
    }
    let v = service.status();
    assert_eq!(v["models"]["custom"]["state"], "ready", "{v}");
    server.join().unwrap()?;
    let restored = Speech::new(d.path()).status();
    assert_eq!(restored["models"]["custom"]["name"], "my model");
    assert_eq!(restored["models"]["custom"]["state"], "ready");
    Ok(())
}
