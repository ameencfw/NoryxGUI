//! Claude plan limits (Pro / Max): how much of the 5-hour and weekly allowance is used.
//!
//! Reads the OAuth token that Claude Code saved on this computer (or OpenCode's Anthropic
//! sign-in as a fallback) and asks Anthropic's usage endpoint. The token is only sent to
//! api.anthropic.com and is never stored or refreshed here, so Claude Code's own login is
//! left untouched.

use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;

const USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeUsage {
    /// Where the token came from: "claude-code" or "opencode".
    pub source: &'static str,
    /// Plan name if Claude Code recorded it ("pro", "max", ...).
    pub plan: Option<String>,
    /// Raw response from Anthropic; the UI picks the windows it knows.
    pub usage: Value,
}

struct Token {
    access: String,
    expires_at_ms: Option<i64>,
    plan: Option<String>,
    source: &'static str,
}

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

fn read_json(path: PathBuf) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

fn claude_code_token() -> Option<Token> {
    let dir = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| home().map(|h| h.join(".claude")))?;
    let v = read_json(dir.join(".credentials.json"))?;
    let o = v.get("claudeAiOauth")?;
    Some(Token {
        access: o.get("accessToken")?.as_str()?.to_string(),
        expires_at_ms: o.get("expiresAt").and_then(Value::as_i64),
        plan: o
            .get("subscriptionType")
            .and_then(Value::as_str)
            .map(str::to_string),
        source: "claude-code",
    })
}

fn opencode_token() -> Option<Token> {
    let mut dirs = Vec::new();
    if let Some(x) = std::env::var_os("XDG_DATA_HOME") {
        dirs.push(PathBuf::from(x).join("opencode"));
    }
    if let Some(h) = home() {
        dirs.push(h.join(".local").join("share").join("opencode"));
    }
    dirs.into_iter().find_map(|d| {
        let v = read_json(d.join("auth.json"))?;
        let a = v.get("anthropic")?;
        if a.get("type")?.as_str()? != "oauth" {
            return None;
        }
        Some(Token {
            access: a.get("access")?.as_str()?.to_string(),
            expires_at_ms: a.get("expires").and_then(Value::as_i64),
            plan: None,
            source: "opencode",
        })
    })
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Errors are short codes the UI translates: "not-signed-in", "expired", or "http:<status>".
pub async fn fetch() -> Result<ClaudeUsage, String> {
    let tokens: Vec<Token> = [claude_code_token(), opencode_token()]
        .into_iter()
        .flatten()
        .collect();
    if tokens.is_empty() {
        return Err("not-signed-in".into());
    }
    let fresh: Vec<&Token> = tokens
        .iter()
        .filter(|t| !matches!(t.expires_at_ms, Some(e) if e <= now_ms()))
        .collect();
    if fresh.is_empty() {
        return Err("expired".into());
    }

    let client = reqwest::Client::builder()
        .user_agent(concat!("NoryxGUI/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;

    let mut last_err = String::new();
    for t in fresh {
        let res = client
            .get(USAGE_URL)
            .bearer_auth(&t.access)
            .header("anthropic-beta", "oauth-2025-04-20")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let status = res.status();
        if status.is_success() {
            let usage = res.json::<Value>().await.map_err(|e| e.to_string())?;
            return Ok(ClaudeUsage {
                source: t.source,
                plan: t.plan.clone(),
                usage,
            });
        }
        last_err = if status.as_u16() == 401 {
            "expired".into()
        } else {
            format!("http:{}", status.as_u16())
        };
    }
    Err(last_err)
}
