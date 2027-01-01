#![cfg(feature = "native")]
use anyhow::Result;
use prombee::{
    native::NativeStore,
    session::{Session, Store},
};
use serde_json::{Value, json};
use std::fs;

#[test]
fn v107_documents_survive_upgrade_and_reopen() -> Result<()> {
    for txt in [
        include_str!("fixtures/desktop.txt"),
        include_str!("fixtures/mobile.txt"),
    ] {
        let root = tempfile::tempdir()?;
        let data = root.path();
        let mut registry: Value = serde_json::from_str(include_str!("fixtures/library.json"))?;
        let path = data.join("临时词集1.txt");
        registry["sets"][0]["path"] = json!(path);
        fs::write(data.join("library.json"), serde_json::to_vec(&registry)?)?;
        fs::write(&path, txt)?;
        fs::write(
            data.join("提示峰常用词集.txt"),
            include_str!("fixtures/common.txt"),
        )?;
        let mut s = Session::new(NativeStore::open(data.to_owned())?)?;
        assert_eq!(fs::read_to_string(&path)?, txt);
        assert_eq!(s.state["current"], "first-round");
        assert_eq!(s.state["common"]["defaultsVersion"], 5);
        assert_eq!(s.state["editorSession"]["page"], "editor");
        assert_eq!(s.state["documents"][0]["nodes"][0]["html"], "整体");
        s.state["documents"][0]["nodes"][1]["html"] = json!("保留编辑位置<br>验证升级");
        s.flush()?;
        let expected = s.state.clone();
        drop(s);
        let restored = NativeStore::open(data.to_owned())?.load()?;
        assert_eq!(restored, expected);
        let index: Value = serde_json::from_slice(&fs::read(data.join("library.json"))?)?;
        assert_eq!(index["active"], registry["active"]);
        assert_eq!(index["sets"][0]["path"], json!(path));
    }
    Ok(())
}

#[test]
fn fresh_install_seeds_once_and_respects_deleted_favorites() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let data = temp.path().to_owned();
    let mut store = NativeStore::open(data.clone())?;
    let mut state = store.load()?;
    assert_eq!(state["common"]["nodes"].as_array().unwrap().len(), 28);
    assert_eq!(
        NativeStore::open(data.clone())?.load()?["common"],
        state["common"]
    );
    state["common"]["nodes"] = json!([]);
    store.save(&state)?;
    assert_eq!(
        NativeStore::open(data)?.load()?["common"]["nodes"],
        json!([])
    );
    Ok(())
}

#[test]
fn services_are_separate_from_workspace_and_switches_flush() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut session = Session::new(NativeStore::open(dir.path().to_owned())?)?;
    let first = session.request("library", &Value::Null)?["active"].clone();
    session.request("display", &json!({"width":920}))?;
    assert_eq!(session.request("display", &Value::Null)?["width"], 920);
    assert!(
        session
            .request("feedback", &json!({"action":"send"}))
            .is_err()
    );
    assert!(
        session
            .request("update", &json!({"action":"install"}))
            .is_err()
    );
    session.state["documents"][0]["nodes"][1]["html"] = json!("切换前保存");
    session.request("library", &json!({"action":"createTemporarySet"}))?;
    assert_ne!(
        session.state["documents"][0]["nodes"][1]["html"],
        "切换前保存"
    );
    session.request("library", &json!({"action":"activateSet","id":first}))?;
    assert_eq!(
        session.state["documents"][0]["nodes"][1]["html"],
        "切换前保存"
    );
    assert!(session.state.get("display").is_none());
    Ok(())
}
