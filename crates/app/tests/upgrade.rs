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
