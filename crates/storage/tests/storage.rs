use anyhow::Result;
use prombee_storage::*;
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tempfile::tempdir;

fn active(lib: &Library) -> Result<PathBuf> {
    let r = lib.snapshot()?;
    let e = r["sets"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["id"] == r["active"])
        .unwrap();
    Ok(e["path"].as_str().unwrap().into())
}
fn common() -> Value {
    json!({"id":"common","name":"常用","nodes":[{"id":"a","kind":"item","html":"收藏","level":1}],"defaultListType":"ordered","defaultsVersion":2})
}
#[test]
fn txt_rich_external_and_validation() -> Result<()> {
    let mut s = seed();
    let rich = "<div>中文 &amp; 🐝</div><strong> 加粗<br>第二行 </strong><em>斜体</em>";
    s["documents"][0]["nodes"][0]["html"] = json!(rich);
    s["documents"][0]["nodes"][1]["html"] = json!("| 内容<br>@node {}<br>尾行");
    let text = encode_workspace(&s, 88, None)?;
    assert!(text.contains("| 中文 & 🐝\n|  **加粗**\n| **第二行** *斜体*"));
    assert_eq!(decode_workspace(&text)?["state"], s);
    let edit = text
        .replace("| 中文", "| 外部 <标签>")
        .replace("@node {", "@node {\"excluded\":true,");
    let p = decode_workspace(&edit)?;
    let node = &p["state"]["documents"][0]["nodes"][0];
    assert!(node.get("excluded").is_none());
    assert!(
        node["html"]
            .as_str()
            .unwrap()
            .starts_with("外部 &lt;标签&gt;")
    );
    for (k, v) in [
        ("raw", json!(1)),
        ("level", json!(7)),
        ("kind", json!("other")),
        ("listType", json!("toggle")),
    ] {
        let mut invalid = s.clone();
        invalid["documents"][0]["nodes"][0][k] = v;
        assert!(!valid(&invalid))
    }
    for text in [
        "| stray",
        "@unknown {}",
        "@node {}",
        "@settings {\"revision\":-1,\"state\":{}}",
    ] {
        assert!(decode_workspace(&format!("{MAGIC}\n{text}")).is_err())
    }
    Ok(())
}
#[test]
fn plain_utf16_and_bom_and_size_limit() -> Result<()> {
    let dir = tempdir()?;
    let path = dir.path().join("legacy.TXT");
    let mut lib = Library::open(dir.path())?;
    let text = "\u{feff}第一行\r\n<code> 🐝\r\n";
    for bytes in [
        text.as_bytes().to_vec(),
        text.encode_utf16().flat_map(u16::to_be_bytes).collect(),
        text.encode_utf16().flat_map(u16::to_le_bytes).collect(),
    ] {
        fs::write(&path, &bytes)?;
        lib.open_file(&path)?;
        let s = lib.load()?;
        assert_eq!(
            s["documents"][0]["nodes"][0]["html"],
            "第一行<br>&lt;code&gt; 🐝"
        );
        assert_eq!(fs::read(&path)?, bytes);
    }
    fs::File::create(&path)?.set_len(MAX_SIZE as u64 + 1)?;
    assert!(lib.load().is_err());
    fs::write(&path, "Prombee TXT 1\n@bad {}\n")?;
    assert!(lib.open_file(&path).is_err());
    assert!(lib.save(&seed()).is_err());
    assert_eq!(fs::read_to_string(path)?, "Prombee TXT 1\n@bad {}\n");
    Ok(())
}
#[test]
fn stale_writes_retries_receipts_and_switch() -> Result<()> {
    let d = tempdir()?;
    let mut a = Library::open(d.path())?;
    let mut b = Library::open(d.path())?;
    let mut s = a.load()?;
    let p = b.load_package(None)?;
    let mut req = json!({"state":p["state"],"baseRevision":0,"baseFingerprint":p["fingerprint"],"writeId":"retry"});
    req["state"]["documents"][0]["copied"] = json!(true);
    req["state"]["documents"][0]["copiedAt"] = json!(123);
    assert_eq!(b.save_package(&req)?["revision"], 1);
    assert_eq!(b.save_package(&req)?["revision"], 1);
    assert!(a.save(&s).unwrap_err().is::<ConflictError>());
    a.load()?;
    b.new_set()?;
    s["size"] = json!(23);
    a.save(&s)?;
    let original = a.load_package(p["set"]["id"].as_str())?;
    assert_eq!(original["state"]["size"], 23);
    assert_eq!(original["state"]["documents"][0]["copiedAt"], 123);
    assert_eq!(b.load()?["size"], 14);
    let path = active(&b)?;
    fs::write(&path, fs::read_to_string(&path)?.replace("整体", "外部"))?;
    assert!(b.save(&s).unwrap_err().is::<ConflictError>());
    Ok(())
}
#[test]
fn common_legacy_dedup_and_session() -> Result<()> {
    let d = tempdir()?;
    let mut s = seed();
    s["common"] = common();
    let original = serde_json::to_vec(&json!({"revision":9,"state":s}))?;
    fs::write(d.path().join("workspace.json"), &original)?;
    let mut lib = Library::open(d.path())?;
    assert_eq!(lib.load_package(None)?["revision"], 9);
    let path = d.path().join("copy.txt");
    fs::write(&path, encode_workspace(&s, 0, None)?)?;
    lib.open_file(&path)?;
    let mut loaded = lib.load()?;
    assert_eq!(loaded["common"]["nodes"].as_array().unwrap().len(), 1);
    assert_eq!(loaded["common"]["nodes"][0]["listType"], "ordered");
    loaded["common"]["nodes"] = json!([]);
    loaded["common"]["attachments"] = json!([{"id":"session","temporary":true},{"id":"keep"}]);
    lib.save(&loaded)?;
    assert!(!fs::read_to_string(&path)?.contains("@common"));
    assert!(!fs::read_to_string(d.path().join(COMMON_FILE))?.contains("session"));
    lib.new_set()?;
    assert_eq!(
        lib.load()?["common"]["attachments"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let common = Library::open(d.path())?.load()?["common"].clone();
    assert_eq!(common["attachments"], json!([{"id":"keep"}]));
    assert_eq!(common["nodes"], json!([]));
    assert_eq!(common["defaultsVersion"], 2);
    assert_eq!(fs::read(d.path().join("workspace.json"))?, original);
    Ok(())
}
#[test]
fn shared_conflict_preserves_both_files() -> Result<()> {
    let d = tempdir()?;
    let mut a = Library::open(d.path())?;
    let mut b = Library::open(d.path())?;
    let mut s = a.load()?;
    let source = active(&a)?;
    let bytes = fs::read(&source)?;
    b.new_set()?;
    let mut t = b.load()?;
    t["common"] = common();
    b.save(&t)?;
    s["common"]["name"] = json!("过期");
    assert!(a.save(&s).unwrap_err().is::<ConflictError>());
    assert_eq!(fs::read(source)?, bytes);
    assert_eq!(a.load()?["common"], common());
    Ok(())
}
#[test]
fn groups_move_rename_and_remove() -> Result<()> {
    let d = tempdir()?;
    let folder = tempdir()?;
    let mut l = Library::open(d.path())?;
    let r = l.action(&json!({"action":"createGroup","name":"组"}))?;
    let g = &r["groups"][1]["id"];
    l.action(&json!({"action":"pinGroup","id":g}))?;
    l.action(&json!({"action":"reorderGroups","ids":[g,"ungrouped"]}))?;
    assert!(
        l.action(&json!({"action":"reorderGroups","ids":[g,g]}))
            .is_err()
    );
    assert!(
        l.action(&json!({"action":"deleteGroup","id":"ungrouped"}))
            .is_err()
    );
    let r =
        l.action(&json!({"action":"createSet","name":"新建.TXT","folder":d.path(),"groupId":g}))?;
    assert_eq!(r["groups"][0]["pinned"], true);
    let original = active(&l)?;
    let bytes = fs::read(&original)?;
    l.action(&json!({"action":"moveSet","folder":folder.path()}))?;
    assert!(!original.exists());
    let path = folder.path().join("改名.txt");
    fs::write(&path, "existing")?;
    assert!(
        l.action(&json!({"action":"renameSet","name":"改名"}))
            .is_err()
    );
    assert_eq!(fs::read_to_string(&path)?, "existing");
    fs::remove_file(&path)?;
    l.action(&json!({"action":"renameSet","name":"改名"}))?;
    assert_eq!(active(&l)?, path);
    let r = l.action(&json!({"action":"deleteGroup","id":g}))?;
    assert_eq!(r["sets"][1]["groupId"], "ungrouped");
    l.action(&json!({"action":"deleteSet"}))?;
    assert_eq!(fs::read(path)?, bytes);
    Ok(())
}
#[test]
fn registry_migration_and_pending_rename() -> Result<()> {
    let d = tempdir()?;
    let l = Library::open(d.path())?;
    let mut r = l.snapshot()?;
    let old = active(&l)?;
    r["version"] = json!(1);
    r["projects"] = json!([{"id":"old","name":"项目"}]);
    r["trash"] = json!([{"trashPath":"archive"}]);
    r["sets"][0]["projectId"] = json!("old");
    let bytes = serde_json::to_vec(&r)?;
    fs::write(d.path().join("library.json"), &bytes)?;
    let l = Library::open(d.path())?;
    assert_eq!(fs::read(d.path().join("library-v1-backup.json"))?, bytes);
    let target = d.path().join("恢复.txt");
    fs::rename(&old, &target)?;
    fs::write(
        d.path().join(".rename-pending.json"),
        serde_json::to_vec(&json!({"old":old,"target":target,"id":r["active"]}))?,
    )?;
    assert_eq!(active(&l)?, target);
    let p = l.load_package(None)?;
    assert_eq!(p["set"]["groupId"], "old");
    assert_eq!(p["set"]["name"], "恢复");
    assert_eq!(p["set"]["id"], r["active"]);
    Ok(())
}
#[test]
fn recovery_and_backup_never_overwrite() -> Result<()> {
    let d = tempdir()?;
    let mut l = Library::open(d.path())?;
    let mut s = l.load()?;
    s["common"] = common();
    l.save(&s)?;
    let old = active(&l)?;
    let backup = l.backup()?;
    fs::write(&old, "external")?;
    s["font"] = json!("unsaved");
    let draft = l.recovery(&s)?;
    assert_eq!(read_workspace(&draft)?["state"], s);
    assert!(l.save_as(&old, &s).is_err());
    l.save_as(&d.path().join("draft"), &s)?;
    assert_eq!(l.load()?, s);
    assert_eq!(fs::read_to_string(old)?, "external");
    l.restore(&backup, &d.path().join("restore.txt"))?;
    assert_eq!(l.load()?["common"], common());
    assert!(l.recovery(&json!({})).is_err());
    Ok(())
}
#[test]
fn paths_precedence() -> Result<()> {
    let app = tempdir()?;
    let user = tempdir()?;
    let explicit = tempdir()?;
    let resolve = |p: Option<&Path>| resolve_data_folder(app.path(), user.path(), p, true);
    let old = app.path().join("Prombee-data");
    fs::create_dir(&old)?;
    fs::write(old.join("library.json"), "{}")?;
    assert_eq!(resolve(None)?, dunce::canonicalize(old)?);
    let chosen = resolve(Some(explicit.path()))?;
    assert_eq!(resolve(None)?, chosen);
    drop(explicit);
    assert!(resolve(None).is_err());
    Ok(())
}

#[test]
fn save_as_updates_unsaved_shared_edits_once() -> Result<()> {
    let d = tempdir()?;
    let mut lib = Library::open(d.path())?;
    let mut s = lib.load()?;
    s["common"] = common();
    lib.save(&s)?;
    s["common"]["nodes"][0]["html"] = json!("修改收藏");
    lib.save_as(&d.path().join("recover.txt"), &s)?;
    assert_eq!(lib.load()?, s);
    assert_eq!(Library::open(d.path())?.load()?, s);
    Ok(())
}

#[test]
fn read_only_and_external_common_edits_block_save() -> Result<()> {
    let d = tempdir()?;
    let mut lib = Library::open(d.path())?;
    let mut s = lib.load()?;
    s["common"] = common();
    lib.save(&s)?;
    let path = active(&lib)?;
    let bytes = fs::read(&path)?;
    let original = path.metadata()?.permissions();
    let mut permissions = original.clone();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions)?;
    s["size"] = json!(29);
    assert!(lib.save(&s).is_err());
    fs::set_permissions(&path, original)?;
    let shared = d.path().join(COMMON_FILE);
    fs::write(
        &shared,
        fs::read_to_string(&shared)?.replace("| 收藏", "| 外部编辑"),
    )?;
    assert!(lib.save(&s).unwrap_err().is::<ConflictError>());
    assert_eq!(fs::read(path)?, bytes);
    assert_eq!(lib.load()?["common"]["nodes"][0]["html"], "外部编辑");
    Ok(())
}
