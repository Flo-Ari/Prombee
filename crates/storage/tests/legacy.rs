//! Live compatibility checks against the original Python release, with no Python runtime dependency in the application.
use anyhow::Result;
use prombee_storage::*;
use serde_json::json;
use std::{fs, path::Path, process::Command};

fn python(data: &Path, script: &str) -> Result<()> {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    // Never exercise the working branch's backend by mistake. Export only the
    // pinned legacy package into a disposable directory for this invocation.
    let legacy = tempfile::tempdir()?;
    let archive = legacy.path().join("legacy.zip");
    let result = Command::new("git")
        .current_dir(&repo)
        .args(["archive", "--format=zip", "--output"])
        .arg(&archive)
        .args([
            "f76777f1b639635e9b8f2b47f4bc2ef8892fbcf6",
            "backend/prombee",
        ])
        .status()?;
    anyhow::ensure!(
        result.success(),
        "Fetch the v1.0.7 commit before running compatibility tests"
    );
    let repo = legacy.path();
    let script = format!(
        r#"
from pathlib import Path
import sys, json, zipfile
with zipfile.ZipFile("legacy.zip") as source:
    source.extractall(".")
sys.path.insert(0, str(Path.cwd() / "backend"))
from prombee import __version__
assert __version__ == '1.0.7'
from prombee.services.library import Library,encode_workspace,decode_workspace,ConflictError
from prombee.services.validation import valid
from prombee.services.common import CommonPrompts
root=Path.cwd()
data=Path(sys.argv[1])
lib=Library(root,data,valid)
shared=CommonPrompts(data)
{script}
"#
    );
    let output = Command::new(if cfg!(windows) { "python" } else { "python3" })
        .args(["-B", "-c", &script])
        .arg(data)
        .current_dir(repo)
        .env("PYTHONUTF8", "1")
        .output()?;
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    Ok(())
}

#[test]
#[ignore = "requires Python and the pinned v1.0.7 Git object"]
fn bidirectional_107() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let data = dir.path();
    python(
        data,
        r#"
p=lib.load()
s=p['state']
s['documents'][0]['nodes'][0].update(html='<div>前 &amp; 后</div><strong> 粗体 <em>中文 🐝</em> </strong><br>末尾',collapsed=True)
s['documents'][0]['nodes'][1].update(html='@node {}<br>| 字符<br>&lt;code&gt;',raw=True)
s['template']={'id':'t','name':'模板','nodes':[]}
s['common']={'id':'common','name':'常用','nodes':[{'kind':'item','id':'old','html':'原收藏','level':1}],'defaultsVersion':2,'attachments':[{'id':'asset','name':'文档.pdf'}]}
lib.save({'state':s,'baseRevision':0,'writeId':'legacy'})
(data/'expected.json').write_text(json.dumps(s),encoding='utf8')
"#,
    )?;
    let mut lib = Library::open(data)?;
    let p = lib.load_package(None)?;
    let expected: serde_json::Value =
        serde_json::from_slice(&fs::read(data.join("expected.json"))?)?;
    let source = Path::new(p["set"]["path"].as_str().unwrap());
    assert_eq!(
        fs::read_to_string(source)?,
        encode_workspace(&expected, 1, Some("legacy"))?
    );
    let mut s = lib.load()?;
    assert_eq!(s["documents"], expected["documents"]);
    assert_eq!(s["common"]["nodes"][0]["html"], "原收藏");
    assert_ne!(s["common"]["nodes"][0]["id"], "old");
    s["documents"][0]["nodes"][0]["html"] = json!("<strong>Rust &amp; 🐝</strong><br>第二行");
    s["common"]["nodes"][0]["html"] = json!("Rust 收藏");
    lib.save(&s)?;
    python(
        data,
        r#"
p=lib.load()
assert p['revision']==2 and 'common' not in p['state']
assert p['state']['documents'][0]['nodes'][0]['html']=='<strong>Rust &amp; 🐝</strong><br>第二行'
assert p['state']['template']['name']=='模板'
assert Path(p['set']['path']).read_text(encoding='utf8')==encode_workspace(p['state'],2,p['writeId'])
legacy=json.loads((data/'expected.json').read_text(encoding='utf8'))
shared.migrate([('another-set',legacy['common'])])
common,revision=shared.load()
assert len(common['nodes'])==1 and common['nodes'][0]['html']=='Rust 收藏'
assert common['attachments'][0]['name']=='文档.pdf'
common['nodes'][0]['html']='Python 更新'
shared.save(common,revision)
p['state']['size']=22
lib.save({'state':p['state'],'baseRevision':2,'baseFingerprint':p['fingerprint']})
"#,
    )?;
    assert!(lib.save(&s).unwrap_err().is::<ConflictError>());
    let updated = lib.load()?;
    assert_eq!(updated["size"], 22);
    assert_eq!(updated["common"]["nodes"][0]["html"], "Python 更新");
    Ok(())
}

