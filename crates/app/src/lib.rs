//! Platform host for the native Prombee editor.
#[cfg(feature = "native")]
pub mod native;
pub mod session;
use anyhow::{Result, bail};
use eframe::egui::{self, ViewportCommand};
use serde_json::{Value, json};
use session::{Session, Store};
use std::{path::PathBuf, time::Instant};

pub trait Editor: Default {
    fn show(&mut self, ctx: &egui::Context, state: &mut Value, mobile: bool) -> Vec<String>;
}

pub fn run<S: Store + 'static, E: Editor + 'static>(
    store: S,
    mut options: eframe::NativeOptions,
    mobile: bool,
) -> eframe::Result {
    if !mobile {
        options.viewport = options
            .viewport
            .with_inner_size([1080., 800.])
            .with_min_inner_size([640., 450.])
            .with_app_id("io.prombee.Prombee");
    }
    eframe::run_native(
        "提示蜂",
        options,
        Box::new(move |cc| Ok(Box::new(Host::<S, E>::new(&cc.egui_ctx, store, mobile)?))),
    )
}

pub struct Host<S, E> {
    session: Session<S>,
    editor: E,
    mobile: bool,
    error: Option<String>,
}

fn install_fonts(ctx: &egui::Context) {
    let candidates = [
        "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/system/fonts/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/google-noto-sans-cjk-vf-fonts/NotoSansCJK-VF.ttc",
        "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
    ];
    if let Some((path, bytes)) = candidates
        .iter()
        .find_map(|p| std::fs::read(p).ok().map(|bytes| (*p, bytes)))
    {
        let mut fonts = egui::FontDefinitions::default();
        let mut data = egui::FontData::from_owned(bytes);
        // In the Noto CJK collections face 2 contains the simplified Chinese forms.
        if path.contains("NotoSansCJK")
            && data.font.get(..4) == Some(b"ttcf")
            && data.font.get(8..12).is_some_and(|n| n > &[0, 0, 0, 2][..])
        {
            data.index = 2;
        }
        fonts.font_data.insert("cjk".into(), data.into());
        for family in fonts.families.values_mut() {
            family.push("cjk".into());
        }
        ctx.set_fonts(fonts);
    }
}

impl<S: Store, E: Editor> Host<S, E> {
    pub fn new(ctx: &egui::Context, store: S, mobile: bool) -> Result<Self> {
        install_fonts(ctx);
        let mut host = Self {
            session: Session::new(store)?,
            editor: E::default(),
            mobile,
            error: None,
        };
        for name in [
            "library",
            "display",
            "other",
            "shortcuts",
            "floating",
            "speech",
            "feedback",
            "update",
        ] {
            let request = if name == "update" {
                json!({"action":"startup"})
            } else {
                Value::Null
            };
            if let Err(error) = host.service(ctx, name, &request) {
                host.error = Some(error.to_string());
            }
        }
        Ok(host)
    }

    fn service(&mut self, ctx: &egui::Context, name: &str, p: &Value) -> Result<()> {
        let response = self.session.request(name, p)?;
        if name == "library" && p.get("action").is_some() {
            self.editor = E::default();
        }
        if name == "update" && response["status"] == "installed" && p.is_null() {
            // Linux reports installed only after the confirmed package install finishes.
            return self.service(ctx, "update", &json!({"action":"restart","confirmed":true}));
        }
        if name == "update" && response["status"] == "restart" {
            self.session.flush()?;
            ctx.send_viewport_cmd(ViewportCommand::Close);
        }
        let busy = matches!(
            response["status"].as_str(),
            Some("checking" | "downloading" | "installing" | "restarting" | "sending")
        ) || response["models"]
            .as_object()
            .is_some_and(|models| models.values().any(|item| item["state"] == "downloading"));
        ctx.data_mut(|data| {
            data.insert_temp(egui::Id::new(("prombee", name)), response);
            data.insert_temp(egui::Id::new(("prombee-busy", name)), busy);
        });
        if busy {
            ctx.request_repaint_after(std::time::Duration::from_millis(250));
        } else {
            ctx.request_repaint();
        }
        Ok(())
    }

