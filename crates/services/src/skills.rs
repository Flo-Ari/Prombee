use super::*;
use std::collections::{HashMap, HashSet};
use walkdir::WalkDir;
pub const AGENTS: &[&str] = &[
    "codex",
    "claude-code",
    "hermes",
    "deepseek-harness",
    "grok-bot",
    "muse",
    "gemini-cli",
    "opencode",
];
fn metadata(path: &Path) -> Option<(String, String)> {
    let mut bytes = vec![];
    File::open(path)
        .ok()?
        .take(65536)
        .read_to_end(&mut bytes)
        .ok()?;
    let text = String::from_utf8_lossy(&bytes).replace("\r\n", "\n");
    let header = text
        .trim_start_matches('\u{feff}')
        .strip_prefix("---\n")?
        .split("\n---")
        .next()?;
    let field = |key: &str| {
        let mut lines = header.lines();
        let Some(s) = lines.find_map(|l| l.strip_prefix(key)) else {
            return String::new();
        };
        let s = s.trim().trim_matches(['\'', '"']);
        if matches!(s, "|" | ">" | "|-" | ">-") {
            lines
                .take_while(|s| s.trim().is_empty() || s.starts_with([' ', '\t']))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            s.into()
        }
    };
    let mut name = field("name:");
    if name.is_empty() {
        name = path.parent()?.file_name()?.to_str()?.into()
    }
    if name.chars().count() > 160
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || "_.:-".contains(c))
    {
        return None;
    }
    Some((name, field("description:").chars().take(800).collect()))
}
pub fn list(data: &Path, project: Option<&Path>) -> Result<Value> {
    let prefs = preferences::load(data, "other")?;
    let agent = field(&prefs, "targetAgent")?;
    let folder = prefs["agentSkillFolders"][agent].as_str().unwrap_or("");
    catalog(
        agent,
        folder,
        project,
        &std::env::home_dir().context("未找到主目录")?,
    )
}
pub fn catalog(agent: &str, folder: &str, project: Option<&Path>, home: &Path) -> Result<Value> {
    ensure!(AGENTS.contains(&agent), "目标智能体无效");
    let dirs: &[&str] = match agent {
        "codex" => &[".agents/skills", ".codex/skills"],
        "claude-code" => &[".claude/skills"],
        "hermes" => &[".hermes/skills"],
        "gemini-cli" => &[".gemini/skills"],
        "opencode" => &[".opencode/skills"],
        _ => &[],
    };
    let mut roots = Vec::new();
    if !folder.is_empty() {
        roots.push(PathBuf::from(folder))
    }
    if let Some(path) = project.and_then(|p| p.canonicalize().ok()) {
        for parent in path.ancestors() {
            if parent.parent().is_none() || Some(parent) == home.parent() {
                break;
            }
            roots.extend(dirs.iter().map(|d| parent.join(d)));
            if parent.join(".git").exists() || parent == home {
                break;
            }
        }
    }
    roots.extend(dirs.iter().map(|d| home.join(d)));
    if agent == "codex" {
        let root = std::env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".codex"));
        roots.extend([root.join("skills"), root.join("plugins/cache")]);
    }
    if agent == "opencode" {
        roots.push(home.join(".config/opencode/skills"))
    }
    let mut result = HashMap::new();
    let mut seen = HashSet::new();
    let mut count = 0;
    'outer: for root in roots {
        let plugin = root.ends_with("plugins/cache");
        let mut iter = WalkDir::new(&root)
            .max_depth(10)
            .sort_by_file_name()
            .follow_links(true)
            .into_iter();
        while let Some(item) = iter.next() {
            let Ok(entry) = item else { continue };
            if !entry.file_type().is_dir() {
                continue;
            }
            let base = entry.path();
            if matches!(
                entry.file_name().to_str(),
                Some(
                    ".git"
                        | "node_modules"
                        | ".venv"
                        | "venv"
                        | "__pycache__"
                        | "assets"
                        | "references"
                        | "scripts"
                        | "resources"
                )
            ) || !seen.insert(base.canonicalize().unwrap_or(base.into()))
            {
                iter.skip_current_dir();
                continue;
            }
            count += 1;
            if count > 12000 {
                break 'outer;
            }
            if let Some((mut name, description)) = metadata(&base.join("SKILL.md")) {
                if plugin && let Some(key) = base.strip_prefix(&root)?.iter().nth(1) {
                    name = format!("{}:{name}", key.to_string_lossy())
                }
                result.entry(name.clone()).or_insert_with(||json!({"name":name,"description":description,"reference":format!("${name}")}));
                if result.len() >= 1000 {
                    break 'outer;
                }
            }
        }
    }
    let mut skills = result.into_values().collect::<Vec<_>>();
    skills.sort_by_key(|s| s["name"].as_str().unwrap().to_lowercase());
    Ok(json!({"agent":agent,"skills":skills}))
}