#[test]
#[ignore = "requires Python and the pinned v1.0.7 Git object"]
fn python_reads_rust_registry_and_detects_conflict() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let data = dir.path();
    let mut lib = Library::open(data)?;
    let mut s = lib.load()?;
    let r = lib.action(&json!({"action":"createGroup","name":"Rust 组"}))?;
    lib.action(&json!({"action":"assignGroup","groupId":r["groups"][1]["id"]}))?;
    lib.action(&json!({"action":"renameSet","name":"Straße 词集"}))?;
    s["font"] = json!("Rust 字体");
    lib.save(&s)?;
    python(
        data,
        r#"
p=lib.load()
assert p['state']['font']=='Rust 字体'
assert p['set']['groupId']==lib.snapshot()['groups'][1]['id']
assert p['set']['name']=='Straße 词集'
path=Path(p['set']['path'])
import hashlib
key=hashlib.sha256(str(path.resolve()).casefold().encode()).hexdigest()
assert (lib.lock_dir/key).is_file()
path.write_bytes(path.read_bytes().replace('整体'.encode(),'外部'.encode()))
try:
    lib.save({'baseRevision':1,'baseFingerprint':p['fingerprint'],'state':p['state']})
except ConflictError:
    pass
else:
    raise AssertionError('overwrote external edit')
"#,
    )?;
    assert!(lib.save(&s).unwrap_err().is::<ConflictError>());
    assert_eq!(lib.load()?["documents"][0]["nodes"][0]["html"], "外部");
    Ok(())
}

#[test]
#[ignore = "requires Python and the pinned v1.0.7 Git object"]
fn python_lock_serializes_rust_save() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let data = dir.path();
    let mut lib = Library::open(data)?;
    let state = lib.load()?;
    std::thread::scope(|scope| -> Result<()> {
        let writer = scope.spawn(|| {
            python(
                data,
                r#"
import time
p=lib.load()
path=Path(p['set']['path'])
with lib.file_lock(path):
    (data/'ready').touch()
    for _ in range(500):
        if (data/'saving').exists():break
        time.sleep(.01)
    time.sleep(.3)
    path.write_bytes(path.read_bytes().replace('整体'.encode(),'持锁更新'.encode()))
"#,
            )
        });
        for _ in 0..500 {
            if data.join("ready").exists() || writer.is_finished() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10))
        }
        fs::write(data.join("saving"), "")?;
        let save = lib.save(&state);
        writer.join().unwrap()?;
        assert!(save.unwrap_err().is::<ConflictError>());
        assert_eq!(lib.load()?["documents"][0]["nodes"][0]["html"], "持锁更新");
        Ok(())
    })
}

#[test]
fn desktop_and_mobile_upgrade_fixtures() -> Result<()> {
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../app/tests/fixtures");
    for file in ["desktop.txt", "mobile.txt"] {
        let dir = tempfile::tempdir()?;
        let data = dir.path();
        let source = data.join("临时词集1.txt");
        let bytes = fs::read(fixtures.join(file))?;
        fs::write(&source, &bytes)?;
        fs::copy(fixtures.join("common.txt"), data.join(COMMON_FILE))?;
        let mut r: serde_json::Value =
            serde_json::from_slice(&fs::read(fixtures.join("library.json"))?)?;
        r["sets"][0]["path"] = json!(source);
        fs::write(data.join("library.json"), serde_json::to_vec(&r)?)?;
        let mut lib = Library::open(data)?;
        let mut s = lib.load()?;
        assert_eq!(fs::read(&source)?, bytes);
        assert_eq!(s["common"]["defaultsVersion"], 5);
        assert_eq!(s["editorSession"]["page"], "editor");
        s["documents"][0]["nodes"][1]["html"] = json!("升级 🐝");
        lib.save(&s)?;
        assert_eq!(Library::open(data)?.load()?, s);
    }
    Ok(())
}