    fn action(&mut self, ctx: &egui::Context, action: &str) -> Result<()> {
        match action {
            "save" => self.session.flush()?,
            "quit" => {
                self.session.flush()?;
                ctx.send_viewport_cmd(ViewportCommand::Close);
            }
            "new" => {
                self.session.switch(None)?;
                self.editor = E::default();
            }
            "open" | "save_as" | "attach" => {
                if let Some(path) = choose_file(action)? {
                    match action {
                        "open" => {
                            self.session.switch(Some(&path))?;
                            self.editor = E::default();
                        }
                        "save_as" => self.session.save_as(&path)?,
                        _ => self.session.attach(&path)?,
                    }
                }
            }
            "speech" => self.service(ctx, "speech", &json!({"action":"toggle"}))?,
            "update" => self.service(ctx, "update", &json!({"action":"check"}))?,
            _ if action.starts_with('{') => {
                let request: Value = serde_json::from_str(action)?;
                let Some(name) = request["resource"].as_str() else {
                    bail!("缺少服务名称")
                };
                self.service(ctx, name, &request["payload"])?;
            }
            _ => bail!("未识别的操作 {action}"),
        }
        if matches!(action, "new" | "open" | "save_as") {
            self.service(ctx, "library", &Value::Null)?;
        }
        Ok(())
    }
}

#[cfg(not(target_os = "android"))]
fn choose_file(action: &str) -> Result<Option<PathBuf>> {
    let dialog = rfd::FileDialog::new();
    Ok(match action {
        "save_as" => dialog
            .add_filter("词集", &["txt"])
            .set_file_name("新词集.txt")
            .save_file(),
        "open" => dialog.add_filter("词集", &["txt"]).pick_file(),
        _ => dialog.pick_file(),
    })
}

#[cfg(target_os = "android")]
fn choose_file(_: &str) -> Result<Option<PathBuf>> {
    bail!("无法打开系统文件选择器")
}

impl<S: Store, E: Editor> eframe::App for Host<S, E> {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        let now = Instant::now();
        for resource in ["update", "feedback", "speech"] {
            if ctx
                .data(|data| data.get_temp::<bool>(egui::Id::new(("prombee-busy", resource))))
                .unwrap_or(false)
                && let Err(error) = self.service(ctx, resource, &Value::Null)
            {
                self.error = Some(error.to_string());
                ctx.data_mut(|data| data.remove::<bool>(egui::Id::new(("prombee-busy", resource))));
            }
        }
        let before = self.session.state.clone();
        let actions = self.editor.show(ctx, &mut self.session.state, self.mobile);
        if self.session.state != before {
            self.session.edited(now);
        }
        for action in actions {
            if let Err(err) = self.action(ctx, &action) {
                self.error = Some(format!("{err:#}"));
                break;
            }
        }
        for file in ctx.input(|i| i.raw.dropped_files.clone()) {
            if let Some(path) = file.path
                && let Err(err) = self.session.attach(&path)
            {
                self.error = Some(format!("{err:#}"));
            }
        }
        let closing = ctx.input(|i| i.viewport().close_requested());
        let blurred = ctx.input(|i| {
            i.events
                .iter()
                .any(|e| matches!(e, egui::Event::WindowFocused(false)))
        });
        let pending = self.session.pending(now);
        if closing || blurred || pending.is_some_and(|d| d.is_zero()) {
            if let Err(err) = self.session.flush() {
                if closing {
                    ctx.send_viewport_cmd(ViewportCommand::CancelClose);
                }
                self.error = Some(format!("{err:#}"));
            }
        } else if let Some(delay) = pending {
            ctx.request_repaint_after(delay);
        }
        if let Some(message) = self.error.clone() {
            egui::Window::new("提示蜂")
                .collapsible(false)
                .resizable(false)
                .show(ctx, |ui| {
                    ui.label(message);
                    if ui.button("关闭").clicked() {
                        self.error = None;
                    }
                    if ui.button("另存为").clicked() {
                        self.error = self.action(ctx, "save_as").err().map(|e| format!("{e:#}"));
                    }
                });
        }
    }
    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        if let Err(err) = self.session.flush() {
            eprintln!("保存失败 {err:#}");
            if let Err(backup) = self.session.recover() {
                eprintln!("恢复草稿写入失败 {backup:#}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn native_font_setup_can_render_workspace_labels() {
        let ctx = eframe::egui::Context::default();
        super::install_fonts(&ctx);
        let output = ctx.run(Default::default(), |ctx| {
            eframe::egui::CentralPanel::default().show(ctx, |ui| {
                ui.label("提示蜂 临时词集 第1轮");
            });
        });
        assert!(!output.shapes.is_empty());
    }
}
