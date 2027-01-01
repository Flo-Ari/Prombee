use super::*;
fn releases() -> Value {
    json!([
        {"tag_name":"v9.8.7","body":"<!-- prombee-build: 2 -->","assets":[
            {"name":"Prombee-9.8.7-SHA256.txt","state":"uploaded"},
            {"name":"Prombee-9.8.7-Linux-Debian-all.deb","state":"uploaded"}
        ]},
        {"tag_name":"v9.8.9","assets":[]}
    ])
}
#[test]
fn stable_selection_and_gates() -> Result<()> {
    let mut releases = releases();
    let c = latest(&releases, "deb")?.unwrap();
    assert_eq!(c["build"], 2);
    assert_eq!(c["version"], "9.8.7");
    assert!(latest(&releases, "windows")?.is_none());
    releases[0]["prerelease"] = true.into();
    assert!(latest(&releases, "deb")?.is_none());
    assert_eq!(distribution_package_mode("ID_LIKE=\"rhel fedora\""), "rpm");
    assert_eq!(distribution_package_mode("ID=ubuntu"), "deb");
    assert_eq!(distribution_package_mode("ID=unknown"), "source");
    assert!(version_key("v1.2.3-beta").is_none());
    assert!(choose_asset(&["../../setup.exe"], "1.2.3", "windows").is_none());
    assert!(choose_asset(&["prombee-1.2.3-1.fc42.noarch.rpm"], "1.2.3", "rpm").is_some());
    let dir = tempfile::tempdir()?;
    let u = Updater::new(dir.path(), "source", 1);
    assert_eq!(u.action("startup")?["status"], "idle");
    for a in ["download", "install", "restart"] {
        assert!(u.action(a).is_err())
    }
    Ok(())
}
#[test]
fn verified_cache_offline_reuse_and_tamper_detection() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let p = dir.path();
    let u = Updater::new(p, "deb", 1);
    let candidate = latest(&releases(), "deb")?.unwrap();
    let name = field(&candidate, "name")?;
    u.0.state.lock().unwrap().candidate = candidate.clone();
    let manifest = format!("{:x}  {name}", Sha256::digest(b"package"));
    let response = |body| Ok(ureq::Response::new(200, "OK", body)?);
    assert!(
        u.0.cache_package(&manifest, || response("corrupt"))
            .is_err()
    );
    assert!(!u.0.cache.join(name).exists());
    u.0.cache_package(&manifest, || response("package"))?;
    assert_eq!(u.snapshot()["status"], "ready");
    let restored = Updater::new(p, "deb", 1);
    assert_eq!(restored.snapshot()["status"], "available");
    assert!(restored.action("install").is_err());
    restored.0.refresh_with(|| bail!("offline"))?;
    assert_eq!(restored.snapshot()["status"], "ready");
    assert_eq!(restored.snapshot()["lastError"], "offline");
    restored.0.refresh_with(|| Ok(releases()))?;
    assert_eq!(restored.snapshot()["cached"], true);
    fs::write(restored.0.verify()?, "tampered")?;
    assert!(restored.0.install().is_err());
    fs::write(restored.0.cache.join("user.txt"), "keep")?;
    restored.0.refresh_with(|| Ok(json!([])))?;
    assert!(!restored.0.cache.join(name).exists());
    assert!(restored.0.cache.join("user.txt").exists());
    assert_eq!(restored.snapshot()["status"], "current");
    Ok(())
}
#[cfg(unix)]
#[test]
fn restart_preserves_data_directory() -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir()?;
    let root = dir.path();
    let target = root.join("launch me");
    let data = root.join("data folder");
    fs::create_dir(&data)?;
    fs::write(
        &target,
        "#!/bin/sh\nprintf '%s' \"$PROMBEE_DATA_DIR\" > \"$2/marker\"\n",
    )?;
    fs::set_permissions(&target, fs::Permissions::from_mode(0o700))?;
    let output = Command::new("/bin/sh")
        .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/src/restart.sh"))
        .arg("99999999")
        .arg(&target)
        .arg("")
        .arg(&data)
        .output()?;
    assert!(output.status.success());
    assert_eq!(
        fs::read_to_string(data.join("marker"))?,
        data.to_string_lossy()
    );
    Ok(())
}
