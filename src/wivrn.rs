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


#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MixerInputDevice {
    pub id: u32,
    pub name: String,
    pub description: String,
    pub media_class: String,
    /// "mic" | "monitor" | "app"
    pub category: String,
    pub linked: bool,
    pub linked_ports: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MixerStatus {
    pub vmic_name: String,
    pub vmic_node_id: Option<u32>,
    pub devices: Vec<MixerInputDevice>,
}

fn json_u32_field(obj: &serde_json::Value, key: &str) -> Option<u32> {
    obj.get(key).and_then(|v| {
        v.as_u64()
            .map(|n| n as u32)
            .or_else(|| v.as_str().and_then(|s| s.parse::<u32>().ok()))
    })
}

pub fn inspect_mixer_status(vmic_node_name: &str) -> MixerStatus {
    let mut status = MixerStatus {
        vmic_name: vmic_node_name.to_string(),
        vmic_node_id: None,
        devices: Vec::new(),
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

    let feeder_name = format!("{vmic_node_name}_feeder");
    let mut vmic_id: Option<u32> = None;
    let mut raw_devices: Vec<MixerInputDevice> = Vec::new();

    for obj in &items {
        if obj.get("type").and_then(|x| x.as_str()) != Some("PipeWire:Interface:Node") {
            continue;
        }
        let id = obj.get("id").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
        let Some(props) = obj.get("info").and_then(|i| i.get("props")) else {
            continue;
        };
        let name = props.get("node.name").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let mclass = props.get("media.class").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let app_name = props.get("application.name").and_then(|x| x.as_str()).unwrap_or("").trim();
        let media_name = props.get("media.name").and_then(|x| x.as_str()).unwrap_or("").trim();
        let node_desc = props
            .get("node.description")
            .or_else(|| props.get("node.nick"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim();

        let desc = if mclass == "Stream/Output/Audio" {
            let base = if !app_name.is_empty() {
                app_name
            } else if !node_desc.is_empty() {
                node_desc
            } else {
                &name
            };
            if !media_name.is_empty() && media_name != base && media_name != "Playback" && media_name != "AudioStream" {
                format!("{base} — {media_name}")
            } else {
                base.to_string()
            }
        } else if !node_desc.is_empty() {
            node_desc.to_string()
        } else if !app_name.is_empty() {
            app_name.to_string()
        } else {
            name.clone()
        };

        if name == vmic_node_name {
            vmic_id = Some(id);
            continue;
        }
        // Skip our own internal streams
        if name == feeder_name
            || name.ends_with("_stt_capture")
            || desc == "FishAudio Mic Feeder"
            || desc == "FishAudio Monitor"
        {
            continue;
        }

        let category = if mclass.starts_with("Audio/Source") {
            "mic"
        } else if mclass.starts_with("Audio/Sink") || mclass.starts_with("Audio/Duplex") {
            "monitor"
        } else if mclass == "Stream/Output/Audio" {
            "app"
        } else {
            continue;
        };

        raw_devices.push(MixerInputDevice {
            id,
            name,
            description: desc,
            media_class: mclass,
            category: category.to_string(),
            linked: false,
            linked_ports: 0,
        });
    }

    status.vmic_node_id = vmic_id;

    if let Some(vid) = vmic_id {
        let mut counts: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
        for obj in &items {
            if obj.get("type").and_then(|x| x.as_str()) != Some("PipeWire:Interface:Link") {
                continue;
            }
            let Some(info) = obj.get("info") else {
                continue;
            };
            let props = info.get("props");
            let out_nid = json_u32_field(info, "output-node-id")
                .or_else(|| props.and_then(|p| json_u32_field(p, "link.output.node")));
            let in_nid = json_u32_field(info, "input-node-id")
                .or_else(|| props.and_then(|p| json_u32_field(p, "link.input.node")));

            if let (Some(o), Some(i)) = (out_nid, in_nid) {
                if i == vid {
                    *counts.entry(o).or_insert(0) += 1;
                }
            }
        }
        for dev in &mut raw_devices {
            if let Some(&c) = counts.get(&dev.id) {
                dev.linked = c > 0;
                dev.linked_ports = c;
            }
        }
    }

    // Sort: linked first, then by category order (mic -> monitor -> app), then description
    raw_devices.sort_by(|a, b| {
        b.linked
            .cmp(&a.linked)
            .then_with(|| a.category.cmp(&b.category))
            .then_with(|| a.description.to_lowercase().cmp(&b.description.to_lowercase()))
    });

    status.devices = raw_devices;
    status
}

#[derive(Debug, Clone)]
struct PwPortEntry {
    id: u32,
    port_name: String,
    channel: String,
}

fn collect_node_ports(
    items: &[serde_json::Value],
    node_id: u32,
    direction: &str,
    prefer_prefix: Option<&str>,
) -> Vec<PwPortEntry> {
    let mut all = Vec::new();
    for obj in items {
        if obj.get("type").and_then(|x| x.as_str()) != Some("PipeWire:Interface:Port") {
            continue;
        }
        let id = obj.get("id").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
        let Some(info) = obj.get("info") else {
            continue;
        };
        let dir = info.get("direction").and_then(|x| x.as_str()).unwrap_or("");
        if dir != direction {
            continue;
        }
        let Some(props) = info.get("props") else {
            continue;
        };
        let nid = json_u32_field(props, "node.id").unwrap_or(0);
        if nid != node_id {
            continue;
        }
        let port_name = props
            .get("port.name")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let channel = props
            .get("audio.channel")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        all.push(PwPortEntry {
            id,
            port_name,
            channel,
        });
    }
    if let Some(pref) = prefer_prefix {
        let filtered: Vec<PwPortEntry> = all
            .iter()
            .filter(|p| p.port_name.starts_with(pref))
            .cloned()
            .collect();
        if !filtered.is_empty() {
            return filtered;
        }
    }
    all
}

pub fn set_mixer_link(
    vmic_node_name: &str,
    source_node_id: u32,
    category: &str,
    connect: bool,
) -> (bool, String) {
    let Ok(out) = Command::new("pw-dump").output() else {
        return (false, "无法调用 pw-dump".into());
    };
    if !out.status.success() {
        return (false, "pw-dump 执行失败".into());
    }
    let Ok(items) = serde_json::from_slice::<Vec<serde_json::Value>>(&out.stdout) else {
        return (false, "解析 PipeWire 图失败".into());
    };

    let mut vmic_id: Option<u32> = None;
    let mut source_desc = format!("节点 #{source_node_id}");

    for obj in &items {
        if obj.get("type").and_then(|x| x.as_str()) != Some("PipeWire:Interface:Node") {
            continue;
        }
        let id = obj.get("id").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
        let Some(props) = obj.get("info").and_then(|i| i.get("props")) else {
            continue;
        };
        let name = props.get("node.name").and_then(|x| x.as_str()).unwrap_or("");
        if name == vmic_node_name {
            vmic_id = Some(id);
        }
        if id == source_node_id {
            source_desc = props
                .get("node.description")
                .or_else(|| props.get("node.nick"))
                .or_else(|| props.get("application.name"))
                .or_else(|| props.get("node.name"))
                .and_then(|x| x.as_str())
                .unwrap_or(&source_desc)
                .to_string();
        }
    }

    let Some(vid) = vmic_id else {
        return (false, format!("未找到虚拟麦克风节点 {vmic_node_name}"));
    };

    if !connect {
        let mut removed = 0usize;
        for obj in &items {
            if obj.get("type").and_then(|x| x.as_str()) != Some("PipeWire:Interface:Link") {
                continue;
            }
            let Some(info) = obj.get("info") else {
                continue;
            };
            let props = info.get("props");
            let out_nid = json_u32_field(info, "output-node-id")
                .or_else(|| props.and_then(|p| json_u32_field(p, "link.output.node")));
            let in_nid = json_u32_field(info, "input-node-id")
                .or_else(|| props.and_then(|p| json_u32_field(p, "link.input.node")));
            let out_pid = json_u32_field(info, "output-port-id")
                .or_else(|| props.and_then(|p| json_u32_field(p, "link.output.port")));
            let in_pid = json_u32_field(info, "input-port-id")
                .or_else(|| props.and_then(|p| json_u32_field(p, "link.input.port")));

            if out_nid == Some(source_node_id) && in_nid == Some(vid) {
                if let (Some(op), Some(ip)) = (out_pid, in_pid) {
                    if let Ok(r) = Command::new("pw-link")
                        .args(["-d", &op.to_string(), &ip.to_string()])
                        .output()
                    {
                        if r.status.success() {
                            removed += 1;
                        }
                    }
                }
            }
        }
        return (
            true,
            if removed > 0 {
                format!("已断开 {source_desc} ({removed} 条声道)")
            } else {
                format!("{source_desc} 已处于断开状态")
            },
        );
    }

    let prefer = match category {
        "monitor" => Some("monitor_"),
        "mic" => Some("capture_"),
        "app" => Some("output_"),
        _ => None,
    };

    let src_ports = collect_node_ports(&items, source_node_id, "output", prefer);
    let dst_ports = collect_node_ports(&items, vid, "input", None);

    if src_ports.is_empty() || dst_ports.is_empty() {
        return (
            false,
            format!("未找到可连接端口 ({source_desc} -> {vmic_node_name})"),
        );
    }

    let mut pairs: Vec<(u32, u32)> = Vec::new();
    // Stereo/channel-aware pairing; mono source fans out to all vmic inputs
    if src_ports.len() == 1 {
        for dp in &dst_ports {
            pairs.push((src_ports[0].id, dp.id));
        }
    } else {
        for (idx, dp) in dst_ports.iter().enumerate() {
            let matched = src_ports
                .iter()
                .find(|sp| !sp.channel.is_empty() && sp.channel == dp.channel)
                .or_else(|| src_ports.get(idx))
                .or_else(|| src_ports.first());
            if let Some(sp) = matched {
                pairs.push((sp.id, dp.id));
            }
        }
    }

    let mut linked = 0usize;
    for (op, ip) in &pairs {
        if let Ok(r) = Command::new("pw-link")
            .args([&op.to_string(), &ip.to_string()])
            .output()
        {
            if r.status.success() {
                linked += 1;
            }
        }
    }

    if linked > 0 {
        (true, format!("已将 {source_desc} 混入虚拟麦 ({linked} 条声道)"))
    } else {
        (true, format!("{source_desc} 已连接到虚拟麦"))
    }
}

pub fn disconnect_all_mixer_links(vmic_node_name: &str) -> (bool, String) {
    let st = inspect_mixer_status(vmic_node_name);
    let mut disconnected = 0usize;
    for dev in st.devices {
        if dev.linked {
            let (ok, _) = set_mixer_link(vmic_node_name, dev.id, &dev.category, false);
            if ok {
                disconnected += 1;
            }
        }
    }
    (
        true,
        if disconnected > 0 {
            format!("已断开 {disconnected} 个外部音频输入")
        } else {
            "当前没有已连接的外部音频设备".into()
        },
    )
}
