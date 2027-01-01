use crate::cleanup::Locations;
use anyhow::Result;
use serde_json::json;
use std::{fs, path::Path};
use tempfile::TempDir;

fn fixture() -> Result<(TempDir, Locations)> {
    let tmp = tempfile::tempdir()?;
    let root = dunce::canonicalize(tmp.path())?;
    let paths = Locations {
        app: root.join("install"),
        user: root.join("home/local/Prombee"),
        home: root.join("home"),
        temp: root.join("temp"),
        auxiliary: vec![
            root.join("home/cache/prombee"),
            root.join("home/config/app.prombee.Prombee"),
        ],
    };
    for dir in [&paths.app, &paths.user, &paths.temp] {
        fs::create_dir_all(dir)?;
    }
    Ok((tmp, paths))
}

fn write(path: impl AsRef<Path>, content: impl AsRef<[u8]>) -> Result<()> {
    let path = path.as_ref();
    fs::create_dir_all(path.parent().unwrap())?;
    fs::write(path, content)?;
    Ok(())
}

#[test]
fn removes_old_and_current_data_but_keeps_exports_and_other_temp_files() -> Result<()> {
    let (_tmp, p) = fixture()?;
    let data = p.app.join("Prombee-data");
    let nested = data.join("nested/词集.txt");
    let external = p.home.join("export.txt");
    for path in [&nested, &external] {
        write(path, "Prombee TXT 1\ncontent")?;
    }
    write(
        data.join("library.json"),
        json!({"sets":[{"path":nested},{"path":external},{"path":data.join("../unrelated.txt")}]})
            .to_string(),
    )?;
    write(p.app.join("unrelated.txt"), "Prombee TXT 1\nother")?;
    write(data.join(".other.json.interrupted.tmp"), "old")?;
    write(p.user.join("data/floating.lock"), "")?;
    for dir in [
        "webview",
        "updates",
        "speech-models",
        "attachments",
        "recovery",
    ] {
        write(data.join(dir).join("artifact"), "old")?;
    }
    drop(prombee_storage::Library::open(&p.app.join("data"))?);
    for path in &p.auxiliary {
        write(path.join("cached"), "")?;
    }
    let locks = p.temp.join("prombee-file-locks");
    write(locks.join("a".repeat(64)), "")?;
    write(locks.join("keep"), "")?;
    write(p.temp.join("prombee-attachments-abc/file"), "")?;
    write(p.temp.join("_MEI_shared/cache"), "")?;
    p.clean()?;
    p.clean()?;
    for path in [
        &data,
        &p.user,
        &p.app.join("data"),
        &locks.join("a".repeat(64)),
        &p.temp.join("prombee-attachments-abc"),
    ] {
        assert!(!path.exists(), "{path:?}");
    }
    assert!(p.auxiliary.iter().all(|p| !p.exists()));
    assert!(external.exists() && p.app.join("unrelated.txt").exists());
    assert!(locks.join("keep").exists() && p.temp.join("_MEI_shared/cache").exists());
    Ok(())
}

