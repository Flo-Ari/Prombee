use super::*;
use tempfile::tempdir;

#[test]
fn attachment_copy_scope_and_references() -> Result<()> {
    let d = tempdir()?;
    let p = d.path();
    let original = p.join("图 1.txt");
    fs::write(&original, "original")?;
    let entry = attach(p, &original)?;
    let mut store = Attachments::new(p)?;
    let id = field(&entry, "id")?.to_owned();
    let path = PathBuf::from(field(&entry, "path")?);
    fs::write(&original, "modified")?;
    assert_eq!(fs::read_to_string(&path)?, "original");
    assert_eq!(
        store.paths(&[id.clone(), id.clone()])?,
        std::slice::from_ref(&path)
    );
    assert_eq!(store.import(&path, &[])?, entry);
    assert_eq!(store.import(&path, std::slice::from_ref(&id))?, entry);
    let dup = store.add(
        "../图 1.jpg",
        &b"x"[..],
        1,
        false,
        std::slice::from_ref(&id),
    )?;
    assert_eq!(dup["name"], "图 1(1).jpg");
    assert_eq!(
        store.references("图 1", Some(&[id]))?,
        std::slice::from_ref(&entry)
    );
    assert_eq!(
        store.references(url::Url::from_file_path(&path).unwrap().as_ref(), Some(&[]))?,
        [entry]
    );
    assert!(store.references("file:///etc/passwd", None)?.is_empty());
    assert!(store.add("x", &b"x"[..], 2, false, &[]).is_err());
    assert!(
        store
            .add("x", &b""[..], 512 * 1024 * 1024 + 1, false, &[])
            .is_err()
    );
    assert!(store.get("../../etc/passwd").is_err());
    Ok(())
}
#[test]
fn concurrent_imports() -> Result<()> {
    let d = tempdir()?;
    let p = d.path();
    let paths = std::thread::scope(|scope| {
        (0..6)
            .map(|i| {
                scope.spawn(move || {
                    let mut a = Attachments::new(p).unwrap();
                    a.add("file.txt", &[i][..], 1, false, &[]).unwrap()
                })
            })
            .collect::<Vec<_>>()
            .into_iter()
            .map(|t| t.join().unwrap())
            .collect::<Vec<_>>()
    });
    let a = Attachments::new(p)?;
    for (i, v) in paths.iter().enumerate() {
        assert_eq!(a.get(field(v, "id")?)?, *v);
        assert_eq!(fs::read(field(v, "path")?)?, [i as u8]);
    }
    Ok(())
}
#[test]
fn temporary_session_and_save_as() -> Result<()> {
    let d = tempdir()?;
    let p = d.path();
    let mut a = Attachments::new(p)?;
    let entry = a.add("tmp", &b"abc"[..], 3, true, &[])?;
    let id = field(&entry, "id")?;
    let path = Path::new(field(&entry, "path")?);
    assert!(!p.join("attachments/index.json").exists());
    let mut state = json!({"documents":[{"id":"1","attachments":[entry]}],"common":{"id":"2","attachments":[entry]}});
    a.remember(&state, "a");
    state["documents"][0]["attachments"] = json!([]);
    a.restore(&mut state, "a");
    assert_eq!(state["documents"][0]["attachments"][0], entry);
    a.restore(&mut state, "b");
    assert_eq!(state["documents"][0]["attachments"], json!([]));
    assert_eq!(state["common"]["attachments"][0], entry);
    let out = a.save_as(id, &p.join("out"))?;
    drop(a);
    assert!(!path.exists());
    assert_eq!(fs::read(out)?, b"abc");
    Ok(())
}
#[test]
fn preference_mutations_preserve_other_fields() -> Result<()> {
    let d = tempdir()?;
    let p = d.path();
    let edit = |v| preferences::write(p, "other", &v);
    edit(
        json!({"action":"save","enabled":false,"target":{"kind":"url","url":" https://example.com/a "}}),
    )?;
    assert!(
        edit(json!({"action":"save","enabled":true,"target":{"kind":"url","url":"file:///oops"}}))
            .is_err()
    );
    edit(json!({"action":"theme","theme":"dark"}))?;
    edit(json!({"action":"pairs","pairDelimiters":false}))?;
    edit(json!({"action":"role","operation":"add","name":" Editor "}))?;
    assert!(edit(json!({"action":"role","operation":"add","name":"editor"})).is_err());
    let v =
        edit(json!({"action":"role","operation":"rename","name":"Editor","replacement":"编审"}))?;
    assert_eq!(v["roles"], json!(["编审"]));
    assert_eq!(v["target"]["url"], "https://example.com/a");
    assert_eq!(v["theme"], "dark");
    assert_eq!(v["pairDelimiters"], false);
    assert_eq!(edit(json!({"action":"jump"}))?["jumped"], false);
    assert!(edit(json!({"action":"language","language":"bad"})).is_err());
    assert!(edit(json!({"action":"agent","targetAgent":"../x"})).is_err());
    assert!(preferences::write(p, "display", &json!({"width":true})).is_err());
    assert_eq!(
        preferences::write(p, "display", &json!({"width":1372.5}))?["width"],
        1372
    );
    preferences::save_floating(
        p,
        &json!({"enabled":false,"direction":"right","position":[311,408,520,420]}),
    )?;
    preferences::write(p, "floating", &json!({"enabled":false}))?;
    assert_eq!(
        preferences::floating(p),
        json!({"enabled":false,"orb_enabled":false,"direction":"right","position":[311,408,520,420]})
    );
    preferences::reset(p)?;
    assert_eq!(preferences::load(p, "display")?["width"], 1120);
    Ok(())
}
#[test]
fn shortcut_migrations_and_validation() -> Result<()> {
    let d = tempdir()?;
    let p = d.path();
    let mut v = json!({});
    for &id in shortcuts::IDS {
        v[id] = json!("")
    }
    for k in [
        "favorite",
        "enterEntry",
        "lineBreak",
        "level",
        "cutEntry",
        "drag",
    ] {
        v.as_object_mut().unwrap().remove(k);
    }
    v["exclude"] = json!("Ctrl+E");
    v["insert"] = json!("Ctrl+N");
    v["newRound"] = json!("Ctrl+Shift+N");
    v["copy"] = json!("Alt+End");
    v["redoAlt"] = json!("Ctrl+Y");
    save(&p.join("shortcuts.json"), &v)?;
    let mut bindings = shortcuts::load(p)?["bindings"].clone();
    for (k, s) in [
        ("favorite", ""),
        ("insert", "Ctrl+Q"),
        ("newRound", "Ctrl+N"),
        ("enterEntry", "Enter"),
        ("cutEntry", "Ctrl+X"),
        ("level", "Ctrl+G"),
        ("redo", "Ctrl+Y"),
        ("deleteRound", "Ctrl+Shift+D"),
    ] {
        assert_eq!(bindings[k], s)
    }
    bindings["deleteRound"] = json!("");
    shortcuts::write(p, &json!({"bindings":bindings}))?;
    assert_eq!(shortcuts::load(p)?["bindings"], bindings);
    for k in ["Ctrl+Q", "Ctrl+Alt+F4", "Alt+F4", "A", "Shift+Enter"] {
        bindings["save"] = json!(k);
        assert!(shortcuts::validate(&bindings).is_err())
    }
    Ok(())
}
#[test]
fn skill_catalog_only_reads_frontmatter() -> Result<()> {
    let d = tempdir()?;
    let p = d.path();
    for (dir, s) in [
        (p.join(".claude/skills/a"), "home"),
        (p.join("project/.claude/skills/a"), "local"),
    ] {
        fs::create_dir_all(&dir)?;
        fs::write(
            dir.join("SKILL.md"),
            format!("---\nname: a\ndescription: |\n  {s}\n  test\n---\nbody"),
        )?;
    }
    let v = skills::catalog("claude-code", "", Some(&p.join("project")), p)?;
    assert_eq!(
        v["skills"],
        json!([{"name":"a","description":"local test","reference":"$a"}])
    );
    assert!(skills::catalog("../", "", None, p).is_err());
    Ok(())
}
#[test]
fn legacy_and_corrupt_feedback() -> Result<()> {
    let d = tempdir()?;
    let p = d.path();
    let path = p.join("feedback-draft.json");
    save(&path, &json!({"body":"legacy","id":"a".repeat(32)}))?;
    assert_eq!(feedback::target(p)["legacyPending"], true);
    assert_eq!(
        feedback::action(p, &json!({"action":"edit-legacy"}))?["status"],
        "editable"
    );
    assert!(feedback::target(p)["draft"]["id"].is_null());
    fs::write(path, "broken")?;
    assert_eq!(feedback::target(p)["available"], false);
    Ok(())
}
