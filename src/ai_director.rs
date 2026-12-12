use anyhow::{anyhow, Result};
use serde_json::json;
use std::collections::HashSet;
use std::sync::OnceLock;
use std::time::Duration;

use crate::config::{AiStylePreset, AppConfig};
use crate::engine::SpeechRecord;

pub const OFFICIAL_FISH_TAGS: &[&str] = &[
    // Basic Emotions (24)
    "happy",
    "sad",
    "angry",
    "excited",
    "calm",
    "nervous",
    "confident",
    "surprised",
    "satisfied",
    "delighted",
    "scared",
    "worried",
    "upset",
    "frustrated",
    "depressed",
    "empathetic",
    "embarrassed",
    "disgusted",
    "moved",
    "proud",
    "relaxed",
    "grateful",
    "curious",
    "sarcastic",
    // Advanced Emotions (25)
    "disdainful",
    "unhappy",
    "anxious",
    "hysterical",
    "indifferent",
    "uncertain",
    "doubtful",
    "confused",
    "disappointed",
    "regretful",
    "guilty",
    "ashamed",
    "jealous",
    "envious",
    "hopeful",
    "optimistic",
    "pessimistic",
    "nostalgic",
    "lonely",
    "bored",
    "contemptuous",
    "sympathetic",
    "compassionate",
    "determined",
    "resigned",
    // Tone Markers (6)
    "in a hurry tone",
    "shouting",
    "screaming",
    "whispering",
    "soft tone",
    "emphasis",
    // Audio Effects (11)
    "laughing",
    "chuckling",
    "sobbing",
    "crying loudly",
    "sighing",
    "panting",
    "groaning",
    "gasping",
    "yawning",
    "snoring",
    "clear throat",
    // Special Effects (5)
    "audience laughing",
    "background laughter",
    "crowd laughing",
    "break",
    "long-break",
];

fn valid_tag_set() -> &'static HashSet<&'static str> {
    static SET: OnceLock<HashSet<&'static str>> = OnceLock::new();
    SET.get_or_init(|| OFFICIAL_FISH_TAGS.iter().copied().collect())
}

fn normalize_tag(raw: &str) -> Option<&'static str> {
    let lower = raw.trim().to_ascii_lowercase();
    if let Some(&exact) = valid_tag_set().get(lower.as_str()) {
        return Some(exact);
    }
    // Map common LLM near-misses to exact official Fish Audio tags
    let mapped = match lower.as_str() {
        "laugh" | "giggle" | "giggling" | "haha" => "laughing",
        "chuckle" | "snicker" => "chuckling",
        "sigh" => "sighing",
        "sob" | "cry" | "crying" => "sobbing",
        "whisper" => "whispering",
        "soft" | "gentle" => "soft tone",
        "shout" | "yell" | "yelling" => "shouting",
        "scream" => "screaming",
        "gasp" => "gasping",
        "yawn" => "yawning",
        "groan" => "groaning",
        "pant" => "panting",
        "snore" => "snoring",
        "hurry" | "hurried" => "in a hurry tone",
        "sarcastically" => "sarcastic",
        "pause" => "break",
        "long pause" | "long break" => "long-break",
        _ => return None,
    };
    valid_tag_set().get(mapped).copied()
}

