use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tempfile::NamedTempFile;

mod attachments;
pub use attachments::{Attachments, attach};
pub mod feedback;
pub mod preferences;
pub mod shortcuts;
pub mod skills;
pub mod speech;
pub mod targets;
pub mod updater;

fn lock(path: &Path) -> Result<File> {
    fs::create_dir_all(path.parent().context("缺少目录")?)?;
    let f = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)?;
    f.lock()?;
    Ok(f)
}
fn read(path: &Path) -> Result<Value> {
    Ok(serde_json::from_reader(File::open(path)?)?)
}
fn save(path: &Path, v: &Value) -> Result<()> {
    let dir = path.parent().context("缺少目录")?;
    fs::create_dir_all(dir)?;
    let mut f = NamedTempFile::new_in(dir)?;
    serde_json::to_writer(&mut f, v)?;
    f.as_file().sync_all()?;
    f.persist(path)?;
    Ok(())
}
fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key].as_str().with_context(|| format!("无效字段 {key}"))
}
fn download(
    response: ureq::Response,
    out: &mut File,
    max: u64,
    mut progress: impl FnMut(u64, u64) -> Result<()>,
) -> Result<String> {
    ensure!(response.status() == 200, "下载失败");
    let total = response
        .header("Content-Length")
        .unwrap_or("0")
        .parse::<u64>()?;
    ensure!(total <= max, "下载文件过大");
    let mut input = response.into_reader();
    let mut hash = Sha256::new();
    let mut bytes = 0;
    let mut buf = vec![0; 256 * 1024];
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        ensure!(bytes <= max, "下载文件过大");
        progress(bytes, total)?;
        hash.update(&buf[..n]);
        out.write_all(&buf[..n])?;
    }
    ensure!(
        bytes > 0 && (total == 0 || bytes == total),
        "文件传输未完成"
    );
    out.sync_all()?;
    Ok(format!("{:x}", hash.finalize()))
}

#[cfg(test)]
mod tests;
