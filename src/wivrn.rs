use serde::{Deserialize, Serialize};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PwNodeInfo {
    pub id: u32,
    pub name: String,
    pub description: String,
    pub media_class: String,
    pub is_vr_app: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WiVRnStatus {
    pub wivrn_source: Option<PwNodeInfo>,
    pub wivrn_sink: Option<PwNodeInfo>,
    pub vmic_node: Option<PwNodeInfo>,
    pub default_source_id: Option<u32>,
    pub capture_streams: Vec<PwNodeInfo>,
    pub all_sources: Vec<PwNodeInfo>,
    pub all_sinks: Vec<PwNodeInfo>,
}

pub fn get_default_source_id() -> Option<u32> {
    let out = Command::new("wpctl")
        .args(["inspect", "@DEFAULT_AUDIO_SOURCE@"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let first = String::from_utf8_lossy(&out.stdout).lines().next()?.to_string();
    // Format: "id 54, type PipeWire:Interface:Node"
    let after = first.strip_prefix("id ")?;
    after.split(',').next()?.trim().parse::<u32>().ok()
}

pub fn set_default_source(node_id: u32) -> (bool, String) {
    match Command::new("wpctl")
        .args(["set-default", &node_id.to_string()])
        .output()
    {
        Ok(out) if out.status.success() => (true, format!("已将节点 #{node_id} 设为系统默认麦克风")),
        Ok(out) => (
            false,
            format!("wpctl 失败: {}", String::from_utf8_lossy(&out.stderr).trim()),
        ),
        Err(e) => (false, format!("无法调用 wpctl: {e}")),
    }
}

pub fn link_vmic_to_capture_node(vmic_name: &str, capture_name: &str) -> (bool, String) {
    let out = Command::new("pw-link").args(["-o"]).output();
    let inp = Command::new("pw-link").args(["-i"]).output();
    let (Ok(out), Ok(inp)) = (out, inp) else {
        return (false, "无法调用 pw-link".into());
    };
    let out_ports: Vec<String> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| l.starts_with(&format!("{vmic_name}:")))
        .map(String::from)
        .collect();
    let in_ports: Vec<String> = String::from_utf8_lossy(&inp.stdout)
        .lines()
        .filter(|l| l.starts_with(&format!("{capture_name}:")))
        .map(String::from)
        .collect();

    if out_ports.is_empty() || in_ports.is_empty() {
        return (false, format!("未找到可连接端口 ({vmic_name} -> {capture_name})"));
    }

    let mut linked = 0usize;
    for (i, ip) in in_ports.iter().enumerate() {
        let op = &out_ports[i.min(out_ports.len() - 1)];
        if let Ok(r) = Command::new("pw-link").args([op, ip]).output() {
            if r.status.success() {
                linked += 1;
            }
        }
    }
    if linked > 0 {
        (true, format!("已连接 {vmic_name} → {capture_name} ({linked} 条声道)"))
    } else {
        (true, format!("{vmic_name} 与 {capture_name} 已连接"))
    }
}

pub fn inspect_wivrn_status(vmic_node_name: &str) -> WiVRnStatus {
    let mut status = WiVRnStatus {
        wivrn_source: None,
        wivrn_sink: None,
        vmic_node: None,
        default_source_id: get_default_source_id(),
        capture_streams: Vec::new(),
        all_sources: Vec::new(),
        all_sinks: Vec::new(),
    };

    let Ok(out) = Command::new("pw-dump").output() else {
        return status;
    };
    if !out.status.success() {
        return status;
    }
    let Ok(items) = serde_json::from_slice::<Vec<serde_json::Value>>(&out.stdout) else {
        return status;
    };

    for obj in items {
        if obj.get("type").and_then(|x| x.as_str()) != Some("PipeWire:Interface:Node") {
            continue;
        }
        let id = obj.get("id").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
        let Some(props) = obj.get("info").and_then(|i| i.get("props")) else {
            continue;
        };
        let name = props.get("node.name").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let desc = props
            .get("node.description")
            .or_else(|| props.get("node.nick"))
            .and_then(|x| x.as_str())
            .unwrap_or(&name)
            .to_string();
        let mclass = props.get("media.class").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let low = format!("{} {}", name.to_lowercase(), desc.to_lowercase());
        let is_vr_app = low.contains("vrchat") || low.contains("wine") || low.contains("proton") || low.contains("wivrn");

        let info = PwNodeInfo {
            id,
            name: name.clone(),
            description: desc,
            media_class: mclass.clone(),
            is_vr_app,
        };

        if name == vmic_node_name {
            status.vmic_node = Some(info.clone());
        }
        if name.contains("wivrn") && mclass.contains("Source") {
            status.wivrn_source = Some(info.clone());
        }
        if name.contains("wivrn") && mclass.contains("Sink") {
            status.wivrn_sink = Some(info.clone());
        }
        if mclass.starts_with("Audio/Source") {
            status.all_sources.push(info.clone());
        } else if mclass.starts_with("Audio/Sink") {
            status.all_sinks.push(info.clone());
        } else if mclass == "Stream/Input/Audio" && !name.ends_with("_stt_capture") {
            status.capture_streams.push(info);
        }
    }

    status
}
