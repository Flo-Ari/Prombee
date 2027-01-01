use super::*;
use libloading::Library;
use std::ffi::{CStr, CString, c_char, c_void};
type Handle = *mut c_void;
type Free = unsafe extern "C" fn(Handle);
struct Owned(Handle, Free);
impl Drop for Owned {
    fn drop(&mut self) {
        // Each handle was created by the matching Vosk constructor and owns one reference.
        unsafe { (self.1)(self.0) }
    }
}
/// Transcribe mono signed 16-bit PCM with the bundled Vosk C API.
///
/// # Safety
/// The caller must supply a trusted absolute shared-library path implementing
/// the Vosk C ABI and a trusted, compatible Vosk model archive.
pub unsafe fn recognize(library: &Path, archive: &Path, pcm: &[i16], rate: u32) -> Result<String> {
    ensure!(
        library.is_absolute() && (8000..=96000).contains(&rate) && !pcm.is_empty(),
        "语音识别参数无效"
    );
    let temp = tempfile::tempdir()?;
    let decoder = flate2::read::GzDecoder::new(File::open(archive)?);
    let mut tar = tar::Archive::new(decoder.take(MAX_EXPANDED + 64 * 1024 * 1024));
    let mut total = 0;
    for item in tar.entries()? {
        let mut item = item?;
        let path = item.path()?.into_owned();
        ensure!(
            path.starts_with("model")
                && path
                    .components()
                    .all(|c| matches!(c, std::path::Component::Normal(_))),
            "语音模型路径无效"
        );
        if item.header().entry_type().is_dir() {
            continue;
        }
        ensure!(
            item.header().entry_type().is_file() && item.size() <= MAX_EXPANDED - total,
            "语音模型文件无效"
        );
        total += item.size();
        let dest = temp.path().join(path);
        fs::create_dir_all(dest.parent().unwrap())?;
        let mut file = File::create_new(dest)?;
        ensure!(
            std::io::copy(&mut item, &mut file)? == item.size(),
            "语音模型内容不完整"
        );
    }
    let dir = CString::new(
        temp.path()
            .join("model")
            .to_str()
            .context("语音模型路径无效")?,
    )?;
    // Resolve the complete ABI before allocating handles. The recognizer drops
    // before its model, then the library, then the extracted files.
    unsafe {
        let lib = Library::new(library)?;
        let model_new =
            lib.get::<unsafe extern "C" fn(*const c_char) -> Handle>(b"vosk_model_new")?;
        let model_free = lib.get::<Free>(b"vosk_model_free")?;
        let new = lib.get::<unsafe extern "C" fn(Handle, f32) -> Handle>(b"vosk_recognizer_new")?;
        let free = lib.get::<Free>(b"vosk_recognizer_free")?;
        let accept = lib.get::<unsafe extern "C" fn(Handle, *const i16, i32) -> i32>(
            b"vosk_recognizer_accept_waveform_s",
        )?;
        type ResultFn = unsafe extern "C" fn(Handle) -> *const c_char;
        let result = lib.get::<ResultFn>(b"vosk_recognizer_result")?;
        let finish = lib.get::<ResultFn>(b"vosk_recognizer_final_result")?;
        let m = model_new(dir.as_ptr());
        ensure!(!m.is_null(), "加载语音模型失败");
        let model = Owned(m, *model_free);
        let r = new(model.0, rate as f32);
        ensure!(!r.is_null(), "初始化语音识别失败");
        let rec = Owned(r, *free);
        let mut words = vec![];
        let mut collect = |p: *const c_char| -> Result<()> {
            ensure!(!p.is_null(), "语音识别失败");
            let v: Value = serde_json::from_slice(CStr::from_ptr(p).to_bytes())?;
            let text = field(&v, "text")?.trim();
            if !text.is_empty() {
                words.push(text.to_owned())
            }
            Ok(())
        };
        for chunk in pcm.chunks(4096) {
            match accept(rec.0, chunk.as_ptr(), chunk.len() as i32) {
                1 => collect(result(rec.0))?,
                0 => (),
                _ => bail!("语音识别失败"),
            }
        }
        collect(finish(rec.0))?;
        Ok(words.join(" "))
    }
}