#[test]
fn custom_directory_keeps_user_files_and_ignores_stale_pointers() -> Result<()> {
    let (_tmp, p) = fixture()?;
    let chosen = p.home.join("项目");
    write(chosen.join("library.json"), r#"{"sets":[]}"#)?;
    write(
        chosen.join("managed.TXT"),
        "\u{feff}Prombee TXT 1\r\nmanaged",
    )?;
    write(chosen.join("notes.txt"), "notes")?;
    write(chosen.join("updates"), "personal notes")?;
    write(chosen.join("other.json/keep"), "not a file")?;
    write(
        p.app.join("data-location.json"),
        json!({"path":chosen,"application":p.app}).to_string(),
    )?;
    let unrelated = p.home.join("unrelated");
    write(unrelated.join("updates/user.txt"), "keep")?;
    write(
        p.user.join("data-location.json"),
        json!({"path":unrelated}).to_string(),
    )?;
    p.clean()?;
    assert!(!chosen.join("managed.TXT").exists() && !chosen.join("library.json").exists());
    assert!(chosen.join("notes.txt").exists() && chosen.join("other.json/keep").exists());
    assert!(unrelated.join("updates/user.txt").exists());
    assert_eq!(
        fs::read_to_string(chosen.join("updates"))?,
        "personal notes"
    );
    assert!(!p.app.join("data-location.json").exists());
    Ok(())
}

#[test]
fn refused_cleanup_keeps_the_registry_and_location_record() -> Result<()> {
    let (_tmp, mut p) = fixture()?;
    p.user = p.home.clone();
    write(p.user.join("library.json"), r#"{"sets":[]}"#)?;
    write(
        p.app.join("data-location.json"),
        json!({"path":p.home}).to_string(),
    )?;
    assert!(p.clean().is_err());
    assert!(p.home.join("library.json").exists() && p.app.join("data-location.json").exists());
    Ok(())
}

#[test]
fn corrupt_records_cannot_select_home_or_app() -> Result<()> {
    let (_tmp, p) = fixture()?;
    for path in [&p.home, &p.app] {
        write(path.join("library.json"), r#"{"sets":[]}"#)?;
        write(
            path.join("data-location.json"),
            json!({"path":path}).to_string(),
        )?;
    }
    write(
        p.user.join("data-location.json"),
        json!({"path":p.home}).to_string(),
    )?;
    p.clean()?;
    assert!(p.home.join("library.json").exists() && p.app.join("library.json").exists());
    Ok(())
}

#[cfg(unix)]
#[test]
fn links_in_private_paths_registry_temp_and_ancestors_cannot_escape() -> Result<()> {
    use std::os::unix::fs::symlink;
    let (_tmp, p) = fixture()?;
    let target = p.home.join("external");
    write(target.join("library.json"), r#"{"sets":[]}"#)?;
    write(target.join("file.txt"), "Prombee TXT 1\nexternal")?;
    write(target.join("f".repeat(64)), "")?;
    symlink(&target, p.app.join("data"))?;
    symlink(&target, p.temp.join("prombee-file-locks"))?;
    symlink(&p.home, p.app.join("link"))?;
    write(
        p.user.join("data-location.json"),
        json!({"path":p.app.join("link/external")}).to_string(),
    )?;
    symlink(&target, p.user.join("nested"))?;
    symlink(&target, p.user.join("attachments"))?;
    write(
        p.user.join("library.json"),
        json!({"sets":[{"path":p.user.join("nested/file.txt")}]}).to_string(),
    )?;
    p.clean()?;
    assert!(p.app.join("data").symlink_metadata().is_err());
    assert_eq!(fs::read_dir(target)?.count(), 3);
    Ok(())
}

#[cfg(target_os = "linux")]
#[test]
fn system_install_reuses_xdg_registry_and_original_location_without_rewriting() -> Result<()> {
    use crate::linux::{installed, resolve};
    assert!(installed(Path::new("/usr/bin")) && installed(Path::new("/usr/local/bin")));
    let (_tmp, p) = fixture()?;
    assert!(!installed(&p.app));
    assert_eq!(resolve(&p.user)?, p.user.join("data"));
    let pointer = p.user.join("data-location.json");
    fs::remove_file(&pointer)?;
    write(p.user.join("library.json"), "{}")?;
    assert_eq!(resolve(&p.user)?, p.user);
    let selected = p.home.join("custom");
    fs::create_dir_all(&selected)?;
    let record = json!({"path":selected,"application":"/usr/share/prombee"}).to_string();
    write(&pointer, &record)?;
    assert_eq!(resolve(&p.user)?, selected);
    assert_eq!(fs::read_to_string(&pointer)?, record);
    write(&pointer, "invalid")?;
    assert!(resolve(&p.user).is_err());
    write(&pointer, json!({"path":p.home.join("missing")}).to_string())?;
    assert!(resolve(&p.user).is_err());
    assert!(!p.home.join("missing").exists());
    Ok(())
}

#[cfg(target_os = "linux")]
#[test]
fn isolated_launcher_and_uninstall() -> Result<()> {
    use std::{env, process::Command};
    const KEY: &str = "PROMBEE_TEST_PRIVATE_ROOT";
    if let Some(root) = env::var_os(KEY) {
        let root = Path::new(&root);
        let p = Locations::current()?;
        assert_eq!(p.app, root.join("install"));
        assert_eq!(p.home, root.join("home"));
        assert_eq!(p.temp, root.join("temp"));
        assert_eq!(p.user, root.join("xdg/prombee"));
        assert!(p.auxiliary.iter().all(|dir| dir.starts_with(root)));
        assert!(root.join("fixture-marker").is_file());
        let instance = crate::acquire()?;
        let data = crate::data_dir()?;
        assert_eq!(data, p.app.join("data"));
        drop(prombee_storage::Library::open(&data)?);
        let xdg = crate::linux::installed_data()?;
        assert_eq!(xdg, p.user.join("data"));
        drop(prombee_storage::Library::open(&xdg)?);
        drop(instance);
        crate::uninstall_data()?;
        assert!(!data.exists() && !p.user.exists());
        return Ok(());
    }
    let (_tmp, p) = fixture()?;
    let root = p.app.parent().unwrap();
    let exe = p.app.join("test-launcher");
    fs::copy(env::current_exe()?, &exe)?;
    write(root.join("fixture-marker"), "isolated")?;
    let status = Command::new(exe)
        .env_clear()
        .env(KEY, root)
        .env("HOME", &p.home)
        .env("TMPDIR", &p.temp)
        .env("XDG_DATA_HOME", root.join("xdg"))
        .args(["--exact", "tests::isolated_launcher_and_uninstall"])
        .status()?;
    assert!(status.success());
    Ok(())
}

#[cfg(windows)]
#[test]
fn multiple_editors_hold_the_installer_mutex() -> Result<()> {
    use windows_sys::{
        Win32::{
            Foundation::CloseHandle,
            System::Threading::{MUTEX_MODIFY_STATE, OpenMutexW},
        },
        core::w,
    };
    let first = crate::acquire()?;
    let second = crate::acquire()?;
    drop(first);
    // SAFETY: static NUL-terminated UTF-16 name; close the owned test handle.
    unsafe {
        let handle = OpenMutexW(MUTEX_MODIFY_STATE, 0, w!("Prombee.Desktop"));
        assert!(!handle.is_null());
        CloseHandle(handle);
    }
    drop(second);
    Ok(())
}