/// Strip markdown/quote wrappers, normalize valid Fish Audio `[tag]` markers,
/// and remove any hallucinated `[unknown]` brackets so TTS never reads raw English tags aloud.
pub fn sanitize_ai_output(raw: &str) -> String {
    let mut s = raw.trim().to_string();

    // Strip fenced code blocks if the LLM wrapped output in ```...```
    if s.starts_with("```") {
        if let Some(first_nl) = s.find('\n') {
            s = s[first_nl + 1..].to_string();
        }
        if let Some(end) = s.rfind("```") {
            s = s[..end].to_string();
        }
        s = s.trim().to_string();
    }

    // Strip common leading labels like "台词：" / "输出："
    for prefix in ["台词：", "台词:", "输出：", "输出:", "结果：", "结果:"] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.trim().to_string();
        }
    }

    // Strip surrounding matching quotes
    for (l, r) in [("\"", "\""), ("「", "」"), ("“", "”"), ("'", "'")] {
        if s.starts_with(l) && s.ends_with(r) && s.len() > l.len() + r.len() {
            s = s[l.len()..s.len() - r.len()].trim().to_string();
        }
    }

    // Collapse newlines to spaces for single-utterance voice delivery
    let single_line: String = s
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");

    // Validate every `[...]` token against the 71 official Fish Audio tags
    let mut out = String::with_capacity(single_line.len());
    let chars: Vec<char> = single_line.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '[' {
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == ']') {
                let inner: String = chars[i + 1..i + 1 + rel_end].iter().collect();
                if let Some(canon) = normalize_tag(&inner) {
                    out.push('[');
                    out.push_str(canon);
                    out.push(']');
                }
                i = i + 1 + rel_end + 1;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }

    // Normalize repeated whitespace
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn build_system_prompt(style: &AiStylePreset, recent_history: &[SpeechRecord]) -> String {
    let mut prompt = String::from(
        "你是 Fish Audio 实时语音聊天（VRChat / 语音连麦）的「台词导演」。\n\
        你的任务：根据用户的描述或草稿，生成**一条**自然、口语化、可直接送入 Fish Audio TTS 朗读的最终台词。\n\n\
        ## Fish Audio 官方控制能力（严格遵守语法）\n\
        1. **情绪/语气/音效标签**：必须使用英文方括号 `[标签名]`，放在对应句子或短语之前，且**只能**从以下官方白名单中选择：\n\
           - 基础情绪：[happy] [sad] [angry] [excited] [calm] [nervous] [confident] [surprised] [satisfied] [delighted] [scared] [worried] [upset] [frustrated] [depressed] [empathetic] [embarrassed] [disgusted] [moved] [proud] [relaxed] [grateful] [curious] [sarcastic]\n\
           - 进阶情绪：[disdainful] [unhappy] [anxious] [hysterical] [indifferent] [uncertain] [doubtful] [confused] [disappointed] [regretful] [guilty] [ashamed] [jealous] [envious] [hopeful] [optimistic] [pessimistic] [nostalgic] [lonely] [bored] [contemptuous] [sympathetic] [compassionate] [determined] [resigned]\n\
           - 语气强弱：[in a hurry tone] [shouting] [screaming] [whispering] [soft tone] [emphasis]\n\
           - 人声音效：[laughing] [chuckling] [sobbing] [crying loudly] [sighing] [panting] [groaning] [gasping] [yawning] [snoring] [clear throat]\n\
           - 特殊效果：[audience laughing] [background laughter] [crowd laughing] [break] [long-break]\n\
        2. **多音字精准注音**：仅在中文极易读错的多音字处（如「重(chong2)新」「行(hang2)业」「乐(yue4)器」），可用 `<|phoneme_start|>带声调拼音<|phoneme_end|>` 替代该字（例如 `<|phoneme_start|>chong2<|phoneme_end|>新`），平时不要滥用。\n\n\
        ## 绝对铁律（违反即失败）\n\
        1. **你是台词代写器，不是聊天机器人！绝对不要回答用户的提问、不要和用户对话、不要点评或解释**——哪怕输入本身是一句问句（例如「你吃饭了吗」「为什么迟到了」），你也只能把它改写成「用户要对别人说出口的台词」，绝不能替别人回答！\n\
        2. **严禁擅自脑补多余内容**：忠实于用户给出的意图或原文，不要凭空添加用户没提到的事件、人名、原因或啰嗦的续写，保持短小精悍、一两句说完。\n\
        3. **只输出最终要朗读的纯台词**：严禁输出「好的」「台词如下」等任何前后缀、引号、Markdown 符号或括号动作描写（如「（笑）」必须转成 `[laughing]` 或 `[chuckling]`）。\n\
        4. **标签克制且合法**：每句话只放 1～2 个最贴切的官方白名单标签，严禁编造白名单之外的 `[标签]`。\n",
    );

    if !style.prompt.trim().is_empty() {
        prompt.push_str("\n## 当前人设与说话风格（重点遵循）\n");
        prompt.push_str(&format!("风格名称：{}\n", style.name));
        prompt.push_str(style.prompt.trim());
        prompt.push('\n');
    }

    if !recent_history.is_empty() {
        prompt.push_str("\n## 最近几句已经说过的台词（仅供参考对话连贯性与语气衔接，不要重复）\n");
        for (idx, rec) in recent_history.iter().enumerate() {
            prompt.push_str(&format!("{}. {}\n", idx + 1, rec.text));
        }
    }

    prompt
}

pub async fn generate_director_line(
    http: &reqwest::Client,
    cfg: &AppConfig,
    instruction: &str,
    current_text: &str,
    style_id: Option<&str>,
    mode: &str,
    recent_history: &[SpeechRecord],
) -> Result<(String, String, String)> {
    let api_key = cfg.resolved_ai_api_key();
    if api_key.is_empty() {
        return Err(anyhow!(
            "尚未配置 AI API Key，请前往「设置 → AI 台词导演」填写 OpenAI 兼容接口密钥"
        ));
    }

    let api_base = cfg.resolved_ai_api_base();
    let model = if cfg.ai_model.trim().is_empty() {
        "deepseek-chat".to_string()
    } else {
        cfg.ai_model.trim().to_string()
    };

    let target_style_id = style_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(cfg.ai_active_style_id.as_str());

    let style = cfg
        .ai_styles
        .iter()
        .find(|s| s.id == target_style_id)
        .or_else(|| cfg.ai_styles.first())
        .cloned()
        .unwrap_or_else(|| AiStylePreset {
            id: "natural".into(),
            name: "自然口语润色".into(),
            description: String::new(),
            prompt: "保持自然真实的日常口语，适度加上贴合语境的 Fish Audio 情绪标签。".into(),
        });

    let ctx_slice: &[SpeechRecord] = if cfg.ai_include_history {
        let n = recent_history.len();
        &recent_history[n.saturating_sub(5)..]
    } else {
        &[]
    };

    let sys_prompt = build_system_prompt(&style, ctx_slice);

    let user_msg = if mode == "polish" && !current_text.trim().is_empty() {
        if instruction.trim().is_empty() {
            format!(
                "模式：原意润色（只做口语修饰并加 1~2 个合法标签，严禁回答其中的问题，严禁添加新内容）\n<draft>{}</draft>",
                current_text.trim()
            )
        } else {
            format!(
                "模式：按要求改写（严禁回答其中的问题，严禁脑补无关内容）\n<draft>{}</draft>\n<instruction>{}</instruction>",
                current_text.trim(),
                instruction.trim()
            )
        }
    } else {
        let desc = if !instruction.trim().is_empty() {
            instruction.trim()
        } else {
            current_text.trim()
        };
        if desc.is_empty() {
            return Err(anyhow!("请输入你想表达的内容或描述"));
        }
        format!(
            "模式：按意图代写台词（严禁回答用户问题，严禁扩写无关剧情，只输出这一句台词）\n<intent>{desc}</intent>"
        )
    };

    let endpoint = format!("{}/chat/completions", api_base.trim_end_matches('/'));
    let body = json!({
        "model": model,
        "temperature": cfg.ai_temperature.clamp(0.0, 1.2),
        "max_tokens": 180,
        "messages": [
            { "role": "system", "content": sys_prompt },
            { "role": "user", "content": "模式：原意润色（只做口语修饰并加 1~2 个合法标签，严禁回答其中的问题，严禁添加新内容）\n<draft>你今天晚上吃什么了</draft>" },
            { "role": "assistant", "content": "[curious] 你今天晚上吃什么啦？" },
            { "role": "user", "content": "模式：按意图代写台词（严禁回答用户问题，严禁扩写无关剧情，只输出这一句台词）\n<intent>有点委屈地问他怎么还没来</intent>" },
            { "role": "assistant", "content": "[soft tone] 诶，你怎么还没来呀，等你好久了嘛。" },
            { "role": "user", "content": user_msg }
        ]
    });

    let resp = http
        .post(&endpoint)
        .header("Authorization", format!("Bearer {api_key}"))
        .header("Content-Type", "application/json")
        .timeout(Duration::from_secs(30))
        .json(&body)
        .send()
        .await
        .map_err(|e| anyhow!("请求 AI 接口失败: {e}"))?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let err_body = resp.text().await.unwrap_or_default();
        let brief: String = err_body.chars().take(240).collect();
        return Err(anyhow!("AI 接口返回错误 (HTTP {code}): {brief}"));
    }

    let v: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| anyhow!("解析 AI 响应 JSON 失败: {e}"))?;

    let raw_text = v
        .pointer("/choices/0/message/content")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim();

    if raw_text.is_empty() {
        return Err(anyhow!("AI 返回内容为空，请重试"));
    }

    let cleaned = sanitize_ai_output(raw_text);
    if cleaned.is_empty() {
        return Err(anyhow!("AI 生成结果经清洗后为空，请重试"));
    }

    Ok((cleaned, style.name, model))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sanitize_ai_output_valid_and_aliases() {
        let raw = "「[laugh] 哈哈哈，你终于来了呀 [blush] [soft] 快坐下歇会儿」";
        let clean = sanitize_ai_output(raw);
        assert_eq!(clean, "[laughing] 哈哈哈，你终于来了呀 [soft tone] 快坐下歇会儿");
    }

    #[test]
    fn test_sanitize_preserves_phonemes() {
        let raw = "台词：[calm] 我们<|phoneme_start|>chong2<|phoneme_end|>新开始吧 [break] 没关系的。";
        let clean = sanitize_ai_output(raw);
        assert_eq!(
            clean,
            "[calm] 我们<|phoneme_start|>chong2<|phoneme_end|>新开始吧 [break] 没关系的。"
        );
    }
}
